/**
 * Pure-TypeScript PF1e RAW HP, Death, Nonlethal & Stabilization State Machine.
 *
 * Zero Foundry VTT globals. Single canonical source of truth wired into:
 * - `module/documents/actor.mjs` (`ActorPF#applyDamage`)
 * - `module/combat-next/foundry-clock-bridge.mjs` (`processActorCombatTurnStart`)
 * - `module/ux-next/apps/turn-start-strip.ts` (`buildTurnStartStripContext`)
 * - `module/ux-next/foundry-bindings.ts` & `module/ux-next/spell-card-controller.ts` (Stabilize checks)
 *
 * Enforces Paizo 1PP RAW (CRB pp. 189–191, 555, 562; Bestiary 1 pp. 303, 307, 316):
 * - Undead & Construct immediate destruction at `<= 0 HP` (never defaulting `con.total === null` to `10`).
 * - Living creature death at `con.total <= 0`, `conDamage >= conScore`, or `energyDrain >= hitDice`.
 * - Active vs suppressed Regeneration death: suppressed (or absent) regen dies at `hp <= -conScore`;
 *   active regeneration prevents death from HP damage (still dies to Con 0 / negative levels >= HD).
 * - Disabled (`hp === 0`), Dying (`hp < 0`, re-dying when `stable` takes lethal damage), Dead (`hp <= -conScore`),
 *   and Healing recovery (`>= 1 HP` healed auto-stabilizes a dying creature; clears `dying`/`disabled`/`staggered`/`unconscious`).
 * - Nonlethal thresholds incorporating Temp HP (`currentHp + tempHp`, CRB p. 190).
 * - Optional setting-gated Massive Damage trigger (`>= 50` single-attack damage AND `>= 50%` max HP -> DC 15 Fort).
 * - Live Stabilize check eligibility and math (`d20 + Con mod - energyDrain - |negHP| >= 10`).
 *
 * Provenance: original_book_verified: false.
 */

export interface HpPoolSnapshot {
  readonly hp: number;
  readonly maxHp: number;
  readonly tempHp?: number;
  readonly nonlethal?: number;
}

export interface HpActorLifeState {
  /**
   * Living Con score (`number`), explicit non-ability (`null`), or omitted (`undefined` for minimal mocks).
   * NEVER defaults `null` or `0` to `10`.
   */
  readonly conScore?: number | null;
  readonly hasNoConScore?: boolean;
  readonly isUndead?: boolean;
  readonly isConstruct?: boolean;
  readonly creatureTypes?: readonly string[];
  readonly hitDice?: number | null;
  readonly energyDrain?: number;
  readonly conDamage?: number;
  readonly regenerationAmount?: number;
  readonly regenerationSuppressed?: boolean;
  /** Mythic Tier (`>= 1` grants Hard to Kill per MA p. 11: `-2 * Con` death threshold + auto-stabilize). */
  readonly mythicTier?: number;
  /** Explicit Mythic `Hard to Kill` flag (MA p. 11: death at `-2 * Con`, auto-stabilize below 0 HP). */
  readonly hasHardToKill?: boolean;
  /** Diehard feat flag (CRB p. 122: auto-stabilize below 0 HP and act as `disabled`/`staggered`). */
  readonly hasDiehard?: boolean;
  /** Bestiary `Ferocity` UMR (Bestiary p. 300: stay conscious & staggered below 0 HP while still dying/bleeding 1/round). */
  readonly hasFerocity?: boolean;
  /** Half-Orc `Orc Ferocity` racial trait (ARG p. 136: 1 round conscious/staggered at/below 0 HP once/day). */
  readonly hasOrcFerocity?: boolean;
  /** Whether the 1/day `Orc Ferocity` use has already been expended today. */
  readonly orcFerocityUsedToday?: boolean;
  /** Whether the actor is currently within its single active `Orc Ferocity` round. */
  readonly orcFerocityActiveThisRound?: boolean;
  readonly statuses?: ReadonlySet<string> | readonly string[];
}

export interface HpStateTransitionOptions {
  /** Single-attack lethal damage amount for optional Massive Damage check (CRB p. 189). */
  readonly singleAttackDamage?: number;
  /** Optional world-setting gate for Massive Damage (CRB p. 189; default `false`). */
  readonly massiveDamageEnabled?: boolean;
  /** Whether the operation was healing (`value < 0`). */
  readonly isHealing?: boolean;
  /** Positive lethal HP restored during this transition (for auto-stabilization). */
  readonly lethalHealingAmount?: number;
  /** Positive lethal HP damage applied during this transition (for re-dying if stable). */
  readonly lethalDamageApplied?: number;
  /** Optional Mythic Tier override (`>= 1` grants Hard to Kill, MA p. 11). */
  readonly mythicTier?: number;
  /** Optional Mythic `Hard to Kill` flag (`-2 * Con` death threshold + auto-stabilize below 0 HP). */
  readonly hasHardToKill?: boolean;
  /** Optional Diehard feat flag (CRB p. 122: auto-stabilizes below 0 HP and acts as disabled/staggered). */
  readonly hasDiehard?: boolean;
  /** Optional Bestiary `Ferocity` flag (Bestiary p. 300: conscious & staggered below 0 HP while still dying). */
  readonly hasFerocity?: boolean;
  /** Optional `Orc Ferocity` flag (ARG p. 136: 1 round conscious/staggered below 0 HP once/day). */
  readonly hasOrcFerocity?: boolean;
  /** Whether `Orc Ferocity` has already been used today. */
  readonly orcFerocityUsedToday?: boolean;
  /** Whether the actor is currently in its single active `Orc Ferocity` round. */
  readonly orcFerocityActiveThisRound?: boolean;
}

