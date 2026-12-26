/**
 * Guided Quick Create Categories, Quick-Detail Options, Starter Presets,
 * and Destination Tab Routing for PF1e-Next Item & Ability Authoring (Flow A).
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 * Provenance: `original_book_verified: false`.
 */

import type { AbilityKey, PF1RuleElementSource } from "../../engine/types";
import {
  createDefaultConditionSpec,
  type EffectDraft,
} from "./effect-model";
import { compileEffectDraftToRule } from "./rule-compiler";
import { getAbilityLabel } from "./target-catalog";

/* -------------------------------------------------------------------------- */
/*  Guided Quick Create Categories & Destination Tab Routing                  */
/* -------------------------------------------------------------------------- */

export type QuickCreateCategoryId =
  | "weapon"
  | "armor"
  | "wondrous"
  | "ability"
  | "buff"
  | "consumable"
  | "spell"
  | "other";

export type QuickCreateDestinationTab = "forge" | "effects";

export interface QuickCreateCategoryDef {
  readonly id: QuickCreateCategoryId;
  readonly label: string;
  readonly description: string;
  readonly foundryType: string;
  readonly defaultSubType?: string;
  readonly acceptedFoundryTypes: readonly string[];
  readonly destinationTab: QuickCreateDestinationTab;
  readonly footerHint: string;
  readonly quickDetailKind:
    | "weapon-chassis"
    | "armor-chassis"
    | "wondrous-slot"
    | "ability-type"
    | "buff-subtype"
    | "consumable-subtype"
    | "none";
}

export const QUICK_CREATE_CATEGORIES: readonly QuickCreateCategoryDef[] = Object.freeze([
  {
    id: "weapon",
    label: "Magic Weapon",
    description: "Weapons with enhancement bonuses, special materials, and abilities",
    foundryType: "weapon",
    defaultSubType: "martial",
    acceptedFoundryTypes: Object.freeze(["weapon"]),
    destinationTab: "forge",
    footerHint: "Opens to Enchantment & Material",
    quickDetailKind: "weapon-chassis",
  },
  {
    id: "armor",
    label: "Magic Armor / Shield",
    description: "Armor or shields with enhancement bonuses, materials, and properties",
    foundryType: "equipment",
    defaultSubType: "armor",
    acceptedFoundryTypes: Object.freeze(["equipment"]),
    destinationTab: "forge",
    footerHint: "Opens to Enchantment & Material",
    quickDetailKind: "armor-chassis",
  },
  {
    id: "wondrous",
    label: "Wondrous Item",
    description: "Belts, headbands, rings, cloaks, and slotless magic items",
    foundryType: "equipment",
    defaultSubType: "wondrous",
    acceptedFoundryTypes: Object.freeze(["equipment"]),
    destinationTab: "effects",
    footerHint: "Opens to Effects",
    quickDetailKind: "wondrous-slot",
  },
  {
    id: "ability",
    label: "Custom Ability / Feat",
    description: "Homebrew feats, class features, traits, or racial abilities",
    foundryType: "feat",
    defaultSubType: "feat",
    acceptedFoundryTypes: Object.freeze(["feat"]),
    destinationTab: "effects",
    footerHint: "Opens to Effects",
    quickDetailKind: "ability-type",
  },
  {
    id: "buff",
    label: "Custom Buff / Effect",
    description: "Toggleable spell buffs, temporary bonuses, or party auras",
    foundryType: "buff",
    defaultSubType: "temp",
    acceptedFoundryTypes: Object.freeze(["buff"]),
    destinationTab: "effects",
    footerHint: "Opens to Effects",
    quickDetailKind: "buff-subtype",
  },
  {
    id: "consumable",
    label: "Consumable (Potion / Scroll / Wand)",
    description: "Single-use or charged magical consumables",
    foundryType: "consumable",
    defaultSubType: "potion",
    acceptedFoundryTypes: Object.freeze(["consumable"]),
    destinationTab: "effects",
    footerHint: "Opens to Effects",
    quickDetailKind: "consumable-subtype",
  },
  {
    id: "spell",
    label: "Custom Spell",
    description: "Homebrew arcane, divine, or psychic spells",
    foundryType: "spell",
    acceptedFoundryTypes: Object.freeze(["spell"]),
    destinationTab: "effects",
    footerHint: "Opens to Effects",
    quickDetailKind: "none",
  },
  {
    id: "other",
    label: "Other Gear",
    description: "Miscellaneous gear, loot, ammunition, or custom containers",
    foundryType: "loot",
    defaultSubType: "misc",
    acceptedFoundryTypes: Object.freeze(["loot", "container", "ammo", "attack", "race", "class", "implant"]),
    destinationTab: "effects",
    footerHint: "Opens to Effects",
    quickDetailKind: "none",
  },
]);

