/**
 * PF1e-Next Opt-In Spellbook Metamagic Drawer (Phase 3-2).
 *
 * Pure-TypeScript `ApplicationV2`-compatible view-model and immutable state
 * controller wired directly to `module/engine/metamagic-resolver.ts`.
 *
 * Core Invariants:
 * - Strictly opt-in drawer opened when the player explicitly clicks "Metamagic"
 *   in the Spellbook (never rendered on the active combat play sheet; hover
 *   events never open the drawer).
 * - Zero spell item cloning: metamagic overlays are tracked by `baseSpellId`
 *   without duplicating or mutating base spell documents.
 * - Full `A_METAMAGIC_01`–`A_METAMAGIC_05` enforcement:
 *   - Slot cap `<= 9` (and `<= maxCastableSpellLevel`)
 *   - Casting ability `>= 10 + effectiveSlotLevel`
 *   - Trait/feat cost reducers (`Magical Lineage`, `Wayang Spellhunter`,
 *     `Spell Perfection`) with strict reducer floor (`>= baseSpellLevel`)
 *   - Metamagic Rods (`Lesser <= 3`, `Normal <= 6`, `Greater <= 9`, `3/day`
 *     charge tracking, strict 1-rod-per-spell CRB p. 536 rule)
 *   - Spontaneous casting-time upgrade with `Quicken Spell` Swift override
 * - 1-click `Pearl of Power` (prepared) and `Runestone of Power` (spontaneous)
 *   spell slot recall.
 * - Pure TypeScript — zero Foundry VTT globals, zero DOM dependencies.
 *
 * Provenance: original_book_verified: false.
 */

import {
  METAMAGIC_ADJUSTMENTS,
  ROD_MAX_SPELL_LEVEL,
  checkSpellPerfectionPrerequisites,
  getMetamagicAdjustment,
  normalizeMetamagicKey,
  resolveMetamagic,
  type BaseCastingTime,
  type MetamagicResolutionResult,
  type MetamagicRodTier,
  type MetamagicViolation,
  type OwnedMetamagicRod,
  type SpellPerfectionConfig,
} from "../../engine/metamagic-resolver";
import { formatSchoolName } from "../formatters";

export const METAMAGIC_DRAWER_TEMPLATE =
  "systems/pf1-next/templates/ux-next/metamagic-drawer.hbs" as const;

/**
 * Foundry v14 `ApplicationV2` options contract for the opt-in Spellbook Metamagic Drawer.
 */
export const METAMAGIC_DRAWER_APP_OPTIONS = Object.freeze({
  id: "pf1-next-metamagic-drawer",
  tag: "section",
  classes: Object.freeze(["pf1-next-drawer", "pf1-next-metamagic-drawer"]),
  window: Object.freeze({
    title: "Metamagic",
    resizable: true,
  }),
  position: Object.freeze({
    width: 460,
    height: "auto" as const,
  }),
  template: METAMAGIC_DRAWER_TEMPLATE,
  optInOnly: true as const,
  renderOnCombatSheet: false as const,
});

export interface MetamagicCatalogEntry {
  readonly key: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly slotAdjust: number;
  readonly variableSlotAdjust: boolean;
  readonly summary: string;
}

/**
 * Canonical 13 core PF1e-Next metamagic feats exposed by the Spellbook Drawer.
 * Any additional owned feat present in `METAMAGIC_ADJUSTMENTS` is also supported.
 */
export const FEATURED_METAMAGIC_CATALOG: readonly MetamagicCatalogEntry[] = Object.freeze([
  Object.freeze({
    key: "empower spell",
    label: "Empower Spell",
    shortLabel: "Empower",
    slotAdjust: 2,
    variableSlotAdjust: false,
    summary: "Increases variable numeric effects by 50%.",
  }),
  Object.freeze({
    key: "maximize spell",
    label: "Maximize Spell",
    shortLabel: "Maximize",
    slotAdjust: 3,
    variableSlotAdjust: false,
    summary: "Maximizes variable numeric spell effects.",
  }),
  Object.freeze({
    key: "quicken spell",
    label: "Quicken Spell",
    shortLabel: "Quicken",
    slotAdjust: 4,
    variableSlotAdjust: false,
    summary: "Casts as a swift action.",
  }),
  Object.freeze({
    key: "extend spell",
    label: "Extend Spell",
    shortLabel: "Extend",
    slotAdjust: 1,
    variableSlotAdjust: false,
    summary: "Doubles spell duration.",
  }),
  Object.freeze({
    key: "persistent spell",
    label: "Persistent Spell",
    shortLabel: "Persistent",
    slotAdjust: 2,
    variableSlotAdjust: false,
    summary: "Targets that pass their first save must reroll.",
  }),
  Object.freeze({
    key: "dazing spell",
    label: "Dazing Spell",
    shortLabel: "Dazing",
    slotAdjust: 3,
    variableSlotAdjust: false,
    summary: "Dazes damaged foes that fail a save.",
  }),
  Object.freeze({
    key: "rime spell",
    label: "Rime Spell",
    shortLabel: "Rime",
    slotAdjust: 1,
    variableSlotAdjust: false,
    summary: "Cold damage entangles targets.",
  }),
  Object.freeze({
    key: "solid shadows",
    label: "Solid Shadows",
    shortLabel: "Solid Shadows",
    slotAdjust: 1,
    variableSlotAdjust: false,
    summary: "Raises shadow reality by +20% (max 100%).",
  }),
  Object.freeze({
    key: "fleeting spell",
    label: "Fleeting Spell",
    shortLabel: "Fleeting",
    slotAdjust: 0,
    variableSlotAdjust: false,
    summary: "Halves duration; dismiss as a swift action.",
  }),
  Object.freeze({
    key: "conceal spell",
    label: "Conceal Spell",
    shortLabel: "Conceal",
    slotAdjust: 0,
    variableSlotAdjust: false,
    summary: "Hides spellcasting behind an opposed skill check.",
  }),
  Object.freeze({
    key: "heighten spell",
    label: "Heighten Spell",
    shortLabel: "Heighten",
    slotAdjust: 0,
    variableSlotAdjust: true,
    summary: "Raises effective spell level and Save DC.",
  }),
  Object.freeze({
    key: "selective spell",
    label: "Selective Spell",
    shortLabel: "Selective",
    slotAdjust: 1,
    variableSlotAdjust: false,
    summary: "Excludes allies from an instantaneous area spell.",
  }),
  Object.freeze({
    key: "reach spell",
    label: "Reach Spell",
    shortLabel: "Reach",
    slotAdjust: 1,
    variableSlotAdjust: false,
    summary: "Increases spell range by one category.",
  }),
]);

const CATALOG_BY_KEY: ReadonlyMap<string, MetamagicCatalogEntry> = new Map(
  FEATURED_METAMAGIC_CATALOG.map((entry) => [entry.key, entry]),
);

const CASTING_TIME_LABELS: Readonly<Record<BaseCastingTime, string>> = Object.freeze({
  swift: "Swift",
  immediate: "Immediate",
  standard: "Standard",
  "full-round": "Full-Round",
  longer: "1+ Rounds",
});

const ROD_TIER_LABELS: Readonly<Record<MetamagicRodTier, string>> = Object.freeze({
  lesser: "Lesser (≤3rd)",
  normal: "Normal (≤6th)",
  greater: "Greater (≤9th)",
});

/* -------------------------------------------------------------------------- */
/*  Data Contracts                                                            */
/* -------------------------------------------------------------------------- */

export type DrawerOpenInteraction = "click" | "keyboard" | "hover";

export type CasterPreparationType = "prepared" | "spontaneous";

export interface MetamagicBaseSpell {
  readonly id: string;
  readonly name: string;
  readonly baseLevel: number;
  readonly school?: string;
  readonly baseCastingTime?: BaseCastingTime;
  readonly baseDc?: number;
  /** Optional prepared slot level if this spell was prepared in a higher slot. */
  readonly preparedSlotLevel?: number;
  readonly preparedMax?: number;
  readonly preparedRemaining?: number;
  /** Expended casts eligible for Pearl of Power recall. */
  readonly expendedCount?: number;
  readonly hasMagicalLineage?: boolean;
  readonly hasWayangSpellhunter?: boolean;
}

export interface MetamagicRodItem {
  readonly id: string;
  readonly name: string;
  readonly metamagic: string;
  readonly tier: MetamagicRodTier;
  readonly chargesRemaining: number;
  readonly maxCharges: number;
}

