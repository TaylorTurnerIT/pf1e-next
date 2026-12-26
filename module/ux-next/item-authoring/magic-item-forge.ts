/**
 * PF1e-Next Pure-TypeScript Magic Item Forge Controller.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 * Provenance: original_book_verified: false (mirrors module/rules/materials-and-enchantments.ts,
 * CRB pp. 154, 462–469, 549, and docs/CUSTOM_ITEM_AND_ABILITY_AUTHORING_SPEC.md Flow C).
 */

import type { PF1RuleElementSource } from "../../engine/types";
import {
  ARMOR_SHIELD_ENCHANTMENTS,
  SPECIAL_MATERIALS,
  WEAPON_ENCHANTMENTS,
  evaluateEnchantmentBudget,
  evaluateWeaponMaterialProfile,
  normalizeArmorShieldEnchantmentId,
  normalizeMaterialId,
  normalizeWeaponEnchantmentId,
  type ArmorCategory,
  type ArmorShieldEnchantmentDef,
  type ArmorShieldEnchantmentId,
  type AuraSchoolCode,
  type AuraStrength,
  type CanonicalMaterialId,
  type EnchantmentBudgetResult,
  type EnchantmentRoleCategory,
  type EquipmentKind,
  type SpecialMaterialDef,
  type WeaponEnchantmentDef,
  type WeaponEnchantmentId,
} from "../../rules/materials-and-enchantments";

/* -------------------------------------------------------------------------- */
/*  Constants & Labels                                                        */
/* -------------------------------------------------------------------------- */

export const FORGE_QUALITY_STEPS = ["mundane", "masterwork", 1, 2, 3, 4, 5] as const;
export type ForgeQualityStep = (typeof FORGE_QUALITY_STEPS)[number];

export type SpecialAbilityCostTierFilter = "all" | "1" | "2" | "3+" | "flat";

export type ForgeMaterialGroupKey = "standard" | "common-special" | "exotic-primitive";

export const FORGE_MATERIAL_GROUP_LABELS: Readonly<Record<ForgeMaterialGroupKey, string>> = Object.freeze({
  standard: "Standard",
  "common-special": "Common Special",
  "exotic-primitive": "Exotic & Primitive",
});

/**
 * Core PF1e special materials promoted into the "Common Special" optgroup.
 * `magic` and `epic` intrinsic addon materials are ALWAYS excluded from the Forge picker.
 */
const COMMON_SPECIAL_MATERIAL_IDS: readonly CanonicalMaterialId[] = [
  "mithral",
  "adamantine",
  "coldIron",
  "alchemicalSilver",
  "darkwood",
  "darkleafCloth",
  "dragonhide",
];

const EXCLUDED_FORGE_ADDON_MATERIALS = new Set<CanonicalMaterialId>(["magic", "epic"]);

export const ENCHANTMENT_ROLE_ORDER: readonly EnchantmentRoleCategory[] = [
  "elemental",
  "alignment",
  "combat-crit",
  "defense-saves",
  "utility",
];

export const ENCHANTMENT_ROLE_LABELS: Readonly<Record<EnchantmentRoleCategory, string>> = Object.freeze({
  elemental: "Elemental",
  alignment: "Alignment",
  "combat-crit": "Combat & Crit",
  "defense-saves": "Defense & Saves",
  utility: "Stealth & Utility",
});

export const AURA_SCHOOL_LABELS: Readonly<Record<AuraSchoolCode, string>> = Object.freeze({
  abj: "Abjuration",
  con: "Conjuration",
  div: "Divination",
  enc: "Enchantment",
  evo: "Evocation",
  ill: "Illusion",
  nec: "Necromancy",
  trs: "Transmutation",
  uni: "Universal",
});

export const AURA_STRENGTH_LABELS: Readonly<Record<AuraStrength, string>> = Object.freeze({
  none: "None",
  faint: "Faint",
  moderate: "Moderate",
  strong: "Strong",
  overwhelming: "Overwhelming",
});

export interface ForgeChoiceOption {
  readonly value: string;
  readonly label: string;
}

export const BANE_CREATURE_TYPE_CHOICES: readonly ForgeChoiceOption[] = Object.freeze([
  { value: "aberration", label: "Aberrations" },
  { value: "animal", label: "Animals" },
  { value: "construct", label: "Constructs" },
  { value: "dragon", label: "Dragons" },
  { value: "fey", label: "Fey" },
  { value: "humanoid:dwarf", label: "Humanoids (Dwarf)" },
  { value: "humanoid:elf", label: "Humanoids (Elf)" },
  { value: "humanoid:giant", label: "Humanoids (Giant)" },
  { value: "humanoid:goblinoid", label: "Humanoids (Goblinoid)" },
  { value: "humanoid:human", label: "Humanoids (Human)" },
  { value: "humanoid:orc", label: "Humanoids (Orc)" },
  { value: "magical-beast", label: "Magical Beasts" },
  { value: "monstrous-humanoid", label: "Monstrous Humanoids" },
  { value: "ooze", label: "Oozes" },
  { value: "outsider:chaotic", label: "Outsiders (Chaotic)" },
  { value: "outsider:evil", label: "Outsiders (Evil)" },
  { value: "outsider:good", label: "Outsiders (Good)" },
  { value: "outsider:lawful", label: "Outsiders (Lawful)" },
  { value: "outsider:native", label: "Outsiders (Native)" },
  { value: "plant", label: "Plants" },
  { value: "undead", label: "Undead" },
  { value: "vermin", label: "Vermin" },
]);

export const ENERGY_RESISTANCE_TYPE_CHOICES: readonly ForgeChoiceOption[] = Object.freeze([
  { value: "acid", label: "Acid" },
  { value: "cold", label: "Cold" },
  { value: "electricity", label: "Electricity" },
  { value: "fire", label: "Fire" },
  { value: "sonic", label: "Sonic" },
]);

export interface AbilityChoiceConfig {
  readonly flag: string;
  readonly label: string;
  readonly defaultValue: string;
  readonly options: readonly ForgeChoiceOption[];
}