const CATEGORY_BY_ID = new Map<QuickCreateCategoryId, QuickCreateCategoryDef>(
  QUICK_CREATE_CATEGORIES.map((cat) => [cat.id, cat]),
);

export function getQuickCreateCategory(id: QuickCreateCategoryId): QuickCreateCategoryDef {
  return CATEGORY_BY_ID.get(id) ?? QUICK_CREATE_CATEGORIES[0]!;
}

/**
 * Filters the 8 Guided Quick Create categories by optional `allowedTypes`
 * (e.g., `options.types` passed when launched from an actor sheet `+` button).
 */
export function getQuickCreateCategories(
  allowedTypes?: readonly string[] | ReadonlySet<string> | null,
): readonly QuickCreateCategoryDef[] {
  if (!allowedTypes) return QUICK_CREATE_CATEGORIES;
  const allowedSet =
    allowedTypes instanceof Set ? allowedTypes : new Set<string>(allowedTypes);
  if (allowedSet.size === 0) return QUICK_CREATE_CATEGORIES;

  return QUICK_CREATE_CATEGORIES.filter(
    (cat) =>
      allowedSet.has(cat.foundryType)
      || cat.acceptedFoundryTypes.some((t) => allowedSet.has(t)),
  );
}

/**
 * Returns destination tab (`"forge"` for weapon/armor/shield, `"effects"` otherwise).
 */
export function getDestinationTabForCategory(
  categoryId: QuickCreateCategoryId,
): QuickCreateDestinationTab {
  return getQuickCreateCategory(categoryId).destinationTab;
}

/* -------------------------------------------------------------------------- */
/*  Quick-Detail Options (Wondrous Slot, Base Chassis, Ability Type)          */
/* -------------------------------------------------------------------------- */

export interface QuickDetailOption {
  readonly value: string;
  readonly label: string;
}

export const WONDROUS_SLOT_OPTIONS: readonly QuickDetailOption[] = Object.freeze([
  { value: "slotless", label: "Slotless" },
  { value: "head", label: "Head" },
  { value: "headband", label: "Headband" },
  { value: "eyes", label: "Eyes" },
  { value: "shoulders", label: "Shoulders" },
  { value: "neck", label: "Neck" },
  { value: "chest", label: "Chest" },
  { value: "body", label: "Body" },
  { value: "armor", label: "Armor" },
  { value: "belt", label: "Belt" },
  { value: "wrists", label: "Wrists" },
  { value: "hands", label: "Hands" },
  { value: "ring", label: "Ring" },
  { value: "feet", label: "Feet" },
]);

export const ABILITY_TYPE_OPTIONS: readonly QuickDetailOption[] = Object.freeze([
  { value: "ex", label: "Extraordinary (Ex)" },
  { value: "su", label: "Supernatural (Su)" },
  { value: "sp", label: "Spell-Like (Sp)" },
  { value: "none", label: "None / Passive" },
]);

export const CONSUMABLE_SUBTYPE_OPTIONS: readonly QuickDetailOption[] = Object.freeze([
  { value: "potion", label: "Potion" },
  { value: "scroll", label: "Scroll" },
  { value: "wand", label: "Wand" },
  { value: "staff", label: "Staff" },
  { value: "misc", label: "Miscellaneous" },
]);

