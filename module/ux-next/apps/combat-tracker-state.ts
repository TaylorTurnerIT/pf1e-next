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
  readonly isFlatFooted?: boolean;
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

export interface TiedInitiativeAdjustment {
  readonly combatantId: string;
  readonly newInitiative: number;
}

export interface DelayActionResult {
  readonly combatantId: string;
  readonly newInitiative: number;
  readonly logMessage: string;
  /** Optional tie-breaking nudges for combatants tied with the active turn so ordering stays exact without skipping them. */
  readonly tiedNeighborUpdates?: readonly TiedInitiativeAdjustment[];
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
  "self:mode:combat-expertise",
]);

/* -------------------------------------------------------------------------- */
/*  Round-1 Flat-Footed (CRB pp. 178, 203) & Privacy-Safe AoO Pips            */
/* -------------------------------------------------------------------------- */

/**
 * Determine whether a combatant is flat-footed because they have not yet acted in combat
 * (including Round 2+ if the combatant delayed without acting, CRB pp. 178, 203).
 * Under `privacyMode: "player"` on non-owned NPCs, never inspects or reveals `hasUncannyDodge`!
 */
export function isCombatantRound1FlatFooted(
  combat: Pick<CombatTrackerSnapshot, "started" | "round">,
  combatant: Pick<
    CombatantTrackerEntry,
    "hasActed" | "surpriseOverrideCleared" | "hasUncannyDodge" | "isOwner" | "hasPlayerOwner" | "defeated" | "turnPark"
  >,
  options: { readonly privacyMode?: "player" | "gm" } = {},
): boolean {
  if (!combat.started || combat.round < 1) return false;
  if (combatant.defeated) return false;
  if (combatant.hasActed || combatant.surpriseOverrideCleared) return false;
  // After Round 1, remain flat-footed if the combatant delayed without acting (CRB pp. 178, 203)
  if (combat.round > 1 && combatant.turnPark?.kind !== "delay") return false;

  const privacyMode = options.privacyMode ?? "gm";
  const revealDefenses = privacyMode === "gm" || Boolean(combatant.isOwner || combatant.hasPlayerOwner);
  if (revealDefenses && combatant.hasUncannyDodge) return false;

  return true;
}

/**
 * Compute privacy-safe AoO pip readout for a combatant row.
 * Zero idle clutter: hidden when `aoosUsed === 0` and the viewer does not see Combat Reflexes capacity.
 * CRB p. 180: Flat-footed combatants have `0` AoOs unless they have Combat Reflexes.
 */