export function getAbilityChoiceConfig(kind: EquipmentKind, abilityId: string): AbilityChoiceConfig | null {
  if (kind === "weapon") {
    const id = normalizeWeaponEnchantmentId(abilityId);
    if (id === "bane") {
      return {
        flag: "baneTarget",
        label: "Designated Foe",
        defaultValue: "undead",
        options: BANE_CREATURE_TYPE_CHOICES,
      };
    }
    return null;
  }

  const id = normalizeArmorShieldEnchantmentId(abilityId);
  if (id === "energyResistanceMinor" || id === "energyResistanceImproved" || id === "energyResistanceGreater") {
    return {
      flag: "energyType",
      label: "Energy Type",
      defaultValue: "fire",
      options: ENERGY_RESISTANCE_TYPE_CHOICES,
    };
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/*  State & Item Snapshot Interfaces                                          */
/* -------------------------------------------------------------------------- */

export interface ForgeFlagData {
  readonly schemaVersion: 1;
  readonly original_book_verified: false;
  readonly kind: EquipmentKind;
  readonly abilityIds: readonly string[];
  readonly choices: Readonly<Record<string, string>>;
  readonly priceOverride: {
    readonly locked: boolean;
    readonly marketPriceGp: number | null;
  };
  readonly computed?: {
    readonly totalEffectiveBonus: number;
    readonly mundaneCostGp: number;
    readonly marketPriceGp: number;
    readonly craftCostGp: number;
    readonly casterLevel: number;
    readonly auraStrength: AuraStrength;
    readonly auraSchool: AuraSchoolCode | null;
  };
}

export interface ForgeItemSnapshot {
  readonly id?: string;
  readonly name?: string;
  readonly type: "weapon" | "equipment";
  readonly system?: {
    readonly subType?: string;
    readonly weaponSubtype?: string;
    readonly equipmentSubtype?: string;
    readonly masterwork?: boolean;
    readonly enh?: number | null;
    readonly cl?: number | null;
    readonly aura?: { readonly school?: string; readonly custom?: boolean };
    readonly price?: { readonly base?: number; readonly unit?: string };
    readonly weight?: { readonly value?: number };
    readonly properties?: Iterable<string> | Readonly<Record<string, boolean>>;
    readonly damageTypes?: readonly string[];
    readonly material?: {
      readonly base?: { readonly value?: string; readonly custom?: boolean };
      readonly normal?: { readonly value?: string; readonly custom?: boolean };
      readonly addon?: Iterable<string>;
    };
    readonly armor?: {
      readonly value?: number;
      readonly dex?: number | null;
      readonly acp?: number;
      readonly enh?: number | null;
      readonly material?: {
        readonly base?: { readonly value?: string; readonly custom?: boolean };
        readonly normal?: { readonly value?: string; readonly custom?: boolean };
        readonly addon?: Iterable<string>;
      };
    };
    readonly mods?: Readonly<Record<string, {
      readonly type?: string;
      readonly name?: string;
      readonly price?: { readonly enh?: number; readonly value?: number; readonly unit?: string };
    }>>;
    readonly rules?: readonly PF1RuleElementSource[];
  };
  readonly flags?: {
    readonly "pf1-next"?: {
      readonly forge?: Partial<ForgeFlagData>;
      readonly enchantments?: readonly string[];
      readonly choices?: Readonly<Record<string, string>>;
      readonly isDoubleWeapon?: boolean;
    };
  };
}

export interface MagicItemForgeState {
  readonly kind: EquipmentKind;
  readonly quality: ForgeQualityStep;
  readonly materialId: string | null;
  readonly addonMaterials: readonly string[];
  readonly specialAbilityIds: readonly string[];
  readonly abilityChoices: Readonly<Record<string, string>>;
  readonly basePriceGp: number;
  readonly baseWeightLb: number;
  readonly priceOverrideLocked: boolean;
  readonly manualPriceGp: number | null;
  readonly armorCategory?: ArmorCategory;
  readonly damageTypes?: readonly string[];
  readonly isRanged?: boolean;
  readonly isFinesseable?: boolean;
  readonly weaponHandedness?: "light" | "1h" | "2h";
  readonly isDoubleWeapon?: boolean;
  readonly original_book_verified: false;
}

export interface ForgeActionResult {
  readonly state: MagicItemForgeState;
  readonly changed: boolean;
  readonly error?: string;
  readonly replacedAbilityId?: string;
}

/* -------------------------------------------------------------------------- */
/*  Quality & DR Bypass Helpers                                               */
/* -------------------------------------------------------------------------- */

export function getBaseEnhancementFromQuality(quality: ForgeQualityStep): number {
  return typeof quality === "number" ? quality : 0;
}

export function isMasterworkQuality(quality: ForgeQualityStep): boolean {
  return quality === "masterwork" || (typeof quality === "number" && quality >= 1);
}

export function fieldsToForgeQuality(
  masterwork: boolean,
  baseEnhancement: number | null | undefined,
): ForgeQualityStep {
  const enh = typeof baseEnhancement === "number" && Number.isInteger(baseEnhancement)
    ? Math.max(0, Math.min(5, baseEnhancement))
    : 0;
  if (enh >= 1 && enh <= 5) {
    return enh as ForgeQualityStep;
  }
  return masterwork ? "masterwork" : "mundane";
}

export function formatQualityLabel(quality: ForgeQualityStep): string {
  if (quality === "mundane") return "Mundane";
  if (quality === "masterwork") return "Masterwork";
  return `+${quality}`;
}

/**
 * CRB p. 468 enhancement bonus DR bypass milestones:
 * +1 magic, +3 cold iron / alchemical silver, +4 adamantine (DR-only, not hardness), +5 alignment.
 */
export function getEnhancementDrBypassMilestones(baseEnhancement: number): readonly string[] {
  if (!Number.isFinite(baseEnhancement) || baseEnhancement < 1) return [];
  const traits: string[] = ["magic"];
  if (baseEnhancement >= 3) {
    traits.push("coldIron", "alchemicalSilver");
  }
  if (baseEnhancement >= 4) {
    traits.push("adamantine");
  }
  if (baseEnhancement >= 5) {
    traits.push("alignment");
  }
  return traits;
}

export function formatAuraLabel(strength: AuraStrength, school: AuraSchoolCode | null): string {
  if (strength === "none" || !school) return "None";
  return `${AURA_STRENGTH_LABELS[strength]} ${AURA_SCHOOL_LABELS[school]}`;
}

/* -------------------------------------------------------------------------- */
/*  Grouped Special Materials Catalog                                         */
/* -------------------------------------------------------------------------- */

export interface ForgeMaterialOption {
  readonly id: string;
  readonly name: string;
  readonly group: ForgeMaterialGroupKey;
  readonly isCustomRegistry: boolean;
  readonly isAddon: boolean;
  readonly masterworkIncluded: boolean;
  readonly summary: string | null;
}

export interface ForgeMaterialGroup {
  readonly key: ForgeMaterialGroupKey;
  readonly label: string;
  readonly options: readonly ForgeMaterialOption[];
}

export function getMaterialImpactSummary(
  materialId: string | null | undefined,
  context: {
    readonly kind: EquipmentKind;
    readonly armorCategory?: ArmorCategory;
    readonly damageTypes?: readonly string[];
    readonly isRanged?: boolean;
  },
): string | null {
  if (!materialId) return null;
  const canonical = normalizeMaterialId(materialId);
  if (!canonical) return null;
  const mat = SPECIAL_MATERIALS[canonical];
  if (mat.category === "base" || EXCLUDED_FORGE_ADDON_MATERIALS.has(canonical)) return null;

  const parts: string[] = [];

  if (context.kind === "weapon") {
    const profile = evaluateWeaponMaterialProfile({
      damageTypes: context.damageTypes ?? [],
      materialId: canonical,
      isRangedLauncher: context.isRanged === true,
    });
    if (profile.drBypassTraits.length > 0) {
      parts.push(`Bypasses DR/${profile.drBypassTraits.join(", ")}`);
    }
    if (profile.ignoresHardnessBelow !== null) {
      parts.push(`Ignores hardness < ${profile.ignoresHardnessBelow}`);
    }
    if (profile.damagePenalty < 0) {
      parts.push(`${profile.damagePenalty} damage (S/P)`);
    }
    if (mat.weaponBasePriceMultiplier && mat.weaponBasePriceMultiplier !== 1) {
      parts.push(`${mat.weaponBasePriceMultiplier}× base price`);
    }
    if (mat.weaponEnchantmentSurchargeGp > 0) {
      parts.push(`+${mat.weaponEnchantmentSurchargeGp.toLocaleString("en-US")} gp to enchant`);
    }
    if (mat.weightMultiplier !== 1) {
      parts.push(`${Math.round(mat.weightMultiplier * 100)}% weight`);
    }
    if (mat.masterworkIncluded) {
      parts.push("Always masterwork");
    }
  } else {
    const isShield = context.kind === "shield";
    const acpRed = isShield ? mat.shieldAcpReduction : mat.armorAcpReduction;
    const maxDexBonus = isShield ? mat.shieldMaxDexBonus : mat.armorMaxDexBonus;
    const asfDelta = isShield ? mat.shieldAsfDelta : mat.armorAsfDelta;

    if (acpRed > 0) parts.push(`ACP -${acpRed}`);
    if (maxDexBonus > 0) parts.push(`Max Dex +${maxDexBonus}`);
    if (asfDelta !== 0) parts.push(`ASF ${asfDelta > 0 ? `+${asfDelta}` : asfDelta}%`);
    if (!isShield && mat.reducesMovementCategory) {
      parts.push("1 category lighter for movement (not proficiency)");
    }
    if (!isShield && mat.armorDrByCategory && context.armorCategory) {
      const drVal = mat.armorDrByCategory[context.armorCategory];
      if (drVal > 0) parts.push(`DR ${drVal}/—`);
    } else if (!isShield && mat.armorDrByCategory) {
      parts.push("DR 1/2/3/—");
    }
    if (mat.isNonMetal) parts.push("Non-metal (Druid-safe)");
    if (mat.weightMultiplier !== 1) parts.push(`${Math.round(mat.weightMultiplier * 100)}% weight`);
    if (mat.masterworkIncluded) parts.push("Always masterwork");
  }

  return parts.length > 0 ? parts.join(" · ") : `${mat.name} (Hardness ${mat.hardness})`;
}

/**
 * Build the grouped Special Materials catalog for the Magic Item Forge `<select>` optgroups.
 * - Excludes intrinsic `category: "addon"` materials (`magic`, `epic`).
 * - Groups into `Standard`, `Common Special`, and `Exotic & Primitive`.
 * - Preserves unrecognized/custom registry material IDs without wiping them.
 */
export function getGroupedMaterialsForForge(
  kind: EquipmentKind,
  currentMaterialId?: string | null,
): readonly ForgeMaterialGroup[] {
  const standard: ForgeMaterialOption[] = [];
  const commonSpecial: ForgeMaterialOption[] = [];
  const exoticPrimitive: ForgeMaterialOption[] = [];

  const commonSet = new Set<CanonicalMaterialId>(COMMON_SPECIAL_MATERIAL_IDS);

  const makeOption = (mat: SpecialMaterialDef, group: ForgeMaterialGroupKey): ForgeMaterialOption => ({
    id: mat.id,
    name: mat.name,
    group,
    isCustomRegistry: false,
    isAddon: mat.isAddon,
    masterworkIncluded: mat.masterworkIncluded,
    summary: getMaterialImpactSummary(mat.id, { kind }),
  });

  // Preserve canonical order inside Common Special
  for (const id of COMMON_SPECIAL_MATERIAL_IDS) {
    const mat = SPECIAL_MATERIALS[id];
    if (!mat || EXCLUDED_FORGE_ADDON_MATERIALS.has(mat.id)) continue;
    if (!mat.allowed[kind]) continue;
    commonSpecial.push(makeOption(mat, "common-special"));
  }

  for (const mat of Object.values(SPECIAL_MATERIALS)) {
    if (EXCLUDED_FORGE_ADDON_MATERIALS.has(mat.id)) continue;
    if (commonSet.has(mat.id)) continue;
    if (mat.category === "addon") continue;
    if (!mat.allowed[kind]) continue;

    if (mat.category === "base") {
      standard.push(makeOption(mat, "standard"));
    } else {
      exoticPrimitive.push(makeOption(mat, "exotic-primitive"));
    }
  }

  // Preserve unrecognized/custom pf1.registry.materials entries
  if (typeof currentMaterialId === "string" && currentMaterialId.trim().length > 0) {
    const trimmed = currentMaterialId.trim();
    const canonical = normalizeMaterialId(trimmed);
    const alreadyPresent =
      canonical !== null
      && [...standard, ...commonSpecial, ...exoticPrimitive].some((opt) => opt.id === canonical);

    if (!alreadyPresent && (canonical === null || !EXCLUDED_FORGE_ADDON_MATERIALS.has(canonical))) {
      exoticPrimitive.push({
        id: trimmed,
        name: trimmed,
        group: "exotic-primitive",
        isCustomRegistry: canonical === null,
        isAddon: false,
        masterworkIncluded: false,
        summary: null,
      });
    }
  }

  const groups: ForgeMaterialGroup[] = [];
  if (standard.length > 0) {
    groups.push({ key: "standard", label: FORGE_MATERIAL_GROUP_LABELS.standard, options: standard });
  }
  if (commonSpecial.length > 0) {
    groups.push({ key: "common-special", label: FORGE_MATERIAL_GROUP_LABELS["common-special"], options: commonSpecial });
  }
  if (exoticPrimitive.length > 0) {
    groups.push({
      key: "exotic-primitive",
      label: FORGE_MATERIAL_GROUP_LABELS["exotic-primitive"],
      options: exoticPrimitive,
    });
  }
  return groups;
}

/* -------------------------------------------------------------------------- */
/*  Hydration from Foundry Item Snapshot                                      */
/* -------------------------------------------------------------------------- */

function parseIterableSet(raw: Iterable<string> | Readonly<Record<string, boolean>> | undefined): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  if (typeof (raw as Iterable<string>)[Symbol.iterator] === "function") {
    for (const v of raw as Iterable<string>) {
      if (typeof v === "string" && v.trim()) out.add(v.trim());
    }
  } else {
    for (const [k, v] of Object.entries(raw)) {
      if (v) out.add(k);
    }
  }
  return out;
}

function inferEquipmentKind(item: ForgeItemSnapshot): EquipmentKind {
  if (item.type === "weapon") return "weapon";
  const sub = String(item.system?.subType ?? "").toLowerCase();
  const eqSub = String(item.system?.equipmentSubtype ?? "").toLowerCase();
  if (sub === "shield" || eqSub.includes("shield") || eqSub === "other") {
    return "shield";
  }
  return "armor";
}

function inferArmorCategory(item: ForgeItemSnapshot, kind: EquipmentKind): ArmorCategory | undefined {
  if (kind !== "armor") return undefined;
  const eqSub = String(item.system?.equipmentSubtype ?? "").toLowerCase();
  if (eqSub.includes("heavy")) return "heavy";
  if (eqSub.includes("medium")) return "medium";
  return "light";
}

function inferWeaponHandedness(item: ForgeItemSnapshot): "light" | "1h" | "2h" | undefined {
  if (item.type !== "weapon") return undefined;
  const ws = String(item.system?.weaponSubtype ?? "").toLowerCase();
  if (ws === "light") return "light";
  if (ws === "1h") return "1h";
  if (ws === "2h") return "2h";
  return undefined;
}

export function createInitialForgeState(item: ForgeItemSnapshot): MagicItemForgeState {
  const kind = inferEquipmentKind(item);
  const sys = item.system ?? {};
  const forgeFlag = item.flags?.["pf1-next"]?.forge;

  const rawEnh = kind === "weapon" ? sys.enh : sys.armor?.enh;
  const masterwork = Boolean(sys.masterwork) || (typeof rawEnh === "number" && rawEnh >= 1);
  const quality = fieldsToForgeQuality(masterwork, rawEnh);

  const matContainer = kind === "weapon" ? sys.material : sys.armor?.material;
  const normalMatRaw = typeof matContainer?.normal?.value === "string" && matContainer.normal.value.trim()
    ? matContainer.normal.value.trim()
    : null;
  const addonList = [...parseIterableSet(matContainer?.addon)];

  // If no normal material is set but alchemicalSilver is in addon materials on a weapon, surface it as selected material.
  let materialId: string | null = normalMatRaw;
  if (!materialId && kind === "weapon" && addonList.some((a) => normalizeMaterialId(a) === "alchemicalSilver")) {
    materialId = "alchemicalSilver";
  }

  const rawAbilities = Array.isArray(forgeFlag?.abilityIds)
    ? forgeFlag.abilityIds
    : [];
  const normalizedAbilities: string[] = [];
  for (const rawId of rawAbilities) {
    const id = kind === "weapon"
      ? normalizeWeaponEnchantmentId(rawId)
      : normalizeArmorShieldEnchantmentId(rawId);
    if (id && !normalizedAbilities.includes(id)) {
      normalizedAbilities.push(id);
    }
  }

  const abilityChoices: Record<string, string> = {};
  if (forgeFlag?.choices) {
    for (const [k, v] of Object.entries(forgeFlag.choices)) {
      if (typeof v === "string" && v.trim()) {
        abilityChoices[k] = v.trim();
      }
    }
  }

  const props = parseIterableSet(sys.properties);
  const ws = String(sys.weaponSubtype ?? "").toLowerCase();
  const isRanged = kind === "weapon"
    ? (ws === "ranged" || String(sys.subType ?? "").toLowerCase() === "firearm")
    : undefined;
  const weaponHandedness = inferWeaponHandedness(item);
  const isFinesseable = kind === "weapon"
    ? (props.has("fin") || weaponHandedness === "light")
    : undefined;
  const isDoubleWeapon = kind === "weapon"
    ? (props.has("dbl") || Boolean(item.flags?.["pf1-next"]?.isDoubleWeapon))
    : false;

  const basePriceGp = typeof sys.price?.base === "number" && Number.isFinite(sys.price.base) && sys.price.base >= 0
    ? sys.price.base
    : 0;
  const baseWeightLb = typeof sys.weight?.value === "number" && Number.isFinite(sys.weight.value) && sys.weight.value >= 0
    ? sys.weight.value
    : 0;

  const priceOverrideLocked = Boolean(forgeFlag?.priceOverride?.locked);
  const manualPriceGp = typeof forgeFlag?.priceOverride?.marketPriceGp === "number"
    && Number.isFinite(forgeFlag.priceOverride.marketPriceGp)
    ? forgeFlag.priceOverride.marketPriceGp
    : null;

  return {
    kind,
    quality,
    materialId,
    addonMaterials: addonList,
    specialAbilityIds: normalizedAbilities,
    abilityChoices,
    basePriceGp,
    baseWeightLb,
    priceOverrideLocked,
    manualPriceGp,
    ...(kind === "armor" ? { armorCategory: inferArmorCategory(item, kind) } : {}),
    ...(Array.isArray(sys.damageTypes) ? { damageTypes: [...sys.damageTypes] } : {}),
    ...(isRanged !== undefined ? { isRanged } : {}),
    ...(isFinesseable !== undefined ? { isFinesseable } : {}),
    ...(weaponHandedness !== undefined ? { weaponHandedness } : {}),
    ...(isDoubleWeapon ? { isDoubleWeapon: true } : {}),
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  Catalog Lookup & Compatibility Helpers                                    */
/* -------------------------------------------------------------------------- */

type AnyAbilityDef = WeaponEnchantmentDef | ArmorShieldEnchantmentDef;

function isAlignmentConflictTierGroup(tierGroup: string | null): boolean {
  return tierGroup !== null && tierGroup.startsWith("alignment-");
}

function getAbilityDef(kind: EquipmentKind, rawId: string): AnyAbilityDef | null {
  if (kind === "weapon") {
    const id = normalizeWeaponEnchantmentId(rawId);
    return id ? WEAPON_ENCHANTMENTS[id] : null;
  }
  const id = normalizeArmorShieldEnchantmentId(rawId);
  return id ? ARMOR_SHIELD_ENCHANTMENTS[id] : null;
}

function getAllAbilityDefs(kind: EquipmentKind): readonly AnyAbilityDef[] {
  if (kind === "weapon") {
    return Object.values(WEAPON_ENCHANTMENTS);
  }
  return Object.values(ARMOR_SHIELD_ENCHANTMENTS);
}

function normalizePhysicalDamageType(raw: string): "bludgeoning" | "piercing" | "slashing" | null {
  const c = raw.trim().toLowerCase();
  if (c === "b" || c === "bludgeoning") return "bludgeoning";
  if (c === "p" || c === "piercing") return "piercing";
  if (c === "s" || c === "slashing") return "slashing";
  return null;
}

function checkAbilityCompatibility(
  state: MagicItemForgeState,
  def: AnyAbilityDef,
): { readonly compatible: boolean; readonly reason: string | null } {
  if (state.kind === "weapon") {
    const wDef = def as WeaponEnchantmentDef;
    if (wDef.meleeOnly && state.isRanged === true) {
      return { compatible: false, reason: "Melee weapons only" };
    }
    if (wDef.rangedOnly && state.isRanged === false) {
      return { compatible: false, reason: "Ranged weapons only" };
    }
    if (wDef.requiredDamageTypes && state.damageTypes && state.damageTypes.length > 0) {
      const normalized = state.damageTypes
        .map(normalizePhysicalDamageType)
        .filter((t): t is "bludgeoning" | "piercing" | "slashing" => t !== null);
      if (normalized.length > 0 && !normalized.some((t) => wDef.requiredDamageTypes!.includes(t))) {
        return {
          compatible: false,
          reason: `Requires ${wDef.requiredDamageTypes.join("/")} damage`,
        };
      }
    }
    if (wDef.requiresFinesseable) {
      if (state.isFinesseable === false || (state.weaponHandedness === "2h" && state.isFinesseable !== true)) {
        return { compatible: false, reason: "Requires light or finesseable melee weapon" };
      }
    }
    return { compatible: true, reason: null };
  }

  const aDef = def as ArmorShieldEnchantmentDef;
  if (state.kind === "shield" && !aDef.allowedOn.shield) {
    return { compatible: false, reason: "Armor only" };
  }
  if (state.kind === "armor" && !aDef.allowedOn.armor) {
    return { compatible: false, reason: "Shields only" };
  }
  if (state.kind === "armor" && aDef.lightArmorOnly && state.armorCategory && state.armorCategory !== "light") {
    return { compatible: false, reason: "Light armor only" };
  }
  return { compatible: true, reason: null };
}

function formatAbilityCostLabel(def: AnyAbilityDef): string {
  if (def.equivalentBonus > 0 && def.flatPriceGp > 0) {
    return `+${def.equivalentBonus} / +${def.flatPriceGp.toLocaleString("en-US")} gp`;
  }
  if (def.equivalentBonus > 0) {
    return `+${def.equivalentBonus}`;
  }
  return `+${def.flatPriceGp.toLocaleString("en-US")} gp`;
}

function computeCurrentEffectiveBonus(state: MagicItemForgeState): number {
  let total = getBaseEnhancementFromQuality(state.quality);
  for (const rawId of state.specialAbilityIds) {
    const def = getAbilityDef(state.kind, rawId);
    if (def) total += def.equivalentBonus;
  }
  return total;
}

/* -------------------------------------------------------------------------- */
/*  State Transitions (Pure Immutable Actions)                                */
/* -------------------------------------------------------------------------- */

export function setForgeQuality(
  state: MagicItemForgeState,
  quality: ForgeQualityStep,
): MagicItemForgeState {
  const canonicalMat = state.materialId ? normalizeMaterialId(state.materialId) : null;
  const mat = canonicalMat ? SPECIAL_MATERIALS[canonicalMat] : null;
  const normalizedQuality: ForgeQualityStep =
    quality === "mundane" && mat?.masterworkIncluded
      ? "masterwork"
      : quality;

  return {
    ...state,
    quality: normalizedQuality,
  };
}

export function setForgeMaterial(
  state: MagicItemForgeState,
  materialId: string | null,
): MagicItemForgeState {
  const trimmed = typeof materialId === "string" && materialId.trim().length > 0
    ? materialId.trim()
    : null;
  const canonical = trimmed ? normalizeMaterialId(trimmed) : null;
  const mat = canonical ? SPECIAL_MATERIALS[canonical] : null;

  // Never allow intrinsic magic/epic addons to be chosen as base material.
  if (canonical && EXCLUDED_FORGE_ADDON_MATERIALS.has(canonical)) {
    return state;
  }

  // Materials that include masterwork upgrade a mundane item to masterwork automatically.
  const nextQuality: ForgeQualityStep =
    mat?.masterworkIncluded && state.quality === "mundane"
      ? "masterwork"
      : state.quality;

  // Strip incompatible addons, and remove alchemicalSilver if switching away from it.
  const incompatibleSet = new Set<string>(mat?.incompatibleWith ?? []);
  const switchingAwayFromSilver =
    normalizeMaterialId(state.materialId) === "alchemicalSilver" && canonical !== "alchemicalSilver";
  const nextAddons = state.addonMaterials.filter((a) => {
    const aNorm = normalizeMaterialId(a);
    if (switchingAwayFromSilver && aNorm === "alchemicalSilver") return false;
    return aNorm === null || !incompatibleSet.has(aNorm);
  });

  return {
    ...state,
    materialId: canonical ?? trimmed,
    quality: nextQuality,
    addonMaterials: nextAddons,
  };
}

export function setPriceOverride(
  state: MagicItemForgeState,
  locked: boolean,
  manualPriceGp?: number | null,
): MagicItemForgeState {
  const sanitized = typeof manualPriceGp === "number" && Number.isFinite(manualPriceGp) && manualPriceGp >= 0
    ? manualPriceGp
    : state.manualPriceGp;
  return {
    ...state,
    priceOverrideLocked: locked,
    manualPriceGp: locked ? (sanitized ?? evaluateForgeState(state).budget.marketPriceGp) : null,
  };
}

export function setBasePriceGp(state: MagicItemForgeState, basePriceGp: number): MagicItemForgeState {
  const valid = Number.isFinite(basePriceGp) && basePriceGp >= 0 ? basePriceGp : 0;
  return { ...state, basePriceGp: valid };
}

export function setBaseWeightLb(state: MagicItemForgeState, baseWeightLb: number): MagicItemForgeState {
  const valid = Number.isFinite(baseWeightLb) && baseWeightLb >= 0 ? baseWeightLb : 0;
  return { ...state, baseWeightLb: valid };
}

/**
 * Add a special ability, supporting:
 * - Minimum `+1` enhancement guard (CRB pp. 462, 468)
 * - Item eligibility checks (`meleeOnly`, `rangedOnly`, `requiredDamageTypes`, `requiresFinesseable`, `allowedOn`, `lightArmorOnly`)
 * - One-click `tierGroup` upgrade/swap (e.g., `Flaming -> Flaming Burst`, `Light -> Moderate Fortification`) with choice carry-over
 * - Opposed alignment conflict guard (`Holy` vs `Unholy`, `Axiomatic` vs `Anarchic`)
 * - `+10` effective bonus cap accounting for swapped `tierGroup` bonus delta
 */
export function addSpecialAbility(
  state: MagicItemForgeState,
  rawAbilityId: string,
  choiceValue?: string,
): ForgeActionResult {
  const def = getAbilityDef(state.kind, rawAbilityId);
  if (!def) {
    return { state, changed: false, error: `Unknown ${state.kind} special ability "${rawAbilityId}"` };
  }

  const baseEnh = getBaseEnhancementFromQuality(state.quality);
  if (baseEnh < 1) {
    return {
      state,
      changed: false,
      error: "Requires at least +1 enhancement before adding special abilities",
    };
  }

  if (state.specialAbilityIds.includes(def.id)) {
    return { state, changed: false };
  }

  const compat = checkAbilityCompatibility(state, def);
  if (!compat.compatible) {
    return {
      state,
      changed: false,
      error: compat.reason ?? `Special ability "${def.name}" is incompatible with this item`,
    };
  }

  // Check existing abilities in the same tierGroup (upgrade ladder vs opposed alignment conflict)
  let replacedDef: AnyAbilityDef | null = null;
  if (def.tierGroup !== null) {
    for (const existingId of state.specialAbilityIds) {
      const existingDef = getAbilityDef(state.kind, existingId);
      if (existingDef && existingDef.tierGroup === def.tierGroup) {
        if (isAlignmentConflictTierGroup(def.tierGroup)) {
          return {
            state,
            changed: false,
            error: `Conflicts with ${existingDef.name}`,
          };
        }
        replacedDef = existingDef;
        break;
      }
    }
  }

  const currentTotal = computeCurrentEffectiveBonus(state);
  const netDelta = def.equivalentBonus - (replacedDef?.equivalentBonus ?? 0);
  if (currentTotal + netDelta > 10) {
    return {
      state,
      changed: false,
      error: `Exceeds +10 effective enhancement cap (would be +${currentTotal + netDelta})`,
    };
  }

  const nextAbilityIds = replacedDef
    ? state.specialAbilityIds.map((id) => (id === replacedDef!.id ? def.id : id))
    : [...state.specialAbilityIds, def.id];

  const nextChoices: Record<string, string> = { ...state.abilityChoices };
  let carriedChoice: string | undefined;
  if (replacedDef) {
    carriedChoice = nextChoices[replacedDef.id];
    delete nextChoices[replacedDef.id];
  }

  const choiceConfig = getAbilityChoiceConfig(state.kind, def.id);
  if (choiceConfig) {
    nextChoices[def.id] = choiceValue?.trim() || carriedChoice || choiceConfig.defaultValue;
  }

  return {
    state: {
      ...state,
      specialAbilityIds: nextAbilityIds,
      abilityChoices: nextChoices,
    },
    changed: true,
    ...(replacedDef ? { replacedAbilityId: replacedDef.id } : {}),
  };
}

export function removeSpecialAbility(
  state: MagicItemForgeState,
  rawAbilityId: string,
): ForgeActionResult {
  const def = getAbilityDef(state.kind, rawAbilityId);
  const targetId = def?.id ?? rawAbilityId;
  if (!state.specialAbilityIds.includes(targetId)) {
    return { state, changed: false };
  }
  const nextAbilityIds = state.specialAbilityIds.filter((id) => id !== targetId);
  const nextChoices = { ...state.abilityChoices };
  delete nextChoices[targetId];
  return {
    state: {
      ...state,
      specialAbilityIds: nextAbilityIds,
      abilityChoices: nextChoices,
    },
    changed: true,
  };
}

export function setAbilityChoice(
  state: MagicItemForgeState,
  rawAbilityId: string,
  choiceValue: string,
): MagicItemForgeState {
  const def = getAbilityDef(state.kind, rawAbilityId);
  const targetId = def?.id ?? rawAbilityId;
  if (!state.specialAbilityIds.includes(targetId)) return state;
  return {
    ...state,
    abilityChoices: {
      ...state.abilityChoices,
      [targetId]: choiceValue.trim(),
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  Hybrid Special Abilities Picker                                           */
/* -------------------------------------------------------------------------- */

export interface SpecialAbilityFilterQuery {
  readonly search?: string;
  readonly costTier?: SpecialAbilityCostTierFilter;
  readonly showIncompatible?: boolean;
}

export type AbilityPickerStatusKind =
  | "selected"
  | "available"
  | "upgrades"
  | "downgrades"
  | "conflicts"
  | "over-budget"
  | "requires-enh"
  | "incompatible";

export interface ForgeAbilityPickerRow {
  readonly id: string;
  readonly name: string;
  readonly equivalentBonus: number;
  readonly flatPriceGp: number;
  readonly costLabel: string;
  readonly casterLevel: number;
  readonly auraSchool: AuraSchoolCode;
  readonly roleCategory: EnchantmentRoleCategory;
  readonly roleLabel: string;
  readonly summary: string;
  readonly tierGroup: string | null;
  readonly selected: boolean;
  readonly compatible: boolean;
  readonly incompatibilityReason: string | null;
  readonly tierSwapTargetId: string | null;
  readonly tierSwapTargetName: string | null;
  readonly conflictsWithId: string | null;
  readonly conflictsWithName: string | null;
  readonly netBonusDelta: number;
  readonly overBudget: boolean;
  readonly requiresEnhancement: boolean;
  readonly selectable: boolean;
  readonly statusKind: AbilityPickerStatusKind;
  readonly statusLabel: string | null;
}

export interface ForgeAbilityRoleGroup {
  readonly roleCategory: EnchantmentRoleCategory;
  readonly label: string;
  readonly items: readonly ForgeAbilityPickerRow[];
}

export interface SpecialAbilityPickerResult {
  readonly items: readonly ForgeAbilityPickerRow[];
  readonly groups: readonly ForgeAbilityRoleGroup[];
  readonly hiddenIncompatibleCount: number;
  readonly totalMatchingCount: number;
}

function matchesCostTier(def: AnyAbilityDef, tier: SpecialAbilityCostTierFilter): boolean {
  switch (tier) {
    case "all":
      return true;
    case "1":
      return def.equivalentBonus === 1 && def.flatPriceGp === 0;
    case "2":
      return def.equivalentBonus === 2 && def.flatPriceGp === 0;
    case "3+":
      return def.equivalentBonus >= 3;
    case "flat":
      return def.equivalentBonus === 0 && def.flatPriceGp > 0;
  }
}

function isUpgradeOver(candidate: AnyAbilityDef, existing: AnyAbilityDef): boolean {
  if (candidate.equivalentBonus !== existing.equivalentBonus) {
    return candidate.equivalentBonus > existing.equivalentBonus;
  }
  return candidate.flatPriceGp > existing.flatPriceGp;
}

/**
 * Filter, annotate, and role-group Special Abilities for the Hybrid Combobox/Popover.
 */
export function filterSpecialAbilities(
  state: MagicItemForgeState,
  query: SpecialAbilityFilterQuery = {},
): SpecialAbilityPickerResult {
  const searchTerm = (query.search ?? "").trim().toLowerCase();
  const costTier: SpecialAbilityCostTierFilter = query.costTier ?? "all";
  const showIncompatible = Boolean(query.showIncompatible);

  const baseEnh = getBaseEnhancementFromQuality(state.quality);
  const currentTotal = computeCurrentEffectiveBonus(state);
  const selectedSet = new Set<string>(state.specialAbilityIds);

  const selectedByTierGroup = new Map<string, AnyAbilityDef>();
  for (const selectedId of state.specialAbilityIds) {
    const sDef = getAbilityDef(state.kind, selectedId);
    if (sDef?.tierGroup) {
      selectedByTierGroup.set(sDef.tierGroup, sDef);
    }
  }

  let hiddenIncompatibleCount = 0;
  const visibleRows: ForgeAbilityPickerRow[] = [];

  for (const def of getAllAbilityDefs(state.kind)) {
    if (!matchesCostTier(def, costTier)) continue;

    const roleLabel = ENCHANTMENT_ROLE_LABELS[def.roleCategory];
    const costLabel = formatAbilityCostLabel(def);

    if (searchTerm.length > 0) {
      const haystack = `${def.name} ${def.id} ${def.summary} ${roleLabel} ${costLabel}`.toLowerCase();
      if (!haystack.includes(searchTerm)) continue;
    }

    const compat = checkAbilityCompatibility(state, def);
    if (!compat.compatible && !showIncompatible) {
      hiddenIncompatibleCount += 1;
      continue;
    }

    const selected = selectedSet.has(def.id);
    const sameGroupExisting =
      !selected && def.tierGroup !== null ? (selectedByTierGroup.get(def.tierGroup) ?? null) : null;

    let tierSwapTargetId: string | null = null;
    let tierSwapTargetName: string | null = null;
    let conflictsWithId: string | null = null;
    let conflictsWithName: string | null = null;

    if (sameGroupExisting) {
      if (isAlignmentConflictTierGroup(def.tierGroup)) {
        conflictsWithId = sameGroupExisting.id;
        conflictsWithName = sameGroupExisting.name;
      } else {
        tierSwapTargetId = sameGroupExisting.id;
        tierSwapTargetName = sameGroupExisting.name;
      }
    }

    const netBonusDelta = selected
      ? 0
      : def.equivalentBonus - (tierSwapTargetId && sameGroupExisting ? sameGroupExisting.equivalentBonus : 0);
    const requiresEnhancement = baseEnh < 1;
    const overBudget = !selected && !requiresEnhancement && (currentTotal + netBonusDelta > 10);

    let statusKind: AbilityPickerStatusKind;
    let statusLabel: string | null;

    if (selected) {
      statusKind = "selected";
      statusLabel = "Added";
    } else if (!compat.compatible) {
      statusKind = "incompatible";
      statusLabel = compat.reason;
    } else if (requiresEnhancement) {
      statusKind = "requires-enh";
      statusLabel = "Requires +1 enhancement";
    } else if (conflictsWithName) {
      statusKind = "conflicts";
      statusLabel = `Conflicts with ${conflictsWithName}`;
    } else if (overBudget) {
      const deficit = currentTotal + netBonusDelta - 10;
      statusKind = "over-budget";
      statusLabel = `Needs +${deficit} budget`;
    } else if (tierSwapTargetName && sameGroupExisting) {
      const upgrades = isUpgradeOver(def, sameGroupExisting);
      statusKind = upgrades ? "upgrades" : "downgrades";
      statusLabel = upgrades ? `Upgrades ${tierSwapTargetName}` : `Replaces ${tierSwapTargetName}`;
    } else {
      statusKind = "available";
      statusLabel = null;
    }

    const selectable =
      !selected
      && compat.compatible
      && !requiresEnhancement
      && !overBudget
      && conflictsWithId === null;

    visibleRows.push({
      id: def.id,
      name: def.name,
      equivalentBonus: def.equivalentBonus,
      flatPriceGp: def.flatPriceGp,
      costLabel,
      casterLevel: def.casterLevel,
      auraSchool: def.auraSchool,
      roleCategory: def.roleCategory,
      roleLabel,
      summary: def.summary,
      tierGroup: def.tierGroup,
      selected,
      compatible: compat.compatible,
      incompatibilityReason: compat.reason,
      tierSwapTargetId,
      tierSwapTargetName,
      conflictsWithId,
      conflictsWithName,
      netBonusDelta,
      overBudget,
      requiresEnhancement,
      selectable,
      statusKind,
      statusLabel,
    });
  }

  const groups: ForgeAbilityRoleGroup[] = [];
  for (const roleCategory of ENCHANTMENT_ROLE_ORDER) {
    const items = visibleRows.filter((row) => row.roleCategory === roleCategory);
    if (items.length > 0) {
      groups.push({
        roleCategory,
        label: ENCHANTMENT_ROLE_LABELS[roleCategory],
        items,
      });
    }
  }

  return {
    items: visibleRows,
    groups,
    hiddenIncompatibleCount,
    totalMatchingCount: visibleRows.length,
  };
}

/* -------------------------------------------------------------------------- */
/*  Forge Evaluation & Live Metric Strip                                      */
/* -------------------------------------------------------------------------- */

export interface ForgeSelectedAbilityView {
  readonly id: string;
  readonly name: string;
  readonly costLabel: string;
  readonly equivalentBonus: number;
  readonly flatPriceGp: number;
  readonly summary: string;
  readonly choiceConfig: AbilityChoiceConfig | null;
  readonly selectedChoice: string | null;
}

export interface ForgeEvaluationView {
  readonly budget: EnchantmentBudgetResult;
  readonly isCustomRegistryMaterial: boolean;
  readonly displayMarketPriceGp: number;
  readonly displayCraftCostGp: number;
  readonly effectiveBonusCap: 10;
  readonly remainingBonusBudget: number;
  readonly canAddSpecialAbilities: boolean;
  readonly enhancementDrBypass: readonly string[];
  readonly materialDrBypass: readonly string[];
  readonly combinedDrBypass: readonly string[];
  readonly auraLabel: string;
  readonly materialImpactSummary: string | null;
  readonly doubleWeaponWarning: string | null;
  readonly selectedAbilities: readonly ForgeSelectedAbilityView[];
  readonly original_book_verified: false;
}

export function evaluateForgeState(state: MagicItemForgeState): ForgeEvaluationView {
  const baseEnhancement = getBaseEnhancementFromQuality(state.quality);
  const canonicalMaterialId = state.materialId ? normalizeMaterialId(state.materialId) : null;
  const isCustomRegistryMaterial = Boolean(state.materialId && canonicalMaterialId === null);

  const budget = evaluateEnchantmentBudget({
    kind: state.kind,
    baseEnhancement,
    specialAbilityIds: state.specialAbilityIds,
    basePriceGp: state.basePriceGp,
    baseWeightLb: state.baseWeightLb,
    materialId: canonicalMaterialId,
    masterwork: isMasterworkQuality(state.quality),
    damageTypes: state.damageTypes,
    isRanged: state.isRanged,
    isFinesseable: state.isFinesseable,
    weaponHandedness: state.weaponHandedness,
    armorCategory: state.armorCategory,
  });

  const displayMarketPriceGp =
    state.priceOverrideLocked && state.manualPriceGp !== null
      ? state.manualPriceGp
      : budget.marketPriceGp;

  const enhancementDrBypass = state.kind === "weapon"
    ? getEnhancementDrBypassMilestones(baseEnhancement)
    : [];

  const materialDrBypass = state.kind === "weapon" && canonicalMaterialId
    ? evaluateWeaponMaterialProfile({
      damageTypes: state.damageTypes ?? [],
      materialId: canonicalMaterialId,
      isRangedLauncher: state.isRanged === true,
    }).drBypassTraits
    : [];

  const combinedDrBypass = [...new Set([...enhancementDrBypass, ...materialDrBypass])];

  const selectedAbilities: ForgeSelectedAbilityView[] = [];
  for (const id of state.specialAbilityIds) {
    const def = getAbilityDef(state.kind, id);
    if (!def) continue;
    const choiceConfig = getAbilityChoiceConfig(state.kind, def.id);
    selectedAbilities.push({
      id: def.id,
      name: def.name,
      costLabel: formatAbilityCostLabel(def),
      equivalentBonus: def.equivalentBonus,
      flatPriceGp: def.flatPriceGp,
      summary: def.summary,
      choiceConfig,
      selectedChoice: choiceConfig ? (state.abilityChoices[def.id] ?? choiceConfig.defaultValue) : null,
    });
  }

  const doubleWeaponWarning = state.isDoubleWeapon
    ? "Double weapons enchant each head separately in PF1e RAW; Forge budgets a single head until dual-head support lands."
    : null;

  return {
    budget,
    isCustomRegistryMaterial,
    displayMarketPriceGp,
    displayCraftCostGp: budget.craftCostGp,
    effectiveBonusCap: 10,
    remainingBonusBudget: Math.max(0, 10 - budget.totalEffectiveBonus),
    canAddSpecialAbilities: baseEnhancement >= 1,
    enhancementDrBypass,
    materialDrBypass,
    combinedDrBypass,
    auraLabel: formatAuraLabel(budget.auraStrength, budget.auraSchool),
    materialImpactSummary: getMaterialImpactSummary(state.materialId, {
      kind: state.kind,
      armorCategory: state.armorCategory,
      damageTypes: state.damageTypes,
      isRanged: state.isRanged,
    }),
    doubleWeaponWarning,
    selectedAbilities,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  Forge Rule Generation (Non-Native Mechanics Only — forge:* prefix)        */
/* -------------------------------------------------------------------------- */

function getChoiceLabel(options: readonly ForgeChoiceOption[], value: string): string {
  return options.find((o) => o.value === value)?.label ?? value;
}

/**
 * Emit `forge:*` `PF1RuleElementSource` entries for a single special ability.
 * NEVER emits rules for native weapon/armor enhancement bonuses (`system.enh` / `system.armor.enh`)
 * or native material stats (ACP, Max Dex, ASF, weight).
 */
export function buildForgeAbilityRules(
  kind: EquipmentKind,
  rawAbilityId: string,
  choices: Readonly<Record<string, string>> = {},
  context: { readonly baseEnhancement?: number } = {},
): readonly PF1RuleElementSource[] {
  if (kind === "weapon") {
    const id = normalizeWeaponEnchantmentId(rawAbilityId);
    if (!id) return [];
    return buildWeaponAbilityRules(id, choices, context.baseEnhancement ?? 1);
  }
  const id = normalizeArmorShieldEnchantmentId(rawAbilityId);
  if (!id) return [];
  return buildArmorShieldAbilityRules(kind, id, choices);
}

function buildWeaponAbilityRules(
  id: WeaponEnchantmentId,
  choices: Readonly<Record<string, string>>,
  baseEnhancement: number,
): readonly PF1RuleElementSource[] {
  const sourceTag = `forge:weapon:${id}`;

  switch (id) {
    case "flaming":
      return [{
        key: "DamageDice",
        id: `${sourceTag}:dmg`,
        sourceTag,
        label: "Flaming (+1d6 fire)",
        selector: "weapon-damage",
        scope: "this-item",
        diceNumber: 1,
        dieSize: "d6",
        damageType: "fire",
        category: "elemental",
        multiplyOnCrit: false,
      }];
    case "frost":
      return [{
        key: "DamageDice",
        id: `${sourceTag}:dmg`,
        sourceTag,
        label: "Frost (+1d6 cold)",
        selector: "weapon-damage",
        scope: "this-item",
        diceNumber: 1,
        dieSize: "d6",
        damageType: "cold",
        category: "elemental",
        multiplyOnCrit: false,
      }];
    case "shock":
      return [{
        key: "DamageDice",
        id: `${sourceTag}:dmg`,
        sourceTag,
        label: "Shock (+1d6 electricity)",
        selector: "weapon-damage",
        scope: "this-item",
        diceNumber: 1,
        dieSize: "d6",
        damageType: "electricity",
        category: "elemental",
        multiplyOnCrit: false,
      }];
    case "corrosive":
      return [{
        key: "DamageDice",
        id: `${sourceTag}:dmg`,
        sourceTag,
        label: "Corrosive (+1d6 acid)",
        selector: "weapon-damage",
        scope: "this-item",
        diceNumber: 1,
        dieSize: "d6",
        damageType: "acid",
        category: "elemental",
        multiplyOnCrit: false,
      }];
    case "flamingBurst":
      return [
        {
          key: "DamageDice",
          id: `${sourceTag}:dmg`,
          sourceTag,
          label: "Flaming Burst (+1d6 fire)",
          selector: "weapon-damage",
          scope: "this-item",
          diceNumber: 1,
          dieSize: "d6",
          damageType: "fire",
          category: "elemental",
          multiplyOnCrit: false,
        },
        {
          key: "RollOption",
          id: `${sourceTag}:burst`,
          sourceTag,
          label: "Flaming Burst (+1d10/2d10/3d10 fire on crit)",
          domain: "weapon",
          option: "weapon:burst:fire",
          toggleable: false,
          defaultValue: true,
          placement: "hidden",
        },
      ];
    case "icyBurst":
      return [
        {
          key: "DamageDice",
          id: `${sourceTag}:dmg`,
          sourceTag,
          label: "Icy Burst (+1d6 cold)",
          selector: "weapon-damage",
          scope: "this-item",
          diceNumber: 1,
          dieSize: "d6",
          damageType: "cold",
          category: "elemental",
          multiplyOnCrit: false,
        },
        {
          key: "RollOption",
          id: `${sourceTag}:burst`,
          sourceTag,
          label: "Icy Burst (+1d10/2d10/3d10 cold on crit)",
          domain: "weapon",
          option: "weapon:burst:cold",
          toggleable: false,
          defaultValue: true,
          placement: "hidden",
        },
      ];
    case "shockingBurst":
      return [
        {
          key: "DamageDice",
          id: `${sourceTag}:dmg`,
          sourceTag,
          label: "Shocking Burst (+1d6 electricity)",
          selector: "weapon-damage",
          scope: "this-item",
          diceNumber: 1,
          dieSize: "d6",
          damageType: "electricity",
          category: "elemental",
          multiplyOnCrit: false,
        },
        {
          key: "RollOption",
          id: `${sourceTag}:burst`,
          sourceTag,
          label: "Shocking Burst (+1d10/2d10/3d10 electricity on crit)",
          domain: "weapon",
          option: "weapon:burst:electricity",
          toggleable: false,
          defaultValue: true,
          placement: "hidden",
        },
      ];
    case "corrosiveBurst":
      return [
        {
          key: "DamageDice",
          id: `${sourceTag}:dmg`,
          sourceTag,
          label: "Corrosive Burst (+1d6 acid)",
          selector: "weapon-damage",
          scope: "this-item",
          diceNumber: 1,
          dieSize: "d6",
          damageType: "acid",
          category: "elemental",
          multiplyOnCrit: false,
        },
        {
          key: "RollOption",
          id: `${sourceTag}:burst`,
          sourceTag,
          label: "Corrosive Burst (+1d10/2d10/3d10 acid on crit)",
          domain: "weapon",
          option: "weapon:burst:acid",
          toggleable: false,
          defaultValue: true,
          placement: "hidden",
        },
      ];
    case "holy":
      return [
        {
          key: "RollOption",
          id: `${sourceTag}:toggle`,
          sourceTag,
          label: "Target is Evil (Holy)",
          domain: "weapon",
          option: "target:alignment:evil",
          toggleable: true,
          defaultValue: false,
          placement: "combat-dock",
        },
        {
          key: "DamageDice",
          id: `${sourceTag}:dmg`,
          sourceTag,
          label: "Holy (+2d6 vs. evil)",
          selector: "weapon-damage",
          scope: "this-item",
          diceNumber: 2,
          dieSize: "d6",
          damageType: "good",
          category: "energy",
          multiplyOnCrit: false,
          predicate: ["target:alignment:evil"],
        },
      ];
    case "unholy":
      return [
        {
          key: "RollOption",
          id: `${sourceTag}:toggle`,
          sourceTag,
          label: "Target is Good (Unholy)",
          domain: "weapon",
          option: "target:alignment:good",
          toggleable: true,
          defaultValue: false,
          placement: "combat-dock",
        },
        {
          key: "DamageDice",
          id: `${sourceTag}:dmg`,
          sourceTag,
          label: "Unholy (+2d6 vs. good)",
          selector: "weapon-damage",
          scope: "this-item",
          diceNumber: 2,
          dieSize: "d6",
          damageType: "evil",
          category: "energy",
          multiplyOnCrit: false,
          predicate: ["target:alignment:good"],
        },
      ];
    case "axiomatic":
      return [
        {
          key: "RollOption",
          id: `${sourceTag}:toggle`,
          sourceTag,
          label: "Target is Chaotic (Axiomatic)",
          domain: "weapon",
          option: "target:alignment:chaotic",
          toggleable: true,
          defaultValue: false,
          placement: "combat-dock",
        },
        {
          key: "DamageDice",
          id: `${sourceTag}:dmg`,
          sourceTag,
          label: "Axiomatic (+2d6 vs. chaotic)",
          selector: "weapon-damage",
          scope: "this-item",
          diceNumber: 2,
          dieSize: "d6",
          damageType: "lawful",
          category: "energy",
          multiplyOnCrit: false,
          predicate: ["target:alignment:chaotic"],
        },
      ];
    case "anarchic":
      return [
        {
          key: "RollOption",
          id: `${sourceTag}:toggle`,
          sourceTag,
          label: "Target is Lawful (Anarchic)",
          domain: "weapon",
          option: "target:alignment:lawful",
          toggleable: true,
          defaultValue: false,
          placement: "combat-dock",
        },
        {
          key: "DamageDice",
          id: `${sourceTag}:dmg`,
          sourceTag,
          label: "Anarchic (+2d6 vs. lawful)",
          selector: "weapon-damage",
          scope: "this-item",
          diceNumber: 2,
          dieSize: "d6",
          damageType: "chaotic",
          category: "energy",
          multiplyOnCrit: false,
          predicate: ["target:alignment:lawful"],
        },
      ];
    case "bane": {
      const foeValue = choices.bane || "undead";
      const foeLabel = getChoiceLabel(BANE_CREATURE_TYPE_CHOICES, foeValue);
      return [
        {
          key: "RollOption",
          id: `${sourceTag}:toggle`,
          sourceTag,
          label: `Bane Target Matches (${foeLabel})`,
          domain: "weapon",
          option: "target:bane-matched",
          toggleable: true,
          defaultValue: false,
          placement: "combat-dock",
        },
        {
          key: "FlatModifier",
          id: `${sourceTag}:enh`,
          sourceTag: `${sourceTag}:enh`,
          label: `Bane vs. ${foeLabel} (+2 effective enhancement)`,
          selector: ["melee-attack", "ranged-attack", "melee-damage", "ranged-damage"],
          scope: "this-item",
          enhancementDelta: 2,
          value: 2,
          bonusType: "untyped",
          predicate: ["target:bane-matched"],
        },
        {
          key: "DamageDice",
          id: `${sourceTag}:dmg`,
          sourceTag: `${sourceTag}:dmg`,
          label: `Bane vs. ${foeLabel} (+2d6)`,
          selector: "weapon-damage",
          scope: "this-item",
          diceNumber: 2,
          dieSize: "d6",
          damageType: "untyped",
          category: "weapon-extra",
          multiplyOnCrit: false,
          predicate: ["target:bane-matched"],
        },
      ];
    }
    case "keen":
      return [{
        key: "CriticalSpec",
        id: `${sourceTag}:crit`,
        sourceTag,
        label: "Keen (doubles threat range; does not stack with Improved Critical)",
        selector: "weapon-attack",
        threatExpansionSource: "keen",
        threatRangeMultiplier: 2,
      }];
    case "ghostTouch":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Ghost Touch Weapon",
        domain: "weapon",
        option: "weapon:trait:ghostTouch",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "agile":
      return [{
        key: "StatReplacement",
        id: `${sourceTag}:dex-dmg`,
        sourceTag,
        label: "Agile (Dex replaces Str on finesseable melee damage)",
        target: "damage:melee",
        replacesAbility: "str",
        withAbility: "dex",
        mode: "replace-if-higher",
        predicate: ["weapon:trait:finesseable"],
      }];
    case "furious":
      return [
        {
          key: "RollOption",
          id: `${sourceTag}:rage-flag`,
          sourceTag,
          label: "Raging (Furious)",
          domain: "combat",
          option: "self:mode:rage",
          toggleable: true,
          defaultValue: false,
          placement: "combat-dock",
        },
        {
          key: "FlatModifier",
          id: `${sourceTag}:enh`,
          sourceTag: `${sourceTag}:enh`,
          label: "Furious (+2 effective enhancement while raging)",
          selector: ["melee-attack", "melee-damage"],
          scope: "this-item",
          enhancementDelta: 2,
          value: 2,
          bonusType: "untyped",
          predicate: ["self:mode:rage"],
        },
      ];
    case "vicious":
      return [
        {
          key: "DamageDice",
          id: `${sourceTag}:dmg`,
          sourceTag,
          label: "Vicious (+2d6 untyped damage)",
          selector: "weapon-damage",
          scope: "this-item",
          diceNumber: 2,
          dieSize: "d6",
          damageType: "untyped",
          category: "weapon-extra",
          multiplyOnCrit: false,
        },
        {
          key: "ActionTrigger",
          id: `${sourceTag}:backlash`,
          sourceTag: `${sourceTag}:backlash`,
          label: "Vicious Backlash (1d6 untyped to wielder on hit)",
          event: "on-hit",
          actionCost: "none",
          weaponPreconditions: { meleeOnly: true },
          outcome: {
            kind: "apply-damage",
            formula: "1d6",
            damageType: "untyped",
          },
        },
      ];
    case "merciful":
      return [
        {
          key: "RollOption",
          id: `${sourceTag}:toggle`,
          sourceTag,
          label: "Merciful Mode Active (nonlethal +1d6)",
          domain: "weapon",
          option: "weapon:enchant:merciful:active",
          toggleable: true,
          defaultValue: false,
          placement: "combat-dock",
        },
        {
          key: "DamageDice",
          id: `${sourceTag}:dmg`,
          sourceTag: `${sourceTag}:dmg`,
          label: "Merciful (+1d6 nonlethal)",
          selector: "weapon-damage",
          scope: "this-item",
          diceNumber: 1,
          dieSize: "d6",
          damageType: "nonlethal",
          category: "weapon-extra",
          multiplyOnCrit: false,
          predicate: ["weapon:enchant:merciful:active"],
        },
      ];
    case "menacing":
      return [
        {
          key: "RollOption",
          id: `${sourceTag}:toggle`,
          sourceTag,
          label: "Flanking (Menacing)",
          domain: "combat",
          option: "attack:flanking",
          toggleable: true,
          defaultValue: false,
          placement: "combat-dock",
        },
        {
          key: "FlatModifier",
          id: `${sourceTag}:flank`,
          sourceTag: `${sourceTag}:flank`,
          label: "Menacing (+2 flanking bonus to melee attack)",
          selector: "melee-attack",
          scope: "this-item",
          value: 2,
          bonusType: "untyped",
          predicate: ["attack:flanking"],
        },
      ];
    case "speed":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Speed (1 extra attack at highest BAB; does not stack with Haste)",
        domain: "weapon",
        option: "weapon:property:speed",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "courageous": {
      const fearBonus = Math.max(1, Math.min(5, baseEnhancement));
      return [
        {
          key: "RollOption",
          id: `${sourceTag}:fear-toggle`,
          sourceTag,
          label: "Save vs. Fear (Courageous)",
          domain: "save",
          option: "source:fear",
          toggleable: true,
          defaultValue: false,
          placement: "roll-dialog",
        },
        {
          key: "FlatModifier",
          id: `${sourceTag}:fear-save`,
          sourceTag: `${sourceTag}:fear`,
          label: `Courageous (+${fearBonus} morale bonus vs. fear)`,
          selector: "all-saves",
          value: fearBonus,
          bonusType: "morale",
          predicate: ["source:fear"],
        },
      ];
    }
    case "cruel":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Cruel (sickens shaken/frightened foes; 5 temp HP on kill)",
        domain: "weapon",
        option: "weapon:property:cruel",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "spellStoring":
      return [{
        key: "RollOption",
        id: `${sourceTag}:toggle`,
        sourceTag,
        label: "Discharge Stored Spell (up to 3rd level, free action on hit)",
        domain: "weapon",
        option: "weapon:property:spell-storing-loaded",
        toggleable: true,
        defaultValue: false,
        placement: "combat-dock",
      }];
    case "impact":
      return [{
        key: "DamageDice",
        id: `${sourceTag}:size-step`,
        sourceTag,
        label: "Impact (+1 effective weapon size step)",
        selector: "weapon-damage",
        scope: "this-item",
        damageType: "physical",
        category: "weapon-base",
        sizeStepDelta: { kind: "effective", steps: 1 },
      }];
    case "brilliantEnergy":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Brilliant Energy (ignores nonliving armor/shield AC)",
        domain: "weapon",
        option: "weapon:property:brilliant-energy",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "vorpal":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Vorpal (severs head on confirmed natural 20 crit)",
        domain: "weapon",
        option: "weapon:property:vorpal",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "seeking":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Seeking (negates concealment miss chance)",
        domain: "weapon",
        option: "weapon:property:seeking",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "adaptive":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Adaptive (matches wielder's Str modifier on composite bows)",
        domain: "weapon",
        option: "weapon:property:adaptive",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "impervious":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Impervious (doubles enhancement bonus to hardness/HP; resists rust/sunder)",
        domain: "weapon",
        option: "weapon:property:impervious",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
  }
}

function buildArmorShieldAbilityRules(
  kind: "armor" | "shield",
  id: ArmorShieldEnchantmentId,
  choices: Readonly<Record<string, string>>,
): readonly PF1RuleElementSource[] {
  const sourceTag = `forge:${kind}:${id}`;

  switch (id) {
    case "fortificationLight":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Fortification 25%",
        domain: "defense",
        option: "defense:fortification:25",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "fortificationModerate":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Fortification 50%",
        domain: "defense",
        option: "defense:fortification:50",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "fortificationHeavy":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Fortification 75%",
        domain: "defense",
        option: "defense:fortification:75",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "invulnerability":
      return [{
        key: "ResistanceDR",
        id: `${sourceTag}:dr`,
        sourceTag,
        label: "Invulnerability (DR 5/magic)",
        kind: "dr",
        value: 5,
        bypass: { logic: "or", traits: ["magic"] },
      }];
    case "ghostTouch":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Ghost Touch Armor/Shield",
        domain: "defense",
        option: "defense:armor:ghostTouch",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "wild":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Wild Armor/Shield (retains AC & penalties in Wild Shape)",
        domain: "defense",
        option: "defense:armor:wild",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "glamered":
      return [{
        key: "RollOption",
        id: `${sourceTag}:toggle`,
        sourceTag,
        label: "Glamered (disguised as normal clothing)",
        domain: "defense",
        option: "defense:armor:glamered",
        toggleable: true,
        defaultValue: false,
        placement: "sheet-actions",
      }];
    case "comfort":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Comfort Armor (reduces ACP by 1, min 0; sleep without fatigue)",
        domain: "defense",
        option: "defense:armor:comfort",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "shadow":
      return [{
        key: "FlatModifier",
        id: `${sourceTag}:stealth`,
        sourceTag,
        label: "Shadow (+5 competence Stealth)",
        selector: "skill:ste",
        value: 5,
        bonusType: "competence",
      }];
    case "shadowImproved":
      return [{
        key: "FlatModifier",
        id: `${sourceTag}:stealth`,
        sourceTag,
        label: "Shadow, Improved (+10 competence Stealth)",
        selector: "skill:ste",
        value: 10,
        bonusType: "competence",
      }];
    case "shadowGreater":
      return [{
        key: "FlatModifier",
        id: `${sourceTag}:stealth`,
        sourceTag,
        label: "Shadow, Greater (+15 competence Stealth)",
        selector: "skill:ste",
        value: 15,
        bonusType: "competence",
      }];
    case "slick":
      return [{
        key: "FlatModifier",
        id: `${sourceTag}:escape`,
        sourceTag,
        label: "Slick (+5 competence Escape Artist)",
        selector: "skill:esc",
        value: 5,
        bonusType: "competence",
      }];
    case "slickImproved":
      return [{
        key: "FlatModifier",
        id: `${sourceTag}:escape`,
        sourceTag,
        label: "Slick, Improved (+10 competence Escape Artist)",
        selector: "skill:esc",
        value: 10,
        bonusType: "competence",
      }];
    case "slickGreater":
      return [{
        key: "FlatModifier",
        id: `${sourceTag}:escape`,
        sourceTag,
        label: "Slick, Greater (+15 competence Escape Artist)",
        selector: "skill:esc",
        value: 15,
        bonusType: "competence",
      }];
    case "energyResistanceMinor":
    case "energyResistanceImproved":
    case "energyResistanceGreater": {
      const value = id === "energyResistanceGreater" ? 30 : id === "energyResistanceImproved" ? 20 : 10;
      const energyType = choices[id] || "fire";
      const energyLabel = getChoiceLabel(ENERGY_RESISTANCE_TYPE_CHOICES, energyType);
      return [{
        key: "ResistanceDR",
        id: `${sourceTag}:er`,
        sourceTag,
        label: `Energy Resistance ${value} (${energyLabel})`,
        kind: "energy-resistance",
        value,
        energyTypes: [energyType],
      }];
    }
    case "spellResistance13":
    case "spellResistance15":
    case "spellResistance17":
    case "spellResistance19": {
      const sr = ARMOR_SHIELD_ENCHANTMENTS[id].spellResistanceValue ?? 13;
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: `Spell Resistance ${sr}`,
        domain: "defense",
        option: `self:armor:spell-resistance:${sr}`,
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    }
    case "brawling":
      return [
        {
          key: "FlatModifier",
          id: `${sourceTag}:unarmed-atk-dmg`,
          sourceTag: `${sourceTag}:unarmed`,
          label: "Brawling (+2 untyped unarmed attack & damage)",
          selector: ["melee-attack", "melee-damage"],
          value: 2,
          bonusType: "untyped",
          predicate: ["weapon:category:unarmed"],
        },
        {
          key: "FlatModifier",
          id: `${sourceTag}:grapple`,
          sourceTag: `${sourceTag}:grapple`,
          label: "Brawling (+2 untyped grapple CMB & CMD)",
          selector: ["cmb", "cmd"],
          value: 2,
          bonusType: "untyped",
          predicate: ["maneuver:grapple"],
        },
      ];
    case "bashing":
      return [{
        key: "DamageDice",
        id: `${sourceTag}:size-step`,
        sourceTag,
        label: "Bashing (+2 effective shield bash size steps)",
        selector: "weapon-damage",
        damageType: "bludgeoning",
        category: "weapon-base",
        predicate: ["weapon:category:shield-bash"],
        sizeStepDelta: { kind: "effective", steps: 2 },
      }];
    case "animated":
      return [{
        key: "RollOption",
        id: `${sourceTag}:toggle`,
        sourceTag,
        label: "Animated Shield (floating)",
        domain: "defense",
        option: "defense:shield:animated",
        toggleable: true,
        defaultValue: false,
        placement: "combat-dock",
      }];
    case "arrowDeflection":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Arrow Deflection (deflect 1 ranged attack/round, Ref DC 20)",
        domain: "defense",
        option: "defense:shield:arrow-deflection",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
    case "determination":
      return [{
        key: "RollOption",
        id: `${sourceTag}:flag`,
        sourceTag,
        label: "Determination (1/day Breath of Life at 0 HP or below)",
        domain: "defense",
        option: "defense:armor:determination",
        toggleable: false,
        defaultValue: true,
        placement: "hidden",
      }];
  }
}

/* -------------------------------------------------------------------------- */
/*  Single-Source-of-Truth Diff Builder                                       */
/* -------------------------------------------------------------------------- */

function isForgeRule(rule: PF1RuleElementSource): boolean {
  if (typeof rule.id === "string" && rule.id.startsWith("forge:")) return true;
  if (typeof rule.sourceTag === "string" && rule.sourceTag.startsWith("forge:")) return true;
  return false;
}

export interface ForgeItemUpdateResult {
  /** Flat Foundry dot-notation update payload ready for `item.update(updateData)`. */
  readonly updateData: Readonly<Record<string, unknown>>;
  /** Emitted `forge:*` rules (excluding preserved non-Forge user rules). */
  readonly emittedForgeRules: readonly PF1RuleElementSource[];
  /** Complete merged `system.rules` array written into `updateData["system.rules"]`. */
  readonly mergedRules: readonly PF1RuleElementSource[];
  /** Live Forge evaluation corresponding to this update. */
  readonly evaluation: ForgeEvaluationView;
}

/**
 * Single-source-of-truth diff helper for applying Magic Item Forge changes to a Foundry PF1e item:
 * - Updates native `system.enh` / `system.armor.enh`, `system.masterwork`, and `system.material` / `system.armor.material`.
 * - Preserves unrecognized/custom registry materials and non-Forge user rules / modifications.
 * - Keeps `system.price.base` strictly as mundane base price and syncs `system.mods.forge_*` MagicQuality entries so
 *   `PhysicalItemModel.getValue()` never double-charges enhancement, masterwork, or special-material costs.
 * - Stores Forge state (`abilityIds`, `choices`, `priceOverride`, computed metrics) in `flags.pf1-next.forge`.
 * - Emits `forge:*` `system.rules` ONLY for non-native special-ability mechanics (never duplicating native enhancement bonuses).
 */
export function buildForgeItemUpdate(
  state: MagicItemForgeState,
  currentItem: ForgeItemSnapshot,
): ForgeItemUpdateResult {
  const evaluation = evaluateForgeState(state);
  const { budget } = evaluation;
  const baseEnhancement = getBaseEnhancementFromQuality(state.quality);
  const canonicalMat = state.materialId ? normalizeMaterialId(state.materialId) : null;
  const matDef = canonicalMat ? SPECIAL_MATERIALS[canonicalMat] : null;
  const effectiveMasterwork = isMasterworkQuality(state.quality) || Boolean(matDef?.masterworkIncluded);

  const updateData: Record<string, unknown> = {};

  // 1. Native Enhancement & Masterwork
  if (state.kind === "weapon") {
    updateData["system.enh"] = baseEnhancement > 0 ? baseEnhancement : null;
  } else {
    updateData["system.armor.enh"] = baseEnhancement > 0 ? baseEnhancement : null;
  }
  updateData["system.masterwork"] = effectiveMasterwork;

  // 2. Native Material (preserving unrecognized custom registry materials and handling addon materials like alchemicalSilver)
  const matPath = state.kind === "weapon" ? "system.material" : "system.armor.material";
  const currentMat = state.kind === "weapon" ? currentItem.system?.material : currentItem.system?.armor?.material;
  const existingAddons = [...parseIterableSet(currentMat?.addon)];

  if (matDef?.isAddon) {
    // Addon material (e.g., alchemicalSilver on a weapon): write into material.addon; clear conflicting normal material.
    const currentNormalNorm = normalizeMaterialId(currentMat?.normal?.value);
    const conflictsWithNormal =
      currentNormalNorm !== null && matDef.incompatibleWith.includes(currentNormalNorm);
    if (conflictsWithNormal) {
      updateData[`${matPath}.normal.value`] = "";
    }
    const nextAddons = existingAddons.includes(matDef.id)
      ? existingAddons
      : [...existingAddons, matDef.id];
    updateData[`${matPath}.addon`] = nextAddons;
  } else {
    updateData[`${matPath}.normal.value`] = state.materialId ?? "";
    const incompatibleAddons = new Set<string>(matDef?.incompatibleWith ?? []);
    const desiredAddons = state.addonMaterials.filter((addon) => {
      const addonNorm = normalizeMaterialId(addon);
      return addonNorm === null || !incompatibleAddons.has(addonNorm);
    });
    const addonsChanged =
      desiredAddons.length !== existingAddons.length
      || desiredAddons.some((a, i) => existingAddons[i] !== a);
    if (addonsChanged) {
      updateData[`${matPath}.addon`] = desiredAddons;
    }
  }

  // 3. Mundane Base Price — NEVER write computed marketPriceGp into system.price.base (prevents PhysicalItemModel.getValue double-charging).
  const currentBasePrice = currentItem.system?.price?.base;
  if (!state.priceOverrideLocked && currentBasePrice !== state.basePriceGp) {
    updateData["system.price.base"] = state.basePriceGp;
  }

  // 4. Native CL & Aura
  updateData["system.cl"] = budget.casterLevel > 0 ? budget.casterLevel : null;
  updateData["system.aura.school"] = budget.auraSchool ?? "";

  // 5. Sync Forge-managed MagicQuality entries in `system.mods` (preserving user-authored non-forge mods)
  const existingMods = currentItem.system?.mods ?? {};
  const activeForgeModKeys = new Set<string>();
  for (const abilityId of budget.resolvedAbilityIds) {
    const def = getAbilityDef(state.kind, abilityId);
    if (!def) continue;
    const modKey = `forge_${def.id}`;
    activeForgeModKeys.add(modKey);
    updateData[`system.mods.${modKey}`] = {
      type: "magic",
      name: def.name,
      price: {
        enh: def.equivalentBonus,
        value: def.flatPriceGp,
        unit: "gp",
      },
    };
  }
  for (const existingKey of Object.keys(existingMods)) {
    if (existingKey.startsWith("forge_") && !activeForgeModKeys.has(existingKey)) {
      updateData[`system.mods.-=${existingKey}`] = null;
    }
  }

  // 6. Emit `forge:*` system.rules ONLY for non-native special ability mechanics, preserving all non-Forge rules
  const preservedRules = (currentItem.system?.rules ?? []).filter((rule) => !isForgeRule(rule));
  const emittedForgeRules: PF1RuleElementSource[] = [];
  for (const abilityId of budget.resolvedAbilityIds) {
    emittedForgeRules.push(
      ...buildForgeAbilityRules(state.kind, abilityId, state.abilityChoices, { baseEnhancement }),
    );
  }
  const mergedRules: PF1RuleElementSource[] = [...preservedRules, ...emittedForgeRules];
  updateData["system.rules"] = mergedRules;

  // 7. Store authoritative Forge flag metadata (choices, abilityIds, priceOverride, computed metrics)
  const filteredChoices: Record<string, string> = {};
  for (const abilityId of budget.resolvedAbilityIds) {
    const val = state.abilityChoices[abilityId];
    if (typeof val === "string" && val.trim()) {
      filteredChoices[abilityId] = val.trim();
    }
  }

  const forgeFlag: ForgeFlagData = {
    schemaVersion: 1,
    original_book_verified: false,
    kind: state.kind,
    abilityIds: [...budget.resolvedAbilityIds],
    choices: filteredChoices,
    priceOverride: state.priceOverrideLocked
      ? { locked: true, marketPriceGp: state.manualPriceGp }
      : { locked: false, marketPriceGp: null },
    computed: {
      totalEffectiveBonus: budget.totalEffectiveBonus,
      mundaneCostGp: budget.mundaneCostGp,
      marketPriceGp: budget.marketPriceGp,
      craftCostGp: budget.craftCostGp,
      casterLevel: budget.casterLevel,
      auraStrength: budget.auraStrength,
      auraSchool: budget.auraSchool,
    },
  };
  updateData["flags.pf1-next.forge"] = forgeFlag;

  // Keep armor/shield structured defense flags synchronized for extractArmorEnchantmentsAndMaterial
  if (state.kind === "armor" || state.kind === "shield") {
    let fortificationPercent = 0;
    let hasGhostTouch = false;
    let hasWildEnchant = false;
    for (const id of budget.resolvedAbilityIds) {
      const def = ARMOR_SHIELD_ENCHANTMENTS[id as ArmorShieldEnchantmentId];
      if (!def) continue;
      if (def.fortificationPct && def.fortificationPct > fortificationPercent) {
        fortificationPercent = def.fortificationPct;
      }
      if (id === "ghostTouch") hasGhostTouch = true;
      if (id === "wild") hasWildEnchant = true;
    }
    updateData["flags.pf1-next.enchantments"] = [...budget.resolvedAbilityIds];
    updateData["flags.pf1-next.fortificationPercent"] = fortificationPercent;
    updateData["flags.pf1-next.hasGhostTouch"] = hasGhostTouch;
    updateData["flags.pf1-next.hasWildEnchant"] = hasWildEnchant;
  }

  return {
    updateData,
    emittedForgeRules,
    mergedRules,
    evaluation,
  };
}