export type SpellRecallItemKind = "pearl-of-power" | "runestone-of-power";

export interface SpellRecallItem {
  readonly id: string;
  readonly name: string;
  readonly kind: SpellRecallItemKind;
  readonly spellLevel: number;
  readonly chargesRemaining: number;
  readonly maxCharges: number;
}

export interface SpellSlotPool {
  readonly level: number;
  readonly max: number;
  readonly remaining: number;
}

/**
 * Ephemeral/prepared metamagic overlay anchored to a base spell ID.
 * Prevents duplicate spell item cloning in the spellbook.
 */
export interface SpellMetamagicOverlay {
  readonly baseSpellId: string;
  readonly appliedMetamagic: readonly string[];
  readonly heightenTargetLevel?: number;
  readonly activeRodId: string | null;
  readonly activeRodChargeConsumed: boolean;
  readonly useMagicalLineage?: boolean;
  readonly useWayangSpellhunter?: boolean;
  readonly useSpellPerfection?: boolean;
  readonly spellPerfectionFreeFeat?: string;
}

export type MetamagicRecallViolationCode =
  | "RECALL_ITEM_NOT_FOUND"
  | "RECALL_CHARGES_EXHAUSTED"
  | "RECALL_CASTER_TYPE_MISMATCH"
  | "RECALL_LEVEL_MISMATCH"
  | "RECALL_NO_EXPENDED_SLOT"
  | "SPELL_NOT_SELECTED";

export interface MetamagicDrawerError {
  readonly code: MetamagicViolation["code"] | MetamagicRecallViolationCode;
  readonly axiomId: MetamagicViolation["axiomId"] | "A_RECALL";
  readonly message: string;
}

export interface SpellRecallEvent {
  readonly itemId: string;
  readonly itemName: string;
  readonly kind: SpellRecallItemKind;
  readonly spellId: string | null;
  readonly spellName: string | null;
  readonly recalledLevel: number;
  readonly chargesRemaining: number;
}

export interface MetamagicDrawerState {
  readonly open: boolean;
  readonly actorId: string;
  readonly casterType: CasterPreparationType;
  readonly maxCastableSpellLevel: number;
  readonly castingAbilityScore?: number;
  readonly spontaneousCastingTimeExempt: boolean;
  readonly spells: readonly MetamagicBaseSpell[];
  readonly selectedSpellId: string | null;
  readonly ownedMetamagicFeats: readonly string[];
  readonly overlaysBySpellId: Readonly<Record<string, SpellMetamagicOverlay>>;
  readonly magicalLineageSpells: readonly string[];
  readonly wayangSpellhunterSpells: readonly string[];
  readonly extraBackedReducerBySpell: Readonly<Record<string, number>>;
  readonly spellPerfection: SpellPerfectionConfig | null;
  readonly rods: readonly MetamagicRodItem[];
  readonly recallItems: readonly SpellRecallItem[];
  readonly spellSlots: Readonly<Record<number, SpellSlotPool>>;
  readonly lastError: MetamagicDrawerError | null;
  readonly lastRecallEvent: SpellRecallEvent | null;
}

export interface CreateMetamagicDrawerStateInput {
  readonly actorId: string;
  readonly casterType?: CasterPreparationType;
  readonly open?: boolean;
  readonly maxCastableSpellLevel?: number;
  readonly castingAbilityScore?: number;
  readonly spontaneousCastingTimeExempt?: boolean;
  readonly spells: readonly MetamagicBaseSpell[];
  readonly selectedSpellId?: string | null;
  readonly ownedMetamagicFeats?: readonly string[];
  readonly magicalLineageSpells?: readonly string[];
  readonly wayangSpellhunterSpells?: readonly string[];
  readonly extraBackedReducerBySpell?: Readonly<Record<string, number>>;
  readonly spellPerfection?: SpellPerfectionConfig | null;
  readonly rods?: readonly (Omit<MetamagicRodItem, "chargesRemaining" | "maxCharges"> & {
    readonly chargesRemaining?: number;
    readonly maxCharges?: number;
  })[];
  readonly recallItems?: readonly (Omit<SpellRecallItem, "chargesRemaining" | "maxCharges"> & {
    readonly chargesRemaining?: number;
    readonly maxCharges?: number;
  })[];
  readonly spellSlots?: Readonly<Record<number, SpellSlotPool>>;
}

export interface MetamagicToggleOptions {
  readonly spellId?: string;
  readonly heightenTargetLevel?: number;
  /** When true, retains an illegal preview in state while still returning `legal: false`. Default false. */
  readonly allowIllegalPreview?: boolean;
}

export interface MetamagicToggleResult {
  readonly accepted: boolean;
  readonly legal: boolean;
  readonly metamagicKey: string;
  readonly enabled: boolean;
  readonly state: MetamagicDrawerState;
  readonly resolution: MetamagicResolutionResult;
  readonly violations: readonly MetamagicViolation[];
  readonly clonedSpellCount: 0;
}

export interface ApplyMetamagicRodOptions {
  readonly spellId?: string;
  /** Default true: decrements rod `chargesRemaining` (3/day -> 2/day) when legally applied. */
  readonly consumeCharge?: boolean;
  /** Default false: enforces CRB p. 536 max 1 Metamagic Rod per spell. */
  readonly replaceActiveRod?: boolean;
}

export interface MetamagicRodApplyResult {
  readonly accepted: boolean;
  readonly legal: boolean;
  readonly rodId: string | null;
  readonly chargesRemaining: number | null;
  readonly state: MetamagicDrawerState;
  readonly resolution: MetamagicResolutionResult;
  readonly violations: readonly MetamagicViolation[];
  readonly clonedSpellCount: 0;
}

export interface SpellRecallResult {
  readonly recalled: boolean;
  readonly itemId: string;
  readonly kind: SpellRecallItemKind | null;
  readonly spellId: string | null;
  readonly recalledLevel: number | null;
  readonly chargesRemaining: number | null;
  readonly state: MetamagicDrawerState;
  readonly error: MetamagicDrawerError | null;
  readonly clonedSpellCount: 0;
}

/* -------------------------------------------------------------------------- */
/*  View Models for `metamagic-drawer.hbs`                                    */
/* -------------------------------------------------------------------------- */

export interface MetamagicFeatOptionView {
  readonly key: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly slotAdjust: number;
  readonly slotAdjustLabel: string;
  readonly summary: string;
  readonly active: boolean;
  readonly coveredByRod: boolean;
  readonly coveredByPerfection: boolean;
  readonly isHeighten: boolean;
}

export interface MetamagicReducerView {
  readonly id: "magical-lineage" | "wayang-spellhunter" | "spell-perfection" | "extra";
  readonly label: string;
  readonly detail: string;
  readonly active: boolean;
  readonly eligible: boolean;
}

export interface MetamagicRodView {
  readonly id: string;
  readonly name: string;
  readonly metamagicKey: string;
  readonly metamagicLabel: string;
  readonly tier: MetamagicRodTier;
  readonly tierLabel: string;
  readonly maxSpellLevel: number;
  readonly chargesRemaining: number;
  readonly maxCharges: number;
  readonly chargesLabel: string;
  readonly active: boolean;
  readonly canApply: boolean;
  readonly disabledReason: string | null;
}

export interface SpellRecallItemView {
  readonly id: string;
  readonly name: string;
  readonly kind: SpellRecallItemKind;
  readonly kindLabel: string;
  readonly spellLevel: number;
  readonly levelLabel: string;
  readonly chargesRemaining: number;
  readonly maxCharges: number;
  readonly chargesLabel: string;
  readonly canRecall: boolean;
  readonly disabledReason: string | null;
}

export interface HeightenLevelOptionView {
  readonly level: number;
  readonly label: string;
  readonly selected: boolean;
}

