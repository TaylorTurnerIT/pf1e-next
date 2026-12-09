/**
 * On-Demand Click-to-Inspect Modifier Breakdown Popover (Phase 1-2).
 *
 * Progressive Disclosure & Zero Clutter invariants:
 * - Default sheet display carries ONLY the clean final stat value (`AC 29`,
 *   `Fort +15`, `Will +12`) — zero modifier counts, zero banners, zero noise.
 * - Opens STRICTLY on explicit click or keyboard inspect (never on hover).
 * - Separates winning positive bonuses (`applied`), active penalties
 *   (`penalties`), shadowed duplicates (`shadowed`, e.g., Amulet of Natural
 *   Armor +2 under Barkskin +5), and rule-blocked/rejected entries (`rejected`,
 *   e.g., Paizo June 2013 FAQ double-ability-mod or Touch/Flat-Footed AC
 *   exclusions) with short plain-English reasons and zero jargon.
 * - Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 */

import {
  BonusLedger,
  normalizeTarget,
  type BonusResolution,
  type BonusResolveOptions,
  type RejectedModifierDiagnostic,
  type ResolvedModifier,
} from "../../engine/bonus-ledger";
import type { PF1BonusType, ShadowedModifierDiagnostic } from "../../engine/types";

export const MODIFIER_POPOVER_TEMPLATE =
  "systems/pf1-next/templates/ux-next/modifier-popover.hbs" as const;

export type ModifierBreakdownRowKind = "bonus" | "penalty" | "shadowed" | "rejected";

export type ModifierBreakdownReasonCode =
  | ShadowedModifierDiagnostic["reason"]
  | RejectedModifierDiagnostic["reason"];

export interface ModifierBreakdownRow {
  readonly id: string;
  readonly label: string;
  readonly sourceTag: string;
  readonly bonusType: PF1BonusType;
  readonly typeLabel: string;
  readonly value: number;
  readonly formattedValue: string;
  readonly kind: ModifierBreakdownRowKind;
  readonly muted: boolean;
  readonly reason: string | null;
  readonly reasonCode: ModifierBreakdownReasonCode | null;
}

/**
 * Clean, zero-clutter stat summary for the default actor sheet.
 * Intentionally omits modifier counts, shadowed badges, and diagnostics.
 */
export interface StatDisplaySummary {
  readonly target: string;
  readonly label: string;
  readonly total: number;
  readonly formattedTotal: string;
}

export interface ModifierBreakdownView {
  readonly defaultDisplay: StatDisplaySummary;
  readonly target: string;
  readonly targetLabel: string;
  readonly total: number;
  readonly formattedTotal: string;
  readonly baseValue: number | null;
  readonly baseLabel: string | null;
  readonly positiveTotal: number;
  readonly penaltyTotal: number;
  readonly applied: readonly ModifierBreakdownRow[];
  readonly penalties: readonly ModifierBreakdownRow[];
  readonly shadowed: readonly ModifierBreakdownRow[];
  readonly rejected: readonly ModifierBreakdownRow[];
  readonly suppressed: readonly ModifierBreakdownRow[];
  readonly hasApplied: boolean;
  readonly hasPenalties: boolean;
  readonly hasSuppressed: boolean;
  readonly open: false;
}

export type ModifierBreakdownSource =
  | BonusResolution
  | BonusLedger
  | ReadonlyMap<string, BonusResolution>;

export interface BuildModifierBreakdownOptions {
  readonly baseValue?: number;
  readonly baseLabel?: string;
  readonly targetLabel?: string;
  readonly signedTotal?: boolean;
  readonly includeInactive?: boolean;
  readonly resolveOptions?: BonusResolveOptions;
}

export type PopoverInteraction = "click" | "keyboard-inspect" | "hover";

export interface ModifierPopoverState {
  readonly open: boolean;
  readonly target: string | null;
  readonly breakdown: ModifierBreakdownView | null;
}

