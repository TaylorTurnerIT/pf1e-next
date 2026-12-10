/**
 * Pure-TS Combat Tracker Tactical State Machine & Turn-Flow Hygiene (Phase A3 + B3).
 *
 * Implements:
 * - Round-1 Flat-Footed (`FF`) detection with strict GM Privacy Mode (never exposing NPC Uncanny Dodge to players).
 * - Distinct **PF1e RAW Delay (CRB p. 195)** vs. **GM AFK Hold Turn** (table deferral with return-pointer stack
 *   so returning players keep their original initiative order and never lose 1-round buffs while AFK).
 * - **Ready** action parking.
 * - Privacy-safe **AoO Pips** (zero NPC Combat Reflexes / DEX leaks on player clients).
 * - 1-round stance cleanup (`Charge`, `Lunge`, `Fighting Defensively`, `Total Defense`) at turn start.
 * - Dead-target hygiene (clears ONLY defeated / dead targets, NEVER living unconscious tokens).
 */

export type TurnParkKind = "delay" | "hold" | "ready";

export interface TurnParkFlag {
  readonly kind: TurnParkKind;
  readonly round: number;
  readonly originalInit?: number | null;
  readonly deferredTurnStart?: boolean;
  /** True when the held combatant's turn start already ran in `round` before AFK Hold was invoked. */
  readonly turnStartAlreadyProcessed?: boolean;
  readonly triggerText?: string;
}

export interface ResumeAfterHeldPointer {
  readonly combatantId: string;
  readonly round: number;
}

export interface CombatantTrackerEntry {
  readonly id: string;
  readonly name: string;
  readonly initiative: number | null;
  readonly defeated?: boolean;
  readonly hidden?: boolean;
  readonly isOwner?: boolean;
  readonly hasPlayerOwner?: boolean;
  readonly hasActed?: boolean;
  readonly surpriseOverrideCleared?: boolean;
  readonly hasUncannyDodge?: boolean;
  readonly hasCombatReflexes?: boolean;
  readonly dexMod?: number;
  readonly aoosUsed?: number;
  readonly turnPark?: TurnParkFlag | null;
}

export interface CombatTrackerSnapshot {
  readonly started: boolean;
  readonly round: number;
  readonly turn: number;
  readonly combatants: readonly CombatantTrackerEntry[];
  readonly resumeAfterHeld?: ResumeAfterHeldPointer | null;
}

export interface AoOPipViewModel {
  readonly visible: boolean;
  readonly totalCapacity: number | null;
  readonly usedCount: number;
  readonly remainingCount: number | null;
  readonly redacted: boolean;
}

export interface DelayActionResult {
  readonly combatantId: string;
  readonly newInitiative: number;
  readonly logMessage: string;
}

export interface RunHeldTurnResult {
  readonly targetCombatantId: string;
  readonly resumeAfterHeld: ResumeAfterHeldPointer | null;
  readonly runDeferredTurnStart: boolean;
}

export interface NextTurnResolution {
  readonly action: "resume-held-pointer" | "normal-advance";
  readonly nextCombatantId: string | null;
  readonly clearResumePointer: boolean;
}

export const ONE_ROUND_STANCE_MODES: readonly string[] = Object.freeze([
  "self:mode:charge",
  "self:mode:lunge",
  "self:mode:fighting-defensively",
  "self:mode:total-defense",
]);

/* -------------------------------------------------------------------------- */
/*  Round-1 Flat-Footed (CRB p. 178) & Privacy-Safe AoO Pips                  */
/* -------------------------------------------------------------------------- */

/**
 * Determine whether a combatant is flat-footed because they have not yet acted in Round 1.
 * Under `privacyMode: "player"` on non-owned NPCs, never inspects or reveals `hasUncannyDodge`!
 */
