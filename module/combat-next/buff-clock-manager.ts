/**
 * Pure-TypeScript PF1e-Next Buff Clock & World-Time Manager (Phase 2-3).
 *
 * Deterministic World-Time and Combat-Round clock engine — zero Foundry VTT globals.
 *
 * Fixes audited `pf1-core` defects (`RE-020`, `RE-033`, `RE-041`):
 * - Tracks buffs globally across ALL actors regardless of active scene.
 * - Defaults buff expiration to the **caster's turn start** (CRB p. 178) keyed by
 *   `casterId` (resilient to initiative ties, Delay, and Ready).
 * - Supports all canonical PF1e durations: `round/level`, `minute/level`,
 *   `10 min/level`, `hour/level`, `fixed-rounds`, `concentration` (with optional
 *   linger rounds), and `permanent`.
 * - Triggers turn-start `Bleed`, `Fast Healing`, and `Regeneration` (with exact
 *   suppression by damage types such as fire/acid for Trolls).
 * - Emits clean, minimal duration-ring metadata (`fractionRemaining`, `shortLabel`
 *   like `"4r"`, `"8m"`, `"3h"`, `"C"`, `"∞"`) with zero sheet clutter.
 *
 * Provenance: original_book_verified: false.
 */

export const SECONDS_PER_ROUND = 6;
export const SECONDS_PER_MINUTE = 60;
export const SECONDS_PER_HOUR = 3_600;
export const SECONDS_PER_DAY = 86_400;
export const REST_8H_SECONDS = 8 * SECONDS_PER_HOUR;

export type BuffDurationKind =
  | "round/level"
  | "minute/level"
  | "10 min/level"
  | "hour/level"
  | "day/level"
  | "fixed-rounds"
  | "fixed-minutes"
  | "fixed-hours"
  | "fixed-days"
  | "concentration"
  | "permanent";

export type BuffExpiryTiming = "caster-turn-start" | "target-turn-start" | "target-turn-end";

export interface BuffDurationSpec {
  readonly kind: BuffDurationKind;
  /** Caster level used for per-level durations (defaults to `1`). */
  readonly casterLevel?: number;
  /** Explicit round count used for `fixed-rounds` (defaults to `1`). */
  readonly rounds?: number;
  /** Explicit minute count used for `fixed-minutes` (defaults to `1`). */
  readonly minutes?: number;
  /** Explicit hour count used for `fixed-hours` (defaults to `1`). */
  readonly hours?: number;
  /** Explicit day count used for `fixed-days` (defaults to `1`). */
  readonly days?: number;
  /** Optional duration multiplier (e.g. `2` for Extend Spell; defaults to `1`). */
  readonly multiplier?: number;
  /** Extra linger rounds after dropping concentration (e.g. Silent Image +2r; defaults to `0`). */
  readonly concentrationPlusRounds?: number;
  /** Optional maximum duration cap in seconds for concentration effects (e.g. "concentration, up to 1 min/level"). */
  readonly maxDurationSeconds?: number | null;
}

export interface TimedBuffInput {
  readonly id: string;
  readonly name: string;
  readonly targetId: string;
  readonly casterId: string;
  readonly duration: BuffDurationSpec;
  /** Defaults to `"caster-turn-start"` per PF1e CRB p. 178. */
  readonly expiryTiming?: BuffExpiryTiming;
  readonly sourceTag?: string;
  readonly concentrationActionCost?: "standard" | "move" | "swift";
  /** Originating initiative count when cast in combat (CRB p. 178). */
  readonly originInitiative?: number | null;
  /** Originating order index in `initiativeOrder` when cast in combat. */
  readonly originOrderIndex?: number | null;
}

export interface TimedBuff {
  readonly id: string;
  readonly name: string;
  readonly targetId: string;
  readonly casterId: string;
  readonly sourceTag: string;
  readonly durationKind: BuffDurationKind;
  readonly expiryTiming: BuffExpiryTiming;
  readonly startedAtSeconds: number;
  readonly totalDurationSeconds: number | null;
  readonly expiresAtSeconds: number | null;
  readonly startedRound: number | null;
  readonly expiresOnRound: number | null;
  readonly originInitiative: number | null;
  readonly originOrderIndex: number | null;
  readonly concentrationState: "none" | "active" | "lingering";
  readonly concentrationPlusRounds: number;
  readonly concentrationActionCost: "standard" | "move" | "swift";
  readonly maxDurationSeconds: number | null;
}

export interface ActorBleedState {
  readonly amount: number;
  /** Optional dice formula (e.g. `"2d6"`, `"1d4"`). */
  readonly formula?: string;
  readonly damageType?: string;
}

export interface ActorRegenerationState {
  readonly amount: number;
  readonly suppressedByDamageTypes: readonly string[];
  readonly suppressedTurnsRemaining: number;
  readonly lastSuppressedBy: string | null;
}

export interface PeriodicActorState {
  readonly actorId: string;
  readonly name: string;
  readonly hp: number;
  readonly maxHp: number;
  /** Living Constitution score, or `null` for Undead/Constructs (destroyed at `<= 0 HP`, Bestiary pp. 307, 309). */
  readonly conScore: number | null;
  readonly isDead: boolean;
  readonly isNonLiving: boolean;
  readonly bleed: ActorBleedState | null;
  readonly fastHealing: number;
  readonly regeneration: ActorRegenerationState | null;
}

export interface PeriodicActorInput {
  readonly actorId: string;
  readonly name: string;
  readonly hp: number;
  readonly maxHp: number;
  /** Pass `null` explicitly for Undead/Constructs (never coerced to `10`). */
  readonly conScore?: number | null;
  readonly isDead?: boolean;
  readonly isNonLiving?: boolean;
  readonly isUndead?: boolean;
  readonly isConstruct?: boolean;
  readonly bleed?: ActorBleedState | null;
  readonly fastHealing?: number;
  readonly regeneration?: {
    readonly amount: number;
    readonly suppressedByDamageTypes: readonly string[];
    readonly suppressedTurnsRemaining?: number;
    readonly lastSuppressedBy?: string | null;
  } | null;
}