export const BUFF_SUBTYPE_OPTIONS: readonly QuickDetailOption[] = Object.freeze([
  { value: "temp", label: "Temporary" },
  { value: "spell", label: "Spell" },
  { value: "item", label: "Item" },
  { value: "misc", label: "Misc" },
  { value: "perm", label: "Permanent" },
]);

export interface BaseWeaponChassis {
  readonly id: string;
  readonly label: string;
  readonly weaponSubtype: "simple" | "martial" | "exotic";
  readonly damageDie: string;
  readonly critRange: number;
  readonly critMult: number;
  readonly damageTypes: readonly string[];
  readonly isRanged: boolean;
  readonly isFinesseable: boolean;
  readonly handedness: "light" | "1h" | "2h";
  readonly priceGp: number;
  readonly weightLbs: number;
  readonly originalBookVerified: false;
}

export const BASE_WEAPON_CHASSIS_OPTIONS: readonly BaseWeaponChassis[] = Object.freeze([
  {
    id: "longsword",
    label: "Longsword (1d8, 19–20/×2)",
    weaponSubtype: "martial",
    damageDie: "1d8",
    critRange: 19,
    critMult: 2,
    damageTypes: Object.freeze(["slashing"]),
    isRanged: false,
    isFinesseable: false,
    handedness: "1h",
    priceGp: 15,
    weightLbs: 4,
    originalBookVerified: false,
  },
  {
    id: "greatsword",
    label: "Greatsword (2d6, 19–20/×2)",
    weaponSubtype: "martial",
    damageDie: "2d6",
    critRange: 19,
    critMult: 2,
    damageTypes: Object.freeze(["slashing"]),
    isRanged: false,
    isFinesseable: false,
    handedness: "2h",
    priceGp: 50,
    weightLbs: 8,
    originalBookVerified: false,
  },
  {
    id: "rapier",
    label: "Rapier (1d6, 18–20/×2)",
    weaponSubtype: "martial",
    damageDie: "1d6",
    critRange: 18,
    critMult: 2,
    damageTypes: Object.freeze(["piercing"]),
    isRanged: false,
    isFinesseable: true,
    handedness: "1h",
    priceGp: 20,
    weightLbs: 2,
    originalBookVerified: false,
  },
  {
    id: "scimitar",
    label: "Scimitar (1d6, 18–20/×2)",
    weaponSubtype: "martial",
    damageDie: "1d6",
    critRange: 18,
    critMult: 2,
    damageTypes: Object.freeze(["slashing"]),
    isRanged: false,
    isFinesseable: false,
    handedness: "1h",
    priceGp: 15,
    weightLbs: 4,
    originalBookVerified: false,
  },
  {
    id: "dagger",
    label: "Dagger (1d4, 19–20/×2)",
    weaponSubtype: "simple",
    damageDie: "1d4",
    critRange: 19,
    critMult: 2,
    damageTypes: Object.freeze(["piercing", "slashing"]),
    isRanged: false,
    isFinesseable: true,
    handedness: "light",
    priceGp: 2,
    weightLbs: 1,
    originalBookVerified: false,
  },
  {
    id: "warhammer",
    label: "Warhammer (1d8, ×3)",
    weaponSubtype: "martial",
    damageDie: "1d8",
    critRange: 20,
    critMult: 3,
    damageTypes: Object.freeze(["bludgeoning"]),
    isRanged: false,
    isFinesseable: false,
    handedness: "1h",
    priceGp: 12,
    weightLbs: 5,
    originalBookVerified: false,
  },
  {
    id: "longbow",
    label: "Longbow (1d8, ×3)",
    weaponSubtype: "martial",
    damageDie: "1d8",
    critRange: 20,
    critMult: 3,
    damageTypes: Object.freeze(["piercing"]),
    isRanged: true,
    isFinesseable: false,
    handedness: "2h",
    priceGp: 75,
    weightLbs: 3,
    originalBookVerified: false,
  },
  {
    id: "composite-longbow",
    label: "Composite Longbow (1d8, ×3)",
    weaponSubtype: "martial",
    damageDie: "1d8",
    critRange: 20,
    critMult: 3,
    damageTypes: Object.freeze(["piercing"]),
    isRanged: true,
    isFinesseable: false,
    handedness: "2h",
    priceGp: 100,
    weightLbs: 3,
    originalBookVerified: false,
  },
  {
    id: "scythe",
    label: "Scythe (2d4, ×4)",
    weaponSubtype: "martial",
    damageDie: "2d4",
    critRange: 20,
    critMult: 4,
    damageTypes: Object.freeze(["piercing", "slashing"]),
    isRanged: false,
    isFinesseable: false,
    handedness: "2h",
    priceGp: 18,
    weightLbs: 10,
    originalBookVerified: false,
  },
]);