export interface MetamagicDrawerContext {
  readonly open: boolean;
  readonly optInOnly: true;
  readonly template: typeof METAMAGIC_DRAWER_TEMPLATE;
  readonly casterType: CasterPreparationType;
  readonly isSpontaneous: boolean;
  readonly hasSelectedSpell: boolean;
  readonly spell: {
    readonly id: string;
    readonly name: string;
    readonly baseLevel: number;
    readonly baseLevelLabel: string;
    readonly school: string | null;
    readonly expendedCount: number;
    readonly preparedRemaining: number | null;
    readonly preparedMax: number | null;
    readonly effectiveDc: number | null;
  } | null;
  readonly legal: boolean;
  readonly baseSpellLevel: number;
  readonly rawMetamagicAdjustment: number;
  readonly netSlotAdjustment: number;
  readonly netSlotAdjustmentLabel: string;
  readonly effectiveSlotLevel: number;
  readonly effectiveSlotLabel: string;
  readonly effectiveDcSpellLevel: number;
  readonly isHeightened: boolean;
  readonly effectiveCastingTime: BaseCastingTime;
  readonly castingTimeLabel: string;
  readonly castingTimeNote: string | null;
  readonly reducerFloorHit: boolean;
  readonly hasActiveMetamagic: boolean;
  readonly featRows: readonly MetamagicFeatOptionView[];
  readonly hasOwnedFeats: boolean;
  readonly showHeightenSelector: boolean;
  readonly heightenOptions: readonly HeightenLevelOptionView[];
  readonly reducers: readonly MetamagicReducerView[];
  readonly hasReducers: boolean;
  readonly rods: readonly MetamagicRodView[];
  readonly hasRods: boolean;
  readonly activeRodName: string | null;
  readonly recallItems: readonly SpellRecallItemView[];
  readonly hasRecallItems: boolean;
  readonly violations: readonly MetamagicViolation[];
  readonly activeError: MetamagicDrawerError | null;
  readonly hasError: boolean;
  readonly lastRecallEvent: SpellRecallEvent | null;
  readonly resolution: MetamagicResolutionResult | null;
  readonly originalBookVerified: false;
}

/* -------------------------------------------------------------------------- */
/*  Internal Helpers                                                          */
/* -------------------------------------------------------------------------- */

function formatOrdinalLevel(level: number): string {
  const n = Math.max(0, Math.trunc(level));
  if (n === 0) return "Cantrip";
  if (n === 1) return "1st";
  if (n === 2) return "2nd";
  if (n === 3) return "3rd";
  return `${n}th`;
}

function titleCaseMetamagic(key: string): string {
  return key
    .split(/\s+/)
    .filter((p) => p.length > 0)
    .map((p) => `${p[0]!.toUpperCase()}${p.slice(1)}`)
    .join(" ");
}

function getCatalogEntry(rawKey: string): MetamagicCatalogEntry {
  const key = normalizeMetamagicKey(rawKey);
  const featured = CATALOG_BY_KEY.get(key);
  if (featured) return featured;

  const adj = getMetamagicAdjustment(key);
  const label = titleCaseMetamagic(key);
  const shortLabel = label.replace(/\s+Spell$/i, "");
  return Object.freeze({
    key,
    label,
    shortLabel,
    slotAdjust: adj,
    variableSlotAdjust: key === "heighten spell",
    summary: key in METAMAGIC_ADJUSTMENTS
      ? `Modifies spell (+${adj} slot level).`
      : `Custom metamagic (+${adj} slot level).`,
  });
}

function getSelectedSpell(state: MetamagicDrawerState, spellId?: string): MetamagicBaseSpell | null {
  const targetId = spellId ?? state.selectedSpellId;
  if (targetId) {
    const found = state.spells.find((s) => s.id === targetId);
    if (found) return found;
  }
  return state.spells[0] ?? null;
}

function getOverlayForSpell(state: MetamagicDrawerState, spellId: string): SpellMetamagicOverlay {
  return (
    state.overlaysBySpellId[spellId]
    ?? Object.freeze({
      baseSpellId: spellId,
      appliedMetamagic: Object.freeze([]),
      activeRodId: null,
      activeRodChargeConsumed: false,
    })
  );
}

function spellMatchesNameList(spellName: string, names: readonly string[]): boolean {
  const target = spellName.trim().toLowerCase();
  return names.some((n) => n.trim().toLowerCase() === target);
}

function getEffectiveExpendedCount(spell: MetamagicBaseSpell): number {
  if (spell.expendedCount !== undefined) {
    return Math.max(0, Math.trunc(spell.expendedCount));
  }
  if (spell.preparedMax !== undefined && spell.preparedRemaining !== undefined) {
    return Math.max(0, Math.trunc(spell.preparedMax) - Math.trunc(spell.preparedRemaining));
  }
  return 0;
}

function resolveOverlayForSpell(
  state: MetamagicDrawerState,
  spell: MetamagicBaseSpell,
  overlay: SpellMetamagicOverlay,
  options: {
    readonly overrideRequestedRod?: string;
    readonly creditActiveRodCharge?: boolean;
  } = {},
): MetamagicResolutionResult {
  const hasMagicalLineage =
    overlay.useMagicalLineage
    ?? (spell.hasMagicalLineage === true || spellMatchesNameList(spell.name, state.magicalLineageSpells));

  const hasWayangSpellhunter =
    overlay.useWayangSpellhunter
    ?? (spell.hasWayangSpellhunter === true || spellMatchesNameList(spell.name, state.wayangSpellhunterSpells));

  const extraBackedReducer =
    state.extraBackedReducerBySpell[spell.id]
    ?? state.extraBackedReducerBySpell[spell.name.trim().toLowerCase()]
    ?? 0;

  let spellPerfection: SpellPerfectionConfig | undefined;
  if (state.spellPerfection) {
    const matchesSpell =
      state.spellPerfection.spellName.trim().toLowerCase() === spell.name.trim().toLowerCase();
    const shouldApplyPerfection =
      overlay.useSpellPerfection === true
      || (overlay.useSpellPerfection !== false && matchesSpell);
    if (shouldApplyPerfection) {
      spellPerfection = overlay.spellPerfectionFreeFeat
        ? { ...state.spellPerfection, freeMetamagicFeat: overlay.spellPerfectionFreeFeat }
        : state.spellPerfection;
    }
  }

  const creditActive = options.creditActiveRodCharge !== false;
  const activeRod = overlay.activeRodId
    ? state.rods.find((r) => r.id === overlay.activeRodId) ?? null
    : null;

  // Enforce strict rod charge conservation: only expose owned rods to resolveMetamagic
  // when a rod is explicitly requested or already active on this spell overlay.
  const candidateRods =
    options.overrideRequestedRod !== undefined
      ? state.rods
      : activeRod
        ? [activeRod]
        : [];

  const ownedRods: OwnedMetamagicRod[] = candidateRods.map((rod) => ({
    id: rod.id,
    name: rod.name,
    metamagic: rod.metamagic,
    tier: rod.tier,
    chargesRemaining:
      creditActive && overlay.activeRodChargeConsumed && activeRod?.id === rod.id
        ? rod.chargesRemaining + 1
        : rod.chargesRemaining,
  }));

  const requestedRod = options.overrideRequestedRod ?? activeRod?.name;

  return resolveMetamagic({
    spellName: spell.name,
    baseSpellLevel: spell.baseLevel,
    appliedMetamagic: overlay.appliedMetamagic,
    ...(overlay.heightenTargetLevel !== undefined
      ? { heightenTargetLevel: overlay.heightenTargetLevel }
      : {}),
    ownedMetamagicFeats: state.ownedMetamagicFeats,
    ownedRods,
    ...(requestedRod !== undefined ? { requestedRod } : {}),
    hasMagicalLineage,
    hasWayangSpellhunter,
    ...(extraBackedReducer > 0 ? { extraBackedReducer } : {}),
    ...(spellPerfection !== undefined ? { spellPerfection } : {}),
    maxCastableSpellLevel: state.maxCastableSpellLevel,
    ...(state.castingAbilityScore !== undefined
      ? { castingAbilityScore: state.castingAbilityScore }
      : {}),
    isSpontaneousCaster: state.casterType === "spontaneous",
    baseCastingTime: spell.baseCastingTime ?? "standard",
    spontaneousCastingTimeExempt: state.spontaneousCastingTimeExempt,
  });
}

function emptyFallbackResolution(spellName = "", baseLevel = 0): MetamagicResolutionResult {
  return Object.freeze({
    legal: false,
    spellName,
    baseSpellLevel: baseLevel,
    rawMetamagicAdjustment: 0,
    rodCoveredMetamagic: null,
    rodUsed: null,
    rodAdjustmentSaved: 0,
    spellPerfectionActive: false,
    spellPerfectionFreeFeat: null,
    spellPerfectionAdjustmentSaved: 0,
    perfectionFeatBonusMultiplier: 1,
    backedTraitReducer: 0,
    effectiveReducerApplied: 0,
    reducerFloorHit: false,
    effectiveSlotLevel: baseLevel,
    effectiveDcSpellLevel: baseLevel,
    effectiveCastingTime: "standard",
    violations: Object.freeze([]),
  });
}

