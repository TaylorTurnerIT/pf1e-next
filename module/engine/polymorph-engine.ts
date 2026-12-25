/**
 * Pure-TypeScript PF1e Polymorph Engine (CRB pp. 211-213; Paizo Size-Stacking FAQ).
 *
 * Zero Foundry VTT globals. Mirrors:
 * - formal/PF1e/InheritedRules.lean (`effectiveMeldedArmorAC`, `continuousItemActive`,
 *   `effectivePolymorphSizeBonus`)
 * - formal/PF1e/CombatRules.lean (`resolveSizeIncreaseSteps`)
 * - formal/PF1e/BonusAlgebra.lean (`effectiveSizeDelta`)
 * - pf1_sys/z3_legality_prover.py (`Trap_95` Polymorph melded gear & Enlarge Person)
 *
 * Provenance: original_book_verified: false.
 */

import {
  normalizeBonusType,
  normalizeTarget,
  type BonusLedgerEntry,
} from "./bonus-ledger";
import {
  SIZE_KEYS,
  SpecificityTier,
  type PolymorphFormRule,
  type SizeKey,
} from "./types";

const SIZE_INDEX: Readonly<Record<SizeKey, number>> = Object.freeze({
  fine: 0,
  dim: 1,
  tiny: 2,
  sm: 3,
  med: 4,
  lg: 5,
  huge: 6,
  grg: 7,
  col: 8,
});

/**
 * CRB p. 212 pre-polymorph ability score adjustments to Medium before applying polymorph
 * spell bonuses (Small and Medium creatures receive no pre-polymorph adjustment).
 */
export interface PrePolymorphSizeAdjustment {
  readonly str: number;
  readonly dex: number;
  readonly con: number;
}

export const PRE_POLYMORPH_SIZE_ADJUSTMENTS: Readonly<Record<SizeKey, PrePolymorphSizeAdjustment>> = Object.freeze({
  fine: Object.freeze({ str: 10, dex: -8, con: 0 }),
  dim: Object.freeze({ str: 8, dex: -6, con: 0 }),
  tiny: Object.freeze({ str: 4, dex: -4, con: 0 }),
  sm: Object.freeze({ str: 0, dex: 0, con: 0 }),
  med: Object.freeze({ str: 0, dex: 0, con: 0 }),
  lg: Object.freeze({ str: -4, dex: 2, con: -2 }),
  huge: Object.freeze({ str: -8, dex: 4, con: -4 }),
  grg: Object.freeze({ str: -12, dex: 4, con: -6 }),
  col: Object.freeze({ str: -16, dex: 4, con: -8 }),
});

/**
 * Returns CRB p. 212 pre-polymorph base-size adjustments (Fine..Tiny or Large..Colossal -> Medium).
 * Small and Medium base sizes return zero adjustments.
 */
export function getPrePolymorphSizeAdjustment(baseSize: SizeKey): PrePolymorphSizeAdjustment {
  return PRE_POLYMORPH_SIZE_ADJUSTMENTS[baseSize] ?? PRE_POLYMORPH_SIZE_ADJUSTMENTS.med;
}

const PHYSICAL_ARMOR_BONUS_TYPES = new Set<string>([
  "armor",
  "armorEnhancement",
  "shield",
  "shieldEnhancement",
]);

const SPELL_ARMOR_TOKENS = [
  "mage armor",
  "mage_armor",
  "mage-armor",
  "shield spell",
  "shield_spell",
  "shield-spell",
  "force armor",
  "kinetic",
];

const KNOWN_SIZE_SPELL_TOKENS = [
  "enlarge person",
  "enlarge_person",
  "enlarge-person",
  "reduce person",
  "reduce_person",
  "reduce-person",
  "righteous might",
  "righteous_might",
  "righteous-might",
  "legendary proportions",
  "legendary_proportions",
  "legendary-proportions",
  "frightful aspect",
  "frightful_aspect",
  "frightful-aspect",
  "animal growth",
  "animal_growth",
  "animal-growth",
];

export type GearActivationMode = "constant" | "activated" | "held" | "consumable";