export interface BaseArmorChassis {
  readonly id: string;
  readonly label: string;
  readonly subType: "armor" | "shield";
  readonly armorCategory: "light" | "medium" | "heavy" | "shield";
  readonly baseAc: number;
  readonly maxDex: number | null;
  readonly acp: number;
  readonly asf: number;
  readonly priceGp: number;
  readonly weightLbs: number;
  readonly originalBookVerified: false;
}

export const BASE_ARMOR_CHASSIS_OPTIONS: readonly BaseArmorChassis[] = Object.freeze([
  {
    id: "leather",
    label: "Leather Armor (Light, +2 AC)",
    subType: "armor",
    armorCategory: "light",
    baseAc: 2,
    maxDex: 6,
    acp: 0,
    asf: 10,
    priceGp: 10,
    weightLbs: 15,
    originalBookVerified: false,
  },
  {
    id: "chain-shirt",
    label: "Chain Shirt (Light, +4 AC)",
    subType: "armor",
    armorCategory: "light",
    baseAc: 4,
    maxDex: 4,
    acp: 2,
    asf: 20,
    priceGp: 100,
    weightLbs: 25,
    originalBookVerified: false,
  },
  {
    id: "breastplate",
    label: "Breastplate (Medium, +6 AC)",
    subType: "armor",
    armorCategory: "medium",
    baseAc: 6,
    maxDex: 3,
    acp: 4,
    asf: 25,
    priceGp: 200,
    weightLbs: 30,
    originalBookVerified: false,
  },
  {
    id: "full-plate",
    label: "Full Plate (Heavy, +9 AC)",
    subType: "armor",
    armorCategory: "heavy",
    baseAc: 9,
    maxDex: 1,
    acp: 6,
    asf: 35,
    priceGp: 1500,
    weightLbs: 50,
    originalBookVerified: false,
  },
  {
    id: "buckler",
    label: "Buckler (Shield, +1 AC)",
    subType: "shield",
    armorCategory: "shield",
    baseAc: 1,
    maxDex: null,
    acp: 1,
    asf: 5,
    priceGp: 5,
    weightLbs: 5,
    originalBookVerified: false,
  },
  {
    id: "heavy-steel-shield",
    label: "Heavy Steel Shield (Shield, +2 AC)",
    subType: "shield",
    armorCategory: "shield",
    baseAc: 2,
    maxDex: null,
    acp: 2,
    asf: 15,
    priceGp: 20,
    weightLbs: 15,
    originalBookVerified: false,
  },
]);

/* -------------------------------------------------------------------------- */
/*  Starter Presets (all emitting validated system.rules)                     */
/* -------------------------------------------------------------------------- */

export type StarterPresetId =
  | "blank"
  | "ability-booster"
  | "defense-save-booster"
  | "toggleable-stance"
  | "activated-power"
  | "protective-aura"
  | "elemental-damage"
  | "defensive-ward";

