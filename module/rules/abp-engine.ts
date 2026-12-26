/**
 * PF1e-Next Automatic Bonus Progression (ABP) & Modular Community Fixes Engine.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 * Encodes exact Pathfinder Unchained Table 5-2 (effective levels 1..22, covering
 * the +2 effective level shift for `no_magic_items`), all Legendary Gifts, all 13
 * modular community tweak toggles, 4 built-in presets, attunement resolution, WBL
 * scaling, hybrid wondrous item discounts, and Big Six detection.
 *
 * Provenance: original_book_verified: false (Pathfinder Unchained pp. 156–159).
 */

import {
  ABILITY_KEYS,
  createRuleCitation,
  type AbilityKey,
  type FlatModifierRule,
  type PF1RuleElementSource,
} from "../engine/types";

export const ABP_PROVENANCE = Object.freeze({
  rulesetId: "automatic_bonus_progression" as const,
  sourceTitle: "Pathfinder Roleplaying Game: Pathfinder Unchained",
  pages: "156-159",
  license: "Open Game License v1.0a",
  originalBookVerified: false as const,
  original_book_verified: false as const,
});

const CITE_ABP = (page = 156) =>
  createRuleCitation("Pathfinder Unchained", { page });

/* -------------------------------------------------------------------------- */
/*  Canonical Types & Configuration Toggles                                   */
/* -------------------------------------------------------------------------- */

export type AbpMode = "disabled" | "standard" | "no_magic_items";
export type AbpScope = "pc" | "pc_and_companions" | "all";
export type AbpPresetId =
  | "raw_unchained"
  | "community_recommended"
  | "big_four_only"
  | "custom";
export type AbpActorKind = "pc" | "npc" | "companion";

export type AbpSpecialAbilityTaxMode =
  | "raw_subtract"
  | "separate_budget"
  | "no_weapon_armor_abp";
export type AbpNaturalAttackAttunement =
  | "raw_none"
  | "mark_seifter_split"
  | "all_wielded_and_natural";
export type AbpWeaponAttunementScope =
  | "raw_single_or_split"
  | "twf_full_parity"
  | "weapon_type_group"
  | "all_wielded_unified";
export type AbpArmorShieldAttunementScope =
  | "raw_single_or_split"
  | "shield_full_parity";
export type AbpReattunementTime =
  | "raw_24h"
  | "rest_8h"
  | "short_10min"
  | "instant_equipped";
export type AbpUnarmoredArmorAttunement =
  | "raw_clothing_only"
  | "stacks_with_mage_armor";
export type AbpIntProwessSkillRanks =
  | "raw_no_extra_ranks"
  | "headband_tied_skills"
  | "free_permanent_ranks";
export type AbpProwessAllocationMode =
  | "raw_split_pools"
  | "unified_flexible_pool";
export type AbpProwessTimingMode =
  | "raw_unchained"
  | "smoothed_early";
export type AbpProwessRetrainingPolicy =
  | "raw_locked"
  | "downtime_retrain"
  | "level_up_respec";
export type AbpCompanionAbpMode =
  | "none"
  | "edl_minus_4"
  | "shared_master_attunement"
  | "companion_items_allowed";
export type AbpClassFeatureCompensation =
  | "raw_no_change"
  | "convert_to_special_abilities";
export type AbpBigSixItemPolicy =
  | "stacking_only"
  | "suppress_big_six_bonuses";

export interface AbpTweaksConfig {
  readonly specialAbilityTaxMode: AbpSpecialAbilityTaxMode;
  readonly naturalAttackAttunement: AbpNaturalAttackAttunement;
  readonly weaponAttunementScope: AbpWeaponAttunementScope;
  readonly armorShieldAttunementScope: AbpArmorShieldAttunementScope;
  readonly reattunementTime: AbpReattunementTime;
  readonly unarmoredArmorAttunement: AbpUnarmoredArmorAttunement;
  readonly intProwessSkillRanks: AbpIntProwessSkillRanks;
  readonly prowessAllocationMode: AbpProwessAllocationMode;
  readonly prowessTimingMode: AbpProwessTimingMode;
  readonly prowessRetrainingPolicy: AbpProwessRetrainingPolicy;
  readonly companionAbpMode: AbpCompanionAbpMode;
  readonly classFeatureCompensation: AbpClassFeatureCompensation;
  readonly bigSixItemPolicy: AbpBigSixItemPolicy;
}

export interface AbpRulesConfig {
  readonly mode: AbpMode;
  readonly scope: AbpScope;
  readonly preset: AbpPresetId;
  readonly tweaks: AbpTweaksConfig;
}

export type AbpLegendaryGiftId =
  | "legendary_ability"
  | "legendary_armor"
  | "legendary_weapon"
  | "legendary_shieldmaster"
  | "legendary_twin_weapons"
  | "legendary_body"
  | "legendary_body_2"
  | "legendary_mind"
  | "legendary_mind_2";

export interface AbpLegendaryGiftDef {
  readonly id: AbpLegendaryGiftId;
  readonly name: string;
  readonly cost: number;
  readonly repeatable: boolean;
  readonly requiresTargetAbility: boolean;
  readonly prerequisiteGiftId: AbpLegendaryGiftId | null;
  readonly grantsImmunities: readonly string[];
  readonly original_book_verified: false;
}

export interface AbpLegendaryGiftPick {
  readonly giftId: AbpLegendaryGiftId;
  readonly target?: AbilityKey | null;
}

export interface ActorAbpArmorAttunementSelection {
  readonly mode: "single" | "split";
  readonly primaryItemId: string | null;
  readonly secondaryItemId: string | null;
  readonly attuneClothing: boolean;
}

export interface ActorAbpWeaponAttunementSelection {
  readonly mode: "single" | "split";
  readonly primaryItemId: string | null;
  readonly secondaryItemId: string | null;
  readonly weaponTypeGroup?: string | null;
  readonly naturalTypes: readonly string[];
}

export interface ActorAbpPendingAttunement {
  readonly armorAttunement?: Partial<ActorAbpArmorAttunementSelection>;
  readonly weaponAttunement?: Partial<ActorAbpWeaponAttunementSelection>;
  readonly queuedAt?: number;
}

/**
 * Actor-level ABP choices persisted at `flags["pf1-next"].abp` (zero schema bump).
 */
export interface ActorAbpSelections {
  readonly mentalProwess?: readonly AbilityKey[];
  readonly physicalProwess?: readonly AbilityKey[];
  readonly unifiedProwess?: Partial<Record<AbilityKey, number>>;
  readonly intProwessSkills?: readonly string[];
  readonly armorAttunement?: Partial<ActorAbpArmorAttunementSelection>;
  readonly weaponAttunement?: Partial<ActorAbpWeaponAttunementSelection>;
  readonly legendaryGifts?: readonly AbpLegendaryGiftPick[];
  readonly pendingAttunement?: ActorAbpPendingAttunement | null;
}

export interface AbpTableRow {
  readonly effectiveLevel: number;
  readonly resistance: number;
  readonly armorAttunementSingle: number;
  readonly armorAttunementSplit: number;
  readonly weaponAttunementSingle: number;
  readonly weaponAttunementSplit: number;
  readonly deflection: number;
  /** Number of +2 Mental Prowess increments granted at this effective level. */
  readonly mentalProwessSlots: number;
  /** Maximum Mental Prowess bonus permitted on any single mental ability score. */
  readonly mentalProwessCap: number;
  /** Number of +2 Physical Prowess increments granted at this effective level. */
  readonly physicalProwessSlots: number;
  /** Maximum Physical Prowess bonus permitted on any single physical ability score. */
  readonly physicalProwessCap: number;
  readonly toughening: number;
  readonly legendaryGiftsTotal: number;
}

export interface AbpValidationDiagnostic {
  readonly severity: "error" | "warning";
  readonly code: string;
  readonly message: string;
  readonly field?: string;
}

export interface AbpValidationResult {
  readonly valid: boolean;
  readonly diagnostics: readonly AbpValidationDiagnostic[];
}

export interface AbpResolvedProfile {
  readonly enabled: boolean;
  readonly mode: AbpMode;
  readonly scope: AbpScope;
  readonly preset: AbpPresetId;
  readonly tweaks: AbpTweaksConfig;
  readonly actorKind: AbpActorKind;
  readonly rawLevel: number;
  readonly effectiveLevel: number;
  readonly sharedMasterAttunement: boolean;
  readonly tableRow: AbpTableRow;
  readonly resistance: number;
  readonly deflection: number;
  readonly toughening: number;
  readonly armorAttunement: {
    readonly enabled: boolean;
    readonly mode: "single" | "split";
    readonly singleBonus: number;
    readonly splitBonus: number;
    readonly primaryBonus: number;
    readonly secondaryBonus: number;
    readonly primaryItemId: string | null;
    readonly secondaryItemId: string | null;
    readonly attuneClothing: boolean;
    readonly legendaryBonusSingle: number;
    readonly legendaryBonusSplit: number;
    readonly hasShieldmaster: boolean;
  };
  readonly weaponAttunement: {
    readonly enabled: boolean;
    readonly mode: "single" | "split";
    readonly singleBonus: number;
    readonly splitBonus: number;
    readonly primaryBonus: number;
    readonly secondaryBonus: number;
    readonly primaryItemId: string | null;
    readonly secondaryItemId: string | null;
    readonly weaponTypeGroup: string | null;
    readonly naturalTypes: readonly string[];
    readonly legendaryBonusSingle: number;
    readonly legendaryBonusSplit: number;
    readonly hasTwinWeapons: boolean;
  };
  readonly prowessBonuses: Readonly<Record<AbilityKey, number>>;
  readonly inherentBonuses: Readonly<Record<AbilityKey, number>>;
  readonly unspentSlots: {
    readonly mentalProwess: number;
    readonly physicalProwess: number;
    readonly unifiedProwess: number;
    readonly legendaryGifts: number;
    readonly intProwessSkills: number;
  };
  readonly intProwessBonusRanksPerLevel: number;
  readonly intProwessTiedSkills: readonly string[];
  readonly activeLegendaryGifts: readonly AbpLegendaryGiftPick[];
  readonly immunities: readonly string[];
  readonly pendingAttunement: ActorAbpPendingAttunement | null;
  readonly validation: AbpValidationResult;
  readonly original_book_verified: false;
}

export interface AbpWeaponAttunementItemInput {
  readonly itemId?: string | null;
  readonly name?: string;
  readonly isNaturalAttack?: boolean;
  readonly naturalAttackType?: string | null;
  readonly isUnarmedStrike?: boolean;
  readonly weaponType?: string | null;
  readonly weaponGroup?: string | null;
  readonly itemEnhancement?: number;
  readonly specialAbilityEquiv?: number;
  readonly hand?: "primary" | "offhand" | "two-handed" | "natural";
  readonly equipped?: boolean;
}

export interface AbpWeaponAttunementResolution {
  readonly applies: boolean;
  readonly slot: "primary" | "secondary" | "unified" | "natural" | "none";
  readonly rawAttunementBonus: number;
  readonly abpFlatEnhancement: number;
  readonly effectiveEnhancement: number;
  readonly specialAbilityTaxApplied: number;
  readonly specialAbilitiesSuppressed: boolean;
  readonly itemEnhancementSuppressed: boolean;
  readonly remainingSpecialBudget: number;
  readonly label: string | null;
  readonly reason: string;
}

export interface AbpArmorSlotInput {
  readonly kind: "armor" | "shield" | "clothing";
  readonly itemId?: string | null;
  readonly name?: string;
  readonly itemEnhancement?: number;
  readonly specialAbilityEquiv?: number;
  readonly equipped?: boolean;
  readonly melded?: boolean;
  readonly hasWildEnchant?: boolean;
  readonly respectsWild?: boolean;
  readonly isUnarmored?: boolean;
  readonly hasEquippedArmor?: boolean;
}

export interface AbpArmorAttunementResolution {
  readonly applies: boolean;
  readonly slot: "primary" | "secondary" | "clothing" | "none";
  readonly bonusType: "armor" | "armorEnhancement" | "shieldEnhancement" | null;
  readonly rawAttunementBonus: number;
  readonly abpFlatEnhancement: number;
  readonly effectiveEnhancement: number;
  readonly specialAbilityTaxApplied: number;
  readonly specialAbilitiesSuppressed: boolean;
  readonly itemEnhancementSuppressed: boolean;
  readonly meldedSuppressed: boolean;
  readonly label: string | null;
  readonly reason: string;
}