export type HpLifeState =
  | "alive"
  | "disabled"
  | "dying"
  | "stable"
  | "dead"
  | "destroyed";

export type HpDeathReason =
  | "none"
  | "already-dead"
  | "undead-construct-zero-hp"
  | "negative-con-hp"
  | "con-zero"
  | "con-damage"
  | "energy-drain-hd";

export interface HpDeathEvaluation {
  readonly isDead: boolean;
  readonly destroyedAtZero: boolean;
  readonly deathThreshold: number;
  readonly conScore: number | null;
  readonly hasActiveRegeneration: boolean;
  readonly hasHardToKill?: boolean;
  readonly reason: HpDeathReason;
}

export interface NonlethalWithTempEvaluation {
  readonly threshold: "none" | "staggered" | "unconscious";
  readonly conditionToApply: "staggered" | "unconscious" | null;
  readonly effectiveHp: number;
}

export interface HpStateTransitionResult {
  readonly lifeState: HpLifeState;
  readonly isDead: boolean;
  readonly destroyedAtZero: boolean;
  readonly deathThreshold: number;
  readonly deathReason: HpDeathReason;
  readonly hasActiveRegeneration: boolean;
  readonly nonlethalState: "none" | "staggered" | "unconscious";
  readonly autoStabilized: boolean;
  /** True when the actor remains conscious below 0 HP (Diehard, Ferocity, or active Orc Ferocity). */
  readonly consciousBelowZero?: boolean;
  /** True when the actor continues losing 1 HP/round while below 0 HP (dying / Ferocity without stabilization). */
  readonly bleedsEachRound?: boolean;
  /** True when Orc Ferocity activates on this transition (1 round conscious/staggered below 0 HP, 1/day). */
  readonly orcFerocityTriggered?: boolean;
  readonly conditionsToApply: readonly string[];
  readonly conditionsToClear: readonly string[];
  /** Minimal diff of condition statuses (`true` to apply, `false` to clear) relative to `actorState.statuses`. */
  readonly conditionPatch: Readonly<Record<string, boolean>>;
  readonly massiveDamageTriggered: boolean;
  readonly massiveDamageSaveDc: number | null;
}

export type StabilizeEligibilityReason =
  | "eligible"
  | "dead"
  | "already-stable"
  | "not-dying"
  | "undead-or-construct"
  | "active-regeneration";

export interface StabilizeCheckParams {
  readonly eligible: boolean;
  readonly reason: StabilizeEligibilityReason;
  readonly dc: number;
  readonly negHpPenalty: number;
  readonly conMod: number;
  readonly energyDrainPenalty: number;
  readonly totalModifier: number;
  readonly liveHp: number | null;
}

export const MASSIVE_DAMAGE_MIN_DAMAGE = 50;
export const MASSIVE_DAMAGE_FORT_DC = 15;

function toSafeInt(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function hasStatus(statuses: ReadonlySet<string> | readonly string[] | undefined, key: string): boolean {
  if (!statuses) return false;
  if (statuses instanceof Set) return statuses.has(key);
  return (statuses as readonly string[]).includes(key);
}

function parseLeadingPositiveInt(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 0 ? Math.floor(raw) : 0;
  }
  const m = /^\s*(\d+)/.exec(String(raw ?? ""));
  return m ? Math.max(0, Number.parseInt(m[1]!, 10)) : 0;
}

function collectNormalizedCreatureTypes(actor: Record<string, unknown> | null | undefined): string[] {
  const out = new Set<string>();
  const addType = (raw: unknown): void => {
    const norm = String(raw ?? "").trim().toLowerCase();
    if (norm) out.add(norm);
  };
  const sys = actor?.system as Record<string, unknown> | undefined;
  const traits = sys?.traits as Record<string, unknown> | undefined;
  const rawCt = traits?.creatureTypes;
  if (Array.isArray(rawCt)) {
    for (const t of rawCt) addType(t);
  } else if (rawCt instanceof Set) {
    for (const t of rawCt) addType(t);
  } else if (rawCt && typeof rawCt === "object") {
    const rec = rawCt as { total?: unknown; value?: unknown; base?: unknown };
    for (const bucket of [rec.total, rec.value, rec.base]) {
      if (Array.isArray(bucket)) {
        for (const t of bucket) addType(t);
      } else if (bucket instanceof Set) {
        for (const t of bucket) addType(t);
      }
    }
  }
  const details = sys?.details as { race?: unknown } | undefined;
  const raceDetail = details?.race;
  if (raceDetail && typeof raceDetail === "object") {
    const raceSys = (raceDetail as { system?: { creatureTypes?: unknown } }).system;
    const rct = raceSys?.creatureTypes;
    if (Array.isArray(rct)) {
      for (const t of rct) addType(t);
    } else if (rct instanceof Set) {
      for (const t of rct) addType(t);
    } else if (rct && typeof rct === "object") {
      const rec = rct as { total?: unknown; value?: unknown };
      for (const b of [rec.total, rec.value]) {
        if (Array.isArray(b)) for (const t of b) addType(t);
        else if (b instanceof Set) for (const t of b) addType(t);
      }
    }
  }
  const items = actor?.items as Iterable<{ type?: string; system?: { creatureTypes?: unknown } }> | undefined;
  if (items && typeof items[Symbol.iterator] === "function") {
    for (const item of items) {
      if (item?.type !== "race") continue;
      const rct = item.system?.creatureTypes;
      if (Array.isArray(rct)) {
        for (const t of rct) addType(t);
      } else if (rct instanceof Set) {
        for (const t of rct) addType(t);
      } else if (rct && typeof rct === "object") {
        const rec = rct as { total?: unknown; value?: unknown };
        for (const b of [rec.total, rec.value]) {
          if (Array.isArray(b)) for (const t of b) addType(t);
          else if (b instanceof Set) for (const t of b) addType(t);
        }
      }
    }
  }
  return [...out];
}

