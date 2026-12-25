/**
 * PF1e-Next ApplicationV2 Unified Strikes Sheet Part (`module/ux-next/sheets/strikes-part.ts`).
 *
 * Enforces the Progressive Disclosure & Zero Clutter UX Rule (PF2e Standard):
 * - Displays ONLY equipped weapons, active natural attacks, unarmed strike, and enabled maneuvers.
 * - Shows clean 1-click iterative attack chips, concise damage summary, and compact grip/ammo controls
 *   strictly when relevant.
 * - Keeps full modifier breakdowns, critical metadata, DR bypass traits, and shadowed bonuses strictly
 *   behind an explicit click-to-inspect hook (`data-action="inspect-strike"`).
 * - Zero Foundry VTT globals required so `prepareStrikesContext` and action handlers test cleanly in Vitest.
 */

import type { PF1BonusType, ShadowedModifierDiagnostic } from "../../engine/types";
import type { PipelineStage4State, PreparedActorState } from "../../rules/index";
import type { WeaponGrip } from "../../combat-next/index";
import {
  DEFAULT_UNARMED_STRIKE_IMG,
  buildCombinedFullAttackRoutine,
  buildUnifiedStrikes,
  formatSignedBonus,
  type CombatManeuverId,
  type CombinedAttackRoutineViewModel,
  type StrikeActorState,
  type StrikeAttackChipKind,
  type StrikeItemInput,
  type StrikeRollOptionsInput,
  type UnifiedStrikeViewModel,
} from "../../combat-next/strike-factory";
import {
  getGripTooltipRef,
  getManeuverTooltipRef,
  getTraitTooltipRef,
} from "../components/tooltip-catalog";

export const STRIKES_NEXT_TEMPLATE = "systems/pf1-next/templates/actors/parts/strikes-next.hbs" as const;

/**
 * Foundry v14 `ApplicationV2` `PARTS` registration contract for the Unified Strikes tab.
 */
export const STRIKES_NEXT_PART_CONFIG = Object.freeze({
  id: "strikes",
  template: STRIKES_NEXT_TEMPLATE,
  scrollable: [".pf1-next-strikes-list"],
});

const GRIP_SHORT_LABELS: Readonly<Record<WeaponGrip, string>> = Object.freeze({
  "1h": "1H",
  "2h": "2H",
  offhand: "OH",
  thrown: "Throw",
  natural: "Nat",
  ranged: "Ranged",
});

const BONUS_TYPE_LABELS: Readonly<Record<PF1BonusType, string>> = Object.freeze({
  dodge: "Dodge",
  untyped: "Untyped",
  circumstance: "Circumstance",
  racial: "Racial",
  enhancement: "Enhancement",
  armorEnhancement: "Armor Enh",
  shieldEnhancement: "Shield Enh",
  naturalArmorEnhancement: "Natural Armor Enh",
  deflection: "Deflection",
  naturalArmor: "Natural Armor",
  armor: "Armor",
  shield: "Shield",
  resistance: "Resistance",
  morale: "Morale",
  luck: "Luck",
  sacred: "Sacred",
  profane: "Profane",
  insight: "Insight",
  competence: "Competence",
  alchemical: "Alchemical",
  size: "Size",
  trait: "Trait",
  inherent: "Inherent",
  penalty: "Penalty",
});

const TRAIT_DISPLAY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  bludgeoning: "Bludgeoning",
  piercing: "Piercing",
  slashing: "Slashing",
  magic: "Magic",
  coldIron: "Cold Iron",
  alchemicalSilver: "Silver",
  adamantine: "Adamantine",
  good: "Good",
  evil: "Evil",
  lawful: "Lawful",
  chaotic: "Chaotic",
  epic: "Epic",
  ghostTouch: "Ghost Touch",
  "brilliant-energy": "Brilliant Energy",
  reach: "Reach",
  finesse: "Finesse",
  "clustered-shots": "Clustered Shots",
  manyshot: "Manyshot",
  unarmed: "Unarmed",
  nonlethal: "Nonlethal",
  natural: "Natural",
  primary: "Primary",
  secondary: "Secondary",
  "touch-first-increment": "Touch (1st Inc.)",
  "touch-five-increments": "Touch (5 Inc.)",
  scatter: "Scatter",
  splash: "Splash",
});