export type AbpBigSixCategory =
  | "cloak_of_resistance"
  | "ring_of_protection"
  | "amulet_of_natural_armor"
  | "ability_belt"
  | "ability_headband"
  | "magic_weapon_enhancement"
  | "magic_armor_enhancement"
  | "magic_shield_enhancement";

export interface AbpBigSixCheckInput {
  readonly id?: string;
  readonly name?: string;
  readonly tag?: string;
  readonly type?: string;
  readonly kind?: "weapon" | "armor" | "shield" | "equipment" | "loot" | "other";
  readonly enh?: number;
  readonly enhAC?: number;
  readonly rules?: readonly PF1RuleElementSource[];
  readonly includeWeaponArmorEnhancements?: boolean;
}

export interface AbpBigSixCheckResult {
  readonly isBigSix: boolean;
  readonly isPureBigSix: boolean;
  readonly categories: readonly AbpBigSixCategory[];
  readonly suppressedRuleIndices: readonly number[];
  readonly suppressedRuleIds: readonly string[];
}

export interface AbpSuppressedItemDiagnostic {
  readonly itemId: string | null;
  readonly itemName: string;
  readonly categories: readonly AbpBigSixCategory[];
  readonly suppressedRuleIds: readonly string[];
  readonly reason: string;
}

export interface AbpPipelineSummary {
  readonly enabled: boolean;
  readonly mode: AbpMode;
  readonly scope: AbpScope;
  readonly preset: AbpPresetId;
  readonly effectiveLevel: number;
  readonly profile: AbpResolvedProfile;
  readonly armorResolution: AbpArmorAttunementResolution | null;
  readonly shieldResolution: AbpArmorAttunementResolution | null;
  readonly clothingResolution: AbpArmorAttunementResolution | null;
  readonly suppressedBigSixItems: readonly AbpSuppressedItemDiagnostic[];
  readonly suppressedSpecialAbilityItemIds: readonly string[];
  readonly original_book_verified: false;
}

export interface AbpHybridItemDiscountInput {
  readonly basePriceGp: number;
  readonly config: AbpRulesConfig;
  readonly resistanceBonus?: number;
  readonly deflectionBonus?: number;
  readonly naturalArmorEnhancementBonus?: number;
  readonly abilityEnhancementBonuses?: Partial<Record<AbilityKey, number>>;
  readonly weaponEnhancementBonus?: number;
  readonly armorEnhancementBonus?: number;
  /** True if the Big Six component is priced as a secondary slotted ability (1.5x per CRB p. 550). */
  readonly bigSixIsSecondaryPower?: boolean;
}

export interface AbpHybridItemDiscountResult {
  readonly basePriceGp: number;
  readonly discountGp: number;
  readonly discountedPriceGp: number;
  readonly strippedComponents: readonly string[];
  readonly original_book_verified: false;
}

/* -------------------------------------------------------------------------- */
/*  Canonical Presets & Defaults                                              */
/* -------------------------------------------------------------------------- */

const RAW_UNCHAINED_TWEAKS: AbpTweaksConfig = Object.freeze({
  specialAbilityTaxMode: "raw_subtract",
  naturalAttackAttunement: "raw_none",
  weaponAttunementScope: "raw_single_or_split",
  armorShieldAttunementScope: "raw_single_or_split",
  reattunementTime: "raw_24h",
  unarmoredArmorAttunement: "raw_clothing_only",
  intProwessSkillRanks: "raw_no_extra_ranks",
  prowessAllocationMode: "raw_split_pools",
  prowessTimingMode: "raw_unchained",
  prowessRetrainingPolicy: "raw_locked",
  companionAbpMode: "none",
  classFeatureCompensation: "raw_no_change",
  bigSixItemPolicy: "stacking_only",
});

const COMMUNITY_RECOMMENDED_TWEAKS: AbpTweaksConfig = Object.freeze({
  specialAbilityTaxMode: "separate_budget",
  naturalAttackAttunement: "all_wielded_and_natural",
  weaponAttunementScope: "all_wielded_unified",
  armorShieldAttunementScope: "shield_full_parity",
  reattunementTime: "short_10min",
  unarmoredArmorAttunement: "stacks_with_mage_armor",
  intProwessSkillRanks: "free_permanent_ranks",
  prowessAllocationMode: "raw_split_pools",
  prowessTimingMode: "raw_unchained",
  prowessRetrainingPolicy: "level_up_respec",
  companionAbpMode: "edl_minus_4",
  classFeatureCompensation: "convert_to_special_abilities",
  bigSixItemPolicy: "stacking_only",
});

const BIG_FOUR_ONLY_TWEAKS: AbpTweaksConfig = Object.freeze({
  ...RAW_UNCHAINED_TWEAKS,
  specialAbilityTaxMode: "no_weapon_armor_abp",
});

export const ABP_PRESET_TWEAKS: Readonly<
  Record<Exclude<AbpPresetId, "custom">, AbpTweaksConfig>
> = Object.freeze({
  raw_unchained: RAW_UNCHAINED_TWEAKS,
  community_recommended: COMMUNITY_RECOMMENDED_TWEAKS,
  big_four_only: BIG_FOUR_ONLY_TWEAKS,
});

export const DEFAULT_ABP_RULES_CONFIG: AbpRulesConfig = Object.freeze({
  mode: "disabled",
  scope: "pc",
  preset: "raw_unchained",
  tweaks: RAW_UNCHAINED_TWEAKS,
});

export const DEFAULT_ACTOR_ABP_SELECTIONS: ActorAbpSelections = Object.freeze({
  mentalProwess: Object.freeze([]),
  physicalProwess: Object.freeze([]),
  intProwessSkills: Object.freeze([]),
  armorAttunement: Object.freeze({
    mode: "single" as const,
    primaryItemId: null,
    secondaryItemId: null,
    attuneClothing: false,
  }),
  weaponAttunement: Object.freeze({
    mode: "single" as const,
    primaryItemId: null,
    secondaryItemId: null,
    weaponTypeGroup: null,
    naturalTypes: Object.freeze([]),
  }),
  legendaryGifts: Object.freeze([]),
  pendingAttunement: null,
});

/* -------------------------------------------------------------------------- */
/*  Pathfinder Unchained Table 5-2 (Effective Levels 1..22)                   */
/* -------------------------------------------------------------------------- */

const ZERO_TABLE_ROW: AbpTableRow = Object.freeze({
  effectiveLevel: 0,
  resistance: 0,
  armorAttunementSingle: 0,
  armorAttunementSplit: 0,
  weaponAttunementSingle: 0,
  weaponAttunementSplit: 0,
  deflection: 0,
  mentalProwessSlots: 0,
  mentalProwessCap: 0,
  physicalProwessSlots: 0,
  physicalProwessCap: 0,
  toughening: 0,
  legendaryGiftsTotal: 0,
});

function makeRow(
  effectiveLevel: number,
  resistance: number,
  armorSingle: number,
  armorSplit: number,
  weaponSingle: number,
  weaponSplit: number,
  deflection: number,
  mentalSlots: number,
  mentalCap: number,
  physicalSlots: number,
  physicalCap: number,
  toughening: number,
  legendaryGiftsTotal: number,
): AbpTableRow {
  return Object.freeze({
    effectiveLevel,
    resistance,
    armorAttunementSingle: armorSingle,
    armorAttunementSplit: armorSplit,
    weaponAttunementSingle: weaponSingle,
    weaponAttunementSplit: weaponSplit,
    deflection,
    mentalProwessSlots: mentalSlots,
    mentalProwessCap: mentalCap,
    physicalProwessSlots: physicalSlots,
    physicalProwessCap: physicalCap,
    toughening,
    legendaryGiftsTotal,
  });
}

/**
 * Exact Pathfinder Unchained Table 5-2 (pp. 156–158), indexed by effective level 1..22
 * (levels 21 and 22 represent 19th- and 20th-level characters in `no_magic_items` mode).
 */
export const ABP_TABLE_5_2: Readonly<Record<number, AbpTableRow>> = Object.freeze({
  //  lvl, res, aS, aSp, wS, wSp, def, mSl, mCap, pSl, pCap, tgh, leg
  1:  makeRow(1,  0,   0,  0,   0,  0,   0,   0,   0,    0,   0,    0,   0),
  2:  makeRow(2,  0,   0,  0,   0,  0,   0,   0,   0,    0,   0,    0,   0),
  3:  makeRow(3,  1,   0,  0,   0,  0,   0,   0,   0,    0,   0,    0,   0),
  4:  makeRow(4,  1,   1,  0,   1,  0,   0,   0,   0,    0,   0,    0,   0),
  5:  makeRow(5,  1,   1,  0,   1,  0,   1,   0,   0,    0,   0,    0,   0),
  6:  makeRow(6,  1,   1,  0,   1,  0,   1,   1,   2,    0,   0,    0,   0),
  7:  makeRow(7,  1,   1,  0,   1,  0,   1,   1,   2,    1,   2,    0,   0),
  8:  makeRow(8,  2,   1,  1,   1,  1,   1,   1,   2,    1,   2,    1,   0),
  9:  makeRow(9,  2,   2,  1,   2,  1,   1,   1,   2,    1,   2,    1,   0),
  10: makeRow(10, 3,   2,  1,   2,  1,   2,   1,   2,    1,   2,    1,   0),
  11: makeRow(11, 3,   2,  1,   2,  1,   2,   2,   4,    1,   2,    1,   0),
  12: makeRow(12, 3,   2,  1,   2,  1,   2,   2,   4,    2,   4,    1,   0),
  13: makeRow(13, 4,   2,  1,   2,  1,   2,   3,   4,    3,   4,    2,   0),
  14: makeRow(14, 5,   3,  2,   3,  2,   2,   3,   4,    3,   4,    2,   0),
  15: makeRow(15, 5,   4,  3,   4,  3,   2,   3,   4,    3,   4,    3,   0),
  16: makeRow(16, 5,   4,  3,   4,  3,   3,   4,   6,    3,   4,    4,   0),
  17: makeRow(17, 5,   5,  4,   5,  4,   4,   4,   6,    4,   6,    4,   0),
  18: makeRow(18, 5,   5,  4,   5,  4,   5,   5,   6,    5,   6,    5,   0),
  19: makeRow(19, 5,   5,  4,   5,  4,   5,   5,   6,    5,   6,    5,   3),
  20: makeRow(20, 5,   5,  4,   5,  4,   5,   5,   6,    5,   6,    5,   8),
  21: makeRow(21, 5,   5,  4,   5,  4,   5,   5,   6,    5,   6,    5,  10),
  22: makeRow(22, 5,   5,  4,   5,  4,   5,   5,   6,    5,   6,    5,  12),
});

/* -------------------------------------------------------------------------- */
/*  Legendary Gifts Catalog                                                   */
/* -------------------------------------------------------------------------- */

