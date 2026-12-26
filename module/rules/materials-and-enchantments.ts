/**
 * PF1e-Next Special Materials & Weapon/Armor/Shield Enchantments Algebraic Engine.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 * Provenance: original_book_verified: false (mirrors module/registry/materials.mjs,
 * CRB pp. 154, 462–469, UE pp. 116–142, and formal/PF1e/FeatSchedule.lean:220-250).
 *
 * ACP Sign Convention:
 *   `baseAcp` and `effectiveAcp` are NON-NEGATIVE PF1e penalty magnitudes (`>= 0`),
 *   matching Foundry YAML `system.armor.acp` (e.g., Full Plate = `6`, Chain Shirt = `2`).
 *   `signedAcp` is provided as `-effectiveAcp` (e.g., `-6`, `-2`) for sheet/roll display.
 *   Negative `baseAcp` inputs throw a RangeError so sign mistakes fail loudly.
 */

import {
  computeAbpWblGp,
  computeHybridItemAbpDiscountGp,
  type AbpHybridItemDiscountInput,
  type AbpHybridItemDiscountResult,
  type AbpMode,
  type AbpTweaksConfig,
} from "./abp-engine";

export {
  computeAbpWblGp,
  computeHybridItemAbpDiscountGp,
  type AbpHybridItemDiscountInput,
  type AbpHybridItemDiscountResult,
};

export type ArmorCategory = "light" | "medium" | "heavy";
export type EquipmentKind = "weapon" | "armor" | "shield";
export type MaterialCategory = "base" | "special" | "addon" | "primitive";
export type EnchantmentRoleCategory =
  | "elemental"
  | "alignment"
  | "combat-crit"
  | "defense-saves"
  | "utility";
export type AuraStrength = "none" | "faint" | "moderate" | "strong" | "overwhelming";
export type AuraSchoolCode = "abj" | "con" | "div" | "enc" | "evo" | "ill" | "nec" | "trs" | "uni";

export type CanonicalMaterialId =
  | "steel"
  | "iron"
  | "wood"
  | "leather"
  | "cloth"
  | "bone"
  | "bronze"
  | "obsidian"
  | "stone"
  | "mithral"
  | "adamantine"
  | "coldIron"
  | "alchemicalSilver"
  | "darkwood"
  | "darkleafCloth"
  | "dragonhide"
  | "abysium"
  | "angelSkin"
  | "bloodCrystal"
  | "elysianBronze"
  | "glaucite"
  | "greenwood"
  | "horacalcum"
  | "inubrix"
  | "livingSteel"
  | "nexavaranSteel"
  | "noqual"
  | "siccatite"
  | "silversheen"
  | "singingSteel"
  | "sunsilver"
  | "viridium"
  | "voidglass"
  | "wyroot"
  | "magic"
  | "epic";

export interface SpecialMaterialDef {
  readonly id: CanonicalMaterialId;
  readonly name: string;
  readonly category: MaterialCategory;
  readonly treatedAs: CanonicalMaterialId | null;
  readonly baseMaterials: readonly string[];
  readonly hardness: number;
  readonly hpPerInch: number | null;
  readonly masterworkIncluded: boolean;
  readonly isNonMetal: boolean;
  readonly isAddon: boolean;
  readonly incompatibleWith: readonly CanonicalMaterialId[];
  /** Non-negative reduction applied to PF1e armor ACP magnitude (min 0). */
  readonly armorAcpReduction: number;
  readonly armorMaxDexBonus: number;
  /** Signed delta applied to ASF % (negative lowers ASF, e.g. -10; positive raises, e.g. +20). */
  readonly armorAsfDelta: number;
  /** Non-negative reduction applied to PF1e shield ACP magnitude (min 0). */
  readonly shieldAcpReduction: number;
  readonly shieldMaxDexBonus: number;
  readonly shieldAsfDelta: number;
  readonly weightMultiplier: number;
  /** Steps armor category down 1 step for movement/class features (never proficiency!). */
  readonly reducesMovementCategory: boolean;
  /** Grants DR N/- when crafted into armor (light/medium/heavy). */
  readonly armorDrByCategory: Readonly<Record<ArmorCategory, number>> | null;
  /** DR bypass trait granted on melee weapons / ammunition (never ranged launchers for adamantine). */
  readonly weaponDrBypassTrait: string | null;
  /** True if launcher itself never transmits material DR bypass to non-material ammunition. */
  readonly launcherDoesNotConferDrBypass: boolean;
  /** Damage penalty applied ONLY to slashing/piercing weapons (e.g., -1 for alchemicalSilver). */
  readonly slashingPiercingDamagePenalty: number;
  /** Ignores object hardness strictly below this threshold (e.g., 20 for adamantine). */
  readonly ignoresHardnessBelow: number | null;
  /** One-time gp surcharge when first enchanting a weapon (e.g., 2000 gp for coldIron). */
  readonly weaponEnchantmentSurchargeGp: number;
  /** Mundane armor cost add-on by armor category (e.g., mithral +1k/+4k/+9k, adamantine +5k/+10k/+15k). */
  readonly armorCostGpByCategory?: Readonly<Record<ArmorCategory, number>> | null;
  /** Mundane shield flat cost add-on (e.g., mithral +1k, darkwood +150 built-in mwk). */
  readonly shieldCostGp?: number;
  /** Mundane flat weapon cost add-on (e.g., adamantine +3k, alchemicalSilver default +90). */
  readonly weaponFlatCostGp?: number;
  /** Mundane weapon cost add-on keyed by weapon handedness (e.g., alchemicalSilver +20/+90/+180). */
  readonly weaponCostGpByHandedness?: Readonly<Record<"light" | "1h" | "2h", number>> | null;
  /** Mundane per-pound cost add-on for weapons (e.g., mithral +500 gp/lb, darkwood +10 gp/lb). */
  readonly weaponCostPerLbGp?: number;
  /** Mundane per-pound cost add-on for armor (e.g., darkwood +10 gp/lb). */
  readonly armorCostPerLbGp?: number;
  /** Mundane per-pound cost add-on for shields (e.g., darkwood +10 gp/lb). */
  readonly shieldCostPerLbGp?: number;
  /** Base weapon price multiplier (e.g., coldIron 2x base weapon price). */
  readonly weaponBasePriceMultiplier?: number;
  /** Base armor/shield price multiplier (e.g., coldIron 2x, glaucite 3x). */
  readonly armorBasePriceMultiplier?: number;
  /** True when armor/shield costs double the masterwork price (e.g., dragonhide CRB p. 154). */
  readonly doublesMasterworkArmorPrice?: boolean;
  readonly allowed: {
    readonly weapon: boolean;
    readonly ammo: boolean;
    readonly armor: boolean;
    readonly shield: boolean;
  };
  readonly original_book_verified: false;
}