export interface EquippedGearItem {
  readonly id: string;
  readonly name: string;
  readonly slot:
    | "armor"
    | "shield"
    | "weapon"
    | "shoulders"
    | "ring"
    | "headband"
    | "belt"
    | "neck"
    | "feet"
    | "wrists"
    | "hands"
    | "head"
    | "eyes"
    | "chest"
    | "body"
    | "slotless";
  readonly activationMode: GearActivationMode;
  readonly hasWildEnchant?: boolean;
  readonly specialAbilities?: readonly string[];
  readonly isSpellEffect?: boolean;
  readonly armorBonus?: number;
  readonly enhancementBonus?: number;
  readonly armorCheckPenalty?: number;
  readonly arcaneSpellFailure?: number;
  readonly speedPenalty?: number;
}

export interface ActiveSizeEffect {
  readonly id: string;
  readonly name: string;
  readonly sourceTag: string;
  readonly kind: "actual" | "effective";
  readonly sizeStepDelta: number;
  readonly isPolymorphSource?: boolean;
}

export interface GearPolymorphStatus {
  readonly itemId: string;
  readonly itemName: string;
  readonly slot: EquippedGearItem["slot"];
  readonly melded: boolean;
  readonly active: boolean;
  readonly canActivate: boolean;
  readonly armorAcRetained: boolean;
  readonly armorCheckPenaltyApplies: boolean;
  readonly arcaneSpellFailureApplies: boolean;
  readonly speedPenaltyApplies: boolean;
  readonly effectiveArmorCheckPenalty: number;
  readonly effectiveArcaneSpellFailure: number;
  readonly effectiveSpeedPenalty: number;
  readonly reason:
    | "not-polymorphed"
    | "resized-and-retained"
    | "wild-enchant-retains-ac"
    | "constant-item-remains-active"
    | "force-or-spell-effect-unaffected"
    | "melded-armor-or-shield"
    | "melded-activated-item";
}

export interface SizeEffectPolymorphStatus {
  readonly id: string;
  readonly name: string;
  readonly kind: "actual" | "effective";
  readonly sizeStepDelta: number;
  readonly active: boolean;
  readonly reason:
    | "active"
    | "suppressed-by-polymorph"
    | "shadowed-by-larger-size-effect";
}

export interface PolymorphEvaluationResult {
  readonly polymorphActive: boolean;
  readonly activeForm: PolymorphFormRule | null;
  readonly suppressedForms: readonly PolymorphFormRule[];
  readonly baseSize: SizeKey;
  readonly effectiveSize: SizeKey;
  readonly prePolymorphAbilityAdjustment: PrePolymorphSizeAdjustment;
  readonly polymorphSizeSteps: number;
  readonly effectiveActualSizeSteps: number;
  readonly effectiveWeaponSizeSteps: number;
  readonly totalEffectiveSizeIncreaseSteps: number;
  readonly gearStatuses: readonly GearPolymorphStatus[];
  readonly meldedItemIds: ReadonlySet<string>;
  readonly suppressedItemIds: ReadonlySet<string>;
  readonly retainedItemIds: ReadonlySet<string>;
  readonly retainedWildArmorIds: ReadonlySet<string>;
  readonly sizeEffectStatuses: readonly SizeEffectPolymorphStatus[];
  readonly suppressedSizeEffectIds: ReadonlySet<string>;
}

/**
 * Computes signed size step difference (`target - base`, e.g. Medium -> Large = +1).
 */
export function sizeStepsBetween(baseSize: SizeKey, targetSize: SizeKey): number {
  return SIZE_INDEX[targetSize] - SIZE_INDEX[baseSize];
}

/**
 * Shifts a PF1e SizeKey by `delta` steps, clamped cleanly to `fine..col`.
 */
export function shiftSize(baseSize: SizeKey, delta: number): SizeKey {
  const nextIdx = Math.max(0, Math.min(SIZE_KEYS.length - 1, SIZE_INDEX[baseSize] + Math.trunc(delta)));
  return SIZE_KEYS[nextIdx] ?? baseSize;
}

/**
 * Exact TypeScript port of formal/PF1e/CombatRules.lean `resolveSizeIncreaseSteps`:
 * - At most ONE actual size increase + ONE effective size increase stack.
 * - Active Polymorph replaces/suppresses all non-polymorph actual size spells
 *   (e.g., Enlarge Person) while preserving one effective size increase (e.g., Strong Jaw).
 */