export const ABP_LEGENDARY_GIFTS: Readonly<Record<AbpLegendaryGiftId, AbpLegendaryGiftDef>> =
  Object.freeze({
    legendary_ability: Object.freeze({
      id: "legendary_ability",
      name: "Legendary Ability",
      cost: 1,
      repeatable: true,
      requiresTargetAbility: true,
      prerequisiteGiftId: null,
      grantsImmunities: Object.freeze([]),
      original_book_verified: false,
    }),
    legendary_armor: Object.freeze({
      id: "legendary_armor",
      name: "Legendary Armor",
      cost: 1,
      repeatable: true,
      requiresTargetAbility: false,
      prerequisiteGiftId: null,
      grantsImmunities: Object.freeze([]),
      original_book_verified: false,
    }),
    legendary_weapon: Object.freeze({
      id: "legendary_weapon",
      name: "Legendary Weapon",
      cost: 1,
      repeatable: true,
      requiresTargetAbility: false,
      prerequisiteGiftId: null,
      grantsImmunities: Object.freeze([]),
      original_book_verified: false,
    }),
    legendary_shieldmaster: Object.freeze({
      id: "legendary_shieldmaster",
      name: "Legendary Shieldmaster",
      cost: 1,
      repeatable: false,
      requiresTargetAbility: false,
      prerequisiteGiftId: null,
      grantsImmunities: Object.freeze([]),
      original_book_verified: false,
    }),
    legendary_twin_weapons: Object.freeze({
      id: "legendary_twin_weapons",
      name: "Legendary Twin Weapons",
      cost: 2,
      repeatable: false,
      requiresTargetAbility: false,
      prerequisiteGiftId: null,
      grantsImmunities: Object.freeze([]),
      original_book_verified: false,
    }),
    legendary_body: Object.freeze({
      id: "legendary_body",
      name: "Legendary Body",
      cost: 1,
      repeatable: false,
      requiresTargetAbility: false,
      prerequisiteGiftId: null,
      grantsImmunities: Object.freeze(["disease", "poison"]),
      original_book_verified: false,
    }),
    legendary_body_2: Object.freeze({
      id: "legendary_body_2",
      name: "Legendary Body II",
      cost: 1,
      repeatable: false,
      requiresTargetAbility: false,
      prerequisiteGiftId: "legendary_body",
      grantsImmunities: Object.freeze(["paralysis", "stunning", "sleep"]),
      original_book_verified: false,
    }),
    legendary_mind: Object.freeze({
      id: "legendary_mind",
      name: "Legendary Mind",
      cost: 1,
      repeatable: false,
      requiresTargetAbility: false,
      prerequisiteGiftId: null,
      grantsImmunities: Object.freeze(["charm", "compulsion"]),
      original_book_verified: false,
    }),
    legendary_mind_2: Object.freeze({
      id: "legendary_mind_2",
      name: "Legendary Mind II",
      cost: 1,
      repeatable: false,
      requiresTargetAbility: false,
      prerequisiteGiftId: "legendary_mind",
      grantsImmunities: Object.freeze(["mind-affecting"]),
      original_book_verified: false,
    }),
  });

/* -------------------------------------------------------------------------- */
/*  CRB Table 12-4 Wealth by Level (gp, levels 1..20)                         */
/* -------------------------------------------------------------------------- */

export const CRB_WBL_GP_BY_LEVEL: Readonly<Record<number, number>> = Object.freeze({
  1: 0,
  2: 1_000,
  3: 3_000,
  4: 6_000,
  5: 10_500,
  6: 16_000,
  7: 23_500,
  8: 33_000,
  9: 46_000,
  10: 62_000,
  11: 82_000,
  12: 108_000,
  13: 140_000,
  14: 185_000,
  15: 240_000,
  16: 315_000,
  17: 410_000,
  18: 530_000,
  19: 685_000,
  20: 880_000,
});

/* -------------------------------------------------------------------------- */
/*  Normalization & Scope Helpers                                             */
/* -------------------------------------------------------------------------- */

const VALID_MODES = new Set<AbpMode>(["disabled", "standard", "no_magic_items"]);
const VALID_SCOPES = new Set<AbpScope>(["pc", "pc_and_companions", "all"]);
const VALID_PRESETS = new Set<AbpPresetId>([
  "raw_unchained",
  "community_recommended",
  "big_four_only",
  "custom",
]);

const VALID_SPECIAL_TAX = new Set<AbpSpecialAbilityTaxMode>([
  "raw_subtract",
  "separate_budget",
  "no_weapon_armor_abp",
]);
const VALID_NATURAL_ATTUNE = new Set<AbpNaturalAttackAttunement>([
  "raw_none",
  "mark_seifter_split",
  "all_wielded_and_natural",
]);
const VALID_WEAPON_SCOPE = new Set<AbpWeaponAttunementScope>([
  "raw_single_or_split",
  "twf_full_parity",
  "weapon_type_group",
  "all_wielded_unified",
]);
const VALID_ARMOR_SCOPE = new Set<AbpArmorShieldAttunementScope>([
  "raw_single_or_split",
  "shield_full_parity",
]);
const VALID_REATTUNE_TIME = new Set<AbpReattunementTime>([
  "raw_24h",
  "rest_8h",
  "short_10min",
  "instant_equipped",
]);
const VALID_UNARMORED = new Set<AbpUnarmoredArmorAttunement>([
  "raw_clothing_only",
  "stacks_with_mage_armor",
]);
const VALID_INT_SKILLS = new Set<AbpIntProwessSkillRanks>([
  "raw_no_extra_ranks",
  "headband_tied_skills",
  "free_permanent_ranks",
]);
const VALID_PROWESS_ALLOC = new Set<AbpProwessAllocationMode>([
  "raw_split_pools",
  "unified_flexible_pool",
]);
const VALID_PROWESS_TIMING = new Set<AbpProwessTimingMode>([
  "raw_unchained",
  "smoothed_early",
]);
const VALID_RETRAIN = new Set<AbpProwessRetrainingPolicy>([
  "raw_locked",
  "downtime_retrain",
  "level_up_respec",
]);
const VALID_COMPANION_MODE = new Set<AbpCompanionAbpMode>([
  "none",
  "edl_minus_4",
  "shared_master_attunement",
  "companion_items_allowed",
]);
const VALID_CLASS_COMP = new Set<AbpClassFeatureCompensation>([
  "raw_no_change",
  "convert_to_special_abilities",
]);
const VALID_BIG_SIX_POLICY = new Set<AbpBigSixItemPolicy>([
  "stacking_only",
  "suppress_big_six_bonuses",
]);

const MENTAL_ABILITIES = new Set<AbilityKey>(["int", "wis", "cha"]);
const PHYSICAL_ABILITIES = new Set<AbilityKey>(["str", "dex", "con"]);
const ALL_ABILITY_SET = new Set<string>(ABILITY_KEYS);

function pickEnum<T extends string>(valid: ReadonlySet<T>, candidate: unknown, fallback: T): T {
  return typeof candidate === "string" && valid.has(candidate as T) ? (candidate as T) : fallback;
}

function tweaksEqual(a: AbpTweaksConfig, b: AbpTweaksConfig): boolean {
  return (
    a.specialAbilityTaxMode === b.specialAbilityTaxMode
    && a.naturalAttackAttunement === b.naturalAttackAttunement
    && a.weaponAttunementScope === b.weaponAttunementScope
    && a.armorShieldAttunementScope === b.armorShieldAttunementScope
    && a.reattunementTime === b.reattunementTime
    && a.unarmoredArmorAttunement === b.unarmoredArmorAttunement
    && a.intProwessSkillRanks === b.intProwessSkillRanks
    && a.prowessAllocationMode === b.prowessAllocationMode
    && a.prowessTimingMode === b.prowessTimingMode
    && a.prowessRetrainingPolicy === b.prowessRetrainingPolicy
    && a.companionAbpMode === b.companionAbpMode
    && a.classFeatureCompensation === b.classFeatureCompensation
    && a.bigSixItemPolicy === b.bigSixItemPolicy
  );
}

/**
 * Normalize and freeze an `AbpRulesConfig` from partial or untrusted world setting inputs.
 * Idempotent: `normalizeAbpConfig(normalizeAbpConfig(x))` equals `normalizeAbpConfig(x)`.
 */
export function normalizeAbpConfig(
  input?: (Partial<Omit<AbpRulesConfig, "tweaks">> & { readonly tweaks?: Partial<AbpTweaksConfig> }) | null,
): AbpRulesConfig {
  if (!input || typeof input !== "object") {
    return DEFAULT_ABP_RULES_CONFIG;
  }

  const mode = pickEnum(VALID_MODES, input.mode, "disabled");
  const scope = pickEnum(VALID_SCOPES, input.scope, "pc");
  const requestedPreset = pickEnum(VALID_PRESETS, input.preset, "raw_unchained");
  const baseTweaks: AbpTweaksConfig =
    requestedPreset === "custom"
      ? RAW_UNCHAINED_TWEAKS
      : ABP_PRESET_TWEAKS[requestedPreset];

  const rawTweaks = input.tweaks && typeof input.tweaks === "object" ? input.tweaks : undefined;
  const tweaks: AbpTweaksConfig = rawTweaks
    ? Object.freeze({
        specialAbilityTaxMode: pickEnum(
          VALID_SPECIAL_TAX,
          rawTweaks.specialAbilityTaxMode,
          baseTweaks.specialAbilityTaxMode,
        ),
        naturalAttackAttunement: pickEnum(
          VALID_NATURAL_ATTUNE,
          rawTweaks.naturalAttackAttunement,
          baseTweaks.naturalAttackAttunement,
        ),
        weaponAttunementScope: pickEnum(
          VALID_WEAPON_SCOPE,
          rawTweaks.weaponAttunementScope,
          baseTweaks.weaponAttunementScope,
        ),
        armorShieldAttunementScope: pickEnum(
          VALID_ARMOR_SCOPE,
          rawTweaks.armorShieldAttunementScope,
          baseTweaks.armorShieldAttunementScope,
        ),
        reattunementTime: pickEnum(
          VALID_REATTUNE_TIME,
          rawTweaks.reattunementTime,
          baseTweaks.reattunementTime,
        ),
        unarmoredArmorAttunement: pickEnum(
          VALID_UNARMORED,
          rawTweaks.unarmoredArmorAttunement,
          baseTweaks.unarmoredArmorAttunement,
        ),
        intProwessSkillRanks: pickEnum(
          VALID_INT_SKILLS,
          rawTweaks.intProwessSkillRanks,
          baseTweaks.intProwessSkillRanks,
        ),
        prowessAllocationMode: pickEnum(
          VALID_PROWESS_ALLOC,
          rawTweaks.prowessAllocationMode,
          baseTweaks.prowessAllocationMode,
        ),
        prowessTimingMode: pickEnum(
          VALID_PROWESS_TIMING,
          rawTweaks.prowessTimingMode,
          baseTweaks.prowessTimingMode,
        ),
        prowessRetrainingPolicy: pickEnum(
          VALID_RETRAIN,
          rawTweaks.prowessRetrainingPolicy,
          baseTweaks.prowessRetrainingPolicy,
        ),
        companionAbpMode: pickEnum(
          VALID_COMPANION_MODE,
          rawTweaks.companionAbpMode,
          baseTweaks.companionAbpMode,
        ),
        classFeatureCompensation: pickEnum(
          VALID_CLASS_COMP,
          rawTweaks.classFeatureCompensation,
          baseTweaks.classFeatureCompensation,
        ),
        bigSixItemPolicy: pickEnum(
          VALID_BIG_SIX_POLICY,
          rawTweaks.bigSixItemPolicy,
          baseTweaks.bigSixItemPolicy,
        ),
      })
    : baseTweaks;

  const finalPreset: AbpPresetId =
    requestedPreset !== "custom" && !tweaksEqual(tweaks, ABP_PRESET_TWEAKS[requestedPreset])
      ? "custom"
      : requestedPreset;

  return Object.freeze({
    mode,
    scope,
    preset: finalPreset,
    tweaks,
  });
}

/**
 * Determine whether ABP applies to an actor of a given kind under the active world config.
 */
export function shouldApplyAbpToActor(
  config: AbpRulesConfig,
  actorKind: AbpActorKind = "pc",
): boolean {
  const norm = normalizeAbpConfig(config);
  if (norm.mode === "disabled") return false;
  if (actorKind === "pc") return true;
  if (actorKind === "npc") return norm.scope === "all";
  // Companion (animal companion, eidolon, cohort/familiar under companion scope)
  if (norm.scope === "pc") return false;
  if (norm.tweaks.companionAbpMode === "companion_items_allowed") return false;
  return true;
}

/**
 * Resolve the effective ABP table level (0..22) for an actor.
 * - `disabled` -> 0
 * - `standard` -> 1..20 (clamped)
 * - `no_magic_items` -> baseLevel + 2 (clamped to 22 per Unchained p. 158)
 * - Companion under `edl_minus_4` -> Math.max(0, edl - 4) (+2 if `no_magic_items` and > 0)
 */