export interface BuffClockState {
  readonly worldTimeSeconds: number;
  readonly inCombat: boolean;
  readonly round: number;
  readonly initiativeOrder: readonly string[];
  /** Optional map of combatant `actorId -> initiative score` for CRB p. 178 originating-count Delay/Ready expiry. */
  readonly initiativeScores: Readonly<Record<string, number>>;
  readonly activeTurnIndex: number;
  readonly buffs: readonly TimedBuff[];
  readonly actors: Readonly<Record<string, PeriodicActorState>>;
}

export interface DurationRingMetadata {
  readonly buffId: string;
  readonly name: string;
  /** Value in `[0, 1]` representing remaining duration arc. */
  readonly fractionRemaining: number;
  /** Compact zero-clutter badge label (e.g. `"4r"`, `"8m"`, `"3h"`, `"C"`, `"∞"`). */
  readonly shortLabel: string;
  readonly remainingSeconds: number | null;
  readonly remainingRounds: number | null;
  readonly isExpiringSoon: boolean;
  readonly isConcentration: boolean;
  readonly isPermanent: boolean;
}

export type BuffClockEvent =
  | {
    readonly kind: "buff-expired";
    readonly buffId: string;
    readonly buffName: string;
    readonly targetId: string;
    readonly casterId: string;
    readonly reason: "duration-elapsed" | "concentration-dropped" | "rest-broke-concentration" | "max-duration-reached";
  }
  | {
    readonly kind: "concentration-prompt";
    readonly buffId: string;
    readonly buffName: string;
    readonly casterId: string;
    readonly targetId: string;
    readonly actionCost: "standard" | "move" | "swift";
    readonly lingerRounds: number;
  }
  | {
    readonly kind: "bleed-tick";
    readonly actorId: string;
    readonly actorName: string;
    readonly damage: number;
    readonly damageType: string;
    readonly hpBefore: number;
    readonly hpAfter: number;
  }
  | {
    readonly kind: "fast-healing-tick";
    readonly actorId: string;
    readonly actorName: string;
    readonly amountHealed: number;
    readonly hpBefore: number;
    readonly hpAfter: number;
  }
  | {
    readonly kind: "regeneration-tick";
    readonly actorId: string;
    readonly actorName: string;
    readonly amountHealed: number;
    readonly hpBefore: number;
    readonly hpAfter: number;
  }
  | {
    readonly kind: "regeneration-suppressed";
    readonly actorId: string;
    readonly actorName: string;
    readonly suppressedBy: string;
    readonly hpBefore: number;
    readonly hpAfter: number;
  }
  | {
    readonly kind: "rest-completed";
    readonly hoursRested: number;
    readonly worldTimeSeconds: number;
  };

export interface ClockAdvanceResult {
  readonly state: BuffClockState;
  readonly expiredBuffs: readonly TimedBuff[];
  readonly events: readonly BuffClockEvent[];
}

export interface WorldTimeDelta {
  readonly seconds?: number;
  readonly minutes?: number;
  readonly hours?: number;
  readonly rest8h?: boolean;
  /** Explicitly break all active concentration effects during this time jump. */
  readonly breakConcentration?: boolean;
}

/* -------------------------------------------------------------------------- */
/*  Duration Computation & Minimal Ring Formatting                            */
/* -------------------------------------------------------------------------- */

/**
 * Computes the exact duration in seconds for any PF1e buff duration specification.
 * Returns `null` for `permanent` or open-ended `concentration` durations.
 */
export function computeDurationSeconds(spec: BuffDurationSpec): number | null {
  const mult = Math.max(1, spec.multiplier ?? 1);
  const cl = Math.max(1, Math.floor(spec.casterLevel ?? 1));

  switch (spec.kind) {
    case "round/level":
      return cl * SECONDS_PER_ROUND * mult;
    case "minute/level":
      return cl * SECONDS_PER_MINUTE * mult;
    case "10 min/level":
      return cl * 10 * SECONDS_PER_MINUTE * mult;
    case "hour/level":
      return cl * SECONDS_PER_HOUR * mult;
    case "day/level":
      return cl * SECONDS_PER_DAY * mult;
    case "fixed-rounds": {
      const rounds = Math.max(1, Math.floor(spec.rounds ?? 1));
      return rounds * SECONDS_PER_ROUND * mult;
    }
    case "fixed-minutes": {
      const minutes = Math.max(1, Math.floor(spec.minutes ?? 1));
      return minutes * SECONDS_PER_MINUTE * mult;
    }
    case "fixed-hours": {
      const hours = Math.max(1, Math.floor(spec.hours ?? 1));
      return hours * SECONDS_PER_HOUR * mult;
    }
    case "fixed-days": {
      const days = Math.max(1, Math.floor(spec.days ?? 1));
      return days * SECONDS_PER_DAY * mult;
    }
    case "concentration":
      return null;
    case "permanent":
      return null;
  }
}

/**
 * Formats a compact, zero-clutter short duration label (`"4r"`, `"8m"`, `"3h"`, `"2d"`, `"∞"`).
 */