/**
 * Extracts a normalized `HpActorLifeState` from a live or mock Foundry ActorPF without
 * coercing `con.total === null` (Undead/Construct) or `con.total === 0` (dead) to `10`.
 */
export function extractActorLifeState(actor: unknown): HpActorLifeState {
  const rec = (actor && typeof actor === "object" ? actor : null) as Record<string, unknown> | null;
  if (!rec) {
    return Object.freeze({});
  }
  const sys = (rec.system && typeof rec.system === "object" ? rec.system : {}) as Record<string, unknown>;
  const abilities = (sys.abilities && typeof sys.abilities === "object" ? sys.abilities : {}) as Record<string, Record<string, unknown> | undefined>;
  const conEntry = abilities.con;
  const attrs = (sys.attributes && typeof sys.attributes === "object" ? sys.attributes : {}) as Record<string, unknown>;
  const traits = (sys.traits && typeof sys.traits === "object" ? sys.traits : {}) as Record<string, unknown>;
  const flags = (rec.flags && typeof rec.flags === "object" ? rec.flags : {}) as Record<string, Record<string, unknown> | undefined>;
  const nextFlags = flags["pf1-next"] ?? {};
  const changeFlags = rec.changeFlags as { has?: (k: string) => boolean } | undefined;

  const creatureTypes = collectNormalizedCreatureTypes(rec);
  const isUndead = creatureTypes.includes("undead");
  const isConstruct = creatureTypes.includes("construct");

  const explicitNoCon = Boolean(
    isUndead
    || isConstruct
    || changeFlags?.has?.("noAblScore.con")
    || conEntry?.total === null
    || conEntry?.value === null,
  );

  let conScore: number | null | undefined;
  if (explicitNoCon) {
    conScore = null;
  } else if (conEntry && typeof conEntry.total === "number" && Number.isFinite(conEntry.total)) {
    conScore = Math.trunc(conEntry.total);
  } else if (conEntry && typeof conEntry.value === "number" && Number.isFinite(conEntry.value)) {
    conScore = Math.trunc(conEntry.value);
  } else {
    conScore = undefined;
  }

  const hdObj = attrs.hd as { total?: unknown } | undefined;
  const levelObj = (sys.details as { level?: { value?: unknown } } | undefined)?.level;
  let hitDice: number | null = null;
  if (typeof hdObj?.total === "number" && Number.isFinite(hdObj.total) && hdObj.total > 0) {
    hitDice = Math.trunc(hdObj.total);
  } else if (typeof levelObj?.value === "number" && Number.isFinite(levelObj.value) && levelObj.value > 0) {
    hitDice = Math.trunc(levelObj.value);
  }

  const energyDrain = Math.max(0, toSafeInt(attrs.energyDrain, 0));
  const conDamage = conEntry ? Math.max(0, Math.abs(toSafeInt(conEntry.damage, 0))) : 0;

  const explicitRegen = nextFlags.regeneration as { amount?: unknown } | undefined;
  const regenerationAmount = parseLeadingPositiveInt(explicitRegen?.amount ?? traits.regen);
  const supObj = nextFlags.regenSuppressed as { turnsRemaining?: unknown } | undefined;
  const regenerationSuppressed = Boolean(
    nextFlags.regenerationSuppressed === true
    || (typeof supObj?.turnsRemaining === "number" && supObj.turnsRemaining > 0),
  );

  const rawStatuses = rec.statuses;
  const statuses: ReadonlySet<string> | readonly string[] | undefined =
    rawStatuses instanceof Set
      ? (rawStatuses as ReadonlySet<string>)
      : (Array.isArray(rawStatuses) ? (rawStatuses as readonly string[]) : undefined);

  const detailsObj = (sys.details && typeof sys.details === "object" ? sys.details : {}) as Record<string, unknown>;
  const mythicTierRaw =
    typeof nextFlags.mythicTier === "number"
      ? nextFlags.mythicTier
      : (typeof detailsObj.mythicTier === "number"
          ? detailsObj.mythicTier
          : (typeof (detailsObj.mythicTier as { value?: unknown } | undefined)?.value === "number"
              ? (detailsObj.mythicTier as { value: number }).value
              : 0));
  const mythicTier = Math.max(0, toSafeInt(mythicTierRaw, 0));

  let itemHasHardToKill = false;
  let itemHasDiehard = false;
  let itemHasFerocity = false;
  let itemHasOrcFerocity = false;
  const items = rec.items as Iterable<{ type?: string; name?: unknown }> | undefined;
  if (items && typeof items[Symbol.iterator] === "function") {
    for (const item of items) {
      const normName = String(item?.name ?? "").trim().toLowerCase();
      if (!normName) continue;
      if (normName === "hard to kill" || normName.includes("hard to kill")) itemHasHardToKill = true;
      if (normName === "diehard") itemHasDiehard = true;
      if (normName === "orc ferocity" || normName.includes("orc ferocity")) {
        itemHasOrcFerocity = true;
      } else if (normName === "ferocity") {
        itemHasFerocity = true;
      }
    }
  }

  const hasHardToKill = Boolean(nextFlags.hasHardToKill === true || mythicTier >= 1 || itemHasHardToKill);
  const hasDiehard = Boolean(nextFlags.hasDiehard === true || itemHasDiehard);
  const hasFerocity = Boolean(nextFlags.hasFerocity === true || itemHasFerocity);
  const hasOrcFerocity = Boolean(nextFlags.hasOrcFerocity === true || itemHasOrcFerocity);
  const orcFerocityUsedToday = Boolean(nextFlags.orcFerocityUsedToday === true);
  const orcFerocityActiveThisRound = Boolean(nextFlags.orcFerocityActiveThisRound === true);

  return Object.freeze({
    conScore,
    hasNoConScore: explicitNoCon,
    isUndead,
    isConstruct,
    creatureTypes,
    hitDice,
    energyDrain,
    conDamage,
    regenerationAmount,
    regenerationSuppressed,
    mythicTier,
    hasHardToKill,
    hasDiehard,
    hasFerocity,
    hasOrcFerocity,
    orcFerocityUsedToday,
    orcFerocityActiveThisRound,
    statuses,
  });
}