export const SPECIAL_MATERIALS: Readonly<Record<CanonicalMaterialId, SpecialMaterialDef>> = Object.freeze({
  steel: {
    id: "steel",
    name: "Steel",
    category: "base",
    treatedAs: null,
    baseMaterials: [],
    hardness: 10,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  iron: {
    id: "iron",
    name: "Iron",
    category: "base",
    treatedAs: "steel",
    baseMaterials: [],
    hardness: 10,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  wood: {
    id: "wood",
    name: "Wood",
    category: "base",
    treatedAs: null,
    baseMaterials: [],
    hardness: 5,
    hpPerInch: 10,
    masterworkIncluded: false,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  leather: {
    id: "leather",
    name: "Leather",
    category: "base",
    treatedAs: null,
    baseMaterials: [],
    hardness: 2,
    hpPerInch: 5,
    masterworkIncluded: false,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    allowed: { weapon: false, ammo: false, armor: true, shield: false },
    original_book_verified: false,
  },
  cloth: {
    id: "cloth",
    name: "Cloth",
    category: "base",
    treatedAs: null,
    baseMaterials: [],
    hardness: 0,
    hpPerInch: 2,
    masterworkIncluded: false,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    allowed: { weapon: false, ammo: false, armor: true, shield: false },
    original_book_verified: false,
  },
  bone: {
    id: "bone",
    name: "Bone",
    category: "primitive",
    treatedAs: null,
    baseMaterials: [],
    hardness: 5,
    hpPerInch: null,
    masterworkIncluded: false,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  bronze: {
    id: "bronze",
    name: "Bronze",
    category: "primitive",
    treatedAs: null,
    baseMaterials: [],
    hardness: 9,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  obsidian: {
    id: "obsidian",
    name: "Obsidian",
    category: "primitive",
    treatedAs: null,
    baseMaterials: [],
    hardness: 5,
    hpPerInch: null,
    masterworkIncluded: false,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 0.75,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    weaponBasePriceMultiplier: 0.5,
    allowed: { weapon: true, ammo: true, armor: false, shield: false },
    original_book_verified: false,
  },
  stone: {
    id: "stone",
    name: "Stone",
    category: "primitive",
    treatedAs: null,
    baseMaterials: [],
    hardness: 5,
    hpPerInch: null,
    masterworkIncluded: false,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 0.75,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    weaponBasePriceMultiplier: 0.25,
    armorBasePriceMultiplier: 0.25,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  mithral: {
    id: "mithral",
    name: "Mithral",
    category: "special",
    treatedAs: "alchemicalSilver",
    baseMaterials: ["steel"],
    hardness: 15,
    hpPerInch: 30,
    masterworkIncluded: true,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: ["alchemicalSilver"],
    armorAcpReduction: 3,
    armorMaxDexBonus: 2,
    armorAsfDelta: -10,
    shieldAcpReduction: 3,
    shieldMaxDexBonus: 2,
    shieldAsfDelta: -10,
    weightMultiplier: 0.5,
    reducesMovementCategory: true,
    armorDrByCategory: null,
    weaponDrBypassTrait: "alchemicalSilver",
    launcherDoesNotConferDrBypass: true,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 1000, medium: 4000, heavy: 9000 },
    shieldCostGp: 1000,
    weaponCostPerLbGp: 500,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  adamantine: {
    id: "adamantine",
    name: "Adamantine",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 20,
    hpPerInch: 40,
    masterworkIncluded: true,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: ["alchemicalSilver"],
    armorAcpReduction: 1,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 1,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: { light: 1, medium: 2, heavy: 3 },
    weaponDrBypassTrait: "adamantine",
    launcherDoesNotConferDrBypass: true,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: 20,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 5000, medium: 10000, heavy: 15000 },
    weaponFlatCostGp: 3000,
    allowed: { weapon: true, ammo: true, armor: true, shield: false },
    original_book_verified: false,
  },
  coldIron: {
    id: "coldIron",
    name: "Cold Iron",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 10,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: ["alchemicalSilver"],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: "coldIron",
    launcherDoesNotConferDrBypass: true,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 2000,
    weaponBasePriceMultiplier: 2,
    armorBasePriceMultiplier: 2,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  alchemicalSilver: {
    id: "alchemicalSilver",
    name: "Alchemical Silver",
    category: "addon",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 8,
    hpPerInch: 10,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: true,
    incompatibleWith: ["adamantine", "coldIron", "mithral", "nexavaranSteel", "silversheen", "sunsilver"],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: "alchemicalSilver",
    launcherDoesNotConferDrBypass: true,
    slashingPiercingDamagePenalty: -1,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    weaponFlatCostGp: 90,
    weaponCostGpByHandedness: { light: 20, "1h": 90, "2h": 180 },
    allowed: { weapon: true, ammo: true, armor: false, shield: false },
    original_book_verified: false,
  },
  darkwood: {
    id: "darkwood",
    name: "Darkwood",
    category: "special",
    treatedAs: null,
    baseMaterials: ["wood"],
    hardness: 5,
    hpPerInch: 10,
    masterworkIncluded: true,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 1,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 2,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 0.5,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 150, medium: 150, heavy: 150 },
    shieldCostGp: 150,
    weaponFlatCostGp: 300,
    weaponCostPerLbGp: 10,
    armorCostPerLbGp: 10,
    shieldCostPerLbGp: 10,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  darkleafCloth: {
    id: "darkleafCloth",
    name: "Darkleaf Cloth",
    category: "special",
    treatedAs: null,
    baseMaterials: ["leather", "cloth"],
    hardness: 10,
    hpPerInch: 20,
    masterworkIncluded: true,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 3,
    armorMaxDexBonus: 2,
    armorAsfDelta: -10,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 0.5,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 750, medium: 1500, heavy: 0 },
    allowed: { weapon: false, ammo: false, armor: true, shield: false },
    original_book_verified: false,
  },
  dragonhide: {
    id: "dragonhide",
    name: "Dragonhide",
    category: "special",
    treatedAs: null,
    baseMaterials: ["leather"],
    hardness: 10,
    hpPerInch: 10,
    masterworkIncluded: true,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 1,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 1,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorBasePriceMultiplier: 2,
    doublesMasterworkArmorPrice: true,
    allowed: { weapon: false, ammo: false, armor: true, shield: true },
    original_book_verified: false,
  },
  abysium: {
    id: "abysium",
    name: "Abysium",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 10,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  angelSkin: {
    id: "angelSkin",
    name: "Angelskin",
    category: "special",
    treatedAs: null,
    baseMaterials: ["leather"],
    hardness: 5,
    hpPerInch: 5,
    masterworkIncluded: true,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 1,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 1000, medium: 2000, heavy: 0 },
    allowed: { weapon: false, ammo: false, armor: true, shield: false },
    original_book_verified: false,
  },
  bloodCrystal: {
    id: "bloodCrystal",
    name: "Blood Crystal",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 10,
    hpPerInch: 10,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    weaponFlatCostGp: 1500,
    allowed: { weapon: true, ammo: true, armor: false, shield: false },
    original_book_verified: false,
  },
  elysianBronze: {
    id: "elysianBronze",
    name: "Elysian Bronze",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 10,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 1000, medium: 2000, heavy: 3000 },
    weaponFlatCostGp: 1000,
    allowed: { weapon: true, ammo: true, armor: true, shield: false },
    original_book_verified: false,
  },
  glaucite: {
    id: "glaucite",
    name: "Glaucite",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 15,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1.5,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    weaponBasePriceMultiplier: 3,
    armorBasePriceMultiplier: 3,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  greenwood: {
    id: "greenwood",
    name: "Greenwood",
    category: "special",
    treatedAs: null,
    baseMaterials: ["wood"],
    hardness: 5,
    hpPerInch: 10,
    masterworkIncluded: true,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 1,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 1,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 150, medium: 150, heavy: 150 },
    shieldCostGp: 150,
    weaponFlatCostGp: 300,
    weaponCostPerLbGp: 50,
    armorCostPerLbGp: 50,
    shieldCostPerLbGp: 50,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  horacalcum: {
    id: "horacalcum",
    name: "Horacalcum",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 15,
    hpPerInch: 30,
    masterworkIncluded: true,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 1,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 1,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 10000, medium: 30000, heavy: 60000 },
    weaponFlatCostGp: 6000,
    allowed: { weapon: true, ammo: true, armor: true, shield: false },
    original_book_verified: false,
  },
  inubrix: {
    id: "inubrix",
    name: "Inubrix",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 5,
    hpPerInch: 10,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    weaponFlatCostGp: 5000,
    allowed: { weapon: true, ammo: true, armor: false, shield: false },
    original_book_verified: false,
  },
  livingSteel: {
    id: "livingSteel",
    name: "Living Steel",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 15,
    hpPerInch: 35,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 500, medium: 1000, heavy: 1500 },
    shieldCostGp: 100,
    weaponFlatCostGp: 500,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  nexavaranSteel: {
    id: "nexavaranSteel",
    name: "Nexavaran Steel",
    category: "special",
    treatedAs: "coldIron",
    baseMaterials: ["steel"],
    hardness: 10,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: ["alchemicalSilver"],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: "coldIron",
    launcherDoesNotConferDrBypass: true,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 3000,
    weaponBasePriceMultiplier: 1.5,
    armorBasePriceMultiplier: 1.5,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  noqual: {
    id: "noqual",
    name: "Noqual",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 10,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    // In Foundry PF1e materials.mjs:939-948, Noqual reduces ACP magnitude by 3, grants +2 max Dex, adds +20% ASF, and steps armor category down 1 step for movement/class features (never proficiency).
    armorAcpReduction: 3,
    armorMaxDexBonus: 2,
    armorAsfDelta: 20,
    shieldAcpReduction: 3,
    shieldMaxDexBonus: 2,
    shieldAsfDelta: 20,
    weightMultiplier: 0.5,
    reducesMovementCategory: true,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 4000, medium: 8000, heavy: 12000 },
    shieldCostGp: 2000,
    weaponFlatCostGp: 500,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  siccatite: {
    id: "siccatite",
    name: "Siccatite",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 10,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 6000, medium: 6000, heavy: 6000 },
    weaponFlatCostGp: 1000,
    allowed: { weapon: true, ammo: true, armor: true, shield: false },
    original_book_verified: false,
  },
  silversheen: {
    id: "silversheen",
    name: "Silversheen",
    category: "special",
    treatedAs: "alchemicalSilver",
    baseMaterials: ["steel"],
    hardness: 10,
    hpPerInch: 30,
    masterworkIncluded: true,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: ["alchemicalSilver"],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: "alchemicalSilver",
    launcherDoesNotConferDrBypass: true,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    weaponFlatCostGp: 750,
    allowed: { weapon: true, ammo: true, armor: false, shield: false },
    original_book_verified: false,
  },
  singingSteel: {
    id: "singingSteel",
    name: "Singing Steel",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 10,
    hpPerInch: 20,
    masterworkIncluded: true,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 1,
    armorMaxDexBonus: 1,
    armorAsfDelta: -5,
    shieldAcpReduction: 1,
    shieldMaxDexBonus: 1,
    shieldAsfDelta: -5,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 750, medium: 9000, heavy: 12000 },
    shieldCostGp: 7000,
    weaponFlatCostGp: 6000,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  sunsilver: {
    id: "sunsilver",
    name: "Sunsilver",
    category: "special",
    treatedAs: "alchemicalSilver",
    baseMaterials: ["steel"],
    hardness: 8,
    hpPerInch: 10,
    masterworkIncluded: true,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: ["alchemicalSilver"],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: "alchemicalSilver",
    launcherDoesNotConferDrBypass: true,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    weaponCostPerLbGp: 25,
    armorCostPerLbGp: 25,
    shieldCostPerLbGp: 25,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  viridium: {
    id: "viridium",
    name: "Viridium",
    category: "special",
    treatedAs: null,
    baseMaterials: ["steel"],
    hardness: 5,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    weaponFlatCostGp: 200,
    allowed: { weapon: true, ammo: true, armor: false, shield: false },
    original_book_verified: false,
  },
  voidglass: {
    id: "voidglass",
    name: "Voidglass",
    category: "special",
    treatedAs: null,
    baseMaterials: ["glass", "steel"],
    hardness: 10,
    hpPerInch: 30,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    armorCostGpByCategory: { light: 1000, medium: 2000, heavy: 4500 },
    shieldCostGp: 3000,
    weaponFlatCostGp: 1000,
    allowed: { weapon: true, ammo: true, armor: true, shield: true },
    original_book_verified: false,
  },
  wyroot: {
    id: "wyroot",
    name: "Wyroot",
    category: "special",
    treatedAs: null,
    baseMaterials: ["wood"],
    hardness: 5,
    hpPerInch: 10,
    masterworkIncluded: false,
    isNonMetal: true,
    isAddon: false,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: null,
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    allowed: { weapon: true, ammo: true, armor: false, shield: false },
    original_book_verified: false,
  },
  magic: {
    id: "magic",
    name: "Magic",
    category: "addon",
    treatedAs: null,
    baseMaterials: [],
    hardness: 10,
    hpPerInch: null,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: true,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: "magic",
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    allowed: { weapon: true, ammo: true, armor: false, shield: false },
    original_book_verified: false,
  },
  epic: {
    id: "epic",
    name: "Epic",
    category: "addon",
    treatedAs: null,
    baseMaterials: [],
    hardness: 10,
    hpPerInch: null,
    masterworkIncluded: false,
    isNonMetal: false,
    isAddon: true,
    incompatibleWith: [],
    armorAcpReduction: 0,
    armorMaxDexBonus: 0,
    armorAsfDelta: 0,
    shieldAcpReduction: 0,
    shieldMaxDexBonus: 0,
    shieldAsfDelta: 0,
    weightMultiplier: 1,
    reducesMovementCategory: false,
    armorDrByCategory: null,
    weaponDrBypassTrait: "epic",
    launcherDoesNotConferDrBypass: false,
    slashingPiercingDamagePenalty: 0,
    ignoresHardnessBelow: null,
    weaponEnchantmentSurchargeGp: 0,
    allowed: { weapon: true, ammo: true, armor: false, shield: false },
    original_book_verified: false,
  },
});

function compactKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

const MATERIAL_ALIAS_MAP: Readonly<Record<string, CanonicalMaterialId>> = Object.freeze({
  steel: "steel",
  iron: "iron",
  wood: "wood",
  wooden: "wood",
  leather: "leather",
  cloth: "cloth",
  bone: "bone",
  bronze: "bronze",
  obsidian: "obsidian",
  stone: "stone",
  mithral: "mithral",
  mithril: "mithral",
  adamantine: "adamantine",
  coldiron: "coldIron",
  silver: "alchemicalSilver",
  alchemicalsilver: "alchemicalSilver",
  silverblanch: "alchemicalSilver",
  darkwood: "darkwood",
  darkleafcloth: "darkleafCloth",
  dragonhide: "dragonhide",
  abysium: "abysium",
  angelskin: "angelSkin",
  bloodcrystal: "bloodCrystal",
  elysianbronze: "elysianBronze",
  glaucite: "glaucite",
  greenwood: "greenwood",
  horacalcum: "horacalcum",
  inubrix: "inubrix",
  livingsteel: "livingSteel",
  nexavaransteel: "nexavaranSteel",
  noqual: "noqual",
  siccatite: "siccatite",
  silversheen: "silversheen",
  singingsteel: "singingSteel",
  sunsilver: "sunsilver",
  viridium: "viridium",
  voidglass: "voidglass",
  wyroot: "wyroot",
  magic: "magic",
  epic: "epic",
});

/**
 * Normalize a material identifier (handles spaces, hyphens, underscores, camelCase,
 * and PF1e aliases such as `"silver"` -> `"alchemicalSilver"`, `"cold-iron"` -> `"coldIron"`).
 * Fails closed to `null` for unknown or non-string inputs.
 */
export function normalizeMaterialId(raw: unknown): CanonicalMaterialId | null {
  if (typeof raw !== "string") return null;
  const key = compactKey(raw);
  if (!key) return null;
  return MATERIAL_ALIAS_MAP[key] ?? null;
}

export interface ArmorMaterialEvalInput {
  readonly baseCategory: ArmorCategory;
  /** Non-negative PF1e armor check penalty magnitude (>= 0, e.g. Full Plate = 6). */
  readonly baseAcp: number;
  /** Maximum Dexterity bonus, or null/undefined if unlimited (e.g. cloth/shields). */
  readonly baseMaxDex: number | null | undefined;
  /** Arcane Spell Failure percentage (0..100). */
  readonly baseAsf: number;
  /** Base item weight in lbs (>= 0). */
  readonly baseWeight: number;
  readonly materialId: string | null | undefined;
  readonly masterwork?: boolean;
  readonly itemKind?: "armor" | "shield";
}

export interface ArmorMaterialProfile {
  readonly valid: boolean;
  readonly materialId: CanonicalMaterialId | null;
  readonly itemKind: "armor" | "shield";
  /** Non-negative effective ACP magnitude (>= 0). */
  readonly effectiveAcp: number;
  /** Signed PF1e ACP value (`-effectiveAcp`, <= 0) for roll/display parity. */
  readonly signedAcp: number;
  readonly effectiveMaxDex: number | null;
  readonly effectiveAsf: number;
  readonly effectiveWeight: number;
  /** Effective category for movement speed and class features (mithral steps down 1). */
  readonly effectiveMovementCategory: ArmorCategory;
  /** Required proficiency category (mithral NEVER lowers this; FeatSchedule.lean:240). */
  readonly requiredProficiencyCategory: ArmorCategory;
  readonly isNonMetal: boolean;
  readonly masterwork: boolean;
  readonly hardness: number;
  readonly grantedDR: { readonly value: number; readonly bypass: "none"; readonly bypassTraits: readonly [] } | null;
}

function stepArmorCategoryDown(category: ArmorCategory): ArmorCategory {
  if (category === "heavy") return "medium";
  if (category === "medium") return "light";
  return "light";
}

/**
 * Evaluate exact PF1e armor or shield stats after applying a special material and masterwork status.
 * Enforces Paizo Mithral FAQ (`formal/PF1e/FeatSchedule.lean:240`): Mithral reduces movement/class-feature
 * category by 1 step (`heavy -> medium`, `medium -> light`) but NEVER reduces required proficiency.
 */
export function evaluateArmorMaterialProfile(input: ArmorMaterialEvalInput): ArmorMaterialProfile {
  if (!Number.isFinite(input.baseAcp) || input.baseAcp < 0) {
    throw new RangeError(`baseAcp must be a non-negative PF1e penalty magnitude (received ${String(input.baseAcp)})`);
  }
  if (!Number.isFinite(input.baseAsf) || input.baseAsf < 0) {
    throw new RangeError(`baseAsf must be a non-negative percentage (received ${String(input.baseAsf)})`);
  }
  if (!Number.isFinite(input.baseWeight) || input.baseWeight < 0) {
    throw new RangeError(`baseWeight must be a non-negative weight in lbs (received ${String(input.baseWeight)})`);
  }

  const itemKind = input.itemKind ?? "armor";
  const resolvedId = input.materialId === null || input.materialId === undefined
    ? null
    : normalizeMaterialId(input.materialId);

  if (resolvedId === null) {
    const mwk = Boolean(input.masterwork);
    const acp = Math.max(0, input.baseAcp - (mwk ? 1 : 0));
    return {
      valid: input.materialId === null || input.materialId === undefined,
      materialId: null,
      itemKind,
      effectiveAcp: acp,
      signedAcp: acp === 0 ? 0 : -acp,
      effectiveMaxDex: input.baseMaxDex ?? null,
      effectiveAsf: Math.max(0, Math.min(100, input.baseAsf)),
      effectiveWeight: input.baseWeight,
      effectiveMovementCategory: input.baseCategory,
      requiredProficiencyCategory: input.baseCategory,
      isNonMetal: false,
      masterwork: mwk,
      hardness: 10,
      grantedDR: null,
    };
  }

  const mat = SPECIAL_MATERIALS[resolvedId];
  const mwk = Boolean(input.masterwork) || mat.masterworkIncluded;
  const acpReduction = itemKind === "shield" ? mat.shieldAcpReduction : mat.armorAcpReduction;
  // Materials whose price includes masterwork already bake the -1 ACP into their reduction
  // (e.g., Mithral -3 total, Darkwood shield -2 total, Adamantine -1 total).
  const extraMwkAcp = !mat.masterworkIncluded && mwk ? 1 : 0;
  const effectiveAcp = Math.max(0, input.baseAcp - acpReduction - extraMwkAcp);

  const maxDexDelta = itemKind === "shield" ? mat.shieldMaxDexBonus : mat.armorMaxDexBonus;
  const effectiveMaxDex = input.baseMaxDex === null || input.baseMaxDex === undefined
    ? null
    : input.baseMaxDex + maxDexDelta;

  const asfDelta = itemKind === "shield" ? mat.shieldAsfDelta : mat.armorAsfDelta;
  const effectiveAsf = Math.max(0, Math.min(100, input.baseAsf + asfDelta));

  const effectiveWeight = Math.round(input.baseWeight * mat.weightMultiplier * 100) / 100;
  const effectiveMovementCategory = itemKind === "armor" && mat.reducesMovementCategory
    ? stepArmorCategoryDown(input.baseCategory)
    : input.baseCategory;
  // Paizo Mithral FAQ & FeatSchedule.lean:240: required proficiency NEVER decreases.
  const requiredProficiencyCategory = input.baseCategory;

  const drVal = itemKind === "armor" && mat.armorDrByCategory
    ? mat.armorDrByCategory[input.baseCategory]
    : 0;
  const grantedDR = drVal > 0
    ? { value: drVal, bypass: "none" as const, bypassTraits: [] as readonly [] }
    : null;

  return {
    valid: itemKind === "shield" ? mat.allowed.shield : mat.allowed.armor,
    materialId: resolvedId,
    itemKind,
    effectiveAcp,
    signedAcp: effectiveAcp === 0 ? 0 : -effectiveAcp,
    effectiveMaxDex,
    effectiveAsf,
    effectiveWeight,
    effectiveMovementCategory,
    requiredProficiencyCategory,
    isNonMetal: mat.isNonMetal,
    masterwork: mwk,
    hardness: mat.hardness,
    grantedDR,
  };
}

export interface WeaponMaterialEvalInput {
  readonly damageTypes: readonly string[];
  readonly materialId: string | null | undefined;
  readonly isAmmo?: boolean;
  readonly isRangedLauncher?: boolean;
}

export interface WeaponMaterialProfile {
  readonly valid: boolean;
  readonly materialId: CanonicalMaterialId | null;
  readonly treatedAs: CanonicalMaterialId | null;
  readonly drBypassTraits: readonly string[];
  readonly damagePenalty: number;
  readonly ignoresHardnessBelow: number | null;
  readonly enchantmentSurchargeGp: number;
  readonly hardness: number;
  readonly masterworkIncluded: boolean;
  readonly isNonMetal: boolean;
}

function normalizePhysicalType(raw: string): "bludgeoning" | "piercing" | "slashing" | null {
  const c = compactKey(raw);
  if (c === "b" || c === "bludgeoning") return "bludgeoning";
  if (c === "p" || c === "piercing") return "piercing";
  if (c === "s" || c === "slashing") return "slashing";
  return null;
}

/**
 * Evaluate weapon/ammo DR bypass traits, Alchemical Silver -1 S/P damage penalty,
 * Adamantine hardness bypass (< 20), and Cold Iron +2,000 gp enchantment surcharge.
 * Ranged launchers NEVER confer adamantine/silver/coldIron bypass to non-material ammo.
 */
export function evaluateWeaponMaterialProfile(input: WeaponMaterialEvalInput): WeaponMaterialProfile {
  const resolvedId = input.materialId === null || input.materialId === undefined
    ? null
    : normalizeMaterialId(input.materialId);

  if (resolvedId === null) {
    return {
      valid: input.materialId === null || input.materialId === undefined,
      materialId: null,
      treatedAs: null,
      drBypassTraits: [],
      damagePenalty: 0,
      ignoresHardnessBelow: null,
      enchantmentSurchargeGp: 0,
      hardness: 10,
      masterworkIncluded: false,
      isNonMetal: false,
    };
  }

  const mat = SPECIAL_MATERIALS[resolvedId];
  const isLauncher = Boolean(input.isRangedLauncher);
  const isAmmo = Boolean(input.isAmmo);

  const normalizedTypes = input.damageTypes
    .map(normalizePhysicalType)
    .filter((t): t is "bludgeoning" | "piercing" | "slashing" => t !== null);
  const hasSlashingOrPiercing = normalizedTypes.includes("slashing") || normalizedTypes.includes("piercing");

  const drBypassTraits = mat.weaponDrBypassTrait && !(isLauncher && mat.launcherDoesNotConferDrBypass)
    ? [mat.weaponDrBypassTrait]
    : [];

  const ignoresHardnessBelow = mat.ignoresHardnessBelow !== null && !isLauncher
    ? mat.ignoresHardnessBelow
    : null;

  // CRB p. 155: Alchemical Silver applies -1 damage ONLY to slashing/piercing melee weapons or ammo (NOT bludgeoning, NOT mithral, NOT launchers).
  const damagePenalty = mat.slashingPiercingDamagePenalty < 0 && hasSlashingOrPiercing && !isLauncher
    ? mat.slashingPiercingDamagePenalty
    : 0;

  return {
    valid: isAmmo ? mat.allowed.ammo : mat.allowed.weapon,
    materialId: resolvedId,
    treatedAs: mat.treatedAs,
    drBypassTraits,
    damagePenalty,
    ignoresHardnessBelow,
    enchantmentSurchargeGp: mat.weaponEnchantmentSurchargeGp,
    hardness: mat.hardness,
    masterworkIncluded: mat.masterworkIncluded,
    isNonMetal: mat.isNonMetal,
  };
}

/* -------------------------------------------------------------------------- */
/*  Weapon & Armor/Shield Special Abilities Catalogs                          */
/* -------------------------------------------------------------------------- */

export type WeaponEnchantmentId =
  | "flaming"
  | "frost"
  | "shock"
  | "corrosive"
  | "flamingBurst"
  | "icyBurst"
  | "shockingBurst"
  | "corrosiveBurst"
  | "holy"
  | "unholy"
  | "axiomatic"
  | "anarchic"
  | "bane"
  | "keen"
  | "ghostTouch"
  | "agile"
  | "furious"
  | "vicious"
  | "merciful"
  | "menacing"
  | "speed"
  | "courageous"
  | "cruel"
  | "spellStoring"
  | "impact"
  | "brilliantEnergy"
  | "vorpal"
  | "seeking"
  | "adaptive"
  | "impervious";

export interface WeaponEnchantmentDef {
  readonly id: WeaponEnchantmentId;
  readonly name: string;
  readonly equivalentBonus: number;
  readonly flatPriceGp: number;
  readonly casterLevel: number;
  readonly auraSchool: AuraSchoolCode;
  readonly roleCategory: EnchantmentRoleCategory;
  readonly summary: string;
  readonly meleeOnly: boolean;
  readonly rangedOnly: boolean;
  readonly requiredDamageTypes: readonly ("slashing" | "piercing" | "bludgeoning")[] | null;
  readonly requiresFinesseable: boolean;
  readonly incompatibleWith: readonly WeaponEnchantmentId[];
  readonly tierGroup: string | null;
  readonly stacksWithHaste: boolean;
  readonly original_book_verified: false;
}

export const WEAPON_ENCHANTMENTS: Readonly<Record<WeaponEnchantmentId, WeaponEnchantmentDef>> = Object.freeze({
  flaming: {
    id: "flaming",
    name: "Flaming",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 10,
    auraSchool: "evo",
    roleCategory: "elemental",
    summary: "+1d6 fire damage on hit",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["flamingBurst"],
    tierGroup: "elemental-fire",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  frost: {
    id: "frost",
    name: "Frost",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 8,
    auraSchool: "evo",
    roleCategory: "elemental",
    summary: "+1d6 cold damage on hit",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["icyBurst"],
    tierGroup: "elemental-cold",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  shock: {
    id: "shock",
    name: "Shock",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 8,
    auraSchool: "evo",
    roleCategory: "elemental",
    summary: "+1d6 electricity damage on hit",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["shockingBurst"],
    tierGroup: "elemental-electricity",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  corrosive: {
    id: "corrosive",
    name: "Corrosive",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 10,
    auraSchool: "evo",
    roleCategory: "elemental",
    summary: "+1d6 acid damage on hit",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["corrosiveBurst"],
    tierGroup: "elemental-acid",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  flamingBurst: {
    id: "flamingBurst",
    name: "Flaming Burst",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 12,
    auraSchool: "evo",
    roleCategory: "elemental",
    summary: "+1d6 fire damage (+1d10/2d10/3d10 on crit)",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["flaming"],
    tierGroup: "elemental-fire",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  icyBurst: {
    id: "icyBurst",
    name: "Icy Burst",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 10,
    auraSchool: "evo",
    roleCategory: "elemental",
    summary: "+1d6 cold damage (+1d10/2d10/3d10 on crit)",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["frost"],
    tierGroup: "elemental-cold",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  shockingBurst: {
    id: "shockingBurst",
    name: "Shocking Burst",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 10,
    auraSchool: "evo",
    roleCategory: "elemental",
    summary: "+1d6 electricity damage (+1d10/2d10/3d10 on crit)",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["shock"],
    tierGroup: "elemental-electricity",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  corrosiveBurst: {
    id: "corrosiveBurst",
    name: "Corrosive Burst",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 12,
    auraSchool: "evo",
    roleCategory: "elemental",
    summary: "+1d6 acid damage (+1d10/2d10/3d10 on crit)",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["corrosive"],
    tierGroup: "elemental-acid",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  holy: {
    id: "holy",
    name: "Holy",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 7,
    auraSchool: "evo",
    roleCategory: "alignment",
    summary: "Good-aligned; +2d6 damage vs. evil creatures",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["unholy"],
    tierGroup: "alignment-good-evil",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  unholy: {
    id: "unholy",
    name: "Unholy",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 7,
    auraSchool: "evo",
    roleCategory: "alignment",
    summary: "Evil-aligned; +2d6 damage vs. good creatures",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["holy"],
    tierGroup: "alignment-good-evil",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  axiomatic: {
    id: "axiomatic",
    name: "Axiomatic",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 7,
    auraSchool: "evo",
    roleCategory: "alignment",
    summary: "Lawful-aligned; +2d6 damage vs. chaotic creatures",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["anarchic"],
    tierGroup: "alignment-law-chaos",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  anarchic: {
    id: "anarchic",
    name: "Anarchic",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 7,
    auraSchool: "evo",
    roleCategory: "alignment",
    summary: "Chaotic-aligned; +2d6 damage vs. lawful creatures",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: ["axiomatic"],
    tierGroup: "alignment-law-chaos",
    stacksWithHaste: true,
    original_book_verified: false,
  },
  bane: {
    id: "bane",
    name: "Bane",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 8,
    auraSchool: "con",
    roleCategory: "combat-crit",
    summary: "+2 higher enhancement and +2d6 damage vs. chosen foe",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  keen: {
    id: "keen",
    name: "Keen",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 10,
    auraSchool: "trs",
    roleCategory: "combat-crit",
    summary: "Doubles critical threat range (does not stack with Improved Critical)",
    meleeOnly: true,
    rangedOnly: false,
    requiredDamageTypes: ["piercing", "slashing"],
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  ghostTouch: {
    id: "ghostTouch",
    name: "Ghost Touch",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 9,
    auraSchool: "con",
    roleCategory: "utility",
    summary: "Deals full damage to incorporeal creatures",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  agile: {
    id: "agile",
    name: "Agile",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 7,
    auraSchool: "trs",
    roleCategory: "combat-crit",
    summary: "Uses Dexterity instead of Strength for melee damage",
    meleeOnly: true,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: true,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  furious: {
    id: "furious",
    name: "Furious",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 8,
    auraSchool: "enc",
    roleCategory: "combat-crit",
    summary: "+2 higher enhancement bonus while raging",
    meleeOnly: true,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  vicious: {
    id: "vicious",
    name: "Vicious",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 9,
    auraSchool: "nec",
    roleCategory: "combat-crit",
    summary: "+2d6 damage on hit; wielder takes 1d6 backlash damage",
    meleeOnly: true,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  merciful: {
    id: "merciful",
    name: "Merciful",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 5,
    auraSchool: "con",
    roleCategory: "utility",
    summary: "Toggleable: deals nonlethal damage and +1d6 extra damage",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  menacing: {
    id: "menacing",
    name: "Menacing",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 10,
    auraSchool: "ill",
    roleCategory: "combat-crit",
    summary: "Increases flanking bonus by +2 for wielder and allies",
    meleeOnly: true,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  speed: {
    id: "speed",
    name: "Speed",
    equivalentBonus: 3,
    flatPriceGp: 0,
    casterLevel: 7,
    auraSchool: "trs",
    roleCategory: "combat-crit",
    summary: "1 extra attack at highest BAB on full attack (does not stack with Haste)",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: false,
    original_book_verified: false,
  },
  courageous: {
    id: "courageous",
    name: "Courageous",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 3,
    auraSchool: "enc",
    roleCategory: "defense-saves",
    summary: "Adds enhancement bonus as morale bonus on saves vs. fear",
    meleeOnly: true,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  cruel: {
    id: "cruel",
    name: "Cruel",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 5,
    auraSchool: "nec",
    roleCategory: "combat-crit",
    summary: "Sickens shaken/frightened foes on hit; grants 5 temp HP on kill",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  spellStoring: {
    id: "spellStoring",
    name: "Spell Storing",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 12,
    auraSchool: "evo",
    roleCategory: "utility",
    summary: "Stores one targeted spell (up to 3rd level) to discharge on hit",
    meleeOnly: true,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  impact: {
    id: "impact",
    name: "Impact",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 9,
    auraSchool: "trs",
    roleCategory: "combat-crit",
    summary: "Deals damage as one size category larger; boosts bull rush",
    meleeOnly: true,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  brilliantEnergy: {
    id: "brilliantEnergy",
    name: "Brilliant Energy",
    equivalentBonus: 4,
    flatPriceGp: 0,
    casterLevel: 16,
    auraSchool: "trs",
    roleCategory: "combat-crit",
    summary: "Ignores nonliving armor/shield AC; cannot harm undead or constructs",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  vorpal: {
    id: "vorpal",
    name: "Vorpal",
    equivalentBonus: 5,
    flatPriceGp: 0,
    casterLevel: 18,
    auraSchool: "nec",
    roleCategory: "combat-crit",
    summary: "Severs head on confirmed natural 20 critical hit (slashing melee)",
    meleeOnly: true,
    rangedOnly: false,
    requiredDamageTypes: ["slashing"],
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  seeking: {
    id: "seeking",
    name: "Seeking",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 12,
    auraSchool: "div",
    roleCategory: "utility",
    summary: "Negates miss chance from concealment on ranged attacks",
    meleeOnly: false,
    rangedOnly: true,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  adaptive: {
    id: "adaptive",
    name: "Adaptive",
    equivalentBonus: 0,
    flatPriceGp: 1000,
    casterLevel: 1,
    auraSchool: "trs",
    roleCategory: "utility",
    summary: "Composite bow automatically adjusts to wielder's Strength modifier",
    meleeOnly: false,
    rangedOnly: true,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
  impervious: {
    id: "impervious",
    name: "Impervious",
    equivalentBonus: 0,
    flatPriceGp: 3000,
    casterLevel: 7,
    auraSchool: "trs",
    roleCategory: "defense-saves",
    summary: "Doubles enhancement bonus to hardness and HP; resists rust and sunder",
    meleeOnly: false,
    rangedOnly: false,
    requiredDamageTypes: null,
    requiresFinesseable: false,
    incompatibleWith: [],
    tierGroup: null,
    stacksWithHaste: true,
    original_book_verified: false,
  },
});

export type ArmorShieldEnchantmentId =
  | "fortificationLight"
  | "fortificationModerate"
  | "fortificationHeavy"
  | "invulnerability"
  | "ghostTouch"
  | "wild"
  | "glamered"
  | "comfort"
  | "shadow"
  | "shadowImproved"
  | "shadowGreater"
  | "slick"
  | "slickImproved"
  | "slickGreater"
  | "energyResistanceMinor"
  | "energyResistanceImproved"
  | "energyResistanceGreater"
  | "spellResistance13"
  | "spellResistance15"
  | "spellResistance17"
  | "spellResistance19"
  | "brawling"
  | "bashing"
  | "animated"
  | "arrowDeflection"
  | "determination";

export interface ArmorShieldEnchantmentDef {
  readonly id: ArmorShieldEnchantmentId;
  readonly name: string;
  readonly equivalentBonus: number;
  readonly flatPriceGp: number;
  readonly casterLevel: number;
  readonly auraSchool: AuraSchoolCode;
  readonly roleCategory: EnchantmentRoleCategory;
  readonly summary: string;
  readonly allowedOn: {
    readonly armor: boolean;
    readonly shield: boolean;
  };
  readonly lightArmorOnly: boolean;
  readonly tierGroup: string | null;
  readonly fortificationPct: number | null;
  readonly energyResistanceValue: number | null;
  readonly spellResistanceValue: number | null;
  readonly stealthCompetenceBonus: number | null;
  readonly escapeArtistCompetenceBonus: number | null;
  readonly drSpec: { readonly value: number; readonly bypassTraits: readonly string[] } | null;
  readonly acpReduction?: number;
  readonly preservesAcpAsfSpeedInWildShape: boolean;
  readonly original_book_verified: false;
}

export const ARMOR_SHIELD_ENCHANTMENTS: Readonly<Record<ArmorShieldEnchantmentId, ArmorShieldEnchantmentDef>> = Object.freeze({
  fortificationLight: {
    id: "fortificationLight",
    name: "Fortification (Light)",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 13,
    auraSchool: "abj",
    roleCategory: "defense-saves",
    summary: "25% chance to negate critical hits and sneak attacks",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: "fortification",
    fortificationPct: 25,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  fortificationModerate: {
    id: "fortificationModerate",
    name: "Fortification (Moderate)",
    equivalentBonus: 3,
    flatPriceGp: 0,
    casterLevel: 13,
    auraSchool: "abj",
    roleCategory: "defense-saves",
    summary: "50% chance to negate critical hits and sneak attacks",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: "fortification",
    fortificationPct: 50,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  fortificationHeavy: {
    id: "fortificationHeavy",
    name: "Fortification (Heavy)",
    equivalentBonus: 5,
    flatPriceGp: 0,
    casterLevel: 13,
    auraSchool: "abj",
    roleCategory: "defense-saves",
    summary: "75% chance to negate critical hits and sneak attacks",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: "fortification",
    fortificationPct: 75,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  invulnerability: {
    id: "invulnerability",
    name: "Invulnerability",
    equivalentBonus: 3,
    flatPriceGp: 0,
    casterLevel: 18,
    auraSchool: "abj",
    roleCategory: "defense-saves",
    summary: "Grants DR 5/magic",
    allowedOn: { armor: true, shield: false },
    lightArmorOnly: false,
    tierGroup: null,
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: { value: 5, bypassTraits: ["magic"] },
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  ghostTouch: {
    id: "ghostTouch",
    name: "Ghost Touch",
    equivalentBonus: 3,
    flatPriceGp: 0,
    casterLevel: 15,
    auraSchool: "trs",
    roleCategory: "defense-saves",
    summary: "Armor/shield bonus and enhancement apply against incorporeal touch attacks",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: null,
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  wild: {
    id: "wild",
    name: "Wild",
    equivalentBonus: 3,
    flatPriceGp: 0,
    casterLevel: 9,
    auraSchool: "trs",
    roleCategory: "utility",
    summary: "Retains armor/shield AC bonus while in Wild Shape",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: null,
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: true,
    original_book_verified: false,
  },
  glamered: {
    id: "glamered",
    name: "Glamered",
    equivalentBonus: 0,
    flatPriceGp: 2700,
    casterLevel: 10,
    auraSchool: "ill",
    roleCategory: "utility",
    summary: "Disguises armor as normal clothing on command",
    allowedOn: { armor: true, shield: false },
    lightArmorOnly: false,
    tierGroup: null,
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  comfort: {
    id: "comfort",
    name: "Comfort",
    equivalentBonus: 0,
    flatPriceGp: 5000,
    casterLevel: 5,
    auraSchool: "trs",
    roleCategory: "utility",
    summary: "Reduces ACP by 1 (min 0); sleep in armor without fatigue",
    allowedOn: { armor: true, shield: false },
    lightArmorOnly: false,
    tierGroup: null,
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    acpReduction: 1,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  shadow: {
    id: "shadow",
    name: "Shadow",
    equivalentBonus: 0,
    flatPriceGp: 3750,
    casterLevel: 5,
    auraSchool: "ill",
    roleCategory: "utility",
    summary: "+5 competence bonus on Stealth checks",
    allowedOn: { armor: true, shield: false },
    lightArmorOnly: false,
    tierGroup: "shadow",
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: 5,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  shadowImproved: {
    id: "shadowImproved",
    name: "Shadow (Improved)",
    equivalentBonus: 0,
    flatPriceGp: 15000,
    casterLevel: 10,
    auraSchool: "ill",
    roleCategory: "utility",
    summary: "+10 competence bonus on Stealth checks",
    allowedOn: { armor: true, shield: false },
    lightArmorOnly: false,
    tierGroup: "shadow",
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: 10,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  shadowGreater: {
    id: "shadowGreater",
    name: "Shadow (Greater)",
    equivalentBonus: 0,
    flatPriceGp: 33750,
    casterLevel: 15,
    auraSchool: "ill",
    roleCategory: "utility",
    summary: "+15 competence bonus on Stealth checks",
    allowedOn: { armor: true, shield: false },
    lightArmorOnly: false,
    tierGroup: "shadow",
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: 15,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  slick: {
    id: "slick",
    name: "Slick",
    equivalentBonus: 0,
    flatPriceGp: 3750,
    casterLevel: 4,
    auraSchool: "con",
    roleCategory: "utility",
    summary: "+5 competence bonus on Escape Artist checks",
    allowedOn: { armor: true, shield: false },
    lightArmorOnly: false,
    tierGroup: "slick",
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: 5,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  slickImproved: {
    id: "slickImproved",
    name: "Slick (Improved)",
    equivalentBonus: 0,
    flatPriceGp: 15000,
    casterLevel: 10,
    auraSchool: "con",
    roleCategory: "utility",
    summary: "+10 competence bonus on Escape Artist checks",
    allowedOn: { armor: true, shield: false },
    lightArmorOnly: false,
    tierGroup: "slick",
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: 10,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  slickGreater: {
    id: "slickGreater",
    name: "Slick (Greater)",
    equivalentBonus: 0,
    flatPriceGp: 33750,
    casterLevel: 15,
    auraSchool: "con",
    roleCategory: "utility",
    summary: "+15 competence bonus on Escape Artist checks",
    allowedOn: { armor: true, shield: false },
    lightArmorOnly: false,
    tierGroup: "slick",
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: 15,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  energyResistanceMinor: {
    id: "energyResistanceMinor",
    name: "Energy Resistance (Minor)",
    equivalentBonus: 0,
    flatPriceGp: 18000,
    casterLevel: 3,
    auraSchool: "abj",
    roleCategory: "elemental",
    summary: "Energy resistance 10 against one chosen energy type",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: "energyResistance",
    fortificationPct: null,
    energyResistanceValue: 10,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  energyResistanceImproved: {
    id: "energyResistanceImproved",
    name: "Energy Resistance (Improved)",
    equivalentBonus: 0,
    flatPriceGp: 42000,
    casterLevel: 7,
    auraSchool: "abj",
    roleCategory: "elemental",
    summary: "Energy resistance 20 against one chosen energy type",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: "energyResistance",
    fortificationPct: null,
    energyResistanceValue: 20,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  energyResistanceGreater: {
    id: "energyResistanceGreater",
    name: "Energy Resistance (Greater)",
    equivalentBonus: 0,
    flatPriceGp: 66000,
    casterLevel: 11,
    auraSchool: "abj",
    roleCategory: "elemental",
    summary: "Energy resistance 30 against one chosen energy type",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: "energyResistance",
    fortificationPct: null,
    energyResistanceValue: 30,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  spellResistance13: {
    id: "spellResistance13",
    name: "Spell Resistance (13)",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 15,
    auraSchool: "abj",
    roleCategory: "defense-saves",
    summary: "Grants Spell Resistance 13",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: "spellResistance",
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: 13,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  spellResistance15: {
    id: "spellResistance15",
    name: "Spell Resistance (15)",
    equivalentBonus: 3,
    flatPriceGp: 0,
    casterLevel: 15,
    auraSchool: "abj",
    roleCategory: "defense-saves",
    summary: "Grants Spell Resistance 15",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: "spellResistance",
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: 15,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  spellResistance17: {
    id: "spellResistance17",
    name: "Spell Resistance (17)",
    equivalentBonus: 4,
    flatPriceGp: 0,
    casterLevel: 15,
    auraSchool: "abj",
    roleCategory: "defense-saves",
    summary: "Grants Spell Resistance 17",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: "spellResistance",
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: 17,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  spellResistance19: {
    id: "spellResistance19",
    name: "Spell Resistance (19)",
    equivalentBonus: 5,
    flatPriceGp: 0,
    casterLevel: 15,
    auraSchool: "abj",
    roleCategory: "defense-saves",
    summary: "Grants Spell Resistance 19",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: "spellResistance",
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: 19,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  brawling: {
    id: "brawling",
    name: "Brawling",
    equivalentBonus: 3,
    flatPriceGp: 0,
    casterLevel: 5,
    auraSchool: "trs",
    roleCategory: "combat-crit",
    summary: "+2 untyped bonus on unarmed attack/damage and grapple CMB/CMD (light armor)",
    allowedOn: { armor: true, shield: false },
    lightArmorOnly: true,
    tierGroup: null,
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  bashing: {
    id: "bashing",
    name: "Bashing",
    equivalentBonus: 1,
    flatPriceGp: 0,
    casterLevel: 8,
    auraSchool: "trs",
    roleCategory: "combat-crit",
    summary: "Shield bash deals damage as two size categories larger (as +1 weapon)",
    allowedOn: { armor: false, shield: true },
    lightArmorOnly: false,
    tierGroup: null,
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  animated: {
    id: "animated",
    name: "Animated",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 12,
    auraSchool: "trs",
    roleCategory: "utility",
    summary: "Floats on command for 4 rounds, freeing shield hand",
    allowedOn: { armor: false, shield: true },
    lightArmorOnly: false,
    tierGroup: null,
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  arrowDeflection: {
    id: "arrowDeflection",
    name: "Arrow Deflection",
    equivalentBonus: 2,
    flatPriceGp: 0,
    casterLevel: 5,
    auraSchool: "abj",
    roleCategory: "defense-saves",
    summary: "Deflects one ranged attack per round (Reflex DC 20)",
    allowedOn: { armor: false, shield: true },
    lightArmorOnly: false,
    tierGroup: null,
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
  determination: {
    id: "determination",
    name: "Determination",
    equivalentBonus: 0,
    flatPriceGp: 30000,
    casterLevel: 10,
    auraSchool: "con",
    roleCategory: "defense-saves",
    summary: "1/day auto-casts Breath of Life when brought to 0 HP or below",
    allowedOn: { armor: true, shield: true },
    lightArmorOnly: false,
    tierGroup: null,
    fortificationPct: null,
    energyResistanceValue: null,
    spellResistanceValue: null,
    stealthCompetenceBonus: null,
    escapeArtistCompetenceBonus: null,
    drSpec: null,
    preservesAcpAsfSpeedInWildShape: false,
    original_book_verified: false,
  },
});

const WEAPON_ENCHANT_ALIAS_MAP: Readonly<Record<string, WeaponEnchantmentId>> = Object.freeze(
  Object.fromEntries(Object.keys(WEAPON_ENCHANTMENTS).map((k) => [compactKey(k), k as WeaponEnchantmentId])),
);

const ARMOR_ENCHANT_ALIAS_MAP: Readonly<Record<string, ArmorShieldEnchantmentId>> = Object.freeze(
  Object.fromEntries(
    Object.keys(ARMOR_SHIELD_ENCHANTMENTS).map((k) => [compactKey(k), k as ArmorShieldEnchantmentId]),
  ),
);

export function normalizeWeaponEnchantmentId(raw: unknown): WeaponEnchantmentId | null {
  if (typeof raw !== "string") return null;
  const key = compactKey(raw);
  if (!key) return null;
  return WEAPON_ENCHANT_ALIAS_MAP[key] ?? null;
}

/**
 * Derive total weapon special-ability bonus equivalent from a list of raw quality /
 * enchantment strings (including `bane:<type>` / `Bane (<type>)`), deduplicated by
 * canonical `WeaponEnchantmentId`. Non-enchantment traits and flat-gp abilities add 0.
 */
export function computeWeaponSpecialAbilityEquivalent(qualities: readonly string[]): number {
  const seen = new Set<WeaponEnchantmentId>();
  let total = 0;
  for (let i = 0; i < qualities.length; i += 1) {
    const raw = qualities[i];
    if (typeof raw !== "string") continue;
    let id = normalizeWeaponEnchantmentId(raw);
    if (id === null && /^bane\s*(?::|\()/i.test(raw.trim())) {
      id = "bane";
    }
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    total += WEAPON_ENCHANTMENTS[id].equivalentBonus;
  }
  return total;
}

export function normalizeArmorShieldEnchantmentId(raw: unknown): ArmorShieldEnchantmentId | null {
  if (typeof raw !== "string") return null;
  const key = compactKey(raw);
  if (!key) return null;
  return ARMOR_ENCHANT_ALIAS_MAP[key] ?? null;
}

export interface EnchantmentBudgetInput {
  readonly kind: EquipmentKind;
  readonly baseEnhancement: number;
  readonly specialAbilityIds: readonly string[];
  readonly basePriceGp?: number;
  /** Original (unmodified) item weight in lbs for per-pound special materials (e.g., mithral weapons, darkwood). */
  readonly baseWeightLb?: number;
  readonly materialId?: string | null;
  readonly masterwork?: boolean;
  readonly damageTypes?: readonly string[];
  readonly isRanged?: boolean;
  readonly isFinesseable?: boolean;
  readonly weaponHandedness?: "light" | "1h" | "2h";
  readonly armorCategory?: ArmorCategory;
  /** Optional ABP mode (`"disabled"` or omitted preserves strict 1PP CRB pricing). */
  readonly abpMode?: AbpMode;
  /** Optional ABP special-ability tax mode (`"no_weapon_armor_abp"` preserves standard 1PP weapon/armor pricing). */
  readonly specialAbilityTaxMode?: AbpTweaksConfig["specialAbilityTaxMode"];
}

export interface EnchantmentBudgetResult {
  readonly legal: boolean;
  readonly errors: readonly string[];
  readonly kind: EquipmentKind;
  readonly baseEnhancement: number;
  readonly specialBonusEquivalent: number;
  readonly totalEffectiveBonus: number;
  readonly basePriceGp: number;
  readonly masterworkCostGp: number;
  /** Mundane special-material base cost delta (e.g., Mithral +4k medium armor, Cold Iron +1x base, Darkwood mwk + 10/lb). */
  readonly materialBaseCostGp: number;
  /** Total mundane item cost: basePriceGp + materialBaseCostGp + masterworkCostGp. */
  readonly mundaneCostGp: number;
  readonly enhancementCostGp: number;
  readonly flatAbilityCostGp: number;
  readonly materialSurchargeGp: number;
  /** Legacy total price (basePriceGp + masterworkCostGp + magic costs); preserved unchanged for backward compatibility. */
  readonly totalPriceGp: number;
  /** Full RAW market price: mundaneCostGp + enhancementCostGp + flatAbilityCostGp + materialSurchargeGp. */
  readonly marketPriceGp: number;
  /** RAW craft cost (CRB p. 549): mundaneCostGp + floor((enhancementCostGp + flatAbilityCostGp + materialSurchargeGp) / 2). */
  readonly craftCostGp: number;
  /** Item Caster Level (CRB pp. 462, 468): max(3 * baseEnhancement, max(ability CLs)), or 0 when non-magical. */
  readonly casterLevel: number;
  /** Detect Magic aura strength band (CRB p. 266 / BaseItemModel.auraStrength). */
  readonly auraStrength: AuraStrength;
  /** Primary aura school code (`"abj" | "evo" | ...`), or `null` when non-magical. */
  readonly auraSchool: AuraSchoolCode | null;
  readonly resolvedAbilityIds: readonly string[];
}

/**
 * Map Caster Level to PF1e Detect Magic aura strength band (CRB p. 266).
 */
export function getAuraStrengthFromCasterLevel(casterLevel: number): AuraStrength {
  if (!Number.isFinite(casterLevel) || casterLevel < 1) return "none";
  if (casterLevel < 6) return "faint";
  if (casterLevel < 12) return "moderate";
  if (casterLevel < 21) return "strong";
  return "overwhelming";
}

/**
 * Compute mundane special-material base cost delta in gp (excluding magical enchantment surcharges).
 */
export function evaluateMaterialBaseCostGp(params: {
  readonly kind: EquipmentKind;
  readonly material: SpecialMaterialDef | null;
  readonly basePriceGp: number;
  readonly baseWeightLb?: number;
  readonly armorCategory?: ArmorCategory;
  readonly weaponHandedness?: "light" | "1h" | "2h";
}): number {
  const { kind, material, basePriceGp, armorCategory, weaponHandedness } = params;
  const baseWeightLb = Number.isFinite(params.baseWeightLb) && (params.baseWeightLb ?? 0) > 0
    ? (params.baseWeightLb ?? 0)
    : 0;
  if (!material) return 0;

  let cost = 0;

  if (kind === "weapon") {
    const mult = material.weaponBasePriceMultiplier ?? 1;
    if (mult !== 1) {
      cost += Math.round(basePriceGp * (mult - 1));
    }
    if (material.weaponCostGpByHandedness && weaponHandedness) {
      cost += material.weaponCostGpByHandedness[weaponHandedness];
    } else if (material.weaponFlatCostGp) {
      cost += material.weaponFlatCostGp;
    }
    if (material.weaponCostPerLbGp && baseWeightLb > 0) {
      cost += Math.round(material.weaponCostPerLbGp * baseWeightLb);
    }
    return cost;
  }

  // Armor or Shield
  if (material.doublesMasterworkArmorPrice) {
    // CRB p. 154 (Dragonhide): costs double masterwork armor/shield = 2 * (base + 150).
    // Because masterworkIncluded is true (masterworkCostGp === 0), the delta over basePriceGp is basePriceGp + 300.
    return Math.round(basePriceGp + 300);
  }

  const armorMult = material.armorBasePriceMultiplier ?? 1;
  if (armorMult !== 1) {
    cost += Math.round(basePriceGp * (armorMult - 1));
  }

  if (kind === "armor") {
    if (material.armorCostGpByCategory && armorCategory) {
      cost += material.armorCostGpByCategory[armorCategory];
    }
    if (material.armorCostPerLbGp && baseWeightLb > 0) {
      cost += Math.round(material.armorCostPerLbGp * baseWeightLb);
    }
  } else {
    if (material.shieldCostGp) {
      cost += material.shieldCostGp;
    }
    if (material.shieldCostPerLbGp && baseWeightLb > 0) {
      cost += Math.round(material.shieldCostPerLbGp * baseWeightLb);
    }
  }

  return cost;
}

/**
 * Enforce PF1e CRB pp. 462–468 magic item enchantment conservation laws and pricing.
 */
export function evaluateEnchantmentBudget(input: EnchantmentBudgetInput): EnchantmentBudgetResult {
  const errors: string[] = [];
  const basePriceGp = input.basePriceGp ?? 0;
  const baseWeightLb = input.baseWeightLb ?? 0;
  const abpMode: AbpMode = input.abpMode ?? "disabled";
  const abpWeaponArmorPricing =
    abpMode !== "disabled" && input.specialAbilityTaxMode !== "no_weapon_armor_abp";

  if (!Number.isFinite(basePriceGp) || basePriceGp < 0) {
    errors.push(`basePriceGp must be a non-negative finite number (got ${String(basePriceGp)})`);
  }
  if (!Number.isFinite(baseWeightLb) || baseWeightLb < 0) {
    errors.push(`baseWeightLb must be a non-negative finite number (got ${String(baseWeightLb)})`);
  }
  if (!Number.isInteger(input.baseEnhancement) || input.baseEnhancement < 0) {
    errors.push(`baseEnhancement must be a non-negative integer (got ${String(input.baseEnhancement)})`);
  } else if (input.baseEnhancement > 5) {
    errors.push(`baseEnhancement cannot exceed +5 (CRB p. 462, got +${input.baseEnhancement})`);
  }

  if (abpWeaponArmorPricing) {
    if (Number.isInteger(input.baseEnhancement) && input.baseEnhancement > 0) {
      errors.push(
        `Flat enhancement bonuses (+${input.baseEnhancement}) cannot be purchased under ABP unless no_weapon_armor_abp is active`,
      );
    }
  } else if (input.specialAbilityIds.length > 0 && input.baseEnhancement < 1) {
    errors.push("Special abilities require a minimum +1 enhancement bonus (CRB pp. 462, 468)");
  }

  const resolvedMaterialId = input.materialId ? normalizeMaterialId(input.materialId) : null;
  if (input.materialId && resolvedMaterialId === null) {
    errors.push(`Unknown special material "${input.materialId}"`);
  }
  const mat = resolvedMaterialId ? SPECIAL_MATERIALS[resolvedMaterialId] : null;
  if (mat && !mat.allowed[input.kind]) {
    errors.push(`Material "${mat.id}" cannot be used for ${input.kind}`);
  }

  let specialBonusEquivalent = 0;
  let flatAbilityCostGp = 0;
  const resolvedAbilityIds: string[] = [];
  const resolvedClEntries: Array<{ readonly casterLevel: number; readonly auraSchool: AuraSchoolCode }> = [];
  const seenIds = new Set<string>();
  const seenTierGroups = new Map<string, string>();

  const normalizedDamageTypes = (input.damageTypes ?? [])
    .map(normalizePhysicalType)
    .filter((t): t is "bludgeoning" | "piercing" | "slashing" => t !== null);

  if (input.kind === "weapon") {
    const resolvedDefs: WeaponEnchantmentDef[] = [];
    for (const rawId of input.specialAbilityIds) {
      const id = normalizeWeaponEnchantmentId(rawId);
      if (id === null) {
        errors.push(`Unknown weapon special ability "${rawId}"`);
        continue;
      }
      if (seenIds.has(id)) {
        errors.push(`Duplicate weapon special ability "${id}"`);
        continue;
      }
      seenIds.add(id);
      const def = WEAPON_ENCHANTMENTS[id];
      resolvedDefs.push(def);
      resolvedAbilityIds.push(id);
      resolvedClEntries.push({ casterLevel: def.casterLevel, auraSchool: def.auraSchool });

      if (def.tierGroup !== null) {
        const existing = seenTierGroups.get(def.tierGroup);
        if (existing) {
          errors.push(`Mutually exclusive weapon special abilities "${existing}" and "${id}"`);
        } else {
          seenTierGroups.set(def.tierGroup, id);
        }
      }

      if (def.meleeOnly && input.isRanged === true) {
        errors.push(`Weapon special ability "${id}" is melee-only`);
      }
      if (def.rangedOnly && input.isRanged === false) {
        errors.push(`Weapon special ability "${id}" is ranged-only`);
      }
      if (def.requiredDamageTypes && normalizedDamageTypes.length > 0) {
        const matches = normalizedDamageTypes.some((t) => def.requiredDamageTypes!.includes(t));
        if (!matches) {
          errors.push(
            `Weapon special ability "${id}" requires ${def.requiredDamageTypes.join("/")} damage (got ${normalizedDamageTypes.join("/")})`,
          );
        }
      }
      if (def.requiresFinesseable) {
        if (input.isFinesseable === false || (input.weaponHandedness === "2h" && input.isFinesseable !== true)) {
          errors.push(`Weapon special ability "${id}" requires a light or finesseable melee weapon`);
        }
      }

      specialBonusEquivalent += def.equivalentBonus;
      flatAbilityCostGp += def.flatPriceGp;
    }

    for (const def of resolvedDefs) {
      for (const bad of def.incompatibleWith) {
        if (seenIds.has(bad) && def.id < bad) {
          errors.push(`Incompatible weapon special abilities "${def.id}" and "${bad}"`);
        }
      }
    }
  } else {
    const isShield = input.kind === "shield";
    const resolvedDefs: ArmorShieldEnchantmentDef[] = [];
    for (const rawId of input.specialAbilityIds) {
      const id = normalizeArmorShieldEnchantmentId(rawId);
      if (id === null) {
        errors.push(`Unknown ${input.kind} special ability "${rawId}"`);
        continue;
      }
      if (seenIds.has(id)) {
        errors.push(`Duplicate ${input.kind} special ability "${id}"`);
        continue;
      }
      seenIds.add(id);
      const def = ARMOR_SHIELD_ENCHANTMENTS[id];
      resolvedDefs.push(def);
      resolvedAbilityIds.push(id);
      resolvedClEntries.push({ casterLevel: def.casterLevel, auraSchool: def.auraSchool });

      if (isShield && !def.allowedOn.shield) {
        errors.push(`Special ability "${id}" cannot be placed on a shield`);
      }
      if (!isShield && !def.allowedOn.armor) {
        errors.push(`Special ability "${id}" cannot be placed on armor`);
      }
      if (!isShield && def.lightArmorOnly && input.armorCategory && input.armorCategory !== "light") {
        errors.push(`Special ability "${id}" requires light armor (got ${input.armorCategory})`);
      }
      if (def.tierGroup !== null) {
        const existing = seenTierGroups.get(def.tierGroup);
        if (existing) {
          errors.push(`Mutually exclusive ${input.kind} special abilities "${existing}" and "${id}"`);
        } else {
          seenTierGroups.set(def.tierGroup, id);
        }
      }

      specialBonusEquivalent += def.equivalentBonus;
      flatAbilityCostGp += def.flatPriceGp;
    }
  }

  const totalEffectiveBonus = Math.max(0, input.baseEnhancement) + specialBonusEquivalent;
  if (totalEffectiveBonus > 10) {
    errors.push(
      `Total effective enhancement bonus +${totalEffectiveBonus} exceeds maximum +10 cap (CRB p. 468)`,
    );
  }

  const isEnchanted = input.baseEnhancement >= 1 || input.specialAbilityIds.length > 0;
  const masterworkRequired = Boolean(input.masterwork) || isEnchanted;
  const masterworkIncludedByMaterial = mat?.masterworkIncluded ?? false;
  const masterworkCostGp = masterworkRequired && !masterworkIncludedByMaterial
    ? (input.kind === "weapon" ? 300 : 150)
    : 0;

  const materialBaseCostGp = evaluateMaterialBaseCostGp({
    kind: input.kind,
    material: mat,
    basePriceGp: Number.isFinite(basePriceGp) && basePriceGp >= 0 ? basePriceGp : 0,
    baseWeightLb: Number.isFinite(baseWeightLb) && baseWeightLb >= 0 ? baseWeightLb : 0,
    armorCategory: input.armorCategory,
    weaponHandedness: input.weaponHandedness,
  });

  const mundaneCostGp = basePriceGp + materialBaseCostGp + masterworkCostGp;

  const bonusCostMultiplier = input.kind === "weapon" ? 2000 : 1000;
  const pricedBonusEquivalent = abpWeaponArmorPricing
    ? specialBonusEquivalent
    : totalEffectiveBonus;
  const enhancementCostGp = pricedBonusEquivalent > 0
    ? pricedBonusEquivalent * pricedBonusEquivalent * bonusCostMultiplier
    : 0;

  const materialSurchargeGp = input.kind === "weapon" && isEnchanted && mat
    ? mat.weaponEnchantmentSurchargeGp
    : 0;

  const magicCostGp = enhancementCostGp + flatAbilityCostGp + materialSurchargeGp;

  const totalPriceGp = basePriceGp
    + masterworkCostGp
    + magicCostGp;

  const marketPriceGp = mundaneCostGp + magicCostGp;
  const craftCostGp = mundaneCostGp + Math.floor(magicCostGp / 2);

  // CRB pp. 462, 468: CL = max(3 * baseEnhancement, max(ability CLs))
  let casterLevel = 0;
  let auraSchool: AuraSchoolCode | null = null;
  if (isEnchanted) {
    const baseEnhCl = Math.max(0, input.baseEnhancement) * 3;
    const defaultSchool: AuraSchoolCode = input.kind === "weapon" ? "evo" : "abj";
    casterLevel = baseEnhCl;
    auraSchool = defaultSchool;

    let highestAbilityCl = -1;
    let highestAbilitySchool: AuraSchoolCode | null = null;
    for (const entry of resolvedClEntries) {
      if (entry.casterLevel > highestAbilityCl) {
        highestAbilityCl = entry.casterLevel;
        highestAbilitySchool = entry.auraSchool;
      }
    }
    if (highestAbilityCl >= casterLevel && highestAbilitySchool !== null) {
      casterLevel = highestAbilityCl;
      auraSchool = highestAbilitySchool;
    }
  }
  const auraStrength = getAuraStrengthFromCasterLevel(casterLevel);

  return {
    legal: errors.length === 0,
    errors,
    kind: input.kind,
    baseEnhancement: input.baseEnhancement,
    specialBonusEquivalent,
    totalEffectiveBonus,
    basePriceGp,
    masterworkCostGp,
    materialBaseCostGp,
    mundaneCostGp,
    enhancementCostGp,
    flatAbilityCostGp,
    materialSurchargeGp,
    totalPriceGp,
    marketPriceGp,
    craftCostGp,
    casterLevel,
    auraStrength,
    auraSchool,
    resolvedAbilityIds,
  };
}

/**
 * Return extra elemental burst critical hit dice (CRB p. 469).
 * Burst dice are NOT multiplied again by the weapon's critical multiplier.
 */
export function evaluateBurstCritBonusDice(critMultiplier: number): "1d10" | "2d10" | "3d10" | null {
  if (!Number.isFinite(critMultiplier) || critMultiplier < 2) return null;
  if (critMultiplier < 3) return "1d10";
  if (critMultiplier < 4) return "2d10";
  return "3d10";
}