export function formatShortDurationLabel(
  remainingSeconds: number | null,
  options: { readonly isPermanent?: boolean; readonly isConcentration?: boolean } = {},
): string {
  if (options.isPermanent) return "∞";
  if (options.isConcentration && remainingSeconds === null) return "C";
  if (remainingSeconds === null) return "∞";

  const clamped = Math.max(0, Math.ceil(remainingSeconds));
  if (clamped === 0) return "0r";
  if (clamped < SECONDS_PER_MINUTE) {
    return `${Math.ceil(clamped / SECONDS_PER_ROUND)}r`;
  }
  if (clamped < SECONDS_PER_HOUR) {
    return `${Math.ceil(clamped / SECONDS_PER_MINUTE)}m`;
  }
  if (clamped < SECONDS_PER_DAY) {
    return `${Math.ceil(clamped / SECONDS_PER_HOUR)}h`;
  }
  return `${Math.ceil(clamped / SECONDS_PER_DAY)}d`;
}

/**
 * Computes clean, minimal duration-ring metadata for a single buff at the given clock state.
 */
export function getDurationRingMetadata(
  buff: TimedBuff,
  worldTimeSeconds: number,
  currentRound?: number | null,
): DurationRingMetadata {
  if (buff.durationKind === "permanent") {
    return {
      buffId: buff.id,
      name: buff.name,
      fractionRemaining: 1,
      shortLabel: "∞",
      remainingSeconds: null,
      remainingRounds: null,
      isExpiringSoon: false,
      isConcentration: false,
      isPermanent: true,
    };
  }

  if (buff.concentrationState === "active") {
    const capRemaining = buff.maxDurationSeconds !== null
      ? Math.max(0, buff.startedAtSeconds + buff.maxDurationSeconds - worldTimeSeconds)
      : null;
    const fraction = buff.maxDurationSeconds !== null && buff.maxDurationSeconds > 0 && capRemaining !== null
      ? Math.max(0, Math.min(1, capRemaining / buff.maxDurationSeconds))
      : 1;
    return {
      buffId: buff.id,
      name: buff.name,
      fractionRemaining: fraction,
      shortLabel: "C",
      remainingSeconds: capRemaining,
      remainingRounds: capRemaining !== null ? Math.ceil(capRemaining / SECONDS_PER_ROUND) : null,
      isExpiringSoon: capRemaining !== null && capRemaining <= SECONDS_PER_ROUND,
      isConcentration: true,
      isPermanent: false,
    };
  }

  let remainingSeconds = buff.expiresAtSeconds !== null
    ? Math.max(0, buff.expiresAtSeconds - worldTimeSeconds)
    : 0;

  if (
    currentRound !== undefined
    && currentRound !== null
    && buff.expiresOnRound !== null
    && buff.totalDurationSeconds !== null
  ) {
    const roundRemaining = Math.max(0, buff.expiresOnRound - currentRound);
    const roundSeconds = roundRemaining * SECONDS_PER_ROUND;
    if (roundSeconds > remainingSeconds) {
      remainingSeconds = roundSeconds;
    }
  }

  const remainingRounds = Math.ceil(remainingSeconds / SECONDS_PER_ROUND);
  const total = buff.totalDurationSeconds && buff.totalDurationSeconds > 0
    ? buff.totalDurationSeconds
    : Math.max(SECONDS_PER_ROUND, remainingSeconds);
  const fractionRemaining = Math.max(0, Math.min(1, remainingSeconds / total));

  return {
    buffId: buff.id,
    name: buff.name,
    fractionRemaining,
    shortLabel: formatShortDurationLabel(remainingSeconds),
    remainingSeconds,
    remainingRounds,
    isExpiringSoon: remainingRounds <= 1,
    isConcentration: buff.concentrationState === "lingering",
    isPermanent: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  State Creation & Actor / Buff Mutations (Pure Functional)                 */
/* -------------------------------------------------------------------------- */

function isPeriodicActorDead(actor: PeriodicActorState): boolean {
  if (actor.isDead) return true;
  if (actor.isNonLiving || actor.conScore === null) {
    return actor.hp <= 0;
  }
  const hasActiveRegen = Boolean(
    actor.regeneration
    && actor.regeneration.amount > 0
    && actor.regeneration.suppressedTurnsRemaining <= 0,
  );
  if (hasActiveRegen) {
    return false;
  }
  return actor.hp <= -actor.conScore;
}

function rollSimpleDiceFormula(formula: string): number {
  const m = /^\s*(\d+)\s*d\s*(\d+)(?:\s*([+-])\s*(\d+))?\s*$/i.exec(formula);
  if (!m) {
    const n = Number(formula);
    return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  }
  const count = Math.max(1, Number(m[1]));
  const sides = Math.max(1, Number(m[2]));
  const sign = m[3] === "-" ? -1 : 1;
  const bonus = m[4] ? Number(m[4]) * sign : 0;
  let total = bonus;
  for (let i = 0; i < count; i += 1) {
    total += 1 + Math.floor(Math.random() * sides);
  }
  return Math.max(0, total);
}

function normalizePeriodicActor(input: PeriodicActorInput): PeriodicActorState {
  const isNonLiving = Boolean(
    input.isNonLiving
    || input.isUndead
    || input.isConstruct
    || input.conScore === null,
  );
  const conScore: number | null = isNonLiving || input.conScore === null
    ? null
    : (input.conScore === undefined ? 10 : Math.max(0, Math.floor(input.conScore)));
  const regen = input.regeneration
    ? {
        amount: Math.max(0, Math.floor(input.regeneration.amount)),
        suppressedByDamageTypes: input.regeneration.suppressedByDamageTypes.map((t) => t.trim().toLowerCase()),
        suppressedTurnsRemaining: Math.max(0, Math.floor(input.regeneration.suppressedTurnsRemaining ?? 0)),
        lastSuppressedBy: input.regeneration.lastSuppressedBy ?? null,
      }
    : null;
  const baseState: PeriodicActorState = {
    actorId: input.actorId,
    name: input.name,
    hp: input.hp,
    maxHp: input.maxHp,
    conScore,
    isDead: Boolean(input.isDead),
    isNonLiving,
    bleed: input.bleed ? { ...input.bleed } : null,
    fastHealing: Math.max(0, Math.floor(input.fastHealing ?? 0)),
    regeneration: regen,
  };
  return {
    ...baseState,
    isDead: baseState.isDead || isPeriodicActorDead(baseState),
  };
}

export function createBuffClockState(options: {
  readonly worldTimeSeconds?: number;
  readonly inCombat?: boolean;
  readonly round?: number;
  readonly initiativeOrder?: readonly string[];
  readonly initiativeScores?: Readonly<Record<string, number>>;
  readonly activeTurnIndex?: number;
  readonly actors?: readonly PeriodicActorInput[];
} = {}): BuffClockState {
  const initiativeOrder = [...(options.initiativeOrder ?? [])];
  const initiativeScores: Record<string, number> = { ...(options.initiativeScores ?? {}) };
  const inCombat = options.inCombat ?? initiativeOrder.length > 0;
  const actors: Record<string, PeriodicActorState> = {};
  for (const actor of options.actors ?? []) {
    actors[actor.actorId] = normalizePeriodicActor(actor);
  }
  return {
    worldTimeSeconds: Math.max(0, Math.floor(options.worldTimeSeconds ?? 0)),
    inCombat,
    round: inCombat ? Math.max(1, Math.floor(options.round ?? 1)) : Math.max(0, Math.floor(options.round ?? 0)),
    initiativeOrder,
    initiativeScores,
    activeTurnIndex: initiativeOrder.length > 0
      ? Math.max(0, Math.min(initiativeOrder.length - 1, Math.floor(options.activeTurnIndex ?? 0)))
      : 0,
    buffs: [],
    actors,
  };
}

/**
 * Updates a combatant's initiative score (e.g. after Delay or Ready) and re-sorts `initiativeOrder`
 * while preserving the current active combatant index. Existing round-measured buffs retain their
 * original `originInitiative` per CRB p. 178.
 */
export function updateCombatantInitiative(
  state: BuffClockState,
  actorId: string,
  newInitiative: number,
): BuffClockState {
  const activeActorId = state.initiativeOrder[state.activeTurnIndex] ?? null;
  const nextScores: Record<string, number> = {
    ...state.initiativeScores,
    [actorId]: newInitiative,
  };
  const baseOrder = state.initiativeOrder.includes(actorId)
    ? [...state.initiativeOrder]
    : [...state.initiativeOrder, actorId];
  const nextOrder = [...baseOrder].sort((a, b) => {
    const scoreA = nextScores[a] ?? -Infinity;
    const scoreB = nextScores[b] ?? -Infinity;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return baseOrder.indexOf(a) - baseOrder.indexOf(b);
  });
  const nextActiveIdx = activeActorId ? Math.max(0, nextOrder.indexOf(activeActorId)) : state.activeTurnIndex;
  return {
    ...state,
    initiativeScores: nextScores,
    initiativeOrder: nextOrder,
    activeTurnIndex: nextActiveIdx,
  };
}

export function registerActorState(state: BuffClockState, actor: PeriodicActorInput): BuffClockState {
  return {
    ...state,
    actors: {
      ...state.actors,
      [actor.actorId]: normalizePeriodicActor(actor),
    },
  };
}

/**
 * Adds a new timed buff to the clock state, anchored to current world time and combat round.
 */
export function addTimedBuff(state: BuffClockState, input: TimedBuffInput): BuffClockState {
  const durationSeconds = computeDurationSeconds(input.duration);
  const isConcentration = input.duration.kind === "concentration";
  const expiryTiming: BuffExpiryTiming = input.expiryTiming ?? "caster-turn-start";
  const durationRounds = durationSeconds !== null ? Math.ceil(durationSeconds / SECONDS_PER_ROUND) : null;

  const casterOrderIdx = state.inCombat ? state.initiativeOrder.indexOf(input.casterId) : -1;
  const originInitiative = input.originInitiative !== undefined
    ? input.originInitiative
    : (state.inCombat && typeof state.initiativeScores[input.casterId] === "number"
      ? state.initiativeScores[input.casterId]!
      : null);
  const originOrderIndex = input.originOrderIndex !== undefined
    ? input.originOrderIndex
    : (casterOrderIdx >= 0 ? casterOrderIdx : null);

  const buff: TimedBuff = {
    id: input.id,
    name: input.name,
    targetId: input.targetId,
    casterId: input.casterId,
    sourceTag: input.sourceTag ?? `buff:${input.id}`,
    durationKind: input.duration.kind,
    expiryTiming,
    startedAtSeconds: state.worldTimeSeconds,
    totalDurationSeconds: durationSeconds,
    expiresAtSeconds: durationSeconds !== null ? state.worldTimeSeconds + durationSeconds : null,
    startedRound: state.inCombat ? state.round : null,
    expiresOnRound: state.inCombat && durationRounds !== null ? state.round + durationRounds : null,
    originInitiative,
    originOrderIndex,
    concentrationState: isConcentration ? "active" : "none",
    concentrationPlusRounds: Math.max(0, Math.floor(input.duration.concentrationPlusRounds ?? 0)),
    concentrationActionCost: input.concentrationActionCost ?? "standard",
    maxDurationSeconds: input.duration.maxDurationSeconds ?? null,
  };

  // CRB p. 206: You cannot concentrate on two spells simultaneously. Casting a new concentration
  // spell drops any prior active concentration spell by the same caster (lingering if applicable).
  const nextBuffs: TimedBuff[] = [];
  for (const existing of state.buffs) {
    if (existing.id === input.id) continue;
    if (isConcentration && existing.casterId === input.casterId && existing.concentrationState === "active") {
      if (existing.concentrationPlusRounds > 0) {
        const lingerSeconds = existing.concentrationPlusRounds * SECONDS_PER_ROUND;
        nextBuffs.push({
          ...existing,
          concentrationState: "lingering",
          startedAtSeconds: state.worldTimeSeconds,
          totalDurationSeconds: lingerSeconds,
          expiresAtSeconds: state.worldTimeSeconds + lingerSeconds,
          startedRound: state.inCombat ? state.round : null,
          expiresOnRound: state.inCombat ? state.round + existing.concentrationPlusRounds : null,
        });
      }
      continue;
    }
    nextBuffs.push(existing);
  }
  nextBuffs.push(buff);

  return {
    ...state,
    buffs: nextBuffs,
  };
}

/**
 * Records incoming damage on an actor and suppresses Regeneration for the actor's next turn
 * if the damage type matches any of its suppressing types (e.g. fire or acid for a Troll).
 */
export function recordDamageForClock(
  state: BuffClockState,
  actorId: string,
  damageAmount: number,
  damageType: string,
): BuffClockState {
  const actor = state.actors[actorId];
  if (!actor) return state;

  const normalizedType = damageType.trim().toLowerCase();
  const nextHp = actor.hp - Math.max(0, Math.floor(damageAmount));
  let nextRegen = actor.regeneration;

  if (nextRegen && damageAmount > 0 && nextRegen.suppressedByDamageTypes.includes(normalizedType)) {
    nextRegen = {
      ...nextRegen,
      suppressedTurnsRemaining: Math.max(nextRegen.suppressedTurnsRemaining, 1),
      lastSuppressedBy: normalizedType,
    };
  }

  const updatedActor: PeriodicActorState = {
    ...actor,
    hp: nextHp,
    regeneration: nextRegen,
  };
  const nowDead = actor.isDead || isPeriodicActorDead(updatedActor);

  return {
    ...state,
    actors: {
      ...state.actors,
      [actorId]: {
        ...updatedActor,
        isDead: nowDead,
      },
    },
  };
}

/**
 * Stops active bleed on an actor (e.g. after magical healing or DC 15 Heal check).
 */
export function stopActorBleed(state: BuffClockState, actorId: string): BuffClockState {
  const actor = state.actors[actorId];
  if (!actor || !actor.bleed) return state;
  return {
    ...state,
    actors: {
      ...state.actors,
      [actorId]: {
        ...actor,
        bleed: null,
      },
    },
  };
}

/**
 * Drops concentration on an active concentration buff.
 * If `concentrationPlusRounds > 0`, transitions cleanly into a lingering countdown;
 * otherwise immediately expires the buff.
 */
export function dropConcentrationBuff(
  state: BuffClockState,
  buffId: string,
): ClockAdvanceResult {
  const buff = state.buffs.find((b) => b.id === buffId);
  if (!buff || buff.concentrationState !== "active") {
    return { state, expiredBuffs: [], events: [] };
  }

  if (buff.concentrationPlusRounds > 0) {
    const lingerSeconds = buff.concentrationPlusRounds * SECONDS_PER_ROUND;
    const updated: TimedBuff = {
      ...buff,
      concentrationState: "lingering",
      startedAtSeconds: state.worldTimeSeconds,
      totalDurationSeconds: lingerSeconds,
      expiresAtSeconds: state.worldTimeSeconds + lingerSeconds,
      startedRound: state.inCombat ? state.round : null,
      expiresOnRound: state.inCombat ? state.round + buff.concentrationPlusRounds : null,
    };
    return {
      state: {
        ...state,
        buffs: state.buffs.map((b) => (b.id === buffId ? updated : b)),
      },
      expiredBuffs: [],
      events: [],
    };
  }

  return {
    state: {
      ...state,
      buffs: state.buffs.filter((b) => b.id !== buffId),
    },
    expiredBuffs: [buff],
    events: [
      {
        kind: "buff-expired",
        buffId: buff.id,
        buffName: buff.name,
        targetId: buff.targetId,
        casterId: buff.casterId,
        reason: "concentration-dropped",
      },
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*  Turn-Start / Turn-End Processing Helpers                                  */
/* -------------------------------------------------------------------------- */

function processActorTurnStart(
  state: BuffClockState,
  actorId: string,
  events: BuffClockEvent[],
  expiredBuffs: TimedBuff[],
): BuffClockState {
  const inInitiative = new Set(state.initiativeOrder);
  const survivingBuffs: TimedBuff[] = [];

  for (const buff of state.buffs) {
    if (buff.durationKind === "permanent") {
      survivingBuffs.push(buff);
      continue;
    }

    // Active concentration check on caster turn start
    if (buff.concentrationState === "active") {
      if (
        buff.maxDurationSeconds !== null
        && state.worldTimeSeconds >= buff.startedAtSeconds + buff.maxDurationSeconds
      ) {
        expiredBuffs.push(buff);
        events.push({
          kind: "buff-expired",
          buffId: buff.id,
          buffName: buff.name,
          targetId: buff.targetId,
          casterId: buff.casterId,
          reason: "max-duration-reached",
        });
        continue;
      }

      if (buff.casterId === actorId) {
        events.push({
          kind: "concentration-prompt",
          buffId: buff.id,
          buffName: buff.name,
          casterId: buff.casterId,
          targetId: buff.targetId,
          actionCost: buff.concentrationActionCost,
          lingerRounds: buff.concentrationPlusRounds,
        });
      }
      survivingBuffs.push(buff);
      continue;
    }

    // Standard timed buff expiration on originating initiative count / caster turn start (CRB p. 178)
    const ownerActorId = buff.expiryTiming === "target-turn-start"
      ? buff.targetId
      : (buff.expiryTiming === "caster-turn-start" ? buff.casterId : null);

    let shouldExpire = false;
    if (ownerActorId !== null) {
      const isOwnerTurn = ownerActorId === actorId;
      const ownerTrackedInCombat = inInitiative.has(ownerActorId);
      const currentActorInit = state.initiativeScores[actorId];

      if (buff.expiryTiming === "caster-turn-start" && buff.expiresOnRound !== null) {
        if (state.round > buff.expiresOnRound) {
          // Catches Ready jumps or skipped caster turns across a round wrap
          shouldExpire = true;
        } else if (state.round === buff.expiresOnRound) {
          if (buff.originInitiative !== null && typeof currentActorInit === "number") {
            if (currentActorInit < buff.originInitiative) {
              // Originating initiative count was already crossed (e.g. caster Delayed to lower count)
              shouldExpire = true;
            } else if (currentActorInit === buff.originInitiative) {
              const casterCurrentInit = state.initiativeScores[buff.casterId];
              shouldExpire = isOwnerTurn || (typeof casterCurrentInit === "number" && casterCurrentInit !== buff.originInitiative);
            }
          } else if (isOwnerTurn) {
            shouldExpire = true;
          }
        }
      } else if (isOwnerTurn) {
        if (buff.expiresOnRound !== null) {
          shouldExpire = state.round >= buff.expiresOnRound;
        } else if (buff.expiresAtSeconds !== null) {
          shouldExpire = state.worldTimeSeconds >= buff.expiresAtSeconds;
        }
      } else if (!ownerTrackedInCombat && buff.expiresAtSeconds !== null) {
        shouldExpire = state.worldTimeSeconds >= buff.expiresAtSeconds;
      }
    }

    if (shouldExpire) {
      expiredBuffs.push(buff);
      events.push({
        kind: "buff-expired",
        buffId: buff.id,
        buffName: buff.name,
        targetId: buff.targetId,
        casterId: buff.casterId,
        reason: "duration-elapsed",
      });
    } else {
      survivingBuffs.push(buff);
    }
  }

  let nextActors = state.actors;
  const actor = state.actors[actorId];

  // CRITICAL RAW GUARD: Dead/destroyed actors NEVER regenerate, fast-heal, or tick Bleed!
  if (actor && !isPeriodicActorDead(actor)) {
    let hp = actor.hp;
    let regen = actor.regeneration;
    let isDead = actor.isDead;

    // 1. Regeneration (turn start — suppressed if hit by fire/acid since last turn; never resurrects dead actors)
    if (regen && regen.amount > 0) {
      if (regen.suppressedTurnsRemaining > 0) {
        const suppressedBy = regen.lastSuppressedBy ?? regen.suppressedByDamageTypes[0] ?? "suppressed";
        events.push({
          kind: "regeneration-suppressed",
          actorId: actor.actorId,
          actorName: actor.name,
          suppressedBy,
          hpBefore: hp,
          hpAfter: hp,
        });
        const remaining = regen.suppressedTurnsRemaining - 1;
        regen = {
          ...regen,
          suppressedTurnsRemaining: remaining,
          lastSuppressedBy: remaining > 0 ? regen.lastSuppressedBy : null,
        };
      } else {
        const hpBefore = hp;
        const healed = Math.max(0, Math.min(regen.amount, actor.maxHp - hp));
        hp += healed;
        events.push({
          kind: "regeneration-tick",
          actorId: actor.actorId,
          actorName: actor.name,
          amountHealed: healed,
          hpBefore,
          hpAfter: hp,
        });
      }
    }

    // 2. Fast Healing (turn start — only while alive)
    if (actor.fastHealing > 0 && !isPeriodicActorDead({ ...actor, hp, regeneration: regen, isDead })) {
      const hpBefore = hp;
      const healed = Math.max(0, Math.min(actor.fastHealing, actor.maxHp - hp));
      hp += healed;
      events.push({
        kind: "fast-healing-tick",
        actorId: actor.actorId,
        actorName: actor.name,
        amountHealed: healed,
        hpBefore,
        hpAfter: hp,
      });
    }

    // 3. Bleed (turn start — CRB p. 565; supports flat amount and dice formula like "2d6")
    if (actor.bleed) {
      const bleedDamage = actor.bleed.formula
        ? rollSimpleDiceFormula(actor.bleed.formula)
        : Math.max(0, Math.floor(actor.bleed.amount));
      if (bleedDamage > 0) {
        const hpBefore = hp;
        hp -= bleedDamage;
        isDead = isDead || isPeriodicActorDead({ ...actor, hp, regeneration: regen, isDead });
        events.push({
          kind: "bleed-tick",
          actorId: actor.actorId,
          actorName: actor.name,
          damage: bleedDamage,
          damageType: actor.bleed.damageType ?? "bleed",
          hpBefore,
          hpAfter: hp,
        });
      }
    }

    if (hp !== actor.hp || regen !== actor.regeneration || isDead !== actor.isDead) {
      nextActors = {
        ...state.actors,
        [actorId]: {
          ...actor,
          hp,
          isDead,
          regeneration: regen,
        },
      };
    }
  }

  return {
    ...state,
    buffs: survivingBuffs,
    actors: nextActors,
  };
}

function processActorTurnEnd(
  state: BuffClockState,
  endingActorId: string,
  events: BuffClockEvent[],
  expiredBuffs: TimedBuff[],
): BuffClockState {
  const surviving: TimedBuff[] = [];
  for (const buff of state.buffs) {
    const matchesTarget = buff.expiryTiming === "target-turn-end" && buff.targetId === endingActorId;
    const expiredByRound = buff.expiresOnRound !== null && state.round >= buff.expiresOnRound;
    const expiredByTime = buff.expiresOnRound === null
      && buff.expiresAtSeconds !== null
      && state.worldTimeSeconds >= buff.expiresAtSeconds;
    if (matchesTarget && (expiredByRound || expiredByTime)) {
      expiredBuffs.push(buff);
      events.push({
        kind: "buff-expired",
        buffId: buff.id,
        buffName: buff.name,
        targetId: buff.targetId,
        casterId: buff.casterId,
        reason: "duration-elapsed",
      });
    } else {
      surviving.push(buff);
    }
  }
  return { ...state, buffs: surviving };
}

/* -------------------------------------------------------------------------- */
/*  Core Clock Advancement API                                                */
/* -------------------------------------------------------------------------- */

/**
 * Advances combat by a single turn along `initiativeOrder`.
 * Wrapping past the last combatant increments `round` by 1 and `worldTimeSeconds` by 6.
 * Fires turn-end expirations for the departing combatant and turn-start expirations,
 * Bleed, Fast Healing, Regeneration, and Concentration prompts for the incoming combatant.
 */
export function advanceCombatTurn(state: BuffClockState): ClockAdvanceResult {
  if (state.initiativeOrder.length === 0) {
    return advanceCombatRound(state, 1);
  }

  const events: BuffClockEvent[] = [];
  const expiredBuffs: TimedBuff[] = [];

  const prevActorId = state.initiativeOrder[state.activeTurnIndex];
  let working = prevActorId
    ? processActorTurnEnd(state, prevActorId, events, expiredBuffs)
    : state;

  let nextTurnIndex = working.activeTurnIndex + 1;
  let nextRound = working.inCombat ? working.round : 1;
  let nextWorldTime = working.worldTimeSeconds;

  if (nextTurnIndex >= working.initiativeOrder.length) {
    nextTurnIndex = 0;
    nextRound += 1;
    nextWorldTime += SECONDS_PER_ROUND;
  }

  working = {
    ...working,
    inCombat: true,
    round: nextRound,
    worldTimeSeconds: nextWorldTime,
    activeTurnIndex: nextTurnIndex,
  };

  const nextActorId = working.initiativeOrder[nextTurnIndex];
  if (nextActorId) {
    working = processActorTurnStart(working, nextActorId, events, expiredBuffs);
  }

  return {
    state: working,
    expiredBuffs,
    events,
  };
}

/**
 * Advances combat by `rounds` complete combat rounds (`rounds * 6` seconds).
 * Evaluates every combatant's turn start in initiative order for each elapsed round,
 * plus expires any timed buffs owned by actors outside `initiativeOrder`.
 */
export function advanceCombatRound(state: BuffClockState, rounds = 1): ClockAdvanceResult {
  const count = Math.max(0, Math.floor(rounds));
  if (count === 0) {
    return { state, expiredBuffs: [], events: [] };
  }

  const events: BuffClockEvent[] = [];
  const expiredBuffs: TimedBuff[] = [];
  let working: BuffClockState = { ...state, inCombat: true };

  if (working.initiativeOrder.length > 0) {
    // Advance exact remaining turns from `activeTurnIndex` across `count` full initiative cycles
    // so no turn in Round N is skipped and no turn is double-processed on the next `advanceCombatTurn()`.
    const totalTurns = count * working.initiativeOrder.length;
    for (let t = 0; t < totalTurns; t += 1) {
      const stepRes = advanceCombatTurn(working);
      working = stepRes.state;
      events.push(...stepRes.events);
      expiredBuffs.push(...stepRes.expiredBuffs);
    }
    return {
      state: working,
      expiredBuffs,
      events,
    };
  }

  for (let r = 0; r < count; r += 1) {
    working = {
      ...working,
      round: working.round + 1,
      worldTimeSeconds: working.worldTimeSeconds + SECONDS_PER_ROUND,
    };

    // No initiative order registered: process periodic states for all registered actors and time-expire buffs
    for (const actorId of Object.keys(working.actors)) {
      working = processActorTurnStart(working, actorId, events, expiredBuffs);
    }
    const remaining: TimedBuff[] = [];
    for (const buff of working.buffs) {
      if (
        buff.durationKind !== "permanent"
        && buff.concentrationState !== "active"
        && buff.expiresAtSeconds !== null
        && working.worldTimeSeconds >= buff.expiresAtSeconds
      ) {
        expiredBuffs.push(buff);
        events.push({
          kind: "buff-expired",
          buffId: buff.id,
          buffName: buff.name,
          targetId: buff.targetId,
          casterId: buff.casterId,
          reason: "duration-elapsed",
        });
      } else {
        remaining.push(buff);
      }
    }
    working = { ...working, buffs: remaining };
  }

  return {
    state: working,
    expiredBuffs,
    events,
  };
}

/**
 * Advances World Time by seconds, minutes, hours, and/or an 8-hour rest (`rest8h`).
 * Auto-expires all elapsed buffs across ALL actors globally (never limited to one scene).
 */
export function advanceWorldTime(
  state: BuffClockState,
  delta: WorldTimeDelta,
): ClockAdvanceResult {
  const deltaSeconds = Math.max(
    0,
    Math.floor(delta.seconds ?? 0)
      + Math.floor(delta.minutes ?? 0) * SECONDS_PER_MINUTE
      + Math.floor(delta.hours ?? 0) * SECONDS_PER_HOUR
      + (delta.rest8h ? REST_8H_SECONDS : 0),
  );

  if (deltaSeconds === 0 && !delta.rest8h && !delta.breakConcentration) {
    return { state, expiredBuffs: [], events: [] };
  }

  const nextWorldTime = state.worldTimeSeconds + deltaSeconds;
  const elapsedRounds = Math.floor(deltaSeconds / SECONDS_PER_ROUND);
  const nextRound = state.inCombat ? state.round + elapsedRounds : state.round;

  const events: BuffClockEvent[] = [];
  const expiredBuffs: TimedBuff[] = [];
  const surviving: TimedBuff[] = [];

  for (const buff of state.buffs) {
    if (buff.durationKind === "permanent") {
      surviving.push(buff);
      continue;
    }

    if (buff.concentrationState === "active") {
      if (delta.rest8h) {
        expiredBuffs.push(buff);
        events.push({
          kind: "buff-expired",
          buffId: buff.id,
          buffName: buff.name,
          targetId: buff.targetId,
          casterId: buff.casterId,
          reason: "rest-broke-concentration",
        });
        continue;
      }
      if (delta.breakConcentration) {
        expiredBuffs.push(buff);
        events.push({
          kind: "buff-expired",
          buffId: buff.id,
          buffName: buff.name,
          targetId: buff.targetId,
          casterId: buff.casterId,
          reason: "concentration-dropped",
        });
        continue;
      }
      if (
        buff.maxDurationSeconds !== null
        && nextWorldTime >= buff.startedAtSeconds + buff.maxDurationSeconds
      ) {
        expiredBuffs.push(buff);
        events.push({
          kind: "buff-expired",
          buffId: buff.id,
          buffName: buff.name,
          targetId: buff.targetId,
          casterId: buff.casterId,
          reason: "max-duration-reached",
        });
        continue;
      }
      surviving.push(buff);
      continue;
    }

    if (buff.expiresAtSeconds !== null && nextWorldTime >= buff.expiresAtSeconds) {
      expiredBuffs.push(buff);
      events.push({
        kind: "buff-expired",
        buffId: buff.id,
        buffName: buff.name,
        targetId: buff.targetId,
        casterId: buff.casterId,
        reason: "duration-elapsed",
      });
    } else {
      surviving.push(buff);
    }
  }

  // On 8-hour rest, clear regeneration suppression counters cleanly
  let nextActors = state.actors;
  if (delta.rest8h) {
    const updatedActors: Record<string, PeriodicActorState> = {};
    for (const [id, actor] of Object.entries(state.actors)) {
      updatedActors[id] = actor.regeneration && actor.regeneration.suppressedTurnsRemaining > 0
        ? {
          ...actor,
          regeneration: {
            ...actor.regeneration,
            suppressedTurnsRemaining: 0,
            lastSuppressedBy: null,
          },
        }
        : actor;
    }
    nextActors = updatedActors;
    events.push({
      kind: "rest-completed",
      hoursRested: 8,
      worldTimeSeconds: nextWorldTime,
    });
  }

  return {
    state: {
      ...state,
      worldTimeSeconds: nextWorldTime,
      round: nextRound,
      buffs: surviving,
      actors: nextActors,
    },
    expiredBuffs,
    events,
  };
}

/* -------------------------------------------------------------------------- */
/*  Stateful Facade: BuffClockManager                                         */
/* -------------------------------------------------------------------------- */

export class BuffClockManager {
  private current: BuffClockState;

  constructor(initial?: Parameters<typeof createBuffClockState>[0]) {
    this.current = createBuffClockState(initial);
  }

  get state(): BuffClockState {
    return this.current;
  }

  get worldTimeSeconds(): number {
    return this.current.worldTimeSeconds;
  }

  get round(): number {
    return this.current.round;
  }

  get activeActorId(): string | null {
    return this.current.initiativeOrder[this.current.activeTurnIndex] ?? null;
  }

  get buffs(): readonly TimedBuff[] {
    return this.current.buffs;
  }

  registerActor(actor: PeriodicActorInput): PeriodicActorState {
    this.current = registerActorState(this.current, actor);
    return this.current.actors[actor.actorId]!;
  }

  getActor(actorId: string): PeriodicActorState | undefined {
    return this.current.actors[actorId];
  }

  addBuff(input: TimedBuffInput): TimedBuff {
    this.current = addTimedBuff(this.current, input);
    return this.current.buffs.find((b) => b.id === input.id)!;
  }

  recordDamageTaken(actorId: string, damageAmount: number, damageType: string): PeriodicActorState | undefined {
    this.current = recordDamageForClock(this.current, actorId, damageAmount, damageType);
    return this.current.actors[actorId];
  }

  stopBleed(actorId: string): PeriodicActorState | undefined {
    this.current = stopActorBleed(this.current, actorId);
    return this.current.actors[actorId];
  }

  dropConcentration(buffId: string): ClockAdvanceResult {
    const res = dropConcentrationBuff(this.current, buffId);
    this.current = res.state;
    return res;
  }

  updateInitiative(actorId: string, newInitiative: number): void {
    this.current = updateCombatantInitiative(this.current, actorId, newInitiative);
  }

  advanceCombatTurn(): ClockAdvanceResult {
    const res = advanceCombatTurn(this.current);
    this.current = res.state;
    return res;
  }

  advanceCombatRound(rounds = 1): ClockAdvanceResult {
    const res = advanceCombatRound(this.current, rounds);
    this.current = res.state;
    return res;
  }

  advanceWorldTime(delta: WorldTimeDelta): ClockAdvanceResult {
    const res = advanceWorldTime(this.current, delta);
    this.current = res.state;
    return res;
  }

  getDurationRing(buffId: string): DurationRingMetadata | null {
    const buff = this.current.buffs.find((b) => b.id === buffId);
    if (!buff) return null;
    return getDurationRingMetadata(
      buff,
      this.current.worldTimeSeconds,
      this.current.inCombat ? this.current.round : null,
    );
  }

  getAllDurationRings(targetId?: string): readonly DurationRingMetadata[] {
    const list = targetId
      ? this.current.buffs.filter((b) => b.targetId === targetId)
      : this.current.buffs;
    return list.map((b) =>
      getDurationRingMetadata(
        b,
        this.current.worldTimeSeconds,
        this.current.inCombat ? this.current.round : null,
      ),
    );
  }
}
