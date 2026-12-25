/**
 * Pure-TS Ephemeral Turn-Start Action Strip & Core Barbarian Rage-Drop Guard (Phase A3).
 *
 * Surfaces mandatory turn-start triggers ONLY when active (zero idle clutter):
 * - Dying (`hp < 0 && !stable && !dead`) -> `Stabilize (DC 10)`
 * - Active Bleed -> `Roll Bleed`
 * - Fast Healing (`> 0 && hp < maxHp`) -> `Apply +N Fast Healing`
 * - Regeneration (`> 0 && hp < maxHp`) -> `Apply +N Regen` (or muted `Regen suppressed` note)
 * - Active Concentration spells/buffs -> `Maintain Concentration`
 *
 * Strict GM Privacy & Ownership:
 * - NPC turn-start prompts display ONLY on GM clients (`hasPlayerOwner ? isOwner : isGM`).
 * - Never auto-rolls Stabilize or silently deducts Bleed HP — every action requires 1 click.
 */

import {
  isActorDeadOrDestroyed,
  type HpActorLifeState,
} from "../../combat-next/hp-state-machine";
import {
  evaluateTurnStartModeTicks,
  type TurnStartModeTickResult,
} from "../../combat-next/class-actions-engine";
import { getDeathThresholdHp } from "../../rules/mythic-and-tech-engine";

export type TurnStartPromptKind =
  | "stabilize"
  | "bleed"
  | "burning-extinguish"
  | "fast-healing"
  | "regeneration"
  | "regeneration-suppressed"
  | "concentration"
  | "stance-resource-tick";

export interface TurnStartPrompt {
  readonly id: string;
  readonly kind: TurnStartPromptKind;
  readonly label: string;
  readonly detail?: string;
  readonly tone: "crimson" | "steel" | "green" | "slate";
  readonly amount?: number;
  readonly formula?: string;
  readonly effectId?: string;
  readonly actionable: boolean;
}

export interface TurnStartTickUndoSnapshot {
  readonly actorUuid: string;
  readonly label?: string;
  readonly round?: number;
  readonly turn?: number;
  readonly undone?: boolean;
  readonly hpBefore?: {
    readonly value: number;
    readonly temp: number;
    readonly nonlethal: number;
  };
  readonly itemUsesBefore?: Readonly<Record<string, number>>;
  readonly removedConditionIds?: readonly string[];
  readonly addedConditionIds?: readonly string[];
}

export interface TurnStartActorInput {
  readonly id: string;
  readonly name: string;
  readonly isOwner: boolean;
  readonly hasPlayerOwner: boolean;
  readonly hp: number;
  readonly maxHp: number;
  readonly nonlethal?: number;
  readonly conScore?: number | null;
  readonly hasNoConScore?: boolean;
  readonly isUndead?: boolean;
  readonly isConstruct?: boolean;
  readonly creatureTypes?: readonly string[];
  readonly hitDice?: number | null;
  readonly energyDrain?: number;
  readonly conDamage?: number;
  readonly statuses?: ReadonlySet<string> | readonly string[];
  readonly bleedFormula?: string | null;
  readonly fastHealing?: number;
  readonly regeneration?: number;
  readonly regenerationSuppressed?: boolean;
  readonly regenerationSuppressedReason?: string | null;
  readonly concentrationEffects?: readonly { readonly id: string; readonly name: string }[];
  /** Periodic/actionable kinds already resolved during this combat round (prevents duplicate ticks). */
  readonly resolvedKinds?: ReadonlySet<string> | readonly string[];
  /** Mythic Tier (MA p. 11: Tier >= 1 grants Hard to Kill — death at `-2 * Con` and auto-stabilize below 0 HP). */
  readonly mythicTier?: number;
  /** Explicit Mythic Hard to Kill override. */
  readonly hasHardToKill?: boolean;
  /** Active per-round resource-backed stances (`self:mode:rage`, `self:mode:bloodrage`, `self:mode:inspire-courage`, `self:mode:inquisitor-bane`). */
  readonly activeResourceModes?: readonly string[];
  /** Current remaining units keyed by canonical `poolTag` (`rage`, `bloodrage`, `bardic-performance`, `inquisitor-bane`). */
  readonly resourcePools?: Readonly<Record<string, number>>;
  /** Latest automatic turn-start tick snapshot when a tick fired on this turn (hidden when null or already undone). */
  readonly lastTurnTickUndo?: TurnStartTickUndoSnapshot | null;
  /** Optional Foundry actor flags fallback (`actor.flags?.["pf1-next"]?.lastTurnTickUndo`). */
  readonly flags?: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>;
  /** Optional transient runtime property fallback (`actor._pf1NextLastTurnTickUndo`). */
  readonly _pf1NextLastTurnTickUndo?: TurnStartTickUndoSnapshot | null;
  /** Optional active combat round/turn used to suppress stale prior-turn tick undo snapshots. */
  readonly currentRound?: number | null;
  readonly currentTurn?: number | null;
}