/**
 * Evaluates nonlethal damage thresholds against `currentHp + tempHp` (PF1e CRB pp. 190–191).
 */
export function evaluateNonlethalThresholdWithTemp(
  currentHp: number,
  tempHp: number,
  nonlethal: number,
): NonlethalWithTempEvaluation {
  const hp = toSafeInt(currentHp, 0);
  const temp = Math.max(0, toSafeInt(tempHp, 0));
  const nld = Math.max(0, toSafeInt(nonlethal, 0));
  const effectiveHp = hp + temp;
  if (nld > 0) {
    if (effectiveHp <= 0 || nld > effectiveHp) {
      return Object.freeze({ threshold: "unconscious", conditionToApply: "unconscious", effectiveHp });
    }
    if (nld === effectiveHp) {
      return Object.freeze({ threshold: "staggered", conditionToApply: "staggered", effectiveHp });
    }
  }
  return Object.freeze({ threshold: "none", conditionToApply: null, effectiveHp });
}

/**
 * Evaluates whether an actor is dead or destroyed at the given HP under Paizo 1PP RAW.
 *
 * Critical guarantees:
 * - Undead / Construct / `conScore === null` -> destroyed at `hp <= 0` (NEVER defaults to `-10`).
 * - Living creature with `conScore === 0` or `conDamage >= conScore` -> dead immediately.
 * - `energyDrain >= hitDice` (with `hitDice > 0`) -> dead immediately.
 * - Suppressed (or absent) Regeneration at `hp <= -conScore` -> dead (fixes unkillable Troll).
 * - Active Regeneration (`regenerationAmount > 0 && !regenerationSuppressed`) prevents death from HP damage alone.
 */