export function resolveSizeIncreaseSteps(input: {
  readonly polymorphActive: boolean;
  readonly polymorphSteps: number;
  readonly actualSizeSpells: readonly number[];
  readonly effectiveSizeEffects: readonly number[];
}): {
  readonly actualSteps: number;
  readonly effectiveSteps: number;
  readonly totalSteps: number;
} {
  const maxPos = (vals: readonly number[]): number => {
    let best = 0;
    for (const v of vals) {
      if (v > best) best = v;
    }
    return best;
  };
  const actualSteps = input.polymorphActive
    ? Math.max(0, input.polymorphSteps)
    : maxPos(input.actualSizeSpells);
  const effectiveSteps = maxPos(input.effectiveSizeEffects);
  return {
    actualSteps,
    effectiveSteps,
    totalSteps: actualSteps + effectiveSteps,
  };
}

const WILD_ENCHANT_NAME_RE = /(?:^(?:\+\d+\s+)?wild\s+|\(\s*wild\s*\)|\+\d+\s+(?:[a-z-]+\s+)*wild\s+(?:armor|shield|plate|full\s+plate|half-plate|breastplate|hide|leather|studded|chain|scale|banded|splint|buckler|dragonhide|mithral|darkwood|wooden|steel)\b)/i;

/**
 * Checks whether an equipped armor/shield item carries the PF1e `Wild` armor/shield
 * enchantment (CRB p. 463), avoiding false positives on names like "Armor of the Wild"
 * or "Wildwood Breastplate".
 */
export function itemHasWildEnchant(item: EquippedGearItem): boolean {
  if (item.hasWildEnchant === true) {
    return true;
  }
  if (item.hasWildEnchant === false) {
    return false;
  }
  if ((item.specialAbilities ?? []).some((sa) => sa.trim().toLowerCase() === "wild")) {
    return true;
  }
  const lowerName = item.name.trim().toLowerCase();
  if (/\bof\s+(?:the\s+)?wild\b/i.test(lowerName)) {
    return false;
  }
  return WILD_ENCHANT_NAME_RE.test(lowerName);
}

function selectActivePolymorphForm(
  forms: readonly PolymorphFormRule[],
): { readonly active: PolymorphFormRule | null; readonly suppressed: readonly PolymorphFormRule[] } {
  const activeCandidates = forms.filter((f) => !f.ignored);
  if (activeCandidates.length === 0) {
    return { active: null, suppressed: [] };
  }
  if (activeCandidates.length === 1) {
    return { active: activeCandidates[0] ?? null, suppressed: [] };
  }

  // Single-polymorph law (CRB p. 211): highest SpecificityTier, then highest priority, then latest applied wins.
  const indexed = activeCandidates.map((form, index) => ({ form, index }));
  indexed.sort((a, b) => {
    const tierA = a.form.specificityTier ?? SpecificityTier.FEAT_OR_SPELL_EXCEPTION;
    const tierB = b.form.specificityTier ?? SpecificityTier.FEAT_OR_SPELL_EXCEPTION;
    if (tierA !== tierB) return tierB - tierA;
    const prioA = a.form.priority ?? 0;
    const prioB = b.form.priority ?? 0;
    if (prioA !== prioB) return prioB - prioA;
    return b.index - a.index;
  });

  const winner = indexed[0]!.form;
  const suppressed = indexed.slice(1).map((x) => x.form);
  return { active: winner, suppressed };
}

/**
 * Evaluates Polymorph state, gear melding/retention, Wild armor, and size-spell suppression.
 */