/* -------------------------------------------------------------------------- */
/*  State Lifecycle Helpers                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Creates a clean immutable state for the opt-in Spellbook Metamagic Drawer.
 * Defaults to `open: false` so it never renders unsolicited on the combat sheet.
 */
export function createMetamagicDrawerState(
  input: CreateMetamagicDrawerStateInput,
): MetamagicDrawerState {
  const ownedSeen = new Set<string>();
  const ownedMetamagicFeats: string[] = [];
  for (const raw of input.ownedMetamagicFeats ?? []) {
    const key = normalizeMetamagicKey(raw);
    if (key && !ownedSeen.has(key)) {
      ownedSeen.add(key);
      ownedMetamagicFeats.push(key);
    }
  }

  const rods: MetamagicRodItem[] = (input.rods ?? []).map((r) => {
    const maxCharges = Math.max(1, Math.trunc(r.maxCharges ?? 3));
    const chargesRemaining = Math.max(
      0,
      Math.min(maxCharges, Math.trunc(r.chargesRemaining ?? maxCharges)),
    );
    return Object.freeze({
      id: r.id,
      name: r.name,
      metamagic: normalizeMetamagicKey(r.metamagic),
      tier: r.tier,
      chargesRemaining,
      maxCharges,
    });
  });

  const recallItems: SpellRecallItem[] = (input.recallItems ?? []).map((item) => {
    const maxCharges = Math.max(1, Math.trunc(item.maxCharges ?? 1));
    const chargesRemaining = Math.max(
      0,
      Math.min(maxCharges, Math.trunc(item.chargesRemaining ?? maxCharges)),
    );
    return Object.freeze({
      id: item.id,
      name: item.name,
      kind: item.kind,
      spellLevel: Math.max(1, Math.min(9, Math.trunc(item.spellLevel))),
      chargesRemaining,
      maxCharges,
    });
  });

  const selectedSpellId =
    input.selectedSpellId !== undefined
      ? input.selectedSpellId
      : (input.spells[0]?.id ?? null);

  return Object.freeze({
    open: input.open === true,
    actorId: input.actorId,
    casterType: input.casterType ?? "prepared",
    maxCastableSpellLevel: Math.max(1, Math.min(9, Math.trunc(input.maxCastableSpellLevel ?? 9))),
    ...(input.castingAbilityScore !== undefined
      ? { castingAbilityScore: Math.trunc(input.castingAbilityScore) }
      : {}),
    spontaneousCastingTimeExempt: input.spontaneousCastingTimeExempt === true,
    spells: Object.freeze([...input.spells]),
    selectedSpellId,
    ownedMetamagicFeats: Object.freeze(ownedMetamagicFeats),
    overlaysBySpellId: Object.freeze({}),
    magicalLineageSpells: Object.freeze([...(input.magicalLineageSpells ?? [])]),
    wayangSpellhunterSpells: Object.freeze([...(input.wayangSpellhunterSpells ?? [])]),
    extraBackedReducerBySpell: Object.freeze({ ...(input.extraBackedReducerBySpell ?? {}) }),
    spellPerfection: input.spellPerfection ?? null,
    rods: Object.freeze(rods),
    recallItems: Object.freeze(recallItems),
    spellSlots: Object.freeze({ ...(input.spellSlots ?? {}) }),
    lastError: null,
    lastRecallEvent: null,
  });
}

/**
 * Opens the Metamagic Drawer strictly on explicit click or keyboard interaction.
 * Hover events are ignored to enforce Progressive Disclosure.
 */
export function openMetamagicDrawer(
  state: MetamagicDrawerState,
  spellId?: string,
  interaction: DrawerOpenInteraction = "click",
): MetamagicDrawerState {
  if (interaction === "hover") {
    return state;
  }
  const nextSpellId = spellId ?? state.selectedSpellId ?? state.spells[0]?.id ?? null;
  return Object.freeze({
    ...state,
    open: true,
    selectedSpellId: nextSpellId,
    lastError: null,
  });
}

/**
 * Closes the Metamagic Drawer cleanly without mutating or cloning spells.
 */
export function closeMetamagicDrawer(state: MetamagicDrawerState): MetamagicDrawerState {
  return Object.freeze({
    ...state,
    open: false,
    lastError: null,
  });
}

/**
 * Clears active metamagic overlays on the chosen spell without cloning or mutating base spells.
 */
export function clearMetamagicOverlay(
  state: MetamagicDrawerState,
  spellId?: string,
): MetamagicDrawerState {
  const spell = getSelectedSpell(state, spellId);
  if (!spell) return state;
  const nextOverlays = { ...state.overlaysBySpellId };
  delete nextOverlays[spell.id];
  return Object.freeze({
    ...state,
    overlaysBySpellId: Object.freeze(nextOverlays),
    lastError: null,
  });
}

/* -------------------------------------------------------------------------- */
/*  Core Controller Operations                                                */
/* -------------------------------------------------------------------------- */

/**
 * Toggles an owned Metamagic feat on the selected base spell without cloning or
 * duplicating the spell item.
 *
 * Enforces `A_METAMAGIC_01`–`A_METAMAGIC_05` via `resolveMetamagic`:
 * - Rejects `Slot > 9` (or `> maxCastableSpellLevel`)
 * - Enforces casting ability `>= 10 + effectiveSlotLevel`
 * - Enforces reducer floor `>= 0` (`effectiveSlotLevel >= baseSpellLevel`)
 * - Computes spontaneous full-round casting time and `Quicken Spell` Swift override
 */
export function applyMetamagicToggle(
  state: MetamagicDrawerState,
  metamagic: string,
  enabled?: boolean,
  options: MetamagicToggleOptions = {},
): MetamagicToggleResult {
  const key = normalizeMetamagicKey(metamagic);
  const spell = getSelectedSpell(state, options.spellId);

  if (!spell) {
    const err: MetamagicDrawerError = Object.freeze({
      code: "SPELL_NOT_SELECTED",
      axiomId: "A_METAMAGIC_01",
      message: "Select a spell before applying metamagic.",
    });
    return Object.freeze({
      accepted: false,
      legal: false,
      metamagicKey: key,
      enabled: Boolean(enabled),
      state: Object.freeze({ ...state, lastError: err }),
      resolution: emptyFallbackResolution(),
      violations: Object.freeze([]),
      clonedSpellCount: 0 as const,
    });
  }

  const currentOverlay = getOverlayForSpell(state, spell.id);
  const currentlyActive = currentOverlay.appliedMetamagic.includes(key);
  const targetEnabled = enabled ?? !currentlyActive;

  let nextApplied: string[];
  let nextHeighten = currentOverlay.heightenTargetLevel;
  let nextActiveRodId = currentOverlay.activeRodId;
  let nextRodChargeConsumed = currentOverlay.activeRodChargeConsumed;

  if (targetEnabled) {
    nextApplied = currentlyActive
      ? [...currentOverlay.appliedMetamagic]
      : [...currentOverlay.appliedMetamagic, key];
    if (key === "heighten spell") {
      nextHeighten = options.heightenTargetLevel ?? currentOverlay.heightenTargetLevel ?? spell.baseLevel + 1;
    }
  } else {
    nextApplied = currentOverlay.appliedMetamagic.filter((k) => k !== key);
    if (key === "heighten spell") {
      nextHeighten = undefined;
    }
    if (nextActiveRodId) {
      const rod = state.rods.find((r) => r.id === nextActiveRodId);
      if (rod && normalizeMetamagicKey(rod.metamagic) === key) {
        nextActiveRodId = null;
        nextRodChargeConsumed = false;
      }
    }
  }

  const candidateOverlay: SpellMetamagicOverlay = Object.freeze({
    ...currentOverlay,
    baseSpellId: spell.id,
    appliedMetamagic: Object.freeze(nextApplied),
    ...(nextHeighten !== undefined ? { heightenTargetLevel: nextHeighten } : {}),
    activeRodId: nextActiveRodId,
    activeRodChargeConsumed: nextRodChargeConsumed,
  });

  const resolution = resolveOverlayForSpell(state, spell, candidateOverlay);

  // Removing a feat is always accepted; adding a feat requires legality unless allowIllegalPreview is set.
  if (targetEnabled && !resolution.legal && !options.allowIllegalPreview) {
    const firstViolation = resolution.violations[0];
    const err: MetamagicDrawerError | null = firstViolation
      ? Object.freeze({
        code: firstViolation.code,
        axiomId: firstViolation.axiomId,
        message: firstViolation.message,
      })
      : null;

    return Object.freeze({
      accepted: false,
      legal: false,
      metamagicKey: key,
      enabled: true,
      state: Object.freeze({
        ...state,
        selectedSpellId: spell.id,
        lastError: err,
      }),
      resolution,
      violations: resolution.violations,
      clonedSpellCount: 0 as const,
    });
  }

  const nextOverlays: Record<string, SpellMetamagicOverlay> = {
    ...state.overlaysBySpellId,
    [spell.id]: candidateOverlay,
  };

  const nextState: MetamagicDrawerState = Object.freeze({
    ...state,
    selectedSpellId: spell.id,
    overlaysBySpellId: Object.freeze(nextOverlays),
    lastError: resolution.legal
      ? null
      : resolution.violations[0]
        ? Object.freeze({
          code: resolution.violations[0].code,
          axiomId: resolution.violations[0].axiomId,
          message: resolution.violations[0].message,
        })
        : null,
  });

  return Object.freeze({
    accepted: true,
    legal: resolution.legal,
    metamagicKey: key,
    enabled: targetEnabled,
    state: nextState,
    resolution,
    violations: resolution.violations,
    clonedSpellCount: 0 as const,
  });
}

