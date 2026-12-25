/**
 * PF1e-Next Tier-C Creative Magic UX — GM-Only Disbelief Tracker & Caster HUD.
 *
 * Pure TypeScript ApplicationV2-compatible view-model builders and action
 * controller (zero Foundry VTT globals required for headless Vitest testing).
 *
 * Non-Negotiable Progressive Disclosure & Zero Clutter Invariants:
 * - The Disbelief Tracker is strictly GM-ONLY (`isGm === true`) and opens ONLY
 *   on explicit click of a placed Figment/Illusion marker (never on hover,
 *   never shown to players, never leaks DC/Mind Blank/belief map to non-GMs).
 * - Caster Creative Magic HUD controls appear ONLY when relevant (caster owns
 *   the feat/spell or has an active illusion, concentration, or contingency).
 * - Zero arbitrary counts, zero hover tooltips, calm PF2e-style hierarchy.
 */

import {
  ILLUSION_BELIEF_STATES,
  SHADOW_GAMBIT_ENERGY_TYPES,
  batchResolveObserverDisbelief,
  canUseShadowGambit,
  casterHasConcealSpell,
  casterHasCunningCaster,
  getActiveMarkersForCaster,
  getArmedContingencyForCaster,
  resolveObserverDisbelief,
  setObserverBeliefState,
  type CreativeCasterProfile,
  type FigmentManagerState,
  type FigmentMarker,
  type IllusionBeliefState,
  type IllusionSubschool,
  type ObserverBeliefRecord,
  type ShadowGambitEnergyType,
} from "../../combat-next/figment-manager";
import type { SpellRngInput } from "../../combat-next/spell-resolver";

export const DISBELIEF_TRACKER_TEMPLATE =
  "systems/pf1-next/templates/ux-next/disbelief-tracker.hbs" as const;

/**
 * Foundry v14 `ApplicationV2` registration contract (`DEFAULT_OPTIONS` + `PARTS`).
 */
export const DISBELIEF_TRACKER_APP_CONFIG = Object.freeze({
  id: "pf1-next-disbelief-tracker",
  tag: "section",
  classes: Object.freeze(["pf1-next-disbelief-tracker-app"]),
  window: Object.freeze({
    title: "Disbelief Tracker",
    resizable: false,
    minimizable: false,
  }),
  parts: Object.freeze({
    tracker: Object.freeze({
      id: "tracker",
      template: DISBELIEF_TRACKER_TEMPLATE,
      scrollable: Object.freeze([".pf1-next-dt-list"]),
    }),
  }),
  actions: Object.freeze({
    setBeliefState: "setBeliefState",
    rollObserverDisbelief: "rollObserverDisbelief",
    rollInformedDisbelief: "rollInformedDisbelief",
    applyIncontrovertibleProof: "applyIncontrovertibleProof",
    rollBatchDisbelief: "rollBatchDisbelief",
    closeDisbeliefTracker: "closeDisbeliefTracker",
  }),
});

export type TrackerOpenInteraction = "click" | "keyboard-inspect" | "hover";

// ============================================================================
// Disbelief Tracker State Machine (GM-Only, Click-to-Open)
// ============================================================================

export interface DisbeliefTrackerUiState {
  readonly open: boolean;
  readonly markerId: string | null;
  readonly selectedObserverIds: readonly string[];
}

export function createDisbeliefTrackerState(): DisbeliefTrackerUiState {
  return Object.freeze({
    open: false,
    markerId: null,
    selectedObserverIds: Object.freeze([]),
  });
}

/**
 * Opens the GM-only Disbelief Tracker strictly on explicit click/keyboard inspect
 * of a placed Figment/Illusion marker. Refuses non-GM callers and hover events.
 */
export function openDisbeliefTracker(
  uiState: DisbeliefTrackerUiState,
  input: {
    readonly isGm: boolean;
    readonly markerId: string;
    readonly interaction: TrackerOpenInteraction;
    readonly selectedObserverIds?: readonly string[];
  },
): DisbeliefTrackerUiState {
  if (!input.isGm || input.interaction === "hover") {
    return uiState;
  }
  return Object.freeze({
    open: true,
    markerId: input.markerId,
    selectedObserverIds: Object.freeze([...(input.selectedObserverIds ?? [])]),
  });
}

export function closeDisbeliefTracker(): DisbeliefTrackerUiState {
  return createDisbeliefTrackerState();
}

// ============================================================================
// Disbelief Tracker View Model (GM-Only)
// ============================================================================