export function evaluatePolymorphState(input: {
  readonly baseSize: SizeKey;
  readonly forms: readonly PolymorphFormRule[];
  readonly gear: readonly EquippedGearItem[];
  readonly sizeEffects?: readonly ActiveSizeEffect[];
  /** Explicit activation source: `Wild` armor applies strictly to `"wild-shape"`, never general polymorph `"spell"` (CRB p. 463). */
  readonly activationSource?: "wild-shape" | "spell";
}): PolymorphEvaluationResult {
  const { active: activeForm, suppressed: suppressedForms } = selectActivePolymorphForm(input.forms);
  const polymorphActive = activeForm !== null;

  const meldedItemIds = new Set<string>();
  const suppressedItemIds = new Set<string>();
  const retainedItemIds = new Set<string>();
  const retainedWildArmorIds = new Set<string>();
  const gearStatuses: GearPolymorphStatus[] = [];

  for (const item of input.gear) {
    if (!polymorphActive) {
      const isArmorOrShield = item.slot === "armor" || item.slot === "shield";
      retainedItemIds.add(item.id);
      gearStatuses.push({
        itemId: item.id,
        itemName: item.name,
        slot: item.slot,
        melded: false,
        active: true,
        canActivate: item.activationMode !== "constant",
        armorAcRetained: isArmorOrShield,
        armorCheckPenaltyApplies: isArmorOrShield,
        arcaneSpellFailureApplies: isArmorOrShield,
        speedPenaltyApplies: isArmorOrShield,
        effectiveArmorCheckPenalty: isArmorOrShield ? (item.armorCheckPenalty ?? 0) : 0,
        effectiveArcaneSpellFailure: isArmorOrShield ? (item.arcaneSpellFailure ?? 0) : 0,
        effectiveSpeedPenalty: isArmorOrShield ? (item.speedPenalty ?? 0) : 0,
        reason: "not-polymorphed",
      });
      continue;
    }

    if (item.isSpellEffect) {
      retainedItemIds.add(item.id);
      gearStatuses.push({
        itemId: item.id,
        itemName: item.name,
        slot: item.slot,
        melded: false,
        active: true,
        canActivate: false,
        armorAcRetained: item.slot === "armor" || item.slot === "shield",
        armorCheckPenaltyApplies: false,
        arcaneSpellFailureApplies: false,
        speedPenaltyApplies: false,
        effectiveArmorCheckPenalty: 0,
        effectiveArcaneSpellFailure: 0,
        effectiveSpeedPenalty: 0,
        reason: "force-or-spell-effect-unaffected",
      });
      continue;
    }

    if (activeForm.meldGearPolicy === "resize-keep-worn" || activeForm.meldGearPolicy === "keep-all") {
      const isArmorOrShield = item.slot === "armor" || item.slot === "shield";
      retainedItemIds.add(item.id);
      gearStatuses.push({
        itemId: item.id,
        itemName: item.name,
        slot: item.slot,
        melded: false,
        active: true,
        canActivate: item.activationMode !== "constant",
        armorAcRetained: isArmorOrShield,
        armorCheckPenaltyApplies: isArmorOrShield,
        arcaneSpellFailureApplies: isArmorOrShield,
        speedPenaltyApplies: isArmorOrShield,
        effectiveArmorCheckPenalty: isArmorOrShield ? (item.armorCheckPenalty ?? 0) : 0,
        effectiveArcaneSpellFailure: isArmorOrShield ? (item.arcaneSpellFailure ?? 0) : 0,
        effectiveSpeedPenalty: isArmorOrShield ? (item.speedPenalty ?? 0) : 0,
        reason: "resized-and-retained",
      });
      continue;
    }

    // Policy: "meld-all-non-constant" (Animal/Elemental/Dragon/Plant/Vermin/Beast Shape/Wild Shape)
    meldedItemIds.add(item.id);

    if (item.slot === "armor" || item.slot === "shield") {
      // CRB p. 463: `Wild` armor enchantment applies strictly during Wild Shape, not general polymorph spells.
      const respectsWild = input.activationSource === "spell"
        ? false
        : (input.activationSource === "wild-shape"
          ? activeForm.respectsWildArmorEnchant !== false
          : (activeForm.respectsWildArmorEnchant ?? (activeForm.subschoolTag === "wild-shape")));
      if (respectsWild && itemHasWildEnchant(item)) {
        // PF1e Wild armor enchantment (CRB p. 463; FeatSchedule.lean:215):
        // preserves armor/enhancement bonus AND retains ACP, ASF, and speed penalties while melded.
        retainedItemIds.add(item.id);
        retainedWildArmorIds.add(item.id);
        gearStatuses.push({
          itemId: item.id,
          itemName: item.name,
          slot: item.slot,
          melded: true,
          active: true,
          canActivate: false,
          armorAcRetained: true,
          armorCheckPenaltyApplies: true,
          arcaneSpellFailureApplies: true,
          speedPenaltyApplies: true,
          effectiveArmorCheckPenalty: item.armorCheckPenalty ?? 0,
          effectiveArcaneSpellFailure: item.arcaneSpellFailure ?? 0,
          effectiveSpeedPenalty: item.speedPenalty ?? 0,
          reason: "wild-enchant-retains-ac",
        });
      } else {
        suppressedItemIds.add(item.id);
        gearStatuses.push({
          itemId: item.id,
          itemName: item.name,
          slot: item.slot,
          melded: true,
          active: false,
          canActivate: false,
          armorAcRetained: false,
          armorCheckPenaltyApplies: false,
          arcaneSpellFailureApplies: false,
          speedPenaltyApplies: false,
          effectiveArmorCheckPenalty: 0,
          effectiveArcaneSpellFailure: 0,
          effectiveSpeedPenalty: 0,
          reason: "melded-armor-or-shield",
        });
      }
      continue;
    }

    // Constant non-armor/non-shield items (Cloak, Ring, Headband, Amulet, Belt) stay active while melded (CRB p. 212).
    if (item.activationMode === "constant") {
      retainedItemIds.add(item.id);
      gearStatuses.push({
        itemId: item.id,
        itemName: item.name,
        slot: item.slot,
        melded: true,
        active: true,
        canActivate: false,
        armorAcRetained: false,
        armorCheckPenaltyApplies: false,
        arcaneSpellFailureApplies: false,
        speedPenaltyApplies: false,
        effectiveArmorCheckPenalty: 0,
        effectiveArcaneSpellFailure: 0,
        effectiveSpeedPenalty: 0,
        reason: "constant-item-remains-active",
      });
      continue;
    }

    // Activated, held, or consumable items (weapons, Boots of Speed, Sipping Jacket, wands, rods, potions) are suppressed.
    suppressedItemIds.add(item.id);
    gearStatuses.push({
      itemId: item.id,
      itemName: item.name,
      slot: item.slot,
      melded: true,
      active: false,
      canActivate: false,
      armorAcRetained: false,
      armorCheckPenaltyApplies: false,
      arcaneSpellFailureApplies: false,
      speedPenaltyApplies: false,
      effectiveArmorCheckPenalty: 0,
      effectiveArcaneSpellFailure: 0,
      effectiveSpeedPenalty: 0,
      reason: "melded-activated-item",
    });
  }

  // Size-spell suppression (CRB p. 212; Paizo Size-Stacking FAQ).
  const polymorphSizeSteps = activeForm ? sizeStepsBetween(input.baseSize, activeForm.targetSize) : 0;
  const suppressNonPolySize =
    polymorphActive && activeForm.suppressNonPolymorphSizeSpells !== false;

  const sizeEffects = input.sizeEffects ?? [];
  const sizeEffectStatuses: SizeEffectPolymorphStatus[] = [];
  const suppressedSizeEffectIds = new Set<string>();

  const nonPolyActual = sizeEffects.filter((e) => e.kind === "actual" && !e.isPolymorphSource);
  const effectiveOnly = sizeEffects.filter((e) => e.kind === "effective");

  // Determine winning non-polymorph actual size spell (when not polymorphed) and winning effective size effect.
  let bestNonPolyActual: ActiveSizeEffect | null = null;
  if (!suppressNonPolySize) {
    for (const eff of nonPolyActual) {
      if (!bestNonPolyActual || eff.sizeStepDelta > bestNonPolyActual.sizeStepDelta) {
        bestNonPolyActual = eff;
      }
    }
  }

  let bestEffective: ActiveSizeEffect | null = null;
  for (const eff of effectiveOnly) {
    if (!bestEffective || eff.sizeStepDelta > bestEffective.sizeStepDelta) {
      bestEffective = eff;
    }
  }

  for (const eff of sizeEffects) {
    if (eff.kind === "actual") {
      if (eff.isPolymorphSource) {
        sizeEffectStatuses.push({
          id: eff.id,
          name: eff.name,
          kind: eff.kind,
          sizeStepDelta: eff.sizeStepDelta,
          active: polymorphActive,
          reason: "active",
        });
      } else if (suppressNonPolySize) {
        suppressedSizeEffectIds.add(eff.id);
        sizeEffectStatuses.push({
          id: eff.id,
          name: eff.name,
          kind: eff.kind,
          sizeStepDelta: eff.sizeStepDelta,
          active: false,
          reason: "suppressed-by-polymorph",
        });
      } else if (bestNonPolyActual && eff.id === bestNonPolyActual.id) {
        sizeEffectStatuses.push({
          id: eff.id,
          name: eff.name,
          kind: eff.kind,
          sizeStepDelta: eff.sizeStepDelta,
          active: true,
          reason: "active",
        });
      } else {
        suppressedSizeEffectIds.add(eff.id);
        sizeEffectStatuses.push({
          id: eff.id,
          name: eff.name,
          kind: eff.kind,
          sizeStepDelta: eff.sizeStepDelta,
          active: false,
          reason: "shadowed-by-larger-size-effect",
        });
      }
    } else {
      // Effective size increases (Lead Blades, Impact, Strong Jaw) keep highest even while polymorphed.
      if (bestEffective && eff.id === bestEffective.id && eff.sizeStepDelta > 0) {
        sizeEffectStatuses.push({
          id: eff.id,
          name: eff.name,
          kind: eff.kind,
          sizeStepDelta: eff.sizeStepDelta,
          active: true,
          reason: "active",
        });
      } else {
        suppressedSizeEffectIds.add(eff.id);
        sizeEffectStatuses.push({
          id: eff.id,
          name: eff.name,
          kind: eff.kind,
          sizeStepDelta: eff.sizeStepDelta,
          active: false,
          reason: "shadowed-by-larger-size-effect",
        });
      }
    }
  }

  const effectiveActualSizeSteps = polymorphActive
    ? polymorphSizeSteps
    : (bestNonPolyActual?.sizeStepDelta ?? 0);
  const effectiveSize = polymorphActive
    ? activeForm.targetSize
    : shiftSize(input.baseSize, effectiveActualSizeSteps);

  const sizeStackRes = resolveSizeIncreaseSteps({
    polymorphActive: suppressNonPolySize,
    polymorphSteps: polymorphSizeSteps,
    actualSizeSpells: nonPolyActual.map((e) => e.sizeStepDelta),
    effectiveSizeEffects: effectiveOnly.map((e) => e.sizeStepDelta),
  });

  return {
    polymorphActive,
    activeForm,
    suppressedForms,
    baseSize: input.baseSize,
    effectiveSize,
    prePolymorphAbilityAdjustment: polymorphActive
      ? getPrePolymorphSizeAdjustment(input.baseSize)
      : PRE_POLYMORPH_SIZE_ADJUSTMENTS.med,
    polymorphSizeSteps,
    effectiveActualSizeSteps,
    effectiveWeaponSizeSteps: sizeStackRes.effectiveSteps,
    totalEffectiveSizeIncreaseSteps: sizeStackRes.totalSteps,
    gearStatuses,
    meldedItemIds,
    suppressedItemIds,
    retainedItemIds,
    retainedWildArmorIds,
    sizeEffectStatuses,
    suppressedSizeEffectIds,
  };
}