export function isActorDeadOrDestroyed(
  hp: number,
  actorState: HpActorLifeState,
): HpDeathEvaluation {
  const curHp = toSafeInt(hp, 0);
  const ct = (actorState.creatureTypes ?? []).map((t) => String(t).trim().toLowerCase());
  const isUndead = Boolean(actorState.isUndead || ct.includes("undead"));
  const isConstruct = Boolean(actorState.isConstruct || ct.includes("construct"));
  const hasNoConScore = Boolean(
    isUndead
    || isConstruct
    || actorState.hasNoConScore
    || actorState.conScore === null,
  );
  const destroyedAtZero = hasNoConScore;

  // Resolve effective Con score strictly: `null` stays `null`, `0` stays `0`, ONLY `undefined` defaults to `10`.
  const conScore: number | null = destroyedAtZero
    ? null
    : (actorState.conScore === undefined
        ? 10
        : (Number.isFinite(Number(actorState.conScore)) ? Math.trunc(Number(actorState.conScore)) : 10));

  const hasHardToKill = Boolean(
    !destroyedAtZero
    && (actorState.hasHardToKill === true
      || (typeof actorState.mythicTier === "number" && Number.isFinite(actorState.mythicTier) && actorState.mythicTier >= 1)),
  );
  const conMultiplier = hasHardToKill ? 2 : 1;
  const deathThreshold = destroyedAtZero ? 0 : -(Math.max(0, conScore ?? 0) * conMultiplier);
  const regenAmount = Math.max(0, Math.floor(Number(actorState.regenerationAmount ?? 0) || 0));
  const hasActiveRegeneration = !destroyedAtZero && regenAmount > 0 && !actorState.regenerationSuppressed;

  const wasDead = hasStatus(actorState.statuses, "dead");
  const energyDrain = Math.max(0, toSafeInt(actorState.energyDrain, 0));
  const hitDice = typeof actorState.hitDice === "number" && Number.isFinite(actorState.hitDice) && actorState.hitDice > 0
    ? Math.trunc(actorState.hitDice)
    : null;
  const conDamage = Math.max(0, toSafeInt(actorState.conDamage, 0));

  if (wasDead) {
    return Object.freeze({
      isDead: true,
      destroyedAtZero,
      deathThreshold,
      conScore,
      hasActiveRegeneration: false,
      hasHardToKill,
      reason: "already-dead",
    });
  }
  if (!destroyedAtZero && conScore !== null && conScore <= 0) {
    return Object.freeze({
      isDead: true,
      destroyedAtZero,
      deathThreshold: 0,
      conScore,
      hasActiveRegeneration: false,
      hasHardToKill,
      reason: "con-zero",
    });
  }
  if (!destroyedAtZero && conScore !== null && conScore > 0 && conDamage >= conScore) {
    return Object.freeze({
      isDead: true,
      destroyedAtZero,
      deathThreshold,
      conScore,
      hasActiveRegeneration: false,
      hasHardToKill,
      reason: "con-damage",
    });
  }
  if (hitDice !== null && energyDrain >= hitDice) {
    return Object.freeze({
      isDead: true,
      destroyedAtZero,
      deathThreshold,
      conScore,
      hasActiveRegeneration: false,
      hasHardToKill,
      reason: "energy-drain-hd",
    });
  }
  if (destroyedAtZero && curHp <= 0) {
    return Object.freeze({
      isDead: true,
      destroyedAtZero: true,
      deathThreshold: 0,
      conScore: null,
      hasActiveRegeneration: false,
      hasHardToKill: false,
      reason: "undead-construct-zero-hp",
    });
  }
  if (!destroyedAtZero && !hasActiveRegeneration && conScore !== null && curHp <= deathThreshold) {
    return Object.freeze({
      isDead: true,
      destroyedAtZero: false,
      deathThreshold,
      conScore,
      hasActiveRegeneration: false,
      hasHardToKill,
      reason: "negative-con-hp",
    });
  }

  return Object.freeze({
    isDead: false,
    destroyedAtZero,
    deathThreshold,
    conScore,
    hasActiveRegeneration,
    hasHardToKill,
    reason: "none",
  });
}

/**
 * Evaluates full PF1e RAW HP & condition state transitions between `before` and `after` HP snapshots.
 */