const BELIEF_STATE_LABELS: Readonly<Record<IllusionBeliefState, string>> = Object.freeze({
  unseen: "Unseen",
  believes: "Believes",
  interacted: "Interacted",
  disbelieved: "Disbelieved",
});

const SUBSCHOOL_LABELS: Readonly<Record<IllusionSubschool, string>> = Object.freeze({
  figment: "Figment",
  glamer: "Glamer",
  shadow: "Shadow",
  pattern: "Pattern",
  phantasm: "Phantasm",
});

export interface BeliefStateChipView {
  readonly state: IllusionBeliefState;
  readonly label: string;
  readonly active: boolean;
}

export interface DisbeliefObserverRowView {
  readonly observerId: string;
  readonly name: string;
  readonly beliefState: IllusionBeliefState;
  readonly beliefLabel: string;
  readonly chips: readonly BeliefStateChipView[];
  readonly opacity: number;
  readonly opacityPercent: number;
  readonly isGhosted: boolean;
  readonly isSelected: boolean;
  readonly note: string | null;
  readonly lastRollSummary: string | null;
}

export interface DisbeliefMarkerHeaderView {
  readonly id: string;
  readonly spellName: string;
  readonly subschool: IllusionSubschool;
  readonly subschoolLabel: string;
  readonly dc: number;
  readonly isFleeting: boolean;
  readonly mindBlankProtected: boolean;
  readonly shadowRealityLabel: string | null;
  readonly statusLine: string | null;
  readonly checkEnricherCommand: string;
}

export interface DisbeliefTrackerContext {
  readonly authorized: boolean;
  readonly visible: boolean;
  readonly open: boolean;
  readonly marker: DisbeliefMarkerHeaderView | null;
  readonly observers: readonly DisbeliefObserverRowView[];
  readonly hasObservers: boolean;
  readonly hasBatchAction: boolean;
  readonly batchTargetIds: readonly string[];
  readonly hasMetaDetails: boolean;
  readonly metaDetails: readonly string[];
}

export interface PrepareDisbeliefTrackerInput {
  readonly isGm: boolean;
  readonly marker: FigmentMarker | null;
  readonly isOpen?: boolean;
  readonly selectedObserverIds?: readonly string[];
}

function buildMarkerStatusLine(marker: FigmentMarker): string | null {
  if (marker.status === "lingering" && marker.lingerRemainingRounds > 0) {
    const unit = marker.lingerRemainingRounds === 1 ? "round" : "rounds";
    return `Lingering (${marker.lingerRemainingRounds} ${unit})`;
  }
  if (marker.status === "active" && marker.concentrationActive) {
    return marker.actionCost === "swift"
      ? "Concentrating (Swift)"
      : "Concentrating (Standard)";
  }
  if (marker.status === "active" && marker.awaitingTrigger) {
    return "Armed (awaiting trigger)";
  }
  if (marker.status === "active" && marker.remainingDurationRounds !== null) {
    const unit = marker.remainingDurationRounds === 1 ? "round" : "rounds";
    return `${marker.remainingDurationRounds} ${unit} remaining`;
  }
  return null;
}