export interface PolymorphFilteredModifiers {
  readonly activeEntries: readonly BonusLedgerEntry[];
  readonly suppressedEntries: readonly {
    readonly entry: BonusLedgerEntry;
    readonly reason:
      | "melded-physical-armor"
      | "replaced-racial-natural-armor"
      | "suppressed-item"
      | "suppressed-size-spell";
  }[];
}

function entryBelongsToRetainedWildItem(
  entry: BonusLedgerEntry,
  retainedWildArmorIds: ReadonlySet<string>,
): boolean {
  if (retainedWildArmorIds.size === 0) return false;
  if (entry.id && retainedWildArmorIds.has(entry.id)) return true;

  const normSrc = entry.sourceTag.trim().toLowerCase();
  const strippedSrc = normSrc.startsWith("item:") ? normSrc.slice(5) : normSrc;

  for (const wildId of retainedWildArmorIds) {
    const normWild = wildId.trim().toLowerCase();
    const strippedWild = normWild.startsWith("item:") ? normWild.slice(5) : normWild;
    if (
      normSrc === normWild ||
      normSrc === `item:${strippedWild}` ||
      strippedSrc === strippedWild ||
      normSrc.startsWith(`${normWild}:`) ||
      normSrc.startsWith(`item:${strippedWild}:`) ||
      strippedSrc.startsWith(`${strippedWild}:`)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Filters BonusLedgerEntry values against an evaluated Polymorph state, stripping
 * melded physical armor/shield AC bonuses (unless the specific entry comes from a
 * retained Wild item or spell armor like Mage Armor) and non-polymorph size-spell
 * bonuses (e.g. Enlarge Person).
 */
export function filterBonusEntriesForPolymorph(
  entries: readonly BonusLedgerEntry[],
  polyState: PolymorphEvaluationResult,
): PolymorphFilteredModifiers {
  if (!polyState.polymorphActive || !polyState.activeForm) {
    return { activeEntries: [...entries], suppressedEntries: [] };
  }

  const activeEntries: BonusLedgerEntry[] = [];
  const suppressedEntries: Array<{
    readonly entry: BonusLedgerEntry;
    readonly reason:
      | "melded-physical-armor"
      | "replaced-racial-natural-armor"
      | "suppressed-item"
      | "suppressed-size-spell";
  }> = [];

  const meldsGear = polyState.activeForm.meldGearPolicy === "meld-all-non-constant";
  const suppressesSizeSpells = polyState.activeForm.suppressNonPolymorphSizeSpells !== false;

  for (const entry of entries) {
    const srcLower = `${entry.sourceTag} ${entry.sourceLabel ?? ""}`.toLowerCase();
    const normType = normalizeBonusType(entry.bonusType);
    const normTarget = normalizeTarget(entry.target);

    if (entry.id && polyState.suppressedItemIds.has(entry.id)) {
      suppressedEntries.push({ entry, reason: "suppressed-item" });
      continue;
    }

    if (entry.id && polyState.suppressedSizeEffectIds.has(entry.id)) {
      suppressedEntries.push({ entry, reason: "suppressed-size-spell" });
      continue;
    }

    if (
      suppressesSizeSpells &&
      KNOWN_SIZE_SPELL_TOKENS.some((tok) => srcLower.includes(tok))
    ) {
      suppressedEntries.push({ entry, reason: "suppressed-size-spell" });
      continue;
    }

    if (
      meldsGear &&
      !entryBelongsToRetainedWildItem(entry, polyState.retainedWildArmorIds) &&
      (normTarget === "ac" || normTarget === "flatFooted") &&
      PHYSICAL_ARMOR_BONUS_TYPES.has(normType) &&
      entry.value > 0 &&
      !SPELL_ARMOR_TOKENS.some((tok) => srcLower.includes(tok))
    ) {
      suppressedEntries.push({ entry, reason: "melded-physical-armor" });
      continue;
    }

    // CRB p. 212: Polymorph replaces base racial natural armor with the new form's natural armor,
    // even when the new form has +0 natural armor (e.g. Cave Druid Ooze Form).
    // Enhancement bonuses to natural armor (`naturalArmorEnhancement` like Amulet of Natural Armor /
    // Barkskin) and the polymorph form's own natural armor bonus remain active.
    const isPolymorphFormNaturalArmor =
      srcLower.includes("polymorph")
      || srcLower.includes("wild-shape")
      || srcLower.includes("wild_shape")
      || srcLower.includes("wild shape")
      || srcLower.includes("form_natural_armor")
      || srcLower.includes("form-natural-armor")
      || srcLower.includes("form:")
      || srcLower.includes("beast-shape")
      || srcLower.includes("beast_shape")
      || srcLower.includes("elemental-body")
      || srcLower.includes("plant-shape")
      || srcLower.includes("ooze-form")
      || srcLower.includes("dragon-form")
      || srcLower.includes("form-of-the-dragon");
    if (
      (normTarget === "ac" || normTarget === "flatFooted" || normTarget === "ac-normal" || normTarget === "ac-ff") &&
      normType === "naturalArmor" &&
      entry.value > 0 &&
      !isPolymorphFormNaturalArmor
    ) {
      suppressedEntries.push({ entry, reason: "replaced-racial-natural-armor" });
      continue;
    }

    activeEntries.push(entry);
  }

  return { activeEntries, suppressedEntries };
}

/**
 * OO facade over the pure PF1e Polymorph engine.
 */
export class PolymorphEngine {
  static sizeStepsBetween = sizeStepsBetween;
  static shiftSize = shiftSize;
  static getPrePolymorphSizeAdjustment = getPrePolymorphSizeAdjustment;
  static itemHasWildEnchant = itemHasWildEnchant;
  static resolveSizeIncreaseSteps = resolveSizeIncreaseSteps;
  static evaluate = evaluatePolymorphState;
  static filterModifiers = filterBonusEntriesForPolymorph;

  evaluate(input: {
    readonly baseSize: SizeKey;
    readonly forms: readonly PolymorphFormRule[];
    readonly gear: readonly EquippedGearItem[];
    readonly sizeEffects?: readonly ActiveSizeEffect[];
    readonly activationSource?: "wild-shape" | "spell";
  }): PolymorphEvaluationResult {
    return evaluatePolymorphState(input);
  }
}