export function evaluateHpStateTransition(
  before: HpPoolSnapshot,
  after: HpPoolSnapshot,
  actorState: HpActorLifeState,
  options: HpStateTransitionOptions = {},
): HpStateTransitionResult {
  const beforeHp = toSafeInt(before.hp, 0);
  const beforeTemp = Math.max(0, toSafeInt(before.tempHp, 0));
  const beforeNl = Math.max(0, toSafeInt(before.nonlethal, 0));

  const afterHp = toSafeInt(after.hp, 0);
  const afterMax = Math.max(0, toSafeInt(after.maxHp, afterHp));
  const afterTemp = Math.max(0, toSafeInt(after.tempHp, 0));
  const afterNl = Math.max(0, toSafeInt(after.nonlethal, 0));

  const statuses = actorState.statuses;
  const wasDead = hasStatus(statuses, "dead");
  const wasDying = hasStatus(statuses, "dying");
  const wasStable = hasStatus(statuses, "stable");
  const wasDisabled = hasStatus(statuses, "disabled");
  const wasStaggered = hasStatus(statuses, "staggered");
  const wasUnconscious = hasStatus(statuses, "unconscious");

  const effectiveMythicTier = options.mythicTier ?? actorState.mythicTier ?? 0;
  const hasHardToKill = Boolean(
    options.hasHardToKill
    ?? actorState.hasHardToKill
    ?? (typeof effectiveMythicTier === "number" && effectiveMythicTier >= 1),
  );
  const effectiveActorState: HpActorLifeState = {
    ...actorState,
    mythicTier: effectiveMythicTier,
    hasHardToKill,
  };
  const deathEval = isActorDeadOrDestroyed(afterHp, effectiveActorState);
  const nlBefore = evaluateNonlethalThresholdWithTemp(beforeHp, beforeTemp, beforeNl);
  const nlAfter = evaluateNonlethalThresholdWithTemp(afterHp, afterTemp, afterNl);

  const lethalHealed = Math.max(
    0,
    options.lethalHealingAmount !== undefined
      ? toSafeInt(options.lethalHealingAmount, 0)
      : (afterHp > beforeHp ? afterHp - beforeHp : 0),
  );
  const lethalDamaged = Math.max(
    0,
    options.lethalDamageApplied !== undefined
      ? toSafeInt(options.lethalDamageApplied, 0)
      : (afterHp < beforeHp ? beforeHp - afterHp : 0),
  );

  // Massive Damage (CRB p. 189, optional setting-gated): >= 50 dmg from single attack AND >= 50% of max HP -> DC 15 Fort
  const singleDmg = Math.max(0, toSafeInt(options.singleAttackDamage ?? lethalDamaged, 0));
  const massiveDamageTriggered = Boolean(
    options.massiveDamageEnabled === true
    && !deathEval.isDead
    && !deathEval.destroyedAtZero
    && singleDmg >= MASSIVE_DAMAGE_MIN_DAMAGE
    && afterMax > 0
    && singleDmg * 2 >= afterMax,
  );
  const massiveDamageSaveDc = massiveDamageTriggered ? MASSIVE_DAMAGE_FORT_DC : null;

  const toApply: string[] = [];
  const toClear: string[] = [];
  const patch: Record<string, boolean> = {};

  const applyCond = (id: string): void => {
    if (!toApply.includes(id)) toApply.push(id);
    if (!hasStatus(statuses, id)) patch[id] = true;
  };
  const clearCond = (id: string): void => {
    if (!toClear.includes(id)) toClear.push(id);
    if (hasStatus(statuses, id)) patch[id] = false;
  };

  if (deathEval.isDead) {
    applyCond("dead");
    if (wasDying) clearCond("dying");
    if (wasStable) clearCond("stable");
    if (wasDisabled) clearCond("disabled");
    if (wasUnconscious) clearCond("unconscious");
    if (wasStaggered) clearCond("staggered");
    return Object.freeze({
      lifeState: deathEval.destroyedAtZero ? "destroyed" : "dead",
      isDead: true,
      destroyedAtZero: deathEval.destroyedAtZero,
      deathThreshold: deathEval.deathThreshold,
      deathReason: deathEval.reason,
      hasActiveRegeneration: false,
      nonlethalState: "none",
      autoStabilized: false,
      conditionsToApply: Object.freeze(toApply),
      conditionsToClear: Object.freeze(toClear),
      conditionPatch: Object.freeze(patch),
      massiveDamageTriggered: false,
      massiveDamageSaveDc: null,
    });
  }

  let lifeState: HpLifeState = "alive";
  let autoStabilized = false;
  let consciousBelowZero = false;
  let bleedsEachRound = false;
  let orcFerocityTriggered = false;

  const hasDiehard = Boolean(options.hasDiehard ?? actorState.hasDiehard);
  const hasFerocity = Boolean(options.hasFerocity ?? actorState.hasFerocity);
  const hasOrcFerocity = Boolean(options.hasOrcFerocity ?? actorState.hasOrcFerocity);
  const orcFerocityUsedToday = Boolean(options.orcFerocityUsedToday ?? actorState.orcFerocityUsedToday);
  const orcFerocityActiveThisRound = Boolean(options.orcFerocityActiveThisRound ?? actorState.orcFerocityActiveThisRound);

  if (afterHp < 0) {
    const canTriggerOrcFerocity = hasOrcFerocity && (orcFerocityActiveThisRound || !orcFerocityUsedToday);
    const healedAboveZeroOrStabilized = lethalHealed >= 1 || (options.isHealing === true && afterHp > beforeHp);

    if (hasDiehard) {
      // CRB p. 122: Diehard automatically stabilizes below 0 HP (no Con check needed)
      // and lets the actor remain conscious and act as disabled/staggered.
      lifeState = "disabled";
      autoStabilized = !wasStable || wasDying || beforeHp >= 0 || lethalDamaged > 0;
      consciousBelowZero = true;
      bleedsEachRound = false;
      if (wasDying) clearCond("dying");
      if (wasUnconscious) clearCond("unconscious");
      applyCond("stable");
      applyCond("disabled");
      applyCond("staggered");
    } else if (deathEval.hasActiveRegeneration) {
      // Active regeneration prevents dying/bleedout; creature is unconscious if < 0 HP (unless Ferocity/Orc Ferocity)
      lifeState = "stable";
      if (wasDying) clearCond("dying");
      if (wasDisabled) clearCond("disabled");
      if (hasFerocity || canTriggerOrcFerocity) {
        consciousBelowZero = true;
        if (wasUnconscious) clearCond("unconscious");
        applyCond("staggered");
        if (!hasFerocity && canTriggerOrcFerocity) {
          orcFerocityTriggered = true;
          applyCond("disabled");
        }
      } else {
        applyCond("unconscious");
      }
    } else if (hasHardToKill) {
      // Mythic Adventures p. 11: Hard to Kill automatically stabilizes below 0 HP without a Con check.
      lifeState = "stable";
      autoStabilized = !wasStable || wasDying || beforeHp >= 0 || lethalDamaged > 0;
      bleedsEachRound = false;
      if (wasDying) clearCond("dying");
      applyCond("stable");
      if (hasFerocity) {
        consciousBelowZero = true;
        if (wasUnconscious) clearCond("unconscious");
        if (wasDisabled) clearCond("disabled");
        applyCond("staggered");
      } else if (canTriggerOrcFerocity) {
        consciousBelowZero = true;
        orcFerocityTriggered = true;
        lifeState = "disabled";
        if (wasUnconscious) clearCond("unconscious");
        applyCond("disabled");
        applyCond("staggered");
      } else {
        if (wasDisabled) clearCond("disabled");
        applyCond("unconscious");
      }
    } else if (canTriggerOrcFerocity && !hasFerocity && !healedAboveZeroOrStabilized) {
      // ARG p. 136: Orc Ferocity — once/day when brought below 0 HP, fight on for 1 round as if disabled/staggered
      // before falling unconscious and beginning to die at the end of the next turn.
      lifeState = "disabled";
      consciousBelowZero = true;
      bleedsEachRound = false;
      orcFerocityTriggered = true;
      if (wasDying) clearCond("dying");
      if (wasUnconscious) clearCond("unconscious");
      applyCond("disabled");
      applyCond("staggered");
    } else if (healedAboveZeroOrStabilized) {
      // CRB p. 190: >= 1 HP healed auto-stabilizes a dying creature even while still at negative HP
      if (wasDisabled) clearCond("disabled");
      lifeState = "stable";
      autoStabilized = wasDying || beforeHp < 0;
      if (wasDying) clearCond("dying");
      applyCond("stable");
      if (hasFerocity) {
        consciousBelowZero = true;
        if (wasUnconscious) clearCond("unconscious");
        applyCond("staggered");
      } else {
        applyCond("unconscious");
      }
    } else if (wasStable && lethalDamaged > 0) {
      // CRB p. 190: a stable character who takes additional lethal damage starts dying again
      if (wasDisabled) clearCond("disabled");
      lifeState = "dying";
      bleedsEachRound = true;
      clearCond("stable");
      applyCond("dying");
      if (hasFerocity) {
        // Bestiary p. 300: Ferocity remains conscious and staggered while still dying (loses 1 HP/round).
        consciousBelowZero = true;
        if (wasUnconscious) clearCond("unconscious");
        applyCond("staggered");
      } else {
        applyCond("unconscious");
      }
    } else if (wasStable) {
      if (wasDisabled) clearCond("disabled");
      lifeState = "stable";
      if (wasDying) clearCond("dying");
      if (hasFerocity) {
        consciousBelowZero = true;
        if (wasUnconscious) clearCond("unconscious");
        applyCond("staggered");
      } else {
        applyCond("unconscious");
      }
    } else {
      if (wasDisabled) clearCond("disabled");
      lifeState = "dying";
      bleedsEachRound = true;
      if (wasStable) clearCond("stable");
      applyCond("dying");
      if (hasFerocity) {
        // Bestiary p. 300: Ferocity stays conscious and staggered below 0 HP while still dying/bleeding 1/round.
        consciousBelowZero = true;
        if (wasUnconscious) clearCond("unconscious");
        applyCond("staggered");
      } else {
        applyCond("unconscious");
      }
    }
  } else if (afterHp === 0) {
    // CRB p. 189: Disabled at exactly 0 HP
    lifeState = "disabled";
    if (wasDying) clearCond("dying");
    if (wasStable) clearCond("stable");
    applyCond("disabled");
    if (nlAfter.threshold === "unconscious") {
      applyCond("unconscious");
    } else if (wasUnconscious && (beforeHp < 0 || nlBefore.threshold === "unconscious" || options.isHealing)) {
      clearCond("unconscious");
    }
  } else {
    // Living creature at positive HP (`afterHp > 0`)
    lifeState = "alive";
    if (wasDying) clearCond("dying");
    if (wasStable) clearCond("stable");
    if (wasDisabled) clearCond("disabled");

    if (nlAfter.threshold === "unconscious") {
      applyCond("unconscious");
    } else if (nlAfter.threshold === "staggered") {
      if (wasUnconscious && (beforeHp < 0 || nlBefore.threshold === "unconscious" || options.isHealing || afterNl < beforeNl)) {
        clearCond("unconscious");
      }
      applyCond("staggered");
    } else {
      // Nonlethal is strictly below effective HP (`afterHp + afterTemp`)
      const recoveredFromUnconscious = Boolean(
        wasUnconscious
        && (
          beforeHp < 0
          || nlBefore.threshold === "unconscious"
          || options.isHealing === true
          || afterNl < beforeNl
        ),
      );
      if (recoveredFromUnconscious) {
        clearCond("unconscious");
      }
      const recoveredFromStaggered = Boolean(
        wasStaggered
        && (
          beforeHp <= 0
          || wasDisabled
          || nlBefore.threshold === "staggered"
          || nlBefore.threshold === "unconscious"
          || (options.isHealing === true && afterNl < beforeNl)
          || afterNl < beforeNl
        ),
      );
      if (recoveredFromStaggered) {
        clearCond("staggered");
      }
    }
  }

  // Never leave `dead` unset if we somehow got here while `wasDead` was false
  if (wasDead) {
    // Already handled above
  }

  return Object.freeze({
    lifeState,
    isDead: false,
    destroyedAtZero: deathEval.destroyedAtZero,
    deathThreshold: deathEval.deathThreshold,
    deathReason: "none",
    hasActiveRegeneration: deathEval.hasActiveRegeneration,
    nonlethalState: nlAfter.threshold,
    autoStabilized,
    consciousBelowZero,
    bleedsEachRound,
    orcFerocityTriggered,
    conditionsToApply: Object.freeze(toApply),
    conditionsToClear: Object.freeze(toClear),
    conditionPatch: Object.freeze(patch),
    massiveDamageTriggered,
    massiveDamageSaveDc,
  });
}