export interface TurnStartStripContext {
  readonly shouldDisplay: boolean;
  readonly actorId: string;
  readonly actorName: string;
  readonly prompts: readonly TurnStartPrompt[];
  readonly deathThresholdHp?: number;
  readonly hardToKillActive?: boolean;
  readonly stanceTickResult?: TurnStartModeTickResult | null;
  readonly hasTurnTickUndo?: boolean;
  readonly turnTickUndo?: TurnStartTickUndoSnapshot | null;
}

function resolveActiveTurnTickUndo(actor: TurnStartActorInput): TurnStartTickUndoSnapshot | null {
  const fromFlag = actor.flags?.["pf1-next"]?.lastTurnTickUndo;
  const raw = actor.lastTurnTickUndo
    ?? (fromFlag && typeof fromFlag === "object" ? (fromFlag as TurnStartTickUndoSnapshot) : null)
    ?? actor._pf1NextLastTurnTickUndo
    ?? null;
  if (!raw || typeof raw !== "object") return null;
  if (raw.undone === true) return null;
  const actorUuid = typeof raw.actorUuid === "string" ? raw.actorUuid.trim() : "";
  if (!actorUuid) return null;

  if (
    typeof actor.currentRound === "number"
    && Number.isFinite(actor.currentRound)
    && typeof raw.round === "number"
    && Number.isFinite(raw.round)
    && raw.round !== actor.currentRound
  ) {
    return null;
  }
  if (
    typeof actor.currentTurn === "number"
    && Number.isFinite(actor.currentTurn)
    && typeof raw.turn === "number"
    && Number.isFinite(raw.turn)
    && raw.turn !== actor.currentTurn
  ) {
    return null;
  }

  return {
    ...raw,
    actorUuid,
    label: typeof raw.label === "string" && raw.label.trim().length > 0
      ? raw.label.trim()
      : "Undo last turn tick",
    undone: false,
  };
}

function hasStatus(statuses: ReadonlySet<string> | readonly string[] | undefined, key: string): boolean {
  if (!statuses) return false;
  if (statuses instanceof Set) return statuses.has(key);
  return (statuses as readonly string[]).includes(key);
}

/**
 * Evaluate mandatory turn-start prompts for the incoming active combatant.
 */