export function resolveAbpEffectiveLevel(
  level: number,
  config: AbpRulesConfig,
  options?: { readonly actorKind?: AbpActorKind; readonly masterLevel?: number },
): number {
  const norm = normalizeAbpConfig(config);
  const actorKind = options?.actorKind ?? "pc";
  if (!shouldApplyAbpToActor(norm, actorKind)) return 0;

  const safeLevel = Number.isFinite(level) ? Math.max(0, Math.trunc(level)) : 0;
  let baseLevel = safeLevel;

  if (actorKind === "companion") {
    const edl =
      typeof options?.masterLevel === "number" && Number.isFinite(options.masterLevel)
        ? Math.max(0, Math.trunc(options.masterLevel))
        : safeLevel;
    if (norm.tweaks.companionAbpMode === "edl_minus_4") {
      baseLevel = Math.max(0, edl - 4);
    } else if (norm.tweaks.companionAbpMode === "shared_master_attunement") {
      baseLevel = edl;
    } else if (norm.tweaks.companionAbpMode === "companion_items_allowed") {
      return 0;
    }
  }

  if (baseLevel <= 0) return 0;

  if (norm.mode === "no_magic_items") {
    return Math.min(22, baseLevel + 2);
  }
  return Math.min(20, baseLevel);
}

/**
 * Resolve the Table 5-2 row adjusted for `prowessTimingMode`.
 */
function getAdjustedTableRow(effectiveLevel: number, config: AbpRulesConfig): AbpTableRow {
  if (effectiveLevel <= 0) return ZERO_TABLE_ROW;
  const clamped = Math.min(22, Math.max(1, Math.trunc(effectiveLevel)));
  const rawRow = ABP_TABLE_5_2[clamped] ?? ZERO_TABLE_ROW;

  if (config.tweaks.prowessTimingMode !== "smoothed_early") {
    return rawRow;
  }

  // `smoothed_early`: shifts the initial +2 Mental Prowess from L6 -> L4
  // and the initial +2 Physical Prowess from L7 -> L5 to match standard WBL curves.
  const mentalSlots = clamped >= 4 ? Math.max(1, rawRow.mentalProwessSlots) : rawRow.mentalProwessSlots;
  const mentalCap = clamped >= 4 ? Math.max(2, rawRow.mentalProwessCap) : rawRow.mentalProwessCap;
  const physicalSlots = clamped >= 5 ? Math.max(1, rawRow.physicalProwessSlots) : rawRow.physicalProwessSlots;
  const physicalCap = clamped >= 5 ? Math.max(2, rawRow.physicalProwessCap) : rawRow.physicalProwessCap;

  if (
    mentalSlots === rawRow.mentalProwessSlots
    && mentalCap === rawRow.mentalProwessCap
    && physicalSlots === rawRow.physicalProwessSlots
    && physicalCap === rawRow.physicalProwessCap
  ) {
    return rawRow;
  }

  return Object.freeze({
    ...rawRow,
    mentalProwessSlots: mentalSlots,
    mentalProwessCap: mentalCap,
    physicalProwessSlots: physicalSlots,
    physicalProwessCap: physicalCap,
  });
}

/* -------------------------------------------------------------------------- */
/*  Selection Validation & Profile Evaluation                                 */
/* -------------------------------------------------------------------------- */