/**
 * Sets the target spell level for an active Heighten Spell overlay.
 * Enforces `baseSpellLevel < targetLevel <= min(9, maxCastableSpellLevel)`.
 */
export function setHeightenTargetLevel(
  state: MetamagicDrawerState,
  targetLevel: number,
  spellId?: string,
): MetamagicToggleResult {
  return applyMetamagicToggle(state, "heighten spell", true, {
    ...(spellId !== undefined ? { spellId } : {}),
    heightenTargetLevel: Math.trunc(targetLevel),
  });
}

/**
 * Applies (or clears, when `rodId === null`) a Metamagic Rod to the selected spell.
 *
 * Enforces CRB p. 536 / `A_METAMAGIC_04`:
 * - Tier level cap (`lesser <= 3`, `normal <= 6`, `greater <= 9`)
 * - `3/day` charge tracking (`chargesRemaining` decrements by 1 when `consumeCharge !== false`)
 * - Strict maximum of 1 Metamagic Rod per spell (`MULTIPLE_RODS_FORBIDDEN`)
 * - Zero spell item cloning
 */
export function applyMetamagicRod(
  state: MetamagicDrawerState,
  rodId: string | null,
  options: ApplyMetamagicRodOptions = {},
): MetamagicRodApplyResult {
  const spell = getSelectedSpell(state, options.spellId);
  if (!spell) {
    const err: MetamagicDrawerError = Object.freeze({
      code: "SPELL_NOT_SELECTED",
      axiomId: "A_METAMAGIC_04",
      message: "Select a spell before applying a Metamagic Rod.",
    });
    return Object.freeze({
      accepted: false,
      legal: false,
      rodId,
      chargesRemaining: null,
      state: Object.freeze({ ...state, lastError: err }),
      resolution: emptyFallbackResolution(),
      violations: Object.freeze([]),
      clonedSpellCount: 0 as const,
    });
  }

  const currentOverlay = getOverlayForSpell(state, spell.id);

  // Deselect active rod cleanly
  if (rodId === null) {
    const prevRod = currentOverlay.activeRodId
      ? state.rods.find((r) => r.id === currentOverlay.activeRodId) ?? null
      : null;
    const ownedSet = new Set(state.ownedMetamagicFeats.map(normalizeMetamagicKey));
    const rodKey = prevRod ? normalizeMetamagicKey(prevRod.metamagic) : null;
    const nextApplied =
      rodKey && !ownedSet.has(rodKey)
        ? currentOverlay.appliedMetamagic.filter((k) => k !== rodKey)
        : [...currentOverlay.appliedMetamagic];

    const clearedOverlay: SpellMetamagicOverlay = Object.freeze({
      ...currentOverlay,
      baseSpellId: spell.id,
      appliedMetamagic: Object.freeze(nextApplied),
      activeRodId: null,
      activeRodChargeConsumed: false,
    });
    const resolution = resolveOverlayForSpell(state, spell, clearedOverlay);
    const nextState: MetamagicDrawerState = Object.freeze({
      ...state,
      selectedSpellId: spell.id,
      overlaysBySpellId: Object.freeze({
        ...state.overlaysBySpellId,
        [spell.id]: clearedOverlay,
      }),
      lastError: null,
    });

    return Object.freeze({
      accepted: true,
      legal: resolution.legal,
      rodId: null,
      chargesRemaining: prevRod?.chargesRemaining ?? null,
      state: nextState,
      resolution,
      violations: resolution.violations,
      clonedSpellCount: 0 as const,
    });
  }

  const rodIndex = state.rods.findIndex(
    (r) => r.id === rodId || r.name.trim().toLowerCase() === rodId.trim().toLowerCase(),
  );
  const rod = rodIndex >= 0 ? state.rods[rodIndex]! : null;

  if (!rod) {
    const res = resolveOverlayForSpell(state, spell, currentOverlay, {
      overrideRequestedRod: rodId,
      creditActiveRodCharge: false,
    });
    const violation: MetamagicViolation = res.violations.find((v) => v.code === "UNBACKED_ROD") ?? {
      code: "UNBACKED_ROD",
      axiomId: "A_METAMAGIC_04",
      message: `Metamagic Rod "${rodId}" is not owned (CRB p. 536 / A_METAMAGIC_04).`,
    };
    return Object.freeze({
      accepted: false,
      legal: false,
      rodId,
      chargesRemaining: null,
      state: Object.freeze({
        ...state,
        selectedSpellId: spell.id,
        lastError: Object.freeze({
          code: violation.code,
          axiomId: violation.axiomId,
          message: violation.message,
        }),
      }),
      resolution: res,
      violations: Object.freeze([violation]),
      clonedSpellCount: 0 as const,
    });
  }

  // CRB p. 536: Max 1 Metamagic Rod per spell
  if (
    currentOverlay.activeRodId !== null
    && currentOverlay.activeRodId !== rod.id
    && options.replaceActiveRod !== true
  ) {
    const activeRod = state.rods.find((r) => r.id === currentOverlay.activeRodId);
    const violation: MetamagicViolation = Object.freeze({
      code: "MULTIPLE_RODS_FORBIDDEN",
      axiomId: "A_METAMAGIC_04",
      message: `Cannot apply "${rod.name}" while "${activeRod?.name ?? currentOverlay.activeRodId}" is already active on "${spell.name}" (CRB p. 536: max 1 rod per spell).`,
    });
    const baseResolution = resolveOverlayForSpell(state, spell, currentOverlay);
    return Object.freeze({
      accepted: false,
      legal: false,
      rodId: rod.id,
      chargesRemaining: rod.chargesRemaining,
      state: Object.freeze({
        ...state,
        selectedSpellId: spell.id,
        lastError: Object.freeze({
          code: violation.code,
          axiomId: violation.axiomId,
          message: violation.message,
        }),
      }),
      resolution: Object.freeze({
        ...baseResolution,
        legal: false,
        violations: Object.freeze([...baseResolution.violations, violation]),
      }),
      violations: Object.freeze([violation]),
      clonedSpellCount: 0 as const,
    });
  }

  const rodKey = normalizeMetamagicKey(rod.metamagic);
  const ownedSet = new Set(state.ownedMetamagicFeats.map(normalizeMetamagicKey));

  // If replacing an existing rod explicitly, strip the previous rod-only metamagic cleanly.
  let baseApplied = [...currentOverlay.appliedMetamagic];
  if (
    options.replaceActiveRod === true
    && currentOverlay.activeRodId !== null
    && currentOverlay.activeRodId !== rod.id
  ) {
    const prevRod = state.rods.find((r) => r.id === currentOverlay.activeRodId);
    if (prevRod) {
      const prevKey = normalizeMetamagicKey(prevRod.metamagic);
      if (!ownedSet.has(prevKey)) {
        baseApplied = baseApplied.filter((k) => k !== prevKey);
      }
    }
  }

  const nextApplied = baseApplied.includes(rodKey) ? baseApplied : [...baseApplied, rodKey];

  const candidateOverlay: SpellMetamagicOverlay = Object.freeze({
    ...currentOverlay,
    baseSpellId: spell.id,
    appliedMetamagic: Object.freeze(nextApplied),
    activeRodId: rod.id,
    activeRodChargeConsumed: false,
  });

  // Validate against actual current `rod.chargesRemaining` (no credit yet for the new cast!).
  const resolution = resolveOverlayForSpell(state, spell, candidateOverlay, {
    overrideRequestedRod: rod.name,
    creditActiveRodCharge: false,
  });

  if (!resolution.legal) {
    const firstViolation = resolution.violations[0];
    return Object.freeze({
      accepted: false,
      legal: false,
      rodId: rod.id,
      chargesRemaining: rod.chargesRemaining,
      state: Object.freeze({
        ...state,
        selectedSpellId: spell.id,
        lastError: firstViolation
          ? Object.freeze({
            code: firstViolation.code,
            axiomId: firstViolation.axiomId,
            message: firstViolation.message,
          })
          : null,
      }),
      resolution,
      violations: resolution.violations,
      clonedSpellCount: 0 as const,
    });
  }

  const consumeCharge = options.consumeCharge !== false;
  const nextCharges = consumeCharge ? Math.max(0, rod.chargesRemaining - 1) : rod.chargesRemaining;
  const updatedRod: MetamagicRodItem = Object.freeze({
    ...rod,
    chargesRemaining: nextCharges,
  });

  const nextRods = state.rods.map((r, idx) => (idx === rodIndex ? updatedRod : r));
  const committedOverlay: SpellMetamagicOverlay = Object.freeze({
    ...candidateOverlay,
    activeRodChargeConsumed: consumeCharge,
  });

  const nextState: MetamagicDrawerState = Object.freeze({
    ...state,
    selectedSpellId: spell.id,
    rods: Object.freeze(nextRods),
    overlaysBySpellId: Object.freeze({
      ...state.overlaysBySpellId,
      [spell.id]: committedOverlay,
    }),
    lastError: null,
  });

  return Object.freeze({
    accepted: true,
    legal: true,
    rodId: rod.id,
    chargesRemaining: nextCharges,
    state: nextState,
    resolution,
    violations: Object.freeze([]),
    clonedSpellCount: 0 as const,
  });
}