export function buildTurnStartStripContext(
  actor: TurnStartActorInput | null | undefined,
  options: { readonly isGM?: boolean } = {},
): TurnStartStripContext {
  if (!actor) {
    return {
      shouldDisplay: false,
      actorId: "",
      actorName: "",
      prompts: [],
      hasTurnTickUndo: false,
      turnTickUndo: null,
    };
  }

  // Privacy & ownership gate: NPCs never show periodic ticks to players
  const viewerAuthorized = actor.hasPlayerOwner ? Boolean(actor.isOwner || options.isGM) : Boolean(options.isGM);
  if (!viewerAuthorized) {
    return {
      shouldDisplay: false,
      actorId: actor.id,
      actorName: actor.name,
      prompts: [],
      hasTurnTickUndo: false,
      turnTickUndo: null,
    };
  }

  const turnTickUndo = resolveActiveTurnTickUndo(actor);
  const hasTurnTickUndo = turnTickUndo !== null;

  const isResolved = (kind: string): boolean => hasStatus(actor.resolvedKinds, kind);
  const lifeState: HpActorLifeState = {
    conScore: actor.conScore,
    hasNoConScore: actor.hasNoConScore,
    isUndead: actor.isUndead,
    isConstruct: actor.isConstruct,
    creatureTypes: actor.creatureTypes,
    hitDice: actor.hitDice,
    energyDrain: actor.energyDrain,
    conDamage: actor.conDamage,
    regenerationAmount: actor.regeneration,
    regenerationSuppressed: actor.regenerationSuppressed,
    statuses: actor.statuses,
  };
  const deathEval = isActorDeadOrDestroyed(actor.hp, lifeState);
  const mythicTier = Math.max(0, Math.trunc(Number(actor.mythicTier ?? 0) || 0));
  const hardToKillActive = !deathEval.destroyedAtZero && (actor.hasHardToKill === true || mythicTier >= 1);
  const effectiveCon = deathEval.conScore ?? (actor.conScore === null ? 0 : (actor.conScore ?? 10));
  const effectiveDeathThreshold = deathEval.destroyedAtZero
    ? 0
    : getDeathThresholdHp(effectiveCon, mythicTier, { hasHardToKill: actor.hasHardToKill });

  // Mythic Hard to Kill (MA p. 11): extends death threshold from `-Con` to `-2 * Con`
  // (non-HP death causes like already-dead, Con=0, Con-damage, energy-drain, or undead/construct<=0 still apply!)
  const isHpOnlyDeath = deathEval.reason === "negative-con-hp";
  const effectiveIsDead = isHpOnlyDeath && hardToKillActive
    ? actor.hp <= effectiveDeathThreshold
    : deathEval.isDead;
  if (effectiveIsDead) {
    return {
      shouldDisplay: hasTurnTickUndo,
      actorId: actor.id,
      actorName: actor.name,
      prompts: [],
      deathThresholdHp: effectiveDeathThreshold,
      hardToKillActive,
      stanceTickResult: null,
      hasTurnTickUndo,
      turnTickUndo,
    };
  }
  const hasActiveRegen = deathEval.hasActiveRegeneration;

  const prompts: TurnStartPrompt[] = [];
  // Mythic Hard to Kill auto-stabilizes below 0 HP (MA p. 11)
  const isStable = hasStatus(actor.statuses, "stable") || hardToKillActive;
  const currentNonlethal = Math.max(0, Math.floor(Number(actor.nonlethal ?? 0) || 0));
  const needsHealing = actor.hp < actor.maxHp || currentNonlethal > 0;
  const energyDrainPenalty = Math.max(0, Math.trunc(Number(actor.energyDrain ?? 0) || 0));

  // 1. Dying stabilization prompt (CRB pp. 190, 562; skipped for Undead/Constructs & while active Regeneration prevents dying)
  if (!deathEval.destroyedAtZero && (!hasActiveRegen || isResolved("regeneration")) && actor.hp < 0 && !isStable && !isResolved("stabilize")) {
    const penalty = Math.abs(Math.floor(actor.hp));
    const detail = energyDrainPenalty > 0
      ? `Con check (${-penalty} HP, ${-energyDrainPenalty} negative level${energyDrainPenalty > 1 ? "s" : ""})`
      : `Con check (${-penalty} penalty)`;
    prompts.push({
      id: "stabilize",
      kind: "stabilize",
      label: "Stabilize (DC 10)",
      detail,
      tone: "crimson",
      actionable: true,
    });
  }

  // 2. Active Bleed prompt
  const bleedFormula = (actor.bleedFormula ?? "").trim();
  if ((bleedFormula || hasStatus(actor.statuses, "bleed")) && !isResolved("bleed")) {
    prompts.push({
      id: "bleed",
      kind: "bleed",
      label: bleedFormula ? `Roll Bleed (${bleedFormula})` : "Roll Bleed",
      formula: bleedFormula || "1d6",
      tone: "crimson",
      actionable: true,
    });
  }

  // 2b. Burning (CRB p. 444: DC 15 Reflex save runs FIRST; success prevents that round's 1d6 fire damage)
  if (hasStatus(actor.statuses, "burning") && !isResolved("burning")) {
    prompts.push({
      id: "burning-extinguish",
      kind: "burning-extinguish",
      label: "Extinguish Fire (Ref DC 15)",
      detail: "Success prevents 1d6 fire this round (+4 if rolling)",
      formula: "1d6",
      tone: "crimson",
      actionable: true,
    });
  }

  // 3. Fast Healing (CRB p. 191, Bestiary 1 p. 300: triggers for missing lethal HP OR active nonlethal damage)
  const fh = Math.max(0, Math.floor(Number(actor.fastHealing ?? 0)));
  if (fh > 0 && needsHealing && !isResolved("fast-healing")) {
    prompts.push({
      id: "fast-healing",
      kind: "fast-healing",
      label: `Apply +${fh} Fast Healing`,
      amount: fh,
      tone: "green",
      actionable: true,
    });
  }

  // 4. Regeneration (honoring suppression from fire/acid etc.; triggers for missing lethal HP OR active nonlethal)
  const regen = Math.max(0, Math.floor(Number(actor.regeneration ?? 0)));
  if (regen > 0 && needsHealing && !isResolved("regeneration")) {
    if (actor.regenerationSuppressed) {
      prompts.push({
        id: "regen-suppressed",
        kind: "regeneration-suppressed",
        label: "Regeneration Suppressed",
        detail: actor.regenerationSuppressedReason ?? "Suppressed this round",
        tone: "slate",
        actionable: false,
      });
    } else {
      prompts.push({
        id: "regeneration",
        kind: "regeneration",
        label: `Apply +${regen} Regen`,
        amount: regen,
        tone: "green",
        actionable: true,
      });
    }
  }

  // 5. Active Concentration spells/buffs
  for (const eff of actor.concentrationEffects ?? []) {
    if (isResolved(`concentration:${eff.id}`) || isResolved(`concentration:conc-${eff.id}`)) {
      continue;
    }
    prompts.push({
      id: `conc-${eff.id}`,
      kind: "concentration",
      label: `Maintain: ${eff.name}`,
      effectId: eff.id,
      tone: "steel",
      actionable: true,
    });
  }

  // 6. Active per-round resource-backed stances (Rage, Bloodrage, Bardic Performance, Inquisitor Bane)
  let stanceTickResult: TurnStartModeTickResult | null = null;
  if ((actor.activeResourceModes?.length ?? 0) > 0 && actor.resourcePools) {
    stanceTickResult = evaluateTurnStartModeTicks({
      activeModes: actor.activeResourceModes!,
      pools: actor.resourcePools,
    });
    for (const entry of stanceTickResult.entries) {
      if (isResolved(`stance-tick:${entry.option}`)) continue;
      prompts.push({
        id: `stance-tick-${entry.poolTag}`,
        kind: "stance-resource-tick",
        label: entry.expired
          ? `End ${entry.poolTag} (0 remaining)`
          : `Maintain ${entry.poolTag} (-${entry.debited}, ${entry.remainingAfter} left)`,
        detail: entry.expired
          ? "Resource pool depleted; mode ends at turn start."
          : `Consumes ${entry.debited} round(s) at turn start.`,
        tone: entry.expired ? "crimson" : "steel",
        amount: entry.debited,
        effectId: entry.option,
        actionable: true,
      });
    }
  }

  return {
    shouldDisplay: prompts.length > 0 || hasTurnTickUndo,
    actorId: actor.id,
    actorName: actor.name,
    prompts,
    deathThresholdHp: effectiveDeathThreshold,
    hardToKillActive,
    stanceTickResult,
    hasTurnTickUndo,
    turnTickUndo,
  };
}