export interface StarterPresetDef {
  readonly id: StarterPresetId;
  readonly label: string;
  readonly description: string;
  readonly recommendedCategories: readonly QuickCreateCategoryId[];
  readonly buildDrafts: (options?: { readonly ability?: AbilityKey; readonly name?: string }) => readonly EffectDraft[];
}

const STARTER_PRESETS_RAW: StarterPresetDef[] = [
  {
    id: "blank",
    label: "Blank",
    description: "Start empty and add effects one by one",
    recommendedCategories: Object.freeze([
      "weapon",
      "armor",
      "wondrous",
      "ability",
      "buff",
      "consumable",
      "spell",
      "other",
    ]),
    buildDrafts: () => [],
  },
  {
    id: "ability-booster",
    label: "Ability Score Booster",
    description: "Enhancement bonus to an ability score (such as a Belt or Headband)",
    recommendedCategories: Object.freeze(["wondrous", "buff", "ability"]),
    buildDrafts: (opts) => {
      const ability: AbilityKey = opts?.ability ?? "str";
      const ablName = getAbilityLabel(ability, "full");
      return [
        {
          cardKind: "bonus",
          label: `${opts?.name?.trim() || `${ablName} Boost`}`,
          ignored: false,
          conditions: createDefaultConditionSpec(),
          metadata: {},
          selectors: [ability],
          bonusType: "enhancement",
          value: { kind: "fixed", value: 2 },
        },
      ];
    },
  },
  {
    id: "defense-save-booster",
    label: "Defense & Save Booster",
    description: "Deflection bonus to AC and Resistance bonus to all saving throws",
    recommendedCategories: Object.freeze(["wondrous", "armor", "buff", "ability"]),
    buildDrafts: (opts) => {
      const label = opts?.name?.trim() || "Protective Ward";
      return [
        {
          cardKind: "bonus",
          label: `${label} (AC)`,
          ignored: false,
          conditions: createDefaultConditionSpec(),
          metadata: {},
          selectors: ["ac"],
          bonusType: "deflection",
          value: { kind: "fixed", value: 1 },
        },
        {
          cardKind: "bonus",
          label: `${label} (Saves)`,
          ignored: false,
          conditions: createDefaultConditionSpec(),
          metadata: {},
          selectors: ["all-saves"],
          bonusType: "resistance",
          value: { kind: "fixed", value: 1 },
        },
      ];
    },
  },
  {
    id: "toggleable-stance",
    label: "Toggleable Stance",
    description: "Combat-dock switch with a conditional bonus active while toggled on",
    recommendedCategories: Object.freeze(["ability", "wondrous", "buff"]),
    buildDrafts: (opts) => {
      const name = opts?.name?.trim() || "Battle Stance";
      const slug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") || "battle-stance";
      const option = `self:option:${slug}`;
      return [
        {
          cardKind: "toggle-mode",
          label: name,
          ignored: false,
          conditions: createDefaultConditionSpec(),
          metadata: {},
          domain: "all",
          option,
          toggleable: true,
          defaultValue: false,
          placement: "combat-dock",
          actionCost: "swift",
          resourceCost: null,
          mutuallyExclusiveWith: [],
          suboptions: [],
        },
        {
          cardKind: "bonus",
          label: `${name} Bonus`,
          ignored: false,
          conditions: createDefaultConditionSpec({
            clauses: [{ kind: "item-toggle", optionSlug: option, state: "on", label: name }],
          }),
          metadata: {},
          selectors: ["ac"],
          bonusType: "sacred",
          value: { kind: "fixed", value: 2 },
        },
      ];
    },
  },
  {
    id: "activated-power",
    label: "Activated Power (X/day)",
    description: "Activated buff or spell effect with daily uses and duration",
    recommendedCategories: Object.freeze(["wondrous", "ability", "consumable", "spell"]),
    buildDrafts: (opts) => {
      const name = opts?.name?.trim() || "Arcane Surge";
      return [
        {
          cardKind: "activated-power",
          label: name,
          ignored: false,
          conditions: createDefaultConditionSpec(),
          metadata: {},
          linkMode: "inline",
          effectUuid: null,
          inlineEffect: {
            name,
            subType: "temp",
            conditions: [],
            childDrafts: [
              {
                cardKind: "bonus",
                label: name,
                ignored: false,
                conditions: createDefaultConditionSpec(),
                metadata: {},
                selectors: ["attack"],
                bonusType: "morale",
                value: { kind: "fixed", value: 2 },
              },
            ],
          },
          targetScope: "self",
          applyOn: "cast",
          personalRangeGuard: true,
          duration: {
            formula: "1",
            units: "minute",
            dismissible: false,
          },
          shadowMagic: null,
          activation: {
            actionCost: "standard",
            usesMode: "per-day",
            usesMax: 1,
            save: null,
          },
        },
      ];
    },
  },
  {
    id: "protective-aura",
    label: "Protective Aura",
    description: "10-ft emanation granting allies a bonus against fear effects",
    recommendedCategories: Object.freeze(["ability", "wondrous", "buff"]),
    buildDrafts: (opts) => {
      const name = opts?.name?.trim() || "Aura of Courage";
      const slug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") || "aura-of-courage";
      return [
        {
          cardKind: "aura",
          label: name,
          ignored: false,
          conditions: createDefaultConditionSpec(),
          metadata: {},
          slug,
          radiusFt: { kind: "fixed", value: 10 },
          shape: "emanation",
          affects: "self-and-allies",
          requiresLineOfEffect: true,
          suppressesMagic: false,
          powerType: "Su",
          effects: [
            {
              childDrafts: [
                {
                  cardKind: "bonus",
                  label: `${name} vs Fear`,
                  ignored: false,
                  conditions: createDefaultConditionSpec({
                    clauses: [{ kind: "preset", presetId: "against-fear" }],
                  }),
                  metadata: {},
                  selectors: ["all-saves"],
                  bonusType: "morale",
                  value: { kind: "fixed", value: 4 },
                },
              ],
            },
          ],
        },
      ];
    },
  },
  {
    id: "elemental-damage",
    label: "Elemental Strike (+1d6)",
    description: "Adds +1d6 fire damage to attacks with this weapon",
    recommendedCategories: Object.freeze(["weapon", "buff", "ability"]),
    buildDrafts: (opts) => [
      {
        cardKind: "damage-dice",
        label: opts?.name?.trim() || "Flaming Strike",
        ignored: false,
        conditions: createDefaultConditionSpec(),
        metadata: {},
        selectors: ["damage"],
        scope: "this-item",
        diceCount: { kind: "fixed", value: 1 },
        dieSize: "d6",
        damageType: "fire",
        category: "elemental",
        multiplyOnCrit: false,
      },
    ],
  },
  {
    id: "defensive-ward",
    label: "Damage Reduction / Resistance",
    description: "Grants DR 5/magic against physical weapon strikes",
    recommendedCategories: Object.freeze(["armor", "wondrous", "buff", "ability"]),
    buildDrafts: (opts) => [
      {
        cardKind: "resistance-dr",
        label: opts?.name?.trim() || "Ward of Iron",
        ignored: false,
        conditions: createDefaultConditionSpec(),
        metadata: {},
        kind: "dr",
        value: { kind: "fixed", value: 5 },
        energyTypes: [],
        conditionOrTraitImmunities: [],
        bypassLogic: "or",
        bypassTraits: ["magic"],
        poolMax: null,
        stackingMode: "highest-only",
      },
    ],
  },
];