/**
 * 1-click spell slot recall via `Pearl of Power` (prepared casters, CRB p. 524)
 * or `Runestone of Power` (spontaneous casters, ACG p. 224).
 *
 * Enforces item ownership, 1/day charges, caster preparation type, exact spell
 * level matching, and expended-slot availability without cloning any spell item.
 */
export function recallSpellWithPearlOfPower(
  state: MetamagicDrawerState,
  itemId: string,
  spellId?: string,
): SpellRecallResult {
  const itemIndex = state.recallItems.findIndex(
    (item) => item.id === itemId || item.name.trim().toLowerCase() === itemId.trim().toLowerCase(),
  );
  const item = itemIndex >= 0 ? state.recallItems[itemIndex]! : null;

  const fail = (
    code: MetamagicRecallViolationCode,
    message: string,
    extra: {
      kind?: SpellRecallItemKind | null;
      spellId?: string | null;
      recalledLevel?: number | null;
      chargesRemaining?: number | null;
    } = {},
  ): SpellRecallResult => {
    const error: MetamagicDrawerError = Object.freeze({
      code,
      axiomId: "A_RECALL",
      message,
    });
    return Object.freeze({
      recalled: false,
      itemId,
      kind: extra.kind ?? item?.kind ?? null,
      spellId: extra.spellId ?? spellId ?? state.selectedSpellId,
      recalledLevel: extra.recalledLevel ?? null,
      chargesRemaining: extra.chargesRemaining ?? item?.chargesRemaining ?? null,
      state: Object.freeze({ ...state, lastError: error }),
      error,
      clonedSpellCount: 0 as const,
    });
  };

  if (!item) {
    return fail("RECALL_ITEM_NOT_FOUND", `Recall item "${itemId}" is not owned.`);
  }

  if (item.chargesRemaining <= 0) {
    return fail(
      "RECALL_CHARGES_EXHAUSTED",
      `${item.name} has already been used today (0/${item.maxCharges} remaining).`,
    );
  }

  if (item.kind === "pearl-of-power" && state.casterType !== "prepared") {
    return fail(
      "RECALL_CASTER_TYPE_MISMATCH",
      `${item.name} requires a prepared spellcaster (CRB p. 524). Use a Runestone of Power for spontaneous slots.`,
    );
  }

  if (item.kind === "runestone-of-power" && state.casterType !== "spontaneous") {
    return fail(
      "RECALL_CASTER_TYPE_MISMATCH",
      `${item.name} requires a spontaneous spellcaster (ACG p. 224). Use a Pearl of Power for prepared spells.`,
    );
  }

  const nextCharges = Math.max(0, item.chargesRemaining - 1);
  const updatedItem: SpellRecallItem = Object.freeze({
    ...item,
    chargesRemaining: nextCharges,
  });
  const nextRecallItems = Object.freeze(
    state.recallItems.map((entry, idx) => (idx === itemIndex ? updatedItem : entry)),
  );

  // Spontaneous caster: Runestone of Power restores a spell slot of exact `item.spellLevel`.
  if (item.kind === "runestone-of-power") {
    const slotPool = state.spellSlots[item.spellLevel];
    if (slotPool) {
      if (slotPool.remaining >= slotPool.max) {
        return fail(
          "RECALL_NO_EXPENDED_SLOT",
          `No expended ${formatOrdinalLevel(item.spellLevel)}-level spell slot to recover with ${item.name}.`,
        );
      }
      const nextSlots: Record<number, SpellSlotPool> = {
        ...state.spellSlots,
        [item.spellLevel]: Object.freeze({
          ...slotPool,
          remaining: Math.min(slotPool.max, slotPool.remaining + 1),
        }),
      };
      const recallEvent: SpellRecallEvent = Object.freeze({
        itemId: item.id,
        itemName: item.name,
        kind: item.kind,
        spellId: null,
        spellName: null,
        recalledLevel: item.spellLevel,
        chargesRemaining: nextCharges,
      });
      const nextState: MetamagicDrawerState = Object.freeze({
        ...state,
        recallItems: nextRecallItems,
        spellSlots: Object.freeze(nextSlots),
        lastError: null,
        lastRecallEvent: recallEvent,
      });
      return Object.freeze({
        recalled: true,
        itemId: item.id,
        kind: item.kind,
        spellId: null,
        recalledLevel: item.spellLevel,
        chargesRemaining: nextCharges,
        state: nextState,
        error: null,
        clonedSpellCount: 0 as const,
      });
    }
  }

  // Prepared caster (Pearl of Power) — or spontaneous fallback when explicit `spellSlots` is omitted.
  const spell = getSelectedSpell(state, spellId);
  if (!spell) {
    return fail("SPELL_NOT_SELECTED", `Select an expended ${formatOrdinalLevel(item.spellLevel)}-level spell to recall.`);
  }

  const matchesLevel =
    spell.baseLevel === item.spellLevel
    || spell.preparedSlotLevel === item.spellLevel;
  if (!matchesLevel) {
    return fail(
      "RECALL_LEVEL_MISMATCH",
      `${item.name} recalls a ${formatOrdinalLevel(item.spellLevel)}-level spell, but "${spell.name}" is ${formatOrdinalLevel(spell.preparedSlotLevel ?? spell.baseLevel)}-level.`,
      { spellId: spell.id },
    );
  }

  const expended = getEffectiveExpendedCount(spell);
  if (expended <= 0) {
    return fail(
      "RECALL_NO_EXPENDED_SLOT",
      `"${spell.name}" has no expended preparation to recall.`,
      { spellId: spell.id },
    );
  }

  const updatedSpell: MetamagicBaseSpell = Object.freeze({
    ...spell,
    expendedCount: Math.max(0, expended - 1),
    ...(spell.preparedRemaining !== undefined
      ? {
        preparedRemaining:
          spell.preparedMax !== undefined
            ? Math.min(spell.preparedMax, spell.preparedRemaining + 1)
            : spell.preparedRemaining + 1,
      }
      : {}),
  });

  // Update in place — exact same length, zero spell cloning!
  const nextSpells = Object.freeze(
    state.spells.map((s) => (s.id === spell.id ? updatedSpell : s)),
  );

  const recallEvent: SpellRecallEvent = Object.freeze({
    itemId: item.id,
    itemName: item.name,
    kind: item.kind,
    spellId: spell.id,
    spellName: spell.name,
    recalledLevel: item.spellLevel,
    chargesRemaining: nextCharges,
  });

  const nextState: MetamagicDrawerState = Object.freeze({
    ...state,
    spells: nextSpells,
    recallItems: nextRecallItems,
    lastError: null,
    lastRecallEvent: recallEvent,
  });

  return Object.freeze({
    recalled: true,
    itemId: item.id,
    kind: item.kind,
    spellId: spell.id,
    recalledLevel: item.spellLevel,
    chargesRemaining: nextCharges,
    state: nextState,
    error: null,
    clonedSpellCount: 0 as const,
  });
}

