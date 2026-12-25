/**
 * Permanent All-54-Class Normal Operation Fixture Registry (`55` operational profiles
 * across all `54` unique playable PF1e classes, including BOTH Vigilante `avenger` and
 * `stalker` specializations).
 *
 * Categories:
 * - Core (11): barbarian, bard, cleric, druid, fighter, monk, paladin, ranger, rogue, sorcerer, wizard
 * - Base & Alt (11): alchemist, antipaladin, cavalier, gunslinger, inquisitor, magus, ninja, oracle, samurai, summoner, witch
 * - Unchained (4): unchained_barbarian, unchained_monk, unchained_rogue, unchained_summoner
 * - Hybrid (10): arcanist, bloodrager, brawler, hunter, investigator, shaman, skald, slayer, swashbuckler, warpriest
 * - Occult & Wilderness (8 classes / 9 profiles): kineticist, medium, mesmerist, occultist, psychic, shifter, spiritualist, vigilante (avenger + stalker)
 * - Prestige (10): arcane_trickster, assassin, dragon_disciple, duelist, eldritch_knight, hellknight, horizon_walker, mystic_theurge, shadowdancer, stalwart_defender
 *
 * Provenance: `original_book_verified: false` (strict Paizo 1PP RAW baseline).
 */

import type { AbilityKey } from "../../module/engine/types";
import type { PF1Alignment } from "../../module/engine/prerequisite-dag";
import type { StrikeItemInput, StrikeRollOptions } from "../../module/combat-next/strike-factory";
import type { ActorEquipmentArmorInput, SubsystemsHubPipelineState } from "../../module/rules/pipeline";
import type { VigilanteSpecialization } from "../../module/rules/prestige-and-fractional";

export type ClassAuditCategory =
  | "core"
  | "base_alt"
  | "unchained"
  | "hybrid"
  | "occult_wilderness"
  | "prestige";

export type SignatureMechanicKind =
  | "barbarian_rage"
  | "bard_performance"
  | "cleric_channel_and_convert"
  | "druid_companion_and_convert"
  | "fighter_weapon_armor_training"
  | "monk_ki_and_stunning_fist"
  | "paladin_smite_and_loh"
  | "ranger_favored_enemy_and_companion"
  | "rogue_sneak_attack"
  | "sorcerer_spontaneous_and_delivery"
  | "wizard_opposition_and_familiar"
  | "alchemist_mutagen_and_bomb"
  | "antipaladin_smite_and_touch"
  | "cavalier_challenge_and_mount"
  | "gunslinger_grit"
  | "inquisitor_judgment_and_bane"
  | "magus_pool_recall_spellstrike"
  | "ninja_sneak_and_ki"
  | "oracle_revelation_and_convert"
  | "samurai_challenge_and_resolve"
  | "summoner_eidolon"
  | "witch_hex_and_familiar"
  | "unchained_barbarian_rage"
  | "unchained_monk_ki_and_flurry"
  | "unchained_rogue_debilitating_finesse"
  | "unchained_summoner_eidolon"
  | "arcanist_hybrid_spellbook"
  | "bloodrager_bloodrage"
  | "brawler_martial_flexibility"
  | "hunter_animal_companion"
  | "investigator_inspiration_studied"
  | "shaman_hex_and_spirit_animal"
  | "skald_inspired_rage"
  | "slayer_studied_target_sneak"
  | "swashbuckler_parry_panache"
  | "warpriest_sacred_weapon_fervor_armor"
  | "kineticist_burn_blast_hub"
  | "medium_spirit_and_surge"
  | "mesmerist_stare_hub"
  | "occultist_mental_focus_hub"
  | "psychic_cast_phrenic_hub"
  | "shifter_claws_and_aspect"
  | "spiritualist_phantom"
  | "vigilante_avenger_bab"
  | "vigilante_stalker_hidden_strike"
  | "prestige_arcane_trickster"
  | "prestige_assassin"
  | "prestige_dragon_disciple"
  | "prestige_duelist"
  | "prestige_eldritch_knight"
  | "prestige_hellknight"
  | "prestige_horizon_walker"
  | "prestige_mystic_theurge"
  | "prestige_shadowdancer"
  | "prestige_stalwart_defender";

export interface ClassBuilderFixtureSetup {
  readonly raceId: string;
  readonly alignment: PF1Alignment;
  readonly baseAbilities: Readonly<Record<AbilityKey, number>>;
  /** Base class levels (for non-prestige: `{ [classTag]: level }`; for prestige: legal base entry classes). */
  readonly baseClassLevels: Readonly<Record<string, number>>;
  readonly prestigeLevel?: number;
  readonly prestigeCastingTarget?: string;
  readonly prestigeSpecialConfirmations?: {
    readonly completedAssassinKill?: boolean;
    readonly passedHellknightTest?: boolean;
  };
  readonly expectedSpellbookAdvancements?: Readonly<Record<string, number>>;
  readonly skillRanks?: Readonly<Record<string, number>>;
  readonly feats?: readonly string[];
  readonly vigilanteSpecialization?: VigilanteSpecialization;
  /** Embedded spellcasting items seeded onto the live mock actor before commit. */
  readonly initialSpellbooks?: readonly {
    readonly id: string;
    readonly name: string;
    readonly identifier: string;
    readonly classTag: string;
  }[];
}

export interface ClassRestFixtureSetup {
  readonly maxHp: number;
  readonly currentHp: number;
  readonly tempHp: number;
  readonly nonlethalHp: number;
  readonly abilityDamage: Readonly<Partial<Record<AbilityKey, number>>>;
  readonly abilityDrain: Readonly<Partial<Record<AbilityKey, number>>>;
  readonly dailyFeatureId: string;
  readonly dailyFeatureName: string;
  readonly dailyFeatureUsesBefore: number;
  readonly dailyFeatureUsesMax: number;
  readonly hasSpellcasting: boolean;
  readonly spell1SlotsBefore?: number;
  readonly spell1SlotsMax?: number;
  readonly preparedSpellBefore?: number;
  readonly preparedSpellMax?: number;
  readonly kineticistBurnBefore?: number;
  readonly subsystemsHubFlag?: Readonly<Record<string, unknown>>;
}

export interface ClassNormalOpProfile {
  readonly profileId: string;
  readonly classTag: string;
  readonly displayName: string;
  readonly category: ClassAuditCategory;
  readonly isPrestige: boolean;
  readonly vigilanteSpecialization?: VigilanteSpecialization;
  readonly legacyTagAliases: readonly string[];
  readonly expectedPackYamlTag: string;
  readonly expectedWaveAUuid?: string;
  readonly builderSetup: ClassBuilderFixtureSetup;
  readonly expectedTotalLevel: number;
  readonly expectedBab: number;
  readonly expectedBaseSaves: Readonly<{ fort: number; ref: number; will: number }>;
  readonly expectedHd: 6 | 8 | 10 | 12;
  readonly equippedArmor?: ActorEquipmentArmorInput;
  readonly pipelineSubsystemsHub?: SubsystemsHubPipelineState;
  readonly primaryStrikeItems: readonly StrikeItemInput[];
  readonly primaryStrikeRollOptions?: StrikeRollOptions;
  readonly expectedPrimaryStrikeKind:
    | "weapon"
    | "unarmed_flurry"
    | "bomb"
    | "kinetic_blast"
    | "claws"
    | "firearm"
    | "spell_touch";
  readonly signatureMechanic: {
    readonly kind: SignatureMechanicKind;
    readonly label: string;
  };
  readonly restSetup: ClassRestFixtureSetup;
  readonly original_book_verified: false;
}

/* -------------------------------------------------------------------------- */
/*  Reusable Equipment / Strike Item Builders                                 */
/* -------------------------------------------------------------------------- */

function makeWeaponItem(opts: {
  id: string;
  name: string;
  weaponSubtype: "light" | "1h" | "2h" | "ranged";
  held?: "1h" | "2h" | "ranged";
  damageDice: string;
  damageTypes: readonly string[];
  critRange?: number;
  critMultiplier?: number;
  enh?: number;
  isFirearm?: boolean;
  isTouch?: boolean;
  isRayOrSpellTouch?: boolean;
  isBomb?: boolean;
  isSplash?: boolean;
  rangeIncrementFt?: number;
  weaponGroups?: readonly string[];
  properties?: readonly string[];
}): StrikeItemInput {
  return {
    id: opts.id,
    name: opts.name,
    type: "weapon",
    equipped: true,
    proficient: true,
    weaponSubtype: opts.weaponSubtype,
    held: opts.held ?? (opts.weaponSubtype === "ranged" ? "ranged" : opts.weaponSubtype === "2h" ? "2h" : "1h"),
    damageDice: opts.damageDice,
    damageTypes: opts.damageTypes,
    critRange: opts.critRange ?? 20,
    critMultiplier: opts.critMultiplier ?? 2,
    enh: opts.enh ?? 1,
    masterwork: true,
    isFirearm: opts.isFirearm,
    isTouch: opts.isTouch,
    isRayOrSpellTouch: opts.isRayOrSpellTouch,
    isBomb: opts.isBomb,
    isSplash: opts.isSplash,
    rangeIncrementFt: opts.rangeIncrementFt,
    weaponGroups: opts.weaponGroups,
    properties: opts.properties,
  };
}

function makeSpellTouchStrike(id: string, name: string, damageDice = "3d6", damageType = "fire"): StrikeItemInput {
  return {
    id,
    name,
    type: "attack",
    subType: "spell",
    equipped: true,
    proficient: true,
    weaponSubtype: "ranged",
    held: "ranged",
    isTouch: true,
    isRayOrSpellTouch: true,
    damageDice,
    damageTypes: [damageType],
    critRange: 20,
    critMultiplier: 2,
    rangeIncrementFt: 30,
  };
}