function zeroAbilityMap(): Record<AbilityKey, number> {
  return { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
}

function evaluateCoreSelections(
  level: number,
  rawConfig: AbpRulesConfig,
  rawSelections?: ActorAbpSelections | null,
  options?: { readonly actorKind?: AbpActorKind; readonly masterLevel?: number },
): AbpResolvedProfile {
  const config = normalizeAbpConfig(rawConfig);
  const actorKind = options?.actorKind ?? "pc";
  const rawLevel = Number.isFinite(level) ? Math.max(0, Math.trunc(level)) : 0;
  const enabled = shouldApplyAbpToActor(config, actorKind);
  const effectiveLevel = enabled ? resolveAbpEffectiveLevel(rawLevel, config, options) : 0;
  const sharedMasterAttunement =
    enabled
    && actorKind === "companion"
    && config.tweaks.companionAbpMode === "shared_master_attunement";

  const tableRow = enabled ? getAdjustedTableRow(effectiveLevel, config) : ZERO_TABLE_ROW;
  const selections = rawSelections ?? DEFAULT_ACTOR_ABP_SELECTIONS;
  const diagnostics: AbpValidationDiagnostic[] = [];

  const prowessBonuses = zeroAbilityMap();
  const inherentBonuses = zeroAbilityMap();
  const activeLegendaryGifts: AbpLegendaryGiftPick[] = [];
  const immunitiesSet = new Set<string>();

  let unspentMental = 0;
  let unspentPhysical = 0;
  let unspentUnified = 0;
  let unspentLegendary = 0;

  let legendaryArmorPicks = 0;
  let legendaryWeaponPicks = 0;
  let hasShieldmaster = false;
  let hasTwinWeapons = false;

  if (enabled && !sharedMasterAttunement) {
    // 1. Prowess allocation
    if (config.tweaks.prowessAllocationMode === "unified_flexible_pool") {
      const totalSlots = tableRow.mentalProwessSlots + tableRow.physicalProwessSlots;
      const unifiedCap = Math.max(tableRow.mentalProwessCap, tableRow.physicalProwessCap);
      let usedSlots = 0;

      if (selections.unifiedProwess && Object.keys(selections.unifiedProwess).length > 0) {
        for (const ab of ABILITY_KEYS) {
          const rawVal = selections.unifiedProwess[ab];
          if (rawVal === undefined || rawVal === 0) continue;
          if (!Number.isFinite(rawVal) || rawVal < 0 || rawVal % 2 !== 0) {
            diagnostics.push({
              severity: "error",
              code: "invalid-unified-prowess-value",
              message: `Unified Prowess for ${ab.toUpperCase()} must be a non-negative even integer (got ${String(rawVal)}).`,
              field: `unifiedProwess.${ab}`,
            });
            continue;
          }
          const requestedBonus = Math.trunc(rawVal);
          if (requestedBonus > unifiedCap) {
            diagnostics.push({
              severity: "error",
              code: "unified-prowess-over-cap",
              message: `Unified Prowess for ${ab.toUpperCase()} (+${requestedBonus}) exceeds per-ability cap (+${unifiedCap}) at effective level ${effectiveLevel}.`,
              field: `unifiedProwess.${ab}`,
            });
          }
          const cappedBonus = Math.min(requestedBonus, unifiedCap);
          const requestedSlots = Math.floor(cappedBonus / 2);
          const remainingSlots = Math.max(0, totalSlots - usedSlots);
          if (requestedSlots > remainingSlots) {
            diagnostics.push({
              severity: "error",
              code: "unified-prowess-over-budget",
              message: `Unified Prowess exceeds available budget (${totalSlots} increments of +2) at effective level ${effectiveLevel}.`,
              field: "unifiedProwess",
            });
          }
          const appliedSlots = Math.min(requestedSlots, remainingSlots);
          prowessBonuses[ab] = appliedSlots * 2;
          usedSlots += appliedSlots;
        }
      } else {
        // Fallback: combine ordered mentalProwess + physicalProwess arrays into unified pool
        const combined = [
          ...(selections.mentalProwess ?? []),
          ...(selections.physicalProwess ?? []),
        ];
        for (let i = 0; i < combined.length; i += 1) {
          const ab = combined[i]!;
          if (!ALL_ABILITY_SET.has(ab)) {
            diagnostics.push({
              severity: "error",
              code: "invalid-prowess-ability",
              message: `Unknown ability key "${String(ab)}" in Prowess selections.`,
              field: "unifiedProwess",
            });
            continue;
          }
          if (usedSlots >= totalSlots) {
            diagnostics.push({
              severity: "error",
              code: "unified-prowess-over-budget",
              message: `Unified Prowess pick #${i + 1} (${ab.toUpperCase()}) exceeds budget of ${totalSlots} slots.`,
              field: "unifiedProwess",
            });
            continue;
          }
          if (prowessBonuses[ab] + 2 > unifiedCap) {
            diagnostics.push({
              severity: "error",
              code: "unified-prowess-over-cap",
              message: `Unified Prowess for ${ab.toUpperCase()} would exceed per-ability cap (+${unifiedCap}).`,
              field: "unifiedProwess",
            });
            continue;
          }
          prowessBonuses[ab] += 2;
          usedSlots += 1;
        }
      }
      unspentUnified = Math.max(0, totalSlots - usedSlots);
    } else {
      // RAW split Mental and Physical pools
      const mentalPicks = selections.mentalProwess ?? [];
      let usedMental = 0;
      for (let i = 0; i < mentalPicks.length; i += 1) {
        const ab = mentalPicks[i]!;
        if (!MENTAL_ABILITIES.has(ab)) {
          diagnostics.push({
            severity: "error",
            code: "invalid-mental-ability",
            message: `Mental Prowess pick "${String(ab)}" is not a mental ability (int, wis, cha).`,
            field: "mentalProwess",
          });
          continue;
        }
        if (usedMental >= tableRow.mentalProwessSlots) {
          diagnostics.push({
            severity: "error",
            code: "mental-prowess-over-budget",
            message: `Mental Prowess pick #${i + 1} (${ab.toUpperCase()}) exceeds budget of ${tableRow.mentalProwessSlots} slots at effective level ${effectiveLevel}.`,
            field: "mentalProwess",
          });
          continue;
        }
        if (prowessBonuses[ab] + 2 > tableRow.mentalProwessCap) {
          diagnostics.push({
            severity: "error",
            code: "mental-prowess-over-cap",
            message: `Mental Prowess for ${ab.toUpperCase()} would exceed per-ability cap (+${tableRow.mentalProwessCap}) at effective level ${effectiveLevel}.`,
            field: "mentalProwess",
          });
          continue;
        }
        prowessBonuses[ab] += 2;
        usedMental += 1;
      }
      unspentMental = Math.max(0, tableRow.mentalProwessSlots - usedMental);

      const physicalPicks = selections.physicalProwess ?? [];
      let usedPhysical = 0;
      for (let i = 0; i < physicalPicks.length; i += 1) {
        const ab = physicalPicks[i]!;
        if (!PHYSICAL_ABILITIES.has(ab)) {
          diagnostics.push({
            severity: "error",
            code: "invalid-physical-ability",
            message: `Physical Prowess pick "${String(ab)}" is not a physical ability (str, dex, con).`,
            field: "physicalProwess",
          });
          continue;
        }
        if (usedPhysical >= tableRow.physicalProwessSlots) {
          diagnostics.push({
            severity: "error",
            code: "physical-prowess-over-budget",
            message: `Physical Prowess pick #${i + 1} (${ab.toUpperCase()}) exceeds budget of ${tableRow.physicalProwessSlots} slots at effective level ${effectiveLevel}.`,
            field: "physicalProwess",
          });
          continue;
        }
        if (prowessBonuses[ab] + 2 > tableRow.physicalProwessCap) {
          diagnostics.push({
            severity: "error",
            code: "physical-prowess-over-cap",
            message: `Physical Prowess for ${ab.toUpperCase()} would exceed per-ability cap (+${tableRow.physicalProwessCap}) at effective level ${effectiveLevel}.`,
            field: "physicalProwess",
          });
          continue;
        }
        prowessBonuses[ab] += 2;
        usedPhysical += 1;
      }
      unspentPhysical = Math.max(0, tableRow.physicalProwessSlots - usedPhysical);
    }

    // 2. Legendary Gifts
    const giftPicks = selections.legendaryGifts ?? [];
    const chosenUniqueGifts = new Set<AbpLegendaryGiftId>();
    let spentGifts = 0;

    for (let i = 0; i < giftPicks.length; i += 1) {
      const pick = giftPicks[i]!;
      const def = ABP_LEGENDARY_GIFTS[pick.giftId];
      if (!def) {
        diagnostics.push({
          severity: "error",
          code: "unknown-legendary-gift",
          message: `Unknown Legendary Gift "${String(pick.giftId)}".`,
          field: "legendaryGifts",
        });
        continue;
      }
      if (!def.repeatable && chosenUniqueGifts.has(def.id)) {
        diagnostics.push({
          severity: "error",
          code: "duplicate-legendary-gift",
          message: `Legendary Gift "${def.name}" cannot be selected more than once.`,
          field: "legendaryGifts",
        });
        continue;
      }
      if (def.prerequisiteGiftId && !chosenUniqueGifts.has(def.prerequisiteGiftId)) {
        diagnostics.push({
          severity: "error",
          code: "missing-legendary-gift-prerequisite",
          message: `Legendary Gift "${def.name}" requires "${ABP_LEGENDARY_GIFTS[def.prerequisiteGiftId].name}".`,
          field: "legendaryGifts",
        });
        continue;
      }
      if (spentGifts + def.cost > tableRow.legendaryGiftsTotal) {
        diagnostics.push({
          severity: "error",
          code: "legendary-gifts-over-budget",
          message: `Legendary Gift "${def.name}" (cost ${def.cost}) exceeds remaining budget (${tableRow.legendaryGiftsTotal - spentGifts} of ${tableRow.legendaryGiftsTotal}) at effective level ${effectiveLevel}.`,
          field: "legendaryGifts",
        });
        continue;
      }

      if (def.id === "legendary_ability") {
        const target = pick.target;
        if (!target || !ALL_ABILITY_SET.has(target)) {
          diagnostics.push({
            severity: "error",
            code: "legendary-ability-missing-target",
            message: `Legendary Ability pick #${i + 1} requires a valid target ability (str..cha).`,
            field: "legendaryGifts",
          });
          continue;
        }
        if (inherentBonuses[target] >= 5) {
          diagnostics.push({
            severity: "error",
            code: "legendary-ability-over-cap",
            message: `Legendary Ability for ${target.toUpperCase()} cannot exceed +5 inherent bonus.`,
            field: "legendaryGifts",
          });
          continue;
        }
        inherentBonuses[target] += 1;
        spentGifts += def.cost;
        activeLegendaryGifts.push(Object.freeze({ giftId: def.id, target }));
        continue;
      }

      if (def.id === "legendary_armor") {
        const baseSingle = tableRow.armorAttunementSingle + legendaryArmorPicks * 2;
        if (baseSingle >= 10) {
          diagnostics.push({
            severity: "warning",
            code: "legendary-attunement-over-cap",
            message: "Legendary Armor cannot push single armor attunement above +10 total bonus equivalent.",
            field: "legendaryGifts",
          });
        }
        legendaryArmorPicks += 1;
      } else if (def.id === "legendary_weapon") {
        const baseSingle = tableRow.weaponAttunementSingle + legendaryWeaponPicks * 2;
        if (baseSingle >= 10) {
          diagnostics.push({
            severity: "warning",
            code: "legendary-attunement-over-cap",
            message: "Legendary Weapon cannot push single weapon attunement above +10 total bonus equivalent.",
            field: "legendaryGifts",
          });
        }
        legendaryWeaponPicks += 1;
      } else if (def.id === "legendary_shieldmaster") {
        hasShieldmaster = true;
      } else if (def.id === "legendary_twin_weapons") {
        hasTwinWeapons = true;
      }

      chosenUniqueGifts.add(def.id);
      for (const imm of def.grantsImmunities) {
        immunitiesSet.add(imm);
      }
      spentGifts += def.cost;
      activeLegendaryGifts.push(Object.freeze({ giftId: def.id }));
    }

    unspentLegendary = Math.max(0, tableRow.legendaryGiftsTotal - spentGifts);
  }

  // 3. Armor & Shield Attunement resolution
  const weaponArmorAbpActive =
    enabled && config.tweaks.specialAbilityTaxMode !== "no_weapon_armor_abp";
  const rawArmorSel = selections.armorAttunement;
  const requestedArmorMode: "single" | "split" =
    rawArmorSel?.mode === "split" ? "split" : "single";
  const canSplitArmor = tableRow.armorAttunementSplit > 0;
  let effectiveArmorMode: "single" | "split" = requestedArmorMode;

  if (weaponArmorAbpActive && requestedArmorMode === "split" && !canSplitArmor) {
    diagnostics.push({
      severity: "warning",
      code: "armor-split-not-unlocked",
      message: `Split Armor Attunement unlocks at effective level 8 (currently ${effectiveLevel}); falling back to single mode.`,
      field: "armorAttunement.mode",
    });
    effectiveArmorMode = "single";
  }

  const legendaryArmorSingle = legendaryArmorPicks * 2;
  const legendaryArmorSplit = legendaryArmorPicks;
  const armorSingleBonus = weaponArmorAbpActive
    ? Math.min(10, tableRow.armorAttunementSingle + legendaryArmorSingle)
    : 0;
  const baseArmorSplit =
    canSplitArmor
      ? (config.tweaks.armorShieldAttunementScope === "shield_full_parity" || hasShieldmaster
          ? tableRow.armorAttunementSingle
          : tableRow.armorAttunementSplit)
      : 0;
  const armorSplitBonus =
    weaponArmorAbpActive && canSplitArmor
      ? Math.min(10, baseArmorSplit + legendaryArmorSplit)
      : 0;

  // Under `shared_master_attunement`, companion receives the master's split attunement slot.
  const armorPrimaryBonus = sharedMasterAttunement
    ? armorSplitBonus
    : (effectiveArmorMode === "split" ? armorSplitBonus : armorSingleBonus);
  const armorSecondaryBonus = sharedMasterAttunement
    ? 0
    : (effectiveArmorMode === "split" ? armorSplitBonus : 0);

  // 4. Weapon Attunement resolution
  const rawWeaponSel = selections.weaponAttunement;
  const requestedWeaponMode: "single" | "split" =
    rawWeaponSel?.mode === "split" ? "split" : "single";
  const canSplitWeapon = tableRow.weaponAttunementSplit > 0;
  let effectiveWeaponMode: "single" | "split" = requestedWeaponMode;

  if (weaponArmorAbpActive && requestedWeaponMode === "split" && !canSplitWeapon) {
    diagnostics.push({
      severity: "warning",
      code: "weapon-split-not-unlocked",
      message: `Split Weapon Attunement unlocks at effective level 8 (currently ${effectiveLevel}); falling back to single mode.`,
      field: "weaponAttunement.mode",
    });
    effectiveWeaponMode = "single";
  }

  const legendaryWeaponSingle = legendaryWeaponPicks * 2;
  const legendaryWeaponSplit = legendaryWeaponPicks;
  const weaponSingleBonus = weaponArmorAbpActive
    ? Math.min(10, tableRow.weaponAttunementSingle + legendaryWeaponSingle)
    : 0;
  const baseWeaponSplit =
    canSplitWeapon
      ? (config.tweaks.weaponAttunementScope === "twf_full_parity"
          || config.tweaks.weaponAttunementScope === "all_wielded_unified"
          || hasTwinWeapons
          ? tableRow.weaponAttunementSingle
          : tableRow.weaponAttunementSplit)
      : 0;
  const weaponSplitBonus =
    weaponArmorAbpActive && canSplitWeapon
      ? Math.min(10, baseWeaponSplit + legendaryWeaponSplit)
      : 0;

  const weaponPrimaryBonus = sharedMasterAttunement
    ? weaponSplitBonus
    : (effectiveWeaponMode === "split" ? weaponSplitBonus : weaponSingleBonus);
  const weaponSecondaryBonus = sharedMasterAttunement
    ? 0
    : (effectiveWeaponMode === "split" ? weaponSplitBonus : 0);

  // 5. Retroactive Intelligence Prowess skill ranks
  const intIncrements = Math.floor(prowessBonuses.int / 2);
  const intProwessBonusRanksPerLevel =
    enabled && !sharedMasterAttunement && config.tweaks.intProwessSkillRanks !== "raw_no_extra_ranks"
      ? intIncrements
      : 0;

  const tiedSkills: string[] = [];
  let unspentIntSkills = 0;
  if (
    enabled
    && !sharedMasterAttunement
    && config.tweaks.intProwessSkillRanks === "headband_tied_skills"
  ) {
    const rawSkills = selections.intProwessSkills ?? [];
    const seenSkills = new Set<string>();
    for (let i = 0; i < rawSkills.length; i += 1) {
      const sk = String(rawSkills[i] ?? "").trim();
      if (!sk) continue;
      if (seenSkills.has(sk.toLowerCase())) {
        diagnostics.push({
          severity: "warning",
          code: "duplicate-int-prowess-skill",
          message: `Duplicate Intelligence Prowess skill "${sk}".`,
          field: "intProwessSkills",
        });
        continue;
      }
      if (tiedSkills.length >= intIncrements) {
        diagnostics.push({
          severity: "warning",
          code: "int-prowess-skills-over-budget",
          message: `Intelligence Prowess skill "${sk}" exceeds allowed count (${intIncrements} for +${prowessBonuses.int} Int).`,
          field: "intProwessSkills",
        });
        continue;
      }
      seenSkills.add(sk.toLowerCase());
      tiedSkills.push(sk);
    }
    unspentIntSkills = Math.max(0, intIncrements - tiedSkills.length);
  }

  const hasErrors = diagnostics.some((d) => d.severity === "error");

  return Object.freeze({
    enabled,
    mode: config.mode,
    scope: config.scope,
    preset: config.preset,
    tweaks: config.tweaks,
    actorKind,
    rawLevel,
    effectiveLevel,
    sharedMasterAttunement,
    tableRow,
    resistance: enabled && !sharedMasterAttunement ? tableRow.resistance : 0,
    deflection: enabled && !sharedMasterAttunement ? tableRow.deflection : 0,
    toughening: enabled && !sharedMasterAttunement ? tableRow.toughening : 0,
    armorAttunement: Object.freeze({
      enabled: weaponArmorAbpActive,
      mode: effectiveArmorMode,
      singleBonus: armorSingleBonus,
      splitBonus: armorSplitBonus,
      primaryBonus: armorPrimaryBonus,
      secondaryBonus: armorSecondaryBonus,
      primaryItemId: rawArmorSel?.primaryItemId ?? null,
      secondaryItemId: rawArmorSel?.secondaryItemId ?? null,
      attuneClothing: rawArmorSel?.attuneClothing === true,
      legendaryBonusSingle: legendaryArmorSingle,
      legendaryBonusSplit: legendaryArmorSplit,
      hasShieldmaster,
    }),
    weaponAttunement: Object.freeze({
      enabled: weaponArmorAbpActive,
      mode: effectiveWeaponMode,
      singleBonus: weaponSingleBonus,
      splitBonus: weaponSplitBonus,
      primaryBonus: weaponPrimaryBonus,
      secondaryBonus: weaponSecondaryBonus,
      primaryItemId: rawWeaponSel?.primaryItemId ?? null,
      secondaryItemId: rawWeaponSel?.secondaryItemId ?? null,
      weaponTypeGroup: rawWeaponSel?.weaponTypeGroup ?? null,
      naturalTypes: Object.freeze([...(rawWeaponSel?.naturalTypes ?? [])]),
      legendaryBonusSingle: legendaryWeaponSingle,
      legendaryBonusSplit: legendaryWeaponSplit,
      hasTwinWeapons,
    }),
    prowessBonuses: Object.freeze(prowessBonuses),
    inherentBonuses: Object.freeze(inherentBonuses),
    unspentSlots: Object.freeze({
      mentalProwess: unspentMental,
      physicalProwess: unspentPhysical,
      unifiedProwess: unspentUnified,
      legendaryGifts: unspentLegendary,
      intProwessSkills: unspentIntSkills,
    }),
    intProwessBonusRanksPerLevel,
    intProwessTiedSkills: Object.freeze(tiedSkills),
    activeLegendaryGifts: Object.freeze(activeLegendaryGifts),
    immunities: Object.freeze([...immunitiesSet]),
    pendingAttunement: selections.pendingAttunement ?? null,
    validation: Object.freeze({
      valid: !hasErrors,
      diagnostics: Object.freeze(diagnostics),
    }),
    original_book_verified: false,
  });
}

/**
 * Validate actor ABP selections deterministically, returning errors/warnings for
 * invalid, over-budget, or over-cap picks (e.g. after level-down or preset switch).
 */
export function validateActorAbpSelections(
  level: number,
  config: AbpRulesConfig,
  selections?: ActorAbpSelections | null,
  options?: { readonly actorKind?: AbpActorKind; readonly masterLevel?: number },
): AbpValidationResult {
  return evaluateCoreSelections(level, config, selections, options).validation;
}

/**
 * Evaluate the complete resolved ABP profile for an actor at a given level and config.
 */
export function evaluateAbpProfile(
  level: number,
  config: AbpRulesConfig,
  selections?: ActorAbpSelections | null,
  options?: { readonly actorKind?: AbpActorKind; readonly masterLevel?: number },
): AbpResolvedProfile {
  return evaluateCoreSelections(level, config, selections, options);
}

/* -------------------------------------------------------------------------- */
/*  Synthetic Rule Element Generation (Pipeline Stage 1)                      */
/* -------------------------------------------------------------------------- */

/**
 * Emit pure declarative FlatModifier rules for an actor's innate ABP bonuses
 * (Prowess, Legendary Ability, Resistance, Deflection, Toughening, and retroactive Int skill ranks).
 * Strictly returns `[]` when `profile.enabled === false`.
 */
export function buildAbpSyntheticRules(
  profile: AbpResolvedProfile,
  options?: { readonly actorLevel?: number },
): PF1RuleElementSource[] {
  if (!profile.enabled) return [];

  const rules: FlatModifierRule[] = [];
  const citation = CITE_ABP(156);

  // Stage 2D: Prowess (enhancement -> str..cha)
  for (let i = 0; i < ABILITY_KEYS.length; i += 1) {
    const ab = ABILITY_KEYS[i]!;
    const prowessVal = profile.prowessBonuses[ab];
    if (prowessVal > 0) {
      const poolLabel = MENTAL_ABILITIES.has(ab) ? "Mental Prowess" : "Physical Prowess";
      rules.push({
        key: "FlatModifier",
        id: `abp-prowess-${ab}`,
        selector: ab,
        value: prowessVal,
        bonusType: "enhancement",
        sourceTag: `abp:prowess:${ab}`,
        label: `ABP ${poolLabel} (${ab.toUpperCase()})`,
        citation,
      });
    }

    // Stage 2D: Legendary Ability (inherent -> str..cha, clamped at +5 by BonusLedger)
    const inherentVal = profile.inherentBonuses[ab];
    if (inherentVal > 0) {
      rules.push({
        key: "FlatModifier",
        id: `abp-legendary-ability-${ab}`,
        selector: ab,
        value: inherentVal,
        bonusType: "inherent",
        sourceTag: `abp:legendary-ability:${ab}`,
        label: `ABP Legendary Ability (${ab.toUpperCase()})`,
        citation: CITE_ABP(158),
      });
    }
  }

  // Stage 3: Resistance (resistance -> allsaves)
  if (profile.resistance > 0) {
    rules.push({
      key: "FlatModifier",
      id: "abp-resistance",
      selector: "allsaves",
      value: profile.resistance,
      bonusType: "resistance",
      sourceTag: "abp:resistance",
      label: `ABP Resistance (+${profile.resistance})`,
      citation,
    });
  }

  // Stage 3: Deflection (deflection -> ac; projects to Touch AC & CMD via RulesBonusLedger)
  if (profile.deflection > 0) {
    rules.push({
      key: "FlatModifier",
      id: "abp-deflection",
      selector: "ac",
      value: profile.deflection,
      bonusType: "deflection",
      sourceTag: "abp:deflection",
      label: `ABP Deflection (+${profile.deflection})`,
      citation,
    });
  }

  // Stage 3: Toughening (naturalArmorEnhancement -> ac; stacks with base naturalArmor, not Barkskin/Amulet)
  if (profile.toughening > 0) {
    rules.push({
      key: "FlatModifier",
      id: "abp-toughening",
      selector: "ac",
      value: profile.toughening,
      bonusType: "naturalArmorEnhancement",
      sourceTag: "abp:toughening",
      label: `ABP Toughening (+${profile.toughening})`,
      citation,
    });
  }

  // Retroactive Intelligence Prowess skill ranks
  const actorLevel = options?.actorLevel ?? profile.rawLevel;
  if (profile.intProwessBonusRanksPerLevel > 0 && actorLevel > 0) {
    const totalBonusRanks = profile.intProwessBonusRanksPerLevel * Math.max(1, Math.trunc(actorLevel));
    rules.push({
      key: "FlatModifier",
      id: "abp-int-prowess-skill-ranks",
      selector: "bonus-skill-ranks",
      value: totalBonusRanks,
      bonusType: "untyped",
      sourceTag: "abp:int-prowess-skill-ranks",
      label: "ABP Intelligence Prowess Skill Ranks",
      citation,
    });
  }

  return rules;
}

/* -------------------------------------------------------------------------- */
/*  Weapon & Armor Attunement Resolvers                                       */
/* -------------------------------------------------------------------------- */

function normalizeToken(val: string | null | undefined): string {
  return String(val ?? "").trim().toLowerCase().replace(/[\s_]+/g, "-");
}

function computeAttunementTaxAndFlat(
  rawAttunementBonus: number,
  rawItemEnhancement: number,
  specialEquiv: number,
  taxMode: AbpSpecialAbilityTaxMode,
  bigSixPolicy: AbpBigSixItemPolicy,
): {
  abpFlatEnhancement: number;
  effectiveEnhancement: number;
  specialAbilityTaxApplied: number;
  specialAbilitiesSuppressed: boolean;
  itemEnhancementSuppressed: boolean;
  remainingSpecialBudget: number;
} {
  const itemEnh = Math.max(0, Math.trunc(rawItemEnhancement));
  const itemEnhancementSuppressed =
    bigSixPolicy === "suppress_big_six_bonuses" && itemEnh > 0;
  const effectiveItemEnh = itemEnhancementSuppressed ? 0 : itemEnh;
  const spec = Math.max(0, Math.trunc(specialEquiv));

  if (rawAttunementBonus <= 0) {
    return {
      abpFlatEnhancement: 0,
      effectiveEnhancement: effectiveItemEnh,
      specialAbilityTaxApplied: 0,
      specialAbilitiesSuppressed: false,
      itemEnhancementSuppressed,
      remainingSpecialBudget: 0,
    };
  }

  if (taxMode === "raw_subtract") {
    if (spec > rawAttunementBonus) {
      return {
        abpFlatEnhancement: 0,
        effectiveEnhancement: effectiveItemEnh,
        specialAbilityTaxApplied: rawAttunementBonus,
        specialAbilitiesSuppressed: true,
        itemEnhancementSuppressed,
        remainingSpecialBudget: 0,
      };
    }
    const afterTax = Math.max(0, rawAttunementBonus - spec);
    const abpFlat = Math.min(5, afterTax);
    return {
      abpFlatEnhancement: abpFlat,
      effectiveEnhancement: Math.max(effectiveItemEnh, abpFlat),
      specialAbilityTaxApplied: spec,
      specialAbilitiesSuppressed: false,
      itemEnhancementSuppressed,
      remainingSpecialBudget: afterTax,
    };
  }

  // `separate_budget`: flat attunement bonus is decoupled from purchased special abilities
  const abpFlat = Math.min(5, rawAttunementBonus);
  return {
    abpFlatEnhancement: abpFlat,
    effectiveEnhancement: Math.max(effectiveItemEnh, abpFlat),
    specialAbilityTaxApplied: 0,
    specialAbilitiesSuppressed: false,
    itemEnhancementSuppressed,
    remainingSpecialBudget: Math.max(0, 10 - abpFlat - spec),
  };
}

/**
 * Resolve ABP Weapon Attunement (including natural attacks, unarmed strikes, TWF parity,
 * weapon type/group scope, unified scope, and special-ability tax) for a single strike/item.
 */
export function resolveWeaponAttunementForItem(
  profile: AbpResolvedProfile,
  item: AbpWeaponAttunementItemInput,
): AbpWeaponAttunementResolution {
  const rawItemEnh = Math.max(0, Math.trunc(item.itemEnhancement ?? 0));
  const specEquiv = Math.max(0, Math.trunc(item.specialAbilityEquiv ?? 0));

  if (!profile.enabled || !profile.weaponAttunement.enabled) {
    return Object.freeze({
      applies: false,
      slot: "none",
      rawAttunementBonus: 0,
      abpFlatEnhancement: 0,
      effectiveEnhancement: rawItemEnh,
      specialAbilityTaxApplied: 0,
      specialAbilitiesSuppressed: false,
      itemEnhancementSuppressed: false,
      remainingSpecialBudget: 0,
      label: null,
      reason: !profile.enabled ? "abp-disabled" : "weapon-armor-abp-disabled",
    });
  }

  const itemEnhancementSuppressed =
    profile.tweaks.bigSixItemPolicy === "suppress_big_six_bonuses" && rawItemEnh > 0;
  const fallbackEffectiveEnh = itemEnhancementSuppressed ? 0 : rawItemEnh;

  if (item.equipped === false && !item.isNaturalAttack && !item.isUnarmedStrike) {
    return Object.freeze({
      applies: false,
      slot: "none",
      rawAttunementBonus: 0,
      abpFlatEnhancement: 0,
      effectiveEnhancement: fallbackEffectiveEnh,
      specialAbilityTaxApplied: 0,
      specialAbilitiesSuppressed: false,
      itemEnhancementSuppressed,
      remainingSpecialBudget: 0,
      label: null,
      reason: "item-not-equipped",
    });
  }

  const wa = profile.weaponAttunement;
  const scope = profile.tweaks.weaponAttunementScope;
  const natMode = profile.tweaks.naturalAttackAttunement;
  const itemId = item.itemId ?? null;

  let applies = false;
  let slot: AbpWeaponAttunementResolution["slot"] = "none";
  let rawBonus = 0;
  let reason = "not-attuned";

  if (item.isNaturalAttack || item.isUnarmedStrike) {
    if (natMode === "all_wielded_and_natural") {
      applies = wa.singleBonus > 0;
      slot = "natural";
      rawBonus = profile.sharedMasterAttunement ? wa.primaryBonus : wa.singleBonus;
      reason = applies ? "natural-all-unified" : "attunement-bonus-zero";
    } else if (natMode === "mark_seifter_split") {
      const targetNat = normalizeToken(
        item.naturalAttackType ?? (item.isUnarmedStrike ? "unarmed" : item.name),
      );
      const attunedNats = wa.naturalTypes.map(normalizeToken).filter(Boolean);
      const matchIdx = targetNat ? attunedNats.indexOf(targetNat) : -1;
      if (matchIdx === 0) {
        const isSplit = attunedNats.length > 1 || wa.mode === "split";
        rawBonus = isSplit
          ? (wa.splitBonus > 0 ? wa.splitBonus : wa.singleBonus)
          : wa.primaryBonus;
        applies = rawBonus > 0;
        slot = "natural";
        reason = applies ? "natural-mark-seifter-primary" : "attunement-bonus-zero";
      } else if (matchIdx === 1 && wa.splitBonus > 0) {
        rawBonus = wa.splitBonus;
        applies = rawBonus > 0;
        slot = "natural";
        reason = applies ? "natural-mark-seifter-secondary" : "attunement-bonus-zero";
      } else if (item.isUnarmedStrike && itemId && itemId === wa.primaryItemId) {
        rawBonus = wa.primaryBonus;
        applies = rawBonus > 0;
        slot = "primary";
        reason = applies ? "unarmed-primary-item-id" : "attunement-bonus-zero";
      } else {
        reason = "natural-type-not-attuned";
      }
    } else {
      // `raw_none`: Unchained omits natural attacks; allow explicit itemId only for unarmed strike items
      if (item.isUnarmedStrike && !item.isNaturalAttack && itemId && itemId === wa.primaryItemId) {
        rawBonus = wa.primaryBonus;
        applies = rawBonus > 0;
        slot = "primary";
        reason = applies ? "unarmed-explicit-attuned" : "attunement-bonus-zero";
      } else {
        reason = "natural-attunement-raw-none";
      }
    }
  } else if (scope === "all_wielded_unified") {
    rawBonus = profile.sharedMasterAttunement ? wa.primaryBonus : wa.singleBonus;
    applies = rawBonus > 0;
    slot = "unified";
    reason = applies ? "weapon-all-wielded-unified" : "attunement-bonus-zero";
  } else if (scope === "weapon_type_group") {
    const selGroup = normalizeToken(wa.weaponTypeGroup);
    const itemType = normalizeToken(item.weaponType);
    const itemGroup = normalizeToken(item.weaponGroup);
    if (itemId && itemId === wa.primaryItemId) {
      rawBonus = wa.primaryBonus;
      applies = rawBonus > 0;
      slot = "primary";
      reason = applies ? "weapon-primary-attuned" : "attunement-bonus-zero";
    } else if (wa.mode === "split" && itemId && itemId === wa.secondaryItemId) {
      rawBonus = wa.secondaryBonus;
      applies = rawBonus > 0;
      slot = "secondary";
      reason = applies ? "weapon-secondary-attuned" : "attunement-bonus-zero";
    } else if (selGroup && (selGroup === itemType || selGroup === itemGroup)) {
      rawBonus = wa.primaryBonus;
      applies = rawBonus > 0;
      slot = "primary";
      reason = applies ? "weapon-type-group-match" : "attunement-bonus-zero";
    }
  } else if (scope === "twf_full_parity") {
    if (itemId && itemId === wa.primaryItemId) {
      rawBonus = wa.primaryBonus;
      applies = rawBonus > 0;
      slot = "primary";
      reason = applies ? "weapon-primary-attuned" : "attunement-bonus-zero";
    } else if (wa.splitBonus > 0 && itemId && itemId === wa.secondaryItemId) {
      rawBonus = wa.mode === "split" ? wa.secondaryBonus : wa.splitBonus;
      applies = rawBonus > 0;
      slot = "secondary";
      reason = applies ? "weapon-twf-full-parity" : "attunement-bonus-zero";
    } else if (
      profile.tweaks.reattunementTime === "instant_equipped"
      && !wa.primaryItemId
      && !wa.secondaryItemId
    ) {
      if (item.hand === "offhand" && wa.splitBonus > 0) {
        rawBonus = wa.splitBonus;
        applies = rawBonus > 0;
        slot = "secondary";
        reason = applies ? "weapon-instant-offhand-parity" : "attunement-bonus-zero";
      } else {
        rawBonus = wa.primaryBonus;
        applies = rawBonus > 0;
        slot = "primary";
        reason = applies ? "weapon-instant-primary" : "attunement-bonus-zero";
      }
    }
  } else {
    // `raw_single_or_split`
    if (itemId && itemId === wa.primaryItemId) {
      rawBonus = wa.primaryBonus;
      applies = rawBonus > 0;
      slot = "primary";
      reason = applies ? "weapon-primary-attuned" : "attunement-bonus-zero";
    } else if (wa.mode === "split" && itemId && itemId === wa.secondaryItemId) {
      rawBonus = wa.secondaryBonus;
      applies = rawBonus > 0;
      slot = "secondary";
      reason = applies ? "weapon-secondary-attuned" : "attunement-bonus-zero";
    } else if (
      profile.tweaks.reattunementTime === "instant_equipped"
      && !wa.primaryItemId
      && !wa.secondaryItemId
    ) {
      rawBonus = wa.primaryBonus;
      applies = rawBonus > 0;
      slot = "primary";
      reason = applies ? "weapon-instant-primary" : "attunement-bonus-zero";
    }
  }

  if (!applies) {
    return Object.freeze({
      applies: false,
      slot: "none",
      rawAttunementBonus: 0,
      abpFlatEnhancement: 0,
      effectiveEnhancement: fallbackEffectiveEnh,
      specialAbilityTaxApplied: 0,
      specialAbilitiesSuppressed: false,
      itemEnhancementSuppressed,
      remainingSpecialBudget: 0,
      label: null,
      reason,
    });
  }

  const math = computeAttunementTaxAndFlat(
    rawBonus,
    rawItemEnh,
    specEquiv,
    profile.tweaks.specialAbilityTaxMode,
    profile.tweaks.bigSixItemPolicy,
  );

  return Object.freeze({
    applies: true,
    slot,
    rawAttunementBonus: rawBonus,
    abpFlatEnhancement: math.abpFlatEnhancement,
    effectiveEnhancement: math.effectiveEnhancement,
    specialAbilityTaxApplied: math.specialAbilityTaxApplied,
    specialAbilitiesSuppressed: math.specialAbilitiesSuppressed,
    itemEnhancementSuppressed: math.itemEnhancementSuppressed,
    remainingSpecialBudget: math.remainingSpecialBudget,
    label: math.abpFlatEnhancement > 0
      ? `ABP Weapon Attunement (+${math.abpFlatEnhancement})`
      : "ABP Weapon Attunement (+0)",
    reason: math.specialAbilitiesSuppressed ? "special-abilities-exceed-attunement" : reason,
  });
}

/**
 * Resolve ABP Armor, Shield, or Unarmored Clothing Attunement for a single equipment slot.
 */
export function resolveArmorAttunementForSlot(
  profile: AbpResolvedProfile,
  slotInput: AbpArmorSlotInput,
): AbpArmorAttunementResolution {
  const rawItemEnh = Math.max(0, Math.trunc(slotInput.itemEnhancement ?? 0));
  const specEquiv = Math.max(0, Math.trunc(slotInput.specialAbilityEquiv ?? 0));

  if (!profile.enabled || !profile.armorAttunement.enabled) {
    return Object.freeze({
      applies: false,
      slot: "none",
      bonusType: null,
      rawAttunementBonus: 0,
      abpFlatEnhancement: 0,
      effectiveEnhancement: rawItemEnh,
      specialAbilityTaxApplied: 0,
      specialAbilitiesSuppressed: false,
      itemEnhancementSuppressed: false,
      meldedSuppressed: false,
      label: null,
      reason: !profile.enabled ? "abp-disabled" : "weapon-armor-abp-disabled",
    });
  }

  // Polymorph melded gear suppression (CRB pp. 212, 463)
  if (slotInput.melded === true) {
    const wildPreserved =
      slotInput.kind !== "clothing"
      && slotInput.respectsWild === true
      && slotInput.hasWildEnchant === true;
    if (!wildPreserved) {
      return Object.freeze({
        applies: false,
        slot: "none",
        bonusType: null,
        rawAttunementBonus: 0,
        abpFlatEnhancement: 0,
        effectiveEnhancement: 0,
        specialAbilityTaxApplied: 0,
        specialAbilitiesSuppressed: false,
        itemEnhancementSuppressed: false,
        meldedSuppressed: true,
        label: null,
        reason: "polymorph-melded-gear",
      });
    }
  }

  const aa = profile.armorAttunement;
  const itemEnhancementSuppressed =
    profile.tweaks.bigSixItemPolicy === "suppress_big_six_bonuses" && rawItemEnh > 0;
  const fallbackEffectiveEnh = itemEnhancementSuppressed ? 0 : rawItemEnh;

  // Clothing / Unarmored Attunement
  if (slotInput.kind === "clothing") {
    if (!aa.attuneClothing) {
      return Object.freeze({
        applies: false,
        slot: "none",
        bonusType: null,
        rawAttunementBonus: 0,
        abpFlatEnhancement: 0,
        effectiveEnhancement: 0,
        specialAbilityTaxApplied: 0,
        specialAbilitiesSuppressed: false,
        itemEnhancementSuppressed: false,
        meldedSuppressed: false,
        label: null,
        reason: "clothing-not-attuned",
      });
    }
    if (slotInput.isUnarmored === false) {
      return Object.freeze({
        applies: false,
        slot: "none",
        bonusType: null,
        rawAttunementBonus: 0,
        abpFlatEnhancement: 0,
        effectiveEnhancement: 0,
        specialAbilityTaxApplied: 0,
        specialAbilitiesSuppressed: false,
        itemEnhancementSuppressed: false,
        meldedSuppressed: false,
        label: null,
        reason: "wearing-physical-armor",
      });
    }

    const rawBonus = aa.primaryBonus;
    if (rawBonus <= 0) {
      return Object.freeze({
        applies: false,
        slot: "none",
        bonusType: null,
        rawAttunementBonus: 0,
        abpFlatEnhancement: 0,
        effectiveEnhancement: 0,
        specialAbilityTaxApplied: 0,
        specialAbilitiesSuppressed: false,
        itemEnhancementSuppressed: false,
        meldedSuppressed: false,
        label: null,
        reason: "attunement-bonus-zero",
      });
    }

    const bonusType: "armor" | "armorEnhancement" =
      profile.tweaks.unarmoredArmorAttunement === "stacks_with_mage_armor"
        ? "armorEnhancement"
        : "armor";
    const abpFlat = Math.min(5, rawBonus);
    return Object.freeze({
      applies: true,
      slot: "clothing",
      bonusType,
      rawAttunementBonus: rawBonus,
      abpFlatEnhancement: abpFlat,
      effectiveEnhancement: abpFlat,
      specialAbilityTaxApplied: 0,
      specialAbilitiesSuppressed: false,
      itemEnhancementSuppressed: false,
      meldedSuppressed: false,
      label: `ABP Armor Attunement (Clothing +${abpFlat})`,
      reason: bonusType === "armorEnhancement" ? "clothing-stacks-with-mage-armor" : "clothing-raw-armor",
    });
  }

  // Physical armor or shield
  const bonusType: "armorEnhancement" | "shieldEnhancement" =
    slotInput.kind === "armor" ? "armorEnhancement" : "shieldEnhancement";

  if (slotInput.equipped === false) {
    return Object.freeze({
      applies: false,
      slot: "none",
      bonusType,
      rawAttunementBonus: 0,
      abpFlatEnhancement: 0,
      effectiveEnhancement: fallbackEffectiveEnh,
      specialAbilityTaxApplied: 0,
      specialAbilitiesSuppressed: false,
      itemEnhancementSuppressed,
      meldedSuppressed: false,
      label: null,
      reason: "item-not-equipped",
    });
  }

  const itemId = slotInput.itemId ?? null;
  let matchedSlot: "primary" | "secondary" | "none" = "none";
  let rawBonus = 0;
  let reason = "not-attuned";

  if (itemId && itemId === aa.primaryItemId) {
    matchedSlot = "primary";
    rawBonus = aa.primaryBonus;
    reason = "armor-primary-attuned";
  } else if (aa.mode === "split" && itemId && itemId === aa.secondaryItemId) {
    matchedSlot = "secondary";
    rawBonus = aa.secondaryBonus;
    reason =
      profile.tweaks.armorShieldAttunementScope === "shield_full_parity"
        ? "shield-full-parity"
        : "armor-secondary-attuned";
  } else if (
    profile.tweaks.armorShieldAttunementScope === "shield_full_parity"
    && slotInput.kind === "shield"
    && aa.splitBonus > 0
    && itemId
    && itemId === aa.secondaryItemId
  ) {
    // Allow shield_full_parity to work smoothly even if actor hasn't flipped mode from "single" to "split" yet
    matchedSlot = "secondary";
    rawBonus = aa.splitBonus;
    reason = "shield-full-parity";
  } else if (
    profile.tweaks.reattunementTime === "instant_equipped"
    && !aa.primaryItemId
    && !aa.secondaryItemId
    && !aa.attuneClothing
  ) {
    if (slotInput.kind === "armor") {
      matchedSlot = "primary";
      rawBonus = aa.primaryBonus;
      reason = "armor-instant-equipped";
    } else if (slotInput.kind === "shield") {
      if (slotInput.hasEquippedArmor === false) {
        matchedSlot = "primary";
        rawBonus = aa.primaryBonus;
        reason = "shield-instant-primary";
      } else if (
        (aa.mode === "split" || profile.tweaks.armorShieldAttunementScope === "shield_full_parity")
        && aa.splitBonus > 0
      ) {
        matchedSlot = "secondary";
        rawBonus = aa.splitBonus;
        reason = "shield-instant-secondary";
      }
    }
  }

  if (matchedSlot === "none" || rawBonus <= 0) {
    return Object.freeze({
      applies: false,
      slot: "none",
      bonusType,
      rawAttunementBonus: 0,
      abpFlatEnhancement: 0,
      effectiveEnhancement: fallbackEffectiveEnh,
      specialAbilityTaxApplied: 0,
      specialAbilitiesSuppressed: false,
      itemEnhancementSuppressed,
      meldedSuppressed: false,
      label: null,
      reason: matchedSlot === "none" ? reason : "attunement-bonus-zero",
    });
  }

  const math = computeAttunementTaxAndFlat(
    rawBonus,
    rawItemEnh,
    specEquiv,
    profile.tweaks.specialAbilityTaxMode,
    profile.tweaks.bigSixItemPolicy,
  );

  const slotLabel = slotInput.kind === "shield" ? "Shield" : "Armor";
  return Object.freeze({
    applies: true,
    slot: matchedSlot,
    bonusType,
    rawAttunementBonus: rawBonus,
    abpFlatEnhancement: math.abpFlatEnhancement,
    effectiveEnhancement: math.effectiveEnhancement,
    specialAbilityTaxApplied: math.specialAbilityTaxApplied,
    specialAbilitiesSuppressed: math.specialAbilitiesSuppressed,
    itemEnhancementSuppressed: math.itemEnhancementSuppressed,
    meldedSuppressed: false,
    label: math.abpFlatEnhancement > 0
      ? `ABP ${slotLabel} Attunement (+${math.abpFlatEnhancement})`
      : `ABP ${slotLabel} Attunement (+0)`,
    reason: math.specialAbilitiesSuppressed ? "special-abilities-exceed-attunement" : reason,
  });
}

/* -------------------------------------------------------------------------- */
/*  WBL & Hybrid Magic Item Discount Math                                     */
/* -------------------------------------------------------------------------- */

/**
 * Compute target Wealth by Level (gp) under ABP:
 * - `disabled`: 100% CRB Table 12-4 WBL
 * - `standard` + `no_weapon_armor_abp` (`big_four_only`): 75% WBL
 * - `standard` (default): 50% WBL (Unchained Table 5-3)
 * - `no_magic_items`: 0 gp (0%)
 */
export function computeAbpWblGp(level: number, config: AbpRulesConfig): number {
  const norm = normalizeAbpConfig(config);
  const clampedLevel = Math.min(20, Math.max(1, Math.trunc(Number.isFinite(level) ? level : 1)));
  const crbWbl = CRB_WBL_GP_BY_LEVEL[clampedLevel] ?? 0;

  if (norm.mode === "disabled") return crbWbl;
  if (norm.mode === "no_magic_items") return 0;
  if (norm.tweaks.specialAbilityTaxMode === "no_weapon_armor_abp") {
    return Math.round(crbWbl * 0.75);
  }
  return Math.round(crbWbl * 0.5);
}

/**
 * Strip Big Six flat-bonus component pricing from hybrid wondrous items (Unchained p. 159),
 * such as Belt of Dwarvenkind or Headband of Ponderous Recollection, while preserving unique effects.
 */
export function computeHybridItemAbpDiscountGp(
  input: AbpHybridItemDiscountInput,
): AbpHybridItemDiscountResult {
  const basePriceGp = Math.max(0, Number.isFinite(input.basePriceGp) ? input.basePriceGp : 0);
  const norm = normalizeAbpConfig(input.config);

  if (norm.mode === "disabled") {
    return Object.freeze({
      basePriceGp,
      discountGp: 0,
      discountedPriceGp: basePriceGp,
      strippedComponents: Object.freeze([]),
      original_book_verified: false,
    });
  }

  let rawDiscount = 0;
  const strippedComponents: string[] = [];

  const res = Math.max(0, Math.trunc(input.resistanceBonus ?? 0));
  if (res > 0) {
    rawDiscount += res * res * 1_000;
    strippedComponents.push(`resistance +${res}`);
  }

  const def = Math.max(0, Math.trunc(input.deflectionBonus ?? 0));
  if (def > 0) {
    rawDiscount += def * def * 2_000;
    strippedComponents.push(`deflection +${def}`);
  }

  const nac = Math.max(0, Math.trunc(input.naturalArmorEnhancementBonus ?? 0));
  if (nac > 0) {
    rawDiscount += nac * nac * 2_000;
    strippedComponents.push(`naturalArmorEnhancement +${nac}`);
  }

  if (input.abilityEnhancementBonuses) {
    const statBonuses: Array<{ ab: AbilityKey; val: number }> = [];
    for (const ab of ABILITY_KEYS) {
      const v = Math.max(0, Math.trunc(input.abilityEnhancementBonuses[ab] ?? 0));
      if (v > 0) statBonuses.push({ ab, val: v });
    }
    // Sort descending so highest ability bonus is priced at 1.0x and additional stats at 1.5x (CRB p. 550)
    statBonuses.sort((a, b) => b.val - a.val);
    for (let i = 0; i < statBonuses.length; i += 1) {
      const { ab, val } = statBonuses[i]!;
      const mult = i === 0 ? 1_000 : 1_500;
      rawDiscount += val * val * mult;
      strippedComponents.push(`${ab} enhancement +${val}`);
    }
  }

  if (norm.tweaks.specialAbilityTaxMode !== "no_weapon_armor_abp") {
    const wEnh = Math.max(0, Math.trunc(input.weaponEnhancementBonus ?? 0));
    if (wEnh > 0) {
      rawDiscount += wEnh * wEnh * 2_000;
      strippedComponents.push(`weapon enhancement +${wEnh}`);
    }
    const aEnh = Math.max(0, Math.trunc(input.armorEnhancementBonus ?? 0));
    if (aEnh > 0) {
      rawDiscount += aEnh * aEnh * 1_000;
      strippedComponents.push(`armor/shield enhancement +${aEnh}`);
    }
  }

  const scaledDiscount = input.bigSixIsSecondaryPower ? Math.round(rawDiscount * 1.5) : rawDiscount;
  const discountGp = Math.min(basePriceGp, Math.max(0, scaledDiscount));
  const discountedPriceGp = Math.max(0, Math.round(basePriceGp - discountGp));

  return Object.freeze({
    basePriceGp,
    discountGp,
    discountedPriceGp,
    strippedComponents: Object.freeze(strippedComponents),
    original_book_verified: false,
  });
}

/* -------------------------------------------------------------------------- */
/*  Big Six Item Detection (Suppression, Import Alerts, Audit, UE Loot)       */
/* -------------------------------------------------------------------------- */

const BIG_SIX_NAME_PATTERNS: readonly {
  readonly regex: RegExp;
  readonly category: AbpBigSixCategory;
  readonly pureByDefault: boolean;
}[] = Object.freeze([
  { regex: /\bcloak\s+of\s+resistance\b/i, category: "cloak_of_resistance", pureByDefault: true },
  { regex: /\bring\s+of\s+protection\b/i, category: "ring_of_protection", pureByDefault: true },
  { regex: /\bamulet\s+of\s+natural\s+armor\b/i, category: "amulet_of_natural_armor", pureByDefault: true },
  {
    regex: /\bbelt\s+of\s+(giant\s+strength|incredible\s+dexterity|mighty\s+constitution|physical\s+might|physical\s+perfection)\b/i,
    category: "ability_belt",
    pureByDefault: true,
  },
  {
    regex: /\bheadband\s+of\s+(vast\s+intelligence|inspired\s+wisdom|alluring\s+charisma|mental\s+prowess|mental\s+superiority)\b/i,
    category: "ability_headband",
    pureByDefault: true,
  },
]);

function classifyFlatModifierAsBigSix(
  rule: FlatModifierRule,
  includeWeaponArmorEnhancements: boolean,
): AbpBigSixCategory | null {
  if (typeof rule.value === "number" && rule.value <= 0) return null;
  const selectors = (Array.isArray(rule.selector) ? rule.selector : [rule.selector]).map((s) =>
    s.trim().toLowerCase(),
  );
  const bt = rule.bonusType;

  if (
    bt === "resistance"
    && selectors.some(
      (s) => s === "allsaves" || s === "all-saves" || s === "all_saves" || s === "saves",
    )
  ) {
    return "cloak_of_resistance";
  }

  if (bt === "deflection" && selectors.some((s) => s === "ac" || s === "ac-normal")) {
    return "ring_of_protection";
  }

  if (bt === "naturalArmorEnhancement" && selectors.some((s) => s === "ac" || s === "ac-normal")) {
    return "amulet_of_natural_armor";
  }

  if (bt === "enhancement") {
    const hitsPhysical = selectors.some((s) => PHYSICAL_ABILITIES.has(s as AbilityKey));
    const hitsMental = selectors.some((s) => MENTAL_ABILITIES.has(s as AbilityKey));
    if (hitsPhysical && !hitsMental) return "ability_belt";
    if (hitsMental && !hitsPhysical) return "ability_headband";
    if (hitsPhysical && hitsMental) return "ability_belt";
  }

  if (includeWeaponArmorEnhancements) {
    if (bt === "armorEnhancement" && selectors.some((s) => s === "ac" || s === "ac-normal")) {
      return "magic_armor_enhancement";
    }
    if (bt === "shieldEnhancement" && selectors.some((s) => s === "ac" || s === "ac-normal")) {
      return "magic_shield_enhancement";
    }
    if (
      bt === "enhancement"
      && selectors.some((s) => s === "attack" || s === "damage" || s === "melee-attack" || s === "ranged-attack")
    ) {
      return "magic_weapon_enhancement";
    }
  }

  return null;
}

/**
 * Inspect an item (rules, enhancement fields, and name/tag) to determine if it grants
 * Big Six flat bonuses, whether it is a pure Big Six item vs hybrid item, and which
 * individual rule indices/IDs should be suppressed under `suppress_big_six_bonuses`.
 */
export function isBigSixBonusItem(item: AbpBigSixCheckInput): AbpBigSixCheckResult {
  const includeWeaponArmor = item.includeWeaponArmorEnhancements !== false;
  const itemType = String(item.type ?? "").trim().toLowerCase();

  // Never classify spells, buffs, feats, class features, or synthetic ABP rules as Big Six items.
  if (
    itemType === "spell"
    || itemType === "buff"
    || itemType === "feat"
    || itemType === "class"
    || itemType === "race"
  ) {
    return Object.freeze({
      isBigSix: false,
      isPureBigSix: false,
      categories: Object.freeze([]),
      suppressedRuleIndices: Object.freeze([]),
      suppressedRuleIds: Object.freeze([]),
    });
  }

  const categories = new Set<AbpBigSixCategory>();
  const suppressedRuleIndices: number[] = [];
  const suppressedRuleIds: string[] = [];
  let hasNonBigSixRule = false;

  const rules = item.rules ?? [];
  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]!;
    if (rule.ignored) continue;
    if (rule.sourceTag?.startsWith("abp:")) continue;
    if (rule.key === "FlatModifier") {
      const cat = classifyFlatModifierAsBigSix(rule, includeWeaponArmor);
      if (cat) {
        categories.add(cat);
        suppressedRuleIndices.push(i);
        if (rule.id) suppressedRuleIds.push(rule.id);
        continue;
      }
    }
    hasNonBigSixRule = true;
  }

  // Equipment enhancement fields (weapons, armor, shields)
  if (includeWeaponArmor) {
    if (item.kind === "weapon" && typeof item.enh === "number" && item.enh > 0) {
      categories.add("magic_weapon_enhancement");
    }
    if (item.kind === "armor" && typeof item.enhAC === "number" && item.enhAC > 0) {
      categories.add("magic_armor_enhancement");
    }
    if (item.kind === "shield" && typeof item.enhAC === "number" && item.enhAC > 0) {
      categories.add("magic_shield_enhancement");
    }
  }

  // Name/tag fallback for legacy imported items or UE loot tables without structured rules
  const nameProbe = `${item.name ?? ""} ${item.tag ?? ""}`;
  let matchedPureName = false;
  for (let i = 0; i < BIG_SIX_NAME_PATTERNS.length; i += 1) {
    const pat = BIG_SIX_NAME_PATTERNS[i]!;
    if (pat.regex.test(nameProbe)) {
      categories.add(pat.category);
      if (pat.pureByDefault) matchedPureName = true;
    }
  }

  const isBigSix = categories.size > 0;
  const isPureBigSix =
    isBigSix
    && !hasNonBigSixRule
    && (suppressedRuleIndices.length > 0 || matchedPureName)
    && !categories.has("magic_weapon_enhancement")
    && !categories.has("magic_armor_enhancement")
    && !categories.has("magic_shield_enhancement");

  return Object.freeze({
    isBigSix,
    isPureBigSix,
    categories: Object.freeze([...categories]),
    suppressedRuleIndices: Object.freeze(suppressedRuleIndices),
    suppressedRuleIds: Object.freeze(suppressedRuleIds),
  });
}