/**
 * Computes live Stabilize check eligibility and DC/modifiers (CRB pp. 190, 562):
 * - Rejects dead, destroyed (Undead/Construct), already stable, no longer dying (`hp >= 0`),
 *   or active-regeneration creatures.
 * - Reads live HP (negative penalty), live Con modifier, and `-energyDrain` negative-level penalty.
 */
export function computeStabilizeCheckParams(
  actor: unknown,
  fallbackDc: number | null = null,
): StabilizeCheckParams {
  const rec = (actor && typeof actor === "object" ? actor : null) as Record<string, unknown> | null;
  const lifeState = extractActorLifeState(rec);
  const sys = (rec?.system && typeof rec.system === "object" ? rec.system : {}) as Record<string, unknown>;
  const attrs = (sys.attributes && typeof sys.attributes === "object" ? sys.attributes : {}) as Record<string, unknown>;
  const hpObj = (attrs.hp && typeof attrs.hp === "object" ? attrs.hp : null) as { value?: unknown } | null;
  const hasExplicitHp = hpObj !== null && typeof hpObj.value === "number" && Number.isFinite(hpObj.value);
  const liveHp = hasExplicitHp ? Math.trunc(hpObj.value as number) : null;

  const abilities = (sys.abilities && typeof sys.abilities === "object" ? sys.abilities : {}) as Record<string, { mod?: unknown } | undefined>;
  const conMod = toSafeInt(abilities.con?.mod, 0);
  const energyDrainPenalty = Math.max(0, toSafeInt(lifeState.energyDrain, 0));

  const statuses = lifeState.statuses;
  const isDeadStatus = hasStatus(statuses, "dead");
  const isStableStatus = hasStatus(statuses, "stable");

  if (isDeadStatus) {
    return Object.freeze({
      eligible: false,
      reason: "dead",
      dc: 10,
      negHpPenalty: 0,
      conMod,
      energyDrainPenalty,
      totalModifier: conMod - energyDrainPenalty,
      liveHp,
    });
  }

  if (lifeState.isUndead || lifeState.isConstruct || lifeState.hasNoConScore || lifeState.conScore === null) {
    return Object.freeze({
      eligible: false,
      reason: "undead-or-construct",
      dc: 10,
      negHpPenalty: 0,
      conMod: 0,
      energyDrainPenalty,
      totalModifier: -energyDrainPenalty,
      liveHp,
    });
  }

  if (isStableStatus || lifeState.hasDiehard || lifeState.hasHardToKill) {
    return Object.freeze({
      eligible: false,
      reason: "already-stable",
      dc: 10,
      negHpPenalty: 0,
      conMod,
      energyDrainPenalty,
      totalModifier: conMod - energyDrainPenalty,
      liveHp,
    });
  }

  if (liveHp !== null) {
    const deathEval = isActorDeadOrDestroyed(liveHp, lifeState);
    if (deathEval.isDead) {
      return Object.freeze({
        eligible: false,
        reason: "dead",
        dc: 10 + Math.abs(Math.min(0, liveHp)),
        negHpPenalty: Math.abs(Math.min(0, liveHp)),
        conMod,
        energyDrainPenalty,
        totalModifier: conMod - energyDrainPenalty - Math.abs(Math.min(0, liveHp)),
        liveHp,
      });
    }
    if (deathEval.hasActiveRegeneration) {
      return Object.freeze({
        eligible: false,
        reason: "active-regeneration",
        dc: 10 + Math.abs(Math.min(0, liveHp)),
        negHpPenalty: Math.abs(Math.min(0, liveHp)),
        conMod,
        energyDrainPenalty,
        totalModifier: conMod - energyDrainPenalty - Math.abs(Math.min(0, liveHp)),
        liveHp,
      });
    }
    if (liveHp >= 0) {
      return Object.freeze({
        eligible: false,
        reason: "not-dying",
        dc: 10,
        negHpPenalty: 0,
        conMod,
        energyDrainPenalty,
        totalModifier: conMod - energyDrainPenalty,
        liveHp,
      });
    }
    const negHpPenalty = Math.abs(liveHp);
    return Object.freeze({
      eligible: true,
      reason: "eligible",
      dc: 10 + negHpPenalty,
      negHpPenalty,
      conMod,
      energyDrainPenalty,
      totalModifier: conMod - energyDrainPenalty - negHpPenalty,
      liveHp,
    });
  }

  // Fallback for minimal mock actors lacking `system.attributes.hp` (preserves backward compatibility)
  const effectiveDc = typeof fallbackDc === "number" && Number.isFinite(fallbackDc) && fallbackDc >= 10
    ? Math.trunc(fallbackDc)
    : 10;
  const negHpPenalty = Math.max(0, effectiveDc - 10);
  return Object.freeze({
    eligible: true,
    reason: "eligible",
    dc: effectiveDc,
    negHpPenalty,
    conMod,
    energyDrainPenalty,
    totalModifier: conMod - energyDrainPenalty - negHpPenalty,
    liveHp: null,
  });
}