function makeLightArmor(id = "armor-chain-shirt"): ActorEquipmentArmorInput {
  return {
    id,
    name: "+1 Chain Shirt",
    kind: "armor",
    baseAC: 4,
    enhAC: 1,
    maxDex: 4,
    equipped: true,
  };
}

function makeMediumArmor(id = "armor-breastplate"): ActorEquipmentArmorInput {
  return {
    id,
    name: "+1 Breastplate",
    kind: "armor",
    baseAC: 6,
    enhAC: 1,
    maxDex: 3,
    equipped: true,
  };
}

function makeHeavyArmor(id = "armor-full-plate"): ActorEquipmentArmorInput {
  return {
    id,
    name: "+1 Full Plate",
    kind: "armor",
    baseAC: 9,
    enhAC: 1,
    maxDex: 1,
    equipped: true,
  };
}

function makeRestSetup(overrides: Partial<ClassRestFixtureSetup> & {
  dailyFeatureId: string;
  dailyFeatureName: string;
  hasSpellcasting: boolean;
}): ClassRestFixtureSetup {
  return {
    maxHp: 56,
    currentHp: 28,
    tempHp: 4,
    nonlethalHp: 12,
    abilityDamage: { str: 2, con: 2 },
    abilityDrain: { wis: 1 },
    dailyFeatureUsesBefore: 1,
    dailyFeatureUsesMax: 5,
    spell1SlotsBefore: overrides.hasSpellcasting ? 1 : undefined,
    spell1SlotsMax: overrides.hasSpellcasting ? 4 : undefined,
    preparedSpellBefore: overrides.hasSpellcasting ? 1 : undefined,
    preparedSpellMax: overrides.hasSpellcasting ? 2 : undefined,
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/*  Canonical 55-Profile Registry (54 Unique Playable PF1e Classes)           */
/* -------------------------------------------------------------------------- */

export const ALL_54_CLASS_PROFILES: readonly ClassNormalOpProfile[] = Object.freeze<ClassNormalOpProfile[]>([
  /* =========================== CORE (11) =========================== */
  {
    profileId: "barbarian",
    classTag: "barbarian",
    displayName: "Barbarian",
    category: "core",
    isPrestige: false,
    legacyTagAliases: ["Barbarian", "class:Barbarian"],
    expectedPackYamlTag: "barbarian",
    builderSetup: {
      raceId: "human",
      alignment: "CN",
      baseAbilities: { str: 16, dex: 13, con: 15, int: 10, wis: 11, cha: 8 },
      baseClassLevels: { barbarian: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 1, will: 1 },
    expectedHd: 12,
    equippedArmor: makeMediumArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-greataxe", name: "+1 Greataxe", weaponSubtype: "2h", damageDice: "1d12", damageTypes: ["slashing"], critMultiplier: 3, weaponGroups: ["axes"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "barbarian_rage", label: "Core Rage (+4 Str/Con, +2 Will, -2 AC)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-rage", dailyFeatureName: "Rage Rounds", hasSpellcasting: false, maxHp: 68, currentHp: 34 }),
    original_book_verified: false,
  },
  {
    profileId: "bard",
    classTag: "bard",
    displayName: "Bard",
    category: "core",
    isPrestige: false,
    legacyTagAliases: ["Bard", "class:Bard"],
    expectedPackYamlTag: "bard",
    builderSetup: {
      raceId: "human",
      alignment: "CG",
      baseAbilities: { str: 11, dex: 15, con: 13, int: 11, wis: 10, cha: 15 },
      baseClassLevels: { bard: 5 },
      initialSpellbooks: [{ id: "sc-bard", name: "Bard Spells", identifier: "primary", classTag: "bard" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 1, ref: 4, will: 4 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-rapier", name: "+1 Rapier", weaponSubtype: "1h", damageDice: "1d6", damageTypes: ["piercing"], critRange: 18, weaponGroups: ["bladesLight"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "bard_performance", label: "Inspire Courage (+2 competence) & Versatile Performance" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-bard-perf", dailyFeatureName: "Bardic Performance", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "cleric",
    classTag: "cleric",
    displayName: "Cleric",
    category: "core",
    isPrestige: false,
    legacyTagAliases: ["Cleric", "class:Cleric"],
    expectedPackYamlTag: "cleric",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 13, dex: 10, con: 13, int: 10, wis: 16, cha: 13 },
      baseClassLevels: { cleric: 5 },
      initialSpellbooks: [{ id: "sc-cleric", name: "Cleric Spells", identifier: "primary", classTag: "cleric" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 4, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeMediumArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-morningstar", name: "+1 Morningstar", weaponSubtype: "1h", damageDice: "1d8", damageTypes: ["bludgeoning", "piercing"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "cleric_channel_and_convert", label: "Channel Positive Energy (3d6) & Spontaneous Cure Conversion" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-channel", dailyFeatureName: "Channel Energy", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "druid",
    classTag: "druid",
    displayName: "Druid",
    category: "core",
    isPrestige: false,
    legacyTagAliases: ["Druid", "class:Druid"],
    expectedPackYamlTag: "druid",
    builderSetup: {
      raceId: "human",
      alignment: "N",
      baseAbilities: { str: 13, dex: 11, con: 13, int: 10, wis: 17, cha: 10 },
      baseClassLevels: { druid: 5 },
      initialSpellbooks: [{ id: "sc-druid", name: "Druid Spells", identifier: "primary", classTag: "druid" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 4, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: { id: "armor-hide", name: "+1 Dragonhide Breastplate", kind: "armor", baseAC: 6, enhAC: 1, maxDex: 3, equipped: true, isNonMetal: true },
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-scimitar", name: "+1 Scimitar", weaponSubtype: "1h", damageDice: "1d6", damageTypes: ["slashing"], critRange: 18, weaponGroups: ["bladesHeavy"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "druid_companion_and_convert", label: "Animal Companion (Full Druid Level) & Spontaneous Summon Nature's Ally" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-wildshape", dailyFeatureName: "Wild Shape", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "fighter",
    classTag: "fighter",
    displayName: "Fighter",
    category: "core",
    isPrestige: false,
    legacyTagAliases: ["Fighter", "class:Fighter"],
    expectedPackYamlTag: "fighter",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 16, dex: 13, con: 15, int: 10, wis: 11, cha: 8 },
      baseClassLevels: { fighter: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 1, will: 1 },
    expectedHd: 10,
    equippedArmor: makeHeavyArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-longsword", name: "+1 Longsword", weaponSubtype: "1h", damageDice: "1d8", damageTypes: ["slashing"], critRange: 19, weaponGroups: ["bladesHeavy"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "fighter_weapon_armor_training", label: "Weapon Training (+1 Heavy Blades) & Armor Training" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-second-wind", dailyFeatureName: "Combat Stamina Pool", hasSpellcasting: false, maxHp: 64, currentHp: 30 }),
    original_book_verified: false,
  },
  {
    profileId: "monk",
    classTag: "monk",
    displayName: "Monk",
    category: "core",
    isPrestige: false,
    legacyTagAliases: ["Monk", "class:Monk"],
    expectedPackYamlTag: "monk",
    builderSetup: {
      raceId: "human",
      alignment: "LG",
      baseAbilities: { str: 14, dex: 15, con: 13, int: 10, wis: 15, cha: 8 },
      baseClassLevels: { monk: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 4, ref: 4, will: 4 },
    expectedHd: 8,
    primaryStrikeItems: [],
    primaryStrikeRollOptions: { includeUnarmed: true, flurryOfBlows: true },
    expectedPrimaryStrikeKind: "unarmed_flurry",
    signatureMechanic: { kind: "monk_ki_and_stunning_fist", label: "Ki Pool & Stunning Fist DC" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-ki", dailyFeatureName: "Ki Pool", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "paladin",
    classTag: "paladin",
    displayName: "Paladin",
    category: "core",
    isPrestige: false,
    legacyTagAliases: ["Paladin", "class:Paladin"],
    expectedPackYamlTag: "paladin",
    builderSetup: {
      raceId: "human",
      alignment: "LG",
      baseAbilities: { str: 16, dex: 10, con: 13, int: 10, wis: 10, cha: 15 },
      baseClassLevels: { paladin: 5 },
      initialSpellbooks: [{ id: "sc-paladin", name: "Paladin Spells", identifier: "primary", classTag: "paladin" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 1, will: 4 },
    expectedHd: 10,
    equippedArmor: makeHeavyArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-greatsword", name: "+1 Greatsword", weaponSubtype: "2h", damageDice: "2d6", damageTypes: ["slashing"], critRange: 19, weaponGroups: ["bladesHeavy"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "paladin_smite_and_loh", label: "Smite Evil (+Cha atk/AC, +Lvl dmg) & Lay on Hands" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-smite-evil", dailyFeatureName: "Smite Evil", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "ranger",
    classTag: "ranger",
    displayName: "Ranger",
    category: "core",
    isPrestige: false,
    legacyTagAliases: ["Ranger", "class:Ranger"],
    expectedPackYamlTag: "ranger",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 15, dex: 15, con: 13, int: 10, wis: 13, cha: 8 },
      baseClassLevels: { ranger: 5 },
      initialSpellbooks: [{ id: "sc-ranger", name: "Ranger Spells", identifier: "primary", classTag: "ranger" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 4, will: 1 },
    expectedHd: 10,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-longbow", name: "+1 Composite Longbow", weaponSubtype: "ranged", damageDice: "1d8", damageTypes: ["piercing"], critMultiplier: 3, rangeIncrementFt: 110, weaponGroups: ["bows"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "ranger_favored_enemy_and_companion", label: "Favored Enemy (+4) & Ranger Animal Companion (Level - 3)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-hunters-bond", dailyFeatureName: "Hunter's Bond", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "rogue",
    classTag: "rogue",
    displayName: "Rogue",
    category: "core",
    isPrestige: false,
    legacyTagAliases: ["Rogue", "class:Rogue"],
    expectedPackYamlTag: "rogue",
    builderSetup: {
      raceId: "human",
      alignment: "CN",
      baseAbilities: { str: 11, dex: 16, con: 13, int: 13, wis: 10, cha: 11 },
      baseClassLevels: { rogue: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 1, ref: 4, will: 1 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-shortsword", name: "+1 Short Sword", weaponSubtype: "light", damageDice: "1d6", damageTypes: ["piercing"], critRange: 19, weaponGroups: ["bladesLight"] }),
    ],
    primaryStrikeRollOptions: { weaponFinesse: true },
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "rogue_sneak_attack", label: "Sneak Attack (3d6 precision at L5)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-rogue-talent", dailyFeatureName: "Minor Magic", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "sorcerer",
    classTag: "sorcerer",
    displayName: "Sorcerer",
    category: "core",
    isPrestige: false,
    legacyTagAliases: ["Sorcerer", "class:Sorcerer"],
    expectedPackYamlTag: "sorcerer",
    builderSetup: {
      raceId: "human",
      alignment: "CG",
      baseAbilities: { str: 8, dex: 14, con: 13, int: 11, wis: 10, cha: 17 },
      baseClassLevels: { sorcerer: 5 },
      initialSpellbooks: [{ id: "sc-sorcerer", name: "Sorcerer Spells", identifier: "primary", classTag: "sorcerer" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 2,
    expectedBaseSaves: { fort: 1, ref: 1, will: 4 },
    expectedHd: 6,
    primaryStrikeItems: [makeSpellTouchStrike("atk-scorching-ray", "Scorching Ray", "4d6", "fire")],
    expectedPrimaryStrikeKind: "spell_touch",
    signatureMechanic: { kind: "sorcerer_spontaneous_and_delivery", label: "Spontaneous Arcane Spellcasting & Spell Touch Delivery" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-bloodline-power", dailyFeatureName: "Bloodline Power", hasSpellcasting: true, maxHp: 38, currentHp: 18 }),
    original_book_verified: false,
  },
  {
    profileId: "wizard",
    classTag: "wizard",
    displayName: "Wizard",
    category: "core",
    isPrestige: false,
    legacyTagAliases: ["Wizard", "class:Wizard"],
    expectedPackYamlTag: "wizard",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 8, dex: 14, con: 13, int: 17, wis: 11, cha: 10 },
      baseClassLevels: { wizard: 5 },
      initialSpellbooks: [{ id: "sc-wizard", name: "Wizard Spells", identifier: "primary", classTag: "wizard" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 2,
    expectedBaseSaves: { fort: 1, ref: 1, will: 4 },
    expectedHd: 6,
    primaryStrikeItems: [makeSpellTouchStrike("atk-ray-enfeeblement", "Ray of Frost / Touch", "1d3", "cold")],
    expectedPrimaryStrikeKind: "spell_touch",
    signatureMechanic: { kind: "wizard_opposition_and_familiar", label: "Opposition School 2-Slot Cost & Arcane Familiar" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-arcane-bond", dailyFeatureName: "Arcane Bond", hasSpellcasting: true, maxHp: 38, currentHp: 19 }),
    original_book_verified: false,
  },

  /* =========================== BASE & ALT (11) =========================== */
  {
    profileId: "alchemist",
    classTag: "alchemist",
    displayName: "Alchemist",
    category: "base_alt",
    isPrestige: false,
    legacyTagAliases: ["Alchemist", "class:Alchemist"],
    expectedPackYamlTag: "alchemist",
    builderSetup: {
      raceId: "human",
      alignment: "CN",
      baseAbilities: { str: 10, dex: 16, con: 13, int: 15, wis: 11, cha: 8 },
      baseClassLevels: { alchemist: 5 },
      initialSpellbooks: [{ id: "sc-alchemist", name: "Alchemist Extracts", identifier: "primary", classTag: "alchemist" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 4, ref: 4, will: 1 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({
        id: "wpn-bomb",
        name: "Alchemist Bomb",
        weaponSubtype: "ranged",
        damageDice: "3d6",
        damageTypes: ["fire"],
        enh: 0,
        isTouch: true,
        isBomb: true,
        isSplash: true,
        rangeIncrementFt: 20,
      }),
    ],
    expectedPrimaryStrikeKind: "bomb",
    signatureMechanic: { kind: "alchemist_mutagen_and_bomb", label: "Dexterity Mutagen (+4 Dex, +2 NA, -2 Wis penalty) & 3d6 Bomb" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-bomb", dailyFeatureName: "Alchemist Bombs", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "antipaladin",
    classTag: "antipaladin",
    displayName: "Antipaladin",
    category: "base_alt",
    isPrestige: false,
    legacyTagAliases: ["Antipaladin", "anti_paladin", "class:Antipaladin"],
    expectedPackYamlTag: "antipaladin",
    builderSetup: {
      raceId: "human",
      alignment: "CE",
      baseAbilities: { str: 16, dex: 10, con: 13, int: 10, wis: 10, cha: 15 },
      baseClassLevels: { antipaladin: 5 },
      initialSpellbooks: [{ id: "sc-antipaladin", name: "Antipaladin Spells", identifier: "primary", classTag: "antipaladin" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 1, will: 4 },
    expectedHd: 10,
    equippedArmor: makeHeavyArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-falchion", name: "+1 Falchion", weaponSubtype: "2h", damageDice: "2d4", damageTypes: ["slashing"], critRange: 18, weaponGroups: ["bladesHeavy"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "antipaladin_smite_and_touch", label: "Smite Good & Touch of Corruption" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-smite-good", dailyFeatureName: "Smite Good", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "cavalier",
    classTag: "cavalier",
    displayName: "Cavalier",
    category: "base_alt",
    isPrestige: false,
    legacyTagAliases: ["Cavalier", "class:Cavalier"],
    expectedPackYamlTag: "cavalier",
    builderSetup: {
      raceId: "human",
      alignment: "LG",
      baseAbilities: { str: 17, dex: 11, con: 13, int: 10, wis: 10, cha: 13 },
      baseClassLevels: { cavalier: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 1, will: 1 },
    expectedHd: 10,
    equippedArmor: makeHeavyArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-lance", name: "+1 Lance", weaponSubtype: "2h", damageDice: "1d8", damageTypes: ["piercing"], critMultiplier: 3, weaponGroups: ["spears"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "cavalier_challenge_and_mount", label: "Cavalier Challenge (+Level damage, -2 AC vs others) & Mount" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-challenge", dailyFeatureName: "Challenge", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "gunslinger",
    classTag: "gunslinger",
    displayName: "Gunslinger",
    category: "base_alt",
    isPrestige: false,
    legacyTagAliases: ["Gunslinger", "class:Gunslinger"],
    expectedPackYamlTag: "gunslinger",
    builderSetup: {
      raceId: "human",
      alignment: "CN",
      baseAbilities: { str: 10, dex: 16, con: 13, int: 10, wis: 15, cha: 10 },
      baseClassLevels: { gunslinger: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 4, will: 1 },
    expectedHd: 10,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({
        id: "wpn-pistol",
        name: "+1 Pistol",
        weaponSubtype: "ranged",
        damageDice: "1d8",
        damageTypes: ["bludgeoning", "piercing"],
        critMultiplier: 4,
        isFirearm: true,
        rangeIncrementFt: 20,
        weaponGroups: ["firearms"],
      }),
    ],
    expectedPrimaryStrikeKind: "firearm",
    signatureMechanic: { kind: "gunslinger_grit", label: "Gunslinger Grit Pool & Crit Regain" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-grit", dailyFeatureName: "Grit Pool", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "inquisitor",
    classTag: "inquisitor",
    displayName: "Inquisitor",
    category: "base_alt",
    isPrestige: false,
    legacyTagAliases: ["Inquisitor", "class:Inquisitor"],
    expectedPackYamlTag: "inquisitor",
    builderSetup: {
      raceId: "human",
      alignment: "LN",
      baseAbilities: { str: 15, dex: 11, con: 13, int: 10, wis: 15, cha: 10 },
      baseClassLevels: { inquisitor: 5 },
      initialSpellbooks: [{ id: "sc-inquisitor", name: "Inquisitor Spells", identifier: "primary", classTag: "inquisitor" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 4, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeMediumArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-greatsword-inq", name: "+1 Greatsword", weaponSubtype: "2h", damageDice: "2d6", damageTypes: ["slashing"], critRange: 19 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "inquisitor_judgment_and_bane", label: "Inquisitor Judgment & Bane (+2 enh, +2d6)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-judgment", dailyFeatureName: "Judgment", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "magus",
    classTag: "magus",
    displayName: "Magus",
    category: "base_alt",
    isPrestige: false,
    legacyTagAliases: ["Magus", "class:Magus"],
    expectedPackYamlTag: "magus",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 13, dex: 15, con: 13, int: 15, wis: 10, cha: 8 },
      baseClassLevels: { magus: 5 },
      initialSpellbooks: [{ id: "sc-magus", name: "Magus Spells", identifier: "primary", classTag: "magus" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 4, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-scimitar-mag", name: "+1 Scimitar", weaponSubtype: "1h", damageDice: "1d6", damageTypes: ["slashing"], critRange: 18 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "magus_pool_recall_spellstrike", label: "Arcane Pool Enhancement, Spell Recall & Spellstrike" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-arcane-pool", dailyFeatureName: "Arcane Pool", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "ninja",
    classTag: "ninja",
    displayName: "Ninja",
    category: "base_alt",
    isPrestige: false,
    legacyTagAliases: ["Ninja", "class:Ninja"],
    expectedPackYamlTag: "ninja",
    builderSetup: {
      raceId: "human",
      alignment: "CN",
      baseAbilities: { str: 11, dex: 15, con: 13, int: 11, wis: 10, cha: 15 },
      baseClassLevels: { ninja: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 1, ref: 4, will: 1 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-wakizashi", name: "+1 Wakizashi", weaponSubtype: "light", damageDice: "1d6", damageTypes: ["piercing", "slashing"], critRange: 18 }),
    ],
    primaryStrikeRollOptions: { weaponFinesse: true },
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "ninja_sneak_and_ki", label: "Ninja Sneak Attack (3d6) & Cha-Based Ki Pool" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-ninja-ki", dailyFeatureName: "Ki Pool (Ninja)", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "oracle",
    classTag: "oracle",
    displayName: "Oracle",
    category: "base_alt",
    isPrestige: false,
    legacyTagAliases: ["Oracle", "class:Oracle"],
    expectedPackYamlTag: "oracle",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 13, dex: 11, con: 13, int: 10, wis: 10, cha: 17 },
      baseClassLevels: { oracle: 5 },
      initialSpellbooks: [{ id: "sc-oracle", name: "Oracle Spells", identifier: "primary", classTag: "oracle" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 1, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeMediumArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-spear", name: "+1 Longspear", weaponSubtype: "2h", damageDice: "1d8", damageTypes: ["piercing"], critMultiplier: 3, properties: ["rch"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "oracle_revelation_and_convert", label: "Oracle Spontaneous Divine Casting & Roll Options Dock" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-revelation", dailyFeatureName: "Mystery Revelation", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "samurai",
    classTag: "samurai",
    displayName: "Samurai",
    category: "base_alt",
    isPrestige: false,
    legacyTagAliases: ["Samurai", "class:Samurai"],
    expectedPackYamlTag: "samurai",
    builderSetup: {
      raceId: "human",
      alignment: "LN",
      baseAbilities: { str: 16, dex: 11, con: 13, int: 10, wis: 11, cha: 13 },
      baseClassLevels: { samurai: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 1, will: 1 },
    expectedHd: 10,
    equippedArmor: makeHeavyArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-katana", name: "+1 Katana", weaponSubtype: "1h", held: "2h", damageDice: "1d8", damageTypes: ["slashing"], critRange: 18 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "samurai_challenge_and_resolve", label: "Samurai Challenge & Resolve" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-resolve", dailyFeatureName: "Resolve", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "summoner",
    classTag: "summoner",
    displayName: "Summoner",
    category: "base_alt",
    isPrestige: false,
    legacyTagAliases: ["Summoner", "class:Summoner"],
    expectedPackYamlTag: "summoner",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 10, dex: 13, con: 13, int: 11, wis: 10, cha: 17 },
      baseClassLevels: { summoner: 5 },
      initialSpellbooks: [{ id: "sc-summoner", name: "Summoner Spells", identifier: "primary", classTag: "summoner" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 1, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-xbow-sum", name: "+1 Light Crossbow", weaponSubtype: "ranged", damageDice: "1d8", damageTypes: ["piercing"], critRange: 19, rangeIncrementFt: 80 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "summoner_eidolon", label: "APG Eidolon Profile & Synthesist Temp HP Isolation" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-summon-monster", dailyFeatureName: "Summon Monster SLA", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "witch",
    classTag: "witch",
    displayName: "Witch",
    category: "base_alt",
    isPrestige: false,
    legacyTagAliases: ["Witch", "class:Witch"],
    expectedPackYamlTag: "witch",
    builderSetup: {
      raceId: "human",
      alignment: "CN",
      baseAbilities: { str: 8, dex: 14, con: 13, int: 17, wis: 11, cha: 10 },
      baseClassLevels: { witch: 5 },
      initialSpellbooks: [{ id: "sc-witch", name: "Witch Spells", identifier: "primary", classTag: "witch" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 2,
    expectedBaseSaves: { fort: 1, ref: 1, will: 4 },
    expectedHd: 6,
    primaryStrikeItems: [makeSpellTouchStrike("atk-ill-omen-touch", "Touch of Fatigue / Ray", "1d6", "negative")],
    expectedPrimaryStrikeKind: "spell_touch",
    signatureMechanic: { kind: "witch_hex_and_familiar", label: "Witch Hex (Slumber DC + 24h Lockout) & Familiar" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-hex-cackle", dailyFeatureName: "Major Hex Pool", hasSpellcasting: true, maxHp: 38, currentHp: 20 }),
    original_book_verified: false,
  },

  /* =========================== UNCHAINED (4) =========================== */
  {
    profileId: "unchained_barbarian",
    classTag: "unchained_barbarian",
    displayName: "Unchained Barbarian",
    category: "unchained",
    isPrestige: false,
    legacyTagAliases: ["barbarianUnchained", "barbarian_unchained", "Barbarian (Unchained)", "class:Unchained Barbarian"],
    expectedPackYamlTag: "barbarianUnchained",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.W3EjUgYLJ1D9qDKw",
    builderSetup: {
      raceId: "human",
      alignment: "CN",
      baseAbilities: { str: 16, dex: 13, con: 15, int: 10, wis: 11, cha: 8 },
      baseClassLevels: { unchained_barbarian: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 1, will: 1 },
    expectedHd: 12,
    equippedArmor: makeMediumArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-uc-earthbreaker", name: "+1 Earth Breaker", weaponSubtype: "2h", damageDice: "2d6", damageTypes: ["bludgeoning"], critMultiplier: 3 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "unchained_barbarian_rage", label: "Unchained Rage (+2 atk/dmg, +2 Will, -2 AC, 2*Lvl Temp HP)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-uc-rage", dailyFeatureName: "Unchained Rage Rounds", hasSpellcasting: false, maxHp: 68, currentHp: 32 }),
    original_book_verified: false,
  },
  {
    profileId: "unchained_monk",
    classTag: "unchained_monk",
    displayName: "Unchained Monk",
    category: "unchained",
    isPrestige: false,
    legacyTagAliases: ["monkUnchained", "monk_unchained", "Monk (Unchained)", "class:Unchained Monk"],
    expectedPackYamlTag: "monkUnchained",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.5mQIOIw4hDhlREPo",
    builderSetup: {
      raceId: "human",
      alignment: "LG",
      baseAbilities: { str: 14, dex: 15, con: 13, int: 10, wis: 15, cha: 8 },
      baseClassLevels: { unchained_monk: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 4, will: 1 },
    expectedHd: 10,
    primaryStrikeItems: [],
    primaryStrikeRollOptions: { includeUnarmed: true, flurryOfBlows: true },
    expectedPrimaryStrikeKind: "unarmed_flurry",
    signatureMechanic: { kind: "unchained_monk_ki_and_flurry", label: "Unchained Monk Full-BAB Flurry & L3+ Ki Pool" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-uc-ki", dailyFeatureName: "Ki Pool (Unchained)", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "unchained_rogue",
    classTag: "unchained_rogue",
    displayName: "Unchained Rogue",
    category: "unchained",
    isPrestige: false,
    legacyTagAliases: ["rogueUnchained", "rogue_unchained", "Rogue (Unchained)", "class:Unchained Rogue"],
    expectedPackYamlTag: "rogueUnchained",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.5tsZI6zk29yX1ckA",
    builderSetup: {
      raceId: "human",
      alignment: "CN",
      baseAbilities: { str: 10, dex: 17, con: 13, int: 13, wis: 10, cha: 11 },
      baseClassLevels: { unchained_rogue: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 1, ref: 4, will: 1 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-uc-kukri", name: "+1 Kukri", weaponSubtype: "light", damageDice: "1d4", damageTypes: ["slashing"], critRange: 18 }),
    ],
    primaryStrikeRollOptions: { weaponFinesse: true },
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "unchained_rogue_debilitating_finesse", label: "Debilitating Injury (Bewildered) & Finesse Training (Dex-to-Damage)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-uc-edge", dailyFeatureName: "Rogue's Edge", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "unchained_summoner",
    classTag: "unchained_summoner",
    displayName: "Unchained Summoner",
    category: "unchained",
    isPrestige: false,
    legacyTagAliases: ["summonerUnchained", "summoner_unchained", "Summoner (Unchained)", "class:Unchained Summoner"],
    expectedPackYamlTag: "summonerUnchained",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.5iDrtRQMuIhLymUA",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 10, dex: 13, con: 13, int: 11, wis: 10, cha: 17 },
      baseClassLevels: { unchained_summoner: 5 },
      initialSpellbooks: [{ id: "sc-uc-summoner", name: "Unchained Summoner Spells", identifier: "primary", classTag: "unchained_summoner" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 1, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-uc-spear", name: "+1 Spear", weaponSubtype: "2h", damageDice: "1d8", damageTypes: ["piercing"], critMultiplier: 3 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "unchained_summoner_eidolon", label: "Unchained Eidolon Subtype & Evolution Pool" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-uc-summon", dailyFeatureName: "Summon Monster SLA (Unchained)", hasSpellcasting: true }),
    original_book_verified: false,
  },

  /* =========================== HYBRID (10) =========================== */
  {
    profileId: "arcanist",
    classTag: "arcanist",
    displayName: "Arcanist",
    category: "hybrid",
    isPrestige: false,
    legacyTagAliases: ["Arcanist", "class:Arcanist"],
    expectedPackYamlTag: "arcanist",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 8, dex: 13, con: 13, int: 17, wis: 10, cha: 13 },
      baseClassLevels: { arcanist: 5 },
      initialSpellbooks: [{ id: "sc-arcanist", name: "Arcanist Spells", identifier: "primary", classTag: "arcanist" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 2,
    expectedBaseSaves: { fort: 1, ref: 1, will: 4 },
    expectedHd: 6,
    primaryStrikeItems: [makeSpellTouchStrike("atk-arcanist-blast", "Arcane Bolt / Touch", "1d4+2", "force")],
    expectedPrimaryStrikeKind: "spell_touch",
    signatureMechanic: { kind: "arcanist_hybrid_spellbook", label: "Arcanist Hybrid Spellbook (Distinct Prepared vs Daily Casts, ACG p. 9)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-reservoir", dailyFeatureName: "Arcane Reservoir", hasSpellcasting: true, maxHp: 38, currentHp: 18 }),
    original_book_verified: false,
  },
  {
    profileId: "bloodrager",
    classTag: "bloodrager",
    displayName: "Bloodrager",
    category: "hybrid",
    isPrestige: false,
    legacyTagAliases: ["Bloodrager", "class:Bloodrager"],
    expectedPackYamlTag: "bloodrager",
    builderSetup: {
      raceId: "human",
      alignment: "CG",
      baseAbilities: { str: 15, dex: 11, con: 15, int: 10, wis: 10, cha: 13 },
      baseClassLevels: { bloodrager: 5 },
      initialSpellbooks: [{ id: "sc-bloodrager", name: "Bloodrager Spells", identifier: "primary", classTag: "bloodrager" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 1, will: 1 },
    expectedHd: 10,
    equippedArmor: makeMediumArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-nodachi", name: "+1 Nodachi", weaponSubtype: "2h", damageDice: "1d10", damageTypes: ["piercing", "slashing"], critRange: 18 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "bloodrager_bloodrage", label: "Bloodrage (+4 Str/Con, +2 Will, -2 AC) & Rage Mutual Exclusion" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-bloodrage", dailyFeatureName: "Bloodrage Rounds", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "brawler",
    classTag: "brawler",
    displayName: "Brawler",
    category: "hybrid",
    isPrestige: false,
    legacyTagAliases: ["Brawler", "class:Brawler"],
    expectedPackYamlTag: "brawler",
    builderSetup: {
      raceId: "human",
      alignment: "CG",
      baseAbilities: { str: 16, dex: 15, con: 13, int: 10, wis: 11, cha: 8 },
      baseClassLevels: { brawler: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 4, will: 1 },
    expectedHd: 10,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [],
    primaryStrikeRollOptions: { includeUnarmed: true, flurryOfBlows: true },
    expectedPrimaryStrikeKind: "unarmed_flurry",
    signatureMechanic: { kind: "brawler_martial_flexibility", label: "Martial Flexibility (Move-Action Combat Feat Pool)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-martial-flex", dailyFeatureName: "Martial Flexibility", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "hunter",
    classTag: "hunter",
    displayName: "Hunter",
    category: "hybrid",
    isPrestige: false,
    legacyTagAliases: ["Hunter", "class:Hunter"],
    expectedPackYamlTag: "hunter",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 15, dex: 13, con: 13, int: 10, wis: 15, cha: 8 },
      baseClassLevels: { hunter: 5 },
      initialSpellbooks: [{ id: "sc-hunter", name: "Hunter Spells", identifier: "primary", classTag: "hunter" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 4, ref: 4, will: 1 },
    expectedHd: 8,
    equippedArmor: makeMediumArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-hunter-bow", name: "+1 Composite Longbow", weaponSubtype: "ranged", damageDice: "1d8", damageTypes: ["piercing"], critMultiplier: 3, rangeIncrementFt: 110 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "hunter_animal_companion", label: "Hunter Full-Level Animal Companion (ACG p. 27)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-animal-focus", dailyFeatureName: "Animal Focus", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "investigator",
    classTag: "investigator",
    displayName: "Investigator",
    category: "hybrid",
    isPrestige: false,
    legacyTagAliases: ["Investigator", "class:Investigator"],
    expectedPackYamlTag: "investigator",
    builderSetup: {
      raceId: "human",
      alignment: "LN",
      baseAbilities: { str: 11, dex: 16, con: 13, int: 15, wis: 11, cha: 8 },
      baseClassLevels: { investigator: 5 },
      initialSpellbooks: [{ id: "sc-investigator", name: "Investigator Extracts", identifier: "primary", classTag: "investigator" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 1, ref: 4, will: 4 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-inv-rapier", name: "+1 Rapier", weaponSubtype: "1h", damageDice: "1d6", damageTypes: ["piercing"], critRange: 18 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "investigator_inspiration_studied", label: "Inspiration (1d6 Free Knowledge) & Studied Combat" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-inspiration", dailyFeatureName: "Inspiration Pool", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "shaman",
    classTag: "shaman",
    displayName: "Shaman",
    category: "hybrid",
    isPrestige: false,
    legacyTagAliases: ["Shaman", "class:Shaman"],
    expectedPackYamlTag: "shaman",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 11, dex: 11, con: 13, int: 10, wis: 16, cha: 13 },
      baseClassLevels: { shaman: 5 },
      initialSpellbooks: [{ id: "sc-shaman", name: "Shaman Spells", identifier: "primary", classTag: "shaman" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 1, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeMediumArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-shaman-mace", name: "+1 Heavy Mace", weaponSubtype: "1h", damageDice: "1d8", damageTypes: ["bludgeoning"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "shaman_hex_and_spirit_animal", label: "Shaman Hex DC & Spirit Animal Familiar" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-spirit-magic", dailyFeatureName: "Spirit Magic", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "skald",
    classTag: "skald",
    displayName: "Skald",
    category: "hybrid",
    isPrestige: false,
    legacyTagAliases: ["Skald", "class:Skald"],
    expectedPackYamlTag: "skald",
    builderSetup: {
      raceId: "human",
      alignment: "CG",
      baseAbilities: { str: 15, dex: 11, con: 13, int: 10, wis: 10, cha: 15 },
      baseClassLevels: { skald: 5 },
      initialSpellbooks: [{ id: "sc-skald", name: "Skald Spells", identifier: "primary", classTag: "skald" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 4, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeMediumArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-skald-axe", name: "+1 Battleaxe", weaponSubtype: "1h", damageDice: "1d8", damageTypes: ["slashing"], critMultiplier: 3 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "skald_inspired_rage", label: "Raging Song: Inspired Rage (Opt-In Ally Morale Str/Con)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-raging-song", dailyFeatureName: "Raging Song", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "slayer",
    classTag: "slayer",
    displayName: "Slayer",
    category: "hybrid",
    isPrestige: false,
    legacyTagAliases: ["Slayer", "class:Slayer"],
    expectedPackYamlTag: "slayer",
    builderSetup: {
      raceId: "human",
      alignment: "N",
      baseAbilities: { str: 16, dex: 15, con: 13, int: 11, wis: 11, cha: 8 },
      baseClassLevels: { slayer: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 4, will: 1 },
    expectedHd: 10,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-slayer-falchion", name: "+1 Falchion", weaponSubtype: "2h", damageDice: "2d4", damageTypes: ["slashing"], critRange: 18 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "slayer_studied_target_sneak", label: "Studied Target (+2 at L5) & Slayer Sneak Attack" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-slayer-talent", dailyFeatureName: "Slayer Talent Use", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "swashbuckler",
    classTag: "swashbuckler",
    displayName: "Swashbuckler",
    category: "hybrid",
    isPrestige: false,
    legacyTagAliases: ["Swashbuckler", "class:Swashbuckler"],
    expectedPackYamlTag: "swashbuckler",
    builderSetup: {
      raceId: "human",
      alignment: "CG",
      baseAbilities: { str: 10, dex: 16, con: 13, int: 10, wis: 10, cha: 15 },
      baseClassLevels: { swashbuckler: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 1, ref: 4, will: 1 },
    expectedHd: 10,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-swash-rapier", name: "+1 Rapier", weaponSubtype: "1h", damageDice: "1d6", damageTypes: ["piercing"], critRange: 18 }),
    ],
    primaryStrikeRollOptions: { weaponFinesse: true },
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "swashbuckler_parry_panache", label: "Opportune Parry & Riposte (Piercing Gate) & Panache Regain" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-panache", dailyFeatureName: "Panache Pool", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "warpriest",
    classTag: "warpriest",
    displayName: "Warpriest",
    category: "hybrid",
    isPrestige: false,
    legacyTagAliases: ["Warpriest", "class:Warpriest"],
    expectedPackYamlTag: "warpriest",
    builderSetup: {
      raceId: "human",
      alignment: "LG",
      baseAbilities: { str: 16, dex: 10, con: 13, int: 10, wis: 15, cha: 10 },
      baseClassLevels: { warpriest: 5 },
      initialSpellbooks: [{ id: "sc-warpriest", name: "Warpriest Spells", identifier: "primary", classTag: "warpriest" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 4, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeHeavyArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-warpriest-hammer", name: "+1 Warhammer", weaponSubtype: "1h", damageDice: "1d8", damageTypes: ["bludgeoning"], critMultiplier: 3 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "warpriest_sacred_weapon_fervor_armor", label: "Sacred Weapon, Swift Fervor & Sacred Armor" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-fervor", dailyFeatureName: "Fervor", hasSpellcasting: true }),
    original_book_verified: false,
  },

  /* =========================== OCCULT & WILDERNESS (8 classes / 9 profiles) =========================== */
  {
    profileId: "kineticist",
    classTag: "kineticist",
    displayName: "Kineticist",
    category: "occult_wilderness",
    isPrestige: false,
    legacyTagAliases: ["Kineticist", "class:Kineticist"],
    expectedPackYamlTag: "kineticist",
    builderSetup: {
      raceId: "human",
      alignment: "CG",
      baseAbilities: { str: 10, dex: 16, con: 15, int: 10, wis: 11, cha: 10 },
      baseClassLevels: { kineticist: 6 },
    },
    expectedTotalLevel: 6,
    expectedBab: 4,
    expectedBaseSaves: { fort: 5, ref: 5, will: 2 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    pipelineSubsystemsHub: {
      kineticist: { burn: 2, kineticistLevel: 6, overflowAbilityPicks: ["dex", "con"] },
    },
    primaryStrikeItems: [makeSpellTouchStrike("atk-kinetic-blast", "Fire Kinetic Blast", "3d6+3", "fire")],
    expectedPrimaryStrikeKind: "kinetic_blast",
    signatureMechanic: { kind: "kineticist_burn_blast_hub", label: "Kinetic Blast, Elemental Overflow & Burn Nonlethal Floor (Subsystems Hub)" },
    restSetup: makeRestSetup({
      dailyFeatureId: "feat-internal-buffer",
      dailyFeatureName: "Internal Buffer",
      hasSpellcasting: false,
      maxHp: 64,
      currentHp: 50,
      nonlethalHp: 16,
      kineticistBurnBefore: 2,
      subsystemsHubFlag: {
        kineticist: { burn: 2, internalBufferSpent: 1, nonlethalFloor: 12 },
        occult: { kineticist: { burn: 2, maxBurn: 7 } },
      },
    }),
    original_book_verified: false,
  },
  {
    profileId: "medium",
    classTag: "medium",
    displayName: "Medium",
    category: "occult_wilderness",
    isPrestige: false,
    legacyTagAliases: ["Medium", "class:Medium"],
    expectedPackYamlTag: "medium",
    builderSetup: {
      raceId: "human",
      alignment: "N",
      baseAbilities: { str: 15, dex: 11, con: 13, int: 10, wis: 10, cha: 15 },
      baseClassLevels: { medium: 5 },
      initialSpellbooks: [{ id: "sc-medium", name: "Medium Spells", identifier: "primary", classTag: "medium" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 1, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeMediumArmor(),
    pipelineSubsystemsHub: {
      medium: { spirit: "champion", spiritBonus: 2, influence: 2 },
    },
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-medium-greatsword", name: "+1 Greatsword", weaponSubtype: "2h", damageDice: "2d6", damageTypes: ["slashing"], critRange: 19 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "medium_spirit_and_surge", label: "Medium Champion Spirit & Spirit Surge (1d6)" },
    restSetup: makeRestSetup({
      dailyFeatureId: "feat-spirit-surge",
      dailyFeatureName: "Spirit Influence Reset",
      hasSpellcasting: true,
      subsystemsHubFlag: {
        medium: { spirit: "champion", influence: 3 },
        occult: { medium: { spirit: "champion", influence: 3 } },
      },
    }),
    original_book_verified: false,
  },
  {
    profileId: "mesmerist",
    classTag: "mesmerist",
    displayName: "Mesmerist",
    category: "occult_wilderness",
    isPrestige: false,
    legacyTagAliases: ["Mesmerist", "class:Mesmerist"],
    expectedPackYamlTag: "mesmerist",
    builderSetup: {
      raceId: "human",
      alignment: "CN",
      baseAbilities: { str: 10, dex: 15, con: 13, int: 11, wis: 10, cha: 15 },
      baseClassLevels: { mesmerist: 5 },
      initialSpellbooks: [{ id: "sc-mesmerist", name: "Mesmerist Spells", identifier: "primary", classTag: "mesmerist" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 1, ref: 4, will: 4 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    pipelineSubsystemsHub: {
      mesmerist: { stareActive: true, painfulStareActive: true, mesmeristLevel: 5 },
    },
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-mes-swordcane", name: "+1 Sword Cane", weaponSubtype: "1h", damageDice: "1d6", damageTypes: ["piercing"] }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "mesmerist_stare_hub", label: "Hypnotic Stare (-2 Will) & Painful Stare (Subsystems Hub)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-tricks", dailyFeatureName: "Mesmerist Tricks", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "occultist",
    classTag: "occultist",
    displayName: "Occultist",
    category: "occult_wilderness",
    isPrestige: false,
    legacyTagAliases: ["Occultist", "class:Occultist"],
    expectedPackYamlTag: "occultist",
    builderSetup: {
      raceId: "human",
      alignment: "LN",
      baseAbilities: { str: 15, dex: 11, con: 13, int: 15, wis: 10, cha: 10 },
      baseClassLevels: { occultist: 5 },
      initialSpellbooks: [{ id: "sc-occultist", name: "Occultist Spells", identifier: "primary", classTag: "occultist" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 4, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeMediumArmor(),
    pipelineSubsystemsHub: {
      occultist: {
        resonantPowers: [
          { school: "abjuration", focusInvested: 4, selector: "saving-throw", bonusType: "resistance", value: 2, label: "Warding Talisman" },
        ],
      },
    },
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-occ-longsword", name: "+1 Longsword", weaponSubtype: "1h", damageDice: "1d8", damageTypes: ["slashing"], critRange: 19 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "occultist_mental_focus_hub", label: "Occultist Mental Focus Allocation & Resonant Powers" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-mental-focus", dailyFeatureName: "Mental Focus Pool", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "psychic",
    classTag: "psychic",
    displayName: "Psychic",
    category: "occult_wilderness",
    isPrestige: false,
    legacyTagAliases: ["Psychic", "class:Psychic"],
    expectedPackYamlTag: "psychic",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 8, dex: 13, con: 13, int: 17, wis: 13, cha: 10 },
      baseClassLevels: { psychic: 5 },
      initialSpellbooks: [{ id: "sc-psychic", name: "Psychic Spells", identifier: "primary", classTag: "psychic" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 2,
    expectedBaseSaves: { fort: 1, ref: 1, will: 4 },
    expectedHd: 6,
    pipelineSubsystemsHub: {
      psychic: { centered: true, phrenicPoolRemaining: 4 },
    },
    primaryStrikeItems: [makeSpellTouchStrike("atk-mind-thrust", "Mind Thrust / Ray", "5d6", "force")],
    expectedPrimaryStrikeKind: "spell_touch",
    signatureMechanic: { kind: "psychic_cast_phrenic_hub", label: "Psychic Cast (Thought/Emotion) & Phrenic Pool Amplification" },
    restSetup: makeRestSetup({
      dailyFeatureId: "feat-phrenic-pool",
      dailyFeatureName: "Phrenic Pool",
      hasSpellcasting: true,
      maxHp: 38,
      currentHp: 20,
      subsystemsHubFlag: {
        psychic: { phrenicPriorSpent: 2, phrenicPoolMax: 5, phrenicPoolRemaining: 3 },
      },
    }),
    original_book_verified: false,
  },
  {
    profileId: "shifter",
    classTag: "shifter",
    displayName: "Shifter",
    category: "occult_wilderness",
    isPrestige: false,
    legacyTagAliases: ["Shifter", "class:Shifter"],
    expectedPackYamlTag: "shifter",
    builderSetup: {
      raceId: "human",
      alignment: "N",
      baseAbilities: { str: 15, dex: 13, con: 13, int: 10, wis: 15, cha: 8 },
      baseClassLevels: { shifter: 5 },
    },
    expectedTotalLevel: 5,
    expectedBab: 5,
    expectedBaseSaves: { fort: 4, ref: 4, will: 1 },
    expectedHd: 10,
    equippedArmor: { id: "armor-leather", name: "+1 Hide Armor", kind: "armor", baseAC: 4, enhAC: 1, maxDex: 4, equipped: true, isNonMetal: true },
    primaryStrikeItems: [
      {
        id: "nat-shifter-claws",
        name: "Shifter Claws",
        type: "attack",
        subType: "natural",
        equipped: true,
        proficient: true,
        held: "natural",
        naturalPrimary: true,
        naturalCount: 2,
        damageDice: "1d6",
        damageTypes: ["slashing", "piercing"],
        critRange: 20,
        critMultiplier: 2,
      },
    ],
    expectedPrimaryStrikeKind: "claws",
    signatureMechanic: { kind: "shifter_claws_and_aspect", label: "Shifter Claws Scaling Die & Defensive Instinct (Wis to AC)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-shifter-aspect", dailyFeatureName: "Shifter Aspect", hasSpellcasting: false }),
    original_book_verified: false,
  },
  {
    profileId: "spiritualist",
    classTag: "spiritualist",
    displayName: "Spiritualist",
    category: "occult_wilderness",
    isPrestige: false,
    legacyTagAliases: ["Spiritualist", "class:Spiritualist"],
    expectedPackYamlTag: "spiritualist",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 11, dex: 13, con: 13, int: 10, wis: 16, cha: 11 },
      baseClassLevels: { spiritualist: 5 },
      initialSpellbooks: [{ id: "sc-spiritualist", name: "Spiritualist Spells", identifier: "primary", classTag: "spiritualist" }],
    },
    expectedTotalLevel: 5,
    expectedBab: 3,
    expectedBaseSaves: { fort: 4, ref: 1, will: 4 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-spir-scythe", name: "+1 Scythe", weaponSubtype: "2h", damageDice: "2d4", damageTypes: ["piercing", "slashing"], critMultiplier: 4 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "spiritualist_phantom", label: "Spiritualist Phantom (Ectoplasmic/Incorporeal Manifestation)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-etheric-tether", dailyFeatureName: "Phantom Manifestation", hasSpellcasting: true }),
    original_book_verified: false,
  },
  {
    profileId: "vigilante_avenger",
    classTag: "vigilante",
    displayName: "Vigilante (Avenger)",
    category: "occult_wilderness",
    isPrestige: false,
    vigilanteSpecialization: "avenger",
    legacyTagAliases: ["Vigilante", "class:Vigilante"],
    expectedPackYamlTag: "vigilante",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 16, dex: 13, con: 13, int: 10, wis: 10, cha: 13 },
      baseClassLevels: { vigilante: 10 },
      vigilanteSpecialization: "avenger",
    },
    expectedTotalLevel: 10,
    expectedBab: 10,
    expectedBaseSaves: { fort: 3, ref: 7, will: 7 },
    expectedHd: 8,
    equippedArmor: makeMediumArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-vig-avenger-sword", name: "+1 Greatsword", weaponSubtype: "2h", damageDice: "2d6", damageTypes: ["slashing"], critRange: 19 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "vigilante_avenger_bab", label: "Vigilante Avenger Specialization (Full BAB = 10 at L10)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-avenger-talent", dailyFeatureName: "Vigilante Talent", hasSpellcasting: false, maxHp: 94, currentHp: 50 }),
    original_book_verified: false,
  },
  {
    profileId: "vigilante_stalker",
    classTag: "vigilante",
    displayName: "Vigilante (Stalker)",
    category: "occult_wilderness",
    isPrestige: false,
    vigilanteSpecialization: "stalker",
    legacyTagAliases: ["Vigilante", "class:Vigilante"],
    expectedPackYamlTag: "vigilante",
    builderSetup: {
      raceId: "human",
      alignment: "CN",
      baseAbilities: { str: 11, dex: 16, con: 13, int: 11, wis: 10, cha: 13 },
      baseClassLevels: { vigilante: 10 },
      vigilanteSpecialization: "stalker",
    },
    expectedTotalLevel: 10,
    expectedBab: 7,
    expectedBaseSaves: { fort: 3, ref: 7, will: 7 },
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-vig-stalker-dagger", name: "+1 Dagger", weaponSubtype: "light", damageDice: "1d4", damageTypes: ["piercing", "slashing"], critRange: 19 }),
    ],
    primaryStrikeRollOptions: { weaponFinesse: true },
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "vigilante_stalker_hidden_strike", label: "Vigilante Stalker Specialization (3/4 BAB = 7 & Hidden Strike d8/d4)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-stalker-talent", dailyFeatureName: "Stalker Talent", hasSpellcasting: false, maxHp: 94, currentHp: 50 }),
    original_book_verified: false,
  },

  /* =========================== PRESTIGE (10) =========================== */
  {
    profileId: "arcane_trickster",
    classTag: "arcane_trickster",
    displayName: "Arcane Trickster",
    category: "prestige",
    isPrestige: true,
    legacyTagAliases: ["arcaneTrickster", "Arcane Trickster", "class:Arcane Trickster"],
    expectedPackYamlTag: "arcane_trickster",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.asv6Vef4UdFv9CK7",
    builderSetup: {
      raceId: "human",
      alignment: "CG",
      baseAbilities: { str: 10, dex: 16, con: 11, int: 15, wis: 10, cha: 10 },
      baseClassLevels: { rogue: 3, wizard: 3 },
      prestigeLevel: 5,
      prestigeCastingTarget: "wizard",
      expectedSpellbookAdvancements: { wizard: 5 },
      skillRanks: { disable_device: 4, escape_artist: 4, knowledge_arcana: 4 },
      initialSpellbooks: [{ id: "sc-at-wizard", name: "Wizard Spells", identifier: "primary", classTag: "wizard" }],
    },
    expectedTotalLevel: 11,
    expectedBab: 5, // Rogue 3 (+2) + Wizard 3 (+1) + AT 5 (+2) = 5
    expectedBaseSaves: { fort: 4, ref: 7, will: 7 }, // Rogue 3 (1/3/1) + Wiz 3 (1/1/3) + AT 5 (2/3/3)
    expectedHd: 6,
    primaryStrikeItems: [makeSpellTouchStrike("atk-at-ray", "Scorching Ray (Sneak)", "4d6", "fire")],
    expectedPrimaryStrikeKind: "spell_touch",
    signatureMechanic: { kind: "prestige_arcane_trickster", label: "Arcane Trickster 10/10 CL Advancement & Ranged Sneak Attack" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-impromptu-sa", dailyFeatureName: "Impromptu Sneak Attack", hasSpellcasting: true, maxHp: 62, currentHp: 30 }),
    original_book_verified: false,
  },
  {
    profileId: "assassin",
    classTag: "assassin",
    displayName: "Assassin",
    category: "prestige",
    isPrestige: true,
    legacyTagAliases: ["Assassin", "class:Assassin"],
    expectedPackYamlTag: "assassin",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.BN0iSbsSYBKpFcV1",
    builderSetup: {
      raceId: "human",
      alignment: "LE",
      baseAbilities: { str: 11, dex: 15, con: 13, int: 15, wis: 10, cha: 10 },
      baseClassLevels: { rogue: 5 },
      prestigeLevel: 5,
      prestigeSpecialConfirmations: { completedAssassinKill: true },
      expectedSpellbookAdvancements: {},
      skillRanks: { disguise: 2, stealth: 5 },
    },
    expectedTotalLevel: 10,
    expectedBab: 6, // Rogue 5 (+3) + Assassin 5 (+3) = 6
    expectedBaseSaves: { fort: 3, ref: 7, will: 3 }, // Rogue 5 (1/4/1) + Asn 5 (2/3/2)
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-asn-dagger", name: "+1 Assassination Dagger", weaponSubtype: "light", damageDice: "1d4", damageTypes: ["piercing", "slashing"], critRange: 19 }),
    ],
    primaryStrikeRollOptions: { weaponFinesse: true },
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "prestige_assassin", label: "Assassin Death Attack DC & Prestige Sneak Attack" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-death-attack", dailyFeatureName: "True Death Pool", hasSpellcasting: false, maxHp: 78, currentHp: 40 }),
    original_book_verified: false,
  },
  {
    profileId: "dragon_disciple",
    classTag: "dragon_disciple",
    displayName: "Dragon Disciple",
    category: "prestige",
    isPrestige: true,
    legacyTagAliases: ["dragonDisciple", "Dragon Disciple", "class:Dragon Disciple"],
    expectedPackYamlTag: "dragon_disciple",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.z7pIxYW43EaQPzq8",
    builderSetup: {
      raceId: "human",
      alignment: "CG",
      baseAbilities: { str: 15, dex: 11, con: 13, int: 10, wis: 10, cha: 15 },
      baseClassLevels: { sorcerer: 5 },
      prestigeLevel: 8,
      prestigeCastingTarget: "sorcerer",
      expectedSpellbookAdvancements: { sorcerer: 6 }, // skips L1, L5 (L9 not yet reached)
      skillRanks: { knowledge_arcana: 5 },
      initialSpellbooks: [{ id: "sc-dd-sorcerer", name: "Sorcerer Spells", identifier: "primary", classTag: "sorcerer" }],
    },
    expectedTotalLevel: 13,
    expectedBab: 8, // Sorc 5 (+2) + DD 8 (+6) = 8
    expectedBaseSaves: { fort: 5, ref: 4, will: 8 }, // Sorc 5 (1/1/4) + DD 8 (4/3/4)
    expectedHd: 12,
    primaryStrikeItems: [
      {
        id: "nat-dd-bite",
        name: "Dragon Bite",
        type: "attack",
        subType: "natural",
        equipped: true,
        proficient: true,
        held: "natural",
        naturalPrimary: true,
        damageDice: "1d6",
        damageTypes: ["bludgeoning", "piercing", "slashing"],
      },
    ],
    expectedPrimaryStrikeKind: "claws",
    signatureMechanic: { kind: "prestige_dragon_disciple", label: "Dragon Disciple 7/10 CL Advancement (Skips L1/L5/L9)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-dd-breath", dailyFeatureName: "Dragon Breath Weapon", hasSpellcasting: true, maxHp: 112, currentHp: 56 }),
    original_book_verified: false,
  },
  {
    profileId: "duelist",
    classTag: "duelist",
    displayName: "Duelist",
    category: "prestige",
    isPrestige: true,
    legacyTagAliases: ["Duelist", "class:Duelist"],
    expectedPackYamlTag: "duelist",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.pwp6SiRU8fuwFDlr",
    builderSetup: {
      raceId: "human",
      alignment: "CG",
      baseAbilities: { str: 11, dex: 15, con: 13, int: 15, wis: 10, cha: 10 },
      baseClassLevels: { fighter: 6 },
      prestigeLevel: 5,
      expectedSpellbookAdvancements: {},
      skillRanks: { acrobatics: 2, perform: 2 },
      feats: ["feat:dodge", "feat:mobility", "feat:weapon_finesse"],
    },
    expectedTotalLevel: 11,
    expectedBab: 11, // Fighter 6 (+6) + Duelist 5 (+5) = 11
    expectedBaseSaves: { fort: 7, ref: 5, will: 4 }, // Fighter 6 (5/2/2) + Duelist 5 (2/3/2)
    expectedHd: 10,
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-duelist-rapier", name: "+1 Rapier", weaponSubtype: "1h", damageDice: "1d6", damageTypes: ["piercing"], critRange: 18 }),
    ],
    primaryStrikeRollOptions: { weaponFinesse: true },
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "prestige_duelist", label: "Duelist Full BAB, Canny Defense & Piercing Parry" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-duelist-parry", dailyFeatureName: "Duelist Parry Pool", hasSpellcasting: false, maxHp: 104, currentHp: 52 }),
    original_book_verified: false,
  },
  {
    profileId: "eldritch_knight",
    classTag: "eldritch_knight",
    displayName: "Eldritch Knight",
    category: "prestige",
    isPrestige: true,
    legacyTagAliases: ["eldritchKnight", "Eldritch Knight", "class:Eldritch Knight"],
    expectedPackYamlTag: "eldritch_knight",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.ReubY7PMB2jKGtLf",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 16, dex: 11, con: 13, int: 15, wis: 10, cha: 8 },
      baseClassLevels: { fighter: 1, wizard: 5 },
      prestigeLevel: 5,
      prestigeCastingTarget: "wizard",
      expectedSpellbookAdvancements: { wizard: 4 }, // skips L1
      initialSpellbooks: [{ id: "sc-ek-wizard", name: "Wizard Spells", identifier: "primary", classTag: "wizard" }],
    },
    expectedTotalLevel: 11,
    expectedBab: 8, // Fighter 1 (+1) + Wizard 5 (+2) + EK 5 (+5) = 8
    expectedBaseSaves: { fort: 6, ref: 3, will: 6 }, // F1 (2/0/0) + W5 (1/1/4) + EK5 (3/2/2)
    expectedHd: 10,
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-ek-longsword", name: "+1 Spell-Storing Longsword", weaponSubtype: "1h", damageDice: "1d8", damageTypes: ["slashing"], critRange: 19 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "prestige_eldritch_knight", label: "Eldritch Knight 9/10 CL Advancement (Skips L1) & Diverse Training" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-ek-bond", dailyFeatureName: "Arcane Bond (EK)", hasSpellcasting: true, maxHp: 88, currentHp: 44 }),
    original_book_verified: false,
  },
  {
    profileId: "hellknight",
    classTag: "hellknight",
    displayName: "Hellknight",
    category: "prestige",
    isPrestige: true,
    legacyTagAliases: ["Hellknight", "hell_knight", "class:Hellknight"],
    expectedPackYamlTag: "hellknight",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.Q5JojcejoJ7d1E86",
    builderSetup: {
      raceId: "human",
      alignment: "LN",
      baseAbilities: { str: 17, dex: 10, con: 13, int: 10, wis: 11, cha: 13 },
      baseClassLevels: { fighter: 5 },
      prestigeLevel: 5,
      prestigeSpecialConfirmations: { passedHellknightTest: true },
      expectedSpellbookAdvancements: {},
      skillRanks: { intimidate: 5, knowledge_planes: 2 },
    },
    expectedTotalLevel: 10,
    expectedBab: 10, // Fighter 5 (+5) + HK 5 (+5) = 10
    expectedBaseSaves: { fort: 7, ref: 3, will: 3 }, // Fighter 5 (4/1/1) + HK 5 (3/2/2)
    expectedHd: 10,
    equippedArmor: makeHeavyArmor("armor-hellknight-plate"),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-hk-halberd", name: "+1 Halberd", weaponSubtype: "2h", damageDice: "1d10", damageTypes: ["piercing", "slashing"], critMultiplier: 3 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "prestige_hellknight", label: "Hellknight Full BAB, Smite Chaos & Heavy Armor Mastery" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-smite-chaos", dailyFeatureName: "Smite Chaos", hasSpellcasting: false, maxHp: 98, currentHp: 49 }),
    original_book_verified: false,
  },
  {
    profileId: "horizon_walker",
    classTag: "horizon_walker",
    displayName: "Horizon Walker",
    category: "prestige",
    isPrestige: true,
    legacyTagAliases: ["horizonWalker", "Horizon Walker", "class:Horizon Walker"],
    expectedPackYamlTag: "horizon_walker",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.qqWGtgvUFnh9KXxU",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 15, dex: 15, con: 13, int: 11, wis: 13, cha: 8 },
      baseClassLevels: { ranger: 6 },
      prestigeLevel: 5,
      expectedSpellbookAdvancements: {},
      skillRanks: { knowledge_geography: 6 },
      feats: ["feat:endurance"],
    },
    expectedTotalLevel: 11,
    expectedBab: 11, // Ranger 6 (+6) + HW 5 (+5) = 11
    expectedBaseSaves: { fort: 8, ref: 7, will: 4 }, // Ranger 6 (5/5/2) + HW 5 (3/2/2)
    expectedHd: 10,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-hw-bow", name: "+1 Composite Longbow", weaponSubtype: "ranged", damageDice: "1d8", damageTypes: ["piercing"], critMultiplier: 3, rangeIncrementFt: 110 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "prestige_horizon_walker", label: "Horizon Walker Full BAB & Terrain Mastery" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-dim-door", dailyFeatureName: "Astral Dominance Dimension Door", hasSpellcasting: false, maxHp: 104, currentHp: 52 }),
    original_book_verified: false,
  },
  {
    profileId: "mystic_theurge",
    classTag: "mystic_theurge",
    displayName: "Mystic Theurge",
    category: "prestige",
    isPrestige: true,
    legacyTagAliases: ["mysticTheurge", "Mystic Theurge", "class:Mystic Theurge"],
    expectedPackYamlTag: "mystic_theurge",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.kreXVm0yMgxCAILy",
    builderSetup: {
      raceId: "human",
      alignment: "NG",
      baseAbilities: { str: 8, dex: 11, con: 11, int: 16, wis: 16, cha: 10 },
      baseClassLevels: { wizard: 3, cleric: 3 },
      prestigeLevel: 5,
      prestigeCastingTarget: "wizard,cleric",
      expectedSpellbookAdvancements: { wizard: 5, cleric: 5 },
      skillRanks: { knowledge_arcana: 3, knowledge_religion: 3 },
      initialSpellbooks: [
        { id: "sc-mt-wizard", name: "Wizard Spells", identifier: "primary", classTag: "wizard" },
        { id: "sc-mt-cleric", name: "Cleric Spells", identifier: "secondary", classTag: "cleric" },
      ],
    },
    expectedTotalLevel: 11,
    expectedBab: 5, // Wiz 3 (+1) + Clr 3 (+2) + MT 5 (+2) = 5
    expectedBaseSaves: { fort: 6, ref: 4, will: 9 }, // Wiz 3 (1/1/3) + Clr 3 (3/1/3) + MT 5 (2/2/3)
    expectedHd: 6,
    primaryStrikeItems: [makeSpellTouchStrike("atk-mt-searing-light", "Searing Light Ray", "5d8", "untyped")],
    expectedPrimaryStrikeKind: "spell_touch",
    signatureMechanic: { kind: "prestige_mystic_theurge", label: "Mystic Theurge 10/10 Dual Arcane + Divine CL Advancement" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-spell-synthesis", dailyFeatureName: "Combined Spells", hasSpellcasting: true, maxHp: 60, currentHp: 30 }),
    original_book_verified: false,
  },
  {
    profileId: "shadowdancer",
    classTag: "shadowdancer",
    displayName: "Shadowdancer",
    category: "prestige",
    isPrestige: true,
    legacyTagAliases: ["Shadowdancer", "shadow_dancer", "class:Shadowdancer"],
    expectedPackYamlTag: "shadowdancer",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.pypfeOqCgVBOejZX",
    builderSetup: {
      raceId: "human",
      alignment: "CN",
      baseAbilities: { str: 11, dex: 16, con: 13, int: 11, wis: 10, cha: 13 },
      baseClassLevels: { rogue: 5 },
      prestigeLevel: 5,
      expectedSpellbookAdvancements: {},
      skillRanks: { perform_dance: 2, stealth: 5 },
      feats: ["feat:combat_reflexes", "feat:dodge", "feat:mobility"],
    },
    expectedTotalLevel: 10,
    expectedBab: 6, // Rogue 5 (+3) + Shadowdancer 5 (+3) = 6
    expectedBaseSaves: { fort: 3, ref: 7, will: 3 }, // Rogue 5 (1/4/1) + SD 5 (2/3/2)
    expectedHd: 8,
    equippedArmor: makeLightArmor(),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-sd-shortsword", name: "+1 Shadow Short Sword", weaponSubtype: "light", damageDice: "1d6", damageTypes: ["piercing"], critRange: 19 }),
    ],
    primaryStrikeRollOptions: { weaponFinesse: true },
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "prestige_shadowdancer", label: "Shadowdancer Summon Shadow Companion (Half Master HP)" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-shadow-jump", dailyFeatureName: "Shadow Jump", hasSpellcasting: false, maxHp: 78, currentHp: 39 }),
    original_book_verified: false,
  },
  {
    profileId: "stalwart_defender",
    classTag: "stalwart_defender",
    displayName: "Stalwart Defender",
    category: "prestige",
    isPrestige: true,
    legacyTagAliases: ["stalwartDefender", "Stalwart Defender", "class:Stalwart Defender"],
    expectedPackYamlTag: "stalwart_defender",
    expectedWaveAUuid: "Compendium.pf1-next.classes.Item.v4ts0K4OiHsH4TYj",
    builderSetup: {
      raceId: "human",
      alignment: "LG",
      baseAbilities: { str: 16, dex: 13, con: 15, int: 10, wis: 11, cha: 8 },
      baseClassLevels: { fighter: 7 },
      prestigeLevel: 5,
      expectedSpellbookAdvancements: {},
      feats: ["feat:dodge", "feat:endurance", "feat:toughness"],
    },
    expectedTotalLevel: 12,
    expectedBab: 12, // Fighter 7 (+7) + SD 5 (+5) = 12
    expectedBaseSaves: { fort: 8, ref: 4, will: 5 }, // Fighter 7 (5/2/2) + SD 5 (3/2/3)
    expectedHd: 12,
    equippedArmor: makeHeavyArmor("armor-sd-full-plate"),
    primaryStrikeItems: [
      makeWeaponItem({ id: "wpn-sd-waraxe", name: "+1 Dwarven Waraxe", weaponSubtype: "1h", damageDice: "1d10", damageTypes: ["slashing"], critMultiplier: 3 }),
    ],
    expectedPrimaryStrikeKind: "weapon",
    signatureMechanic: { kind: "prestige_stalwart_defender", label: "Stalwart Defender Defensive Stance & Full BAB" },
    restSetup: makeRestSetup({ dailyFeatureId: "feat-defensive-stance", dailyFeatureName: "Defensive Stance Rounds", hasSpellcasting: false, maxHp: 132, currentHp: 66 }),
    original_book_verified: false,
  },
]);

export const ALL_54_UNIQUE_CLASS_TAGS: readonly string[] = Object.freeze(
  Array.from(new Set(ALL_54_CLASS_PROFILES.map((p) => p.classTag))),
);