export function buildCombatantAoOPips(
  combatant: Pick<
    CombatantTrackerEntry,
    "isOwner" | "hasPlayerOwner" | "hasCombatReflexes" | "dexMod" | "aoosUsed" | "isFlatFooted"
  >,
  options: { readonly isGM?: boolean; readonly isFlatFooted?: boolean } = {},
): AoOPipViewModel {
  const used = Math.max(0, Math.floor(Number(combatant.aoosUsed ?? 0)));
  const revealFull = Boolean(options.isGM || combatant.isOwner || combatant.hasPlayerOwner);
  const flatFooted = Boolean(options.isFlatFooted ?? combatant.isFlatFooted);

  if (!revealFull) {
    // Player viewing NPC: never expose Combat Reflexes or DEX mod; show at most 1 spent dot if visibly spent.
    if (used <= 0) {
      return { visible: false, totalCapacity: null, usedCount: 0, remainingCount: null, redacted: true };
    }
    return { visible: true, totalCapacity: null, usedCount: 1, remainingCount: null, redacted: true };
  }

  // CRB p. 180: Cannot make AoOs while flat-footed without Combat Reflexes
  if (flatFooted && !combatant.hasCombatReflexes) {
    return {
      visible: false,
      totalCapacity: 0,
      usedCount: 0,
      remainingCount: 0,
      redacted: false,
    };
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
 * Compute an initiative score strictly between `active` and its actual ordered neighbor in
 * `direction` (`"before"` places immediately before `active`, `"after"` places immediately after
 * `active`), matching Foundry v14's `_sortCombatants` tie ordering and explicitly handling
 * combatants tied at `active.initiative` so Ready/Delay NEVER skips a tied combatant or crosses
 * an adjacent decimal neighbor.
 */
function computeAdjacentInitiativePlacement(
  snapshot: CombatTrackerSnapshot,
  movingCombatantId: string,
  activeCombatant: CombatantTrackerEntry,
  direction: "before" | "after",
): {
  readonly newInitiative: number;
  readonly tiedNeighborUpdates: readonly TiedInitiativeAdjustment[];
} {
  const activeInit = Number(activeCombatant.initiative ?? 0);
  const others = snapshot.combatants.filter((c) => c.id !== movingCombatantId && c.initiative !== null && Number.isFinite(Number(c.initiative)));
  // Match Foundry v14 `Combat#_sortCombatants`: descending initiative, ascending lexicographical id on tie
  const ordered = [...others].sort((a, b) => {
    const diff = Number(b.initiative) - Number(a.initiative);
    if (diff !== 0) return diff;
    return a.id > b.id ? 1 : (a.id < b.id ? -1 : 0);
  });
  const activeOrderedIdx = ordered.findIndex((c) => c.id === activeCombatant.id);
  const otherScores = ordered.map((c) => Number(c.initiative));
  const existingSet = new Set(otherScores);

  const safeMid = (low: number, high: number): number => {
    const exact = (low + high) / 2;
    const rounded = Number(exact.toFixed(6));
    return rounded > low && rounded < high ? rounded : exact;
  };

  /**
   * Allocate `count` strictly ascending, distinct scores inside `(low, high)`.
   * Uses clean 6-decimal rounding ONLY if the ENTIRE rounded sequence stays strictly ordered
   * inside `(low, high)`; otherwise uses exact IEEE-754 floats (or returns null if the gap
   * is below IEEE-754 ULP resolution so the caller can widen across the next neighbor).
   */
  const allocateStrictlyAscending = (low: number, high: number, count: number): number[] | null => {
    if (!(high > low) || count <= 0) return null;
    const span = high - low;
    const raw: number[] = [];
    for (let i = 0; i < count; i += 1) {
      raw.push(low + ((i + 1) / (count + 1)) * span);
    }
    const isStrictlyOrdered = (vals: readonly number[]): boolean => {
      let prev = low;
      for (const v of vals) {
        if (!(v > prev && v < high)) return false;
        prev = v;
      }
      return true;
    };
    const rounded = raw.map((v) => Number(v.toFixed(6)));
    if (isStrictlyOrdered(rounded)) return rounded;
    if (isStrictlyOrdered(raw)) return raw;
    return null;
  };

  /**
   * Unbounded fallback allocation above or below `anchor` that scales past IEEE-754 ULP
   * even at extreme magnitudes (`|anchor| >= 1e14`), guaranteeing a strictly ascending result.
   */
  const allocateUnbounded = (anchor: number, count: number, dir: "above" | "below"): number[] => {
    let span = Math.max(0.01 * (count + 2), Math.abs(anchor) * Number.EPSILON * (count + 2) * 8, 1e-6 * (count + 2));
    for (let attempt = 0; attempt < 64; attempt += 1) {
      const res = dir === "above"
        ? allocateStrictlyAscending(anchor, anchor + span, count)
        : allocateStrictlyAscending(anchor - span, anchor, count);
      if (res) return res;
      span *= 2;
    }
    const step = Math.max(1, Math.abs(anchor) * Number.EPSILON * 4);
    return Array.from({ length: count }, (_, i) => (
      dir === "above" ? anchor + (i + 1) * step : anchor - (count - i) * step
    ));
  };

  if (direction === "before") {
    const earlierList = activeOrderedIdx > 0 ? ordered.slice(0, activeOrderedIdx) : [];
    const earlierTied = earlierList.filter((c) => Number(c.initiative) === activeInit);
    const higher = otherScores.filter((n) => n > activeInit).sort((a, b) => a - b);
    const nextHigher = higher[0];

    const absorbAndAllocateAbove = (initialCount: number): {
      readonly newInitiative: number;
      readonly tiedNeighborUpdates: readonly TiedInitiativeAdjustment[];
    } => {
      if (earlierList.length === 0) {
        return { newInitiative: allocateUnbounded(activeInit, 1, "above")[0]!, tiedNeighborUpdates: [] };
      }
      let absorbedCount = Math.min(Math.max(1, initialCount), earlierList.length);
      while (absorbedCount <= earlierList.length) {
        const group = earlierList.slice(earlierList.length - absorbedCount);
        const boundAbove = earlierList.length - absorbedCount > 0
          ? Number(earlierList[earlierList.length - absorbedCount - 1]!.initiative)
          : undefined;
        let scores: number[] | null = null;
        const preferredUpper = activeInit + 0.01 * Math.max(1, absorbedCount);
        if (boundAbove !== undefined) {
          if (preferredUpper > activeInit && preferredUpper < boundAbove) {
            scores = allocateStrictlyAscending(activeInit, preferredUpper, group.length + 1);
          }
          if (!scores) {
            scores = allocateStrictlyAscending(activeInit, boundAbove, group.length + 1);
          }
        } else {
          scores = preferredUpper > activeInit
            ? allocateStrictlyAscending(activeInit, preferredUpper, group.length + 1)
            : null;
          if (!scores) {
            scores = allocateUnbounded(activeInit, group.length + 1, "above");
          }
        }
        if (scores) {
          // `scores` is strictly ascending: scores[0] is lowest (mover, right above activeInit);
          // scores[1..k] go from lowest earlier neighbor up to highest earlier neighbor!
          const moverInit = scores[0]!;
          const tiedNeighborUpdates: TiedInitiativeAdjustment[] = group.map((c, idx) => ({
            combatantId: c.id,
            newInitiative: scores![group.length - idx]!,
          }));
          return { newInitiative: moverInit, tiedNeighborUpdates };
        }
        absorbedCount += 1;
      }
      // All higher combatants absorbed with no upper ceiling: allocate freely above activeInit
      const freeScores = allocateUnbounded(activeInit, earlierList.length + 1, "above");
      return {
        newInitiative: freeScores[0]!,
        tiedNeighborUpdates: earlierList.map((c, idx) => ({
          combatantId: c.id,
          newInitiative: freeScores[earlierList.length - idx]!,
        })),
      };
    };

    if (earlierTied.length > 0) {
      return absorbAndAllocateAbove(earlierTied.length);
    }

    const rawDefaultUp = Number((activeInit + 0.01).toFixed(6));
    const defaultStep = rawDefaultUp > activeInit ? rawDefaultUp : allocateUnbounded(activeInit, 1, "above")[0]!;
    if (nextHigher !== undefined && nextHigher <= defaultStep) {
      const mid = safeMid(activeInit, nextHigher);
      if (mid > activeInit && mid < nextHigher && !existingSet.has(mid)) {
        return { newInitiative: mid, tiedNeighborUpdates: [] };
      }
      // No representable IEEE-754 float exists strictly between activeInit and nextHigher:
      // absorb the adjacent higher neighbor(s) so mover stays strictly below them and strictly above activeInit!
      return absorbAndAllocateAbove(1);
    }
    let candidate = defaultStep;
    while (existingSet.has(candidate) || (nextHigher !== undefined && candidate >= nextHigher)) {
      const nextCand = safeMid(activeInit, candidate);
      if (nextCand <= activeInit || nextCand === candidate) break;
      candidate = nextCand;
    }
    if (candidate > activeInit && !existingSet.has(candidate) && (nextHigher === undefined || candidate < nextHigher)) {
      return { newInitiative: candidate, tiedNeighborUpdates: [] };
    }
    return absorbAndAllocateAbove(1);
  }

  const laterList = activeOrderedIdx >= 0 ? ordered.slice(activeOrderedIdx + 1) : [];
  const laterTied = laterList.filter((c) => Number(c.initiative) === activeInit);
  const lower = otherScores.filter((n) => n < activeInit).sort((a, b) => b - a);
  const nextLower = lower[0];

  const absorbAndAllocateBelow = (initialCount: number): {
    readonly newInitiative: number;
    readonly tiedNeighborUpdates: readonly TiedInitiativeAdjustment[];
  } => {
    if (laterList.length === 0) {
      return { newInitiative: allocateUnbounded(activeInit, 1, "below")[0]!, tiedNeighborUpdates: [] };
    }
    let absorbedCount = Math.min(Math.max(1, initialCount), laterList.length);
    while (absorbedCount <= laterList.length) {
      const group = laterList.slice(0, absorbedCount);
      const boundBelow = absorbedCount < laterList.length
        ? Number(laterList[absorbedCount]!.initiative)
        : undefined;
      let scores: number[] | null = null;
      const preferredFloor = activeInit - 0.01 * Math.max(1, absorbedCount);
      if (boundBelow !== undefined) {
        if (preferredFloor < activeInit && preferredFloor > boundBelow) {
          scores = allocateStrictlyAscending(preferredFloor, activeInit, group.length + 1);
        }
        if (!scores) {
          scores = allocateStrictlyAscending(boundBelow, activeInit, group.length + 1);
        }
      } else {
        scores = preferredFloor < activeInit
          ? allocateStrictlyAscending(preferredFloor, activeInit, group.length + 1)
          : null;
        if (!scores) {
          scores = allocateUnbounded(activeInit, group.length + 1, "below");
        }
      }
      if (scores) {
        // `scores` is strictly ascending: highest (`scores[group.length]`) is mover right below activeInit;
        // descending down to `scores[0]` for the last combatant in `group`!
        const moverInit = scores[group.length]!;
        const tiedNeighborUpdates: TiedInitiativeAdjustment[] = group.map((c, idx) => ({
          combatantId: c.id,
          newInitiative: scores![group.length - 1 - idx]!,
        }));
        return { newInitiative: moverInit, tiedNeighborUpdates };
      }
      absorbedCount += 1;
    }
    const freeScores = allocateUnbounded(activeInit, laterList.length + 1, "below");
    return {
      newInitiative: freeScores[laterList.length]!,
      tiedNeighborUpdates: laterList.map((c, idx) => ({
        combatantId: c.id,
        newInitiative: freeScores[laterList.length - 1 - idx]!,
      })),
    };
  };

  if (laterTied.length > 0) {
    return absorbAndAllocateBelow(laterTied.length);
  }

  const rawDefaultDown = Number((activeInit - 0.01).toFixed(6));
  const defaultStep = rawDefaultDown < activeInit ? rawDefaultDown : allocateUnbounded(activeInit, 1, "below")[0]!;
  if (nextLower !== undefined && nextLower >= defaultStep) {
    const mid = safeMid(nextLower, activeInit);
    if (mid > nextLower && mid < activeInit && !existingSet.has(mid)) {
      return { newInitiative: mid, tiedNeighborUpdates: [] };
    }
    return absorbAndAllocateBelow(1);
  }
  let candidate = defaultStep;
  while (existingSet.has(candidate) || (nextLower !== undefined && candidate <= nextLower)) {
    const nextCand = safeMid(candidate, activeInit);
    if (nextCand >= activeInit || nextCand === candidate) break;
    candidate = nextCand;
  }
  if (candidate < activeInit && !existingSet.has(candidate) && (nextLower === undefined || candidate > nextLower)) {
    return { newInitiative: candidate, tiedNeighborUpdates: [] };
  }
  return absorbAndAllocateBelow(1);
}

/**
 * Compute permanent new initiative when a Delayed combatant clicks `Act Now` (CRB p. 203).
 * Strictly requires `turnPark.kind === "delay"`, rejects self-targeting, and places them
 * strictly AFTER the active combatant (CRB p. 203 forbids interrupting an active turn with Delay).
 */
export function computeActFromDelayPlan(
  snapshot: CombatTrackerSnapshot,
  delayedCombatantId: string,
  placement: "after" = "after",
): DelayActionResult | null {
  if ((placement as string) !== "after") return null;
  const actor = snapshot.combatants.find((c) => c.id === delayedCombatantId);
  const active = snapshot.combatants[snapshot.turn];
  if (!actor || !active) return null;
  if (actor.id === active.id) return null;
  if (actor.turnPark?.kind !== "delay") return null;

  const { newInitiative, tiedNeighborUpdates } = computeAdjacentInitiativePlacement(
    snapshot,
    delayedCombatantId,
    active,
    "after",
  );

  return {
    combatantId: delayedCombatantId,
    newInitiative,
    logMessage: `${actor.name} acts from Delay (new Initiative: ${newInitiative}).`,
    ...(tiedNeighborUpdates.length > 0 ? { tiedNeighborUpdates } : {}),
  };
}

/**
 * Compute permanent new initiative when a Readied combatant triggers their Readied Action (CRB p. 203).
 * RAW places the readier immediately BEFORE the triggering creature without skipping adjacent or tied
 * initiatives and without jumping `combat.turn` (since a Readied action is an interrupt, not a new turn).
 */
export function computeTriggerReadyPlan(
  snapshot: CombatTrackerSnapshot,
  readiedCombatantId: string,
): DelayActionResult | null {
  const actor = snapshot.combatants.find((c) => c.id === readiedCombatantId);
  const active = snapshot.combatants[snapshot.turn];
  if (!actor || !active) return null;
  if (actor.id === active.id) return null;
  if (actor.turnPark?.kind !== "ready") return null;

  const { newInitiative, tiedNeighborUpdates } = computeAdjacentInitiativePlacement(
    snapshot,
    readiedCombatantId,
    active,
    "before",
  );

  const trig = actor.turnPark.triggerText ? ` (${actor.turnPark.triggerText})` : "";
  const activeLabel = active.hidden ? "a hidden creature" : active.name;
  return {
    combatantId: readiedCombatantId,
    newInitiative,
    logMessage: `${actor.name} triggers Readied Action${trig} before ${activeLabel} (new Initiative: ${newInitiative}).`,
    ...(tiedNeighborUpdates.length > 0 ? { tiedNeighborUpdates } : {}),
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