export function isCombatantRound1FlatFooted(
  combat: Pick<CombatTrackerSnapshot, "started" | "round">,
  combatant: Pick<
    CombatantTrackerEntry,
    "hasActed" | "surpriseOverrideCleared" | "hasUncannyDodge" | "isOwner" | "hasPlayerOwner" | "defeated"
  >,
  options: { readonly privacyMode?: "player" | "gm" } = {},
): boolean {
  if (!combat.started || combat.round !== 1) return false;
  if (combatant.defeated) return false;
  if (combatant.hasActed || combatant.surpriseOverrideCleared) return false;

  const privacyMode = options.privacyMode ?? "gm";
  const revealDefenses = privacyMode === "gm" || Boolean(combatant.isOwner || combatant.hasPlayerOwner);
  if (revealDefenses && combatant.hasUncannyDodge) return false;

  return true;
}

/**
 * Compute privacy-safe AoO pip readout for a combatant row.
 * Zero idle clutter: hidden when `aoosUsed === 0` and the viewer does not see Combat Reflexes capacity.
 */
export function buildCombatantAoOPips(
  combatant: Pick<
    CombatantTrackerEntry,
    "isOwner" | "hasPlayerOwner" | "hasCombatReflexes" | "dexMod" | "aoosUsed"
  >,
  options: { readonly isGM?: boolean } = {},
): AoOPipViewModel {
  const used = Math.max(0, Math.floor(Number(combatant.aoosUsed ?? 0)));
  const revealFull = Boolean(options.isGM || combatant.isOwner || combatant.hasPlayerOwner);

  if (!revealFull) {
    // Player viewing NPC: never expose Combat Reflexes or DEX mod; show at most 1 spent dot if visibly spent.
    if (used <= 0) {
      return { visible: false, totalCapacity: null, usedCount: 0, remainingCount: null, redacted: true };
    }
    return { visible: true, totalCapacity: null, usedCount: 1, remainingCount: null, redacted: true };
  }

  const capacity = combatant.hasCombatReflexes
    ? 1 + Math.max(0, Math.floor(Number(combatant.dexMod ?? 0)))
    : 1;
  const visible = used > 0 || Boolean(combatant.hasCombatReflexes);
  return {
    visible,
    totalCapacity: capacity,
    usedCount: Math.min(used, capacity),
    remainingCount: Math.max(0, capacity - used),
    redacted: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  PF1e RAW Delay (CRB p. 195) vs. GM AFK Hold Turn                          */
/* -------------------------------------------------------------------------- */

export function buildDelayParkFlag(combatant: CombatantTrackerEntry, round: number): TurnParkFlag {
  return {
    kind: "delay",
    round,
    originalInit: combatant.initiative,
    deferredTurnStart: false,
  };
}

export function buildReadyParkFlag(
  combatant: CombatantTrackerEntry,
  round: number,
  triggerText = "",
): TurnParkFlag {
  return {
    kind: "ready",
    round,
    originalInit: combatant.initiative,
    deferredTurnStart: false,
    triggerText: triggerText.trim(),
  };
}

export function buildAfkHoldParkFlag(
  combatant: CombatantTrackerEntry,
  round: number,
  options: { readonly turnStartAlreadyProcessed?: boolean } = {},
): TurnParkFlag {
  const alreadyStarted = Boolean(options.turnStartAlreadyProcessed);
  return {
    kind: "hold",
    round,
    originalInit: combatant.initiative,
    deferredTurnStart: !alreadyStarted,
    turnStartAlreadyProcessed: alreadyStarted,
  };
}

/**
 * Compute an initiative score strictly between `activeInit` and the nearest adjacent combatant
 * in `direction` (`"before"` places above `activeInit`, `"after"` places below `activeInit`),
 * so placing a Delayed or Readied combatant NEVER skips past an intermediate neighbor (e.g. `10.01`).
 */
function computeAdjacentInitiativeScore(
  snapshot: CombatTrackerSnapshot,
  movingCombatantId: string,
  activeInit: number,
  direction: "before" | "after",
): number {
  const others = snapshot.combatants
    .filter((c) => c.id !== movingCombatantId && c.initiative !== null)
    .map((c) => Number(c.initiative))
    .filter((n) => Number.isFinite(n));
  const existingSet = new Set(others);

  if (direction === "before") {
    const higher = others.filter((n) => n > activeInit).sort((a, b) => a - b);
    const nextHigher = higher[0];
    if (nextHigher !== undefined && nextHigher <= activeInit + 0.01) {
      let mid = Number(((activeInit + nextHigher) / 2).toFixed(6));
      if (mid <= activeInit || mid >= nextHigher) {
        mid = (activeInit + nextHigher) / 2;
      }
      return mid;
    }
    let candidate = Number((activeInit + 0.01).toFixed(2));
    while (existingSet.has(candidate)) {
      candidate = Number(((activeInit + candidate) / 2).toFixed(6));
      if (candidate <= activeInit) break;
    }
    return candidate;
  }

  const lower = others.filter((n) => n < activeInit).sort((a, b) => b - a);
  const nextLower = lower[0];
  if (nextLower !== undefined && nextLower >= activeInit - 0.01) {
    let mid = Number(((activeInit + nextLower) / 2).toFixed(6));
    if (mid >= activeInit || mid <= nextLower) {
      mid = (activeInit + nextLower) / 2;
    }
    return mid;
  }
  let candidate = Number((activeInit - 0.01).toFixed(2));
  while (existingSet.has(candidate)) {
    candidate = Number(((activeInit + candidate) / 2).toFixed(6));
    if (candidate >= activeInit) break;
  }
  return candidate;
}

/**
 * Compute permanent new initiative when a Delayed combatant clicks `Act Now` (CRB p. 203).
 * Validates `turnPark.kind === "delay"` and places them cleanly before or after the active combatant
 * without skipping adjacent combatants or duplicating an initiative score.
 */
export function computeActFromDelayPlan(
  snapshot: CombatTrackerSnapshot,
  delayedCombatantId: string,
  placement: "before" | "after" = "after",
): DelayActionResult | null {
  const actor = snapshot.combatants.find((c) => c.id === delayedCombatantId);
  const active = snapshot.combatants[snapshot.turn];
  if (!actor || !active) return null;
  if (actor.turnPark && actor.turnPark.kind !== "delay") return null;

  const activeInit = Number(active.initiative ?? 0);
  const candidate = computeAdjacentInitiativeScore(snapshot, delayedCombatantId, activeInit, placement);

  return {
    combatantId: delayedCombatantId,
    newInitiative: candidate,
    logMessage: `${actor.name} acts from Delay (new Initiative: ${candidate}).`,
  };
}

/**
 * Compute permanent new initiative when a Readied combatant triggers their Readied Action (CRB p. 203).
 * RAW places the readier immediately BEFORE the triggering creature without skipping adjacent initiatives
 * and without jumping `combat.turn` (since a Readied action is an interrupt, not a new turn).
 */
export function computeTriggerReadyPlan(
  snapshot: CombatTrackerSnapshot,
  readiedCombatantId: string,
): DelayActionResult | null {
  const actor = snapshot.combatants.find((c) => c.id === readiedCombatantId);
  const active = snapshot.combatants[snapshot.turn];
  if (!actor || !active) return null;
  if (actor.turnPark?.kind !== "ready") return null;

  const activeInit = Number(active.initiative ?? 0);
  const candidate = computeAdjacentInitiativeScore(snapshot, readiedCombatantId, activeInit, "before");

  const trig = actor.turnPark.triggerText ? ` (${actor.turnPark.triggerText})` : "";
  return {
    combatantId: readiedCombatantId,
    newInitiative: candidate,
    logMessage: `${actor.name} triggers Readied Action${trig} before ${active.name} (new Initiative: ${candidate}).`,
  };
}

/**
 * Start a returning AFK player's Held Turn: records `resumeAfterHeld` pointing back to the
 * interrupted active combatant so their original initiative order stays untouched!
 * Prevents nested held-turn overrides while an existing `resumeAfterHeld` return is active.
 */
export function computeRunHeldTurnPlan(
  snapshot: CombatTrackerSnapshot,
  heldCombatantId: string,
): RunHeldTurnResult | null {
  if (snapshot.resumeAfterHeld && snapshot.resumeAfterHeld.round === snapshot.round) {
    return null;
  }
  const held = snapshot.combatants.find((c) => c.id === heldCombatantId);
  if (!held || held.turnPark?.kind !== "hold") return null;

  const currentActive = snapshot.combatants[snapshot.turn];
  const resumeAfterHeld: ResumeAfterHeldPointer | null =
    currentActive && currentActive.id !== heldCombatantId
      ? { combatantId: currentActive.id, round: snapshot.round }
      : null;

  return {
    targetCombatantId: heldCombatantId,
    resumeAfterHeld,
    runDeferredTurnStart: Boolean(held.turnPark.deferredTurnStart) && !Boolean(held.turnPark.turnStartAlreadyProcessed),
  };
}

/**
 * Called by `CombatPF#nextTurn`: if a `resumeAfterHeld` pointer is active and still valid in the
 * current round, jumps straight back to the interrupted combatant instead of continuing from the
 * held player's initiative index.
 */
export function resolveNextTurnWithReturnPointer(snapshot: CombatTrackerSnapshot): NextTurnResolution {
  const ptr = snapshot.resumeAfterHeld;
  if (!ptr) {
    return { action: "normal-advance", nextCombatantId: null, clearResumePointer: false };
  }
  const targetExists = snapshot.combatants.some((c) => c.id === ptr.combatantId && !c.defeated);
  if (!targetExists || ptr.round !== snapshot.round) {
    return { action: "normal-advance", nextCombatantId: null, clearResumePointer: true };
  }
  return {
    action: "resume-held-pointer",
    nextCombatantId: ptr.combatantId,
    clearResumePointer: true,
  };
}

/**
 * List combatants who still have an un-run AFK Hold turn before advancing to the next round.
 */
export function getUnresolvedHeldCombatants(snapshot: CombatTrackerSnapshot): readonly CombatantTrackerEntry[] {
  return snapshot.combatants.filter(
    (c) => !c.defeated && c.turnPark?.kind === "hold" && c.turnPark.round <= snapshot.round,
  );
}

/* -------------------------------------------------------------------------- */
/*  Turn-Start 1-Round Stance Cleanup & Dead-Target Hygiene                   */
/* -------------------------------------------------------------------------- */

export interface StanceCleanupResult {
  readonly clearedModes: readonly string[];
  readonly remainingModes: readonly string[];
}

export function computeTurnStartStanceCleanup(
  activeModes: Iterable<string>,
): StanceCleanupResult {
  const clearSet = new Set(ONE_ROUND_STANCE_MODES);
  const cleared: string[] = [];
  const remaining: string[] = [];
  for (const mode of activeModes) {
    if (clearSet.has(mode)) cleared.push(mode);
    else remaining.push(mode);
  }
  return { clearedModes: cleared, remainingModes: remaining };
}

export interface TargetedTokenCandidate {
  readonly id: string;
  readonly name: string;
  readonly defeated?: boolean;
  readonly statuses?: ReadonlySet<string> | readonly string[];
}

/**
 * Identify targeted tokens that should be auto-cleared at turn handoff.
 * Strictly removes ONLY `defeated` or `dead` targets — NEVER living `unconscious` tokens!
 */
export function findDefeatedTargetsToClear(
  targets: readonly TargetedTokenCandidate[],
): readonly TargetedTokenCandidate[] {
  return targets.filter((t) => {
    if (t.defeated) return true;
    if (!t.statuses) return false;
    if (t.statuses instanceof Set) return t.statuses.has("dead");
    return (t.statuses as readonly string[]).includes("dead");
  });
}