const SHADOW_REASON_LABELS: Readonly<Record<ShadowedModifierDiagnostic["reason"], string>> = Object.freeze({
  "non-stacking-type": "does not stack with",
  "same-source": "same source as",
  "same-ability-untyped": "same ability mod as",
  "inherent-cap": "capped by",
});

/* -------------------------------------------------------------------------- */
/*  Template View Models                                                      */
/* -------------------------------------------------------------------------- */

export interface StrikeGripButtonView {
  readonly value: WeaponGrip;
  readonly label: string;
  readonly active: boolean;
  readonly tooltipRef: string | null;
}

export interface StrikeInspectTraitView {
  readonly key: string;
  readonly label: string;
  readonly tooltipRef: string | null;
}

export interface StrikeAttackChipView {
  readonly index: number;
  readonly bonus: number;
  readonly label: string;
  readonly suffix: string | null;
  readonly kind: StrikeAttackChipKind;
  readonly ariaLabel: string;
  readonly isManyshot: boolean;
}

export interface StrikeInspectModifierLine {
  readonly label: string;
  readonly value: string;
  readonly typeLabel: string;
  readonly isPenalty: boolean;
}

export interface StrikeInspectShadowedLine {
  readonly label: string;
  readonly value: string;
  readonly typeLabel: string;
  readonly note: string;
}

export interface StrikeInspectView {
  readonly critSummary: string;
  readonly critConfirmLabel: string | null;
  readonly reachOrRangeLabel: string | null;
  readonly traitLabels: readonly string[];
  readonly traits: readonly StrikeInspectTraitView[];
  readonly hasTraits: boolean;
  readonly attackTotalLabel: string;
  readonly attackModifiers: readonly StrikeInspectModifierLine[];
  readonly hasDamageBreakdown: boolean;
  readonly damageTotalLabel: string;
  readonly damageModifiers: readonly StrikeInspectModifierLine[];
  readonly extraDamageParts: readonly { readonly label: string; readonly formula: string }[];
  readonly hasExtraDamageParts: boolean;
  readonly shadowed: readonly StrikeInspectShadowedLine[];
  readonly hasShadowed: boolean;
  readonly statusNotes: readonly string[];
  readonly hasStatusNotes: boolean;
}

export interface StrikeRowView {
  readonly id: string;
  readonly sourceItemId: string;
  readonly label: string;
  readonly img: string | null;
  readonly category: UnifiedStrikeViewModel["category"];
  readonly grip: WeaponGrip;
  readonly chips: readonly StrikeAttackChipView[];
  readonly iterativeSummary: string;
  readonly showFullAttackButton: boolean;
  readonly damageSummary: string;
  readonly hasDamage: boolean;
  readonly showGripControl: boolean;
  readonly gripButtons: readonly StrikeGripButtonView[];
  readonly showAmmoControl: boolean;
  readonly ammoLabel: string | null;
  readonly ammoOutOfStock: boolean;
  readonly isInspected: boolean;
  readonly inspect: StrikeInspectView | null;
}

export interface ManeuverChipView {
  readonly id: string;
  readonly maneuverId: CombatManeuverId;
  readonly label: string;
  readonly bonus: number;
  readonly formattedBonus: string;
  readonly ariaLabel: string;
  readonly tooltipRef: string | null;
}

export interface CombinedRoutineBarView {
  readonly primaryMode: "natural" | "mixed";
  readonly primaryLabel: string;
  readonly primaryPreview: string;
  readonly secondaryNaturalMode: "natural" | null;
  readonly secondaryNaturalLabel: string | null;
  readonly secondaryNaturalPreview: string | null;
}