function buildObserverNote(
  marker: FigmentMarker,
  observer: ObserverBeliefRecord,
): string | null {
  const parts: string[] = [];
  if (observer.trueSeeingPierced) {
    parts.push("True Seeing");
  } else if (observer.trueSeeingBlockedByMindBlank) {
    parts.push("True Seeing blocked by Mind Blank");
  }
  if (observer.beliefState === "disbelieved") {
    parts.push(`${Math.round(observer.opacity * 100)}% opacity`);
    if (marker.shadowMagic) {
      parts.push(`${observer.realityPercent}% reality`);
    }
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

function buildLastRollSummary(observer: ObserverBeliefRecord): string | null {
  if (!observer.lastWillRoll) return null;
  const r = observer.lastWillRoll;
  const outcome = r.passed ? "Disbelieved" : "Believes";
  return `Will ${r.total} vs DC ${r.dc} (${outcome})`;
}

/**
 * Prepares the `ApplicationV2` Handlebars context for `disbelief-tracker.hbs`.
 *
 * Strictly enforces GM-only authorization and on-demand open state:
 * non-GM callers always receive `{ authorized: false, visible: false, open: false,
 * marker: null, observers: [] }` with zero leaked illusion metadata.
 */
export function prepareDisbeliefTrackerContext(
  input: PrepareDisbeliefTrackerInput,
): DisbeliefTrackerContext {
  if (!input.isGm) {
    return Object.freeze({
      authorized: false,
      visible: false,
      open: false,
      marker: null,
      observers: Object.freeze([]),
      hasObservers: false,
      hasBatchAction: false,
      batchTargetIds: Object.freeze([]),
      hasMetaDetails: false,
      metaDetails: Object.freeze([]),
    });
  }

  const isOpen = input.isOpen ?? true;
  const marker = input.marker;
  if (!isOpen || !marker) {
    return Object.freeze({
      authorized: true,
      visible: false,
      open: false,
      marker: null,
      observers: Object.freeze([]),
      hasObservers: false,
      hasBatchAction: false,
      batchTargetIds: Object.freeze([]),
      hasMetaDetails: false,
      metaDetails: Object.freeze([]),
    });
  }

  const selectedSet = new Set(input.selectedObserverIds ?? []);
  const observerRecords = Object.values(marker.observers);

  const observers: DisbeliefObserverRowView[] = observerRecords.map((obs) => {
    const chips: BeliefStateChipView[] = ILLUSION_BELIEF_STATES.map((state) =>
      Object.freeze({
        state,
        label: BELIEF_STATE_LABELS[state],
        active: obs.beliefState === state,
      }),
    );

    return Object.freeze({
      observerId: obs.observerId,
      name: obs.name,
      beliefState: obs.beliefState,
      beliefLabel: BELIEF_STATE_LABELS[obs.beliefState],
      chips: Object.freeze(chips),
      opacity: obs.opacity,
      opacityPercent: Math.round(obs.opacity * 100),
      isGhosted: obs.beliefState === "disbelieved",
      isSelected: selectedSet.has(obs.observerId),
      note: buildObserverNote(marker, obs),
      lastRollSummary: buildLastRollSummary(obs),
    });
  });

  // CRB p. 173: Zero free disbelief saves — batch disbelief targets strictly "interacted" observers only!
  const batchTargetIds =
    selectedSet.size > 0
      ? observerRecords
        .filter((obs) => selectedSet.has(obs.observerId) && obs.beliefState === "interacted")
        .map((obs) => obs.observerId)
      : observerRecords
        .filter((obs) => obs.beliefState === "interacted")
        .map((obs) => obs.observerId);

  const metaDetails: string[] = [];
  if (marker.mindBlankProtected) {
    metaDetails.push("Mind Blank foils True Seeing; observers must save normally.");
  }
  if (marker.shadowMagic) {
    const solidSuffix = marker.shadowMagic.solidShadows ? " (Solid Shadows)" : "";
    metaDetails.push(
      `Shadow reality on disbelief: ${marker.shadowMagic.effectiveRealityPercent}%${solidSuffix}.`,
    );
  }
  if (marker.lingerRounds > 0) {
    metaDetails.push(
      `Linger if concentration stops: ${marker.lingerRounds} round${marker.lingerRounds === 1 ? "" : "s"} (0 if dismissed).`,
    );
  }

  const markerView: DisbeliefMarkerHeaderView = Object.freeze({
    id: marker.id,
    spellName: marker.spellName,
    subschool: marker.subschool,
    subschoolLabel: SUBSCHOOL_LABELS[marker.subschool],
    dc: marker.dc,
    isFleeting: marker.isFleeting,
    mindBlankProtected: marker.mindBlankProtected,
    shadowRealityLabel: marker.shadowMagic
      ? `Shadow ${marker.shadowMagic.effectiveRealityPercent}%`
      : null,
    statusLine: buildMarkerStatusLine(marker),
    checkEnricherCommand: marker.checkEnricherCommand,
  });

  return Object.freeze({
    authorized: true,
    visible: true,
    open: true,
    marker: markerView,
    observers: Object.freeze(observers),
    hasObservers: observers.length > 0,
    hasBatchAction: batchTargetIds.length > 0,
    batchTargetIds: Object.freeze(batchTargetIds),
    hasMetaDetails: metaDetails.length > 0,
    metaDetails: Object.freeze(metaDetails),
  });
}

// ============================================================================
// Caster Creative Magic HUD View Model (Strict Zero Clutter)
// ============================================================================

export type CasterHudActionKind =
  | "maintain"
  | "dismiss-swift"
  | "shadow-gambit"
  | "fire-contingency"
  | "conceal-spell";

export interface CasterHudControlView {
  readonly id: string;
  readonly kind: CasterHudActionKind;
  readonly action: string;
  readonly label: string;
  readonly secondaryText: string | null;
  readonly variant: "default" | "swift" | "crimson" | "lightning" | "contingency" | "conceal";
  readonly markerId: string | null;
  readonly contingencyId: string | null;
  readonly active?: boolean;
  readonly energyChoices?: readonly ShadowGambitEnergyType[];
}

export interface CasterCreativeHudContext {
  readonly visible: boolean;
  readonly casterId: string;
  readonly controls: readonly CasterHudControlView[];
  readonly hasControls: boolean;
  readonly concealToggle: CasterHudControlView | null;
  readonly contingencyControl: CasterHudControlView | null;
}

export interface PrepareCasterCreativeHudInput {
  readonly caster: CreativeCasterProfile;
  readonly state: FigmentManagerState;
  /** True when the caster has toggled Conceal Spell / Cunning Caster on the casting dock. */
  readonly concealSpellActive?: boolean;
}

/**
 * Prepares the Caster Creative Magic HUD context under the strict Progressive
 * Disclosure & Zero Clutter rule:
 * - Renders NOTHING (`visible: false`, `controls: []`) unless the caster owns
 *   Conceal Spell / Cunning Caster or has an active illusion, concentration,
 *   or armed Contingency.
 * - Shows `Maintain [Swift]` / `Maintain [Standard]` ONLY while concentrating.
 * - Shows `Dismiss (Swift)` ONLY on `Fleeting Spell` markers.
 * - Shows `Shadow Gambit` ONLY when caster owns the feat AND owns an active figment.
 * - Shows `Fire Contingency` ONLY when an armed `Contingency` is present.
 */
export function prepareCasterCreativeHudContext(
  input: PrepareCasterCreativeHudInput,
): CasterCreativeHudContext {
  const { caster, state } = input;
  const controls: CasterHudControlView[] = [];

  const activeMarkers = getActiveMarkersForCaster(state, caster.id);
  for (const marker of activeMarkers) {
    // 1. Maintain Concentration pill (ONLY when actively concentrating)
    if (marker.status === "active" && marker.concentrationActive) {
      const costTag = marker.actionCost === "swift" ? "Swift" : "Standard";
      controls.push(
        Object.freeze({
          id: `maintain:${marker.id}`,
          kind: "maintain" as const,
          action: "maintainConcentration",
          label: `Maintain [${costTag}]`,
          secondaryText: marker.spellName,
          variant: marker.actionCost === "swift" ? ("swift" as const) : ("default" as const),
          markerId: marker.id,
          contingencyId: null,
          active: marker.maintainedThisRound,
        }),
      );
    }

    // 2. Fleeting Spell one-click Swift Dismiss button (ONLY when canSwiftDismiss === true)
    if (marker.canSwiftDismiss) {
      controls.push(
        Object.freeze({
          id: `dismiss-swift:${marker.id}`,
          kind: "dismiss-swift" as const,
          action: "dismissFleetingMarker",
          label: "Dismiss (Swift)",
          secondaryText: marker.spellName,
          variant: "crimson" as const,
          markerId: marker.id,
          contingencyId: null,
        }),
      );
    }

    // 3. Shadow Gambit snap button (ONLY when caster owns feat AND active figment)
    if (canUseShadowGambit(caster, marker).eligible) {
      controls.push(
        Object.freeze({
          id: `shadow-gambit:${marker.id}`,
          kind: "shadow-gambit" as const,
          action: "triggerShadowGambit",
          label: "Shadow Gambit",
          secondaryText: `${marker.spellName} (${marker.spellLevel}d6)`,
          variant: "lightning" as const,
          markerId: marker.id,
          contingencyId: null,
          energyChoices: SHADOW_GAMBIT_ENERGY_TYPES,
        }),
      );
    }
  }

  // 4. Contingency one-click trigger (ONLY when armed)
  const armedContingency = getArmedContingencyForCaster(state, caster.id);
  let contingencyControl: CasterHudControlView | null = null;
  if (armedContingency) {
    contingencyControl = Object.freeze({
      id: `contingency:${armedContingency.id}`,
      kind: "fire-contingency" as const,
      action: "fireContingency",
      label: "Fire Contingency",
      secondaryText: `${armedContingency.companionSpellName} — ${armedContingency.triggerCondition}`,
      variant: "contingency" as const,
      markerId: null,
      contingencyId: armedContingency.id,
    });
    controls.push(contingencyControl);
  }

  // 5. Conceal Spell / Cunning Caster toggle (ONLY when caster owns the feat)
  const hasConceal = casterHasConcealSpell(caster);
  const hasCunning = casterHasCunningCaster(caster);
  let concealToggle: CasterHudControlView | null = null;
  if (hasConceal || hasCunning) {
    concealToggle = Object.freeze({
      id: `conceal:${caster.id}`,
      kind: "conceal-spell" as const,
      action: "toggleConcealSpell",
      label: hasConceal ? "Conceal Spell" : "Cunning Caster",
      secondaryText: null,
      variant: "conceal" as const,
      markerId: null,
      contingencyId: null,
      active: Boolean(input.concealSpellActive),
    });
    controls.push(concealToggle);
  }

  return Object.freeze({
    visible: controls.length > 0,
    casterId: caster.id,
    controls: Object.freeze(controls),
    hasControls: controls.length > 0,
    concealToggle,
    contingencyControl,
  });
}

// ============================================================================
// Pure Action Dispatcher for ApplicationV2 Event Wiring
// ============================================================================

export type DisbeliefTrackerAction =
  | {
    readonly type: "setBeliefState";
    readonly observerId: string;
    readonly beliefState: IllusionBeliefState;
  }
  | {
    readonly type: "rollObserverDisbelief";
    readonly observerId: string;
    readonly informedByDisbeliever?: boolean;
    readonly proofProvided?: boolean;
    readonly preRolled?: number;
    readonly rng?: SpellRngInput;
  }
  | {
    readonly type: "rollInformedDisbelief";
    readonly observerId: string;
    readonly preRolled?: number;
    readonly rng?: SpellRngInput;
  }
  | {
    readonly type: "applyIncontrovertibleProof";
    readonly observerId: string;
  }
  | {
    readonly type: "rollBatchDisbelief";
    readonly observerIds: readonly string[];
    readonly rng?: SpellRngInput;
  }
  | { readonly type: "closeDisbeliefTracker" };

/**
 * Pure ApplicationV2 action handler for the GM-only Disbelief Tracker.
 * Rejects any action from a non-GM caller without mutating state.
 */
export function dispatchDisbeliefTrackerAction(
  managerState: FigmentManagerState,
  uiState: DisbeliefTrackerUiState,
  isGm: boolean,
  action: DisbeliefTrackerAction,
): {
  readonly managerState: FigmentManagerState;
  readonly uiState: DisbeliefTrackerUiState;
  readonly authorized: boolean;
} {
  if (!isGm) {
    return {
      managerState,
      uiState: closeDisbeliefTracker(),
      authorized: false,
    };
  }

  if (action.type === "closeDisbeliefTracker") {
    return {
      managerState,
      uiState: closeDisbeliefTracker(),
      authorized: true,
    };
  }

  if (!uiState.open || !uiState.markerId || !managerState.markers[uiState.markerId]) {
    return {
      managerState,
      uiState,
      authorized: true,
    };
  }

  switch (action.type) {
    case "setBeliefState": {
      if (!(ILLUSION_BELIEF_STATES as readonly string[]).includes(action.beliefState)) {
        return { managerState, uiState, authorized: true };
      }
      const nextManager = setObserverBeliefState(
        managerState,
        uiState.markerId,
        action.observerId,
        action.beliefState,
      );
      return { managerState: nextManager, uiState, authorized: true };
    }
    case "rollObserverDisbelief": {
      const res = resolveObserverDisbelief(
        managerState,
        uiState.markerId,
        action.observerId,
        {
          informedByDisbeliever: action.informedByDisbeliever,
          proofProvided: action.proofProvided,
          preRolled: action.preRolled,
          rng: action.rng,
        },
      );
      return { managerState: res.state, uiState, authorized: true };
    }
    case "rollInformedDisbelief": {
      const res = resolveObserverDisbelief(
        managerState,
        uiState.markerId,
        action.observerId,
        {
          informedByDisbeliever: true,
          preRolled: action.preRolled,
          rng: action.rng,
        },
      );
      return { managerState: res.state, uiState, authorized: true };
    }
    case "applyIncontrovertibleProof": {
      const res = resolveObserverDisbelief(
        managerState,
        uiState.markerId,
        action.observerId,
        { proofProvided: true },
      );
      return { managerState: res.state, uiState, authorized: true };
    }
    case "rollBatchDisbelief": {
      // CRB p. 173: Batch disbelief strictly targets "interacted" observers only.
      const marker = managerState.markers[uiState.markerId];
      const eligibleIds = marker
        ? action.observerIds.filter((id) => marker.observers[id]?.beliefState === "interacted")
        : [];
      if (eligibleIds.length === 0) {
        return { managerState, uiState, authorized: true };
      }
      const res = batchResolveObserverDisbelief(
        managerState,
        uiState.markerId,
        eligibleIds,
        { rng: action.rng },
      );
      return { managerState: res.state, uiState, authorized: true };
    }
  }
}