/* -------------------------------------------------------------------------- */
/*  ApplicationV2 Context Preparation                                         */
/* -------------------------------------------------------------------------- */

/**
 * Prepares the clean, zero-clutter Handlebars context for `metamagic-drawer.hbs`.
 */
export function prepareMetamagicDrawerContext(
  state: MetamagicDrawerState,
): MetamagicDrawerContext {
  const spell = getSelectedSpell(state);
  if (!spell) {
    return Object.freeze({
      open: state.open,
      optInOnly: true as const,
      template: METAMAGIC_DRAWER_TEMPLATE,
      casterType: state.casterType,
      isSpontaneous: state.casterType === "spontaneous",
      hasSelectedSpell: false,
      spell: null,
      legal: true,
      baseSpellLevel: 0,
      rawMetamagicAdjustment: 0,
      netSlotAdjustment: 0,
      netSlotAdjustmentLabel: "+0",
      effectiveSlotLevel: 0,
      effectiveSlotLabel: "Cantrip",
      effectiveDcSpellLevel: 0,
      isHeightened: false,
      effectiveCastingTime: "standard",
      castingTimeLabel: "Standard",
      castingTimeNote: null,
      reducerFloorHit: false,
      hasActiveMetamagic: false,
      featRows: Object.freeze([]),
      hasOwnedFeats: false,
      showHeightenSelector: false,
      heightenOptions: Object.freeze([]),
      reducers: Object.freeze([]),
      hasReducers: false,
      rods: Object.freeze([]),
      hasRods: false,
      activeRodName: null,
      recallItems: Object.freeze([]),
      hasRecallItems: false,
      violations: Object.freeze([]),
      activeError: state.lastError,
      hasError: state.lastError !== null,
      lastRecallEvent: state.lastRecallEvent,
      resolution: null,
      originalBookVerified: false as const,
    });
  }

  const overlay = getOverlayForSpell(state, spell.id);
  const resolution = resolveOverlayForSpell(state, spell, overlay);
  const appliedSet = new Set(overlay.appliedMetamagic);

  // Build character-scoped owned feat rows (never show unowned feats!)
  const featKeys: string[] = [];
  const seenKeys = new Set<string>();
  for (const feat of state.ownedMetamagicFeats) {
    const key = normalizeMetamagicKey(feat);
    if (key && !seenKeys.has(key)) {
      seenKeys.add(key);
      featKeys.push(key);
    }
  }
  // Keep deterministic catalog order for featured feats, then alphabetical for any extras.
  const featuredOrder = new Map<string, number>(
    FEATURED_METAMAGIC_CATALOG.map((entry, idx) => [entry.key, idx]),
  );
  featKeys.sort((a, b) => {
    const aIdx = featuredOrder.get(a);
    const bIdx = featuredOrder.get(b);
    if (aIdx !== undefined && bIdx !== undefined) return aIdx - bIdx;
    if (aIdx !== undefined) return -1;
    if (bIdx !== undefined) return 1;
    return a.localeCompare(b);
  });

  const featRows: MetamagicFeatOptionView[] = featKeys.map((key) => {
    const cat = getCatalogEntry(key);
    const active = appliedSet.has(key);
    const isHeighten = key === "heighten spell";
    const slotAdjust = isHeighten
      ? Math.max(1, (overlay.heightenTargetLevel ?? spell.baseLevel + 1) - spell.baseLevel)
      : cat.slotAdjust;
    const slotAdjustLabel = isHeighten
      ? active
        ? `→${formatOrdinalLevel(overlay.heightenTargetLevel ?? spell.baseLevel + 1)}`
        : "Var"
      : `+${slotAdjust}`;

    return Object.freeze({
      key,
      label: cat.label,
      shortLabel: cat.shortLabel,
      slotAdjust,
      slotAdjustLabel,
      summary: cat.summary,
      active,
      coveredByRod: resolution.rodCoveredMetamagic === key,
      coveredByPerfection: resolution.spellPerfectionFreeFeat === key,
      isHeighten,
    });
  });

  const showHeightenSelector = appliedSet.has("heighten spell");
  const heightenOptions: HeightenLevelOptionView[] = [];
  if (showHeightenSelector) {
    const currentTarget = overlay.heightenTargetLevel ?? Math.min(state.maxCastableSpellLevel, spell.baseLevel + 1);
    for (let lvl = spell.baseLevel + 1; lvl <= state.maxCastableSpellLevel; lvl += 1) {
      heightenOptions.push(
        Object.freeze({
          level: lvl,
          label: `${formatOrdinalLevel(lvl)} Level`,
          selected: lvl === currentTarget,
        }),
      );
    }
  }

  // Reducers relevant ONLY to this spell
  const reducers: MetamagicReducerView[] = [];
  const hasMagicalLineage =
    overlay.useMagicalLineage
    ?? (spell.hasMagicalLineage === true || spellMatchesNameList(spell.name, state.magicalLineageSpells));
  if (hasMagicalLineage) {
    reducers.push(
      Object.freeze({
        id: "magical-lineage",
        label: "Magical Lineage",
        detail: "-1 slot (min base)",
        active: true,
        eligible: true,
      }),
    );
  }

  const hasWayang =
    overlay.useWayangSpellhunter
    ?? (spell.hasWayangSpellhunter === true || spellMatchesNameList(spell.name, state.wayangSpellhunterSpells));
  if (hasWayang) {
    const eligible = spell.baseLevel <= 3;
    reducers.push(
      Object.freeze({
        id: "wayang-spellhunter",
        label: "Wayang Spellhunter",
        detail: eligible ? "-1 slot (≤3rd)" : "Requires ≤3rd-level spell",
        active: eligible,
        eligible,
      }),
    );
  }

  if (
    state.spellPerfection
    && state.spellPerfection.spellName.trim().toLowerCase() === spell.name.trim().toLowerCase()
  ) {
    const prereqs = checkSpellPerfectionPrerequisites({
      spellcraftRanks: state.spellPerfection.spellcraftRanks,
      ownedMetamagicFeats: state.spellPerfection.ownedMetamagicFeats,
    });
    const freeLabel = resolution.spellPerfectionFreeFeat
      ? getCatalogEntry(resolution.spellPerfectionFreeFeat).shortLabel
      : "1 feat free";
    reducers.push(
      Object.freeze({
        id: "spell-perfection",
        label: "Spell Perfection",
        detail: prereqs.eligible
          ? `Free: ${freeLabel} · 2× feat bonuses`
          : prereqs.reasons[0] ?? "Prerequisites unmet",
        active: resolution.spellPerfectionActive,
        eligible: prereqs.eligible,
      }),
    );
  }

  const extraReducer =
    state.extraBackedReducerBySpell[spell.id]
    ?? state.extraBackedReducerBySpell[spell.name.trim().toLowerCase()]
    ?? 0;
  if (extraReducer > 0) {
    reducers.push(
      Object.freeze({
        id: "extra",
        label: "Class / Feat Reducer",
        detail: `-${extraReducer} slot`,
        active: true,
        eligible: true,
      }),
    );
  }

  // Owned Metamagic Rods
  const activeRod = overlay.activeRodId
    ? state.rods.find((r) => r.id === overlay.activeRodId) ?? null
    : null;

  const rods: MetamagicRodView[] = state.rods.map((rod) => {
    const maxSpellLevel = ROD_MAX_SPELL_LEVEL[rod.tier];
    const isActive = overlay.activeRodId === rod.id;
    let disabledReason: string | null = null;
    if (spell.baseLevel > maxSpellLevel) {
      disabledReason = `Max ${formatOrdinalLevel(maxSpellLevel)}-level spell`;
    } else if (rod.chargesRemaining <= 0) {
      disabledReason = "0/day remaining";
    } else if (overlay.activeRodId !== null && !isActive) {
      disabledReason = "1 rod max per spell";
    }
    const mmCat = getCatalogEntry(rod.metamagic);
    return Object.freeze({
      id: rod.id,
      name: rod.name,
      metamagicKey: mmCat.key,
      metamagicLabel: mmCat.shortLabel,
      tier: rod.tier,
      tierLabel: ROD_TIER_LABELS[rod.tier],
      maxSpellLevel,
      chargesRemaining: rod.chargesRemaining,
      maxCharges: rod.maxCharges,
      chargesLabel: `${rod.chargesRemaining}/${rod.maxCharges}`,
      active: isActive,
      canApply: disabledReason === null,
      disabledReason,
    });
  });

  // Pearl of Power / Runestone of Power recall items
  const expendedCount = getEffectiveExpendedCount(spell);
  const recallItems: SpellRecallItemView[] = state.recallItems.map((item) => {
    let disabledReason: string | null = null;
    if (item.chargesRemaining <= 0) {
      disabledReason = "Used today";
    } else if (item.kind === "pearl-of-power" && state.casterType !== "prepared") {
      disabledReason = "Prepared casters only";
    } else if (item.kind === "runestone-of-power" && state.casterType !== "spontaneous") {
      disabledReason = "Spontaneous casters only";
    } else if (item.kind === "runestone-of-power" && state.spellSlots[item.spellLevel]) {
      const pool = state.spellSlots[item.spellLevel]!;
      if (pool.remaining >= pool.max) {
        disabledReason = "Slots full";
      }
    } else {
      const matchesLevel =
        spell.baseLevel === item.spellLevel || spell.preparedSlotLevel === item.spellLevel;
      if (!matchesLevel) {
        disabledReason = `${formatOrdinalLevel(item.spellLevel)}-level only`;
      } else if (expendedCount <= 0) {
        disabledReason = "Not expended";
      }
    }

    return Object.freeze({
      id: item.id,
      name: item.name,
      kind: item.kind,
      kindLabel: item.kind === "pearl-of-power" ? "Pearl of Power" : "Runestone of Power",
      spellLevel: item.spellLevel,
      levelLabel: formatOrdinalLevel(item.spellLevel),
      chargesRemaining: item.chargesRemaining,
      maxCharges: item.maxCharges,
      chargesLabel: `${item.chargesRemaining}/${item.maxCharges}`,
      canRecall: disabledReason === null,
      disabledReason,
    });
  });

  const netSlotAdjustment = resolution.effectiveSlotLevel - resolution.baseSpellLevel;
  const isHeightened = resolution.effectiveDcSpellLevel > resolution.baseSpellLevel;
  const effectiveDc =
    spell.baseDc !== undefined
      ? spell.baseDc + (resolution.effectiveDcSpellLevel - resolution.baseSpellLevel)
      : null;

  const baseTime: BaseCastingTime = spell.baseCastingTime ?? "standard";
  let castingTimeNote: string | null = null;
  if (appliedSet.has("quicken spell") && state.casterType === "spontaneous") {
    castingTimeNote = "Quicken overrides spontaneous full-round";
  } else if (
    state.casterType === "spontaneous"
    && resolution.effectiveCastingTime !== baseTime
  ) {
    castingTimeNote = "Spontaneous metamagic";
  }

  const activeError: MetamagicDrawerError | null =
    state.lastError
    ?? (resolution.violations[0]
      ? Object.freeze({
        code: resolution.violations[0].code,
        axiomId: resolution.violations[0].axiomId,
        message: resolution.violations[0].message,
      })
      : null);

  return Object.freeze({
    open: state.open,
    optInOnly: true as const,
    template: METAMAGIC_DRAWER_TEMPLATE,
    casterType: state.casterType,
    isSpontaneous: state.casterType === "spontaneous",
    hasSelectedSpell: true,
    spell: Object.freeze({
      id: spell.id,
      name: spell.name,
      baseLevel: spell.baseLevel,
      baseLevelLabel: formatOrdinalLevel(spell.baseLevel),
      school: spell.school ? formatSchoolName(spell.school) : null,
      expendedCount,
      preparedRemaining: spell.preparedRemaining ?? null,
      preparedMax: spell.preparedMax ?? null,
      effectiveDc,
    }),
    legal: resolution.legal && state.lastError === null,
    baseSpellLevel: resolution.baseSpellLevel,
    rawMetamagicAdjustment: resolution.rawMetamagicAdjustment,
    netSlotAdjustment,
    netSlotAdjustmentLabel: `+${netSlotAdjustment}`,
    effectiveSlotLevel: resolution.effectiveSlotLevel,
    effectiveSlotLabel: formatOrdinalLevel(resolution.effectiveSlotLevel),
    effectiveDcSpellLevel: resolution.effectiveDcSpellLevel,
    isHeightened,
    effectiveCastingTime: resolution.effectiveCastingTime,
    castingTimeLabel: CASTING_TIME_LABELS[resolution.effectiveCastingTime],
    castingTimeNote,
    reducerFloorHit: resolution.reducerFloorHit,
    hasActiveMetamagic: overlay.appliedMetamagic.length > 0 || overlay.activeRodId !== null,
    featRows: Object.freeze(featRows),
    hasOwnedFeats: featRows.length > 0,
    showHeightenSelector,
    heightenOptions: Object.freeze(heightenOptions),
    reducers: Object.freeze(reducers),
    hasReducers: reducers.length > 0,
    rods: Object.freeze(rods),
    hasRods: rods.length > 0,
    activeRodName: activeRod?.name ?? null,
    recallItems: Object.freeze(recallItems),
    hasRecallItems: recallItems.length > 0,
    violations: resolution.violations,
    activeError,
    hasError: activeError !== null,
    lastRecallEvent: state.lastRecallEvent,
    resolution,
    originalBookVerified: false as const,
  });
}