export interface StrikesPartContext {
  readonly editable: boolean;
  readonly strikes: readonly StrikeRowView[];
  readonly hasStrikes: boolean;
  readonly combinedRoutine: CombinedRoutineBarView | null;
  readonly hasCombinedRoutine: boolean;
  readonly maneuvers: readonly ManeuverChipView[];
  readonly hasManeuvers: boolean;
  readonly inspectedStrikeId: string | null;
}

export interface PrepareStrikesContextInput {
  readonly actorState: StrikeActorState | PreparedActorState | PipelineStage4State;
  readonly items: readonly StrikeItemInput[];
  readonly rollOptions?: StrikeRollOptionsInput;
  /** Strike ID expanded via explicit `data-action="inspect-strike"` click, or null. */
  readonly inspectedStrikeId?: string | null;
  /** Optional precomputed strikes to avoid duplicate synthesis during sheet render. */
  readonly strikes?: readonly UnifiedStrikeViewModel[];
  /** Optional precomputed combined routines to avoid duplicate synthesis during sheet render. */
  readonly naturalRoutine?: CombinedAttackRoutineViewModel | null;
  readonly mixedRoutine?: CombinedAttackRoutineViewModel | null;
  readonly editable?: boolean;
}

/* -------------------------------------------------------------------------- */
/*  Formatting Helpers                                                        */
/* -------------------------------------------------------------------------- */