export const STARTER_PRESETS: readonly StarterPresetDef[] = Object.freeze(STARTER_PRESETS_RAW);

const PRESET_BY_ID = new Map<StarterPresetId, StarterPresetDef>(
  STARTER_PRESETS.map((preset) => [preset.id, preset]),
);

export function getStarterPreset(id: StarterPresetId): StarterPresetDef {
  return PRESET_BY_ID.get(id) ?? STARTER_PRESETS[0]!;
}

export function getStarterPresetsForCategory(
  categoryId: QuickCreateCategoryId,
): readonly StarterPresetDef[] {
  return STARTER_PRESETS.filter((preset) =>
    preset.recommendedCategories.includes(categoryId),
  );
}

/* -------------------------------------------------------------------------- */
/*  Quick Create Document Builder                                             */
/* -------------------------------------------------------------------------- */

export interface QuickCreateInput {
  readonly name: string;
  readonly categoryId: QuickCreateCategoryId;
  readonly presetId?: StarterPresetId;
  readonly presetAbility?: AbilityKey;
  readonly wondrousSlot?: string;
  readonly abilityType?: "ex" | "su" | "sp" | "none";
  readonly weaponChassisId?: string;
  readonly armorChassisId?: string;
  readonly consumableSubType?: string;
  readonly buffSubType?: string;
  readonly foundryTypeOverride?: string;
}