/* -------------------------------------------------------------------------- */
/*  ApplicationV2 Action Handlers                                             */
/* -------------------------------------------------------------------------- */

export interface MetamagicDrawerActionTargetLike {
  readonly dataset?: Readonly<Record<string, string | undefined>>;
  readonly value?: string;
}

export interface MetamagicDrawerActionCallbacks {
  readonly onToggleMetamagic?: (metamagicKey: string) => void | Promise<void>;
  readonly onSetHeightenLevel?: (level: number) => void | Promise<void>;
  readonly onApplyMetamagicRod?: (rodId: string | null) => void | Promise<void>;
  readonly onRecallSpell?: (itemId: string, spellId?: string) => void | Promise<void>;
  readonly onClearMetamagic?: () => void | Promise<void>;
  readonly onConfirmMetamagic?: () => void | Promise<void>;
  readonly onClose?: () => void | Promise<void>;
}

export type MetamagicDrawerActionHandler = (
  event: unknown,
  target: MetamagicDrawerActionTargetLike,
) => void | Promise<void>;

/**
 * Builds Foundry v14 `ApplicationV2` `DEFAULT_OPTIONS.actions` handlers for `metamagic-drawer.hbs`.
 */
export function createMetamagicDrawerActionHandlers(
  callbacks: MetamagicDrawerActionCallbacks,
): Readonly<Record<string, MetamagicDrawerActionHandler>> {
  return Object.freeze({
    toggleMetamagic: (_event, target) => {
      const key = target.dataset?.metamagic;
      if (!key || !callbacks.onToggleMetamagic) return;
      return callbacks.onToggleMetamagic(key);
    },
    setHeightenLevel: (_event, target) => {
      const raw = target.value ?? target.dataset?.level;
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || !callbacks.onSetHeightenLevel) return;
      return callbacks.onSetHeightenLevel(parsed);
    },
    applyMetamagicRod: (_event, target) => {
      if (!callbacks.onApplyMetamagicRod) return;
      const rodId = target.dataset?.rodId ?? null;
      return callbacks.onApplyMetamagicRod(rodId && rodId.length > 0 ? rodId : null);
    },
    recallSpell: (_event, target) => {
      const itemId = target.dataset?.itemId;
      if (!itemId || !callbacks.onRecallSpell) return;
      return callbacks.onRecallSpell(itemId, target.dataset?.spellId);
    },
    clearMetamagic: () => callbacks.onClearMetamagic?.(),
    confirmMetamagic: () => callbacks.onConfirmMetamagic?.(),
    closeMetamagicDrawer: () => callbacks.onClose?.(),
  });
}