function formatTraitLabel(trait: string): string {
  const mapped = TRAIT_DISPLAY_LABELS[trait];
  if (mapped) return mapped;
  return trait
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function buildChipAriaLabel(strikeLabel: string, chip: StrikeAttackChipView): string {
  if (chip.isManyshot) {
    return `${strikeLabel} attack ${chip.index + 1} (${chip.label}, Manyshot 2 arrows)`;
  }
  if (chip.suffix) {
    return `${strikeLabel} attack ${chip.index + 1} (${chip.label}, ${chip.suffix})`;
  }
  return `${strikeLabel} attack ${chip.index + 1} (${chip.label})`;
}

function buildInspectView(strike: UnifiedStrikeViewModel): StrikeInspectView {
  const attackModifiers: StrikeInspectModifierLine[] = strike.breakdown.attackModifiers.map((mod) => ({
    label: mod.sourceLabel,
    value: formatSignedBonus(mod.effectiveValue),
    typeLabel: BONUS_TYPE_LABELS[mod.bonusType] ?? mod.bonusType,
    isPenalty: mod.effectiveValue < 0,
  }));

  const damageModifiers: StrikeInspectModifierLine[] = strike.breakdown.damageModifiers.map((mod) => ({
    label: mod.sourceLabel,
    value: formatSignedBonus(mod.effectiveValue),
    typeLabel: BONUS_TYPE_LABELS[mod.bonusType] ?? mod.bonusType,
    isPenalty: mod.effectiveValue < 0,
  }));

  const extraDamageParts = strike.damageParts.slice(1).map((part) => ({
    label: part.label,
    formula: `${part.formula} ${part.damageTypes.map(formatTraitLabel).join("/")}`,
  }));

  const shadowed: StrikeInspectShadowedLine[] = strike.breakdown.shadowed.map((s) => ({
    label: s.sourceLabel,
    value: formatSignedBonus(s.lostValue),
    typeLabel: BONUS_TYPE_LABELS[s.bonusType] ?? s.bonusType,
    note: `${SHADOW_REASON_LABELS[s.reason]} ${s.shadowedByLabel} (${formatSignedBonus(s.winningValue)})`,
  }));

  for (const critShadow of strike.breakdown.shadowedThreatExpansions) {
    shadowed.push({
      label: critShadow.source,
      value: "×2 threat",
      typeLabel: "Critical",
      note: `does not stack with ${critShadow.shadowedBy}`,
    });
  }

  let reachOrRangeLabel: string | null = null;
  if (strike.rangeIncrementFt !== null) {
    reachOrRangeLabel = `Range ${strike.rangeIncrementFt} ft.`;
  } else if (strike.reachFt !== null) {
    reachOrRangeLabel = `Reach ${strike.reachFt} ft.`;
  }

  const statusNotes: string[] = [];
  if (!strike.proficient) {
    statusNotes.push("Non-proficient (-4 attack)");
  }
  if (strike.broken) {
    statusNotes.push("Broken (-2 attack/damage, 20/×2)");
  }

  const traits: StrikeInspectTraitView[] = strike.traits.map((traitKey) => ({
    key: traitKey,
    label: formatTraitLabel(traitKey),
    tooltipRef: getTraitTooltipRef(traitKey),
  }));
  const traitLabels = traits.map((t) => t.label);

  return {
    critSummary: strike.critSummary,
    critConfirmLabel: strike.critConfirmBonus !== 0
      ? `Confirm ${formatSignedBonus(strike.critConfirmBonus)}`
      : null,
    reachOrRangeLabel,
    traitLabels,
    traits,
    hasTraits: traits.length > 0,
    attackTotalLabel: formatSignedBonus(strike.breakdown.attackTotal),
    attackModifiers,
    hasDamageBreakdown: strike.damageParts.length > 0,
    damageTotalLabel: strike.damageSummary,
    damageModifiers,
    extraDamageParts,
    hasExtraDamageParts: extraDamageParts.length > 0,
    shadowed,
    hasShadowed: shadowed.length > 0,
    statusNotes,
    hasStatusNotes: statusNotes.length > 0,
  };
}

function toStrikeRowView(
  strike: UnifiedStrikeViewModel,
  inspectedStrikeId: string | null,
): StrikeRowView {
  const chips: StrikeAttackChipView[] = strike.attacks.map((chip) => {
    const suffix = chip.tag ?? null;
    const baseView: StrikeAttackChipView = {
      index: chip.index,
      bonus: chip.bonus,
      label: chip.formattedBonus,
      suffix,
      kind: chip.kind,
      ariaLabel: "",
      isManyshot: Boolean(chip.manyshot),
    };
    return {
      ...baseView,
      ariaLabel: buildChipAriaLabel(strike.label, baseView),
    };
  });

  const gripButtons: StrikeGripButtonView[] = strike.availableGrips.length > 1
    ? strike.availableGrips.map((g) => ({
      value: g,
      label: GRIP_SHORT_LABELS[g] ?? g,
      active: g === strike.grip,
      tooltipRef: getGripTooltipRef(g),
    }))
    : [];

  let ammoLabel: string | null = null;
  if (strike.ammo) {
    if (strike.ammo.abundant && strike.ammo.capacity === null) {
      ammoLabel = "∞";
    } else {
      ammoLabel = strike.ammo.capacity !== null
        ? `${strike.ammo.remaining}/${strike.ammo.capacity}`
        : String(strike.ammo.remaining);
    }
  }

  const isInspected = inspectedStrikeId === strike.id;

  return {
    id: strike.id,
    sourceItemId: strike.sourceItemId,
    label: strike.label,
    img: strike.img?.trim() || (strike.category === "unarmed" ? DEFAULT_UNARMED_STRIKE_IMG : null),
    category: strike.category,
    grip: strike.grip,
    chips,
    iterativeSummary: chips.map((c) => c.label).join(" / "),
    showFullAttackButton: chips.length > 1,
    damageSummary: strike.damageSummary,
    hasDamage: strike.damageSummary.length > 0,
    showGripControl: gripButtons.length > 1,
    gripButtons,
    showAmmoControl: strike.ammo !== null,
    ammoLabel,
    ammoOutOfStock:
      strike.ammo !== null
      && !strike.ammo.abundant
      && strike.ammo.perShot > 0
      && strike.ammo.remaining < strike.ammo.perShot,
    isInspected,
    inspect: isInspected ? buildInspectView(strike) : null,
  };
}

/* -------------------------------------------------------------------------- */
/*  Public Context Builder & ApplicationV2 Action Handlers                    */
/* -------------------------------------------------------------------------- */

/**
 * Toggle helper for click-to-inspect disclosure (`data-action="inspect-strike"`).
 */
export function toggleInspectedStrike(
  currentInspectedId: string | null | undefined,
  clickedStrikeId: string | null | undefined,
): string | null {
  if (!clickedStrikeId) return null;
  return currentInspectedId === clickedStrikeId ? null : clickedStrikeId;
}

/**
 * Prepares the minimal, zero-clutter `ApplicationV2` Handlebars context for `strikes-next.hbs`.
 */
export function prepareStrikesContext(input: PrepareStrikesContextInput): StrikesPartContext {
  const allStrikes = input.strikes
    ?? buildUnifiedStrikes(input.actorState, input.items, input.rollOptions);
  const inspectedStrikeId = input.inspectedStrikeId ?? null;

  const strikeRows: StrikeRowView[] = [];
  const maneuvers: ManeuverChipView[] = [];

  for (let i = 0; i < allStrikes.length; i += 1) {
    const strike = allStrikes[i]!;
    if (strike.category === "maneuver" && strike.maneuverId) {
      const bonus = strike.iterativeBonuses[0] ?? 0;
      const formattedBonus = formatSignedBonus(bonus);
      maneuvers.push({
        id: strike.id,
        maneuverId: strike.maneuverId,
        label: strike.label,
        bonus,
        formattedBonus,
        ariaLabel: `${strike.label} combat maneuver (${formattedBonus})`,
        tooltipRef: getManeuverTooltipRef(strike.maneuverId),
      });
    } else {
      strikeRows.push(toStrikeRowView(strike, inspectedStrikeId));
    }
  }

  // Zero-Clutter Gate: render compact combined routine bar ONLY when actor has a combined natural or mixed routine!
  const naturalRoutine = input.naturalRoutine !== undefined
    ? input.naturalRoutine
    : buildCombinedFullAttackRoutine(input.actorState, input.items, input.rollOptions, "natural");
  const mixedRoutine = input.mixedRoutine !== undefined
    ? input.mixedRoutine
    : buildCombinedFullAttackRoutine(input.actorState, input.items, input.rollOptions, "mixed");

  let combinedRoutine: CombinedRoutineBarView | null = null;
  if (mixedRoutine) {
    combinedRoutine = {
      primaryMode: "mixed",
      primaryLabel: mixedRoutine.label,
      primaryPreview: mixedRoutine.previewSummary,
      secondaryNaturalMode: naturalRoutine ? "natural" : null,
      secondaryNaturalLabel: naturalRoutine ? "Natural Only" : null,
      secondaryNaturalPreview: naturalRoutine ? naturalRoutine.previewSummary : null,
    };
  } else if (naturalRoutine) {
    combinedRoutine = {
      primaryMode: "natural",
      primaryLabel: naturalRoutine.label,
      primaryPreview: naturalRoutine.previewSummary,
      secondaryNaturalMode: null,
      secondaryNaturalLabel: null,
      secondaryNaturalPreview: null,
    };
  }

  return {
    editable: input.editable ?? true,
    strikes: strikeRows,
    hasStrikes: strikeRows.length > 0,
    combinedRoutine,
    hasCombinedRoutine: combinedRoutine !== null,
    maneuvers,
    hasManeuvers: maneuvers.length > 0,
    inspectedStrikeId,
  };
}

export interface StrikeActionTargetLike {
  readonly dataset?: Readonly<Record<string, string | undefined>>;
}

export interface StrikeActionEventLike {
  readonly shiftKey?: boolean;
}

export interface StrikesActionCallbacks {
  readonly onRollAttack?: (params: {
    readonly strikeId: string;
    readonly attackIndex: number;
    readonly skipDialog: boolean;
  }) => void | Promise<void>;
  readonly onRollFullAttack?: (params: {
    readonly strikeId: string;
    readonly skipDialog: boolean;
  }) => void | Promise<void>;
  readonly onRollDamage?: (params: {
    readonly strikeId: string;
    readonly skipDialog: boolean;
  }) => void | Promise<void>;
  readonly onRollManeuver?: (params: {
    readonly strikeId: string;
    readonly maneuverId: CombatManeuverId;
    readonly skipDialog: boolean;
  }) => void | Promise<void>;
  readonly onSetGrip?: (params: {
    readonly strikeId: string;
    readonly itemId: string;
    readonly grip: WeaponGrip;
  }) => void | Promise<void>;
  readonly onInspectStrike?: (params: { readonly strikeId: string }) => void | Promise<void>;
  readonly onReloadAmmo?: (params: {
    readonly strikeId: string;
    readonly itemId: string;
  }) => void | Promise<void>;
  readonly onRollCombinedRoutine?: (params: {
    readonly routineMode: "natural" | "mixed";
    readonly skipDialog: boolean;
  }) => void | Promise<void>;
}

export type StrikesActionHandler = (
  event: StrikeActionEventLike,
  target: StrikeActionTargetLike,
) => void | Promise<void>;

/**
 * Builds Foundry v14 `ApplicationV2` `DEFAULT_OPTIONS.actions` handlers for `strikes-next.hbs`.
 */
export function createStrikesActionHandlers(
  callbacks: StrikesActionCallbacks,
): Readonly<Record<string, StrikesActionHandler>> {
  return Object.freeze({
    "roll-strike-attack": (event, target) => {
      const strikeId = target.dataset?.strikeId;
      if (!strikeId || !callbacks.onRollAttack) return;
      const parsed = Number(target.dataset?.attackIndex ?? "0");
      const attackIndex = Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
      return callbacks.onRollAttack({
        strikeId,
        attackIndex,
        skipDialog: !event.shiftKey,
      });
    },
    "roll-strike-full": (event, target) => {
      const strikeId = target.dataset?.strikeId;
      if (!strikeId || !callbacks.onRollFullAttack) return;
      return callbacks.onRollFullAttack({
        strikeId,
        skipDialog: !event.shiftKey,
      });
    },
    "roll-strike-damage": (event, target) => {
      const strikeId = target.dataset?.strikeId;
      if (!strikeId || !callbacks.onRollDamage) return;
      return callbacks.onRollDamage({
        strikeId,
        skipDialog: !event.shiftKey,
      });
    },
    "roll-maneuver": (event, target) => {
      const strikeId = target.dataset?.strikeId;
      const maneuverId = target.dataset?.maneuverId as CombatManeuverId | undefined;
      if (!strikeId || !maneuverId || !callbacks.onRollManeuver) return;
      return callbacks.onRollManeuver({
        strikeId,
        maneuverId,
        skipDialog: !event.shiftKey,
      });
    },
    "set-strike-grip": (_event, target) => {
      const strikeId = target.dataset?.strikeId;
      const itemId = target.dataset?.itemId;
      const grip = target.dataset?.grip as WeaponGrip | undefined;
      if (!strikeId || !itemId || !grip || !callbacks.onSetGrip) return;
      return callbacks.onSetGrip({ strikeId, itemId, grip });
    },
    "inspect-strike": (_event, target) => {
      const strikeId = target.dataset?.strikeId;
      if (!strikeId || !callbacks.onInspectStrike) return;
      return callbacks.onInspectStrike({ strikeId });
    },
    "reload-strike-ammo": (_event, target) => {
      const strikeId = target.dataset?.strikeId;
      const itemId = target.dataset?.itemId;
      if (!strikeId || !itemId || !callbacks.onReloadAmmo) return;
      return callbacks.onReloadAmmo({ strikeId, itemId });
    },
    "roll-combined-routine": (event, target) => {
      const rawMode = target.dataset?.routineMode;
      const routineMode: "natural" | "mixed" = rawMode === "mixed" ? "mixed" : "natural";
      if (!callbacks.onRollCombinedRoutine) return;
      return callbacks.onRollCombinedRoutine({
        routineMode,
        skipDialog: !event.shiftKey,
      });
    },
  });
}