/* -------------------------------------------------------------------------- */
/*  Core Barbarian & Bloodrager Rage-Drop Death Guard (CRB p. 32 / ACG p. 16) */
/* -------------------------------------------------------------------------- */

export interface RageDropHazardInput {
  readonly currentHp: number;
  readonly barbarianLevel: number;
  /** Bloodrager class level (ACG p. 16 Bloodrage also grants real Con HP +4/+6/+8 -> Sudden Death cliff). */
  readonly bloodragerLevel?: number;
  /** Mode key being toggled off (`self:mode:rage` or `self:mode:bloodrage`). */
  readonly modeOption?: "self:mode:rage" | "self:mode:bloodrage";
  /** Total character Hit Dice (multiclass Core Barbarians/Bloodragers lose `floor(conBonus/2) * totalHitDice`). Defaults to class level. */
  readonly totalHitDice?: number;
  readonly isUnchainedBarbarian: boolean;
  readonly rageConBonus?: number;
}

export interface RageDropHazardResult {
  readonly hazardous: boolean;
  readonly hpLoss: number;
  readonly projectedHp: number;
  readonly warningText: string | null;
}

/**
 * Evaluate whether ending Rage or Bloodrage on a Core Barbarian or Bloodrager (whose Rage grants
 * +Con HP rather than temp HP) would drop the character to `<= 0` HP (Sudden Barbarian Death Syndrome!).
 * Uses class level for the Con bonus tier (+4/+6/+8 at L1/L11/L20) and `totalHitDice` for total HP loss.
 * Unchained Barbarians use temporary HP so dropping Rage never drops real HP.
 */
export function evaluateRageDropHazard(input: RageDropHazardInput): RageDropHazardResult {
  const isBloodrage = input.modeOption === "self:mode:bloodrage" || ((input.bloodragerLevel ?? 0) > 0 && input.barbarianLevel <= 0);
  const effectiveClassLvl = Math.max(
    0,
    Math.floor(Number(isBloodrage ? (input.bloodragerLevel ?? input.barbarianLevel) : input.barbarianLevel)),
  );
  if ((!isBloodrage && input.isUnchainedBarbarian) || effectiveClassLvl <= 0) {
    return { hazardous: false, hpLoss: 0, projectedHp: input.currentHp, warningText: null };
  }
  const totalHd = Math.max(
    effectiveClassLvl,
    Math.floor(Number(input.totalHitDice ?? effectiveClassLvl)) || effectiveClassLvl,
  );
  const conBonus = input.rageConBonus !== undefined
    ? Math.max(0, Math.floor(input.rageConBonus))
    : (effectiveClassLvl >= 20 ? 8 : effectiveClassLvl >= 11 ? 6 : 4);
  const hpLoss = Math.floor(conBonus / 2) * totalHd;
  const projectedHp = input.currentHp - hpLoss;
  const hazardous = projectedHp <= 0;
  const modeName = isBloodrage ? "Bloodrage" : "Core Rage";
  const warningText = hazardous
    ? `Ending ${modeName} removes ${hpLoss} max/current HP (${input.currentHp} → ${projectedHp} HP). End ${modeName} anyway?`
    : null;
  return { hazardous, hpLoss, projectedHp, warningText };
}