export interface QuickCreateBuildResult {
  readonly name: string;
  readonly type: string;
  readonly system: Readonly<Record<string, unknown>>;
  readonly destinationTab: QuickCreateDestinationTab;
  readonly footerHint: string;
  readonly drafts: readonly EffectDraft[];
  readonly rules: readonly PF1RuleElementSource[];
  readonly validationErrors: readonly string[];
  readonly originalBookVerified: false;
}

export function buildQuickCreateItemData(input: QuickCreateInput): QuickCreateBuildResult {
  const category = getQuickCreateCategory(input.categoryId);
  const preset = getStarterPreset(input.presetId ?? "blank");
  const trimmedName = input.name.trim() || `New ${category.label}`;

  const drafts = preset.buildDrafts({
    name: trimmedName,
    ...(input.presetAbility ? { ability: input.presetAbility } : {}),
  });

  const rules: PF1RuleElementSource[] = [];
  const validationErrors: string[] = [];

  for (let i = 0; i < drafts.length; i += 1) {
    const res = compileEffectDraftToRule(drafts[i]!);
    if (!res.valid) {
      validationErrors.push(...res.errors);
    } else {
      rules.push(res.rule);
    }
  }

  const system: Record<string, unknown> = {
    rules,
  };

  if (category.defaultSubType) {
    system.subType = category.defaultSubType;
  }

  switch (category.id) {
    case "weapon": {
      const chassis = BASE_WEAPON_CHASSIS_OPTIONS.find(
        (c) => c.id === input.weaponChassisId,
      );
      if (chassis) {
        system.subType = chassis.weaponSubtype;
        system.price = chassis.priceGp;
        system.weight = { value: chassis.weightLbs };
        system.weaponSubtype = chassis.handedness;
      }
      break;
    }
    case "armor": {
      const chassis = BASE_ARMOR_CHASSIS_OPTIONS.find(
        (c) => c.id === input.armorChassisId,
      );
      if (chassis) {
        system.subType = chassis.subType;
        system.price = chassis.priceGp;
        system.weight = { value: chassis.weightLbs };
        system.armor = {
          value: chassis.baseAc,
          dex: chassis.maxDex,
          acp: chassis.acp,
        };
        system.spellFailure = chassis.asf;
      }
      break;
    }
    case "wondrous": {
      system.subType = "wondrous";
      system.slot = input.wondrousSlot ?? "slotless";
      break;
    }
    case "ability": {
      system.subType = "feat";
      system.abilityType = input.abilityType ?? "ex";
      break;
    }
    case "buff": {
      system.subType = input.buffSubType ?? "temp";
      break;
    }
    case "consumable": {
      system.subType = input.consumableSubType ?? "potion";
      break;
    }
    case "spell":
    case "other":
      break;
  }

  return {
    name: trimmedName,
    type: input.foundryTypeOverride ?? category.foundryType,
    system,
    destinationTab: category.destinationTab,
    footerHint: category.footerHint,
    drafts,
    rules,
    validationErrors,
    originalBookVerified: false,
  };
}