const BONUS_TYPE_LABELS: Readonly<Record<PF1BonusType, string>> = Object.freeze({
  dodge: "Dodge",
  untyped: "Untyped",
  circumstance: "Circumstance",
  racial: "Racial",
  enhancement: "Enhancement",
  armorEnhancement: "Armor Enh.",
  shieldEnhancement: "Shield Enh.",
  naturalArmorEnhancement: "Natural Armor Enh.",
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

const BONUS_TYPE_REASON_PHRASES: Readonly<Record<PF1BonusType, string>> = Object.freeze({
  dodge: "dodge",
  untyped: "untyped",
  circumstance: "circumstance",
  racial: "racial",
  enhancement: "enhancement",
  armorEnhancement: "armor enhancement",
  shieldEnhancement: "shield enhancement",
  naturalArmorEnhancement: "natural armor",
  deflection: "deflection",
  naturalArmor: "natural armor",
  armor: "armor",
  shield: "shield",
  resistance: "resistance",
  morale: "morale",
  luck: "luck",
  sacred: "sacred",
  profane: "profane",
  insight: "insight",
  competence: "competence",
  alchemical: "alchemical",
  size: "size",
  trait: "trait",
  inherent: "inherent",
  penalty: "penalty",
});

const TARGET_LABELS: Readonly<Record<string, string>> = Object.freeze({
  ac: "Armor Class",
  touch: "Touch AC",
  flatFooted: "Flat-Footed AC",
  fort: "Fortitude",
  ref: "Reflex",
  will: "Will",
  allsaves: "Saving Throws",
  attack: "Attack",
  allattacks: "All Attacks",
  melee: "Melee Attack",
  ranged: "Ranged Attack",
  damage: "Damage",
  "melee-attack": "Melee Attack",
  "ranged-attack": "Ranged Attack",
  "melee-damage": "Melee Damage",
  "ranged-damage": "Ranged Damage",
  init: "Initiative",
  cmb: "CMB",
  cmd: "CMD",
  cl: "Caster Level",
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
  reach: "Reach",
});

const UNSIGNED_TARGETS: ReadonlySet<string> = new Set<string>([
  "ac",
  "touch",
  "flatFooted",
  "cmd",
  "str",
  "dex",
  "con",
  "int",
  "wis",
  "cha",
  "cl",
  "reach",
]);

const INACTIVE_REJECTION_REASONS: ReadonlySet<RejectedModifierDiagnostic["reason"]> = new Set([
  "disabled",
  "zero-value",
  "non-finite",
]);

function formatSignedNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return value >= 0 ? `+${value}` : `${value}`;
}

export function formatBonusTypeLabel(bonusType: PF1BonusType): string {
  return BONUS_TYPE_LABELS[bonusType] ?? "Untyped";
}

export function formatTargetLabel(target: string): string {
  const norm = normalizeTarget(target);
  const exact = TARGET_LABELS[norm];
  if (exact) return exact;
  if (norm.startsWith("skill:")) {
    const skillPart = norm.slice("skill:".length);
    return skillPart
      .split(/[-_]+/)
      .filter((s) => s.length > 0)
      .map((s) => `${s[0]!.toUpperCase()}${s.slice(1)}`)
      .join(" ");
  }
  return norm
    .split(/[-_:]+/)
    .filter((s) => s.length > 0)
    .map((s) => `${s[0]!.toUpperCase()}${s.slice(1)}`)
    .join(" ");
}

function formatShadowedReason(diag: ShadowedModifierDiagnostic): string {
  const typePhrase = BONUS_TYPE_REASON_PHRASES[diag.bonusType] ?? "typed";
  switch (diag.reason) {
    case "non-stacking-type":
      return `Superseded by ${diag.shadowedByLabel} (${formatSignedNumber(diag.winningValue)} ${typePhrase})`;
    case "same-source":
      return diag.lostValue < 0
        ? `Superseded by ${diag.shadowedByLabel} (${formatSignedNumber(diag.winningValue)} same source)`
        : `Same source as ${diag.shadowedByLabel} (${formatSignedNumber(diag.winningValue)})`;
    case "same-ability-untyped":
      return `Does not stack with ${diag.shadowedByLabel} (same ability modifier)`;
    case "inherent-cap":
      return "Capped at +5 inherent bonus";
  }
}

function formatRejectedReason(diag: RejectedModifierDiagnostic): string {
  switch (diag.reason) {
    case "ineligible-for-touch-ac":
      return "Does not apply to Touch AC";
    case "ineligible-for-flat-footed-ac":
      return "Lost while Flat-Footed";
    case "inherent-non-ability-target":
      return "Inherent bonuses apply only to ability scores";
    case "stat-replaced":
      return diag.replacedByLabel
        ? `Replaced by ${diag.replacedByLabel}`
        : "Replaced by alternate ability";
    case "disabled":
      return "Disabled";
    case "zero-value":
      return "No net modifier";
    case "non-finite":
      return "Invalid modifier";
  }
}

function isBonusResolution(source: ModifierBreakdownSource): source is BonusResolution {
  return (
    typeof source === "object"
    && source !== null
    && "winningModifiers" in source
    && "shadowedModifiers" in source
    && "rejectedModifiers" in source
  );
}

function resolveInputSource(
  ledgerResult: ModifierBreakdownSource,
  target?: string,
  resolveOptions?: BonusResolveOptions,
): BonusResolution {
  if (
    ledgerResult instanceof BonusLedger
    || (typeof ledgerResult === "object"
      && ledgerResult !== null
      && "resolve" in ledgerResult
      && typeof (ledgerResult as { resolve?: unknown }).resolve === "function")
  ) {
    return (ledgerResult as BonusLedger).resolve(target ?? "ac", resolveOptions);
  }
  if (ledgerResult instanceof Map) {
    const normTarget = normalizeTarget(target ?? "ac");
    const found = ledgerResult.get(normTarget);
    if (found) return found;
    return {
      target: normTarget,
      total: 0,
      positiveTotal: 0,
      penaltyTotal: 0,
      winningModifiers: [],
      shadowedModifiers: [],
      rejectedModifiers: [],
      byType: {},
    };
  }
  if (isBonusResolution(ledgerResult)) {
    return ledgerResult;
  }
  const normTarget = normalizeTarget(target ?? "ac");
  return {
    target: normTarget,
    total: 0,
    positiveTotal: 0,
    penaltyTotal: 0,
    winningModifiers: [],
    shadowedModifiers: [],
    rejectedModifiers: [],
    byType: {},
  };
}

function buildAppliedRow(mod: ResolvedModifier, index: number): ModifierBreakdownRow {
  const isPenalty = mod.effectiveValue < 0;
  return Object.freeze({
    id: mod.id ?? `${isPenalty ? "penalty" : "bonus"}:${mod.sourceTag}:${index}`,
    label: mod.sourceLabel,
    sourceTag: mod.sourceTag,
    bonusType: mod.bonusType,
    typeLabel: formatBonusTypeLabel(mod.bonusType),
    value: mod.effectiveValue,
    formattedValue: formatSignedNumber(mod.effectiveValue),
    kind: isPenalty ? "penalty" : "bonus",
    muted: false,
    reason: null,
    reasonCode: null,
  });
}

/**
 * Transforms a `BonusLedger` resolution into a clean, minimal click-to-inspect
 * `ModifierBreakdownView`.
 *
 * - Keeps `defaultDisplay` strictly limited to final stat label and total.
 * - Splits `applied` (positive winning bonuses), `penalties` (active negative
 *   modifiers), `shadowed` (superseded duplicates/caps), and `rejected`
 *   (rule-blocked entries such as Paizo FAQ same-ability-untyped or Touch/FF
 *   exclusions), plus unified `suppressed` for quiet popover rendering.
 */
export function buildModifierBreakdownView(
  ledgerResult: ModifierBreakdownSource,
  target?: string,
  options: BuildModifierBreakdownOptions = {},
): ModifierBreakdownView {
  const resolution = resolveInputSource(ledgerResult, target, options.resolveOptions);
  const resolvedTarget = target ? normalizeTarget(target) : resolution.target;
  const targetLabel = options.targetLabel ?? formatTargetLabel(resolvedTarget);
  const baseValue = options.baseValue !== undefined && Number.isFinite(options.baseValue)
    ? options.baseValue
    : null;
  const baseLabel = baseValue !== null ? (options.baseLabel ?? "Base") : null;
  const total = resolution.total + (baseValue ?? 0);
  const signedTotal = options.signedTotal ?? (baseValue === null && !UNSIGNED_TARGETS.has(resolvedTarget));
  const formattedTotal = signedTotal ? formatSignedNumber(total) : `${total}`;

  const applied: ModifierBreakdownRow[] = [];
  const penalties: ModifierBreakdownRow[] = [];

  for (let i = 0; i < resolution.winningModifiers.length; i += 1) {
    const mod = resolution.winningModifiers[i]!;
    if (mod.effectiveValue > 0) {
      applied.push(buildAppliedRow(mod, i));
    } else if (mod.effectiveValue < 0) {
      penalties.push(buildAppliedRow(mod, i));
    }
  }

  const shadowed: ModifierBreakdownRow[] = [];
  const rejected: ModifierBreakdownRow[] = [];

  for (let i = 0; i < resolution.shadowedModifiers.length; i += 1) {
    const diag = resolution.shadowedModifiers[i]!;
    const isFaqRejected = diag.reason === "same-ability-untyped";
    const row: ModifierBreakdownRow = Object.freeze({
      id: `${isFaqRejected ? "rejected" : "shadowed"}:${diag.sourceTag}:${i}`,
      label: diag.sourceLabel,
      sourceTag: diag.sourceTag,
      bonusType: diag.bonusType,
      typeLabel: formatBonusTypeLabel(diag.bonusType),
      value: diag.lostValue,
      formattedValue: formatSignedNumber(diag.lostValue),
      kind: isFaqRejected ? "rejected" : "shadowed",
      muted: true,
      reason: formatShadowedReason(diag),
      reasonCode: diag.reason,
    });
    if (isFaqRejected) {
      rejected.push(row);
    } else {
      shadowed.push(row);
    }
  }

  const includeInactive = options.includeInactive === true;
  for (let i = 0; i < resolution.rejectedModifiers.length; i += 1) {
    const diag = resolution.rejectedModifiers[i]!;
    if (!includeInactive && INACTIVE_REJECTION_REASONS.has(diag.reason)) {
      continue;
    }
    rejected.push(
      Object.freeze({
        id: `rejected:${diag.sourceTag}:${i}`,
        label: diag.sourceLabel,
        sourceTag: diag.sourceTag,
        bonusType: diag.bonusType,
        typeLabel: formatBonusTypeLabel(diag.bonusType),
        value: diag.rawValue,
        formattedValue: formatSignedNumber(diag.rawValue),
        kind: "rejected",
        muted: true,
        reason: formatRejectedReason(diag),
        reasonCode: diag.reason,
      }),
    );
  }

  const suppressed: readonly ModifierBreakdownRow[] = Object.freeze([
    ...shadowed,
    ...rejected,
  ]);

  const defaultDisplay: StatDisplaySummary = Object.freeze({
    target: resolvedTarget,
    label: targetLabel,
    total,
    formattedTotal,
  });

  return Object.freeze({
    defaultDisplay,
    target: resolvedTarget,
    targetLabel,
    total,
    formattedTotal,
    baseValue,
    baseLabel,
    positiveTotal: resolution.positiveTotal,
    penaltyTotal: resolution.penaltyTotal,
    applied: Object.freeze(applied),
    penalties: Object.freeze(penalties),
    shadowed: Object.freeze(shadowed),
    rejected: Object.freeze(rejected),
    suppressed,
    hasApplied: applied.length > 0,
    hasPenalties: penalties.length > 0,
    hasSuppressed: suppressed.length > 0,
    open: false as const,
  });
}

/**
 * Creates a closed modifier popover state (Progressive Disclosure default).
 */
export function createModifierPopoverState(): ModifierPopoverState {
  return Object.freeze({
    open: false,
    target: null,
    breakdown: null,
  });
}

/**
 * Opens the modifier popover strictly on explicit click or keyboard inspect.
 * Hover events are ignored to prevent unsolicited tooltip clutter.
 */
export function openModifierPopover(
  state: ModifierPopoverState,
  breakdown: ModifierBreakdownView,
  interaction: PopoverInteraction,
): ModifierPopoverState {
  if (interaction === "hover") {
    return state;
  }
  return Object.freeze({
    open: true,
    target: breakdown.target,
    breakdown,
  });
}

/**
 * Toggles the modifier popover for a stat target strictly on explicit click
 * or keyboard inspect. Hover events never open or close the popover.
 */
export function toggleModifierPopover(
  state: ModifierPopoverState,
  breakdown: ModifierBreakdownView,
  interaction: PopoverInteraction,
): ModifierPopoverState {
  if (interaction === "hover") {
    return state;
  }
  if (state.open && state.target === breakdown.target) {
    return closeModifierPopover();
  }
  return openModifierPopover(state, breakdown, interaction);
}

/**
 * Closes the modifier popover cleanly.
 */
export function closeModifierPopover(): ModifierPopoverState {
  return createModifierPopoverState();
}
