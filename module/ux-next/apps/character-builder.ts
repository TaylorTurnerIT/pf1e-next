/**
 * PF1e-Next Guided WotR-Style Character Builder & Archetype Diff Swapper (Phase 3-1).
 *
 * Pure-TypeScript `ApplicationV2`-compatible state machine and view-model wired
 * directly to:
 * - `module/rules/compiled-index.ts` (2,938-feat DAG, 41 compiled archetypes, EitR manifest)
 * - `module/rules/elements/archetype-replace.ts` (A_ARCH_01–A_ARCH_03 diff & conflict engine)
 * - `module/rules/elements/choice-set.ts` (1PP single-weapon vs EitR Fighter Weapon Group prompts)
 * - `module/engine/prerequisite-dag.ts` (prereq checks, archetype delays, Paizo FAQ 2013)
 * - `module/rules/eitr-ruleset.ts` (strict 1PP vs optional EitR 2021 ruleset isolation)
 * - `module/engine/benchpressing-advisor.ts` (role-aware Bestiary n = 3,658 advisor & imbalance guard)
 *
 * Progressive Disclosure & Zero Clutter Invariants:
 * - Guided 5-step rail: one focused decision screen at a time.
 * - Bench-Pressing & Defense-Imbalance Advisor appears ONLY on Steps 4 & 5 inside
 *   the Builder (`renderOnCombatSheet: false`, `optInOnly: true`).
 * - Zero Foundry VTT globals, zero DOM dependencies, zero Node-only imports.
 * - Honest provenance: `"original_book_verified": false` on all contexts and finalized specs.
 */

import {
  BENCHPRESSING_ROLES,
  TABLE_1_1_BY_CR,
  evaluateBuilderUpgrade,
  evaluateCharacterBenchpressing,
  getEmpiricalCRBenchmark,
  type BenchpressingColor,
  type BenchpressingMetric,
  type BenchpressingRole,
  type BuilderRecommendationBadge,
  type BuilderUpgradeAdvice,
  type CharacterBenchpressingEvaluation,
  type MetricRelevance,
} from "../../engine/benchpressing-advisor";
import {
  BASE_CLASS_FEATURE_UNLOCKS,
  EITR_WEAPON_GROUP_SCOPED_FEATS,
  PF1_ALIGNMENTS,
  computeAutoGrantedProficienciesAndFeats,
  isEitrRemovedFeat,
  normalizeFeatId,
  normalizeFeatureTag,
  parseAlignmentRequirement,
  resolveClassFeaturesWithArchetypes,
  validateFeatSchedule,
  type ActorPrerequisiteState,
  type BaseClassFeatureUnlock,
  type PF1Alignment,
  type PrerequisiteClause,
  type ScheduledFeatPick,
} from "../../engine/prerequisite-dag";
import { normalizeClassTag } from "../../engine/class-tags";
import {
  ABILITY_KEYS,
  DEFAULT_PROVENANCE,
  SAVE_KEYS,
  type AbilityKey,
  type ArchetypeReplaceRule,
  type ChoiceSetRule,
  type PF1RuleElementSource,
  type RollContext,
  type RulesetVariant,
  type SaveKey,
  type SizeKey,
} from "../../engine/types";
import {
  ABP_LEGENDARY_GIFTS,
  CRB_WBL_GP_BY_LEVEL,
  DEFAULT_ACTOR_ABP_SELECTIONS,
  computeAbpWblGp,
  evaluateAbpProfile,
  normalizeAbpConfig,
  validateActorAbpSelections,
  type AbpIntProwessSkillRanks,
  type AbpLegendaryGiftId,
  type AbpLegendaryGiftPick,
  type AbpMode,
  type AbpPresetId,
  type AbpProwessAllocationMode,
  type AbpProwessRetrainingPolicy,
  type AbpProwessTimingMode,
  type AbpResolvedProfile,
  type AbpRulesConfig,
  type AbpTweaksConfig,
  type AbpValidationResult,
  type ActorAbpSelections,
} from "../../rules/abp-engine";
import {
  CompiledRuleIndex,
  getDefaultCompiledRuleIndex,
  toFeatDefinition,
  type CompiledArchetypeEntry,
  type CompiledFeatPrereqNode,
  type CompiledRacialTraitRuleEntry,
  type CompiledSpellEffectLinkEntry,
} from "../../rules/compiled-index";
import {
  PRESTIGE_CLASS_CATALOG,
  PRESTIGE_CLASS_IDS,
  computeFractionalBaseBonuses,
  evaluatePrestigeClassProgression,
  getVigilanteBabRate,
  normalizePrestigeClassId,
  type CastingClassDescriptor,
  type ClassProgressionEntry,
  type FractionalBaseBonusesResult,
  type PrestigeCastingMode,
  type PrestigeClassSpec,
  type PrestigeEntryPrereqs,
  type PrestigeProgressionResult,
  type VigilanteSpecialization,
} from "../../rules/prestige-and-fractional";
import {
  EITR_EXCLUSIVE_FEAT_IDS,
  EITR_EXTENDED_FEAT_ALIASES,
  adaptRulesForRulesetVariant,
  buildEitrSyntheticRules,
  checkEitrFeatLegality,
  evaluateEitrActorCapabilities,
  isWeaponGroupScopedUnderEitr,
  upgradeChoiceSetForRuleset,
  validateEitrFeatSchedule,
  type EitrActorCapabilities,
} from "../../rules/eitr-ruleset";
import {
  evaluateArchetypeReplacements,
  type ClassFeatureDescriptor,
} from "../../rules/elements/archetype-replace";
import {
  CANONICAL_CREATURE_TYPE_OPTIONS,
  evaluateChoiceSet,
  type EvaluatedChoiceSet,
} from "../../rules/elements/choice-set";
import { evaluatePredicates } from "../../rules/formula";
import type { ActorItemInput, ActorPipelineInput } from "../../rules/pipeline";
import {
  CANONICAL_TRAIT_CATEGORIES,
  evaluateAlternateRacialTraits,
  evaluateCharacterTraits,
  normalizeTraitCategory,
  type CharacterTraitRuleLike,
  type CompiledRaceEntry,
  type EvaluateAlternateRacialTraitsResult,
  type EvaluateCharacterTraitsResult,
  type RacialTraitRuleLike,
} from "../../rules/racial-traits-engine";
import {
  formatSchoolName,
  getRoleDisplayLabel,
  humanizeSlug,
  paginateItems,
  type PaginationSlice,
} from "../formatters";

/* -------------------------------------------------------------------------- */
/*  ApplicationV2 Metadata & Guided 5-Step Rail                               */
/* -------------------------------------------------------------------------- */

export const CHARACTER_BUILDER_TEMPLATE =
  "systems/pf1-next/templates/ux-next/character-builder.hbs" as const;

export const CHARACTER_BUILDER_APP_OPTIONS = Object.freeze({
  id: "pf1-next-character-builder",
  tag: "section",
  classes: Object.freeze(["pf1-next-app", "pf1-next-character-builder"]),
  window: Object.freeze({
    title: "Character Builder",
    resizable: true,
  }),
  position: Object.freeze({
    width: 920,
    height: "auto" as const,
  }),
  template: CHARACTER_BUILDER_TEMPLATE,
  optInOnly: true as const,
  renderOnCombatSheet: false as const,
});

export const BUILDER_STEPS = [
  { id: "identity-race", number: 1, title: "1. Identity & Race", shortLabel: "Identity & Race" },
  {
    id: "class-archetypes",
    number: 2,
    title: "2. Class & Archetypes",
    shortLabel: "Class & Archetypes",
  },
  {
    id: "abilities-skills",
    number: 3,
    title: "3. Abilities & Skills",
    shortLabel: "Abilities & Skills",
  },
  { id: "feats-choices", number: 4, title: "4. Feats & Choices", shortLabel: "Feats & Choices" },
  { id: "spells-summary", number: 5, title: "5. Spells & Summary", shortLabel: "Spells & Summary" },
] as const;

export type BuilderStepId = (typeof BUILDER_STEPS)[number]["id"];

export type ArchetypeTimelineStatus =
  | "base"
  | "added"
  | "altered"
  | "replaced"
  | "conflict";

export type BuilderFeatStatus =
  | "recommended"
  | "available"
  | "unavailable"
  | "eitr-consolidated"
  | "eitr-removed";

export type FeatStatusFilter = "all" | BuilderFeatStatus;

/* -------------------------------------------------------------------------- */
/*  Built-In PF1e Race, Class, Skill & ChoiceSet Catalogs                     */
/* -------------------------------------------------------------------------- */

export interface BuilderRaceDefinition {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly size: SizeKey;
  readonly speedFt: number;
  readonly abilityMods: Readonly<Partial<Record<AbilityKey, number>>>;
  readonly flexibleBonusCount: number;
  readonly bonusFeatAtLevel1: boolean;
  readonly bonusSkillRankPerLevel: boolean;
  readonly senses: readonly string[];
  readonly baseTraits: readonly string[];
}

export interface BuilderClassSpellcastingSpec {
  readonly tradition: "arcane" | "divine" | "psychic" | "extracts";
  readonly ability: AbilityKey;
  readonly progression: "full9-prep" | "full9-spont" | "mid6" | "low4";
  readonly preparation: "prepared" | "spontaneous" | "formulae";
}

export interface BuilderBaseClassFeature {
  readonly featureTag: string;
  readonly name: string;
  readonly minLevel: number;
}

export interface BuilderClassSpellcastingAdvancementSpec {
  readonly mode: PrestigeCastingMode;
  readonly totalLevels: number;
  readonly advancingLevels: readonly number[];
  readonly skippedLevels: readonly number[];
  readonly rateLabel: string;
}

export interface BuilderClassSpecializationOption {
  readonly id: string;
  readonly label: string;
  readonly babRate: "high" | "med" | "low";
  readonly addedFeatures: readonly BuilderBaseClassFeature[];
}

export interface BuilderClassDefinition {
  readonly tag: string;
  readonly name: string;
  readonly category?: "base" | "prestige";
  readonly isPrestige?: boolean;
  readonly maxLevels?: number;
  readonly hd: number;
  readonly babRate: "high" | "med" | "low";
  readonly goodSaves: Readonly<Record<SaveKey, boolean>>;
  readonly skillsPerLevel: number;
  readonly classSkills: readonly string[];
  readonly alignmentRequirement?: string;
  readonly defaultRole: BenchpressingRole;
  readonly isTouchAttacker?: boolean;
  readonly spellcasting: BuilderClassSpellcastingSpec | null;
  readonly spellcastingAdvancement?: BuilderClassSpellcastingAdvancementSpec | null;
  readonly prestigePrereqs?: PrestigeEntryPrereqs;
  readonly specializations?: readonly BuilderClassSpecializationOption[];
  readonly bonusFeatLevels?: readonly number[];
  readonly baseFeatures: readonly BuilderBaseClassFeature[];
}

export interface BuilderSkillDefinition {
  readonly key: string;
  readonly name: string;
  readonly ability: AbilityKey;
  readonly trainedOnly: boolean;
}

export interface BuilderChoiceOption {
  readonly value: string;
  readonly label: string;
}

function bf(classTag: string, slug: string, name: string, minLevel: number): BuilderBaseClassFeature {
  return Object.freeze({
    featureTag: `class_feature:${classTag}:${slug}`,
    name,
    minLevel,
  });
}

export const BUILDER_RACES: readonly BuilderRaceDefinition[] = Object.freeze([
  Object.freeze({
    id: "human",
    slug: "human",
    name: "Human",
    size: "med",
    speedFt: 30,
    abilityMods: Object.freeze({}),
    flexibleBonusCount: 1,
    bonusFeatAtLevel1: true,
    bonusSkillRankPerLevel: true,
    senses: Object.freeze([]),
    baseTraits: Object.freeze(["Bonus Feat", "Skilled"]),
  }),
  Object.freeze({
    id: "elf",
    slug: "elf",
    name: "Elf",
    size: "med",
    speedFt: 30,
    abilityMods: Object.freeze({ dex: 2, int: 2, con: -2 }),
    flexibleBonusCount: 0,
    bonusFeatAtLevel1: false,
    bonusSkillRankPerLevel: false,
    senses: Object.freeze(["Low-Light Vision"]),
    baseTraits: Object.freeze(["Elven Immunities", "Elven Magic", "Keen Senses"]),
  }),
  Object.freeze({
    id: "dwarf",
    slug: "dwarf",
    name: "Dwarf",
    size: "med",
    speedFt: 20,
    abilityMods: Object.freeze({ con: 2, wis: 2, cha: -2 }),
    flexibleBonusCount: 0,
    bonusFeatAtLevel1: false,
    bonusSkillRankPerLevel: false,
    senses: Object.freeze(["Darkvision 60 ft."]),
    baseTraits: Object.freeze(["Hardy", "Stability", "Stonecunning", "Slow and Steady"]),
  }),
  Object.freeze({
    id: "gnome",
    slug: "gnome",
    name: "Gnome",
    size: "sm",
    speedFt: 20,
    abilityMods: Object.freeze({ con: 2, cha: 2, str: -2 }),
    flexibleBonusCount: 0,
    bonusFeatAtLevel1: false,
    bonusSkillRankPerLevel: false,
    senses: Object.freeze(["Low-Light Vision"]),
    baseTraits: Object.freeze(["Defensive Training", "Gnome Magic", "Illusion Resistance"]),
  }),
  Object.freeze({
    id: "half-elf",
    slug: "half_elf",
    name: "Half-Elf",
    size: "med",
    speedFt: 30,
    abilityMods: Object.freeze({}),
    flexibleBonusCount: 1,
    bonusFeatAtLevel1: false,
    bonusSkillRankPerLevel: false,
    senses: Object.freeze(["Low-Light Vision"]),
    baseTraits: Object.freeze(["Adaptability", "Elven Immunities", "Multitalented"]),
  }),
  Object.freeze({
    id: "half-orc",
    slug: "half_orc",
    name: "Half-Orc",
    size: "med",
    speedFt: 30,
    abilityMods: Object.freeze({}),
    flexibleBonusCount: 1,
    bonusFeatAtLevel1: false,
    bonusSkillRankPerLevel: false,
    senses: Object.freeze(["Darkvision 60 ft."]),
    baseTraits: Object.freeze(["Intimidating", "Orc Ferocity", "Weapon Familiarity"]),
  }),
  Object.freeze({
    id: "halfling",
    slug: "halfling",
    name: "Halfling",
    size: "sm",
    speedFt: 20,
    abilityMods: Object.freeze({ dex: 2, cha: 2, str: -2 }),
    flexibleBonusCount: 0,
    bonusFeatAtLevel1: false,
    bonusSkillRankPerLevel: false,
    senses: Object.freeze([]),
    baseTraits: Object.freeze(["Fearless", "Halfling Luck", "Sure-Footed"]),
  }),
  Object.freeze({
    id: "aasimar",
    slug: "aasimar",
    name: "Aasimar",
    size: "med",
    speedFt: 30,
    abilityMods: Object.freeze({ wis: 2, cha: 2 }),
    flexibleBonusCount: 0,
    bonusFeatAtLevel1: false,
    bonusSkillRankPerLevel: false,
    senses: Object.freeze(["Darkvision 60 ft."]),
    baseTraits: Object.freeze(["Celestial Resistance", "Skilled", "Spell-Like Ability"]),
  }),
  Object.freeze({
    id: "tiefling",
    slug: "tiefling",
    name: "Tiefling",
    size: "med",
    speedFt: 30,
    abilityMods: Object.freeze({ dex: 2, int: 2, cha: -2 }),
    flexibleBonusCount: 0,
    bonusFeatAtLevel1: false,
    bonusSkillRankPerLevel: false,
    senses: Object.freeze(["Darkvision 60 ft."]),
    baseTraits: Object.freeze(["Fiendish Resistance", "Fiendish Sorcery", "Skilled"]),
  }),
]);

export const BUILDER_CLASSES: readonly BuilderClassDefinition[] = Object.freeze([
  Object.freeze({
    tag: "fighter",
    name: "Fighter",
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: false }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Climb",
      "Craft",
      "Handle Animal",
      "Intimidate",
      "Knowledge (dungeoneering)",
      "Knowledge (engineering)",
      "Profession",
      "Ride",
      "Survival",
      "Swim",
    ]),
    defaultRole: "frontliner",
    spellcasting: null,
    bonusFeatLevels: Object.freeze([1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20]),
    baseFeatures: Object.freeze([
      bf("fighter", "bonus_feats", "Bonus Feats", 1),
      bf("fighter", "bravery", "Bravery", 2),
      bf("fighter", "armor_training", "Armor Training", 3),
      bf("fighter", "weapon_training", "Weapon Training", 5),
      bf("fighter", "armor_mastery", "Armor Mastery", 19),
      bf("fighter", "weapon_mastery", "Weapon Mastery", 20),
    ]),
  }),
  Object.freeze({
    tag: "druid",
    name: "Druid",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Climb",
      "Craft",
      "Fly",
      "Handle Animal",
      "Heal",
      "Knowledge (geography)",
      "Knowledge (nature)",
      "Perception",
      "Profession",
      "Ride",
      "Spellcraft",
      "Survival",
      "Swim",
    ]),
    alignmentRequirement: "neutral",
    defaultRole: "gish",
    spellcasting: Object.freeze({
      tradition: "divine",
      ability: "wis",
      progression: "full9-prep",
      preparation: "prepared",
    }),
    baseFeatures: Object.freeze([
      bf("druid", "nature_bond", "Nature Bond", 1),
      bf("druid", "animal_companion", "Animal Companion", 1),
      bf("druid", "nature_sense", "Nature Sense", 1),
      bf("druid", "wild_empathy", "Wild Empathy", 1),
      bf("druid", "spellcasting", "Spellcasting", 1),
      bf("druid", "spontaneous_casting", "Spontaneous Casting", 1),
      bf("druid", "woodland_stride", "Woodland Stride", 2),
      bf("druid", "trackless_step", "Trackless Step", 3),
      bf("druid", "resist_natures_lure", "Resist Nature's Lure", 4),
      bf("druid", "wild_shape", "Wild Shape", 4),
      bf("druid", "venom_immunity", "Venom Immunity", 9),
      bf("druid", "a_thousand_faces", "A Thousand Faces", 13),
      bf("druid", "timeless_body", "Timeless Body", 15),
    ]),
  }),
  Object.freeze({
    tag: "wizard",
    name: "Wizard",
    hd: 6,
    babRate: "low",
    goodSaves: Object.freeze({ fort: false, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Appraise",
      "Craft",
      "Fly",
      "Knowledge (arcana)",
      "Knowledge (dungeoneering)",
      "Knowledge (engineering)",
      "Knowledge (geography)",
      "Knowledge (history)",
      "Knowledge (local)",
      "Knowledge (nature)",
      "Knowledge (nobility)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Linguistics",
      "Profession",
      "Spellcraft",
    ]),
    defaultRole: "controller",
    spellcasting: Object.freeze({
      tradition: "arcane",
      ability: "int",
      progression: "full9-prep",
      preparation: "prepared",
    }),
    bonusFeatLevels: Object.freeze([5, 10, 15, 20]),
    baseFeatures: Object.freeze([
      bf("wizard", "arcane_bond", "Arcane Bond", 1),
      bf("wizard", "arcane_school", "Arcane School", 1),
      bf("wizard", "cantrips", "Cantrips", 1),
      bf("wizard", "scribe_scroll", "Scribe Scroll", 1),
      bf("wizard", "spells", "Spells", 1),
      bf("wizard", "bonus_feats", "Bonus Feats", 5),
    ]),
  }),
  Object.freeze({
    tag: "alchemist",
    name: "Alchemist",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: true, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Appraise",
      "Craft",
      "Disable Device",
      "Fly",
      "Heal",
      "Knowledge (arcana)",
      "Knowledge (nature)",
      "Perception",
      "Profession",
      "Sleight of Hand",
      "Spellcraft",
      "Survival",
      "Use Magic Device",
    ]),
    defaultRole: "ranged",
    isTouchAttacker: true,
    spellcasting: Object.freeze({
      tradition: "extracts",
      ability: "int",
      progression: "mid6",
      preparation: "formulae",
    }),
    baseFeatures: Object.freeze([
      bf("alchemist", "alchemy", "Alchemy", 1),
      bf("alchemist", "bombs", "Bombs", 1),
      bf("alchemist", "brew_potion", "Brew Potion", 1),
      bf("alchemist", "extracts", "Extracts", 1),
      bf("alchemist", "mutagen", "Mutagen", 1),
      bf("alchemist", "throw_anything", "Throw Anything", 1),
      bf("alchemist", "discoveries", "Discoveries", 2),
      bf("alchemist", "poison_resistance", "Poison Resistance", 2),
      bf("alchemist", "poison_use", "Poison Use", 2),
      bf("alchemist", "swift_alchemy", "Swift Alchemy", 3),
      bf("alchemist", "swift_poisoning", "Swift Poisoning", 6),
      bf("alchemist", "poison_immunity", "Poison Immunity", 10),
      bf("alchemist", "persistent_mutagen", "Persistent Mutagen", 14),
      bf("alchemist", "instant_alchemy", "Instant Alchemy", 18),
      bf("alchemist", "grand_discovery", "Grand Discovery", 20),
    ]),
  }),
  Object.freeze({
    tag: "barbarian",
    name: "Barbarian",
    hd: 12,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Acrobatics",
      "Climb",
      "Craft",
      "Handle Animal",
      "Intimidate",
      "Knowledge (nature)",
      "Perception",
      "Ride",
      "Survival",
      "Swim",
    ]),
    alignmentRequirement: "non-lawful",
    defaultRole: "frontliner",
    spellcasting: null,
    baseFeatures: Object.freeze([
      bf("barbarian", "fast_movement", "Fast Movement", 1),
      bf("barbarian", "rage", "Rage", 1),
      bf("barbarian", "rage_powers", "Rage Powers", 2),
      bf("barbarian", "uncanny_dodge", "Uncanny Dodge", 2),
      bf("barbarian", "trap_sense", "Trap Sense", 3),
      bf("barbarian", "improved_uncanny_dodge", "Improved Uncanny Dodge", 5),
      bf("barbarian", "damage_reduction", "Damage Reduction", 7),
      bf("barbarian", "greater_rage", "Greater Rage", 11),
      bf("barbarian", "indomitable_will", "Indomitable Will", 14),
      bf("barbarian", "tireless_rage", "Tireless Rage", 17),
      bf("barbarian", "mighty_rage", "Mighty Rage", 20),
    ]),
  }),
  Object.freeze({
    tag: "bard",
    name: "Bard",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: true, will: true }),
    skillsPerLevel: 6,
    classSkills: Object.freeze([
      "Acrobatics",
      "Appraise",
      "Bluff",
      "Climb",
      "Craft",
      "Diplomacy",
      "Disguise",
      "Escape Artist",
      "Intimidate",
      "Knowledge (arcana)",
      "Knowledge (dungeoneering)",
      "Knowledge (engineering)",
      "Knowledge (geography)",
      "Knowledge (history)",
      "Knowledge (local)",
      "Knowledge (nature)",
      "Knowledge (nobility)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Linguistics",
      "Perception",
      "Perform",
      "Profession",
      "Sense Motive",
      "Sleight of Hand",
      "Spellcraft",
      "Stealth",
      "Use Magic Device",
    ]),
    defaultRole: "support",
    spellcasting: Object.freeze({
      tradition: "arcane",
      ability: "cha",
      progression: "mid6",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("bard", "bardic_knowledge", "Bardic Knowledge", 1),
      bf("bard", "bardic_performance", "Bardic Performance", 1),
      bf("bard", "spells", "Spells", 1),
      bf("bard", "versatile_performance", "Versatile Performance", 2),
      bf("bard", "well_versed", "Well-Versed", 2),
      bf("bard", "lore_master", "Lore Master", 5),
    ]),
  }),
  Object.freeze({
    tag: "cleric",
    name: "Cleric",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Appraise",
      "Craft",
      "Diplomacy",
      "Heal",
      "Knowledge (arcana)",
      "Knowledge (history)",
      "Knowledge (nobility)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Linguistics",
      "Profession",
      "Sense Motive",
      "Spellcraft",
    ]),
    defaultRole: "support",
    spellcasting: Object.freeze({
      tradition: "divine",
      ability: "wis",
      progression: "full9-prep",
      preparation: "prepared",
    }),
    baseFeatures: Object.freeze([
      bf("cleric", "aura", "Aura", 1),
      bf("cleric", "channel_energy", "Channel Energy", 1),
      bf("cleric", "domains", "Domains", 1),
      bf("cleric", "spells", "Spells", 1),
      bf("cleric", "spontaneous_casting", "Spontaneous Casting", 1),
      bf("cleric", "weapon_armor_proficiency", "Weapon & Armor Proficiency", 1),
    ]),
  }),
  Object.freeze({
    tag: "gunslinger",
    name: "Gunslinger",
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: true, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Acrobatics",
      "Bluff",
      "Climb",
      "Craft",
      "Handle Animal",
      "Heal",
      "Intimidate",
      "Knowledge (engineering)",
      "Knowledge (local)",
      "Perception",
      "Profession",
      "Ride",
      "Sleight of Hand",
      "Survival",
      "Swim",
    ]),
    defaultRole: "ranged",
    isTouchAttacker: true,
    spellcasting: null,
    bonusFeatLevels: Object.freeze([4, 8, 12, 16, 20]),
    baseFeatures: Object.freeze([
      bf("gunslinger", "deeds", "Deeds", 1),
      bf("gunslinger", "grit_panache", "Grit", 1),
      bf("gunslinger", "gunsmith", "Gunsmith", 1),
      bf("gunslinger", "quick_clear", "Quick Clear", 1),
      bf("gunslinger", "nimble", "Nimble", 2),
      bf("gunslinger", "bonus_feats", "Bonus Feats", 4),
      bf("gunslinger", "gun_training", "Gun Training", 5),
      bf("gunslinger", "true_grit", "True Grit", 20),
    ]),
  }),
  Object.freeze({
    tag: "inquisitor",
    name: "Inquisitor",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 6,
    classSkills: Object.freeze([
      "Bluff",
      "Climb",
      "Craft",
      "Diplomacy",
      "Disguise",
      "Heal",
      "Intimidate",
      "Knowledge (arcana)",
      "Knowledge (dungeoneering)",
      "Knowledge (nature)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Perception",
      "Profession",
      "Ride",
      "Sense Motive",
      "Spellcraft",
      "Stealth",
      "Survival",
      "Swim",
    ]),
    defaultRole: "gish",
    spellcasting: Object.freeze({
      tradition: "divine",
      ability: "wis",
      progression: "mid6",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("inquisitor", "domain", "Domain", 1),
      bf("inquisitor", "judgment", "Judgment", 1),
      bf("inquisitor", "monster_lore", "Monster Lore", 1),
      bf("inquisitor", "spellcasting", "Spellcasting", 1),
      bf("inquisitor", "stern_gaze", "Stern Gaze", 1),
      bf("inquisitor", "cunning_initiative", "Cunning Initiative", 2),
      bf("inquisitor", "solo_tactics", "Solo Tactics", 3),
      bf("inquisitor", "teamwork_feat", "Teamwork Feat", 3),
      bf("inquisitor", "bane", "Bane", 5),
      bf("inquisitor", "second_judgment", "Second Judgment", 8),
      bf("inquisitor", "stalwart", "Stalwart", 11),
      bf("inquisitor", "greater_bane", "Greater Bane", 12),
      bf("inquisitor", "exploit_weakness", "Exploit Weakness", 14),
      bf("inquisitor", "third_judgment", "Third Judgment", 16),
      bf("inquisitor", "true_judgment", "True Judgment", 20),
    ]),
  }),
  Object.freeze({
    tag: "magus",
    name: "Magus",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Climb",
      "Craft",
      "Fly",
      "Intimidate",
      "Knowledge (arcana)",
      "Knowledge (dungeoneering)",
      "Knowledge (planes)",
      "Profession",
      "Ride",
      "Spellcraft",
      "Swim",
      "Use Magic Device",
    ]),
    defaultRole: "gish",
    spellcasting: Object.freeze({
      tradition: "arcane",
      ability: "int",
      progression: "mid6",
      preparation: "prepared",
    }),
    bonusFeatLevels: Object.freeze([5, 11, 17]),
    baseFeatures: Object.freeze([
      bf("magus", "arcane_pool", "Arcane Pool", 1),
      bf("magus", "spell_combat", "Spell Combat", 1),
      bf("magus", "spellcasting", "Spellcasting", 1),
      bf("magus", "spell_progression", "Spell Progression", 1),
      bf("magus", "weapon_armor_proficiency", "Weapon & Armor Proficiency", 1),
      bf("magus", "spellstrike", "Spellstrike", 2),
      bf("magus", "magus_arcana", "Magus Arcana", 3),
      bf("magus", "spell_recall", "Spell Recall", 4),
      bf("magus", "bonus_feats", "Bonus Feats", 5),
      bf("magus", "knowledge_pool", "Knowledge Pool", 7),
      bf("magus", "medium_armor", "Medium Armor", 7),
      bf("magus", "improved_spell_combat", "Improved Spell Combat", 8),
      bf("magus", "fighter_training", "Fighter Training", 10),
      bf("magus", "improved_spell_recall", "Improved Spell Recall", 11),
      bf("magus", "heavy_armor", "Heavy Armor", 13),
      bf("magus", "greater_spell_combat", "Greater Spell Combat", 14),
      bf("magus", "counterstrike", "Counterstrike", 16),
      bf("magus", "greater_spell_access", "Greater Spell Access", 19),
      bf("magus", "true_magus", "True Magus", 20),
    ]),
  }),
  Object.freeze({
    tag: "monk",
    name: "Monk",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: true, will: true }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Acrobatics",
      "Climb",
      "Craft",
      "Escape Artist",
      "Intimidate",
      "Knowledge (history)",
      "Knowledge (religion)",
      "Perception",
      "Perform",
      "Profession",
      "Ride",
      "Sense Motive",
      "Stealth",
      "Swim",
    ]),
    alignmentRequirement: "lawful",
    defaultRole: "frontliner",
    spellcasting: null,
    bonusFeatLevels: Object.freeze([1, 2, 6, 10, 14, 18]),
    baseFeatures: Object.freeze([
      bf("monk", "ac_bonus", "AC Bonus", 1),
      bf("monk", "bonus_feats", "Bonus Feats", 1),
      bf("monk", "flurry_of_blows", "Flurry of Blows", 1),
      bf("monk", "stunning_fist", "Stunning Fist", 1),
      bf("monk", "unarmed_strike", "Unarmed Strike", 1),
      bf("monk", "evasion", "Evasion", 2),
      bf("monk", "fast_movement", "Fast Movement", 3),
      bf("monk", "maneuver_training", "Maneuver Training", 3),
      bf("monk", "still_mind", "Still Mind", 3),
      bf("monk", "ki_pool", "Ki Pool", 4),
      bf("monk", "slow_fall", "Slow Fall", 4),
      bf("monk", "purity_of_body", "Purity of Body", 5),
      bf("monk", "wholeness_of_body", "Wholeness of Body", 7),
      bf("monk", "improved_evasion", "Improved Evasion", 9),
      bf("monk", "diamond_body", "Diamond Body", 11),
      bf("monk", "abundant_step", "Abundant Step", 12),
      bf("monk", "diamond_soul", "Diamond Soul", 13),
      bf("monk", "quivering_palm", "Quivering Palm", 15),
      bf("monk", "timeless_body", "Timeless Body", 17),
      bf("monk", "empty_body", "Empty Body", 19),
      bf("monk", "perfect_self", "Perfect Self", 20),
    ]),
  }),
  Object.freeze({
    tag: "unchained_monk",
    name: "Unchained Monk",
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: true, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Acrobatics",
      "Climb",
      "Craft",
      "Escape Artist",
      "Intimidate",
      "Knowledge (history)",
      "Knowledge (religion)",
      "Perception",
      "Perform",
      "Profession",
      "Ride",
      "Sense Motive",
      "Stealth",
      "Swim",
    ]),
    alignmentRequirement: "lawful",
    defaultRole: "frontliner",
    spellcasting: null,
    bonusFeatLevels: Object.freeze([1, 2, 6, 10, 14, 18]),
    baseFeatures: Object.freeze([
      bf("monk", "ac_bonus", "AC Bonus", 1),
      bf("monk", "bonus_feats", "Bonus Feats", 1),
      bf("monk", "flurry_of_blows", "Flurry of Blows", 1),
      bf("monk", "stunning_fist", "Stunning Fist", 1),
      bf("monk", "unarmed_strike", "Unarmed Strike", 1),
      bf("monk", "evasion", "Evasion", 2),
      bf("monk", "fast_movement", "Fast Movement", 3),
      bf("unchained_monk", "ki_pool", "Ki Pool", 3),
      bf("monk", "still_mind", "Still Mind", 4),
      bf("unchained_monk", "style_strikes", "Style Strikes", 5),
      bf("monk", "purity_of_body", "Purity of Body", 5),
      bf("monk", "improved_evasion", "Improved Evasion", 9),
      bf("monk", "perfect_self", "Perfect Self", 20),
    ]),
  }),
  Object.freeze({
    tag: "oracle",
    name: "Oracle",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: false, will: true }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Craft",
      "Diplomacy",
      "Heal",
      "Knowledge (history)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Profession",
      "Sense Motive",
      "Spellcraft",
    ]),
    defaultRole: "support",
    spellcasting: Object.freeze({
      tradition: "divine",
      ability: "cha",
      progression: "full9-spont",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("oracle", "mystery", "Mystery", 1),
      bf("oracle", "oracles_curse", "Oracle's Curse", 1),
      bf("oracle", "revelation", "Revelation", 1),
      bf("oracle", "spells", "Spells", 1),
      bf("oracle", "bonus_spells", "Bonus Spells", 2),
      bf("oracle", "final_revelation", "Final Revelation", 20),
    ]),
  }),
  Object.freeze({
    tag: "paladin",
    name: "Paladin",
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Craft",
      "Diplomacy",
      "Handle Animal",
      "Heal",
      "Knowledge (nobility)",
      "Knowledge (religion)",
      "Profession",
      "Ride",
      "Sense Motive",
      "Spellcraft",
    ]),
    alignmentRequirement: "LG",
    defaultRole: "frontliner",
    spellcasting: Object.freeze({
      tradition: "divine",
      ability: "cha",
      progression: "low4",
      preparation: "prepared",
    }),
    baseFeatures: Object.freeze([
      bf("paladin", "aura_of_good", "Aura of Good", 1),
      bf("paladin", "detect_evil", "Detect Evil", 1),
      bf("paladin", "smite_evil", "Smite Evil", 1),
      bf("paladin", "divine_grace", "Divine Grace", 2),
      bf("paladin", "lay_on_hands", "Lay on Hands", 2),
      bf("paladin", "aura_of_courage", "Aura of Courage", 3),
      bf("paladin", "divine_health", "Divine Health", 3),
      bf("paladin", "mercy", "Mercy", 3),
      bf("paladin", "channel_positive_energy", "Channel Positive Energy", 4),
      bf("paladin", "spells", "Spells", 4),
      bf("paladin", "divine_bond", "Divine Bond", 5),
      bf("paladin", "aura_of_resolve", "Aura of Resolve", 8),
      bf("paladin", "aura_of_justice", "Aura of Justice", 11),
      bf("paladin", "aura_of_faith", "Aura of Faith", 14),
      bf("paladin", "aura_of_righteousness", "Aura of Righteousness", 17),
      bf("paladin", "holy_champion", "Holy Champion", 20),
    ]),
  }),
  Object.freeze({
    tag: "ranger",
    name: "Ranger",
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: true, will: false }),
    skillsPerLevel: 6,
    classSkills: Object.freeze([
      "Climb",
      "Craft",
      "Handle Animal",
      "Heal",
      "Intimidate",
      "Knowledge (dungeoneering)",
      "Knowledge (geography)",
      "Knowledge (nature)",
      "Perception",
      "Profession",
      "Ride",
      "Spellcraft",
      "Stealth",
      "Survival",
      "Swim",
    ]),
    defaultRole: "ranged",
    spellcasting: Object.freeze({
      tradition: "divine",
      ability: "wis",
      progression: "low4",
      preparation: "prepared",
    }),
    baseFeatures: Object.freeze([
      bf("ranger", "favored_enemy", "Favored Enemy", 1),
      bf("ranger", "track", "Track", 1),
      bf("ranger", "wild_empathy", "Wild Empathy", 1),
      bf("ranger", "combat_style", "Combat Style Feat", 2),
      bf("ranger", "endurance", "Endurance", 3),
      bf("ranger", "favored_terrain", "Favored Terrain", 3),
      bf("ranger", "hunters_bond", "Hunter's Bond", 4),
      bf("ranger", "spells", "Spells", 4),
      bf("ranger", "woodland_stride", "Woodland Stride", 7),
      bf("ranger", "swift_tracker", "Swift Tracker", 8),
      bf("ranger", "evasion", "Evasion", 9),
      bf("ranger", "camouflage", "Camouflage", 12),
      bf("ranger", "hide_in_plain_sight", "Hide in Plain Sight", 17),
    ]),
  }),
  Object.freeze({
    tag: "rogue",
    name: "Rogue",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: true, will: false }),
    skillsPerLevel: 8,
    classSkills: Object.freeze([
      "Acrobatics",
      "Appraise",
      "Bluff",
      "Climb",
      "Craft",
      "Diplomacy",
      "Disable Device",
      "Disguise",
      "Escape Artist",
      "Intimidate",
      "Knowledge (dungeoneering)",
      "Knowledge (local)",
      "Linguistics",
      "Perception",
      "Perform",
      "Profession",
      "Sense Motive",
      "Sleight of Hand",
      "Stealth",
      "Swim",
      "Use Magic Device",
    ]),
    defaultRole: "flanker",
    spellcasting: null,
    baseFeatures: Object.freeze([
      bf("rogue", "sneak_attack", "Sneak Attack", 1),
      bf("rogue", "trapfinding", "Trapfinding", 1),
      bf("rogue", "evasion", "Evasion", 2),
      bf("rogue", "rogue_talents", "Rogue Talents", 2),
      bf("rogue", "trap_sense", "Trap Sense", 3),
      bf("rogue", "uncanny_dodge", "Uncanny Dodge", 4),
      bf("rogue", "improved_uncanny_dodge", "Improved Uncanny Dodge", 8),
      bf("rogue", "advanced_talents", "Advanced Talents", 10),
      bf("rogue", "master_strike", "Master Strike", 20),
    ]),
  }),
  Object.freeze({
    tag: "unchained_rogue",
    name: "Unchained Rogue",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: true, will: false }),
    skillsPerLevel: 8,
    classSkills: Object.freeze([
      "Acrobatics",
      "Appraise",
      "Bluff",
      "Climb",
      "Craft",
      "Diplomacy",
      "Disable Device",
      "Disguise",
      "Escape Artist",
      "Intimidate",
      "Knowledge (dungeoneering)",
      "Knowledge (local)",
      "Linguistics",
      "Perception",
      "Perform",
      "Profession",
      "Sense Motive",
      "Sleight of Hand",
      "Stealth",
      "Swim",
      "Use Magic Device",
    ]),
    defaultRole: "flanker",
    spellcasting: null,
    baseFeatures: Object.freeze([
      bf("rogue", "sneak_attack", "Sneak Attack", 1),
      bf("rogue", "trapfinding", "Trapfinding", 1),
      bf("unchained_rogue", "weapon_finesse", "Finesse Training (Weapon Finesse)", 1),
      bf("rogue", "evasion", "Evasion", 2),
      bf("rogue", "rogue_talents", "Rogue Talents", 2),
      bf("unchained_rogue", "danger_sense", "Danger Sense", 3),
      bf("unchained_rogue", "finesse_training", "Finesse Training", 3),
      bf("unchained_rogue", "debilitating_injury", "Debilitating Injury", 4),
      bf("rogue", "uncanny_dodge", "Uncanny Dodge", 4),
      bf("unchained_rogue", "rogues_edge", "Rogue's Edge", 5),
      bf("rogue", "improved_uncanny_dodge", "Improved Uncanny Dodge", 8),
      bf("rogue", "advanced_talents", "Advanced Talents", 10),
      bf("rogue", "master_strike", "Master Strike", 20),
    ]),
  }),
  Object.freeze({
    tag: "sorcerer",
    name: "Sorcerer",
    hd: 6,
    babRate: "low",
    goodSaves: Object.freeze({ fort: false, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Appraise",
      "Bluff",
      "Craft",
      "Fly",
      "Intimidate",
      "Knowledge (arcana)",
      "Profession",
      "Spellcraft",
      "Use Magic Device",
    ]),
    defaultRole: "controller",
    spellcasting: Object.freeze({
      tradition: "arcane",
      ability: "cha",
      progression: "full9-spont",
      preparation: "spontaneous",
    }),
    bonusFeatLevels: Object.freeze([7, 13, 19]),
    baseFeatures: Object.freeze([
      bf("sorcerer", "bloodline", "Bloodline", 1),
      bf("sorcerer", "bloodline_arcana", "Bloodline Arcana", 1),
      bf("sorcerer", "eschew_materials", "Eschew Materials", 1),
      bf("sorcerer", "spells", "Spells", 1),
      bf("sorcerer", "bloodline_spells", "Bloodline Spells", 3),
      bf("sorcerer", "bloodline_bonus_feats", "Bloodline Bonus Feats", 7),
    ]),
  }),
  Object.freeze({
    tag: "summoner",
    name: "Summoner",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Craft",
      "Fly",
      "Handle Animal",
      "Knowledge (arcana)",
      "Knowledge (planes)",
      "Linguistics",
      "Profession",
      "Ride",
      "Spellcraft",
      "Use Magic Device",
    ]),
    defaultRole: "support",
    spellcasting: Object.freeze({
      tradition: "arcane",
      ability: "cha",
      progression: "mid6",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("summoner", "eidolon", "Eidolon", 1),
      bf("summoner", "life_link", "Life Link", 1),
      bf("summoner", "spells", "Spells", 1),
      bf("summoner", "summon_monster", "Summon Monster", 1),
      bf("summoner", "bond_senses", "Bond Senses", 2),
      bf("summoner", "shield_ally", "Shield Ally", 4),
      bf("summoner", "makers_call", "Maker's Call", 6),
      bf("summoner", "transposition", "Transposition", 8),
      bf("summoner", "aspect", "Aspect", 10),
      bf("summoner", "greater_shield_ally", "Greater Shield Ally", 12),
      bf("summoner", "life_bond", "Life Bond", 14),
    ]),
  }),
  Object.freeze({
    tag: "swashbuckler",
    name: "Swashbuckler",
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: false, ref: true, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Acrobatics",
      "Bluff",
      "Climb",
      "Craft",
      "Diplomacy",
      "Escape Artist",
      "Intimidate",
      "Knowledge (local)",
      "Knowledge (nobility)",
      "Perception",
      "Perform",
      "Profession",
      "Ride",
      "Sense Motive",
      "Sleight of Hand",
      "Swim",
    ]),
    defaultRole: "frontliner",
    spellcasting: null,
    bonusFeatLevels: Object.freeze([4, 8, 12, 16, 20]),
    baseFeatures: Object.freeze([
      bf("swashbuckler", "deeds", "Deeds", 1),
      bf("swashbuckler", "panache", "Panache", 1),
      bf("swashbuckler", "swashbuckler_finesse", "Swashbuckler Finesse", 1),
      bf("swashbuckler", "opportune_parry_and_riposte", "Opportune Parry & Riposte", 1),
      bf("swashbuckler", "charmed_life", "Charmed Life", 2),
      bf("swashbuckler", "nimble", "Nimble", 3),
      bf("swashbuckler", "swashbuckler_weapon_training", "Swashbuckler Weapon Training", 5),
    ]),
  }),
  Object.freeze({
    tag: "brawler",
    name: "Brawler",
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: true, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Acrobatics",
      "Climb",
      "Craft",
      "Escape Artist",
      "Handle Animal",
      "Intimidate",
      "Knowledge (dungeoneering)",
      "Knowledge (local)",
      "Perception",
      "Profession",
      "Ride",
      "Sense Motive",
      "Swim",
    ]),
    defaultRole: "frontliner",
    spellcasting: null,
    bonusFeatLevels: Object.freeze([2, 5, 8, 11, 14, 17, 20]),
    baseFeatures: Object.freeze([
      bf("brawler", "martial_flexibility", "Martial Flexibility", 1),
      bf("brawler", "martial_training", "Martial Training", 1),
      bf("brawler", "unarmed_strike", "Unarmed Strike", 1),
      bf("brawler", "brawlers_flurry", "Brawler's Flurry", 2),
      bf("brawler", "ac_bonus", "AC Bonus", 4),
      bf("brawler", "knockout", "Knockout", 4),
    ]),
  }),
  Object.freeze({
    tag: "witch",
    name: "Witch",
    hd: 6,
    babRate: "low",
    goodSaves: Object.freeze({ fort: false, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Craft",
      "Fly",
      "Heal",
      "Intimidate",
      "Knowledge (arcana)",
      "Knowledge (history)",
      "Knowledge (nature)",
      "Knowledge (planes)",
      "Profession",
      "Spellcraft",
      "Use Magic Device",
    ]),
    defaultRole: "controller",
    spellcasting: Object.freeze({
      tradition: "arcane",
      ability: "int",
      progression: "full9-prep",
      preparation: "prepared",
    }),
    baseFeatures: Object.freeze([
      bf("witch", "hex", "Hex", 1),
      bf("witch", "patron_spells", "Patron Spells", 1),
      bf("witch", "spells", "Spells", 1),
      bf("witch", "witchs_familiar", "Witch's Familiar", 1),
      bf("witch", "major_hex", "Major Hex", 10),
      bf("witch", "grand_hex", "Grand Hex", 18),
    ]),
  }),
  Object.freeze({
    tag: "arcanist",
    name: "Arcanist",
    hd: 6,
    babRate: "low",
    goodSaves: Object.freeze({ fort: false, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Appraise",
      "Craft",
      "Fly",
      "Knowledge (arcana)",
      "Knowledge (dungeoneering)",
      "Knowledge (engineering)",
      "Knowledge (geography)",
      "Knowledge (history)",
      "Knowledge (local)",
      "Knowledge (nature)",
      "Knowledge (nobility)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Linguistics",
      "Profession",
      "Spellcraft",
      "Use Magic Device",
    ]),
    defaultRole: "controller",
    spellcasting: Object.freeze({
      tradition: "arcane",
      ability: "int",
      progression: "full9-spont",
      preparation: "prepared",
    }),
    baseFeatures: Object.freeze([
      bf("arcanist", "arcane_reservoir", "Arcane Reservoir", 1),
      bf("arcanist", "arcanist_exploits", "Arcanist Exploits", 1),
      bf("arcanist", "consume_spells", "Consume Spells", 1),
      bf("arcanist", "spellcasting", "Spellcasting", 1),
      bf("arcanist", "greater_exploits", "Greater Exploits", 11),
    ]),
  }),
  Object.freeze({
    tag: "warpriest",
    name: "Warpriest",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Climb",
      "Craft",
      "Diplomacy",
      "Handle Animal",
      "Heal",
      "Intimidate",
      "Knowledge (engineering)",
      "Knowledge (religion)",
      "Profession",
      "Ride",
      "Sense Motive",
      "Spellcraft",
      "Survival",
      "Swim",
    ]),
    defaultRole: "frontliner",
    spellcasting: Object.freeze({
      tradition: "divine",
      ability: "wis",
      progression: "mid6",
      preparation: "prepared",
    }),
    bonusFeatLevels: Object.freeze([3, 6, 9, 12, 15, 18]),
    baseFeatures: Object.freeze([
      bf("warpriest", "blessings", "Blessings", 1),
      bf("warpriest", "sacred_weapon", "Sacred Weapon", 1),
      bf("warpriest", "spellcasting", "Spellcasting", 1),
      bf("warpriest", "fervor", "Fervor", 2),
      bf("warpriest", "bonus_feats", "Bonus Feats", 3),
      bf("warpriest", "channel_energy", "Channel Energy", 4),
      bf("warpriest", "sacred_armor", "Sacred Armor", 7),
    ]),
  }),
  Object.freeze({
    tag: "slayer",
    name: "Slayer",
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: true, will: false }),
    skillsPerLevel: 6,
    classSkills: Object.freeze([
      "Acrobatics",
      "Bluff",
      "Climb",
      "Craft",
      "Disguise",
      "Heal",
      "Intimidate",
      "Knowledge (dungeoneering)",
      "Knowledge (geography)",
      "Knowledge (local)",
      "Perception",
      "Profession",
      "Ride",
      "Sense Motive",
      "Stealth",
      "Survival",
      "Swim",
    ]),
    defaultRole: "frontliner",
    spellcasting: null,
    baseFeatures: Object.freeze([
      bf("slayer", "studied_target", "Studied Target", 1),
      bf("slayer", "track", "Track", 1),
      bf("slayer", "slayer_talents", "Slayer Talents", 2),
      bf("slayer", "sneak_attack", "Sneak Attack", 3),
      bf("slayer", "quarry", "Quarry", 14),
      bf("slayer", "improved_quarry", "Improved Quarry", 19),
    ]),
  }),
  Object.freeze({
    tag: "vigilante",
    name: "Vigilante",
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: true, will: true }),
    skillsPerLevel: 6,
    classSkills: Object.freeze([
      "Acrobatics",
      "Appraise",
      "Bluff",
      "Climb",
      "Craft",
      "Diplomacy",
      "Disable Device",
      "Disguise",
      "Escape Artist",
      "Intimidate",
      "Knowledge (dungeoneering)",
      "Knowledge (engineering)",
      "Knowledge (local)",
      "Perception",
      "Perform",
      "Profession",
      "Ride",
      "Sense Motive",
      "Sleight of Hand",
      "Stealth",
      "Survival",
      "Swim",
      "Use Magic Device",
    ]),
    defaultRole: "frontliner",
    spellcasting: null,
    specializations: Object.freeze([
      Object.freeze({
        id: "avenger",
        label: "Avenger (Full BAB)",
        babRate: "high",
        addedFeatures: Object.freeze([]),
      }),
      Object.freeze({
        id: "stalker",
        label: "Stalker (3/4 BAB + Hidden Strike)",
        babRate: "med",
        addedFeatures: Object.freeze([
          bf("vigilante", "hidden_strike", "Hidden Strike", 1),
        ]),
      }),
    ]),
    baseFeatures: Object.freeze([
      bf("vigilante", "dual_identity", "Dual Identity", 1),
      bf("vigilante", "seamless_guise", "Seamless Guise", 1),
      bf("vigilante", "social_talent", "Social Talent", 1),
      bf("vigilante", "vigilante_specialization", "Vigilante Specialization", 1),
      bf("vigilante", "vigilante_talent", "Vigilante Talent", 2),
      bf("vigilante", "unshakable", "Unshakable", 3),
    ]),
  }),
  // 18 Additional Core/Base/Hybrid/Occult/Unchained PF1e Classes (Total Non-Prestige: 44)
  Object.freeze({
    tag: "unchained_barbarian",
    name: "Unchained Barbarian",
    category: "base",
    isPrestige: false,
    hd: 12,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Acrobatics",
      "Climb",
      "Craft",
      "Handle Animal",
      "Intimidate",
      "Knowledge (nature)",
      "Perception",
      "Ride",
      "Survival",
      "Swim",
    ]),
    alignmentRequirement: "non-lawful",
    defaultRole: "frontliner",
    spellcasting: null,
    baseFeatures: Object.freeze([
      bf("unchained_barbarian", "fast_movement", "Fast Movement", 1),
      bf("unchained_barbarian", "rage", "Rage", 1),
      bf("unchained_barbarian", "rage_powers", "Rage Powers", 2),
      bf("unchained_barbarian", "uncanny_dodge", "Uncanny Dodge", 2),
      bf("unchained_barbarian", "danger_sense", "Danger Sense", 3),
      bf("unchained_barbarian", "improved_uncanny_dodge", "Improved Uncanny Dodge", 5),
      bf("unchained_barbarian", "damage_reduction", "Damage Reduction", 7),
      bf("unchained_barbarian", "greater_rage", "Greater Rage", 11),
      bf("unchained_barbarian", "indomitable_will", "Indomitable Will", 14),
      bf("unchained_barbarian", "tireless_rage", "Tireless Rage", 17),
      bf("unchained_barbarian", "mighty_rage", "Mighty Rage", 20),
    ]),
  }),
  Object.freeze({
    tag: "unchained_summoner",
    name: "Unchained Summoner",
    category: "base",
    isPrestige: false,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Craft",
      "Fly",
      "Handle Animal",
      "Knowledge (arcana)",
      "Knowledge (planes)",
      "Linguistics",
      "Profession",
      "Ride",
      "Spellcraft",
      "Use Magic Device",
    ]),
    defaultRole: "support",
    spellcasting: Object.freeze({
      tradition: "arcane",
      ability: "cha",
      progression: "mid6",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("unchained_summoner", "eidolon", "Eidolon", 1),
      bf("unchained_summoner", "life_link", "Life Link", 1),
      bf("unchained_summoner", "spells", "Spells", 1),
      bf("unchained_summoner", "summon_monster", "Summon Monster", 1),
      bf("unchained_summoner", "bond_senses", "Bond Senses", 2),
      bf("unchained_summoner", "shield_ally", "Shield Ally", 4),
      bf("unchained_summoner", "makers_call", "Maker's Call", 6),
      bf("unchained_summoner", "transposition", "Transposition", 8),
      bf("unchained_summoner", "aspect", "Aspect", 10),
      bf("unchained_summoner", "greater_shield_ally", "Greater Shield Ally", 12),
      bf("unchained_summoner", "life_bond", "Life Bond", 14),
      bf("unchained_summoner", "merge_forms", "Merge Forms", 16),
      bf("unchained_summoner", "greater_aspect", "Greater Aspect", 18),
      bf("unchained_summoner", "twin_eidolon", "Twin Eidolon", 20),
    ]),
  }),
  Object.freeze({
    tag: "antipaladin",
    name: "Antipaladin",
    category: "base",
    isPrestige: false,
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Bluff",
      "Craft",
      "Disguise",
      "Handle Animal",
      "Intimidate",
      "Knowledge (religion)",
      "Profession",
      "Ride",
      "Sense Motive",
      "Spellcraft",
      "Stealth",
    ]),
    alignmentRequirement: "CE",
    defaultRole: "frontliner",
    spellcasting: Object.freeze({
      tradition: "divine",
      ability: "cha",
      progression: "low4",
      preparation: "prepared",
    }),
    baseFeatures: Object.freeze([
      bf("antipaladin", "aura_of_evil", "Aura of Evil", 1),
      bf("antipaladin", "detect_good", "Detect Good", 1),
      bf("antipaladin", "smite_good", "Smite Good", 1),
      bf("antipaladin", "touch_of_corruption", "Touch of Corruption", 2),
      bf("antipaladin", "unholy_resilience", "Unholy Resilience", 2),
      bf("antipaladin", "aura_of_cowardice", "Aura of Cowardice", 3),
      bf("antipaladin", "cruelty", "Cruelty", 3),
      bf("antipaladin", "plague_bringer", "Plague Bringer", 3),
      bf("antipaladin", "channel_negative_energy", "Channel Negative Energy", 4),
      bf("antipaladin", "spells", "Spells", 4),
      bf("antipaladin", "fiendish_boon", "Fiendish Boon", 5),
      bf("antipaladin", "aura_of_despair", "Aura of Despair", 8),
      bf("antipaladin", "aura_of_vengeance", "Aura of Vengeance", 11),
      bf("antipaladin", "aura_of_sin", "Aura of Sin", 14),
      bf("antipaladin", "aura_of_depravity", "Aura of Depravity", 17),
      bf("antipaladin", "unholy_champion", "Unholy Champion", 20),
    ]),
  }),
  Object.freeze({
    tag: "cavalier",
    name: "Cavalier",
    category: "base",
    isPrestige: false,
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Bluff",
      "Climb",
      "Craft",
      "Diplomacy",
      "Handle Animal",
      "Intimidate",
      "Profession",
      "Ride",
      "Sense Motive",
      "Swim",
    ]),
    defaultRole: "frontliner",
    spellcasting: null,
    bonusFeatLevels: Object.freeze([6, 12, 18]),
    baseFeatures: Object.freeze([
      bf("cavalier", "challenge", "Challenge", 1),
      bf("cavalier", "mount", "Mount", 1),
      bf("cavalier", "order", "Order", 1),
      bf("cavalier", "tactician", "Tactician", 1),
      bf("cavalier", "cavaliers_charge", "Cavalier's Charge", 3),
      bf("cavalier", "expert_trainer", "Expert Trainer", 4),
      bf("cavalier", "banner", "Banner", 5),
      bf("cavalier", "bonus_feats", "Bonus Feats", 6),
      bf("cavalier", "greater_tactician", "Greater Tactician", 9),
      bf("cavalier", "mighty_charge", "Mighty Charge", 11),
      bf("cavalier", "demanding_challenge", "Demanding Challenge", 12),
      bf("cavalier", "greater_banner", "Greater Banner", 14),
      bf("cavalier", "master_tactician", "Master Tactician", 17),
      bf("cavalier", "supreme_charge", "Supreme Charge", 20),
    ]),
  }),
  Object.freeze({
    tag: "ninja",
    name: "Ninja",
    category: "base",
    isPrestige: false,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: true, will: false }),
    skillsPerLevel: 8,
    classSkills: Object.freeze([
      "Acrobatics",
      "Appraise",
      "Bluff",
      "Climb",
      "Craft",
      "Diplomacy",
      "Disable Device",
      "Disguise",
      "Escape Artist",
      "Intimidate",
      "Knowledge (local)",
      "Knowledge (nobility)",
      "Linguistics",
      "Perception",
      "Perform",
      "Profession",
      "Sense Motive",
      "Sleight of Hand",
      "Stealth",
      "Swim",
      "Use Magic Device",
    ]),
    defaultRole: "flanker",
    spellcasting: null,
    baseFeatures: Object.freeze([
      bf("ninja", "poison_use", "Poison Use", 1),
      bf("ninja", "sneak_attack", "Sneak Attack", 1),
      bf("ninja", "ki_pool", "Ki Pool", 2),
      bf("ninja", "ninja_tricks", "Ninja Tricks", 2),
      bf("ninja", "no_trace", "No Trace", 3),
      bf("ninja", "uncanny_dodge", "Uncanny Dodge", 4),
      bf("ninja", "light_steps", "Light Steps", 6),
      bf("ninja", "improved_uncanny_dodge", "Improved Uncanny Dodge", 8),
      bf("ninja", "master_tricks", "Master Tricks", 10),
      bf("ninja", "hidden_master", "Hidden Master", 20),
    ]),
  }),
  Object.freeze({
    tag: "samurai",
    name: "Samurai",
    category: "base",
    isPrestige: false,
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Bluff",
      "Climb",
      "Craft",
      "Diplomacy",
      "Handle Animal",
      "Intimidate",
      "Profession",
      "Ride",
      "Sense Motive",
      "Swim",
    ]),
    defaultRole: "frontliner",
    spellcasting: null,
    bonusFeatLevels: Object.freeze([6, 12, 18]),
    baseFeatures: Object.freeze([
      bf("samurai", "challenge", "Challenge", 1),
      bf("samurai", "mount", "Mount", 1),
      bf("samurai", "order", "Order", 1),
      bf("samurai", "resolve", "Resolve", 1),
      bf("samurai", "weapon_expertise", "Weapon Expertise", 3),
      bf("samurai", "mounted_archer", "Mounted Archer", 4),
      bf("samurai", "banner", "Banner", 5),
      bf("samurai", "bonus_feats", "Bonus Feats", 6),
      bf("samurai", "greater_resolve", "Greater Resolve", 9),
      bf("samurai", "honorable_stand", "Honorable Stand", 11),
      bf("samurai", "demanding_challenge", "Demanding Challenge", 12),
      bf("samurai", "greater_banner", "Greater Banner", 14),
      bf("samurai", "true_resolve", "True Resolve", 17),
      bf("samurai", "last_stand", "Last Stand", 20),
    ]),
  }),
  Object.freeze({
    tag: "bloodrager",
    name: "Bloodrager",
    category: "base",
    isPrestige: false,
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Acrobatics",
      "Climb",
      "Craft",
      "Handle Animal",
      "Intimidate",
      "Knowledge (arcana)",
      "Perception",
      "Ride",
      "Spellcraft",
      "Survival",
      "Swim",
    ]),
    defaultRole: "frontliner",
    spellcasting: Object.freeze({
      tradition: "arcane",
      ability: "cha",
      progression: "low4",
      preparation: "spontaneous",
    }),
    bonusFeatLevels: Object.freeze([6, 9, 12, 15, 18]),
    baseFeatures: Object.freeze([
      bf("bloodrager", "bloodline", "Bloodline", 1),
      bf("bloodrager", "bloodrage", "Bloodrage", 1),
      bf("bloodrager", "fast_movement", "Fast Movement", 1),
      bf("bloodrager", "uncanny_dodge", "Uncanny Dodge", 2),
      bf("bloodrager", "blood_sanctuary", "Blood Sanctuary", 3),
      bf("bloodrager", "blood_casting", "Blood Casting", 4),
      bf("bloodrager", "eschew_materials", "Eschew Materials", 4),
      bf("bloodrager", "spells", "Spells", 4),
      bf("bloodrager", "improved_uncanny_dodge", "Improved Uncanny Dodge", 5),
      bf("bloodrager", "damage_reduction", "Damage Reduction", 7),
      bf("bloodrager", "greater_bloodrage", "Greater Bloodrage", 11),
      bf("bloodrager", "indomitable_will", "Indomitable Will", 14),
      bf("bloodrager", "tireless_bloodrage", "Tireless Bloodrage", 17),
      bf("bloodrager", "mighty_bloodrage", "Mighty Bloodrage", 20),
    ]),
  }),
  Object.freeze({
    tag: "hunter",
    name: "Hunter",
    category: "base",
    isPrestige: false,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: true, will: false }),
    skillsPerLevel: 6,
    classSkills: Object.freeze([
      "Climb",
      "Craft",
      "Handle Animal",
      "Heal",
      "Intimidate",
      "Knowledge (dungeoneering)",
      "Knowledge (geography)",
      "Knowledge (nature)",
      "Perception",
      "Profession",
      "Ride",
      "Spellcraft",
      "Stealth",
      "Survival",
      "Swim",
    ]),
    defaultRole: "gish",
    spellcasting: Object.freeze({
      tradition: "divine",
      ability: "wis",
      progression: "mid6",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("hunter", "animal_companion", "Animal Companion", 1),
      bf("hunter", "animal_focus", "Animal Focus", 1),
      bf("hunter", "nature_training", "Nature Training", 1),
      bf("hunter", "spells", "Spells", 1),
      bf("hunter", "wild_empathy", "Wild Empathy", 1),
      bf("hunter", "precise_companion", "Precise Companion", 2),
      bf("hunter", "track", "Track", 2),
      bf("hunter", "hunter_tactics", "Hunter Tactics", 3),
      bf("hunter", "teamwork_feat", "Teamwork Feat", 3),
      bf("hunter", "improved_empathic_link", "Improved Empathic Link", 4),
      bf("hunter", "woodland_stride", "Woodland Stride", 5),
      bf("hunter", "second_animal_focus", "Second Animal Focus", 8),
      bf("hunter", "swift_tracker", "Swift Tracker", 8),
      bf("hunter", "raise_animal_companion", "Raise Animal Companion", 10),
      bf("hunter", "speak_with_master", "Speak with Master", 11),
      bf("hunter", "greater_empathic_link", "Greater Empathic Link", 14),
      bf("hunter", "one_with_the_wild", "One with the Wild", 17),
      bf("hunter", "master_hunter", "Master Hunter", 20),
    ]),
  }),
  Object.freeze({
    tag: "investigator",
    name: "Investigator",
    category: "base",
    isPrestige: false,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: true, will: true }),
    skillsPerLevel: 6,
    classSkills: Object.freeze([
      "Acrobatics",
      "Appraise",
      "Bluff",
      "Climb",
      "Craft",
      "Diplomacy",
      "Disable Device",
      "Disguise",
      "Escape Artist",
      "Heal",
      "Intimidate",
      "Knowledge (arcana)",
      "Knowledge (dungeoneering)",
      "Knowledge (engineering)",
      "Knowledge (geography)",
      "Knowledge (history)",
      "Knowledge (local)",
      "Knowledge (nature)",
      "Knowledge (nobility)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Linguistics",
      "Perception",
      "Perform",
      "Profession",
      "Sense Motive",
      "Sleight of Hand",
      "Spellcraft",
      "Stealth",
      "Use Magic Device",
    ]),
    defaultRole: "flanker",
    spellcasting: Object.freeze({
      tradition: "extracts",
      ability: "int",
      progression: "mid6",
      preparation: "formulae",
    }),
    baseFeatures: Object.freeze([
      bf("investigator", "alchemy", "Alchemy", 1),
      bf("investigator", "extracts", "Extracts", 1),
      bf("investigator", "inspiration", "Inspiration", 1),
      bf("investigator", "trapfinding", "Trapfinding", 1),
      bf("investigator", "poison_lore", "Poison Lore", 2),
      bf("investigator", "poison_resistance", "Poison Resistance", 2),
      bf("investigator", "investigator_talents", "Investigator Talents", 3),
      bf("investigator", "keen_recollection", "Keen Recollection", 3),
      bf("investigator", "trap_sense", "Trap Sense", 3),
      bf("investigator", "studied_combat", "Studied Combat", 4),
      bf("investigator", "studied_strike", "Studied Strike", 4),
      bf("investigator", "swift_alchemy", "Swift Alchemy", 4),
      bf("investigator", "poison_immunity", "Poison Immunity", 11),
      bf("investigator", "true_inspiration", "True Inspiration", 20),
    ]),
  }),
  Object.freeze({
    tag: "shaman",
    name: "Shaman",
    category: "base",
    isPrestige: false,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: false, will: true }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Craft",
      "Diplomacy",
      "Fly",
      "Handle Animal",
      "Heal",
      "Knowledge (nature)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Profession",
      "Ride",
      "Spellcraft",
      "Survival",
    ]),
    defaultRole: "support",
    spellcasting: Object.freeze({
      tradition: "divine",
      ability: "wis",
      progression: "full9-prep",
      preparation: "prepared",
    }),
    baseFeatures: Object.freeze([
      bf("shaman", "orisons", "Orisons", 1),
      bf("shaman", "spells", "Spells", 1),
      bf("shaman", "spirit", "Spirit", 1),
      bf("shaman", "spirit_animal", "Spirit Animal", 1),
      bf("shaman", "spirit_magic", "Spirit Magic", 1),
      bf("shaman", "hex", "Hex", 2),
      bf("shaman", "wandering_spirit", "Wandering Spirit", 4),
      bf("shaman", "wandering_hex", "Wandering Hex", 6),
      bf("shaman", "manifestation", "Manifestation", 20),
    ]),
  }),
  Object.freeze({
    tag: "skald",
    name: "Skald",
    category: "base",
    isPrestige: false,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Acrobatics",
      "Appraise",
      "Climb",
      "Craft",
      "Diplomacy",
      "Escape Artist",
      "Handle Animal",
      "Intimidate",
      "Knowledge (arcana)",
      "Knowledge (dungeoneering)",
      "Knowledge (engineering)",
      "Knowledge (geography)",
      "Knowledge (history)",
      "Knowledge (local)",
      "Knowledge (nature)",
      "Knowledge (nobility)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Linguistics",
      "Perception",
      "Perform",
      "Profession",
      "Ride",
      "Sense Motive",
      "Spellcraft",
      "Swim",
      "Use Magic Device",
    ]),
    defaultRole: "support",
    spellcasting: Object.freeze({
      tradition: "arcane",
      ability: "cha",
      progression: "mid6",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("skald", "bardic_knowledge", "Bardic Knowledge", 1),
      bf("skald", "raging_song", "Raging Song", 1),
      bf("skald", "scribe_scroll", "Scribe Scroll", 1),
      bf("skald", "spells", "Spells", 1),
      bf("skald", "versatile_performance", "Versatile Performance", 2),
      bf("skald", "well_versed", "Well-Versed", 2),
      bf("skald", "rage_powers", "Rage Powers", 3),
      bf("skald", "uncanny_dodge", "Uncanny Dodge", 4),
      bf("skald", "spell_kenning", "Spell Kenning", 5),
      bf("skald", "lore_master", "Lore Master", 7),
      bf("skald", "improved_uncanny_dodge", "Improved Uncanny Dodge", 8),
      bf("skald", "damage_reduction", "Damage Reduction", 9),
      bf("skald", "master_skald", "Master Skald", 20),
    ]),
  }),
  Object.freeze({
    tag: "kineticist",
    name: "Kineticist",
    category: "base",
    isPrestige: false,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: true, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Acrobatics",
      "Craft",
      "Heal",
      "Intimidate",
      "Perception",
      "Profession",
      "Stealth",
      "Use Magic Device",
    ]),
    defaultRole: "ranged",
    isTouchAttacker: true,
    spellcasting: null,
    baseFeatures: Object.freeze([
      bf("kineticist", "burn", "Burn", 1),
      bf("kineticist", "elemental_focus", "Elemental Focus", 1),
      bf("kineticist", "gather_power", "Gather Power", 1),
      bf("kineticist", "infusion", "Infusion", 1),
      bf("kineticist", "kinetic_blast", "Kinetic Blast", 1),
      bf("kineticist", "elemental_defense", "Elemental Defense", 2),
      bf("kineticist", "utility_wild_talent", "Utility Wild Talent", 2),
      bf("kineticist", "elemental_overflow", "Elemental Overflow", 3),
      bf("kineticist", "infusion_specialization", "Infusion Specialization", 5),
      bf("kineticist", "metakinesis", "Metakinesis", 5),
      bf("kineticist", "internal_buffer", "Internal Buffer", 6),
      bf("kineticist", "expanded_element", "Expanded Element", 7),
      bf("kineticist", "supercharge", "Supercharge", 11),
      bf("kineticist", "composite_specialization", "Composite Specialization", 16),
      bf("kineticist", "omnikinesis", "Omnikinesis", 20),
    ]),
  }),
  Object.freeze({
    tag: "medium",
    name: "Medium",
    category: "base",
    isPrestige: false,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: false, will: true }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Bluff",
      "Craft",
      "Diplomacy",
      "Fly",
      "Heal",
      "Intimidate",
      "Knowledge (arcana)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Linguistics",
      "Perception",
      "Perform",
      "Profession",
      "Sense Motive",
      "Spellcraft",
      "Use Magic Device",
    ]),
    defaultRole: "gish",
    spellcasting: Object.freeze({
      tradition: "psychic",
      ability: "cha",
      progression: "low4",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("medium", "knacks", "Knacks", 1),
      bf("medium", "spirit", "Spirit", 1),
      bf("medium", "spirit_bonus", "Spirit Bonus", 1),
      bf("medium", "spirit_power", "Spirit Power", 1),
      bf("medium", "spirit_surge", "Spirit Surge", 1),
      bf("medium", "shared_seance", "Shared Seance", 2),
      bf("medium", "taboo", "Taboo", 2),
      bf("medium", "haunt_channeler", "Haunt Channeler", 3),
      bf("medium", "spells", "Spells", 4),
      bf("medium", "location_channel", "Location Channel", 5),
      bf("medium", "connection_channel", "Connection Channel", 7),
      bf("medium", "propitiation", "Propitiation", 9),
      bf("medium", "ask_the_spirits", "Ask the Spirits", 13),
      bf("medium", "trance_of_three", "Trance of Three", 14),
      bf("medium", "spacious_soul", "Spacious Soul", 16),
      bf("medium", "astral_journey", "Astral Journey", 18),
      bf("medium", "astral_beacon", "Astral Beacon", 20),
    ]),
  }),
  Object.freeze({
    tag: "mesmerist",
    name: "Mesmerist",
    category: "base",
    isPrestige: false,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: true, will: true }),
    skillsPerLevel: 6,
    classSkills: Object.freeze([
      "Appraise",
      "Bluff",
      "Craft",
      "Diplomacy",
      "Disguise",
      "Escape Artist",
      "Intimidate",
      "Knowledge (arcana)",
      "Knowledge (dungeoneering)",
      "Knowledge (history)",
      "Knowledge (local)",
      "Knowledge (nobility)",
      "Knowledge (religion)",
      "Linguistics",
      "Perception",
      "Perform",
      "Profession",
      "Sense Motive",
      "Sleight of Hand",
      "Spellcraft",
      "Stealth",
      "Use Magic Device",
    ]),
    defaultRole: "controller",
    spellcasting: Object.freeze({
      tradition: "psychic",
      ability: "cha",
      progression: "mid6",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("mesmerist", "consummate_liar", "Consummate Liar", 1),
      bf("mesmerist", "hypnotic_stare", "Hypnotic Stare", 1),
      bf("mesmerist", "knacks", "Knacks", 1),
      bf("mesmerist", "mesmerist_tricks", "Mesmerist Tricks", 1),
      bf("mesmerist", "painful_stare", "Painful Stare", 1),
      bf("mesmerist", "spells", "Spells", 1),
      bf("mesmerist", "towering_ego", "Towering Ego", 2),
      bf("mesmerist", "bold_stare", "Bold Stare", 3),
      bf("mesmerist", "touch_treatment", "Touch Treatment", 3),
      bf("mesmerist", "manifold_tricks", "Manifold Tricks", 5),
      bf("mesmerist", "mental_potency", "Mental Potency", 5),
      bf("mesmerist", "glib_lie", "Glib Lie", 11),
      bf("mesmerist", "rule_minds", "Rule Minds", 20),
    ]),
  }),
  Object.freeze({
    tag: "occultist",
    name: "Occultist",
    category: "base",
    isPrestige: false,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Appraise",
      "Craft",
      "Diplomacy",
      "Disable Device",
      "Disguise",
      "Fly",
      "Knowledge (arcana)",
      "Knowledge (engineering)",
      "Knowledge (history)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Linguistics",
      "Perception",
      "Profession",
      "Sense Motive",
      "Sleight of Hand",
      "Spellcraft",
      "Use Magic Device",
    ]),
    defaultRole: "gish",
    spellcasting: Object.freeze({
      tradition: "psychic",
      ability: "int",
      progression: "mid6",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("occultist", "focus_powers", "Focus Powers", 1),
      bf("occultist", "implements", "Implements", 1),
      bf("occultist", "knacks", "Knacks", 1),
      bf("occultist", "mental_focus", "Mental Focus", 1),
      bf("occultist", "spells", "Spells", 1),
      bf("occultist", "magic_item_skill", "Magic Item Skill", 2),
      bf("occultist", "object_reading", "Object Reading", 2),
      bf("occultist", "shift_focus", "Shift Focus", 4),
      bf("occultist", "aura_sight", "Aura Sight", 5),
      bf("occultist", "magic_circles", "Magic Circles", 8),
      bf("occultist", "outside_contact", "Outside Contact", 8),
      bf("occultist", "binding_circles", "Binding Circles", 12),
      bf("occultist", "fast_circles", "Fast Circles", 16),
      bf("occultist", "implement_mastery", "Implement Mastery", 20),
    ]),
  }),
  Object.freeze({
    tag: "psychic",
    name: "Psychic",
    category: "base",
    isPrestige: false,
    hd: 6,
    babRate: "low",
    goodSaves: Object.freeze({ fort: false, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: Object.freeze([
      "Bluff",
      "Craft",
      "Diplomacy",
      "Fly",
      "Intimidate",
      "Knowledge (arcana)",
      "Knowledge (dungeoneering)",
      "Knowledge (engineering)",
      "Knowledge (geography)",
      "Knowledge (history)",
      "Knowledge (local)",
      "Knowledge (nature)",
      "Knowledge (nobility)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Linguistics",
      "Perception",
      "Profession",
      "Sense Motive",
      "Spellcraft",
    ]),
    defaultRole: "controller",
    spellcasting: Object.freeze({
      tradition: "psychic",
      ability: "int",
      progression: "full9-spont",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("psychic", "knacks", "Knacks", 1),
      bf("psychic", "phrenic_amplifications", "Phrenic Amplifications", 1),
      bf("psychic", "phrenic_pool", "Phrenic Pool", 1),
      bf("psychic", "psychic_discipline", "Psychic Discipline", 1),
      bf("psychic", "spells", "Spells", 1),
      bf("psychic", "detect_thoughts", "Detect Thoughts", 2),
      bf("psychic", "telepathic_bond", "Telepathic Bond", 9),
      bf("psychic", "major_amplifications", "Major Amplifications", 11),
      bf("psychic", "remade_self", "Remade Self", 20),
    ]),
  }),
  Object.freeze({
    tag: "spiritualist",
    name: "Spiritualist",
    category: "base",
    isPrestige: false,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Bluff",
      "Craft",
      "Fly",
      "Heal",
      "Intimidate",
      "Knowledge (arcana)",
      "Knowledge (history)",
      "Knowledge (local)",
      "Knowledge (planes)",
      "Knowledge (religion)",
      "Linguistics",
      "Profession",
      "Sense Motive",
      "Spellcraft",
      "Use Magic Device",
    ]),
    defaultRole: "support",
    spellcasting: Object.freeze({
      tradition: "psychic",
      ability: "wis",
      progression: "mid6",
      preparation: "spontaneous",
    }),
    baseFeatures: Object.freeze([
      bf("spiritualist", "etheric_tether", "Etheric Tether", 1),
      bf("spiritualist", "knacks", "Knacks", 1),
      bf("spiritualist", "phantom", "Phantom", 1),
      bf("spiritualist", "shared_consciousness", "Shared Consciousness", 1),
      bf("spiritualist", "spells", "Spells", 1),
      bf("spiritualist", "bonded_senses", "Bonded Senses", 2),
      bf("spiritualist", "bonded_manifestation", "Bonded Manifestation", 3),
      bf("spiritualist", "spiritual_interference", "Spiritual Interference", 4),
      bf("spiritualist", "detect_undead", "Detect Undead", 5),
      bf("spiritualist", "phantom_recall", "Phantom Recall", 6),
      bf("spiritualist", "calm_spirit", "Calm Spirit", 7),
      bf("spiritualist", "see_invisibility", "See Invisibility", 9),
      bf("spiritualist", "fused_consciousness", "Fused Consciousness", 10),
      bf("spiritualist", "greater_spiritual_interference", "Greater Spiritual Interference", 12),
      bf("spiritualist", "spiritual_bond", "Spiritual Bond", 14),
      bf("spiritualist", "call_spirit", "Call Spirit", 16),
      bf("spiritualist", "dual_bond", "Dual Bond", 17),
      bf("spiritualist", "empowered_consciousness", "Empowered Consciousness", 20),
    ]),
  }),
  Object.freeze({
    tag: "shifter",
    name: "Shifter",
    category: "base",
    isPrestige: false,
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: true, will: false }),
    skillsPerLevel: 4,
    classSkills: Object.freeze([
      "Acrobatics",
      "Climb",
      "Craft",
      "Fly",
      "Handle Animal",
      "Knowledge (nature)",
      "Perception",
      "Profession",
      "Ride",
      "Stealth",
      "Survival",
      "Swim",
    ]),
    alignmentRequirement: "neutral",
    defaultRole: "frontliner",
    spellcasting: null,
    baseFeatures: Object.freeze([
      bf("shifter", "shifter_aspect", "Shifter Aspect", 1),
      bf("shifter", "shifters_claws", "Shifter's Claws", 1),
      bf("shifter", "wild_empathy", "Wild Empathy", 1),
      bf("shifter", "defensive_instinct", "Defensive Instinct", 2),
      bf("shifter", "track", "Track", 2),
      bf("shifter", "woodland_stride", "Woodland Stride", 3),
      bf("shifter", "wild_shape", "Wild Shape", 4),
      bf("shifter", "trackless_step", "Trackless Step", 5),
      bf("shifter", "shifters_fury", "Shifter's Fury", 6),
      bf("shifter", "chimera_aspect", "Chimera Aspect", 9),
      bf("shifter", "greater_chimera_aspect", "Greater Chimera Aspect", 14),
      bf("shifter", "a_thousand_faces", "A Thousand Faces", 18),
      bf("shifter", "timeless_body", "Timeless Body", 18),
      bf("shifter", "final_aspect", "Final Aspect", 20),
    ]),
  }),
  // 10 Core/Iconic PF1e Prestige Classes (Total Classes in BUILDER_CLASSES: 54)
  Object.freeze({
    tag: "arcane_trickster",
    name: "Arcane Trickster",
    category: "prestige",
    isPrestige: true,
    maxLevels: 10,
    hd: 6,
    babRate: "low",
    goodSaves: Object.freeze({ fort: false, ref: true, will: true }),
    skillsPerLevel: 4,
    classSkills: PRESTIGE_CLASS_CATALOG.arcane_trickster!.classSkills,
    alignmentRequirement: "non-lawful",
    defaultRole: "flanker",
    spellcasting: null,
    spellcastingAdvancement: Object.freeze({
      mode: "arcane",
      totalLevels: 10,
      advancingLevels: PRESTIGE_CLASS_CATALOG.arcane_trickster!.castingAdvancementLevels,
      skippedLevels: PRESTIGE_CLASS_CATALOG.arcane_trickster!.deadLevels,
      rateLabel: "10/10",
    }),
    prestigePrereqs: PRESTIGE_CLASS_CATALOG.arcane_trickster!.prereqs,
    baseFeatures: Object.freeze([
      bf("arcane_trickster", "ranged_legerdemain", "Ranged Legerdemain", 1),
      bf("arcane_trickster", "sneak_attack", "Sneak Attack", 2),
      bf("arcane_trickster", "impromptu_sneak_attack", "Impromptu Sneak Attack", 3),
      bf("arcane_trickster", "tricky_spells", "Tricky Spells", 5),
      bf("arcane_trickster", "surprise_spells", "Surprise Spells", 10),
    ]),
  }),
  Object.freeze({
    tag: "assassin",
    name: "Assassin",
    category: "prestige",
    isPrestige: true,
    maxLevels: 10,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: true, will: false }),
    skillsPerLevel: 4,
    classSkills: PRESTIGE_CLASS_CATALOG.assassin!.classSkills,
    alignmentRequirement: "evil",
    defaultRole: "flanker",
    spellcasting: null,
    spellcastingAdvancement: null,
    prestigePrereqs: PRESTIGE_CLASS_CATALOG.assassin!.prereqs,
    baseFeatures: Object.freeze([
      bf("assassin", "death_attack", "Death Attack", 1),
      bf("assassin", "poison_use", "Poison Use", 1),
      bf("assassin", "sneak_attack", "Sneak Attack", 1),
      bf("assassin", "save_bonus_against_poison", "Save Bonus against Poison", 2),
      bf("assassin", "uncanny_dodge", "Uncanny Dodge", 2),
      bf("assassin", "improved_uncanny_dodge", "Improved Uncanny Dodge", 5),
      bf("assassin", "hide_in_plain_sight", "Hide in Plain Sight", 8),
      bf("assassin", "angel_of_death", "Angel of Death", 10),
    ]),
  }),
  Object.freeze({
    tag: "dragon_disciple",
    name: "Dragon Disciple",
    category: "prestige",
    isPrestige: true,
    maxLevels: 10,
    hd: 12,
    babRate: "med",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: PRESTIGE_CLASS_CATALOG.dragon_disciple!.classSkills,
    defaultRole: "gish",
    spellcasting: null,
    spellcastingAdvancement: Object.freeze({
      mode: "arcane",
      totalLevels: 7,
      advancingLevels: PRESTIGE_CLASS_CATALOG.dragon_disciple!.castingAdvancementLevels,
      skippedLevels: PRESTIGE_CLASS_CATALOG.dragon_disciple!.deadLevels,
      rateLabel: "7/10 (skips L1, L5, L9)",
    }),
    prestigePrereqs: PRESTIGE_CLASS_CATALOG.dragon_disciple!.prereqs,
    bonusFeatLevels: Object.freeze([2, 5, 8]),
    baseFeatures: Object.freeze([
      bf("dragon_disciple", "blood_of_dragons", "Blood of Dragons", 1),
      bf("dragon_disciple", "natural_armor_increase", "Natural Armor Increase", 1),
      bf("dragon_disciple", "ability_boost", "Ability Boost", 2),
      bf("dragon_disciple", "dragon_bite", "Dragon Bite", 2),
      bf("dragon_disciple", "breath_weapon", "Breath Weapon", 3),
      bf("dragon_disciple", "blindsense", "Blindsense", 5),
      bf("dragon_disciple", "dragon_form", "Dragon Form", 7),
    ]),
  }),
  Object.freeze({
    tag: "duelist",
    name: "Duelist",
    category: "prestige",
    isPrestige: true,
    maxLevels: 10,
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: false, ref: true, will: false }),
    skillsPerLevel: 4,
    classSkills: PRESTIGE_CLASS_CATALOG.duelist!.classSkills,
    defaultRole: "frontliner",
    spellcasting: null,
    spellcastingAdvancement: null,
    prestigePrereqs: PRESTIGE_CLASS_CATALOG.duelist!.prereqs,
    baseFeatures: Object.freeze([
      bf("duelist", "canny_defense", "Canny Defense", 1),
      bf("duelist", "precise_strike", "Precise Strike", 1),
      bf("duelist", "improved_reaction", "Improved Reaction", 2),
      bf("duelist", "parry", "Parry", 2),
      bf("duelist", "enhanced_mobility", "Enhanced Mobility", 3),
      bf("duelist", "riposte", "Riposte", 5),
      bf("duelist", "elaborate_defense", "Elaborate Defense", 7),
    ]),
  }),
  Object.freeze({
    tag: "eldritch_knight",
    name: "Eldritch Knight",
    category: "prestige",
    isPrestige: true,
    maxLevels: 10,
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: false }),
    skillsPerLevel: 2,
    classSkills: PRESTIGE_CLASS_CATALOG.eldritch_knight!.classSkills,
    defaultRole: "gish",
    spellcasting: null,
    spellcastingAdvancement: Object.freeze({
      mode: "arcane",
      totalLevels: 9,
      advancingLevels: PRESTIGE_CLASS_CATALOG.eldritch_knight!.castingAdvancementLevels,
      skippedLevels: PRESTIGE_CLASS_CATALOG.eldritch_knight!.deadLevels,
      rateLabel: "9/10 (skips L1)",
    }),
    prestigePrereqs: PRESTIGE_CLASS_CATALOG.eldritch_knight!.prereqs,
    bonusFeatLevels: Object.freeze([1, 5, 9]),
    baseFeatures: Object.freeze([
      bf("eldritch_knight", "bonus_combat_feat", "Bonus Combat Feat", 1),
      bf("eldritch_knight", "diverse_training", "Diverse Training", 1),
      bf("eldritch_knight", "spell_critical", "Spell Critical", 10),
    ]),
  }),
  Object.freeze({
    tag: "hellknight",
    name: "Hellknight",
    category: "prestige",
    isPrestige: true,
    maxLevels: 10,
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: false }),
    skillsPerLevel: 2,
    classSkills: PRESTIGE_CLASS_CATALOG.hellknight!.classSkills,
    alignmentRequirement: "lawful",
    defaultRole: "frontliner",
    spellcasting: null,
    spellcastingAdvancement: null,
    prestigePrereqs: PRESTIGE_CLASS_CATALOG.hellknight!.prereqs,
    baseFeatures: Object.freeze([
      bf("hellknight", "aura_of_law", "Aura of Law", 1),
      bf("hellknight", "detect_chaos", "Detect Chaos", 1),
      bf("hellknight", "smite_chaos", "Smite Chaos", 1),
      bf("hellknight", "discern_lies", "Discern Lies", 2),
      bf("hellknight", "hellknight_armor", "Hellknight Armor", 2),
      bf("hellknight", "force_of_will", "Force of Will", 3),
      bf("hellknight", "order_disciplines", "Order Disciplines", 3),
      bf("hellknight", "infernal_armor", "Infernal Armor", 9),
    ]),
  }),
  Object.freeze({
    tag: "horizon_walker",
    name: "Horizon Walker",
    category: "prestige",
    isPrestige: true,
    maxLevels: 10,
    hd: 10,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: false }),
    skillsPerLevel: 6,
    classSkills: PRESTIGE_CLASS_CATALOG.horizon_walker!.classSkills,
    defaultRole: "frontliner",
    spellcasting: null,
    spellcastingAdvancement: null,
    prestigePrereqs: PRESTIGE_CLASS_CATALOG.horizon_walker!.prereqs,
    baseFeatures: Object.freeze([
      bf("horizon_walker", "favored_terrain", "Favored Terrain", 1),
      bf("horizon_walker", "terrain_mastery", "Terrain Mastery", 3),
      bf("horizon_walker", "terrain_dominance", "Terrain Dominance", 3),
      bf("horizon_walker", "master_of_all_lands", "Master of All Lands", 10),
    ]),
  }),
  Object.freeze({
    tag: "mystic_theurge",
    name: "Mystic Theurge",
    category: "prestige",
    isPrestige: true,
    maxLevels: 10,
    hd: 6,
    babRate: "low",
    goodSaves: Object.freeze({ fort: false, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: PRESTIGE_CLASS_CATALOG.mystic_theurge!.classSkills,
    defaultRole: "controller",
    spellcasting: null,
    spellcastingAdvancement: Object.freeze({
      mode: "dual_arcane_divine",
      totalLevels: 10,
      advancingLevels: PRESTIGE_CLASS_CATALOG.mystic_theurge!.castingAdvancementLevels,
      skippedLevels: PRESTIGE_CLASS_CATALOG.mystic_theurge!.deadLevels,
      rateLabel: "10/10 (dual arcane + divine)",
    }),
    prestigePrereqs: PRESTIGE_CLASS_CATALOG.mystic_theurge!.prereqs,
    baseFeatures: Object.freeze([
      bf("mystic_theurge", "combined_spells", "Combined Spells", 1),
      bf("mystic_theurge", "spell_synthesis", "Spell Synthesis", 10),
    ]),
  }),
  Object.freeze({
    tag: "shadowdancer",
    name: "Shadowdancer",
    category: "prestige",
    isPrestige: true,
    maxLevels: 10,
    hd: 8,
    babRate: "med",
    goodSaves: Object.freeze({ fort: false, ref: true, will: false }),
    skillsPerLevel: 6,
    classSkills: PRESTIGE_CLASS_CATALOG.shadowdancer!.classSkills,
    defaultRole: "flanker",
    spellcasting: null,
    spellcastingAdvancement: null,
    prestigePrereqs: PRESTIGE_CLASS_CATALOG.shadowdancer!.prereqs,
    baseFeatures: Object.freeze([
      bf("shadowdancer", "hide_in_plain_sight", "Hide in Plain Sight", 1),
      bf("shadowdancer", "darkvision", "Darkvision", 2),
      bf("shadowdancer", "evasion", "Evasion", 2),
      bf("shadowdancer", "uncanny_dodge", "Uncanny Dodge", 2),
      bf("shadowdancer", "summon_shadow", "Summon Shadow", 3),
      bf("shadowdancer", "shadow_jump", "Shadow Jump", 4),
      bf("shadowdancer", "improved_uncanny_dodge", "Improved Uncanny Dodge", 5),
      bf("shadowdancer", "slippery_mind", "Slippery Mind", 7),
    ]),
  }),
  Object.freeze({
    tag: "stalwart_defender",
    name: "Stalwart Defender",
    category: "prestige",
    isPrestige: true,
    maxLevels: 10,
    hd: 12,
    babRate: "high",
    goodSaves: Object.freeze({ fort: true, ref: false, will: true }),
    skillsPerLevel: 2,
    classSkills: PRESTIGE_CLASS_CATALOG.stalwart_defender!.classSkills,
    alignmentRequirement: "lawful",
    defaultRole: "frontliner",
    spellcasting: null,
    spellcastingAdvancement: null,
    prestigePrereqs: PRESTIGE_CLASS_CATALOG.stalwart_defender!.prereqs,
    baseFeatures: Object.freeze([
      bf("stalwart_defender", "ac_bonus", "AC Bonus", 1),
      bf("stalwart_defender", "defensive_stance", "Defensive Stance", 1),
      bf("stalwart_defender", "defensive_powers", "Defensive Powers", 2),
      bf("stalwart_defender", "uncanny_dodge", "Uncanny Dodge", 3),
      bf("stalwart_defender", "damage_reduction", "Damage Reduction", 5),
      bf("stalwart_defender", "improved_uncanny_dodge", "Improved Uncanny Dodge", 7),
      bf("stalwart_defender", "mobile_defense", "Mobile Defense", 8),
    ]),
  }),
]);

export const BUILDER_SKILLS: readonly BuilderSkillDefinition[] = Object.freeze([
  Object.freeze({ key: "acrobatics", name: "Acrobatics", ability: "dex", trainedOnly: false }),
  Object.freeze({ key: "appraise", name: "Appraise", ability: "int", trainedOnly: false }),
  Object.freeze({ key: "bluff", name: "Bluff", ability: "cha", trainedOnly: false }),
  Object.freeze({ key: "climb", name: "Climb", ability: "str", trainedOnly: false }),
  Object.freeze({ key: "craft", name: "Craft", ability: "int", trainedOnly: false }),
  Object.freeze({ key: "diplomacy", name: "Diplomacy", ability: "cha", trainedOnly: false }),
  Object.freeze({ key: "disable_device", name: "Disable Device", ability: "dex", trainedOnly: true }),
  Object.freeze({ key: "disguise", name: "Disguise", ability: "cha", trainedOnly: false }),
  Object.freeze({ key: "escape_artist", name: "Escape Artist", ability: "dex", trainedOnly: false }),
  Object.freeze({ key: "fly", name: "Fly", ability: "dex", trainedOnly: false }),
  Object.freeze({ key: "handle_animal", name: "Handle Animal", ability: "cha", trainedOnly: true }),
  Object.freeze({ key: "heal", name: "Heal", ability: "wis", trainedOnly: false }),
  Object.freeze({ key: "intimidate", name: "Intimidate", ability: "cha", trainedOnly: false }),
  Object.freeze({ key: "knowledge_arcana", name: "Knowledge (arcana)", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "knowledge_dungeoneering", name: "Knowledge (dungeoneering)", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "knowledge_engineering", name: "Knowledge (engineering)", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "knowledge_geography", name: "Knowledge (geography)", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "knowledge_history", name: "Knowledge (history)", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "knowledge_local", name: "Knowledge (local)", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "knowledge_nature", name: "Knowledge (nature)", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "knowledge_nobility", name: "Knowledge (nobility)", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "knowledge_planes", name: "Knowledge (planes)", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "knowledge_religion", name: "Knowledge (religion)", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "linguistics", name: "Linguistics", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "perception", name: "Perception", ability: "wis", trainedOnly: false }),
  Object.freeze({ key: "perform", name: "Perform", ability: "cha", trainedOnly: false }),
  Object.freeze({ key: "perform_dance", name: "Perform (dance)", ability: "cha", trainedOnly: false }),
  Object.freeze({ key: "perform_oratory", name: "Perform (oratory)", ability: "cha", trainedOnly: false }),
  Object.freeze({ key: "profession", name: "Profession", ability: "wis", trainedOnly: true }),
  Object.freeze({ key: "profession_scribe", name: "Profession (scribe)", ability: "wis", trainedOnly: true }),
  Object.freeze({ key: "ride", name: "Ride", ability: "dex", trainedOnly: false }),
  Object.freeze({ key: "sense_motive", name: "Sense Motive", ability: "wis", trainedOnly: false }),
  Object.freeze({ key: "sleight_of_hand", name: "Sleight of Hand", ability: "dex", trainedOnly: true }),
  Object.freeze({ key: "spellcraft", name: "Spellcraft", ability: "int", trainedOnly: true }),
  Object.freeze({ key: "stealth", name: "Stealth", ability: "dex", trainedOnly: false }),
  Object.freeze({ key: "survival", name: "Survival", ability: "wis", trainedOnly: false }),
  Object.freeze({ key: "swim", name: "Swim", ability: "str", trainedOnly: false }),
  Object.freeze({ key: "use_magic_device", name: "Use Magic Device", ability: "cha", trainedOnly: true }),
]);

export const FIGHTER_WEAPON_GROUPS: readonly BuilderChoiceOption[] = Object.freeze([
  Object.freeze({ value: "axes", label: "Axes" }),
  Object.freeze({ value: "blades_heavy", label: "Heavy Blades" }),
  Object.freeze({ value: "blades_light", label: "Light Blades" }),
  Object.freeze({ value: "bows", label: "Bows" }),
  Object.freeze({ value: "close", label: "Close" }),
  Object.freeze({ value: "crossbows", label: "Crossbows" }),
  Object.freeze({ value: "double", label: "Double" }),
  Object.freeze({ value: "firearms", label: "Firearms" }),
  Object.freeze({ value: "flails", label: "Flails" }),
  Object.freeze({ value: "hammers", label: "Hammers" }),
  Object.freeze({ value: "monk", label: "Monk" }),
  Object.freeze({ value: "natural", label: "Natural" }),
  Object.freeze({ value: "polearms", label: "Polearms" }),
  Object.freeze({ value: "spears", label: "Spears" }),
  Object.freeze({ value: "thrown", label: "Thrown" }),
]);

export const COMMON_PF1_WEAPONS: readonly BuilderChoiceOption[] = Object.freeze([
  Object.freeze({ value: "longsword", label: "Longsword" }),
  Object.freeze({ value: "greatsword", label: "Greatsword" }),
  Object.freeze({ value: "falchion", label: "Falchion" }),
  Object.freeze({ value: "scimitar", label: "Scimitar" }),
  Object.freeze({ value: "rapier", label: "Rapier" }),
  Object.freeze({ value: "dagger", label: "Dagger" }),
  Object.freeze({ value: "kukri", label: "Kukri" }),
  Object.freeze({ value: "longbow", label: "Longbow" }),
  Object.freeze({ value: "composite_longbow", label: "Composite Longbow" }),
  Object.freeze({ value: "shortbow", label: "Shortbow" }),
  Object.freeze({ value: "light_crossbow", label: "Light Crossbow" }),
  Object.freeze({ value: "heavy_crossbow", label: "Heavy Crossbow" }),
  Object.freeze({ value: "greataxe", label: "Greataxe" }),
  Object.freeze({ value: "battleaxe", label: "Battleaxe" }),
  Object.freeze({ value: "warhammer", label: "Warhammer" }),
  Object.freeze({ value: "earth_breaker", label: "Earth Breaker" }),
  Object.freeze({ value: "glaive", label: "Glaive" }),
  Object.freeze({ value: "fauchard", label: "Fauchard" }),
  Object.freeze({ value: "longspear", label: "Longspear" }),
  Object.freeze({ value: "lance", label: "Lance" }),
  Object.freeze({ value: "unarmed_strike", label: "Unarmed Strike" }),
  Object.freeze({ value: "elven_curve_blade", label: "Elven Curve Blade" }),
  Object.freeze({ value: "pistol", label: "Pistol" }),
  Object.freeze({ value: "musket", label: "Musket" }),
]);

export const PF1_SPELL_SCHOOLS: readonly BuilderChoiceOption[] = Object.freeze([
  Object.freeze({ value: "abjuration", label: "Abjuration" }),
  Object.freeze({ value: "conjuration", label: "Conjuration" }),
  Object.freeze({ value: "divination", label: "Divination" }),
  Object.freeze({ value: "enchantment", label: "Enchantment" }),
  Object.freeze({ value: "evocation", label: "Evocation" }),
  Object.freeze({ value: "illusion", label: "Illusion" }),
  Object.freeze({ value: "necromancy", label: "Necromancy" }),
  Object.freeze({ value: "transmutation", label: "Transmutation" }),
]);

export const PF1_ENERGY_TYPES: readonly BuilderChoiceOption[] = Object.freeze([
  Object.freeze({ value: "acid", label: "Acid" }),
  Object.freeze({ value: "cold", label: "Cold" }),
  Object.freeze({ value: "electricity", label: "Electricity" }),
  Object.freeze({ value: "fire", label: "Fire" }),
  Object.freeze({ value: "sonic", label: "Sonic" }),
]);

const RACE_BY_ID = new Map<string, BuilderRaceDefinition>(
  BUILDER_RACES.map((r) => [r.id, r]),
);

const CLASS_BY_TAG = new Map<string, BuilderClassDefinition>(
  BUILDER_CLASSES.map((c) => [c.tag, c]),
);

const EITR_EXCLUSIVE_SET: ReadonlySet<string> = new Set(EITR_EXCLUSIVE_FEAT_IDS);
const EITR_WEAPON_GROUP_SET: ReadonlySet<string> = new Set(EITR_WEAPON_GROUP_SCOPED_FEATS);

const POINT_BUY_COSTS: Readonly<Record<number, number>> = Object.freeze({
  7: -4,
  8: -2,
  9: -1,
  10: 0,
  11: 1,
  12: 2,
  13: 3,
  14: 5,
  15: 7,
  16: 10,
  17: 13,
  18: 17,
});

const ABILITY_LABELS: Readonly<Record<AbilityKey, string>> = Object.freeze({
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
});

const METRIC_LABELS: Readonly<Record<BenchpressingMetric, string>> = Object.freeze({
  attack_bonus: "Attack Bonus",
  edv: "Weapon EDV",
  spell_dc: "Spell Save DC",
  ac: "Armor Class",
  touch_ac: "Touch AC",
  fort: "Fortitude",
  ref: "Reflex",
  will: "Will",
  hp: "Hit Points",
  initiative: "Initiative",
});

const GRADE_LABELS: Readonly<Record<BenchpressingColor, string>> = Object.freeze({
  RED: "Red",
  ORANGE: "Orange",
  GREEN: "Green",
  BLUE: "Blue",
});

const RELEVANCE_LABELS: Readonly<Record<MetricRelevance, string>> = Object.freeze({
  PRIMARY: "Primary",
  SECONDARY: "Secondary",
  DEFENSE_CORE: "Core Defense",
  DEFENSE_FLEX: "Flex Defense",
  EXEMPT: "Exempt",
});

const SIGNED_METRICS: ReadonlySet<BenchpressingMetric> = new Set<BenchpressingMetric>([
  "attack_bonus",
  "fort",
  "ref",
  "will",
  "initiative",
]);

/**
 * Curated metric-impact map for core PF1e feats so BenchpressingAdvisor evaluates
 * defense-imbalance downgrades and defense-hole promotions accurately even when
 * `compiled_item_rules.json` is not loaded into `CompiledRuleIndex`.
 */
const FEAT_METRIC_IMPACTS: Readonly<Record<string, readonly BenchpressingMetric[]>> = Object.freeze({
  "feat:dodge": ["ac", "touch_ac"] as const,
  "feat:shield_focus": ["ac"] as const,
  "feat:greater_shield_focus": ["ac"] as const,
  "feat:two_weapon_defense": ["ac"] as const,
  "feat:armor_focus": ["ac"] as const,
  "feat:heavy_armor_proficiency": ["ac"] as const,
  "feat:medium_armor_proficiency": ["ac"] as const,
  "feat:shield_proficiency": ["ac"] as const,
  "feat:tower_shield_proficiency": ["ac"] as const,
  "feat:iron_will": ["will"] as const,
  "feat:improved_iron_will": ["will"] as const,
  "feat:steadfast_personality": ["will"] as const,
  "feat:great_fortitude": ["fort"] as const,
  "feat:improved_great_fortitude": ["fort"] as const,
  "feat:lightning_reflexes": ["ref"] as const,
  "feat:improved_lightning_reflexes": ["ref"] as const,
  "feat:toughness": ["hp"] as const,
  "feat:improved_initiative": ["initiative"] as const,
  "feat:spell_focus": ["spell_dc"] as const,
  "feat:greater_spell_focus": ["spell_dc"] as const,
  "feat:elemental_focus": ["spell_dc"] as const,
  "feat:greater_elemental_focus": ["spell_dc"] as const,
  "feat:heighten_spell": ["spell_dc"] as const,
  "feat:persistent_spell": ["spell_dc"] as const,
  "feat:weapon_focus": ["attack_bonus"] as const,
  "feat:greater_weapon_focus": ["attack_bonus"] as const,
  "feat:point_blank_shot": ["attack_bonus", "edv"] as const,
  "feat:precise_shot": ["attack_bonus"] as const,
  "feat:weapon_specialization": ["edv"] as const,
  "feat:greater_weapon_specialization": ["edv"] as const,
  "feat:power_attack": ["edv"] as const,
  "feat:deadly_aim": ["edv"] as const,
  "feat:rapid_shot": ["edv"] as const,
  "feat:manyshot": ["edv"] as const,
  "feat:improved_critical": ["edv"] as const,
  "feat:clustered_shots": ["edv"] as const,
  "feat:vital_strike": ["edv"] as const,
  "feat:furious_focus": ["attack_bonus", "edv"] as const,
  "feat:two_weapon_fighting": ["edv"] as const,
  "feat:greater_two_weapon_fighting": ["edv"] as const,
  "feat:natural_spell": ["spell_dc"] as const,
});

const ROLE_CORE_RECOMMENDED_FEATS: Readonly<Record<BenchpressingRole, ReadonlySet<string>>> =
  Object.freeze({
    frontliner: new Set([
      "feat:power_attack",
      "feat:weapon_focus",
      "feat:greater_weapon_focus",
      "feat:weapon_specialization",
      "feat:improved_critical",
      "feat:toughness",
      "feat:iron_will",
      "feat:improved_initiative",
      "feat:powerful_maneuvers",
      "feat:furious_focus",
    ]),
    tank: new Set([
      "feat:toughness",
      "feat:iron_will",
      "feat:great_fortitude",
      "feat:shield_focus",
      "feat:dodge",
      "feat:weapon_focus",
      "feat:power_attack",
    ]),
    ranged: new Set([
      "feat:point_blank_shot",
      "feat:precise_shot",
      "feat:rapid_shot",
      "feat:manyshot",
      "feat:deadly_aim",
      "feat:clustered_shots",
      "feat:improved_initiative",
      "feat:weapon_focus",
      "feat:iron_will",
    ]),
    flanker: new Set([
      "feat:weapon_finesse",
      "feat:two_weapon_fighting",
      "feat:greater_two_weapon_fighting",
      "feat:improved_initiative",
      "feat:iron_will",
      "feat:deft_maneuvers",
      "feat:weapon_focus",
    ]),
    gish: new Set([
      "feat:natural_spell",
      "feat:weapon_focus",
      "feat:improved_initiative",
      "feat:combat_casting",
      "feat:toughness",
      "feat:iron_will",
      "feat:spell_focus",
      "feat:power_attack",
    ]),
    support: new Set([
      "feat:improved_initiative",
      "feat:spell_focus",
      "feat:toughness",
      "feat:iron_will",
      "feat:great_fortitude",
      "feat:extend_spell",
    ]),
    controller: new Set([
      "feat:improved_initiative",
      "feat:spell_focus",
      "feat:greater_spell_focus",
      "feat:persistent_spell",
      "feat:quicken_spell",
      "feat:spell_penetration",
      "feat:toughness",
      "feat:great_fortitude",
    ]),
  });

/* -------------------------------------------------------------------------- */
/*  State & View-Model Contracts                                              */
/* -------------------------------------------------------------------------- */

export type AbilityGenMode = "point-buy" | "rolled" | "imported";
export type ExClassPolicy = "strict" | "allow-existing";

/**
 * PF1e mutually exclusive class pairs (CharacterLegality.lean:509-534; CRB/ACG/PU).
 */
export const MUTUALLY_EXCLUSIVE_CLASS_PAIRS: readonly (readonly [string, string])[] = Object.freeze([
  ["barbarian", "unchained_barbarian"],
  ["monk", "unchained_monk"],
  ["rogue", "unchained_rogue"],
  ["summoner", "unchained_summoner"],
  ["rogue", "ninja"],
  ["paladin", "antipaladin"],
  ["cavalier", "samurai"],
]);

/**
 * Non-destructive validation of item modification purchase prices at UI/creation/audit boundaries
 * (Master Spec v2.5 L5.3 — never mutates or rejects legacy documents via Foundry schema `min: 0`).
 */
export function validateModificationPurchasePrice(
  priceValue: number | null | undefined,
): { readonly valid: boolean; readonly reason: string | null } {
  if (priceValue === null || priceValue === undefined) {
    return { valid: true, reason: null };
  }
  if (!Number.isFinite(priceValue)) {
    return { valid: false, reason: "Modification purchase price must be a finite number." };
  }
  if (priceValue < 0) {
    return { valid: false, reason: `Modification purchase price (${priceValue}) cannot be negative.` };
  }
  return { valid: true, reason: null };
}

export interface SelectedBuilderFeat {
  readonly pickId: string;
  readonly featId: string;
  readonly name: string;
  readonly takenLevel: number;
  readonly choiceValue?: string | null;
}

export interface SelectedBuilderFeatInput {
  readonly pickId?: string;
  readonly featId: string;
  readonly name?: string;
  readonly takenLevel: number;
  readonly choiceValue?: string | null;
}

export interface FeatBrowserFilterState {
  readonly search: string;
  readonly featType: string;
  readonly statusFilter: FeatStatusFilter;
  readonly maxVisible: number;
}

export interface BuilderFeedbackMessage {
  readonly kind: "accepted" | "blocked" | "info" | "conflict";
  readonly code: string;
  readonly message: string;
  readonly reasons: readonly string[];
}

export interface PrestigeSpecialConfirmations {
  readonly completedAssassinKill?: boolean;
  readonly passedHellknightTest?: boolean;
}

export interface CharacterBuilderState {
  readonly id: string;
  readonly name: string;
  readonly rulesetVariant: RulesetVariant;
  readonly abilityGenMode: AbilityGenMode;
  readonly exClassPolicy: ExClassPolicy;
  readonly useFractionalBaseBonuses: boolean;
  readonly activeStep: BuilderStepId;
  readonly alignment: PF1Alignment;
  readonly raceId: string;
  readonly racialAbilityBonus: AbilityKey | null;
  readonly selectedAlternateRacialTraitIds?: readonly string[];
  readonly selectedCharacterTraitIds?: readonly string[];
  readonly drawbackCount?: number;
  readonly prestigeClassLevels?: Readonly<Record<string, number>>;
  readonly prestigeCastingTargets?: Readonly<Record<string, string>>;
  readonly prestigeSpecialConfirmations?: PrestigeSpecialConfirmations;
  readonly favoredPrestigeClassId?: string | null;
  readonly prestigiousSpellcasterCount?: number;
  readonly vigilanteSpecialization?: VigilanteSpecialization;
  readonly classLevels: Readonly<Record<string, number>>;
  readonly primaryClassTag: string;
  readonly startingClassTag?: string;
  readonly favoredClassTag?: string | null;
  readonly favoredClassBonus?: "hp" | "skill" | "none";
  readonly useBackgroundSkills?: boolean;
  readonly activeArchetypeIds: readonly string[];
  readonly baseAbilities: Readonly<Record<AbilityKey, number>>;
  readonly levelAbilityIncreases: Readonly<Record<AbilityKey, number>>;
  readonly pointBuyBudget: number;
  readonly skillRanks: Readonly<Record<string, number>>;
  readonly clearedSkillKeys?: readonly string[];
  readonly selectedFeats: readonly SelectedBuilderFeat[];
  readonly choiceSelections: Readonly<Record<string, string>>;
  readonly selectedSpellIds: readonly string[];
  readonly roleOverride: BenchpressingRole | null;
  readonly featFilter: FeatBrowserFilterState;
  readonly statOverrides: Readonly<Partial<Record<BenchpressingMetric, number | null>>>;
  readonly missChancePct?: number;
  readonly sustainablePeakRoundsPerDay?: number;
  readonly abpConfig?: AbpRulesConfig;
  readonly abpSelections?: ActorAbpSelections;
  readonly warnings: readonly string[];
  readonly lastFeedback: BuilderFeedbackMessage | null;
}

export interface CreateCharacterBuilderStateInput {
  readonly id?: string;
  readonly name?: string;
  readonly rulesetVariant?: RulesetVariant;
  readonly abilityGenMode?: AbilityGenMode;
  readonly exClassPolicy?: ExClassPolicy;
  readonly useFractionalBaseBonuses?: boolean;
  readonly activeStep?: BuilderStepId;
  readonly alignment?: PF1Alignment;
  readonly raceId?: string;
  readonly racialAbilityBonus?: AbilityKey | null;
  readonly selectedAlternateRacialTraitIds?: readonly string[];
  readonly selectedCharacterTraitIds?: readonly string[];
  readonly drawbackCount?: number;
  readonly prestigeClassLevels?: Readonly<Record<string, number>>;
  readonly prestigeCastingTargets?: Readonly<Record<string, string>>;
  readonly prestigeSpecialConfirmations?: PrestigeSpecialConfirmations;
  readonly favoredPrestigeClassId?: string | null;
  readonly prestigiousSpellcasterCount?: number;
  readonly vigilanteSpecialization?: VigilanteSpecialization;
  readonly primaryClassTag?: string;
  readonly startingClassTag?: string;
  readonly favoredClassTag?: string | null;
  readonly favoredClassBonus?: "hp" | "skill" | "none";
  readonly useBackgroundSkills?: boolean;
  readonly classLevels?: Readonly<Record<string, number>>;
  readonly level?: number;
  readonly activeArchetypeIds?: readonly string[];
  readonly baseAbilities?: Partial<Record<AbilityKey, number>>;
  readonly levelAbilityIncreases?: Partial<Record<AbilityKey, number>>;
  readonly pointBuyBudget?: number;
  readonly skillRanks?: Readonly<Record<string, number>>;
  readonly selectedFeats?: readonly (SelectedBuilderFeatInput | string)[];
  readonly choiceSelections?: Readonly<Record<string, string>>;
  readonly selectedSpellIds?: readonly string[];
  readonly roleOverride?: BenchpressingRole | null;
  readonly featFilter?: Partial<FeatBrowserFilterState>;
  readonly statOverrides?: Readonly<Partial<Record<BenchpressingMetric, number | null>>>;
  readonly missChancePct?: number;
  readonly sustainablePeakRoundsPerDay?: number;
  readonly abpConfig?: AbpRulesConfig | null;
  readonly abpSelections?: ActorAbpSelections | null;
  readonly warnings?: readonly string[];
  readonly index?: CompiledRuleIndex;
}

export interface BuilderStepRailItem {
  readonly id: BuilderStepId;
  readonly number: number;
  readonly title: string;
  readonly shortLabel: string;
  readonly active: boolean;
  readonly completed: boolean;
  readonly hasWarning: boolean;
  readonly stateClass: "is-active" | "is-error" | "is-completed" | "is-upcoming";
}

export interface DelayedFeatureNotice {
  readonly baseClassTag: string;
  readonly featureTag: string;
  readonly featureLabel: string;
  readonly fromLevel: number;
  readonly toLevel: number;
  readonly archetypeId: string;
  readonly archetypeName: string;
}

export interface ReplacedFeatureNotice {
  readonly baseClassTag: string;
  readonly featureTag: string;
  readonly featureLabel: string;
  readonly archetypeId: string;
  readonly archetypeName: string;
  readonly atLevels?: readonly number[];
}

export interface ArchetypeDiffConflictView {
  readonly baseClassTag: string;
  readonly featureTag: string;
  readonly featureLabel: string;
  readonly archetypeAId: string;
  readonly archetypeAName: string;
  readonly archetypeBId: string;
  readonly archetypeBName: string;
  readonly reason: "overlap-replace-replace" | "overlap-replace-alter" | "overlap-alter-alter" | "mutually-exclusive";
  readonly axiomRef: "A_ARCH_01–A_ARCH_03";
  readonly message: string;
}

export interface ArchetypeTimelineEntryView {
  readonly level: number;
  readonly baseClassTag: string;
  readonly featureTag: string;
  readonly label: string;
  readonly status: ArchetypeTimelineStatus;
  readonly statusClass: string;
  readonly statusLabel: string;
  readonly sourceArchetypeName: string | null;
  readonly delayedFromLevel: number | null;
  readonly delayedToLevel: number | null;
  readonly detail: string | null;
  readonly unlockedAtCurrentLevel: boolean;
}

export interface ArchetypeTimelineLevelRow {
  readonly level: number;
  readonly unlockedAtCurrentLevel: boolean;
  readonly isCurrentLevel: boolean;
  readonly entries: readonly ArchetypeTimelineEntryView[];
  readonly hasEntries: boolean;
  readonly hasConflict: boolean;
}

export interface ArchetypeChoiceView {
  readonly archetypeId: string;
  readonly name: string;
  readonly baseClassTag: string;
  readonly sourceBook: string;
  readonly stackingNotes: string;
  readonly active: boolean;
  readonly conflictsWithActive: boolean;
  readonly conflictingWithNames: readonly string[];
  readonly replacesSummary: string | null;
  readonly altersSummary: string | null;
  readonly addsSummary: string | null;
}

export interface ArchetypeDiffMatrixView {
  readonly baseClassTag: string;
  readonly baseClassName: string;
  readonly currentClassLevel: number;
  readonly availableArchetypes: readonly ArchetypeChoiceView[];
  readonly hasAvailableArchetypes: boolean;
  readonly activeArchetypes: readonly CompiledArchetypeEntry[];
  readonly conflicts: readonly ArchetypeDiffConflictView[];
  readonly hasConflicts: boolean;
  readonly delayedFeatures: readonly DelayedFeatureNotice[];
  readonly replacedFeatures: readonly ReplacedFeatureNotice[];
  readonly timeline: readonly ArchetypeTimelineLevelRow[];
  readonly nonEmptyTimeline: readonly ArchetypeTimelineLevelRow[];
}

export interface BuilderChoiceSetPromptView {
  readonly key: string;
  readonly pickId?: string;
  readonly featId: string;
  readonly featName: string;
  readonly flag: string;
  readonly prompt: string;
  readonly effectiveQuery: string;
  readonly upgradedToWeaponGroup: boolean;
  readonly selectedValue: string | null;
  readonly selectedLabel: string | null;
  readonly adjustedFeatName: string | null;
  readonly emittedRollOption: string | null;
  readonly unresolved: boolean;
  readonly options: readonly (BuilderChoiceOption & { readonly selected: boolean })[];
}

export interface BuilderFeatRowView {
  readonly pickId?: string;
  readonly featId: string;
  readonly name: string;
  readonly types: readonly string[];
  readonly primaryType: string;
  readonly status: BuilderFeatStatus;
  readonly statusClass: string;
  readonly statusLabel: string;
  readonly selected: boolean;
  readonly selectable: boolean;
  readonly legal: boolean;
  readonly repeatable?: boolean;
  readonly requiresDistinctChoice?: boolean;
  readonly missingPrerequisites: readonly string[];
  readonly hasMissingPrerequisites: boolean;
  readonly eitrStatus: CompiledFeatPrereqNode["eitrStatus"];
  readonly eitrNote: string | null;
  readonly eitrWeaponGroupUpgrade: boolean;
  readonly improvesMetrics: readonly BenchpressingMetric[];
  readonly recommendationBadge: BuilderRecommendationBadge;
  readonly shortBadgeLabel: string | null;
  readonly recommendationReason: string | null;
  readonly summary: string | null;
  readonly isDowngradedForImbalance: boolean;
  readonly isPromotedForDefenseHole: boolean;
  readonly hasChoiceSet: boolean;
  readonly choiceSetPrompt: BuilderChoiceSetPromptView | null;
  readonly sourceBook: string | null;
}

export interface BuilderBenchpressingRowView {
  readonly metric: BenchpressingMetric;
  readonly label: string;
  readonly relevance: MetricRelevance;
  readonly relevanceLabel: string;
  readonly formattedValue: string;
  readonly grade: BenchpressingColor;
  readonly gradeClass: string;
  readonly gradeLabel: string;
  readonly targetSummary: string;
  readonly probabilitySummary: string | null;
  readonly bestiaryMedianLabel: string | null;
  readonly bestiaryMedianTooltip: string | null;
  readonly note: string | null;
}

export interface BuilderBenchpressingPanelView {
  readonly visible: boolean;
  readonly role: BenchpressingRole;
  readonly roleLabel: string;
  readonly level: number;
  readonly defenseBalanceScore: number;
  readonly hasDefenseImbalance: boolean;
  readonly imbalanceHeadline: "NOT RECOMMENDED (Defense Imbalance)" | null;
  readonly imbalanceReasons: readonly string[];
  readonly imbalanceRecommendations: readonly string[];
  readonly metricRows: readonly BuilderBenchpressingRowView[];
  readonly exemptMetrics: readonly BenchpressingMetric[];
  readonly exemptMetricLabels: readonly string[];
  readonly hasExemptMetrics: boolean;
  readonly attritionWarning: string | null;
  readonly evaluation: CharacterBenchpressingEvaluation;
}

export interface BuilderAbilityRowView {
  readonly key: AbilityKey;
  readonly shortLabel: string;
  readonly label: string;
  readonly base: number;
  readonly racial: number;
  readonly levelBonus: number;
  readonly abpBonus?: number;
  readonly total: number;
  readonly modifier: number;
  readonly formattedModifier: string;
  readonly pointCost: number | null;
  readonly isFlexibleSelected: boolean;
}

export interface BuilderAbpProwessAbilityOption {
  readonly key: AbilityKey;
  readonly shortLabel: string;
  readonly label: string;
  readonly bonus: number;
  readonly cap: number;
  readonly canAdd: boolean;
  readonly canRemove: boolean;
}

export interface BuilderAbpLegendaryGiftOption {
  readonly giftId: AbpLegendaryGiftId;
  readonly name: string;
  readonly cost: number;
  readonly repeatable: boolean;
  readonly requiresTargetAbility: boolean;
  readonly selectedCount: number;
  readonly prerequisiteMet: boolean;
  readonly affordable: boolean;
  readonly selectable: boolean;
  readonly immunitiesLabel: string | null;
}

export interface BuilderAbpView {
  readonly enabled: true;
  readonly mode: AbpMode;
  readonly preset: AbpPresetId;
  readonly effectiveLevel: number;
  readonly rawLevel: number;
  readonly profile: AbpResolvedProfile;
  readonly resistance: number;
  readonly deflection: number;
  readonly toughening: number;
  readonly weaponAttunementSingle: number;
  readonly weaponAttunementSplit: number;
  readonly armorAttunementSingle: number;
  readonly armorAttunementSplit: number;
  readonly prowessAllocationMode: AbpProwessAllocationMode;
  readonly prowessTimingMode: AbpProwessTimingMode;
  readonly isUnifiedProwessPool: boolean;
  readonly prowessRetrainingPolicy: AbpProwessRetrainingPolicy;
  readonly canResetSelections: boolean;
  readonly showProwessPicker: boolean;
  readonly showMentalProwessPicker: boolean;
  readonly showPhysicalProwessPicker: boolean;
  readonly mentalProwessSlots: number;
  readonly mentalProwessCap: number;
  readonly mentalProwessUsed: number;
  readonly mentalProwessRemaining: number;
  readonly physicalProwessSlots: number;
  readonly physicalProwessCap: number;
  readonly physicalProwessUsed: number;
  readonly physicalProwessRemaining: number;
  readonly unifiedProwessSlots: number;
  readonly unifiedProwessCap: number;
  readonly unifiedProwessUsed: number;
  readonly unifiedProwessRemaining: number;
  readonly mentalProwessOptions: readonly BuilderAbpProwessAbilityOption[];
  readonly physicalProwessOptions: readonly BuilderAbpProwessAbilityOption[];
  readonly unifiedProwessOptions: readonly BuilderAbpProwessAbilityOption[];
  readonly intProwessSkillRanksMode: AbpIntProwessSkillRanks;
  readonly intProwessBonusRanksPerLevel: number;
  readonly intProwessBonusRanksTotal: number;
  readonly showIntProwessSkillPicker: boolean;
  readonly intProwessTiedSkills: readonly string[];
  readonly intProwessSkillSlotsTotal: number;
  readonly intProwessSkillSlotsRemaining: number;
  readonly showLegendaryGiftsPicker: boolean;
  readonly legendaryGiftsBudget: number;
  readonly legendaryGiftsSpent: number;
  readonly legendaryGiftsRemaining: number;
  readonly legendaryGiftOptions: readonly BuilderAbpLegendaryGiftOption[];
  readonly selectedLegendaryGifts: readonly AbpLegendaryGiftPick[];
  readonly wblGp: number;
  readonly wblCrbGp: number;
  readonly wblPct: number;
  readonly wblFormatted: string;
  readonly wblLabel: string;
  readonly validation: AbpValidationResult;
  readonly hasValidationErrors: boolean;
  readonly original_book_verified: false;
}

export interface BuilderSkillRowView {
  readonly key: string;
  readonly name: string;
  readonly ability: AbilityKey;
  readonly abilityShort: string;
  readonly isClassSkill: boolean;
  readonly trainedOnly: boolean;
  readonly ranks: number;
  readonly abilityMod: number;
  readonly classBonus: number;
  readonly total: number;
  readonly formattedTotal: string;
  readonly exceedsMaxRank: boolean;
}

export interface BuilderSpellOptionView {
  readonly spellId: string;
  readonly name: string;
  readonly level: number;
  readonly school: string;
  readonly selected: boolean;
  readonly linkKind: string;
}

export interface BuilderArtOptionView {
  readonly traitId: string;
  readonly name: string;
  readonly raceSlug: string;
  readonly replacesTraits: readonly string[];
  readonly replacesSummary: string | null;
  readonly selected: boolean;
  readonly hasConflict: boolean;
  readonly conflictReason: string | null;
}

export interface BuilderCharacterTraitOptionView {
  readonly traitId: string;
  readonly name: string;
  readonly category: string;
  readonly categoryLabel: string;
  readonly selected: boolean;
  readonly hasConflict: boolean;
  readonly conflictReason: string | null;
}

export interface BuilderCharacterTraitGroupView {
  readonly category: string;
  readonly categoryLabel: string;
  readonly selectedCount: number;
  readonly hasConflict: boolean;
  readonly traits: readonly BuilderCharacterTraitOptionView[];
}

export interface BuilderPrestigeTargetOptionView {
  readonly value: string;
  readonly label: string;
  readonly tradition: "arcane" | "divine" | "psychic";
  readonly selected: boolean;
}

export interface BuilderPrestigeClassView {
  readonly id: string;
  readonly name: string;
  readonly hitDie: number;
  readonly maxLevels: number;
  readonly babRate: string;
  readonly castingMode: PrestigeCastingMode;
  readonly requiresCastingTarget: boolean;
  readonly isDualCasting: boolean;
  readonly currentLevel: number;
  readonly selected: boolean;
  readonly entryEligible: boolean;
  readonly entryIssues: readonly string[];
  readonly bindingIssues: readonly string[];
  readonly legal: boolean;
  readonly targetClassTag: string;
  readonly targetArcaneTag: string;
  readonly targetDivineTag: string;
  readonly availableTargets: readonly BuilderPrestigeTargetOptionView[];
  readonly availableArcaneTargets: readonly BuilderPrestigeTargetOptionView[];
  readonly availableDivineTargets: readonly BuilderPrestigeTargetOptionView[];
  readonly castingAdvancementSummary: string;
  readonly baseAdvancementLevels: number;
  readonly deadLevelsTaken: readonly number[];
  readonly deadLevelsRecovered: number;
  readonly totalAdvancementLevels: number;
  readonly isFavored: boolean;
  readonly prereqsSummary: string;
}

export interface BuilderPrestigeEvaluationSummary {
  readonly totalPrestigeLevels: number;
  readonly selectedCount: number;
  readonly hasSelectedPrestigeClasses: boolean;
  readonly legal: boolean;
  readonly favoredPrestigeClassId: string | null;
  readonly prestigiousSpellcasterCount: number;
  readonly resultsById: Readonly<Record<string, PrestigeProgressionResult>>;
  readonly blockingReasons: readonly string[];
  readonly advancementChips: readonly string[];
}

export interface BuilderActiveClassView {
  readonly tag: string;
  readonly name: string;
  readonly hd: number;
  readonly currentLevel: number;
  readonly isPrimary: boolean;
}

export interface BuilderBlockerItemView {
  readonly message: string;
  readonly stepTarget: BuilderStepId | null;
  readonly stepNumber: number | null;
  readonly stepLabel: string | null;
}

export interface BuilderStepSubTabsView {
  readonly step1: "core" | "arts" | "traits";
  readonly step2: "archetypes" | "diff" | "prestige";
  readonly step3: "abilities" | "skills";
  readonly step4: "browse" | "selected";
  readonly step5: "guardrails" | "spells";
  readonly isStep1Core: boolean;
  readonly isStep1Arts: boolean;
  readonly isStep1Traits: boolean;
  readonly isStep2Archetypes: boolean;
  readonly isStep2Diff: boolean;
  readonly isStep2Prestige: boolean;
  readonly isStep3Abilities: boolean;
  readonly isStep3Skills: boolean;
  readonly isStep4Browse: boolean;
  readonly isStep4Selected: boolean;
  readonly isStep5Guardrails: boolean;
  readonly isStep5Spells: boolean;
}

export interface BuilderTraitCategoryTabView {
  readonly category: string;
  readonly label: string;
  readonly count: number;
  readonly active: boolean;
}

export interface BuilderSpellLevelTabView {
  readonly id: string;
  readonly label: string;
  readonly count: number;
  readonly active: boolean;
}

export interface PrepareCharacterBuilderContextOptions {
  readonly spellClassMap?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly spellSearch?: string;
  readonly spellLevelFilter?: string;
  readonly traitCategory?: string;
  readonly traitSearch?: string;
  readonly featSummaryMap?: Readonly<Record<string, string>>;
  readonly subTabs?: Partial<{
    readonly step1: "core" | "arts" | "traits";
    readonly step2: "archetypes" | "diff" | "prestige";
    readonly step3: "abilities" | "skills";
    readonly step4: "browse" | "selected";
    readonly step5: "guardrails" | "spells";
  }>;
  readonly pages?: Partial<{
    readonly art: number;
    readonly trait: number;
    readonly arch: number;
    readonly diff: number;
    readonly prestige: number;
    readonly feat: number;
    readonly spell: number;
    readonly feature: number;
  }>;
}

export interface CharacterBuilderContext {
  readonly template: typeof CHARACTER_BUILDER_TEMPLATE;
  readonly appOptions: typeof CHARACTER_BUILDER_APP_OPTIONS;
  readonly id: string;
  readonly characterName: string;
  readonly rulesetVariant: RulesetVariant;
  readonly abilityGenMode: AbilityGenMode;
  readonly exClassPolicy: ExClassPolicy;
  readonly useFractionalBaseBonuses: boolean;
  readonly warnings: readonly string[];
  readonly isPaizo1pp: boolean;
  readonly isEitr2021: boolean;
  readonly activeStep: BuilderStepId;
  readonly isStepIdentityRace: boolean;
  readonly isStepClassArchetypes: boolean;
  readonly isStepAbilitiesSkills: boolean;
  readonly isStepFeatsChoices: boolean;
  readonly isStepSpellsSummary: boolean;
  readonly subTabs: BuilderStepSubTabsView;
  readonly steps: readonly BuilderStepRailItem[];
  readonly canGoBack: boolean;
  readonly canGoNext: boolean;
  readonly canFinalize: boolean;
  readonly blockingReasons: readonly string[];
  readonly blockingReasonsDisplay: readonly string[];
  readonly blockingReasonItems: readonly BuilderBlockerItemView[];
  readonly hasStep2BlockerJump: boolean;
  readonly hasBlockingReasons: boolean;
  readonly lastFeedback: BuilderFeedbackMessage | null;

  // Step 1: Identity & Race
  readonly alignment: PF1Alignment;
  readonly alignments: readonly { readonly code: PF1Alignment; readonly active: boolean }[];
  readonly race: BuilderRaceDefinition;
  readonly raceName: string;
  readonly races: readonly (BuilderRaceDefinition & { readonly active: boolean; readonly modsSummary: string })[];
  readonly hasFlexibleAbilityBonus: boolean;
  readonly racialAbilityBonus: AbilityKey | null;
  readonly racialAbilityChoices: readonly { readonly key: AbilityKey; readonly label: string; readonly active: boolean }[];
  readonly alternateRacialTraits: readonly CompiledRacialTraitRuleEntry[];
  readonly hasAlternateRacialTraits: boolean;
  readonly compiledRace: CompiledRaceEntry | null;
  readonly selectedAlternateRacialTraitIds: readonly string[];
  readonly selectedCharacterTraitIds: readonly string[];
  readonly drawbackCount: number;
  readonly artValidation: EvaluateAlternateRacialTraitsResult;
  readonly characterTraitValidation: EvaluateCharacterTraitsResult;
  readonly artOptions: readonly BuilderArtOptionView[];
  readonly pagedArtOptions: PaginationSlice<BuilderArtOptionView>;
  readonly selectedArtOptions: readonly BuilderArtOptionView[];
  readonly hasSelectedAlternateRacialTraits: boolean;
  readonly hasArtConflict: boolean;
  readonly characterTraitOptions: readonly BuilderCharacterTraitOptionView[];
  readonly characterTraitGroups: readonly BuilderCharacterTraitGroupView[];
  readonly traitCategoryTabs: readonly BuilderTraitCategoryTabView[];
  readonly traitSearch: string;
  readonly pagedCharacterTraits: PaginationSlice<BuilderCharacterTraitOptionView>;
  readonly hasPagedCharacterTraits: boolean;
  readonly selectedCharacterTraitOptions: readonly BuilderCharacterTraitOptionView[];
  readonly hasSelectedCharacterTraits: boolean;
  readonly hasCharacterTraitConflict: boolean;
  readonly characterTraitBudgetLabel: string;
  readonly role: BenchpressingRole;
  readonly roleLabel: string;
  readonly roles: readonly { readonly id: BenchpressingRole; readonly label: string; readonly active: boolean }[];

  // Step 2: Class & Archetypes
  readonly level: number;
  readonly classSummary: string;
  readonly primaryClass: BuilderClassDefinition;
  readonly activeClasses: readonly BuilderActiveClassView[];
  readonly hasMultipleActiveClasses: boolean;
  readonly classes: readonly (BuilderClassDefinition & { readonly active: boolean; readonly currentLevel: number; readonly hasLevels: boolean })[];
  readonly classLevels: Readonly<Record<string, number>>;
  readonly archetypeDiff: ArchetypeDiffMatrixView;
  readonly pagedArchetypes: PaginationSlice<ArchetypeChoiceView>;
  readonly pagedTimelineLevels: PaginationSlice<ArchetypeTimelineLevelRow>;
  readonly fractionalBaseSummary: FractionalBaseBonusesResult;
  readonly prestigeClassLevels: Readonly<Record<string, number>>;
  readonly prestigeCastingTargets: Readonly<Record<string, string>>;
  readonly favoredPrestigeClassId: string | null;
  readonly prestigiousSpellcasterCount: number;
  readonly prestigeCatalog: readonly BuilderPrestigeClassView[];
  readonly pagedPrestigeCatalog: PaginationSlice<BuilderPrestigeClassView>;
  readonly selectedPrestigeClasses: readonly BuilderPrestigeClassView[];
  readonly prestigeEvaluation: BuilderPrestigeEvaluationSummary;
  readonly hasVigilante: boolean;
  readonly vigilanteSpecialization: VigilanteSpecialization;
  readonly vigilanteSpecializationOptions: readonly {
    readonly id: VigilanteSpecialization;
    readonly label: string;
    readonly babRate: "high" | "med";
    readonly active: boolean;
  }[];

  // Step 3: Abilities & Skills
  readonly abilityRows: readonly BuilderAbilityRowView[];
  readonly abilityGenModes?: readonly { readonly id: AbilityGenMode; readonly label: string; readonly active: boolean }[];
  readonly pointBuyBudgetOptions?: readonly { readonly value: number; readonly label: string; readonly active: boolean }[];
  readonly isPointBuyMode?: boolean;
  readonly levelAbilityBudget?: {
    readonly spent: number;
    readonly max: number;
    readonly remaining: number;
    readonly hasAny: boolean;
    readonly overBudget: boolean;
  };
  readonly pointBuy: {
    readonly budget: number;
    readonly spent: number;
    readonly remaining: number;
    readonly overBudget: boolean;
    readonly customRange: boolean;
  };
  readonly skillRows: readonly BuilderSkillRowView[];
  readonly skillsBudget: {
    readonly total: number;
    readonly spent: number;
    readonly remaining: number;
    readonly maxRankPerSkill: number;
    readonly overBudget: boolean;
    readonly abpIntBonusRanks?: number;
  };
  readonly abpEnabled: boolean;
  readonly abp: BuilderAbpView | null;

  // Step 4: Feats & Choices
  readonly featFilter: FeatBrowserFilterState;
  readonly featStatusFilterOptions: readonly {
    readonly id: FeatStatusFilter;
    readonly label: string;
    readonly active: boolean;
  }[];
  readonly featBudget: {
    readonly totalSlots: number;
    readonly usedSlots: number;
    readonly remainingSlots: number;
  };
  readonly selectedFeats: readonly BuilderFeatRowView[];
  readonly hasSelectedFeats: boolean;
  readonly activeChoiceSets: readonly BuilderChoiceSetPromptView[];
  readonly hasActiveChoiceSets: boolean;
  readonly unresolvedChoiceSetCount: number;
  readonly visibleFeats: readonly BuilderFeatRowView[];
  readonly pagedFeats: PaginationSlice<BuilderFeatRowView>;
  readonly hasVisibleFeats: boolean;
  readonly featById: ReadonlyMap<string, BuilderFeatRowView>;
  readonly eitrCapabilities: EitrActorCapabilities;

  // Step 5: Spells & Summary
  readonly spellcasting: {
    readonly isCaster: boolean;
    readonly isExtractUser: boolean;
    readonly traditionLabel: string;
    readonly castingAbility: AbilityKey | null;
    readonly maxSpellLevelByTradition: Readonly<{
      readonly arcane: number;
      readonly divine: number;
      readonly psychic: number;
    }>;
    readonly maxExtractLevel: number;
    readonly extractFaqNote: string | null;
    readonly spellSearch: string;
    readonly spellListFilteredByClass: boolean;
    readonly totalAvailableSpellCount: number;
    readonly spellsTruncated: boolean;
    readonly spellTruncationLabel: string | null;
    readonly availableSpells: readonly BuilderSpellOptionView[];
    readonly spellLevelFilter: string;
    readonly spellLevelTabs: readonly BuilderSpellLevelTabView[];
    readonly pagedSpells: PaginationSlice<BuilderSpellOptionView>;
    readonly hasPagedSpells: boolean;
    readonly selectedSpells: readonly BuilderSpellOptionView[];
    readonly hasAvailableSpells: boolean;
    readonly hasSelectedSpells: boolean;
  };
  readonly summary: {
    readonly bab: number;
    readonly formattedBab: string;
    readonly hpMax: number;
    readonly acNormal: number;
    readonly acTouch: number;
    readonly acFlatFooted: number;
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
    readonly formattedFort: string;
    readonly formattedRef: string;
    readonly formattedWill: string;
    readonly initiative: number;
    readonly formattedInitiative: string;
    readonly spellDc: number | null;
    readonly activeClassFeatures: readonly string[];
    readonly pagedActiveClassFeatures: PaginationSlice<string>;
  };

  // Progressive Disclosure Advisor (ONLY Steps 4 & 5!)
  readonly showBenchpressingAdvisor: boolean;
  readonly benchpressing: BuilderBenchpressingPanelView;

  readonly provenance: {
    readonly original_book_verified: false;
    readonly originalBookVerified: false;
    readonly bestiarySampleSize: 3658;
    readonly summary: string;
  };
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
}

export interface FinalizedFeatSpec {
  readonly pickId: string;
  readonly featId: string;
  readonly name: string;
  readonly adjustedName: string;
  readonly takenLevel: number;
  readonly choiceValue?: string | null;
  readonly choiceSelections: Readonly<Record<string, string>>;
  readonly rules: readonly PF1RuleElementSource[];
}

export interface FinalizedSpellSpec {
  readonly spellId: string;
  readonly name: string;
  readonly level: number;
  readonly school: string;
  readonly uuid: string;
}

export interface FinalizedBuilderActorSpec {
  readonly legal: boolean;
  readonly blocked: boolean;
  readonly blockingReasons: readonly string[];
  readonly actorId: string;
  readonly name: string;
  readonly rulesetVariant: RulesetVariant;
  readonly useFractionalBaseBonuses: boolean;
  readonly selectedAlternateRacialTraitIds: readonly string[];
  readonly selectedCharacterTraitIds: readonly string[];
  readonly drawbackCount: number;
  readonly prestigeClassLevels: Readonly<Record<string, number>>;
  readonly prestigeCastingTargets: Readonly<Record<string, string>>;
  readonly favoredPrestigeClassId: string | null;
  readonly prestigiousSpellcasterCount: number;
  readonly alignment: PF1Alignment;
  readonly raceId: string;
  readonly raceName: string;
  readonly size: SizeKey;
  readonly speedFt: number;
  readonly level: number;
  readonly role: BenchpressingRole;
  readonly classes: Readonly<Record<string, number>>;
  readonly archetypes: readonly string[];
  readonly archetypeConflicts: readonly ArchetypeDiffConflictView[];
  readonly baseAbilities: Readonly<Record<AbilityKey, number>>;
  readonly abilities: Readonly<Record<AbilityKey, number>>;
  readonly abilityMods: Readonly<Record<AbilityKey, number>>;
  readonly bab: number;
  readonly baseSaves: Readonly<Record<SaveKey, number>>;
  readonly saves: Readonly<Record<SaveKey, number>>;
  readonly hpMax: number;
  readonly ac: {
    readonly normal: number;
    readonly touch: number;
    readonly flatFooted: number;
  };
  readonly skillRanks: Readonly<Record<string, number>>;
  readonly feats: readonly FinalizedFeatSpec[];
  readonly choiceSelections: Readonly<Record<string, string>>;
  readonly classFeatures: readonly string[];
  readonly delayedClassFeatures: readonly DelayedFeatureNotice[];
  readonly spells: readonly FinalizedSpellSpec[];
  readonly maxSpellLevelByTradition: Readonly<{
    readonly arcane: number;
    readonly divine: number;
    readonly psychic: number;
  }>;
  readonly maxExtractLevel: number;
  readonly rules: readonly PF1RuleElementSource[];
  readonly items: readonly ActorItemInput[];
  readonly pipelineInput: ActorPipelineInput;
  readonly benchpressing: CharacterBenchpressingEvaluation;
  readonly abpConfig?: AbpRulesConfig;
  readonly abpSelections?: ActorAbpSelections;
  readonly provenance: {
    readonly original_book_verified: false;
    readonly originalBookVerified: false;
    readonly rulesetVariant: RulesetVariant;
    readonly bestiarySampleSize: 3658;
  };
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
}

/* -------------------------------------------------------------------------- */
/*  Internal Helpers                                                          */
/* -------------------------------------------------------------------------- */

function emptyRollContext(): RollContext {
  return {
    options: new Set<string>(),
    values: new Map<string, number | string>(),
  };
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

function formatSigned(value: number): string {
  const rounded = Number.isInteger(value) ? value : Math.round(value * 10) / 10;
  return rounded >= 0 ? `+${rounded}` : `${rounded}`;
}

function formatOrdinal(n: number): string {
  const abs = Math.abs(Math.trunc(n));
  const mod100 = abs % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${abs}th`;
  const mod10 = abs % 10;
  if (mod10 === 1) return `${abs}st`;
  if (mod10 === 2) return `${abs}nd`;
  if (mod10 === 3) return `${abs}rd`;
  return `${abs}th`;
}

function resolveRaceDef(raceId: string): BuilderRaceDefinition {
  const norm = raceId.trim().toLowerCase().replace(/[_\s]+/g, "-");
  return RACE_BY_ID.get(norm) ?? BUILDER_RACES[0]!;
}

function resolveClassDef(classTag: string): BuilderClassDefinition {
  const norm = normalizeClassTag(classTag);
  const direct = CLASS_BY_TAG.get(norm);
  if (direct) return direct;
  // Fallback generic definition for any custom/unlisted class tag
  return {
    tag: norm || "fighter",
    name: humanizeSlug(norm || "fighter"),
    hd: 8,
    babRate: "med",
    goodSaves: { fort: false, ref: false, will: true },
    skillsPerLevel: 2,
    classSkills: [],
    defaultRole: "support",
    spellcasting: null,
    baseFeatures: [],
  };
}

function computeClassBab(rate: "high" | "med" | "low", level: number): number {
  if (level <= 0) return 0;
  if (rate === "high") return level;
  if (rate === "med") return Math.floor((level * 3) / 4);
  return Math.floor(level / 2);
}

function computeClassSave(isGood: boolean, level: number): number {
  if (level <= 0) return 0;
  return isGood ? 2 + Math.floor(level / 2) : Math.floor(level / 3);
}

function computeMaxSpellLevelForClass(
  spec: BuilderClassSpellcastingSpec | null,
  classLevel: number,
  castingAbilityScore: number,
): number {
  if (!spec || classLevel <= 0) return 0;
  let tableMax = 0;
  switch (spec.progression) {
    case "full9-prep":
      tableMax = Math.min(9, Math.ceil(classLevel / 2));
      break;
    case "full9-spont":
      tableMax = classLevel < 4 ? 1 : Math.min(9, Math.floor(classLevel / 2));
      break;
    case "mid6":
      tableMax =
        classLevel < 4
          ? 1
          : classLevel < 7
            ? 2
            : classLevel < 10
              ? 3
              : classLevel < 13
                ? 4
                : classLevel < 16
                  ? 5
                  : 6;
      break;
    case "low4":
      tableMax =
        classLevel < 4
          ? 0
          : classLevel < 7
            ? 1
            : classLevel < 10
              ? 2
              : classLevel < 13
                ? 3
                : 4;
      break;
  }
  const abilityCap = Math.max(0, castingAbilityScore - 10);
  return Math.min(tableMax, abilityCap);
}

function getChoiceStorageKey(subjectId: string, flag: string): string {
  const trimmed = subjectId.trim();
  const normSubject = trimmed.startsWith("pick:") ? trimmed : normalizeFeatId(trimmed);
  return `${normSubject}::${flag.trim()}`;
}

function resolveChoiceOptionsForQuery(
  query: string,
  choicesSpec?: { readonly pack?: string; readonly filter?: Readonly<Record<string, unknown>> },
  index: CompiledRuleIndex = getDefaultCompiledRuleIndex(),
): readonly BuilderChoiceOption[] {
  switch (query) {
    case "weapon-groups":
      return FIGHTER_WEAPON_GROUPS;
    case "weapons":
      return COMMON_PF1_WEAPONS;
    case "spell-schools":
      return PF1_SPELL_SCHOOLS;
    case "energy-types":
      return PF1_ENERGY_TYPES;
    case "skills":
      return BUILDER_SKILLS.map((s) => ({ value: s.key, label: s.name }));
    case "creature-types":
      return CANONICAL_CREATURE_TYPE_OPTIONS;
    case "compendium": {
      const pack = String(choicesSpec?.pack ?? "").trim().toLowerCase();
      if (pack.includes("spell")) {
        return index
          .getAllCompiledSpellEffectLinks()
          .slice(0, 200)
          .map((sp) => ({ value: sp.spellId, label: sp.name }));
      }
      if (pack.includes("feat")) {
        return index
          .getAllCompiledFeatPrereqs()
          .slice(0, 200)
          .map((f) => ({ value: f.featId, label: f.name }));
      }
      if (pack.includes("trait")) {
        return index
          .getAllCompiledTraits()
          .slice(0, 200)
          .map((t) => ({ value: t.traitId, label: t.name }));
      }
      if (pack.includes("class-abilit") || pack.includes("ability")) {
        return index
          .getAllCompiledClassAbilities()
          .slice(0, 200)
          .map((a) => ({ value: a.id, label: a.name }));
      }
      return [];
    }
    default:
      return [];
  }
}

function normalizeChoiceValue(rawValue: string, options: readonly BuilderChoiceOption[]): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  const byValue = options.find((o) => o.value.toLowerCase() === lower);
  if (byValue) return byValue.value;
  const byLabel = options.find((o) => o.label.toLowerCase() === lower);
  if (byLabel) return byLabel.value;
  const snake = lower.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const bySnake = options.find((o) => o.value.toLowerCase() === snake);
  if (bySnake) return bySnake.value;
  return trimmed;
}

function getChoiceSetRuleForFeat(
  featId: string,
  featName: string,
  rulesetVariant: RulesetVariant,
  index: CompiledRuleIndex,
): ChoiceSetRule | null {
  const normId = normalizeFeatId(featId);

  // 1. Check compiled item rules first
  const itemRules = index.getCompiledItemRules(normId);
  for (let i = 0; i < itemRules.length; i += 1) {
    const rule = itemRules[i]!;
    if (rule.key === "ChoiceSet") {
      return upgradeChoiceSetForRuleset(rule, rulesetVariant);
    }
  }

  // 2. Check EitR weapon-group upgrade manifest (works even when itemRules pack is omitted!)
  const wgUpgrade = index.getEitrWeaponGroupUpgrade(normId);
  if (wgUpgrade) {
    const baseRule: ChoiceSetRule = {
      ...wgUpgrade.choiceSetRule,
      rulesetScope: "always",
      flag: rulesetVariant === "eitr_2021" ? wgUpgrade.choiceSetRule.flag : "weapon",
      prompt:
        rulesetVariant === "eitr_2021"
          ? wgUpgrade.choiceSetRule.prompt
          : `Choose a weapon for ${featName}`,
      rollOptionPrefix:
        rulesetVariant === "eitr_2021"
          ? wgUpgrade.choiceSetRule.rollOptionPrefix
          : `self:choice:${normId.slice(5).replace(/_/g, "-")}`,
    };
    return upgradeChoiceSetForRuleset(baseRule, rulesetVariant);
  }

  // 3. Fallback for all 13 canonical EitR weapon-group feats when manifest is absent
  if (EITR_WEAPON_GROUP_SET.has(normId)) {
    const slug = normId.slice(5).replace(/_/g, "-");
    const fallbackRule: ChoiceSetRule = {
      key: "ChoiceSet",
      flag: rulesetVariant === "eitr_2021" ? "weaponGroup" : "weapon",
      prompt:
        rulesetVariant === "eitr_2021"
          ? `Choose a Fighter Weapon Group for ${featName}`
          : `Choose a weapon for ${featName}`,
      choices: { query: "weapons" },
      adjustName: true,
      rollOptionPrefix:
        rulesetVariant === "eitr_2021" ? `self:eitr-group:${slug}` : `self:choice:${slug}`,
      eitrGroupUpgrade: true,
      rulesetScope: "always",
      label: featName,
      sourceTag: normId,
    };
    return upgradeChoiceSetForRuleset(fallbackRule, rulesetVariant);
  }

  // 4. Common non-weapon ChoiceSet feats fallback
  if (normId === "feat:spell_focus" || normId === "feat:greater_spell_focus") {
    return {
      key: "ChoiceSet",
      flag: "spellSchool",
      prompt: `Choose a school of magic for ${featName}`,
      choices: { query: "spell-schools" },
      adjustName: true,
      rollOptionPrefix: `self:choice:${normId.slice(5).replace(/_/g, "-")}`,
      rulesetScope: "always",
      label: featName,
      sourceTag: normId,
    };
  }
  if (normId === "feat:skill_focus") {
    return {
      key: "ChoiceSet",
      flag: "skill",
      prompt: "Choose a skill for Skill Focus",
      choices: { query: "skills" },
      adjustName: true,
      rollOptionPrefix: "self:choice:skill-focus",
      rulesetScope: "always",
      label: featName,
      sourceTag: normId,
    };
  }
  if (normId === "feat:elemental_focus" || normId === "feat:greater_elemental_focus") {
    return {
      key: "ChoiceSet",
      flag: "energyType",
      prompt: `Choose an energy type for ${featName}`,
      choices: { query: "energy-types" },
      adjustName: true,
      rollOptionPrefix: `self:choice:${normId.slice(5).replace(/_/g, "-")}`,
      rulesetScope: "always",
      label: featName,
      sourceTag: normId,
    };
  }

  return null;
}

function buildChoiceSetPromptView(
  featId: string,
  featName: string,
  rulesetVariant: RulesetVariant,
  choiceSelections: Readonly<Record<string, string>>,
  index: CompiledRuleIndex,
  options?: {
    readonly pickId?: string;
    readonly pickChoiceValue?: string | null;
    readonly allowLegacyFeatKey?: boolean;
    readonly rollContext?: RollContext;
  },
): BuilderChoiceSetPromptView | null {
  const rule = getChoiceSetRuleForFeat(featId, featName, rulesetVariant, index);
  if (!rule) return null;

  const normId = normalizeFeatId(featId);
  const pickId = options?.pickId;
  const allowLegacy = options?.allowLegacyFeatKey ?? true;
  const rollCtx = options?.rollContext ?? emptyRollContext();
  const upgradedToWeaponGroup =
    rulesetVariant === "eitr_2021" &&
    !Array.isArray(rule.choices) &&
    rule.choices.query === "weapon-groups";

  const effectiveQuery = Array.isArray(rule.choices) ? "static" : rule.choices.query;
  const choiceOptions: readonly BuilderChoiceOption[] = Array.isArray(rule.choices)
    ? rule.choices
        .filter((c) => evaluatePredicates(c.predicate, rollCtx))
        .map((c) => ({ value: c.value, label: c.label }))
    : resolveChoiceOptionsForQuery(rule.choices.query, rule.choices, index);

  // Per-pick key `${pickId}::${flag}` takes priority over legacy `${featId}::${flag}` aliases
  const storageSubject = pickId ?? normId;
  const key = getChoiceStorageKey(storageSubject, rule.flag);
  const rawStored =
    (pickId
      ? choiceSelections[getChoiceStorageKey(pickId, rule.flag)] ??
        choiceSelections[getChoiceStorageKey(pickId, "weaponGroup")] ??
        choiceSelections[getChoiceStorageKey(pickId, "weapon")] ??
        choiceSelections[pickId] ??
        options?.pickChoiceValue ??
        ""
      : "") ||
    (allowLegacy
      ? choiceSelections[getChoiceStorageKey(normId, rule.flag)] ??
        choiceSelections[getChoiceStorageKey(normId, "weaponGroup")] ??
        choiceSelections[getChoiceStorageKey(normId, "weapon")] ??
        choiceSelections[normId] ??
        ""
      : "");

  // Ensure a stored single-weapon value does not silently satisfy an EitR weapon-group ChoiceSet
  const validOptionValues = new Set(choiceOptions.map((o) => o.value));
  const normalizedStored = rawStored ? normalizeChoiceValue(rawStored, choiceOptions) : "";
  const matchedOption = normalizedStored && validOptionValues.has(normalizedStored)
    ? choiceOptions.find((o) => o.value === normalizedStored) ?? null
    : null;

  const storedMap: Record<string, string> = matchedOption
    ? { [rule.flag]: matchedOption.value }
    : {};
  const evaluated: EvaluatedChoiceSet | null = evaluateChoiceSet(
    rule,
    storedMap,
    rulesetVariant,
    emptyRollContext(),
    featName,
  );

  const selectedLabel = matchedOption?.label ?? evaluated?.selectionLabel ?? null;
  const adjustedFeatName =
    selectedLabel && rule.adjustName ? `${featName} (${selectedLabel})` : evaluated?.adjustedItemName ?? null;

  const prompt = upgradedToWeaponGroup
    ? `Choose a Fighter Weapon Group for ${featName}`
    : rule.prompt;

  const optionsWithSelected = choiceOptions.map((o) => ({
    ...o,
    selected: matchedOption !== null && o.value === matchedOption.value,
  }));

  return {
    key,
    ...(pickId ? { pickId } : {}),
    featId: normId,
    featName,
    flag: rule.flag,
    prompt,
    effectiveQuery: evaluated?.effectiveQuery ?? effectiveQuery,
    upgradedToWeaponGroup,
    selectedValue: matchedOption?.value ?? null,
    selectedLabel,
    adjustedFeatName,
    emittedRollOption: evaluated?.emittedRollOption ?? null,
    unresolved: matchedOption === null,
    options: optionsWithSelected,
  };
}

function inferFeatMetricImpacts(
  featId: string,
  index: CompiledRuleIndex,
): readonly BenchpressingMetric[] {
  const normId = normalizeFeatId(featId);
  const metrics = new Set<BenchpressingMetric>();

  const curated = FEAT_METRIC_IMPACTS[normId];
  if (curated) {
    for (const m of curated) metrics.add(m);
  }

  const itemRules = index.getCompiledItemRules(normId);
  for (let i = 0; i < itemRules.length; i += 1) {
    const r = itemRules[i]!;
    if (r.key !== "FlatModifier") continue;
    const selectors = Array.isArray(r.selector) ? r.selector : [r.selector];
    for (const selRaw of selectors) {
      const sel = selRaw.trim().toLowerCase();
      if (sel === "ac" || sel === "ac-normal") metrics.add("ac");
      else if (sel === "ac-touch" || sel === "touch") metrics.add("touch_ac");
      else if (sel === "fort") metrics.add("fort");
      else if (sel === "ref") metrics.add("ref");
      else if (sel === "will") metrics.add("will");
      else if (sel === "all-saves" || sel === "allsaves") {
        metrics.add("fort");
        metrics.add("ref");
        metrics.add("will");
      } else if (sel === "hp-max" || sel === "hp") metrics.add("hp");
      else if (sel === "init" || sel === "initiative") metrics.add("initiative");
      else if (
        sel === "attack" ||
        sel === "weapon-attack" ||
        sel === "melee-attack" ||
        sel === "ranged-attack"
      ) {
        metrics.add("attack_bonus");
      } else if (
        sel === "damage" ||
        sel === "weapon-damage" ||
        sel === "melee-damage" ||
        sel === "ranged-damage"
      ) {
        metrics.add("edv");
      } else if (sel === "spell-dc" || sel === "dc") {
        metrics.add("spell_dc");
      }
    }
  }

  return [...metrics];
}

function computeTotalCharacterLevel(classLevels: Readonly<Record<string, number>>): number {
  let total = 0;
  for (const lvl of Object.values(classLevels)) {
    if (Number.isFinite(lvl) && lvl > 0) total += Math.trunc(lvl);
  }
  return Math.max(1, total);
}

function getEffectiveAbilities(state: CharacterBuilderState): {
  readonly totals: Readonly<Record<AbilityKey, number>>;
  readonly mods: Readonly<Record<AbilityKey, number>>;
  readonly racial: Readonly<Record<AbilityKey, number>>;
} {
  const race = resolveRaceDef(state.raceId);
  const racial: Record<AbilityKey, number> = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  for (const key of ABILITY_KEYS) {
    racial[key] = race.abilityMods[key] ?? 0;
  }
  if (race.flexibleBonusCount > 0 && state.racialAbilityBonus) {
    racial[state.racialAbilityBonus] += 2;
  }

  const totals: Record<AbilityKey, number> = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
  const mods: Record<AbilityKey, number> = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  for (const key of ABILITY_KEYS) {
    totals[key] =
      (state.baseAbilities[key] ?? 10) +
      racial[key] +
      (state.levelAbilityIncreases[key] ?? 0);
    mods[key] = abilityMod(totals[key]);
  }
  return { totals, mods, racial };
}

function computeArchetypeDiffMatrix(
  state: CharacterBuilderState,
  index: CompiledRuleIndex,
): {
  readonly primaryDiff: ArchetypeDiffMatrixView;
  readonly allActiveArchetypes: readonly CompiledArchetypeEntry[];
  readonly allConflicts: readonly ArchetypeDiffConflictView[];
  readonly allDelayed: readonly DelayedFeatureNotice[];
  readonly allReplaced: readonly ReplacedFeatureNotice[];
  readonly baseFeatureUnlocks: readonly BaseClassFeatureUnlock[];
  readonly baseFeatureDescriptors: readonly ClassFeatureDescriptor[];
  readonly castingAbilityOverrides: ReadonlyMap<string, AbilityKey>;
  readonly babRateOverrides: ReadonlyMap<string, "high" | "med" | "low">;
  readonly hdOverrides: ReadonlyMap<string, number>;
  readonly skillsPerLevelDeltaOverrides: ReadonlyMap<string, number>;
  readonly classSkillsAddOverrides: ReadonlyMap<string, readonly string[]>;
  readonly classSkillsRemoveOverrides: ReadonlyMap<string, readonly string[]>;
  readonly alignmentAllowedOverrides: ReadonlyMap<string, readonly string[]>;
} {
  const primaryClass = resolveClassDef(state.primaryClassTag);
  const activeIdSet = new Set(state.activeArchetypeIds.map((id) => id.trim().toLowerCase()));

  const allActiveArchetypes: CompiledArchetypeEntry[] = [];
  for (const rawId of state.activeArchetypeIds) {
    const entry = index.getCompiledArchetype(rawId);
    if (entry && !allActiveArchetypes.some((a) => a.archetypeId === entry.archetypeId)) {
      allActiveArchetypes.push(entry);
    }
  }

  // Collect base class features across all active classes
  const baseFeatureUnlocks: BaseClassFeatureUnlock[] = [];
  const baseFeatureDescriptors: ClassFeatureDescriptor[] = [];
  const featureNameMap = new Map<string, string>();
  const featureBaseLevelMap = new Map<string, number>();

  for (const [clsKey, lvl] of Object.entries(state.classLevels)) {
    if (lvl <= 0) continue;
    const def = resolveClassDef(clsKey);
    const normCls = normalizeClassTag(clsKey);
    const seenForClass = new Set<string>();
    const effectiveBaseFeatures: BuilderBaseClassFeature[] = [...def.baseFeatures];
    if (normCls === "vigilante" && def.specializations) {
      const vigSpec = state.vigilanteSpecialization ?? "stalker";
      const specDef = def.specializations.find((s) => s.id === vigSpec);
      if (specDef?.addedFeatures) {
        effectiveBaseFeatures.push(...specDef.addedFeatures);
      }
    }
    for (const feat of effectiveBaseFeatures) {
      const fClass = feat.featureTag.startsWith("class_feature:")
        ? feat.featureTag.split(":")[1] ?? def.tag
        : def.tag;
      const shortTag = feat.featureTag.includes(":")
        ? feat.featureTag.split(":").pop()!
        : feat.featureTag;
      seenForClass.add(`${normalizeClassTag(fClass)}|${normalizeFeatureTag(shortTag)}`);
      baseFeatureUnlocks.push({
        classTag: fClass,
        featureTag: feat.featureTag,
        unlockLevel: feat.minLevel,
      });
      baseFeatureDescriptors.push({
        classTag: fClass,
        featureTag: feat.featureTag,
        minLevel: feat.minLevel,
      });
      featureNameMap.set(normalizeFeatureTag(feat.featureTag), feat.name);
      featureNameMap.set(normalizeFeatureTag(shortTag), feat.name);
      featureBaseLevelMap.set(`${fClass}::${normalizeFeatureTag(feat.featureTag)}`, feat.minLevel);
    }

    const canonicalUnlocks = BASE_CLASS_FEATURE_UNLOCKS[normCls];
    if (canonicalUnlocks) {
      for (const cu of canonicalUnlocks) {
        const shortTag = cu.featureTag.includes(":")
          ? cu.featureTag.split(":").pop()!
          : cu.featureTag;
        const dedupKey = `${normalizeClassTag(cu.classTag)}|${normalizeFeatureTag(shortTag)}`;
        if (seenForClass.has(dedupKey)) continue;
        seenForClass.add(dedupKey);
        baseFeatureUnlocks.push(cu);
        baseFeatureDescriptors.push({
          classTag: cu.classTag,
          featureTag: cu.featureTag,
          minLevel: cu.unlockLevel,
        });
        const label = humanizeSlug(cu.featureTag);
        featureNameMap.set(normalizeFeatureTag(cu.featureTag), label);
        featureNameMap.set(normalizeFeatureTag(shortTag), label);
        featureBaseLevelMap.set(`${cu.classTag}::${normalizeFeatureTag(cu.featureTag)}`, cu.unlockLevel);
      }
    }
  }

  // Evaluate rules via the canonical Rule Element 6 engine (`evaluateArchetypeReplacements`)
  const activeRules: ArchetypeReplaceRule[] = allActiveArchetypes.map((a) => a.rule);
  const expandedClassLevels: Record<string, number> = {};
  for (const [k, v] of Object.entries(state.classLevels)) {
    const norm = normalizeClassTag(k);
    expandedClassLevels[norm] = v;
    // Unchained classes map base archetype tags too (e.g. unchained_monk -> monk)
    if (norm.startsWith("unchained_")) {
      const baseEq = norm.slice("unchained_".length);
      expandedClassLevels[baseEq] = Math.max(expandedClassLevels[baseEq] ?? 0, v);
    }
  }

  const ruleEval = evaluateArchetypeReplacements(
    activeRules,
    baseFeatureDescriptors,
    expandedClassLevels,
    emptyRollContext(),
    state.rulesetVariant,
  );

  // Build archetype name lookup by rule tag/id
  const archByTag = new Map<string, CompiledArchetypeEntry>();
  for (const arch of allActiveArchetypes) {
    archByTag.set(arch.archetypeId, arch);
    if (arch.rule.id) archByTag.set(arch.rule.id, arch);
    if (arch.rule.sourceTag) archByTag.set(arch.rule.sourceTag, arch);
    if (arch.rule.label) archByTag.set(arch.rule.label, arch);
  }

  // Convert ruleEval conflicts + explicit mutuallyExclusiveWith conflicts
  const allConflicts: ArchetypeDiffConflictView[] = [];
  const conflictFeatureKeys = new Set<string>();
  const conflictPairSeen = new Set<string>();

  for (const c of ruleEval.conflicts) {
    const aEntry = archByTag.get(c.archetypeA);
    const bEntry = archByTag.get(c.archetypeB);
    const aName = aEntry?.name ?? humanizeSlug(c.archetypeA);
    const bName = bEntry?.name ?? humanizeSlug(c.archetypeB);
    const fNorm = normalizeFeatureTag(c.featureTag);
    const featureLabel = featureNameMap.get(fNorm) ?? humanizeSlug(c.featureTag);
    const pairKey = [c.baseClassTag, fNorm, [aName, bName].sort().join("|")].join("::");
    if (conflictPairSeen.has(pairKey)) continue;
    conflictPairSeen.add(pairKey);

    conflictFeatureKeys.add(`${normalizeClassTag(c.baseClassTag)}::${fNorm}`);

    const actionVerb =
      c.reason === "overlap-replace-replace"
        ? "both replace"
        : c.reason === "overlap-alter-alter"
          ? "both alter"
          : "overlap on";

    allConflicts.push({
      baseClassTag: normalizeClassTag(c.baseClassTag),
      featureTag: c.featureTag,
      featureLabel,
      archetypeAId: aEntry?.archetypeId ?? c.archetypeA,
      archetypeAName: aName,
      archetypeBId: bEntry?.archetypeId ?? c.archetypeB,
      archetypeBName: bName,
      reason: c.reason,
      axiomRef: "A_ARCH_01–A_ARCH_03",
      message: `${aName} and ${bName} ${actionVerb} ${featureLabel} (illegal archetype stacking, A_ARCH_01–A_ARCH_03).`,
    });
  }

  // Also check explicit mutuallyExclusiveWith metadata on compiled archetypes
  for (let i = 0; i < allActiveArchetypes.length; i += 1) {
    const archA = allActiveArchetypes[i]!;
    if (!archA.mutuallyExclusiveWith || archA.mutuallyExclusiveWith.length === 0) continue;
    for (let j = i + 1; j < allActiveArchetypes.length; j += 1) {
      const archB = allActiveArchetypes[j]!;
      const exclusive =
        archA.mutuallyExclusiveWith.includes(archB.archetypeId) ||
        (archB.mutuallyExclusiveWith?.includes(archA.archetypeId) ?? false);
      if (!exclusive) continue;

      const alreadyRecorded = allConflicts.some(
        (c) =>
          (c.archetypeAId === archA.archetypeId && c.archetypeBId === archB.archetypeId) ||
          (c.archetypeAId === archB.archetypeId && c.archetypeBId === archA.archetypeId),
      );
      if (alreadyRecorded) continue;

      allConflicts.push({
        baseClassTag: normalizeClassTag(archA.baseClassTag),
        featureTag: `archetype_mutual_exclusion:${archA.baseClassTag}`,
        featureLabel: "Class Archetype Chassis",
        archetypeAId: archA.archetypeId,
        archetypeAName: archA.name,
        archetypeBId: archB.archetypeId,
        archetypeBName: archB.name,
        reason: "mutually-exclusive",
        axiomRef: "A_ARCH_01–A_ARCH_03",
        message: `${archA.name} and ${archB.name} are mutually exclusive archetypes (A_ARCH_01–A_ARCH_03).`,
      });
    }
  }

  // Collect delayed & replaced feature notices across all active archetypes
  const allDelayed: DelayedFeatureNotice[] = [];
  const allReplaced: ReplacedFeatureNotice[] = [];
  const castingAbilityOverrides = new Map<string, AbilityKey>();
  const babRateOverrides = new Map<string, "high" | "med" | "low">();
  const hdOverrides = new Map<string, number>();
  const skillsPerLevelDeltaOverrides = new Map<string, number>();
  const classSkillsAddOverrides = new Map<string, string[]>();
  const classSkillsRemoveOverrides = new Map<string, string[]>();
  const alignmentAllowedOverrides = new Map<string, readonly string[]>();

  for (const arch of allActiveArchetypes) {
    const cls = normalizeClassTag(arch.baseClassTag);
    const ov = arch.rule.overrides;
    if (ov?.castingAbility) {
      castingAbilityOverrides.set(cls, ov.castingAbility);
    }
    if (ov?.babRate) {
      babRateOverrides.set(cls, ov.babRate);
    }
    if (typeof ov?.hd === "number" && Number.isFinite(ov.hd) && ov.hd > 0) {
      hdOverrides.set(cls, ov.hd);
    }
    if (typeof ov?.skillsPerLevelDelta === "number" && Number.isFinite(ov.skillsPerLevelDelta)) {
      skillsPerLevelDeltaOverrides.set(cls, (skillsPerLevelDeltaOverrides.get(cls) ?? 0) + ov.skillsPerLevelDelta);
    }
    if (Array.isArray(ov?.classSkillsAdd) && ov.classSkillsAdd.length > 0) {
      const existing = classSkillsAddOverrides.get(cls) ?? [];
      classSkillsAddOverrides.set(cls, [...existing, ...ov.classSkillsAdd]);
    }
    if (Array.isArray(ov?.classSkillsRemove) && ov.classSkillsRemove.length > 0) {
      const existing = classSkillsRemoveOverrides.get(cls) ?? [];
      classSkillsRemoveOverrides.set(cls, [...existing, ...ov.classSkillsRemove]);
    }
    if (Array.isArray(ov?.alignmentAllowed) && ov.alignmentAllowed.length > 0) {
      alignmentAllowedOverrides.set(cls, ov.alignmentAllowed);
    }
    for (const rep of arch.rule.replaces) {
      const fNorm = normalizeFeatureTag(rep.featureTag);
      const label = featureNameMap.get(fNorm) ?? humanizeSlug(rep.featureTag);
      allReplaced.push({
        baseClassTag: cls,
        featureTag: rep.featureTag,
        featureLabel: label,
        archetypeId: arch.archetypeId,
        archetypeName: arch.name,
        ...(Array.isArray(rep.atLevels) && rep.atLevels.length > 0 ? { atLevels: rep.atLevels } : {}),
      });
    }
    for (const alt of arch.rule.alters) {
      if (alt.delayToLevel === undefined) continue;
      const fNorm = normalizeFeatureTag(alt.featureTag);
      const fromLvl = featureBaseLevelMap.get(`${cls}::${fNorm}`) ?? 1;
      if (alt.delayToLevel > fromLvl) {
        const label = featureNameMap.get(fNorm) ?? humanizeSlug(alt.featureTag);
        allDelayed.push({
          baseClassTag: cls,
          featureTag: alt.featureTag,
          featureLabel: label,
          fromLevel: fromLvl,
          toLevel: alt.delayToLevel,
          archetypeId: arch.archetypeId,
          archetypeName: arch.name,
        });
      }
    }
  }

  // Build primary class Archetype Picker choices (with proactive conflict detection)
  const primaryNorm = normalizeClassTag(primaryClass.tag);
  const primaryLevel = state.classLevels[primaryClass.tag] ?? expandedClassLevels[primaryNorm] ?? 1;
  const availableEntries = index.getCompiledArchetypesForClass(primaryNorm);
  const primaryActiveEntries = allActiveArchetypes.filter(
    (a) =>
      normalizeClassTag(a.baseClassTag) === primaryNorm ||
      (primaryNorm.startsWith("unchained_") &&
        normalizeClassTag(a.baseClassTag) === primaryNorm.slice("unchained_".length)),
  );

  const availableArchetypes: ArchetypeChoiceView[] = availableEntries.map((entry) => {
    const active = activeIdSet.has(entry.archetypeId.toLowerCase());
    const conflictingWithNames: string[] = [];

    for (const other of primaryActiveEntries) {
      if (other.archetypeId === entry.archetypeId) continue;
      const pairEval = evaluateArchetypeReplacements(
        [other.rule, entry.rule],
        baseFeatureDescriptors,
        expandedClassLevels,
        emptyRollContext(),
        state.rulesetVariant,
      );
      const mutual =
        (entry.mutuallyExclusiveWith?.includes(other.archetypeId) ?? false) ||
        (other.mutuallyExclusiveWith?.includes(entry.archetypeId) ?? false);
      if (pairEval.conflicts.length > 0 || mutual) {
        conflictingWithNames.push(other.name);
      }
    }

    const replacesLabels = entry.rule.replaces.map(
      (r) => featureNameMap.get(normalizeFeatureTag(r.featureTag)) ?? humanizeSlug(r.featureTag),
    );
    const altersLabels = entry.rule.alters.map((a) => {
      const name = featureNameMap.get(normalizeFeatureTag(a.featureTag)) ?? humanizeSlug(a.featureTag);
      return a.delayToLevel ? `${name} (→ L${a.delayToLevel})` : name;
    });
    const addsLabels = entry.rule.adds.map((ad) => `${humanizeSlug(ad.featureTag)} (L${ad.level})`);

    return {
      archetypeId: entry.archetypeId,
      name: entry.name,
      baseClassTag: entry.baseClassTag,
      sourceBook: entry.sourceBook,
      stackingNotes: entry.stackingNotes,
      active,
      conflictsWithActive: conflictingWithNames.length > 0,
      conflictingWithNames,
      replacesSummary: replacesLabels.length > 0 ? replacesLabels.join(", ") : null,
      altersSummary: altersLabels.length > 0 ? altersLabels.join(", ") : null,
      addsSummary: addsLabels.length > 0 ? addsLabels.join(", ") : null,
    };
  });

  // Build Level 1..20 Visual Archetype Diff Matrix for primary class
  const entriesByLevel = new Map<number, ArchetypeTimelineEntryView[]>();
  for (let lv = 1; lv <= 20; lv += 1) {
    entriesByLevel.set(lv, []);
  }

  const pushEntry = (lv: number, item: ArchetypeTimelineEntryView) => {
    const clamped = clampInt(lv, 1, 20);
    entriesByLevel.get(clamped)!.push(item);
  };

  // Map primary active archetypes' touches per featureTag
  const primaryReplacesByFeat = new Map<string, CompiledArchetypeEntry[]>();
  const primaryAltersByFeat = new Map<
    string,
    Array<{ readonly arch: CompiledArchetypeEntry; readonly delayToLevel?: number }>
  >();

  for (const arch of primaryActiveEntries) {
    for (const rep of arch.rule.replaces) {
      const fNorm = normalizeFeatureTag(rep.featureTag);
      const list = primaryReplacesByFeat.get(fNorm) ?? [];
      list.push(arch);
      primaryReplacesByFeat.set(fNorm, list);
    }
    for (const alt of arch.rule.alters) {
      const fNorm = normalizeFeatureTag(alt.featureTag);
      const list = primaryAltersByFeat.get(fNorm) ?? [];
      list.push({ arch, ...(alt.delayToLevel !== undefined ? { delayToLevel: alt.delayToLevel } : {}) });
      primaryAltersByFeat.set(fNorm, list);
    }
  }

  // 1. Place base class features with diff status
  const processedBaseTags = new Set<string>();
  for (const feat of primaryClass.baseFeatures) {
    const fNorm = normalizeFeatureTag(feat.featureTag);
    processedBaseTags.add(fNorm);
    const fClass = feat.featureTag.startsWith("class_feature:")
      ? normalizeClassTag(feat.featureTag.split(":")[1] ?? primaryClass.tag)
      : primaryNorm;

    const replacers = primaryReplacesByFeat.get(fNorm) ?? [];
    const alterers = primaryAltersByFeat.get(fNorm) ?? [];
    const isConflict =
      conflictFeatureKeys.has(`${fClass}::${fNorm}`) ||
      replacers.length + alterers.length > 1;

    if (isConflict) {
      const names = [
        ...replacers.map((a) => a.name),
        ...alterers.map((a) => a.arch.name),
      ].filter((v, idx, arr) => arr.indexOf(v) === idx);
      pushEntry(feat.minLevel, {
        level: feat.minLevel,
        baseClassTag: fClass,
        featureTag: feat.featureTag,
        label: feat.name,
        status: "conflict",
        statusClass: "is-conflict",
        statusLabel: "Conflict",
        sourceArchetypeName: names.join(" & "),
        delayedFromLevel: null,
        delayedToLevel: null,
        detail: `Blocked: ${names.join(" and ")} overlap on ${feat.name}`,
        unlockedAtCurrentLevel: feat.minLevel <= primaryLevel,
      });
      continue;
    }

    if (replacers.length === 1) {
      const arch = replacers[0]!;
      pushEntry(feat.minLevel, {
        level: feat.minLevel,
        baseClassTag: fClass,
        featureTag: feat.featureTag,
        label: feat.name,
        status: "replaced",
        statusClass: "is-replaced",
        statusLabel: "Replaced",
        sourceArchetypeName: arch.name,
        delayedFromLevel: null,
        delayedToLevel: null,
        detail: `Replaced by ${arch.name}`,
        unlockedAtCurrentLevel: feat.minLevel <= primaryLevel,
      });
      continue;
    }

    if (alterers.length === 1) {
      const alt = alterers[0]!;
      if (alt.delayToLevel !== undefined && alt.delayToLevel > feat.minLevel) {
        // Original slot: delayed marker
        pushEntry(feat.minLevel, {
          level: feat.minLevel,
          baseClassTag: fClass,
          featureTag: feat.featureTag,
          label: feat.name,
          status: "altered",
          statusClass: "is-altered",
          statusLabel: `Delayed → L${alt.delayToLevel}`,
          sourceArchetypeName: alt.arch.name,
          delayedFromLevel: feat.minLevel,
          delayedToLevel: alt.delayToLevel,
          detail: `Delayed from Level ${feat.minLevel} to Level ${alt.delayToLevel} by ${alt.arch.name}`,
          unlockedAtCurrentLevel: false,
        });
        // New unlock slot: altered unlock
        pushEntry(alt.delayToLevel, {
          level: alt.delayToLevel,
          baseClassTag: fClass,
          featureTag: feat.featureTag,
          label: feat.name,
          status: "altered",
          statusClass: "is-altered",
          statusLabel: `Altered (from L${feat.minLevel})`,
          sourceArchetypeName: alt.arch.name,
          delayedFromLevel: feat.minLevel,
          delayedToLevel: alt.delayToLevel,
          detail: `Unlocks at Level ${alt.delayToLevel} (delayed from Level ${feat.minLevel} by ${alt.arch.name})`,
          unlockedAtCurrentLevel: alt.delayToLevel <= primaryLevel,
        });
      } else {
        pushEntry(feat.minLevel, {
          level: feat.minLevel,
          baseClassTag: fClass,
          featureTag: feat.featureTag,
          label: feat.name,
          status: "altered",
          statusClass: "is-altered",
          statusLabel: "Altered",
          sourceArchetypeName: alt.arch.name,
          delayedFromLevel: null,
          delayedToLevel: null,
          detail: `Altered by ${alt.arch.name}`,
          unlockedAtCurrentLevel: feat.minLevel <= primaryLevel,
        });
      }
      continue;
    }

    pushEntry(feat.minLevel, {
      level: feat.minLevel,
      baseClassTag: fClass,
      featureTag: feat.featureTag,
      label: feat.name,
      status: "base",
      statusClass: "is-base",
      statusLabel: "Base",
      sourceArchetypeName: null,
      delayedFromLevel: null,
      delayedToLevel: null,
      detail: null,
      unlockedAtCurrentLevel: feat.minLevel <= primaryLevel,
    });
  }

  // 2. Surface any conflict/replaced/altered feature tags not in primaryClass.baseFeatures (safety net)
  const extraTouched = new Set<string>([
    ...primaryReplacesByFeat.keys(),
    ...primaryAltersByFeat.keys(),
  ]);
  for (const fNorm of extraTouched) {
    if (processedBaseTags.has(fNorm)) continue;
    const replacers = primaryReplacesByFeat.get(fNorm) ?? [];
    const alterers = primaryAltersByFeat.get(fNorm) ?? [];
    const label = featureNameMap.get(fNorm) ?? humanizeSlug(fNorm);
    const isConflict = replacers.length + alterers.length > 1;
    if (isConflict) {
      const names = [...replacers.map((a) => a.name), ...alterers.map((a) => a.arch.name)];
      pushEntry(1, {
        level: 1,
        baseClassTag: primaryNorm,
        featureTag: fNorm,
        label,
        status: "conflict",
        statusClass: "is-conflict",
        statusLabel: "Conflict",
        sourceArchetypeName: names.join(" & "),
        delayedFromLevel: null,
        delayedToLevel: null,
        detail: `Blocked: ${names.join(" and ")} overlap on ${label}`,
        unlockedAtCurrentLevel: true,
      });
    } else if (replacers.length === 1) {
      pushEntry(1, {
        level: 1,
        baseClassTag: primaryNorm,
        featureTag: fNorm,
        label,
        status: "replaced",
        statusClass: "is-replaced",
        statusLabel: "Replaced",
        sourceArchetypeName: replacers[0]!.name,
        delayedFromLevel: null,
        delayedToLevel: null,
        detail: `Replaced by ${replacers[0]!.name}`,
        unlockedAtCurrentLevel: true,
      });
    } else if (alterers.length === 1) {
      const targetLvl = alterers[0]!.delayToLevel ?? 1;
      pushEntry(targetLvl, {
        level: targetLvl,
        baseClassTag: primaryNorm,
        featureTag: fNorm,
        label,
        status: "altered",
        statusClass: "is-altered",
        statusLabel: "Altered",
        sourceArchetypeName: alterers[0]!.arch.name,
        delayedFromLevel: null,
        delayedToLevel: alterers[0]!.delayToLevel ?? null,
        detail: `Altered by ${alterers[0]!.arch.name}`,
        unlockedAtCurrentLevel: targetLvl <= primaryLevel,
      });
    }
  }

  // 3. Place archetype-added features
  for (const arch of primaryActiveEntries) {
    for (const added of arch.rule.adds) {
      pushEntry(added.level, {
        level: added.level,
        baseClassTag: normalizeClassTag(arch.baseClassTag),
        featureTag: added.featureTag,
        label: humanizeSlug(added.featureTag),
        status: "added",
        statusClass: "is-added",
        statusLabel: "Added",
        sourceArchetypeName: arch.name,
        delayedFromLevel: null,
        delayedToLevel: null,
        detail: `Added by ${arch.name}`,
        unlockedAtCurrentLevel: added.level <= primaryLevel,
      });
    }
  }

  // Order entries within each level deterministically: conflict -> added -> altered -> base -> replaced
  const statusOrder: Record<ArchetypeTimelineStatus, number> = {
    conflict: 0,
    added: 1,
    altered: 2,
    base: 3,
    replaced: 4,
  };

  const timeline: ArchetypeTimelineLevelRow[] = [];
  for (let lv = 1; lv <= 20; lv += 1) {
    const entries = [...(entriesByLevel.get(lv) ?? [])].sort((a, b) => {
      const diff = statusOrder[a.status] - statusOrder[b.status];
      return diff !== 0 ? diff : a.label.localeCompare(b.label);
    });
    timeline.push({
      level: lv,
      unlockedAtCurrentLevel: lv <= primaryLevel,
      isCurrentLevel: lv === primaryLevel,
      entries,
      hasEntries: entries.length > 0,
      hasConflict: entries.some((e) => e.status === "conflict"),
    });
  }

  const primaryDiff: ArchetypeDiffMatrixView = {
    baseClassTag: primaryClass.tag,
    baseClassName: primaryClass.name,
    currentClassLevel: primaryLevel,
    availableArchetypes,
    hasAvailableArchetypes: availableArchetypes.length > 0,
    activeArchetypes: primaryActiveEntries,
    conflicts: allConflicts,
    hasConflicts: allConflicts.length > 0,
    delayedFeatures: allDelayed,
    replacedFeatures: allReplaced,
    timeline,
    nonEmptyTimeline: timeline.filter((row) => row.hasEntries),
  };

  return {
    primaryDiff,
    allActiveArchetypes,
    allConflicts,
    allDelayed,
    allReplaced,
    baseFeatureUnlocks,
    baseFeatureDescriptors,
    castingAbilityOverrides,
    babRateOverrides,
    hdOverrides,
    skillsPerLevelDeltaOverrides,
    classSkillsAddOverrides,
    classSkillsRemoveOverrides,
    alignmentAllowedOverrides,
  };
}

interface BuilderDerivedMechanics {
  readonly level: number;
  readonly bab: number;
  readonly preAbpAbilities: Readonly<Record<AbilityKey, number>>;
  readonly abilities: Readonly<Record<AbilityKey, number>>;
  readonly abilityMods: Readonly<Record<AbilityKey, number>>;
  readonly racialMods: Readonly<Record<AbilityKey, number>>;
  readonly abpAbilityBonuses: Readonly<Record<AbilityKey, number>>;
  readonly abpConfig: AbpRulesConfig;
  readonly abpProfile: AbpResolvedProfile | null;
  readonly abpIntBonusRanksTotal: number;
  readonly baseSaves: Readonly<Record<SaveKey, number>>;
  readonly saves: Readonly<Record<SaveKey, number>>;
  readonly hpMax: number;
  readonly ac: { readonly normal: number; readonly touch: number; readonly flatFooted: number };
  readonly initiative: number;
  readonly attackBonus: number;
  readonly edv: number;
  readonly spellDc: number | null;
  readonly maxSpellLevelByTradition: Readonly<{
    readonly arcane: number;
    readonly divine: number;
    readonly psychic: number;
  }>;
  readonly maxExtractLevel: number;
  readonly maxTrueCasterLevel: number;
  readonly hasAlchemistExtracts: boolean;
  readonly primaryCastingAbility: AbilityKey | null;
  readonly primaryCastingTradition: "arcane" | "divine" | "psychic" | "extracts" | null;
  readonly prestigeCastingAdvancementByClass: ReadonlyMap<string, number>;
  readonly role: BenchpressingRole;
  readonly isTouchAttacker: boolean;
  readonly featSlotsTotal: number;
  readonly skillRanksTotal: number;
  readonly actorPrereqState: ActorPrerequisiteState;
  readonly activeFeatureTags: ReadonlySet<string>;
  readonly activeFeatureLabels: readonly string[];
  readonly eitrCapabilities: EitrActorCapabilities;
  readonly baseBab: number;
  readonly baseSneakAttackDice: number;
  readonly baseCastingClasses: readonly CastingClassDescriptor[];
  readonly fractionalBaseSummary: FractionalBaseBonusesResult;
}

const RANGED_WEAPON_GROUPS = new Set<string>(["bows", "crossbows", "thrown"]);
const RANGED_WEAPON_SLUGS = new Set<string>([
  "longbow",
  "composite_longbow",
  "shortbow",
  "composite_shortbow",
  "light_crossbow",
  "heavy_crossbow",
  "hand_crossbow",
  "repeating_light_crossbow",
  "repeating_heavy_crossbow",
  "sling",
  "dart",
  "javelin",
  "shuriken",
  "chakram",
  "starknife",
  "throwing_axe",
  "dagger",
]);

/**
 * Ruleset-aware auto-granted proficiencies & feats helper shared by Builder & Spotlight.
 * Under `eitr_2021`, replaces removed 1PP auto-grants (`improved_unarmed_strike`, `weapon_finesse`)
 * with EitR replacements (`unarmed_combatant`, `deft_maneuvers`).
 */
export function computeRulesetAutoGrantedProficienciesAndFeats(
  classLevels: Readonly<Record<string, number>>,
  archetypeIds: readonly string[],
  rulesetVariant: RulesetVariant = "paizo_1pp",
): ReturnType<typeof computeAutoGrantedProficienciesAndFeats> {
  const base = computeAutoGrantedProficienciesAndFeats(classLevels, archetypeIds);
  if (rulesetVariant !== "eitr_2021") {
    return base;
  }
  const adapted = new Set<string>();
  for (const af of base.autoFeats) {
    const norm = normalizeFeatId(af);
    if (norm === "feat:improved_unarmed_strike") {
      adapted.add("feat:unarmed_combatant");
    } else if (norm === "feat:weapon_finesse") {
      adapted.add("feat:deft_maneuvers");
    } else if (!isEitrRemovedFeat(norm)) {
      adapted.add(norm);
    }
  }
  return {
    proficiencies: base.proficiencies,
    autoFeats: adapted,
  };
}

function getReplacedBaseRacialTraits(
  state: CharacterBuilderState,
  race: BuilderRaceDefinition,
  index: CompiledRuleIndex,
): ReadonlySet<string> {
  const selectedIds = state.selectedAlternateRacialTraitIds ?? [];
  if (selectedIds.length === 0) return new Set<string>();
  const allRaceArts = index.getCompiledRacialTraitsForRace(race.slug);
  const byId = new Map(allRaceArts.map((rt) => [rt.traitId.toLowerCase(), rt]));
  const allRacial = index.getAllCompiledRacialTraits();
  const resolved: RacialTraitRuleLike[] = [];
  for (const rawId of selectedIds) {
    const low = rawId.trim().toLowerCase();
    if (!low) continue;
    const hit = byId.get(low) ?? allRacial.find((rt) => rt.traitId.toLowerCase() === low);
    if (hit) resolved.push(hit);
  }
  if (resolved.length === 0) return new Set<string>();
  const res = evaluateAlternateRacialTraits({
    raceSlug: race.slug,
    baseRacialTraits: race.baseTraits,
    selectedArts: resolved,
  });
  const replaced = new Set<string>();
  for (const t of res.replacedBaseTraits) {
    replaced.add(t.trim().toLowerCase().replaceAll(/[\s_-]+/g, " "));
  }
  return replaced;
}

function computePrestigeAdvancementMap(
  prestigeLevelsMap: Readonly<Record<string, number>>,
  prestigeTargets: Readonly<Record<string, string>>,
  favoredPrestigeId: string | null,
  prestigiousSpellcasterCount: number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [pId, pLvl] of Object.entries(prestigeLevelsMap)) {
    const spec = PRESTIGE_CLASS_CATALOG[pId];
    if (!spec || pLvl <= 0 || spec.castingMode === "none") continue;
    const baseAdv = spec.castingAdvancementLevels.filter((lv) => lv <= pLvl).length;
    const deadTaken = spec.deadLevels.filter((lv) => lv <= pLvl).length;
    const recovered = favoredPrestigeId === pId ? Math.min(deadTaken, prestigiousSpellcasterCount) : 0;
    const totalAdv = baseAdv + recovered;
    if (totalAdv <= 0) continue;
    const targets = parsePrestigeTargets(prestigeTargets[pId] ?? "");
    for (const t of targets) {
      const normT = normalizeClassTag(t);
      if (normT) {
        out.set(normT, (out.get(normT) ?? 0) + totalAdv);
      }
    }
  }
  return out;
}

function computeTotalPrestigeLevel(prestigeClassLevels: Readonly<Record<string, number>> | undefined): number {
  if (!prestigeClassLevels) return 0;
  let total = 0;
  for (const [rawId, rawLvl] of Object.entries(prestigeClassLevels)) {
    const id = normalizePrestigeClassId(rawId);
    if (!id || !Number.isFinite(rawLvl) || rawLvl <= 0) continue;
    const spec = PRESTIGE_CLASS_CATALOG[id]!;
    total += Math.min(spec.maxLevels, Math.trunc(rawLvl));
  }
  return total;
}

function parsePrestigeTargets(raw: string | undefined): string[] {
  if (!raw || typeof raw !== "string") return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const norm = normalizeClassTag(part);
    if (norm) out.push(norm);
  }
  return out;
}

function sanitizePrestigeClassLevels(
  raw: Readonly<Record<string, number>> | undefined,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [rawId, rawLvl] of Object.entries(raw)) {
    const id = normalizePrestigeClassId(rawId);
    if (!id) continue;
    const spec = PRESTIGE_CLASS_CATALOG[id]!;
    if (!Number.isFinite(rawLvl) || rawLvl <= 0) continue;
    out[id] = clampInt(rawLvl, 1, spec.maxLevels);
  }
  return out;
}

function sanitizePrestigeCastingTargets(
  raw: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [rawId, rawTarget] of Object.entries(raw)) {
    const id = normalizePrestigeClassId(rawId);
    if (!id || typeof rawTarget !== "string") continue;
    const parts = parsePrestigeTargets(rawTarget);
    if (parts.length > 0) {
      out[id] = parts.join(",");
    }
  }
  return out;
}

function formatPrestigePrereqsSummary(spec: PrestigeClassSpec): string {
  const parts: string[] = [];
  const p = spec.prereqs;
  if (p.minBab !== undefined) parts.push(`BAB +${p.minBab}`);
  if (p.alignmentConstraint) parts.push(p.alignmentConstraint.replace(/_/g, " "));
  if (p.minArcaneSpellLevel !== undefined) parts.push(`Arcane L${p.minArcaneSpellLevel}`);
  if (p.minDivineSpellLevel !== undefined) parts.push(`Divine L${p.minDivineSpellLevel}`);
  if (p.minAnySpellLevel !== undefined) parts.push(`Spell L${p.minAnySpellLevel}`);
  if (p.requiresSpontaneousArcane) parts.push("Spontaneous arcane");
  if (p.minSneakAttackDice !== undefined) parts.push(`Sneak Attack +${p.minSneakAttackDice}d6`);
  if (p.requiredFeats && p.requiredFeats.length > 0) {
    parts.push(`Feats: ${p.requiredFeats.map((f) => humanizeSlug(f)).join(", ")}`);
  }
  if (p.skillRanks) {
    const skParts = Object.entries(p.skillRanks).map(([k, v]) => `${humanizeSlug(k)} ${v}`);
    if (skParts.length > 0) parts.push(`Skills: ${skParts.join(", ")}`);
  }
  return parts.length > 0 ? parts.join(" · ") : "No entry prerequisites listed";
}

function formatSpellLevelLabel(level: number): string {
  return level <= 0 ? "none" : `${formatOrdinal(level)}-level`;
}

function formatPrestigeIssueCode(code: string): string {
  const trimmed = code.trim();
  let match: RegExpMatchArray | null;

  if ((match = trimmed.match(/^(arcane|divine)_spell_level_below_min:(-?\d+)<(-?\d+)$/))) {
    const [, tradition, actualRaw, minRaw] = match;
    return `Requires ${formatOrdinal(Number(minRaw))}-level ${tradition} spells (current: ${formatSpellLevelLabel(Number(actualRaw))})`;
  }
  if ((match = trimmed.match(/^spell_level_below_min:(-?\d+)<(-?\d+)$/))) {
    const [, actualRaw, minRaw] = match;
    return `Requires ${formatOrdinal(Number(minRaw))}-level spells (current: ${formatSpellLevelLabel(Number(actualRaw))})`;
  }
  if ((match = trimmed.match(/^bab_below_min:(-?\d+)<(-?\d+)$/))) {
    const [, actualRaw, minRaw] = match;
    return `Requires BAB +${minRaw} (current: +${actualRaw})`;
  }
  if ((match = trimmed.match(/^alignment_fails:([^:]+):(.+)$/))) {
    const [, currentAlign, constraint] = match;
    return `Requires ${constraint!.replace(/_/g, " ")} alignment (current: ${currentAlign!.toUpperCase()})`;
  }
  if ((match = trimmed.match(/^missing_feat:(.+)$/))) {
    return `Requires feat: ${humanizeSlug(match[1]!)}`;
  }
  if ((match = trimmed.match(/^missing_knowledge_skill_ranks:([^:]+):(\d+)$/))) {
    const [, slot, minRanks] = match;
    const label = slot === "knowledge_any_2" ? "a second Knowledge skill" : "a Knowledge skill";
    return `Requires ${minRanks} ranks in ${label}`;
  }
  if ((match = trimmed.match(/^skill_below_min:([^:]+):(-?\d+)<(-?\d+)$/))) {
    const [, skill, actualRaw, minRaw] = match;
    return `Requires ${minRaw} ranks in ${humanizeSlug(skill!)} (current: ${actualRaw})`;
  }
  if (trimmed === "requires_spontaneous_arcane_casting") {
    return "Requires spontaneous arcane spellcasting";
  }
  if ((match = trimmed.match(/^sneak_attack_below_min:(-?\d+)<(-?\d+)$/))) {
    const [, actualRaw, minRaw] = match;
    const actual = Number(actualRaw);
    const currentLabel = actual <= 0 ? "none" : `+${actual}d6`;
    return `Requires Sneak Attack +${minRaw}d6 (current: ${currentLabel})`;
  }
  if ((match = trimmed.match(/^invalid_prestige_level:(-?\d+)$/))) {
    return `Prestige class level must be between 1 and 10 (current: ${match[1]})`;
  }
  if ((match = trimmed.match(/^unknown_prestige_class:(.+)$/))) {
    return `Unknown prestige class: ${humanizeSlug(match[1]!)}`;
  }
  if ((match = trimmed.match(/^single_target_prestige_requires_exactly_1_class:got_(\d+)$/))) {
    const count = Number(match[1]);
    return count === 0
      ? "Select 1 base spellcasting class to advance"
      : `Select exactly 1 base spellcasting class to advance (selected: ${count})`;
  }
  if ((match = trimmed.match(/^dual_prestige_requires_1_arcane_and_1_divine:got_(\d+)a_(\d+)d$/))) {
    return `Select 1 arcane and 1 divine spellcasting class (selected: ${match[1]} arcane, ${match[2]} divine)`;
  }
  if ((match = trimmed.match(/^dual_prestige_requires_1_arcane_and_1_divine:got_(\d+)$/))) {
    const count = Number(match[1]);
    return count === 0
      ? "Select 2 distinct spellcasting classes (1 arcane and 1 divine)"
      : `Select 2 distinct spellcasting classes: 1 arcane and 1 divine (selected: ${count})`;
  }
  if (trimmed === "duplicate_bound_target_class") {
    return "Select distinct spellcasting classes";
  }
  if ((match = trimmed.match(/^invalid_target_class:(.+)$/))) {
    return `Invalid casting target class: ${match[1]}`;
  }
  if ((match = trimmed.match(/^non_casting_prestige_cannot_advance:(.+)$/))) {
    return "This prestige class does not advance spellcasting";
  }
  if ((match = trimmed.match(/^bound_target_not_owned_casting_class:(.+)$/))) {
    return `Selected casting target is not an active spellcasting class: ${humanizeSlug(match[1]!)}`;
  }
  if ((match = trimmed.match(/^dual_prestige_rejects_tradition:([^:]+):(.+)$/))) {
    return `${humanizeSlug(match[1]!)} (${match[2]}) cannot be advanced by this prestige class`;
  }
  if ((match = trimmed.match(/^prestige_requires_(arcane|divine)_target:([^:]+):(.+)$/))) {
    const [, required, slug, actualTradition] = match;
    return `Select ${required === "arcane" ? "an arcane" : "a divine"} spellcasting class (${humanizeSlug(slug!)} is ${actualTradition})`;
  }
  if ((match = trimmed.match(/^negative_prestigious_spellcaster_count:(-?\d+)$/))) {
    return "Prestigious Spellcaster count cannot be negative";
  }
  if ((match = trimmed.match(/^prestigious_spellcaster_invalid_for_non_caster:(.+)$/))) {
    return "Prestigious Spellcaster requires a spellcasting prestige class";
  }
  if ((match = trimmed.match(/^prestigious_spellcaster_requires_matching_favored_prestige_class:.+$/))) {
    return "Prestigious Spellcaster requires Favored Prestige Class to match this class";
  }
  if ((match = trimmed.match(/^prestigious_spellcaster_exceeds_dead_levels:(-?\d+)>(-?\d+)$/))) {
    return `Prestigious Spellcaster count (${match[1]}) exceeds dead spellcasting levels taken (${match[2]})`;
  }
  return trimmed;
}

export function formatPrestigeReasonForDisplay(reason: string): string {
  const trimmed = reason.trim();
  const wrapped = trimmed.match(/^(.+?) (?:prerequisite not met|casting target issue): (.+)$/);
  if (wrapped) {
    const className = wrapped[1]!;
    const rawCode = wrapped[2]!;
    return `${className} — ${formatPrestigeIssueCode(rawCode)}`;
  }
  return formatPrestigeIssueCode(trimmed);
}

function buildPrestigeAdvancementSummary(spec: PrestigeClassSpec, totalAdv: number, takenLvl: number): string {
  if (spec.castingMode === "none") return "No spellcasting advancement";
  const modeLabel =
    spec.castingMode === "dual_arcane_divine"
      ? "Arcane + Divine"
      : spec.castingMode === "any_single"
        ? "Any 1 class"
        : spec.castingMode === "arcane"
          ? "Arcane"
          : "Divine";
  if (takenLvl <= 0) {
    return `${modeLabel} (${spec.castingAdvancementLevels.length}/10 levels)`;
  }
  return `${modeLabel}: +${totalAdv} CL (${takenLvl} lvl)`;
}

const MENTAL_ABILITY_KEYS: readonly AbilityKey[] = Object.freeze(["int", "wis", "cha"]);
const PHYSICAL_ABILITY_KEYS: readonly AbilityKey[] = Object.freeze(["str", "dex", "con"]);
const LEGENDARY_GIFT_ORDER: readonly AbpLegendaryGiftId[] = Object.freeze([
  "legendary_ability",
  "legendary_armor",
  "legendary_weapon",
  "legendary_shieldmaster",
  "legendary_twin_weapons",
  "legendary_body",
  "legendary_body_2",
  "legendary_mind",
  "legendary_mind_2",
]);

function sanitizeAbpSelections(raw?: ActorAbpSelections | null): ActorAbpSelections {
  if (!raw || typeof raw !== "object") {
    return DEFAULT_ACTOR_ABP_SELECTIONS;
  }
  const mentalProwess = Array.isArray(raw.mentalProwess)
    ? raw.mentalProwess.filter((ab): ab is AbilityKey => ABILITY_KEYS.includes(ab))
    : [];
  const physicalProwess = Array.isArray(raw.physicalProwess)
    ? raw.physicalProwess.filter((ab): ab is AbilityKey => ABILITY_KEYS.includes(ab))
    : [];
  let unifiedProwess: Partial<Record<AbilityKey, number>> | undefined;
  if (raw.unifiedProwess && typeof raw.unifiedProwess === "object") {
    const cleaned: Partial<Record<AbilityKey, number>> = {};
    for (const ab of ABILITY_KEYS) {
      const v = raw.unifiedProwess[ab];
      if (typeof v === "number" && Number.isFinite(v) && v !== 0) {
        cleaned[ab] = Math.trunc(v);
      }
    }
    if (Object.keys(cleaned).length > 0) {
      unifiedProwess = cleaned;
    }
  }
  const intProwessSkills = Array.isArray(raw.intProwessSkills)
    ? raw.intProwessSkills
        .map((s) => String(s ?? "").trim())
        .filter((s) => s.length > 0)
    : [];
  const legendaryGifts: AbpLegendaryGiftPick[] = Array.isArray(raw.legendaryGifts)
    ? raw.legendaryGifts
        .filter((g): g is AbpLegendaryGiftPick => Boolean(g && typeof g === "object" && typeof g.giftId === "string"))
        .map((g) => ({
          giftId: g.giftId,
          ...(g.target && ABILITY_KEYS.includes(g.target) ? { target: g.target } : {}),
        }))
    : [];
  const armorAttunement = raw.armorAttunement
    ? {
        mode: raw.armorAttunement.mode === "split" ? ("split" as const) : ("single" as const),
        primaryItemId: raw.armorAttunement.primaryItemId ?? null,
        secondaryItemId: raw.armorAttunement.secondaryItemId ?? null,
        attuneClothing: raw.armorAttunement.attuneClothing === true,
      }
    : DEFAULT_ACTOR_ABP_SELECTIONS.armorAttunement;
  const weaponAttunement = raw.weaponAttunement
    ? {
        mode: raw.weaponAttunement.mode === "split" ? ("split" as const) : ("single" as const),
        primaryItemId: raw.weaponAttunement.primaryItemId ?? null,
        secondaryItemId: raw.weaponAttunement.secondaryItemId ?? null,
        weaponTypeGroup: raw.weaponAttunement.weaponTypeGroup ?? null,
        naturalTypes: Array.isArray(raw.weaponAttunement.naturalTypes)
          ? raw.weaponAttunement.naturalTypes.map((n) => String(n ?? "").trim()).filter(Boolean)
          : [],
      }
    : DEFAULT_ACTOR_ABP_SELECTIONS.weaponAttunement;

  return {
    mentalProwess,
    physicalProwess,
    ...(unifiedProwess ? { unifiedProwess } : {}),
    intProwessSkills,
    armorAttunement,
    weaponAttunement,
    legendaryGifts,
    pendingAttunement: raw.pendingAttunement ?? null,
  };
}

function buildBuilderAbpView(
  derived: BuilderDerivedMechanics,
  state: CharacterBuilderState,
): BuilderAbpView | null {
  const profile = derived.abpProfile;
  if (!profile || !profile.enabled) return null;

  const config = derived.abpConfig;
  const row = profile.tableRow;
  const isUnified = config.tweaks.prowessAllocationMode === "unified_flexible_pool";
  const mentalUsed = Math.max(0, row.mentalProwessSlots - profile.unspentSlots.mentalProwess);
  const physicalUsed = Math.max(0, row.physicalProwessSlots - profile.unspentSlots.physicalProwess);
  const unifiedTotalSlots = row.mentalProwessSlots + row.physicalProwessSlots;
  const unifiedCap = Math.max(row.mentalProwessCap, row.physicalProwessCap);
  const unifiedUsed = Math.max(0, unifiedTotalSlots - profile.unspentSlots.unifiedProwess);

  const showMentalProwessPicker = !isUnified && row.mentalProwessSlots > 0;
  const showPhysicalProwessPicker = !isUnified && row.physicalProwessSlots > 0;
  const showProwessPicker = isUnified
    ? unifiedTotalSlots > 0
    : showMentalProwessPicker || showPhysicalProwessPicker;

  const mentalProwessOptions: BuilderAbpProwessAbilityOption[] = MENTAL_ABILITY_KEYS.map((key) => {
    const bonus = profile.prowessBonuses[key];
    return {
      key,
      shortLabel: key.toUpperCase(),
      label: ABILITY_LABELS[key],
      bonus,
      cap: row.mentalProwessCap,
      canAdd: profile.unspentSlots.mentalProwess > 0 && bonus + 2 <= row.mentalProwessCap,
      canRemove: bonus >= 2,
    };
  });

  const physicalProwessOptions: BuilderAbpProwessAbilityOption[] = PHYSICAL_ABILITY_KEYS.map((key) => {
    const bonus = profile.prowessBonuses[key];
    return {
      key,
      shortLabel: key.toUpperCase(),
      label: ABILITY_LABELS[key],
      bonus,
      cap: row.physicalProwessCap,
      canAdd: profile.unspentSlots.physicalProwess > 0 && bonus + 2 <= row.physicalProwessCap,
      canRemove: bonus >= 2,
    };
  });

  const unifiedProwessOptions: BuilderAbpProwessAbilityOption[] = ABILITY_KEYS.map((key) => {
    const bonus = profile.prowessBonuses[key];
    return {
      key,
      shortLabel: key.toUpperCase(),
      label: ABILITY_LABELS[key],
      bonus,
      cap: unifiedCap,
      canAdd: profile.unspentSlots.unifiedProwess > 0 && bonus + 2 <= unifiedCap,
      canRemove: bonus >= 2,
    };
  });

  const intSlotsTotal = Math.floor(profile.prowessBonuses.int / 2);
  const showIntProwessSkillPicker =
    config.tweaks.intProwessSkillRanks === "headband_tied_skills" && intSlotsTotal > 0;

  // Legendary Gifts picker ONLY when effective level >= 19
  const showLegendaryGiftsPicker =
    profile.effectiveLevel >= 19 && row.legendaryGiftsTotal > 0;
  const legendaryGiftsSpent = Math.max(0, row.legendaryGiftsTotal - profile.unspentSlots.legendaryGifts);
  const activeGiftCounts = new Map<AbpLegendaryGiftId, number>();
  for (const g of profile.activeLegendaryGifts) {
    activeGiftCounts.set(g.giftId, (activeGiftCounts.get(g.giftId) ?? 0) + 1);
  }
  const legendaryGiftOptions: BuilderAbpLegendaryGiftOption[] = LEGENDARY_GIFT_ORDER.map((giftId) => {
    const def = ABP_LEGENDARY_GIFTS[giftId];
    const selectedCount = activeGiftCounts.get(giftId) ?? 0;
    const prerequisiteMet = !def.prerequisiteGiftId || (activeGiftCounts.get(def.prerequisiteGiftId) ?? 0) > 0;
    const affordable = profile.unspentSlots.legendaryGifts >= def.cost;
    const withinCap = def.repeatable || selectedCount === 0;
    return {
      giftId,
      name: def.name,
      cost: def.cost,
      repeatable: def.repeatable,
      requiresTargetAbility: def.requiresTargetAbility,
      selectedCount,
      prerequisiteMet,
      affordable,
      selectable: showLegendaryGiftsPicker && prerequisiteMet && affordable && withinCap,
      immunitiesLabel: def.grantsImmunities.length > 0 ? def.grantsImmunities.join(", ") : null,
    };
  });

  const wblGp = computeAbpWblGp(derived.level, config);
  const clampedWblLvl = clampInt(derived.level, 1, 20);
  const wblCrbGp = CRB_WBL_GP_BY_LEVEL[clampedWblLvl] ?? 0;
  const wblPct =
    config.mode === "no_magic_items"
      ? 0
      : config.tweaks.specialAbilityTaxMode === "no_weapon_armor_abp"
        ? 75
        : 50;
  const wblFormatted = `${wblGp.toLocaleString("en-US")} gp`;
  const wblLabel =
    config.mode === "no_magic_items"
      ? "0% ABP WBL (No Magic Items)"
      : config.tweaks.specialAbilityTaxMode === "no_weapon_armor_abp"
        ? "75% ABP WBL (Big Four Only)"
        : "50% ABP WBL (Standard)";

  const selections = state.abpSelections ?? DEFAULT_ACTOR_ABP_SELECTIONS;
  const canResetSelections =
    config.tweaks.prowessRetrainingPolicy !== "raw_locked"
    && (
      (selections.mentalProwess?.length ?? 0) > 0
      || (selections.physicalProwess?.length ?? 0) > 0
      || Object.keys(selections.unifiedProwess ?? {}).length > 0
      || (selections.intProwessSkills?.length ?? 0) > 0
      || (selections.legendaryGifts?.length ?? 0) > 0
    );

  return {
    enabled: true,
    mode: profile.mode,
    preset: profile.preset,
    effectiveLevel: profile.effectiveLevel,
    rawLevel: profile.rawLevel,
    profile,
    resistance: profile.resistance,
    deflection: profile.deflection,
    toughening: profile.toughening,
    weaponAttunementSingle: profile.weaponAttunement.singleBonus,
    weaponAttunementSplit: profile.weaponAttunement.splitBonus,
    armorAttunementSingle: profile.armorAttunement.singleBonus,
    armorAttunementSplit: profile.armorAttunement.splitBonus,
    prowessAllocationMode: config.tweaks.prowessAllocationMode,
    prowessTimingMode: config.tweaks.prowessTimingMode,
    isUnifiedProwessPool: isUnified,
    prowessRetrainingPolicy: config.tweaks.prowessRetrainingPolicy,
    canResetSelections,
    showProwessPicker,
    showMentalProwessPicker,
    showPhysicalProwessPicker,
    mentalProwessSlots: row.mentalProwessSlots,
    mentalProwessCap: row.mentalProwessCap,
    mentalProwessUsed: mentalUsed,
    mentalProwessRemaining: profile.unspentSlots.mentalProwess,
    physicalProwessSlots: row.physicalProwessSlots,
    physicalProwessCap: row.physicalProwessCap,
    physicalProwessUsed: physicalUsed,
    physicalProwessRemaining: profile.unspentSlots.physicalProwess,
    unifiedProwessSlots: unifiedTotalSlots,
    unifiedProwessCap: unifiedCap,
    unifiedProwessUsed: unifiedUsed,
    unifiedProwessRemaining: profile.unspentSlots.unifiedProwess,
    mentalProwessOptions,
    physicalProwessOptions,
    unifiedProwessOptions,
    intProwessSkillRanksMode: config.tweaks.intProwessSkillRanks,
    intProwessBonusRanksPerLevel: profile.intProwessBonusRanksPerLevel,
    intProwessBonusRanksTotal: derived.abpIntBonusRanksTotal,
    showIntProwessSkillPicker,
    intProwessTiedSkills: profile.intProwessTiedSkills,
    intProwessSkillSlotsTotal: intSlotsTotal,
    intProwessSkillSlotsRemaining: profile.unspentSlots.intProwessSkills,
    showLegendaryGiftsPicker,
    legendaryGiftsBudget: row.legendaryGiftsTotal,
    legendaryGiftsSpent,
    legendaryGiftsRemaining: profile.unspentSlots.legendaryGifts,
    legendaryGiftOptions,
    selectedLegendaryGifts: profile.activeLegendaryGifts,
    wblGp,
    wblCrbGp,
    wblPct,
    wblFormatted,
    wblLabel,
    validation: profile.validation,
    hasValidationErrors: !profile.validation.valid,
    original_book_verified: false,
  };
}

function computeDerivedMechanics(
  state: CharacterBuilderState,
  archInfo: ReturnType<typeof computeArchetypeDiffMatrix>,
  index: CompiledRuleIndex = getDefaultCompiledRuleIndex(),
): BuilderDerivedMechanics {
  const race = resolveRaceDef(state.raceId);
  const replacedBaseRacialTraits = getReplacedBaseRacialTraits(state, race, index);
  const {
    totals: preAbpAbilities,
    mods: preAbpAbilityMods,
    racial: racialMods,
  } = getEffectiveAbilities(state);
  const baseLevel = computeTotalCharacterLevel(state.classLevels);
  const prestigeLevelsMap = sanitizePrestigeClassLevels(state.prestigeClassLevels);
  const prestigeTargetsMap = sanitizePrestigeCastingTargets(state.prestigeCastingTargets);
  const favoredPrestigeId = state.favoredPrestigeClassId
    ? normalizePrestigeClassId(state.favoredPrestigeClassId)
    : null;
  const prestigiousSpellcasterCount =
    typeof state.prestigiousSpellcasterCount === "number" && Number.isFinite(state.prestigiousSpellcasterCount)
      ? Math.max(0, Math.floor(state.prestigiousSpellcasterCount))
      : 0;
  const prestigeCastingAdvancementByClass = computePrestigeAdvancementMap(
    prestigeLevelsMap,
    prestigeTargetsMap,
    favoredPrestigeId,
    prestigiousSpellcasterCount,
  );
  const prestigeLevelTotal = computeTotalPrestigeLevel(prestigeLevelsMap);
  const level = baseLevel + prestigeLevelTotal;
  const primaryClass = resolveClassDef(state.primaryClassTag);

  // Automatic Bonus Progression evaluation (strictly null/no-op when disabled)
  const abpConfig = normalizeAbpConfig(state.abpConfig);
  const abpProfile: AbpResolvedProfile | null =
    abpConfig.mode !== "disabled"
      ? evaluateAbpProfile(level, abpConfig, state.abpSelections, { actorKind: "pc" })
      : null;

  const abpAbilityBonuses: Record<AbilityKey, number> = {
    str: 0,
    dex: 0,
    con: 0,
    int: 0,
    wis: 0,
    cha: 0,
  };
  const abilities: Record<AbilityKey, number> = { ...preAbpAbilities };
  const abilityMods: Record<AbilityKey, number> = { ...preAbpAbilityMods };
  if (abpProfile?.enabled) {
    for (const key of ABILITY_KEYS) {
      const abpBonus = abpProfile.prowessBonuses[key] + abpProfile.inherentBonuses[key];
      abpAbilityBonuses[key] = abpBonus;
      if (abpBonus !== 0) {
        abilities[key] = preAbpAbilities[key] + abpBonus;
        abilityMods[key] = abilityMod(abilities[key]);
      }
    }
  }
  // Permanent Int mod for base skill ranks excludes Prowess enhancement (handled separately by intProwessSkillRanks)
  const skillBaseIntMod = abpProfile?.enabled
    ? abilityMod(preAbpAbilities.int + abpProfile.inherentBonuses.int)
    : abilityMods.int;

  let bab = 0;
  let baseFort = 0;
  let baseRef = 0;
  let baseWill = 0;
  let baseBabOnly = 0;
  let baseSneakAttackDice = 0;
  const baseCastingClasses: CastingClassDescriptor[] = [];
  const fractionalEntries: ClassProgressionEntry[] = [];
  let hpMax = 0;
  let skillRanksTotal = 0;
  const hasRaceBonusFeat = race.bonusFeatAtLevel1 && !replacedBaseRacialTraits.has("bonus feat");
  const hasRaceSkilled = race.bonusSkillRankPerLevel && !replacedBaseRacialTraits.has("skilled");
  let bonusFeatCount = hasRaceBonusFeat ? 1 : 0;

  let maxArcane = 0;
  let maxDivine = 0;
  let maxPsychic = 0;
  let maxExtractLevel = 0;
  let maxTrueCasterLevel = 0;
  let hasAlchemistExtracts = false;
  let bestSpellDc: number | null = null;
  let primaryCastingAbility: AbilityKey | null = null;
  let primaryCastingTradition: "arcane" | "divine" | "psychic" | "extracts" | null = null;

  const classEntries = Object.entries(state.classLevels).filter(([, lv]) => lv > 0);
  if (classEntries.length === 0) {
    classEntries.push([primaryClass.tag, 1]);
  }
  const startingClassNorm = normalizeClassTag(state.startingClassTag ?? classEntries[0]![0]);
  let appliedFirstLevelMaxHd = false;

  for (const [clsTag, clsLevelRaw] of classEntries) {
    const clsLevel = Math.max(1, Math.trunc(clsLevelRaw));
    const def = resolveClassDef(clsTag);
    const normCls = normalizeClassTag(def.tag);
    const vigSpec: VigilanteSpecialization = state.vigilanteSpecialization ?? "stalker";
    const baseDefBabRate =
      normCls === "vigilante" ? getVigilanteBabRate(vigSpec) : def.babRate;
    const effectiveBabRate = archInfo.babRateOverrides.get(normCls) ?? baseDefBabRate;
    const effectiveHd = archInfo.hdOverrides.get(normCls) ?? def.hd;
    const effectiveSkillsPerLevel = Math.max(
      1,
      def.skillsPerLevel + (archInfo.skillsPerLevelDeltaOverrides.get(normCls) ?? 0),
    );

    fractionalEntries.push({
      classSlug: def.tag,
      level: clsLevel,
      babRate: effectiveBabRate,
      fortRate: def.goodSaves.fort ? "good" : "poor",
      refRate: def.goodSaves.ref ? "good" : "poor",
      willRate: def.goodSaves.will ? "good" : "poor",
      ...(normCls === "vigilante" ? { vigilanteSpecialization: vigSpec } : {}),
    });
    const clsStdBab = computeClassBab(effectiveBabRate, clsLevel);
    baseBabOnly += clsStdBab;
    if (def.tag === "rogue" || def.tag === "unchained_rogue" || def.tag === "ninja") {
      baseSneakAttackDice += Math.ceil(clsLevel / 2);
    } else if (def.tag === "slayer") {
      baseSneakAttackDice += Math.floor(clsLevel / 3);
    }
    if (!state.useFractionalBaseBonuses) {
      bab += clsStdBab;
      baseFort += computeClassSave(def.goodSaves.fort, clsLevel);
      baseRef += computeClassSave(def.goodSaves.ref, clsLevel);
      baseWill += computeClassSave(def.goodSaves.will, clsLevel);
    }

    const avgPerLevel = Math.floor(effectiveHd / 2) + 1;
    const isStartingClass = !appliedFirstLevelMaxHd && normCls === startingClassNorm;
    if (isStartingClass) {
      // CRB pp. 17, 30: Level 1 maximizes HD; EVERY level grants at least 1 HP regardless of negative CON mod.
      hpMax +=
        Math.max(1, effectiveHd + abilityMods.con) +
        Math.max(0, clsLevel - 1) * Math.max(1, avgPerLevel + abilityMods.con);
      appliedFirstLevelMaxHd = true;
    } else {
      hpMax += clsLevel * Math.max(1, avgPerLevel + abilityMods.con);
    }

    const perLevelSkills = Math.max(1, effectiveSkillsPerLevel + skillBaseIntMod);
    skillRanksTotal += perLevelSkills * clsLevel;

    if (def.bonusFeatLevels) {
      const clsBonusFeatReplacements = archInfo.allReplaced.filter((r) => {
        if (normalizeClassTag(r.baseClassTag) !== normCls) return false;
        const normFeatTag = normalizeFeatureTag(r.featureTag);
        return normFeatTag.includes("bonus_feat") || normFeatTag.includes("bonus_feats");
      });

      const replacedFullBonusFeats = clsBonusFeatReplacements.some((r) => {
        const normArchId = r.archetypeId.toLowerCase().replaceAll("-", "_");
        if (normArchId.includes("pact_wizard")) return false;
        return !Array.isArray(r.atLevels) || r.atLevels.length === 0;
      });
      const replacedSpecificLevels = new Set<number>();
      for (const r of clsBonusFeatReplacements) {
        const normArchId = r.archetypeId.toLowerCase().replaceAll("-", "_");
        if (normArchId.includes("pact_wizard")) {
          // Pact Wizard replaces ONLY the 5th-level Wizard bonus feat (HHH p. 11).
          replacedSpecificLevels.add(5);
        } else if (Array.isArray(r.atLevels) && r.atLevels.length > 0) {
          for (const atLv of r.atLevels) replacedSpecificLevels.add(atLv);
        }
      }

      for (const lv of def.bonusFeatLevels) {
        if (lv > clsLevel) continue;
        if (replacedFullBonusFeats) continue;
        if (replacedSpecificLevels.has(lv)) continue;
        bonusFeatCount += 1;
      }
    }

    if (def.spellcasting) {
      const castAb =
        archInfo.castingAbilityOverrides.get(def.tag) ?? def.spellcasting.ability;
      const castScore = abilities[castAb];
      const baseMaxSl = computeMaxSpellLevelForClass(def.spellcasting, clsLevel, castScore);
      const prestigeAdv = prestigeCastingAdvancementByClass.get(normCls) ?? 0;
      const effectiveCastLevel = clsLevel + prestigeAdv;
      const advancedMaxSl = computeMaxSpellLevelForClass(def.spellcasting, effectiveCastLevel, castScore);
      if (def.spellcasting.tradition === "extracts") {
        // Paizo FAQ 2013: Alchemist/Investigator extracts NEVER count as arcane/divine/psychic spells!
        hasAlchemistExtracts = true;
        maxExtractLevel = Math.max(maxExtractLevel, baseMaxSl);
        if (!primaryCastingTradition) {
          primaryCastingTradition = "extracts";
          primaryCastingAbility = castAb;
        }
      } else {
        baseCastingClasses.push({
          classSlug: def.tag,
          tradition: def.spellcasting.tradition,
          baseLevels: clsLevel,
          maxSpellLevel: baseMaxSl,
          isSpontaneous: def.spellcasting.preparation === "spontaneous",
        });
        if (def.spellcasting.tradition === "arcane") maxArcane = Math.max(maxArcane, advancedMaxSl);
        else if (def.spellcasting.tradition === "divine") maxDivine = Math.max(maxDivine, advancedMaxSl);
        else if (def.spellcasting.tradition === "psychic") maxPsychic = Math.max(maxPsychic, advancedMaxSl);

        if (advancedMaxSl > 0) {
          maxTrueCasterLevel = Math.max(maxTrueCasterLevel, effectiveCastLevel);
          const dc = 10 + advancedMaxSl + abilityMods[castAb];
          if (bestSpellDc === null || dc > bestSpellDc) {
            bestSpellDc = dc;
          }
        }
        primaryCastingTradition = def.spellcasting.tradition;
        primaryCastingAbility = castAb;
      }
    }
  }

  // Fallback if startingClassTag wasn't found in classEntries (grant L1 max HD delta on first entry)
  if (!appliedFirstLevelMaxHd && classEntries.length > 0) {
    const firstDef = resolveClassDef(classEntries[0]![0]);
    const firstHd = archInfo.hdOverrides.get(normalizeClassTag(firstDef.tag)) ?? firstDef.hd;
    const firstAvg = Math.floor(firstHd / 2) + 1;
    hpMax += Math.max(1, firstHd + abilityMods.con) - Math.max(1, firstAvg + abilityMods.con);
  }

  // Include taken prestige classes in BAB, base saves, HP, skills, bonus feats, and fractional progression entries.
  const baseFracSummary = computeFractionalBaseBonuses(fractionalEntries);
  const effectiveBaseBab = state.useFractionalBaseBonuses ? baseFracSummary.fractionalBab : baseBabOnly;

  for (const [pId, pLvl] of Object.entries(prestigeLevelsMap)) {
    const spec = PRESTIGE_CLASS_CATALOG[pId];
    if (!spec || pLvl <= 0) continue;
    fractionalEntries.push({
      classSlug: spec.id,
      level: pLvl,
      babRate: spec.babRate,
      fortRate: spec.fortRate,
      refRate: spec.refRate,
      willRate: spec.willRate,
      isPrestige: true,
    });
    if (!state.useFractionalBaseBonuses) {
      bab += computeClassBab(spec.babRate, pLvl);
      baseFort += spec.fortRate === "good" ? Math.floor((pLvl + 1) / 2) : Math.floor((pLvl + 1) / 3);
      baseRef += spec.refRate === "good" ? Math.floor((pLvl + 1) / 2) : Math.floor((pLvl + 1) / 3);
      baseWill += spec.willRate === "good" ? Math.floor((pLvl + 1) / 2) : Math.floor((pLvl + 1) / 3);
    }
    const pAvgHp = Math.floor(spec.hitDie / 2) + 1;
    hpMax += pLvl * Math.max(1, pAvgHp + abilityMods.con);
    skillRanksTotal += Math.max(1, spec.skillsPerLevel + skillBaseIntMod) * pLvl;
    for (const bfLv of spec.bonusFeatLevels) {
      if (bfLv <= pLvl) bonusFeatCount += 1;
    }
  }

  // Always compute exact integer-rational PU p. 96 summary so the UI can show live toggle deltas.
  const fractionalBaseSummary = computeFractionalBaseBonuses(fractionalEntries);
  if (state.useFractionalBaseBonuses) {
    bab = fractionalBaseSummary.fractionalBab;
    baseFort = fractionalBaseSummary.fractionalSaves.fort;
    baseRef = fractionalBaseSummary.fractionalSaves.ref;
    baseWill = fractionalBaseSummary.fractionalSaves.will;
  }

  if (hasRaceSkilled) {
    skillRanksTotal += level;
  }

  // Favored Class Bonus (CRB p. 31: +1 HP or +1 skill rank per level in favored base class)
  const fcbMode = state.favoredClassBonus ?? "none";
  if (fcbMode === "hp" || fcbMode === "skill") {
    const fcbTag = normalizeClassTag(state.favoredClassTag ?? state.primaryClassTag);
    const fcbLevels = Math.max(0, Math.trunc(Number(state.classLevels[fcbTag] ?? 0)));
    if (fcbMode === "hp") {
      hpMax += fcbLevels;
    } else {
      skillRanksTotal += fcbLevels;
    }
  }

  // Optional Background Skills variant (Pathfinder Unchained p. 182: +2 ranks per level)
  if (state.useBackgroundSkills === true) {
    skillRanksTotal += level * 2;
  }

  // Retroactive ABP Intelligence Prowess skill ranks (`headband_tied_skills` or `free_permanent_ranks`)
  const abpIntBonusRanksTotal = abpProfile?.enabled
    ? abpProfile.intProwessBonusRanksPerLevel * level
    : 0;
  if (abpIntBonusRanksTotal > 0) {
    skillRanksTotal += abpIntBonusRanksTotal;
  }

  const ownedFeatIds = state.selectedFeats.map((f) => normalizeFeatId(f.featId));
  const ownedFeatSet = new Set<string>(ownedFeatIds);

  // Add EitR weapon-group synthetic prereq aliases so e.g. Greater Weapon Focus (which requires
  // `feat:weapon_focus_selected_weapon_group` in compiled_feats_prereqs.json) resolves cleanly
  // once `feat:weapon_focus` is owned under EitR 2021.
  const prereqOwnedFeats = [...ownedFeatIds];
  if (state.rulesetVariant === "eitr_2021") {
    if (ownedFeatSet.has("feat:weapon_focus")) {
      prereqOwnedFeats.push("feat:weapon_focus_selected_weapon_group");
    }
    if (ownedFeatSet.has("feat:greater_weapon_focus")) {
      prereqOwnedFeats.push("feat:greater_weapon_focus_selected_weapon_group");
    }
    if (ownedFeatSet.has("feat:weapon_specialization")) {
      prereqOwnedFeats.push("feat:weapon_specialization_selected_weapon_group");
    }
    if (ownedFeatSet.has("feat:greater_weapon_specialization")) {
      prereqOwnedFeats.push("feat:greater_weapon_specialization_selected_weapon_group");
    }
    if (ownedFeatSet.has("feat:improved_critical")) {
      prereqOwnedFeats.push("feat:improved_critical_selected_weapon_group");
    }
  }

  // Feat derived stat contributions
  const fortBonus = ownedFeatSet.has("feat:great_fortitude") ? 2 : 0;
  const refBonus = ownedFeatSet.has("feat:lightning_reflexes") ? 2 : 0;
  const willBonus = ownedFeatSet.has("feat:iron_will") ? 2 : 0;
  const dodgeAcBonus = ownedFeatSet.has("feat:dodge") ? 1 : 0;
  const shieldFocusAcBonus = ownedFeatSet.has("feat:shield_focus") ? 1 : 0;
  const toughnessHp = ownedFeatSet.has("feat:toughness") ? Math.max(3, level) : 0;
  const initBonus = ownedFeatSet.has("feat:improved_initiative") ? 4 : 0;
  const wfBonus =
    (ownedFeatSet.has("feat:weapon_focus") ? 1 : 0) +
    (ownedFeatSet.has("feat:greater_weapon_focus") ? 1 : 0);
  const wsBonus =
    (ownedFeatSet.has("feat:weapon_specialization") ? 2 : 0) +
    (ownedFeatSet.has("feat:greater_weapon_specialization") ? 2 : 0);
  const sfBonus =
    (ownedFeatSet.has("feat:spell_focus") ? 1 : 0) +
    (ownedFeatSet.has("feat:greater_spell_focus") ? 1 : 0);

  const abpResistance = abpProfile?.enabled ? abpProfile.resistance : 0;
  const abpDeflection = abpProfile?.enabled ? abpProfile.deflection : 0;
  const abpToughening = abpProfile?.enabled ? abpProfile.toughening : 0;

  const finalHp = Math.max(1, hpMax + toughnessHp);
  const sizeAcMod = race.size === "sm" ? 1 : race.size === "lg" ? -1 : 0;
  const acNormal = 10 + abilityMods.dex + sizeAcMod + dodgeAcBonus + shieldFocusAcBonus + abpDeflection + abpToughening;
  const acTouch = 10 + abilityMods.dex + sizeAcMod + dodgeAcBonus + abpDeflection;
  const acFlatFooted = 10 + sizeAcMod + shieldFocusAcBonus + abpDeflection + abpToughening;

  const baseSaves: Record<SaveKey, number> = { fort: baseFort, ref: baseRef, will: baseWill };
  const saves: Record<SaveKey, number> = {
    fort: baseFort + abilityMods.con + fortBonus + abpResistance,
    ref: baseRef + abilityMods.dex + refBonus + abpResistance,
    will: baseWill + abilityMods.wis + willBonus + abpResistance,
  };
  const initiative = abilityMods.dex + initBonus;
  const attackAbilityMod =
    primaryClass.defaultRole === "ranged"
      ? abilityMods.dex
      : Math.max(abilityMods.str, abilityMods.dex);
  const attackBonus = bab + attackAbilityMod + sizeAcMod + wfBonus;
  const iterativeHits = Math.max(1, 1 + Math.floor(Math.max(0, bab - 1) / 5));
  const perHitDamage = Math.max(1, 4.5 + Math.max(0, abilityMods.str) + wsBonus);
  const edv = Math.round(iterativeHits * perHitDamage * 10) / 10;
  const spellDc = bestSpellDc !== null ? bestSpellDc + sfBonus : null;

  const baseProgressionFeats = Math.floor((level + 1) / 2); // L1,3,5,7,9,11,13,15,17,19
  const featSlotsTotal = baseProgressionFeats + bonusFeatCount;

  const expandedClassLevels: Record<string, number> = {};
  for (const [k, v] of classEntries) {
    expandedClassLevels[normalizeClassTag(k)] = v;
  }
  for (const [pId, pLvl] of Object.entries(prestigeLevelsMap)) {
    if (pLvl > 0) {
      expandedClassLevels[pId] = pLvl;
    }
  }
  const ekLevels = prestigeLevelsMap.eldritch_knight ?? 0;
  const effectiveClassLevels: Record<string, number> = {};
  if (ekLevels > 0) {
    effectiveClassLevels.fighter = (expandedClassLevels.fighter ?? 0) + ekLevels;
  }

  const maxSpellLevelByTradition = Object.freeze({
    arcane: maxArcane,
    divine: maxDivine,
    psychic: maxPsychic,
  });

  const ownedFeatChoices: Record<string, string[]> = {};
  for (const sel of state.selectedFeats) {
    const choice = sel.choiceValue?.trim();
    if (!choice) continue;
    const fid = normalizeFeatId(sel.featId);
    const list = ownedFeatChoices[fid] ?? [];
    if (!list.includes(choice)) list.push(choice);
    ownedFeatChoices[fid] = list;
  }

  const actorPrereqState: ActorPrerequisiteState = {
    rulesetVariant: state.rulesetVariant,
    characterLevel: level,
    bab,
    alignment: state.alignment,
    abilities,
    classLevels: expandedClassLevels,
    ...(Object.keys(effectiveClassLevels).length > 0 ? { effectiveClassLevels } : {}),
    skillRanks: state.skillRanks,
    ownedFeats: prereqOwnedFeats,
    ownedFeatChoices,
    baseClassFeatures: archInfo.baseFeatureUnlocks,
    archetypes: archInfo.allActiveArchetypes.map((a) => a.rule),
    archetypeIds: archInfo.allActiveArchetypes.map((a) => a.archetypeId),
    maxSpellLevelByTradition,
    ...(state.raceId ? { race: state.raceId } : {}),
  };

  const resolvedFeatures = resolveClassFeaturesWithArchetypes(
    expandedClassLevels,
    archInfo.baseFeatureUnlocks,
    archInfo.allActiveArchetypes.map((a) => a.rule),
  );

  // Build readable active class feature labels (deduplicated)
  const activeLabelSet = new Set<string>();
  for (const fTag of resolvedFeatures.activeFeatures) {
    if (!fTag.includes(":")) continue; // avoid duplicate short tags when namespaced tag exists
    activeLabelSet.add(humanizeSlug(fTag));
  }
  const activeFeatureLabels = [...activeLabelSet].sort((a, b) => a.localeCompare(b));

  const eitrCapabilities = evaluateEitrActorCapabilities(
    {
      bab,
      level,
      abilities,
      ownedFeats: ownedFeatIds,
      classLevels: expandedClassLevels,
    },
    state.rulesetVariant,
  );

  return {
    level,
    bab,
    preAbpAbilities,
    abilities,
    abilityMods,
    racialMods,
    abpAbilityBonuses,
    abpConfig,
    abpProfile,
    abpIntBonusRanksTotal,
    baseSaves,
    saves,
    hpMax: finalHp,
    ac: { normal: acNormal, touch: acTouch, flatFooted: acFlatFooted },
    initiative,
    attackBonus,
    edv,
    spellDc,
    maxSpellLevelByTradition,
    maxExtractLevel,
    maxTrueCasterLevel,
    hasAlchemistExtracts,
    primaryCastingAbility,
    primaryCastingTradition,
    prestigeCastingAdvancementByClass,
    role: state.roleOverride ?? primaryClass.defaultRole,
    isTouchAttacker: Boolean(primaryClass.isTouchAttacker),
    featSlotsTotal,
    skillRanksTotal,
    actorPrereqState,
    activeFeatureTags: resolvedFeatures.activeFeatures,
    activeFeatureLabels,
    eitrCapabilities,
    baseBab: effectiveBaseBab,
    baseSneakAttackDice,
    baseCastingClasses,
    fractionalBaseSummary,
  };
}

/**
 * Formats a single failed prerequisite clause into crisp plain English, citing:
 * - Exact Fighter/class levels (`Requires Fighter level 8`)
 * - Archetype feature delays (`Requires Wild Shape — delayed to Level 6 by Cave Druid`)
 * - Archetype feature replacements (`Requires Bombs — replaced by Vivisectionist`)
 * - BAB requirements (`Requires BAB +6`)
 * - Paizo FAQ 2013 Alchemist extract exclusion (`Requires 3rd-level arcane spells — Alchemist extracts do not qualify`)
 */
function formatMissingClausePlainEnglish(
  clause: PrerequisiteClause,
  derived: BuilderDerivedMechanics,
  archInfo: ReturnType<typeof computeArchetypeDiffMatrix>,
  index: CompiledRuleIndex,
): string {
  switch (clause.kind) {
    case "bab":
      return `Requires BAB +${clause.min}`;
    case "ability":
      return `Requires ${clause.ability.toUpperCase()} ${clause.min}`;
    case "skill":
      return `Requires ${clause.skill} ${clause.minRanks} ${clause.minRanks === 1 ? "rank" : "ranks"}`;
    case "class-level": {
      const def = resolveClassDef(clause.classTag);
      return `Requires ${def.name} level ${clause.minLevel}`;
    }
    case "character-level":
      return `Requires Character level ${clause.minLevel}`;
    case "feat": {
      const normId = normalizeFeatId(clause.featId);
      if (normId === "feat:weapon_focus_selected_weapon_group") {
        return "Requires Weapon Focus (selected weapon group)";
      }
      if (normId === "feat:greater_weapon_focus_selected_weapon_group") {
        return "Requires Greater Weapon Focus (selected weapon group)";
      }
      if (normId === "feat:weapon_specialization_selected_weapon_group") {
        return "Requires Weapon Specialization (selected weapon group)";
      }
      const node = index.getCompiledFeatPrereq(normId);
      return `Requires ${node?.name ?? humanizeSlug(normId)}`;
    }
    case "class-feature": {
      const norm = normalizeFeatureTag(clause.featureTag);
      const shortName = norm.includes(":") ? norm.split(":").pop()! : norm;
      const featureLabel = humanizeSlug(shortName);

      // 1. Delayed by an active archetype (e.g. Cave Druid delaying Wild Shape L4 -> L6)
      const delayed = archInfo.allDelayed.find((d) => {
        const dNorm = normalizeFeatureTag(d.featureTag);
        const dShort = dNorm.includes(":") ? dNorm.split(":").pop()! : dNorm;
        return dNorm === norm || dShort === shortName;
      });
      if (delayed) {
        return `Requires ${delayed.featureLabel} — delayed to Level ${delayed.toLevel} by ${delayed.archetypeName}`;
      }

      // 2. Replaced by an active archetype
      const replaced = archInfo.allReplaced.find((r) => {
        const rNorm = normalizeFeatureTag(r.featureTag);
        const rShort = rNorm.includes(":") ? rNorm.split(":").pop()! : rNorm;
        return rNorm === norm || rShort === shortName;
      });
      if (replaced) {
        return `Requires ${replaced.featureLabel} — replaced by ${replaced.archetypeName}`;
      }

      // 3. Base feature of an active class that unlocks at a higher level
      const futureBase = archInfo.baseFeatureUnlocks.find((bfu) => {
        const bNorm = normalizeFeatureTag(bfu.featureTag);
        const bShort = bNorm.includes(":") ? bNorm.split(":").pop()! : bNorm;
        return bNorm === norm || bShort === shortName;
      });
      if (futureBase) {
        const clsDef = resolveClassDef(futureBase.classTag);
        return `Requires ${featureLabel} (unlocks at ${clsDef.name} level ${futureBase.unlockLevel})`;
      }

      return `Requires ${featureLabel} class feature`;
    }
    case "not-class-feature": {
      const norm = normalizeFeatureTag(clause.featureTag);
      const shortName = norm.includes(":") ? norm.split(":").pop()! : norm;
      return `Forbids ${humanizeSlug(shortName)} class feature`;
    }
    case "caster-level":
      return `Requires Caster level ${clause.min}`;
    case "spell-access":
      return `Requires ability to cast ${clause.spellName}`;
    case "race":
      return `Requires race: ${clause.races.map(humanizeSlug).join(" or ")}`;
    case "base-save": {
      const label = clause.save === "fort" ? "Fortitude" : clause.save === "ref" ? "Reflex" : "Will";
      return `Requires Base ${label} save +${clause.min}`;
    }
    case "feature-dice":
      return `Requires ${humanizeSlug(clause.feature)} ${clause.minDice}d6`;
    case "feat-type-count":
      return `Requires ${clause.minCount} ${clause.featType} ${clause.minCount === 1 ? "feat" : "feats"}`;
    case "proficiency":
      return `Requires ${humanizeSlug(clause.proficiency)} proficiency`;
    case "alignment": {
      const cleaned = clause.requirement.replace(/^,\s*/, "").trim();
      const allowed = parseAlignmentRequirement(cleaned);
      const label = cleaned.length > 0 ? humanizeSlug(cleaned) : [...allowed].join("/");
      return `Requires ${label}`;
    }
    case "spell-level": {
      const ord = formatOrdinal(clause.minSpellLevel);
      const trad = clause.tradition ?? "any";
      const tradPrefix = trad === "any" ? "" : `${trad} `;
      const baseText = `Requires ${ord}-level ${tradPrefix}spells`;
      if (derived.hasAlchemistExtracts && (trad === "arcane" || trad === "any")) {
        return `${baseText} — Alchemist extracts do not qualify`;
      }
      return baseText;
    }
    case "any-of": {
      const parts = clause.clauses.map((sub) =>
        formatMissingClausePlainEnglish(sub, derived, archInfo, index).replace(/^Requires\s+/i, ""),
      );
      return `Requires ${parts.join(" or ")}`;
    }
    case "all-of": {
      const parts = clause.clauses.map((sub) =>
        formatMissingClausePlainEnglish(sub, derived, archInfo, index).replace(/^Requires\s+/i, ""),
      );
      return `Requires ${parts.join(" and ")}`;
    }
  }
}

function collectPlainEnglishMissingPrereqs(
  node: CompiledFeatPrereqNode,
  derived: BuilderDerivedMechanics,
  archInfo: ReturnType<typeof computeArchetypeDiffMatrix>,
  rulesetVariant: RulesetVariant,
  index: CompiledRuleIndex,
): string[] {
  const clauses =
    rulesetVariant === "eitr_2021" && node.eitrPrerequisites !== undefined
      ? node.eitrPrerequisites
      : node.prerequisites;

  const missing: string[] = [];
  for (let i = 0; i < clauses.length; i += 1) {
    const clause = clauses[i]!;
    const singleCheck = checkEitrFeatLegality(
      {
        id: node.featId,
        name: node.name,
        prerequisites: [clause],
        ...(rulesetVariant === "eitr_2021" ? { eitrPrerequisites: [clause] } : {}),
      },
      derived.actorPrereqState,
    );
    // Ignore archetypeConflicts here because we surface conflicts separately on the archetype banner
    if (singleCheck.missingPrerequisites.length > 0) {
      missing.push(formatMissingClausePlainEnglish(clause, derived, archInfo, index));
    }
  }

  if (node.casterLevelMin !== undefined && derived.maxTrueCasterLevel < node.casterLevelMin) {
    const clText = `Requires Caster Level ${node.casterLevelMin}`;
    missing.push(
      derived.hasAlchemistExtracts
        ? `${clText} — Alchemist extracts do not qualify`
        : clText,
    );
  }

  return missing;
}

function evaluateBenchpressingForBuilder(
  state: CharacterBuilderState,
  derived: BuilderDerivedMechanics,
): CharacterBenchpressingEvaluation {
  const baseStats: Partial<Record<BenchpressingMetric, number | null>> = {
    attack_bonus: derived.attackBonus,
    edv: derived.edv,
    spell_dc: derived.spellDc,
    ac: derived.ac.normal,
    touch_ac: derived.ac.touch,
    fort: derived.saves.fort,
    ref: derived.saves.ref,
    will: derived.saves.will,
    hp: derived.hpMax,
    initiative: derived.initiative,
  };

  const mergedStats: Partial<Record<BenchpressingMetric, number | null>> = {
    ...baseStats,
    ...state.statOverrides,
  };

  return evaluateCharacterBenchpressing({
    name: state.name,
    level: derived.level,
    role: derived.role,
    stats: mergedStats,
    ...(derived.abpProfile?.enabled
      ? { abpEnabled: true, abpConfig: derived.abpConfig }
      : {}),
    ...(state.missChancePct !== undefined ? { missChancePct: state.missChancePct } : {}),
    isTouchAttacker: derived.isTouchAttacker,
    ...(state.sustainablePeakRoundsPerDay !== undefined
      ? { sustainablePeakRoundsPerDay: state.sustainablePeakRoundsPerDay }
      : {}),
  });
}

function buildFeatRow(
  node: CompiledFeatPrereqNode,
  state: CharacterBuilderState,
  derived: BuilderDerivedMechanics,
  archInfo: ReturnType<typeof computeArchetypeDiffMatrix>,
  benchEval: CharacterBenchpressingEvaluation,
  selectedIds: ReadonlySet<string>,
  index: CompiledRuleIndex,
  featSummaryMap?: Readonly<Record<string, string>>,
): BuilderFeatRowView {
  const normId = normalizeFeatId(node.featId);
  const selected = selectedIds.has(normId);
  const improvesMetrics = inferFeatMetricImpacts(normId, index);
  const choiceSetPrompt = buildChoiceSetPromptView(
    normId,
    node.name,
    state.rulesetVariant,
    state.choiceSelections,
    index,
  );
  const eitrWeaponGroupUpgrade =
    state.rulesetVariant === "eitr_2021" &&
    (Boolean(node.eitrWeaponGroupUpgrade) || isWeaponGroupScopedUnderEitr(normId, state.rulesetVariant));

  // 1. EitR 2021 Removed Feats (19 Appendix I removed feat taxes)
  if (
    state.rulesetVariant === "eitr_2021" &&
    (node.eitrStatus === "removed" || isEitrRemovedFeat(normId))
  ) {
    const eitrManifest = index.getEitrOverrides();
    const removedMeta = eitrManifest?.removedFeats.find(
      (r) => normalizeFeatId(r.featId) === normId,
    );
    const eitrNote = removedMeta
      ? `Removed under EitR 2021 — replaced by ${removedMeta.replacedBy}.`
      : `Removed under Elephant in the Room (2021).`;

    return {
      featId: normId,
      name: node.name,
      types: node.types,
      primaryType: node.types[0] ?? "general",
      status: "eitr-removed",
      statusClass: "is-eitr-removed",
      statusLabel: "EitR Removed",
      selected,
      selectable: false,
      legal: false,
      missingPrerequisites: [eitrNote],
      hasMissingPrerequisites: true,
      eitrStatus: "removed",
      eitrNote,
      eitrWeaponGroupUpgrade: false,
      improvesMetrics,
      recommendationBadge: "NEUTRAL",
      shortBadgeLabel: null,
      recommendationReason: null,
      summary: featSummaryMap?.[normId] ?? null,
      isDowngradedForImbalance: false,
      isPromotedForDefenseHole: false,
      hasChoiceSet: false,
      choiceSetPrompt: null,
      sourceBook: node.sourceBook ?? null,
    };
  }

  // 2. Evaluate Prerequisite DAG legality via `checkEitrFeatLegality`
  const featDef = toFeatDefinition(node);
  const check = checkEitrFeatLegality(featDef, derived.actorPrereqState);
  const missingPrerequisites = check.missingPrerequisites.length > 0
    ? collectPlainEnglishMissingPrereqs(node, derived, archInfo, state.rulesetVariant, index)
    : [];

  // Also check casterLevelMin if present on compiled node
  if (
    missingPrerequisites.length === 0 &&
    node.casterLevelMin !== undefined &&
    derived.maxTrueCasterLevel < node.casterLevelMin
  ) {
    const clText = `Requires Caster Level ${node.casterLevelMin}`;
    missingPrerequisites.push(
      derived.hasAlchemistExtracts
        ? `${clText} — Alchemist extracts do not qualify`
        : clText,
    );
  }

  const prereqsSatisfied = missingPrerequisites.length === 0;
  const legal = prereqsSatisfied && check.archetypeConflicts.length === 0;

  // 3. Evaluate Role-Aware Bench-Pressing & Defense-Imbalance Upgrade Advice
  const advice: BuilderUpgradeAdvice =
    improvesMetrics.length > 0
      ? evaluateBuilderUpgrade(
          benchEval,
          {
            id: normId,
            name: node.name,
            improvesMetrics,
          },
          derived.abpProfile?.enabled
            ? { abpEnabled: true, abpConfig: derived.abpConfig }
            : undefined,
        )
      : {
          candidateId: normId,
          candidateName: node.name,
          badge: "NEUTRAL",
          reason: "",
        };

  const isDowngradedForImbalance = advice.badge === "NOT RECOMMENDED (Defense Imbalance)";
  const isPromotedForDefenseHole = advice.badge === "RECOMMENDED (Closes Defense Hole)";
  const isDiminishingReturns = advice.badge === "DIMINISHING RETURNS";

  // 4. Determine EitR consolidated metadata
  let eitrNote: string | null = null;
  const isEitrConsolidated =
    state.rulesetVariant === "eitr_2021" &&
    (node.eitrStatus === "consolidated" ||
      Boolean(EITR_EXTENDED_FEAT_ALIASES[normId]));

  if (state.rulesetVariant === "eitr_2021") {
    const eitrManifest = index.getEitrOverrides();
    const mergedMeta = eitrManifest?.mergedAndNewFeats.find(
      (m) => normalizeFeatId(m.featId) === normId,
    );
    const alteredMeta = eitrManifest?.alteredFeats.find(
      (a) => normalizeFeatId(a.featId) === normId,
    );
    if (mergedMeta) {
      eitrNote = mergedMeta.summary;
    } else if (alteredMeta && alteredMeta.effectNote) {
      eitrNote = alteredMeta.effectNote;
    } else if (eitrWeaponGroupUpgrade) {
      eitrNote = "Applies to an entire Fighter Weapon Training group under EitR 2021.";
    }
  }

  // 5. Assign final BuilderFeatStatus
  let status: BuilderFeatStatus;
  let statusClass: string;
  let statusLabel: string;

  if (!prereqsSatisfied) {
    status = "unavailable";
    statusClass = "is-unavailable";
    statusLabel = "Unavailable";
  } else if (isEitrConsolidated) {
    status = "eitr-consolidated";
    statusClass = "is-eitr-consolidated";
    statusLabel = "EitR Consolidated";
  } else if (
    isPromotedForDefenseHole ||
    (!isDowngradedForImbalance &&
      !isDiminishingReturns &&
      ROLE_CORE_RECOMMENDED_FEATS[derived.role].has(normId))
  ) {
    status = "recommended";
    statusClass = "is-recommended";
    statusLabel = "Recommended";
  } else {
    status = "available";
    statusClass = "is-available";
    statusLabel = "Available";
  }

  const recommendationReason =
    advice.badge !== "NEUTRAL" ? advice.reason : null;
  const shortBadgeLabel = isPromotedForDefenseHole
    ? "Recommended"
    : isDowngradedForImbalance
      ? "Not Recommended"
      : isDiminishingReturns
        ? "Diminishing"
        : null;
  const rawSummary = featSummaryMap?.[normId]?.trim() || null;
  const metricSummary =
    improvesMetrics.length > 0
      ? `Improves ${improvesMetrics.map((m) => METRIC_LABELS[m]).join(", ")}`
      : null;
  const typeLabel =
    node.types.length > 0 ? node.types.map((t) => humanizeSlug(t)).join(", ") : null;
  const summary =
    rawSummary ??
    ([metricSummary, typeLabel, node.sourceBook ?? null]
      .filter((part): part is string => Boolean(part && part.length > 0))
      .join(" · ") || null);

  const isRepeatable = Boolean(node.repeatable);
  const requiresDistinctChoice = Boolean(node.requiresDistinctChoice);

  return {
    featId: normId,
    name: node.name,
    types: node.types,
    primaryType: node.types[0] ?? "general",
    status,
    statusClass,
    statusLabel,
    selected,
    selectable: legal && (!selected || isRepeatable),
    legal,
    repeatable: isRepeatable,
    requiresDistinctChoice,
    missingPrerequisites,
    hasMissingPrerequisites: missingPrerequisites.length > 0,
    eitrStatus: node.eitrStatus,
    eitrNote,
    eitrWeaponGroupUpgrade,
    improvesMetrics,
    recommendationBadge: advice.badge,
    shortBadgeLabel,
    recommendationReason,
    summary,
    isDowngradedForImbalance,
    isPromotedForDefenseHole,
    hasChoiceSet: choiceSetPrompt !== null,
    choiceSetPrompt,
    sourceBook: node.sourceBook ?? null,
  };
}

function buildBenchpressingPanel(
  state: CharacterBuilderState,
  derived: BuilderDerivedMechanics,
  benchEval: CharacterBenchpressingEvaluation,
): BuilderBenchpressingPanelView {
  const visible =
    state.activeStep === "feats-choices" || state.activeStep === "spells-summary";
  const crBench = getEmpiricalCRBenchmark(benchEval.level);
  const t11 = TABLE_1_1_BY_CR[benchEval.level]!;

  const metricRows: BuilderBenchpressingRowView[] = [];
  for (const metricKey of Object.keys(benchEval.grades) as BenchpressingMetric[]) {
    const graded = benchEval.grades[metricKey];
    if (!graded) continue;
    const isSigned = SIGNED_METRICS.has(metricKey);
    const fmt = (n: number) => (isSigned ? formatSigned(n) : `${n}`);

    let probabilitySummary: string | null = null;
    if (graded.tooltip.primaryFailureOrHitPct !== null) {
      if (metricKey === "fort" || metricKey === "ref" || metricKey === "will") {
        probabilitySummary = `Fails ${graded.tooltip.primaryFailureOrHitPct.toFixed(0)}% vs CR ${benchEval.level} DC ${t11.primaryDc}`;
      } else if (metricKey === "ac") {
        probabilitySummary = `Hit ${graded.tooltip.primaryFailureOrHitPct.toFixed(0)}% avg (${graded.tooltip.brutePeakHitPct?.toFixed(0) ?? "?"}% brute)`;
      }
    }

    metricRows.push({
      metric: metricKey,
      label: METRIC_LABELS[metricKey],
      relevance: graded.relevance,
      relevanceLabel: RELEVANCE_LABELS[graded.relevance],
      formattedValue: fmt(graded.effectiveValue),
      grade: graded.grade,
      gradeClass: `is-${graded.grade.toLowerCase()}`,
      gradeLabel: GRADE_LABELS[graded.grade],
      targetSummary: `${fmt(graded.targets.orange)} / ${fmt(graded.targets.green)} / ${fmt(graded.targets.blue)}`,
      probabilitySummary,
      bestiaryMedianLabel:
        graded.tooltip.bestiaryMedian !== null
          ? `Bestiary median ${graded.tooltip.bestiaryMedian} (n = ${crBench.sampleSize})`
          : null,
      bestiaryMedianTooltip:
        graded.tooltip.bestiaryMedian !== null
          ? `Bestiary median ${graded.tooltip.bestiaryMedian} (n = ${crBench.sampleSize})`
          : null,
      note: graded.note || graded.tooltip.diminishingReturnsAdvisory || null,
    });
  }

  const hasDefenseImbalance = benchEval.defenseImbalanceWarnings.length > 0;

  return {
    visible,
    role: benchEval.role,
    roleLabel: getRoleDisplayLabel(benchEval.role, "builder"),
    level: benchEval.level,
    defenseBalanceScore: benchEval.defenseBalanceScore,
    hasDefenseImbalance,
    imbalanceHeadline: hasDefenseImbalance ? "NOT RECOMMENDED (Defense Imbalance)" : null,
    imbalanceReasons: benchEval.defenseImbalanceWarnings.map((w) => w.reason),
    imbalanceRecommendations: benchEval.defenseImbalanceWarnings.map((w) => w.recommendation),
    metricRows,
    exemptMetrics: benchEval.exemptMetrics,
    exemptMetricLabels: benchEval.exemptMetrics.map((m) => METRIC_LABELS[m]),
    hasExemptMetrics: benchEval.exemptMetrics.length > 0,
    attritionWarning: benchEval.attritionOverlay?.warning ?? null,
    evaluation: benchEval,
  };
}

function buildClassSummary(
  classLevels: Readonly<Record<string, number>>,
  prestigeClassLevels?: Readonly<Record<string, number>>,
): string {
  const parts: string[] = [];
  for (const [clsTag, lv] of Object.entries(classLevels)) {
    if (lv <= 0) continue;
    const def = resolveClassDef(clsTag);
    parts.push(`${def.name} ${lv}`);
  }
  if (prestigeClassLevels) {
    for (const [rawId, lv] of Object.entries(prestigeClassLevels)) {
      const id = normalizePrestigeClassId(rawId);
      if (!id || lv <= 0) continue;
      parts.push(`${PRESTIGE_CLASS_CATALOG[id]!.name} ${lv}`);
    }
  }
  return parts.length > 0 ? parts.join(" / ") : "Fighter 1";
}

function formatRaceModsSummary(race: BuilderRaceDefinition): string {
  const parts: string[] = [];
  for (const key of ABILITY_KEYS) {
    const mod = race.abilityMods[key];
    if (mod !== undefined && mod !== 0) {
      parts.push(`${formatSigned(mod)} ${key.toUpperCase()}`);
    }
  }
  if (race.flexibleBonusCount > 0) {
    parts.push("+2 Any");
  }
  return parts.join(", ") || "Flexible";
}

/* -------------------------------------------------------------------------- */
/*  Public Guided Builder State Machine API                                   */
/* -------------------------------------------------------------------------- */

function makeUniquePickId(normFeatId: string, existingIds: ReadonlySet<string>): string {
  const slug = normFeatId.replace(/^feat:/, "");
  let n = 1;
  while (existingIds.has(`pick:${slug}:${n}`)) {
    n += 1;
  }
  return `pick:${slug}:${n}`;
}

/**
 * Normalizes legacy and modern `selectedFeats` + `choiceSelections` once on load (Master Spec v2.5 L5.3):
 * - Preserves existing unique `pickId`s and assigns collision-free deterministic `pickId`s to missing picks.
 * - Re-keys legacy `${featId}::${flag}` selections to `${pickId}::${flag}` and populates `pick.choiceValue`.
 * - If a legacy `${featId}::${flag}` choice matches multiple picks of the same feat and cannot be uniquely
 *   attributed, leaves those choices unresolved for user selection.
 */
function normalizeSelectedFeatsAndChoices(
  rawFeats: readonly (SelectedBuilderFeatInput | string)[],
  rawChoices: Readonly<Record<string, string>>,
  totalLevel: number,
  rulesetVariant: RulesetVariant,
  index: CompiledRuleIndex,
): { readonly selectedFeats: SelectedBuilderFeat[]; readonly choiceSelections: Record<string, string> } {
  const usedPickIds = new Set<string>();
  const preliminary = rawFeats.map((entry) => {
    if (typeof entry === "string") {
      const normId = normalizeFeatId(entry);
      const pickId = makeUniquePickId(normId, usedPickIds);
      usedPickIds.add(pickId);
      return {
        pickId,
        featId: normId,
        name: humanizeSlug(normId),
        takenLevel: totalLevel,
        choiceValue: null as string | null,
      };
    }
    const normId = normalizeFeatId(entry.featId);
    const requestedPickId = typeof entry.pickId === "string" && entry.pickId.trim().length > 0
      ? entry.pickId.trim()
      : null;
    const pickId = requestedPickId && !usedPickIds.has(requestedPickId)
      ? requestedPickId
      : makeUniquePickId(normId, usedPickIds);
    usedPickIds.add(pickId);
    return {
      pickId,
      featId: normId,
      name: entry.name || humanizeSlug(normId),
      takenLevel: clampInt(entry.takenLevel, 1, 20),
      choiceValue: typeof entry.choiceValue === "string" && entry.choiceValue.trim().length > 0
        ? entry.choiceValue.trim()
        : null,
    };
  });

  const pickById = new Map(preliminary.map((p) => [p.pickId, p]));
  const picksByFeat = new Map<string, typeof preliminary>();
  for (const p of preliminary) {
    const list = picksByFeat.get(p.featId);
    if (list) list.push(p);
    else picksByFeat.set(p.featId, [p]);
  }

  const migratedChoices: Record<string, string> = {};
  const legacyEntries: Array<{ key: string; subject: string; flag: string | null; value: string }> = [];

  for (const [k, v] of Object.entries(rawChoices)) {
    const val = typeof v === "string" ? v.trim() : "";
    if (!val) continue;
    const sepIdx = k.indexOf("::");
    const subject = sepIdx >= 0 ? k.slice(0, sepIdx) : k;
    const flag = sepIdx >= 0 ? k.slice(sepIdx + 2) : null;

    if (pickById.has(subject)) {
      const targetPick = pickById.get(subject)!;
      const rule = getChoiceSetRuleForFeat(targetPick.featId, targetPick.name, rulesetVariant, index);
      const effectiveFlag = rule?.flag ?? flag ?? "choice";
      migratedChoices[getChoiceStorageKey(targetPick.pickId, effectiveFlag)] = val;
      if (!targetPick.choiceValue) {
        targetPick.choiceValue = val;
      }
    } else {
      legacyEntries.push({ key: k, subject, flag, value: val });
    }
  }

  // Ensure any pick with explicit `choiceValue` also has a `${pickId}::${flag}` entry
  for (const p of preliminary) {
    if (p.choiceValue) {
      const rule = getChoiceSetRuleForFeat(p.featId, p.name, rulesetVariant, index);
      const effectiveFlag = rule?.flag ?? "choice";
      const storageKey = getChoiceStorageKey(p.pickId, effectiveFlag);
      if (!migratedChoices[storageKey]) {
        migratedChoices[storageKey] = p.choiceValue;
      }
    }
  }

  // Migrate legacy `${featId}::${flag}` entries strictly when attribution to a single pick is unambiguous
  for (const leg of legacyEntries) {
    const normFeat = normalizeFeatId(leg.subject);
    const candidates = (picksByFeat.get(normFeat) ?? []).filter((p) => !p.choiceValue);
    if (candidates.length === 1) {
      const sole = candidates[0]!;
      const rule = getChoiceSetRuleForFeat(sole.featId, sole.name, rulesetVariant, index);
      const effectiveFlag = rule?.flag ?? leg.flag ?? "choice";
      migratedChoices[getChoiceStorageKey(sole.pickId, effectiveFlag)] = leg.value;
      sole.choiceValue = leg.value;
    }
  }

  return {
    selectedFeats: preliminary.map((p) => ({
      pickId: p.pickId,
      featId: p.featId,
      name: p.name,
      takenLevel: p.takenLevel,
      ...(p.choiceValue ? { choiceValue: p.choiceValue } : {}),
    })),
    choiceSelections: migratedChoices,
  };
}

export function createCharacterBuilderState(
  input: CreateCharacterBuilderStateInput = {},
): CharacterBuilderState {
  const index = input.index ?? getDefaultCompiledRuleIndex();
  const race = resolveRaceDef(input.raceId ?? "human");
  const rulesetVariant: RulesetVariant = input.rulesetVariant ?? "paizo_1pp";
  const abilityGenMode: AbilityGenMode = input.abilityGenMode ?? "point-buy";
  const exClassPolicy: ExClassPolicy = input.exClassPolicy ?? "strict";
  const useFractionalBaseBonuses = Boolean(input.useFractionalBaseBonuses);
  const initialClassLevels: Record<string, number> = {};

  if (input.classLevels && Object.keys(input.classLevels).length > 0) {
    for (const [k, v] of Object.entries(input.classLevels)) {
      const norm = normalizeClassTag(k);
      if (norm && v > 0) {
        initialClassLevels[norm] = clampInt(v, 1, 20);
      }
    }
  } else {
    const primary = normalizeClassTag(input.primaryClassTag ?? "fighter") || "fighter";
    initialClassLevels[primary] = clampInt(input.level ?? 1, 1, 20);
  }

  const primaryClassTag =
    normalizeClassTag(input.primaryClassTag ?? Object.keys(initialClassLevels)[0] ?? "fighter") ||
    "fighter";

  const baseAbilities: Record<AbilityKey, number> = {
    str: clampInt(input.baseAbilities?.str ?? 10, 1, 30),
    dex: clampInt(input.baseAbilities?.dex ?? 10, 1, 30),
    con: clampInt(input.baseAbilities?.con ?? 10, 1, 30),
    int: clampInt(input.baseAbilities?.int ?? 10, 1, 30),
    wis: clampInt(input.baseAbilities?.wis ?? 10, 1, 30),
    cha: clampInt(input.baseAbilities?.cha ?? 10, 1, 30),
  };

  const levelAbilityIncreases: Record<AbilityKey, number> = {
    str: clampInt(input.levelAbilityIncreases?.str ?? 0, 0, 10),
    dex: clampInt(input.levelAbilityIncreases?.dex ?? 0, 0, 10),
    con: clampInt(input.levelAbilityIncreases?.con ?? 0, 0, 10),
    int: clampInt(input.levelAbilityIncreases?.int ?? 0, 0, 10),
    wis: clampInt(input.levelAbilityIncreases?.wis ?? 0, 0, 10),
    cha: clampInt(input.levelAbilityIncreases?.cha ?? 0, 0, 10),
  };

  const totalLevel = computeTotalCharacterLevel(initialClassLevels);
  const { selectedFeats, choiceSelections } = normalizeSelectedFeatsAndChoices(
    input.selectedFeats ?? [],
    input.choiceSelections ?? {},
    totalLevel,
    rulesetVariant,
    index,
  );

  const skillRanks: Record<string, number> = {};
  if (input.skillRanks) {
    for (const [k, v] of Object.entries(input.skillRanks)) {
      if (v > 0) skillRanks[k] = clampInt(v, 0, 20);
    }
  }

  return {
    id: input.id?.trim() || "builder-character-1",
    name: input.name?.trim() || "New Character",
    rulesetVariant,
    abilityGenMode,
    exClassPolicy,
    useFractionalBaseBonuses,
    activeStep: input.activeStep ?? "identity-race",
    alignment: input.alignment ?? "N",
    raceId: race.id,
    racialAbilityBonus:
      race.flexibleBonusCount > 0
        ? (input.racialAbilityBonus === undefined ? "str" : input.racialAbilityBonus)
        : null,
    selectedAlternateRacialTraitIds: [...(input.selectedAlternateRacialTraitIds ?? [])],
    selectedCharacterTraitIds: [...(input.selectedCharacterTraitIds ?? [])],
    drawbackCount:
      typeof input.drawbackCount === "number" && Number.isFinite(input.drawbackCount)
        ? Math.max(0, Math.floor(input.drawbackCount))
        : 0,
    prestigeClassLevels: sanitizePrestigeClassLevels(input.prestigeClassLevels),
    prestigeCastingTargets: sanitizePrestigeCastingTargets(input.prestigeCastingTargets),
    ...(input.prestigeSpecialConfirmations
      ? {
          prestigeSpecialConfirmations: {
            ...(input.prestigeSpecialConfirmations.completedAssassinKill !== undefined
              ? { completedAssassinKill: Boolean(input.prestigeSpecialConfirmations.completedAssassinKill) }
              : {}),
            ...(input.prestigeSpecialConfirmations.passedHellknightTest !== undefined
              ? { passedHellknightTest: Boolean(input.prestigeSpecialConfirmations.passedHellknightTest) }
              : {}),
          },
        }
      : {}),
    favoredPrestigeClassId:
      typeof input.favoredPrestigeClassId === "string"
        ? normalizePrestigeClassId(input.favoredPrestigeClassId)
        : null,
    prestigiousSpellcasterCount:
      typeof input.prestigiousSpellcasterCount === "number" &&
      Number.isFinite(input.prestigiousSpellcasterCount)
        ? Math.max(0, Math.floor(input.prestigiousSpellcasterCount))
        : 0,
    vigilanteSpecialization: input.vigilanteSpecialization === "avenger" ? "avenger" : "stalker",
    classLevels: initialClassLevels,
    primaryClassTag,
    startingClassTag:
      normalizeClassTag(input.startingClassTag ?? Object.keys(initialClassLevels)[0] ?? primaryClassTag) ||
      primaryClassTag,
    favoredClassTag:
      input.favoredClassTag !== undefined
        ? (input.favoredClassTag ? normalizeClassTag(input.favoredClassTag) : null)
        : primaryClassTag,
    favoredClassBonus: input.favoredClassBonus ?? "none",
    useBackgroundSkills: Boolean(input.useBackgroundSkills),
    activeArchetypeIds: [...(input.activeArchetypeIds ?? [])],
    baseAbilities,
    levelAbilityIncreases,
    pointBuyBudget: clampInt(input.pointBuyBudget ?? 20, 10, 40),
    skillRanks,
    selectedFeats,
    choiceSelections,
    selectedSpellIds: [...(input.selectedSpellIds ?? [])],
    roleOverride: input.roleOverride ?? null,
    featFilter: {
      search: input.featFilter?.search ?? "",
      featType: input.featFilter?.featType ?? "",
      statusFilter: input.featFilter?.statusFilter ?? "all",
      maxVisible: clampInt(input.featFilter?.maxVisible ?? 60, 1, 3000),
    },
    statOverrides: { ...(input.statOverrides ?? {}) },
    ...(input.missChancePct !== undefined ? { missChancePct: input.missChancePct } : {}),
    ...(input.sustainablePeakRoundsPerDay !== undefined
      ? { sustainablePeakRoundsPerDay: input.sustainablePeakRoundsPerDay }
      : {}),
    ...(input.abpConfig ? { abpConfig: normalizeAbpConfig(input.abpConfig) } : {}),
    ...(input.abpSelections ? { abpSelections: sanitizeAbpSelections(input.abpSelections) } : {}),
    warnings: [...(input.warnings ?? [])],
    lastFeedback: null,
  };
}

function getBuilderTotalLevel(state: CharacterBuilderState): number {
  return (
    computeTotalCharacterLevel(state.classLevels)
    + computeTotalPrestigeLevel(sanitizePrestigeClassLevels(state.prestigeClassLevels))
  );
}

/**
 * Updates the builder's Automatic Bonus Progression configuration (normalized).
 */
export function setAbpConfig(
  state: CharacterBuilderState,
  config:
    | (Partial<Omit<AbpRulesConfig, "tweaks">> & { readonly tweaks?: Partial<AbpTweaksConfig> })
    | null,
): CharacterBuilderState {
  const normalized = normalizeAbpConfig(config);
  return {
    ...state,
    abpConfig: normalized,
    lastFeedback: {
      kind: "accepted",
      code: normalized.mode === "disabled" ? "abp-disabled" : "abp-configured",
      message:
        normalized.mode === "disabled"
          ? "Automatic Bonus Progression disabled."
          : `Automatic Bonus Progression set to ${normalized.mode} (${normalized.preset}).`,
      reasons: [],
    },
  };
}

/**
 * Updates ABP Mental/Physical or Unified Prowess selections and validates against the active table row.
 */
export function setAbpProwessSelections(
  state: CharacterBuilderState,
  patch: {
    readonly mentalProwess?: readonly AbilityKey[];
    readonly physicalProwess?: readonly AbilityKey[];
    readonly unifiedProwess?: Partial<Record<AbilityKey, number>>;
  },
): CharacterBuilderState {
  const abpConfig = normalizeAbpConfig(state.abpConfig);
  const prev = sanitizeAbpSelections(state.abpSelections);
  const nextRaw: ActorAbpSelections = {
    ...prev,
    ...(patch.mentalProwess !== undefined ? { mentalProwess: [...patch.mentalProwess] } : {}),
    ...(patch.physicalProwess !== undefined ? { physicalProwess: [...patch.physicalProwess] } : {}),
    ...(patch.unifiedProwess !== undefined ? { unifiedProwess: { ...patch.unifiedProwess } } : {}),
  };
  const nextSelections = sanitizeAbpSelections(nextRaw);
  const level = getBuilderTotalLevel(state);
  const validation = validateActorAbpSelections(level, abpConfig, nextSelections, { actorKind: "pc" });
  const errorMsgs = validation.diagnostics
    .filter((d) => d.severity === "error")
    .map((d) => d.message);

  return {
    ...state,
    abpSelections: nextSelections,
    lastFeedback: validation.valid
      ? {
          kind: "accepted",
          code: "abp-prowess-updated",
          message: "Updated ABP Prowess selections.",
          reasons: [],
        }
      : {
          kind: "blocked",
          code: "abp-prowess-invalid",
          message: "ABP Prowess selection violates budget or per-ability cap.",
          reasons: errorMsgs,
        },
  };
}

/**
 * Updates tied skills for `intProwessSkillRanks === "headband_tied_skills"`.
 */
export function setAbpIntProwessSkills(
  state: CharacterBuilderState,
  skills: readonly string[],
): CharacterBuilderState {
  const abpConfig = normalizeAbpConfig(state.abpConfig);
  const prev = sanitizeAbpSelections(state.abpSelections);
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of skills) {
    const trimmed = String(raw ?? "").trim();
    if (!trimmed) continue;
    const low = trimmed.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    cleaned.push(trimmed);
  }
  const nextSelections: ActorAbpSelections = {
    ...prev,
    intProwessSkills: cleaned,
  };
  const level = getBuilderTotalLevel(state);
  const validation = validateActorAbpSelections(level, abpConfig, nextSelections, { actorKind: "pc" });
  const msgs = validation.diagnostics.map((d) => d.message);

  return {
    ...state,
    abpSelections: nextSelections,
    lastFeedback: {
      kind: validation.valid && msgs.length === 0 ? "accepted" : "info",
      code: "abp-int-skills-updated",
      message: "Updated ABP Intelligence Prowess tied skills.",
      reasons: msgs,
    },
  };
}

/**
 * Updates ABP Legendary Gift selections (effective level >= 19, respecting 3/8/10/12 budget and per-gift caps).
 */
export function setAbpLegendaryGifts(
  state: CharacterBuilderState,
  gifts: readonly AbpLegendaryGiftPick[],
): CharacterBuilderState {
  const abpConfig = normalizeAbpConfig(state.abpConfig);
  const prev = sanitizeAbpSelections(state.abpSelections);
  const nextSelections = sanitizeAbpSelections({
    ...prev,
    legendaryGifts: gifts,
  });
  const level = getBuilderTotalLevel(state);
  const validation = validateActorAbpSelections(level, abpConfig, nextSelections, { actorKind: "pc" });
  const errorMsgs = validation.diagnostics
    .filter((d) => d.severity === "error")
    .map((d) => d.message);

  return {
    ...state,
    abpSelections: nextSelections,
    lastFeedback: validation.valid
      ? {
          kind: "accepted",
          code: "abp-legendary-gifts-updated",
          message: "Updated ABP Legendary Gifts.",
          reasons: [],
        }
      : {
          kind: "blocked",
          code: "abp-legendary-gifts-invalid",
          message: "ABP Legendary Gift selection violates budget, prerequisite, or cap.",
          reasons: errorMsgs,
        },
  };
}

/**
 * Resets ABP Prowess, tied Int skills, and Legendary Gift selections ONLY if permitted
 * by `abpConfig.tweaks.prowessRetrainingPolicy`:
 * - `"raw_locked"`: always blocked (returns state with existing selections preserved).
 * - `"downtime_retrain"`: allowed for `"downtime"` or `"manual"`, blocked for `"level_up"`.
 * - `"level_up_respec"`: allowed for `"level_up"`, `"downtime"`, and `"manual"`.
 */
export function resetAbpSelectionsIfAllowed(
  state: CharacterBuilderState,
  options?: { readonly reason?: "downtime" | "level_up" | "manual" },
): CharacterBuilderState {
  const abpConfig = normalizeAbpConfig(state.abpConfig);
  if (abpConfig.mode === "disabled") {
    return {
      ...state,
      lastFeedback: {
        kind: "info",
        code: "abp-disabled",
        message: "Automatic Bonus Progression is disabled.",
        reasons: [],
      },
    };
  }

  const policy = abpConfig.tweaks.prowessRetrainingPolicy;
  const reason = options?.reason ?? "manual";

  if (policy === "raw_locked") {
    return {
      ...state,
      lastFeedback: {
        kind: "blocked",
        code: "abp-retrain-locked",
        message: "ABP Prowess and Legendary Gift choices are permanently locked under RAW Unchained.",
        reasons: ["prowessRetrainingPolicy is raw_locked"],
      },
    };
  }

  if (policy === "downtime_retrain" && reason === "level_up") {
    return {
      ...state,
      lastFeedback: {
        kind: "blocked",
        code: "abp-retrain-downtime-only",
        message: "ABP retraining requires downtime under the active retraining policy.",
        reasons: ["prowessRetrainingPolicy is downtime_retrain (level-up respec disabled)"],
      },
    };
  }

  const prev = sanitizeAbpSelections(state.abpSelections);
  const resetSelections: ActorAbpSelections = {
    mentalProwess: [],
    physicalProwess: [],
    intProwessSkills: [],
    armorAttunement: prev.armorAttunement ?? DEFAULT_ACTOR_ABP_SELECTIONS.armorAttunement,
    weaponAttunement: prev.weaponAttunement ?? DEFAULT_ACTOR_ABP_SELECTIONS.weaponAttunement,
    legendaryGifts: [],
    pendingAttunement: prev.pendingAttunement ?? null,
  };

  return {
    ...state,
    abpSelections: resetSelections,
    lastFeedback: {
      kind: "accepted",
      code: "abp-selections-reset",
      message: "Cleared ABP Prowess and Legendary Gift selections.",
      reasons: [],
    },
  };
}

export function setBuilderStep(
  state: CharacterBuilderState,
  step: BuilderStepId,
): CharacterBuilderState {
  if (!BUILDER_STEPS.some((s) => s.id === step)) return state;
  return { ...state, activeStep: step };
}

export function nextBuilderStep(state: CharacterBuilderState): CharacterBuilderState {
  const idx = BUILDER_STEPS.findIndex((s) => s.id === state.activeStep);
  if (idx < 0 || idx >= BUILDER_STEPS.length - 1) return state;
  return { ...state, activeStep: BUILDER_STEPS[idx + 1]!.id };
}

export function prevBuilderStep(state: CharacterBuilderState): CharacterBuilderState {
  const idx = BUILDER_STEPS.findIndex((s) => s.id === state.activeStep);
  if (idx <= 0) return state;
  return { ...state, activeStep: BUILDER_STEPS[idx - 1]!.id };
}

export function setCharacterIdentity(
  state: CharacterBuilderState,
  patch: {
    readonly name?: string;
    readonly alignment?: PF1Alignment;
    readonly roleOverride?: BenchpressingRole | null;
  },
): CharacterBuilderState {
  return {
    ...state,
    ...(patch.name !== undefined ? { name: patch.name.trim() || state.name } : {}),
    ...(patch.alignment !== undefined ? { alignment: patch.alignment } : {}),
    ...(patch.roleOverride !== undefined ? { roleOverride: patch.roleOverride } : {}),
  };
}

export function selectRace(
  state: CharacterBuilderState,
  raceId: string,
  options?: { readonly flexibleAbility?: AbilityKey | null },
): CharacterBuilderState {
  const race = resolveRaceDef(raceId);
  const raceChanged = race.id !== state.raceId;
  const hasExplicitFlex = Boolean(options && Object.prototype.hasOwnProperty.call(options, "flexibleAbility"));
  const nextFlexible =
    race.flexibleBonusCount > 0
      ? (hasExplicitFlex ? (options!.flexibleAbility ?? null) : (state.racialAbilityBonus ?? "str"))
      : null;

  return {
    ...state,
    raceId: race.id,
    racialAbilityBonus: nextFlexible,
    selectedAlternateRacialTraitIds: raceChanged
      ? []
      : [...(state.selectedAlternateRacialTraitIds ?? [])],
    lastFeedback: {
      kind: "accepted",
      code: "race-selected",
      message: `Selected race ${race.name}.`,
      reasons: [],
    },
  };
}

export function toggleAlternateRacialTrait(
  state: CharacterBuilderState,
  traitId: string,
): CharacterBuilderState {
  const trimmed = traitId.trim();
  if (!trimmed) return state;
  const current = state.selectedAlternateRacialTraitIds ?? [];
  const exists = current.includes(trimmed);
  return {
    ...state,
    selectedAlternateRacialTraitIds: exists
      ? current.filter((id) => id !== trimmed)
      : [...current, trimmed],
  };
}

export function setSelectedAlternateRacialTraits(
  state: CharacterBuilderState,
  traitIds: readonly string[],
): CharacterBuilderState {
  const cleaned: string[] = [];
  for (const id of traitIds) {
    const trimmed = id.trim();
    if (trimmed) cleaned.push(trimmed);
  }
  return {
    ...state,
    selectedAlternateRacialTraitIds: cleaned,
  };
}

export function toggleCharacterTrait(
  state: CharacterBuilderState,
  traitId: string,
): CharacterBuilderState {
  const trimmed = traitId.trim();
  if (!trimmed) return state;
  const current = state.selectedCharacterTraitIds ?? [];
  const exists = current.includes(trimmed);
  return {
    ...state,
    selectedCharacterTraitIds: exists
      ? current.filter((id) => id !== trimmed)
      : [...current, trimmed],
  };
}

export function setSelectedCharacterTraits(
  state: CharacterBuilderState,
  traitIds: readonly string[],
): CharacterBuilderState {
  const cleaned: string[] = [];
  for (const id of traitIds) {
    const trimmed = id.trim();
    if (trimmed) cleaned.push(trimmed);
  }
  return {
    ...state,
    selectedCharacterTraitIds: cleaned,
  };
}

export function setDrawbackCount(
  state: CharacterBuilderState,
  count: number,
): CharacterBuilderState {
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return {
    ...state,
    drawbackCount: safeCount,
  };
}

export function setUseFractionalBaseBonuses(
  state: CharacterBuilderState,
  enabled: boolean,
): CharacterBuilderState {
  return {
    ...state,
    useFractionalBaseBonuses: Boolean(enabled),
  };
}

export function setFavoredClassBonus(
  state: CharacterBuilderState,
  bonus: "hp" | "skill" | "none",
  favoredClassTag?: string | null,
): CharacterBuilderState {
  return {
    ...state,
    favoredClassBonus: bonus,
    ...(favoredClassTag !== undefined
      ? { favoredClassTag: favoredClassTag ? normalizeClassTag(favoredClassTag) : null }
      : {}),
  };
}

export function setUseBackgroundSkills(
  state: CharacterBuilderState,
  enabled: boolean,
): CharacterBuilderState {
  return {
    ...state,
    useBackgroundSkills: Boolean(enabled),
  };
}

export function setPrestigeClassLevel(
  state: CharacterBuilderState,
  prestigeId: string,
  level: number,
): CharacterBuilderState {
  const normId = normalizePrestigeClassId(prestigeId);
  if (!normId) return state;
  const spec = PRESTIGE_CLASS_CATALOG[normId]!;
  const safeLvl = Number.isFinite(level) ? Math.trunc(level) : 0;
  const nextLevels: Record<string, number> = { ...sanitizePrestigeClassLevels(state.prestigeClassLevels) };
  const nextTargets: Record<string, string> = { ...sanitizePrestigeCastingTargets(state.prestigeCastingTargets) };

  if (safeLvl <= 0) {
    delete nextLevels[normId];
    delete nextTargets[normId];
  } else {
    nextLevels[normId] = clampInt(safeLvl, 1, spec.maxLevels);
  }

  return {
    ...state,
    prestigeClassLevels: nextLevels,
    prestigeCastingTargets: nextTargets,
  };
}

export function setPrestigeCastingTarget(
  state: CharacterBuilderState,
  prestigeId: string,
  targetClassTag: string,
): CharacterBuilderState {
  const normId = normalizePrestigeClassId(prestigeId);
  if (!normId) return state;
  const nextTargets: Record<string, string> = { ...sanitizePrestigeCastingTargets(state.prestigeCastingTargets) };
  const cleaned = parsePrestigeTargets(targetClassTag);
  if (cleaned.length === 0) {
    delete nextTargets[normId];
  } else {
    nextTargets[normId] = cleaned.join(",");
  }
  return {
    ...state,
    prestigeCastingTargets: nextTargets,
  };
}

export function setPrestigeSpecialConfirmations(
  state: CharacterBuilderState,
  confirmations: PrestigeSpecialConfirmations,
): CharacterBuilderState {
  return {
    ...state,
    prestigeSpecialConfirmations: {
      ...(state.prestigeSpecialConfirmations ?? {}),
      ...(confirmations.completedAssassinKill !== undefined
        ? { completedAssassinKill: Boolean(confirmations.completedAssassinKill) }
        : {}),
      ...(confirmations.passedHellknightTest !== undefined
        ? { passedHellknightTest: Boolean(confirmations.passedHellknightTest) }
        : {}),
    },
  };
}

export function setFavoredPrestigeClass(
  state: CharacterBuilderState,
  prestigeId: string | null,
): CharacterBuilderState {
  if (prestigeId === null || prestigeId.trim().length === 0) {
    return {
      ...state,
      favoredPrestigeClassId: null,
    };
  }
  const normId = normalizePrestigeClassId(prestigeId);
  if (!normId) return state;
  return {
    ...state,
    favoredPrestigeClassId: normId,
  };
}

export function setPrestigiousSpellcasterCount(
  state: CharacterBuilderState,
  count: number,
): CharacterBuilderState {
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return {
    ...state,
    prestigiousSpellcasterCount: safeCount,
  };
}

export function setVigilanteSpecialization(
  state: CharacterBuilderState,
  specialization: VigilanteSpecialization,
): CharacterBuilderState {
  const safeSpec: VigilanteSpecialization = specialization === "avenger" ? "avenger" : "stalker";
  return {
    ...state,
    vigilanteSpecialization: safeSpec,
  };
}

export function selectClass(
  state: CharacterBuilderState,
  classTag: string,
  level = 1,
  options?: { readonly mode?: "replace" | "set"; readonly index?: CompiledRuleIndex },
): CharacterBuilderState {
  const normTag = normalizeClassTag(classTag);
  if (!normTag) return state;
  const clampedLevel = clampInt(level, 1, 20);
  const mode = options?.mode ?? "replace";

  let nextClassLevels: Record<string, number>;
  if (mode === "set") {
    nextClassLevels = { ...state.classLevels, [normTag]: clampedLevel };
  } else {
    nextClassLevels = { [normTag]: clampedLevel };
  }

  // Keep archetypes belonging to any class still present in nextClassLevels
  const activeClassSet = new Set(Object.keys(nextClassLevels));
  for (const c of [...activeClassSet]) {
    if (c.startsWith("unchained_")) activeClassSet.add(c.slice("unchained_".length));
  }
  const index = options?.index ?? getDefaultCompiledRuleIndex();
  const nextArchetypes = state.activeArchetypeIds.filter((archId) => {
    const compiled = index.getCompiledArchetype(archId);
    if (compiled) {
      return activeClassSet.has(normalizeClassTag(compiled.baseClassTag));
    }
    const parts = archId.split(":");
    return parts.length >= 2 && activeClassSet.has(normalizeClassTag(parts[1]!));
  });

  const def = resolveClassDef(normTag);
  const nextStartingClassTag =
    mode === "set" && state.startingClassTag && nextClassLevels[state.startingClassTag]
      ? state.startingClassTag
      : normTag;
  return {
    ...state,
    primaryClassTag: normTag,
    startingClassTag: nextStartingClassTag,
    classLevels: nextClassLevels,
    activeArchetypeIds: nextArchetypes,
    lastFeedback: {
      kind: "accepted",
      code: "class-selected",
      message: `Set class to ${def.name} ${clampedLevel}.`,
      reasons: [],
    },
  };
}

export function toggleArchetype(
  state: CharacterBuilderState,
  archetypeIdOrName: string,
  index: CompiledRuleIndex = getDefaultCompiledRuleIndex(),
): CharacterBuilderState {
  const compiled = index.getCompiledArchetype(archetypeIdOrName);
  const canonicalId = compiled?.archetypeId ?? archetypeIdOrName.trim();
  if (!canonicalId) return state;

  const lowerId = canonicalId.toLowerCase();
  const exists = state.activeArchetypeIds.some((id) => id.toLowerCase() === lowerId);

  const nextArchetypes = exists
    ? state.activeArchetypeIds.filter((id) => id.toLowerCase() !== lowerId)
    : [...state.activeArchetypeIds, canonicalId];

  const draft: CharacterBuilderState = {
    ...state,
    activeArchetypeIds: nextArchetypes,
  };

  const diffInfo = computeArchetypeDiffMatrix(draft, index);
  const label = compiled?.name ?? humanizeSlug(canonicalId);

  if (diffInfo.allConflicts.length > 0) {
    return {
      ...draft,
      lastFeedback: {
        kind: "conflict",
        code: "archetype-conflict",
        message: `Archetype conflict detected after toggling ${label}.`,
        reasons: diffInfo.allConflicts.map((c) => c.message),
      },
    };
  }

  return {
    ...draft,
    lastFeedback: {
      kind: "accepted",
      code: exists ? "archetype-removed" : "archetype-added",
      message: exists ? `Removed archetype ${label}.` : `Applied archetype ${label}.`,
      reasons: [],
    },
  };
}

export function setAbilityScores(
  state: CharacterBuilderState,
  scores: Partial<Record<AbilityKey, number>>,
  options?: {
    readonly racialAbilityBonus?: AbilityKey | null;
    readonly levelAbilityIncreases?: Partial<Record<AbilityKey, number>>;
    readonly pointBuyBudget?: number;
    readonly abilityGenMode?: AbilityGenMode;
  },
): CharacterBuilderState {
  const nextBase: Record<AbilityKey, number> = { ...state.baseAbilities };
  for (const key of ABILITY_KEYS) {
    const val = scores[key];
    if (val !== undefined && Number.isFinite(val)) {
      nextBase[key] = clampInt(val, 1, 30);
    }
  }

  const nextLevelInc: Record<AbilityKey, number> = { ...state.levelAbilityIncreases };
  if (options?.levelAbilityIncreases) {
    for (const key of ABILITY_KEYS) {
      const val = options.levelAbilityIncreases[key];
      if (val !== undefined && Number.isFinite(val)) {
        nextLevelInc[key] = clampInt(val, 0, 10);
      }
    }
  }

  const race = resolveRaceDef(state.raceId);
  const nextRacialBonus =
    options?.racialAbilityBonus !== undefined
      ? (race.flexibleBonusCount > 0 ? options.racialAbilityBonus : null)
      : state.racialAbilityBonus;

  return {
    ...state,
    baseAbilities: nextBase,
    levelAbilityIncreases: nextLevelInc,
    racialAbilityBonus: nextRacialBonus,
    ...(options?.pointBuyBudget !== undefined
      ? { pointBuyBudget: clampInt(options.pointBuyBudget, 10, 40) }
      : {}),
    ...(options?.abilityGenMode !== undefined
      ? { abilityGenMode: options.abilityGenMode }
      : {}),
  };
}

export function allocateSkillRanks(
  state: CharacterBuilderState,
  ranks: Readonly<Record<string, number>>,
): CharacterBuilderState {
  const nextRanks: Record<string, number> = { ...state.skillRanks };
  const clearedSet = new Set<string>(state.clearedSkillKeys ?? []);
  for (const [skillKey, rawVal] of Object.entries(ranks)) {
    const trimmed = skillKey.trim();
    if (!trimmed) continue;
    const val = clampInt(rawVal, 0, 20);
    if (val <= 0) {
      delete nextRanks[trimmed];
      clearedSet.add(trimmed);
    } else {
      nextRanks[trimmed] = val;
      clearedSet.delete(trimmed);
    }
  }

  return {
    ...state,
    skillRanks: nextRanks,
    ...(clearedSet.size > 0 ? { clearedSkillKeys: Array.from(clearedSet) } : { clearedSkillKeys: [] }),
  };
}

export function setRulesetVariant(
  state: CharacterBuilderState,
  variant: RulesetVariant,
  index: CompiledRuleIndex = getDefaultCompiledRuleIndex(),
): CharacterBuilderState {
  if (state.rulesetVariant === variant) return state;

  const removedNames: string[] = [];
  const nextSelectedFeats: SelectedBuilderFeat[] = [];

  for (const feat of state.selectedFeats) {
    const normId = normalizeFeatId(feat.featId);
    if (variant === "eitr_2021" && isEitrRemovedFeat(normId)) {
      removedNames.push(feat.name);
      continue;
    }
    if (variant === "paizo_1pp" && EITR_EXCLUSIVE_SET.has(normId)) {
      removedNames.push(feat.name);
      continue;
    }
    nextSelectedFeats.push(feat);
  }

  // Re-validate stored ChoiceSet selections per pickId for weapon-group <-> single-weapon transitions
  const nextChoices: Record<string, string> = {};
  const reconciledFeats: SelectedBuilderFeat[] = nextSelectedFeats.map((feat) => {
    const normFeat = normalizeFeatId(feat.featId);
    const rule = getChoiceSetRuleForFeat(normFeat, feat.name, variant, index);
    const rawVal =
      (rule ? state.choiceSelections[getChoiceStorageKey(feat.pickId, rule.flag)] : undefined) ??
      state.choiceSelections[getChoiceStorageKey(feat.pickId, "weaponGroup")] ??
      state.choiceSelections[getChoiceStorageKey(feat.pickId, "weapon")] ??
      state.choiceSelections[feat.pickId] ??
      feat.choiceValue ??
      "";
    if (!rawVal) {
      return {
        pickId: feat.pickId,
        featId: feat.featId,
        name: feat.name,
        takenLevel: feat.takenLevel,
      };
    }
    if (!rule) {
      nextChoices[getChoiceStorageKey(feat.pickId, "choice")] = rawVal;
      return { ...feat, choiceValue: rawVal };
    }
    const options = Array.isArray(rule.choices)
      ? rule.choices.map((c) => ({ value: c.value, label: c.label }))
      : resolveChoiceOptionsForQuery(rule.choices.query);
    const normalizedVal = normalizeChoiceValue(rawVal, options);
    if (options.some((o) => o.value === normalizedVal)) {
      nextChoices[getChoiceStorageKey(feat.pickId, rule.flag)] = normalizedVal;
      return { ...feat, choiceValue: normalizedVal };
    }
    // Incompatible single-weapon selection under EitR weapon-group upgrade is intentionally cleared
    // so the builder prompts the player to choose a Fighter Weapon Group.
    return {
      pickId: feat.pickId,
      featId: feat.featId,
      name: feat.name,
      takenLevel: feat.takenLevel,
    };
  });

  const label = variant === "eitr_2021" ? "Elephant in the Room (2021)" : "Paizo 1PP RAW";
  return {
    ...state,
    rulesetVariant: variant,
    selectedFeats: reconciledFeats,
    choiceSelections: nextChoices,
    lastFeedback: {
      kind: "info",
      code: "ruleset-changed",
      message: `Switched ruleset to ${label}.`,
      reasons:
        removedNames.length > 0
          ? [`Removed incompatible feats: ${removedNames.join(", ")}.`]
          : [],
    },
  };
}

const FALLBACK_REPEATABLE_NO_CHOICE: ReadonlySet<string> = new Set([
  "feat:extra_rage",
  "feat:extra_ki",
  "feat:extra_channel",
  "feat:extra_performance",
  "feat:fleet",
  "feat:extra_bombs",
  "feat:extra_lay_on_hands",
  "feat:extra_panache",
  "feat:extra_arcane_pool",
  "feat:extra_bane",
]);

const FALLBACK_REPEATABLE_DISTINCT_CHOICE: ReadonlySet<string> = new Set([
  "feat:weapon_focus",
  "feat:greater_weapon_focus",
  "feat:weapon_specialization",
  "feat:greater_weapon_specialization",
  "feat:spell_focus",
  "feat:greater_spell_focus",
  "feat:skill_focus",
  "feat:improved_critical",
  "feat:exotic_weapon_proficiency",
  "feat:martial_weapon_proficiency",
  "feat:elemental_focus",
  "feat:greater_elemental_focus",
  "feat:spell_specialization",
]);

function resolveFeatRepeatability(
  normFeatId: string,
  compiled: CompiledFeatPrereqNode | undefined,
): { readonly repeatable: boolean; readonly requiresDistinctChoice: boolean } {
  if (compiled?.repeatable !== undefined) {
    return {
      repeatable: Boolean(compiled.repeatable),
      requiresDistinctChoice: Boolean(compiled.requiresDistinctChoice),
    };
  }
  if (FALLBACK_REPEATABLE_NO_CHOICE.has(normFeatId)) {
    return { repeatable: true, requiresDistinctChoice: false };
  }
  if (FALLBACK_REPEATABLE_DISTINCT_CHOICE.has(normFeatId)) {
    return { repeatable: true, requiresDistinctChoice: true };
  }
  return { repeatable: false, requiresDistinctChoice: false };
}

function normalizePickChoiceForComparison(
  featId: string,
  featName: string,
  rawChoice: string | null | undefined,
  rulesetVariant: RulesetVariant,
  index: CompiledRuleIndex,
): string {
  const trimmed = String(rawChoice ?? "").trim();
  if (!trimmed) return "";
  const rule = getChoiceSetRuleForFeat(featId, featName, rulesetVariant, index);
  if (!rule) return trimmed.toLowerCase();
  const choiceOptions = Array.isArray(rule.choices)
    ? rule.choices.map((c) => ({ value: c.value, label: c.label }))
    : resolveChoiceOptionsForQuery(rule.choices.query);
  return normalizeChoiceValue(trimmed, choiceOptions).trim().toLowerCase();
}

function getStoredChoiceForPick(
  pick: SelectedBuilderFeat,
  choiceSelections: Readonly<Record<string, string>>,
  rulesetVariant: RulesetVariant,
  index: CompiledRuleIndex,
): string {
  const rule = getChoiceSetRuleForFeat(pick.featId, pick.name, rulesetVariant, index);
  const raw =
    (rule ? choiceSelections[getChoiceStorageKey(pick.pickId, rule.flag)] : undefined) ??
    choiceSelections[getChoiceStorageKey(pick.pickId, "weaponGroup")] ??
    choiceSelections[getChoiceStorageKey(pick.pickId, "weapon")] ??
    choiceSelections[pick.pickId] ??
    pick.choiceValue ??
    "";
  return normalizePickChoiceForComparison(pick.featId, pick.name, raw, rulesetVariant, index);
}

export function pickFeat(
  state: CharacterBuilderState,
  featIdOrName: string,
  options?: {
    readonly pickId?: string;
    readonly takenLevel?: number;
    readonly choiceValue?: string;
    readonly index?: CompiledRuleIndex;
    readonly force?: boolean;
  },
): CharacterBuilderState {
  const index = options?.index ?? getDefaultCompiledRuleIndex();
  const compiled = index.getCompiledFeatPrereq(featIdOrName);
  const normId = compiled ? normalizeFeatId(compiled.featId) : normalizeFeatId(featIdOrName);
  const featName = compiled?.name ?? humanizeSlug(normId);
  const existingPicksForFeat = state.selectedFeats.filter((f) => normalizeFeatId(f.featId) === normId);
  const { repeatable: isRepeatable, requiresDistinctChoice } = resolveFeatRepeatability(normId, compiled);

  if (existingPicksForFeat.length > 0) {
    if (!isRepeatable) {
      return {
        ...state,
        lastFeedback: {
          kind: "blocked",
          code: "feat-already-selected",
          message: `${featName} is already selected and cannot be taken multiple times.`,
          reasons: [`${featName} is not repeatable.`],
        },
      };
    }

    if (requiresDistinctChoice && options?.choiceValue !== undefined) {
      const candidateNorm = normalizePickChoiceForComparison(
        normId,
        featName,
        options.choiceValue,
        state.rulesetVariant,
        index,
      );
      if (candidateNorm) {
        const hasDupChoice = existingPicksForFeat.some(
          (p) => getStoredChoiceForPick(p, state.choiceSelections, state.rulesetVariant, index) === candidateNorm,
        );
        if (hasDupChoice) {
          return {
            ...state,
            lastFeedback: {
              kind: "blocked",
              code: "duplicate-feat-choice",
              message: `${featName} (${options.choiceValue}) is already selected.`,
              reasons: [`${featName} requires a distinct choice each time it is taken.`],
            },
          };
        }
      }
    }
  }

  // Strict 1PP isolation: reject EitR-exclusive feats under paizo_1pp
  if (
    !options?.force &&
    state.rulesetVariant === "paizo_1pp" &&
    (compiled?.rulesetScope === "eitr_2021" || EITR_EXCLUSIVE_SET.has(normId))
  ) {
    const reason = `${featName} is exclusive to optional Elephant in the Room (2021) and unavailable under Paizo 1PP RAW.`;
    return {
      ...state,
      lastFeedback: {
        kind: "blocked",
        code: "eitr-exclusive-in-1pp",
        message: `Cannot pick ${featName}.`,
        reasons: [reason],
      },
    };
  }

  // EitR 2021 removal block
  if (
    !options?.force &&
    state.rulesetVariant === "eitr_2021" &&
    (compiled?.eitrStatus === "removed" || isEitrRemovedFeat(normId))
  ) {
    const removedMeta = index
      .getEitrOverrides()
      ?.removedFeats.find((r) => normalizeFeatId(r.featId) === normId);
    const reason = removedMeta
      ? `${featName} is removed under EitR 2021 — replaced by ${removedMeta.replacedBy}.`
      : `${featName} is removed under Elephant in the Room (2021).`;
    return {
      ...state,
      lastFeedback: {
        kind: "blocked",
        code: "eitr-removed",
        message: `Cannot pick ${featName}.`,
        reasons: [reason],
      },
    };
  }

  const archInfo = computeArchetypeDiffMatrix(state, index);
  const derived = computeDerivedMechanics(state, archInfo);
  const takenLevel = clampInt(options?.takenLevel ?? derived.level, 1, 20);

  if (!options?.force && compiled?.firstLevelOnly && takenLevel > 1) {
    return {
      ...state,
      lastFeedback: {
        kind: "blocked",
        code: "first-level-only",
        message: `Cannot pick ${featName} at level ${takenLevel}.`,
        reasons: [`${featName} can only be taken at 1st level.`],
      },
    };
  }

  if (!options?.force && compiled) {
    const choiceWeapon = options?.choiceValue?.trim();
    const prereqState: ActorPrerequisiteState = choiceWeapon
      ? { ...derived.actorPrereqState, selectedWeapon: choiceWeapon }
      : derived.actorPrereqState;
    const check = checkEitrFeatLegality(toFeatDefinition(compiled), prereqState);
    const missing = check.missingPrerequisites.length > 0
      ? collectPlainEnglishMissingPrereqs(
          compiled,
          choiceWeapon ? { ...derived, actorPrereqState: prereqState } : derived,
          archInfo,
          state.rulesetVariant,
          index,
        )
      : [];

    if (
      missing.length === 0 &&
      compiled.casterLevelMin !== undefined &&
      derived.maxTrueCasterLevel < compiled.casterLevelMin
    ) {
      const clText = `Requires Caster Level ${compiled.casterLevelMin}`;
      missing.push(
        derived.hasAlchemistExtracts
          ? `${clText} — Alchemist extracts do not qualify`
          : clText,
      );
    }

    if (missing.length > 0) {
      return {
        ...state,
        lastFeedback: {
          kind: "blocked",
          code: "feat-prereq-unmet",
          message: `Cannot pick ${featName}: prerequisites not met.`,
          reasons: missing,
        },
      };
    }

    if (check.archetypeConflicts.length > 0 || archInfo.allConflicts.length > 0) {
      return {
        ...state,
        lastFeedback: {
          kind: "blocked",
          code: "archetype-conflict",
          message: `Resolve archetype conflicts before selecting ${featName}.`,
          reasons: archInfo.allConflicts.map((c) => c.message),
        },
      };
    }
  }

  const existingPickIds = new Set(state.selectedFeats.map((f) => f.pickId));
  const requestedPickId = options?.pickId?.trim();
  const pickId = requestedPickId && !existingPickIds.has(requestedPickId)
    ? requestedPickId
    : makeUniquePickId(normId, existingPickIds);

  let nextState: CharacterBuilderState = {
    ...state,
    selectedFeats: [
      ...state.selectedFeats,
      { pickId, featId: normId, name: featName, takenLevel },
    ],
    lastFeedback: {
      kind: "accepted",
      code: "feat-picked",
      message: `Added feat ${featName}.`,
      reasons: [],
    },
  };

  if (options?.choiceValue) {
    nextState = resolveChoiceSet(nextState, pickId, options.choiceValue, { index, pickId });
  }

  return nextState;
}

export function unpickFeat(
  state: CharacterBuilderState,
  pickIdOrFeatId: string,
): CharacterBuilderState {
  // Primary lookup: exact stable `pickId` (Master Spec v2.5 L5.3)
  let targetIndex = state.selectedFeats.findIndex((f) => f.pickId === pickIdOrFeatId);
  if (targetIndex < 0) {
    // Backward-compatible fallback: remove the latest pick matching `featId`
    const normId = normalizeFeatId(pickIdOrFeatId);
    for (let i = state.selectedFeats.length - 1; i >= 0; i -= 1) {
      if (normalizeFeatId(state.selectedFeats[i]!.featId) === normId) {
        targetIndex = i;
        break;
      }
    }
  }
  if (targetIndex < 0) return state;

  const removedPick = state.selectedFeats[targetIndex]!;
  const nextFeats = state.selectedFeats.filter((_, idx) => idx !== targetIndex);
  const remainingSameFeat = nextFeats.some(
    (f) => normalizeFeatId(f.featId) === normalizeFeatId(removedPick.featId),
  );

  const nextChoices: Record<string, string> = {};
  for (const [k, v] of Object.entries(state.choiceSelections)) {
    const prefix = k.includes("::") ? k.split("::")[0]! : k;
    if (prefix === removedPick.pickId) continue;
    if (!remainingSameFeat && normalizeFeatId(prefix) === normalizeFeatId(removedPick.featId)) {
      continue;
    }
    nextChoices[k] = v;
  }

  return {
    ...state,
    selectedFeats: nextFeats,
    choiceSelections: nextChoices,
  };
}

export function resolveChoiceSet(
  state: CharacterBuilderState,
  pickIdOrFeatIdOrKey: string,
  value: string,
  options?: { readonly pickId?: string; readonly flag?: string; readonly index?: CompiledRuleIndex },
): CharacterBuilderState {
  const index = options?.index ?? getDefaultCompiledRuleIndex();
  const [rawSubject, embeddedFlag] = pickIdOrFeatIdOrKey.includes("::")
    ? pickIdOrFeatIdOrKey.split("::")
    : [pickIdOrFeatIdOrKey, undefined];

  const requestedPickId = options?.pickId ?? rawSubject ?? pickIdOrFeatIdOrKey;
  let targetPick = state.selectedFeats.find((f) => f.pickId === requestedPickId);

  if (!targetPick) {
    const normFeat = normalizeFeatId(rawSubject ?? pickIdOrFeatIdOrKey);
    // Prefer an unresolved pick of that featId, else the first matching pick
    const matching = state.selectedFeats.filter((f) => normalizeFeatId(f.featId) === normFeat);
    targetPick =
      matching.find((p) => !getStoredChoiceForPick(p, state.choiceSelections, state.rulesetVariant, index)) ??
      matching[0];
  }

  const normFeat = targetPick
    ? normalizeFeatId(targetPick.featId)
    : normalizeFeatId(rawSubject ?? pickIdOrFeatIdOrKey);
  const compiled = index.getCompiledFeatPrereq(normFeat);
  const featName = targetPick?.name ?? compiled?.name ?? humanizeSlug(normFeat);

  const rule = getChoiceSetRuleForFeat(normFeat, featName, state.rulesetVariant, index);
  const flag = options?.flag ?? rule?.flag ?? embeddedFlag ?? "choice";

  let normalizedValue = value.trim();
  let displayLabel = normalizedValue;

  if (rule) {
    const choiceOptions = Array.isArray(rule.choices)
      ? rule.choices.map((c) => ({ value: c.value, label: c.label }))
      : resolveChoiceOptionsForQuery(rule.choices.query, rule.choices, index);
    normalizedValue = normalizeChoiceValue(normalizedValue, choiceOptions);
    const matched = choiceOptions.find((o) => o.value === normalizedValue);
    if (matched) {
      displayLabel = matched.label;
    }
  }

  // Reject duplicate choice across repeated picks when requiresDistinctChoice === true
  const { requiresDistinctChoice: choiceMustBeDistinct } = resolveFeatRepeatability(normFeat, compiled);
  if (targetPick && choiceMustBeDistinct && normalizedValue.length > 0) {
    const normCandidate = normalizedValue.toLowerCase();
    const dupPick = state.selectedFeats.find(
      (p) =>
        p.pickId !== targetPick!.pickId &&
        normalizeFeatId(p.featId) === normFeat &&
        getStoredChoiceForPick(p, state.choiceSelections, state.rulesetVariant, index) === normCandidate,
    );
    if (dupPick) {
      return {
        ...state,
        lastFeedback: {
          kind: "blocked",
          code: "duplicate-feat-choice",
          message: `${featName} (${displayLabel}) is already selected on another pick.`,
          reasons: [`${featName} requires a distinct choice for each pick.`],
        },
      };
    }
  }

  const subjectKey = targetPick ? targetPick.pickId : normFeat;
  const key = getChoiceStorageKey(subjectKey, flag);
  const nextSelections: Record<string, string> = { ...state.choiceSelections };

  // Clean older flag aliases ONLY for this specific pickId (leaving sibling picks untouched!)
  for (const existingKey of Object.keys(nextSelections)) {
    const existingPrefix = existingKey.includes("::") ? existingKey.split("::")[0]! : existingKey;
    if (targetPick) {
      if (existingPrefix === targetPick.pickId) {
        delete nextSelections[existingKey];
      }
    } else if (normalizeFeatId(existingPrefix) === normFeat) {
      delete nextSelections[existingKey];
    }
  }
  if (normalizedValue.length > 0) {
    nextSelections[key] = normalizedValue;
  }

  const nextSelectedFeats = targetPick
    ? state.selectedFeats.map((p) =>
        p.pickId === targetPick!.pickId
          ? { ...p, choiceValue: normalizedValue.length > 0 ? normalizedValue : null }
          : p,
      )
    : state.selectedFeats;

  return {
    ...state,
    selectedFeats: nextSelectedFeats,
    choiceSelections: nextSelections,
    lastFeedback: {
      kind: "accepted",
      code: "choice-resolved",
      message: normalizedValue.length > 0
        ? `Selected ${displayLabel} for ${featName}.`
        : `Cleared selection for ${featName}.`,
      reasons: [],
    },
  };
}

export function setFeatBrowserFilter(
  state: CharacterBuilderState,
  patch: Partial<FeatBrowserFilterState>,
): CharacterBuilderState {
  return {
    ...state,
    featFilter: {
      ...state.featFilter,
      ...patch,
      maxVisible: clampInt(patch.maxVisible ?? state.featFilter.maxVisible, 1, 3000),
    },
  };
}

export function toggleBuilderSpell(
  state: CharacterBuilderState,
  spellId: string,
): CharacterBuilderState {
  const trimmed = spellId.trim();
  if (!trimmed) return state;
  const exists = state.selectedSpellIds.includes(trimmed);
  return {
    ...state,
    selectedSpellIds: exists
      ? state.selectedSpellIds.filter((s) => s !== trimmed)
      : [...state.selectedSpellIds, trimmed],
  };
}

export function setBenchpressingStatOverrides(
  state: CharacterBuilderState,
  overrides: Readonly<Partial<Record<BenchpressingMetric, number | null>>>,
): CharacterBuilderState {
  return {
    ...state,
    statOverrides: { ...state.statOverrides, ...overrides },
  };
}

/* -------------------------------------------------------------------------- */
/*  Prepare ApplicationV2 Render Context                                      */
/* -------------------------------------------------------------------------- */

export function prepareCharacterBuilderContext(
  state: CharacterBuilderState,
  index: CompiledRuleIndex = getDefaultCompiledRuleIndex(),
  options?: PrepareCharacterBuilderContextOptions,
): CharacterBuilderContext {
  const race = resolveRaceDef(state.raceId);
  const primaryClass = resolveClassDef(state.primaryClassTag);
  const archInfo = computeArchetypeDiffMatrix(state, index);
  const derived = computeDerivedMechanics(state, archInfo, index);
  const benchEval = evaluateBenchpressingForBuilder(state, derived);
  const benchPanel = buildBenchpressingPanel(state, derived, benchEval);

  // Ability score rows & Point Buy calculation
  let pointBuySpent = 0;
  let customRange = false;
  const abilityRows: BuilderAbilityRowView[] = ABILITY_KEYS.map((key) => {
    const base = state.baseAbilities[key];
    const racial = derived.racialMods[key];
    const levelBonus = state.levelAbilityIncreases[key];
    const abpBonus = derived.abpAbilityBonuses[key];
    const total = derived.abilities[key];
    const modifier = derived.abilityMods[key];
    const cost = POINT_BUY_COSTS[base] ?? null;
    if (cost === null) {
      customRange = true;
    } else {
      pointBuySpent += cost;
    }
    return {
      key,
      shortLabel: key.toUpperCase(),
      label: ABILITY_LABELS[key],
      base,
      racial,
      levelBonus,
      ...(derived.abpProfile?.enabled && abpBonus > 0 ? { abpBonus } : {}),
      total,
      modifier,
      formattedModifier: formatSigned(modifier),
      pointCost: cost,
      isFlexibleSelected: race.flexibleBonusCount > 0 && state.racialAbilityBonus === key,
    };
  });

  // Class skills union across all active base classes, prestige classes, and archetype overrides
  const classSkillSet = new Set<string>();
  for (const [clsTag, lv] of Object.entries(state.classLevels)) {
    if (lv <= 0) continue;
    const def = resolveClassDef(clsTag);
    const normCls = normalizeClassTag(def.tag);
    const removedSet = new Set(
      (archInfo.classSkillsRemoveOverrides.get(normCls) ?? []).map((s) => s.trim().toLowerCase()),
    );
    for (const sk of def.classSkills) {
      const skLow = sk.toLowerCase();
      if (!removedSet.has(skLow)) {
        classSkillSet.add(skLow);
      }
    }
    for (const added of archInfo.classSkillsAddOverrides.get(normCls) ?? []) {
      const aLow = added.trim().toLowerCase();
      if (aLow) classSkillSet.add(aLow);
    }
  }
  for (const [pId, pLvl] of Object.entries(sanitizePrestigeClassLevels(state.prestigeClassLevels))) {
    if (pLvl <= 0) continue;
    const spec = PRESTIGE_CLASS_CATALOG[pId];
    if (!spec) continue;
    for (const sk of spec.classSkills) {
      classSkillSet.add(sk.toLowerCase());
    }
  }

  // Skill rows + track mapped keys so unmapped/custom skillRanks keys also count toward budget & rank cap
  let skillsSpent = 0;
  const mappedSkillRankKeys = new Set<string>();
  const skillRows: BuilderSkillRowView[] = BUILDER_SKILLS.map((sk) => {
    const ranks = state.skillRanks[sk.key] ?? state.skillRanks[sk.name] ?? 0;
    mappedSkillRankKeys.add(sk.key);
    mappedSkillRankKeys.add(sk.name);
    skillsSpent += ranks;
    const skNameLower = sk.name.toLowerCase();
    const isClassSkill =
      classSkillSet.has(skNameLower)
      || (sk.key.startsWith("perform_") && classSkillSet.has("perform"))
      || (sk.key.startsWith("profession_") && classSkillSet.has("profession"));
    const classBonus = isClassSkill && ranks > 0 ? 3 : 0;
    const abMod = derived.abilityMods[sk.ability];
    const total = ranks + abMod + classBonus;
    return {
      key: sk.key,
      name: sk.name,
      ability: sk.ability,
      abilityShort: sk.ability.toUpperCase(),
      isClassSkill,
      trainedOnly: sk.trainedOnly,
      ranks,
      abilityMod: abMod,
      classBonus,
      total,
      formattedTotal: formatSigned(total),
      exceedsMaxRank: ranks > derived.level,
    };
  });
  const unmappedOverCapSkills: Array<{ readonly key: string; readonly ranks: number }> = [];
  for (const [rawKey, rawVal] of Object.entries(state.skillRanks)) {
    if (mappedSkillRankKeys.has(rawKey)) continue;
    const ranks = Math.max(0, Math.trunc(Number(rawVal) || 0));
    if (ranks <= 0) continue;
    skillsSpent += ranks;
    if (ranks > derived.level) {
      unmappedOverCapSkills.push({ key: rawKey, ranks });
    }
  }

  // Evaluate the live 2,938-feat DAG catalog
  const selectedIds = new Set(state.selectedFeats.map((f) => normalizeFeatId(f.featId)));
  const catalogNodes = index.getAllCompiledFeatPrereqs().filter((node) => {
    if (state.rulesetVariant === "paizo_1pp" && node.rulesetScope === "eitr_2021") {
      return false;
    }
    return true;
  });

  const featById = new Map<string, BuilderFeatRowView>();
  const allFeatRows: BuilderFeatRowView[] = new Array(catalogNodes.length);
  for (let i = 0; i < catalogNodes.length; i += 1) {
    const row = buildFeatRow(
      catalogNodes[i]!,
      state,
      derived,
      archInfo,
      benchEval,
      selectedIds,
      index,
      options?.featSummaryMap,
    );
    allFeatRows[i] = row;
    featById.set(row.featId, row);
  }

  // Selected feats & active ChoiceSet prompts (keyed per stable `pickId` — Master Spec v2.5 L5.3)
  const selectedFeats: BuilderFeatRowView[] = state.selectedFeats.map((sf) => {
    const normId = normalizeFeatId(sf.featId);
    const compiledNode = index.getCompiledFeatPrereq(normId);
    const existing = featById.get(normId);
    const prompt = buildChoiceSetPromptView(
      normId,
      sf.name,
      state.rulesetVariant,
      state.choiceSelections,
      index,
      {
        pickId: sf.pickId,
        pickChoiceValue: sf.choiceValue ?? null,
        allowLegacyFeatKey: false,
      },
    );
    const displayName = prompt?.adjustedFeatName ?? sf.name;
    if (existing) {
      return {
        ...existing,
        pickId: sf.pickId,
        name: displayName,
        selected: true,
        hasChoiceSet: prompt !== null,
        choiceSetPrompt: prompt,
      };
    }
    return {
      pickId: sf.pickId,
      featId: normId,
      name: displayName,
      types: ["general"],
      primaryType: "general",
      status: "available",
      statusClass: "is-available",
      statusLabel: "Selected",
      selected: true,
      selectable: Boolean(compiledNode?.repeatable),
      legal: true,
      repeatable: Boolean(compiledNode?.repeatable),
      requiresDistinctChoice: Boolean(compiledNode?.requiresDistinctChoice),
      missingPrerequisites: [],
      hasMissingPrerequisites: false,
      eitrStatus: "retained",
      eitrNote: null,
      eitrWeaponGroupUpgrade:
        state.rulesetVariant === "eitr_2021" &&
        isWeaponGroupScopedUnderEitr(normId, state.rulesetVariant),
      improvesMetrics: inferFeatMetricImpacts(normId, index),
      recommendationBadge: "NEUTRAL",
      shortBadgeLabel: null,
      recommendationReason: null,
      summary: options?.featSummaryMap?.[normId] ?? null,
      isDowngradedForImbalance: false,
      isPromotedForDefenseHole: false,
      hasChoiceSet: prompt !== null,
      choiceSetPrompt: prompt,
      sourceBook: null,
    };
  });

  const activeChoiceSets: BuilderChoiceSetPromptView[] = [];
  for (const sf of selectedFeats) {
    if (sf.choiceSetPrompt) {
      activeChoiceSets.push(sf.choiceSetPrompt);
    }
  }
  const unresolvedChoiceSetCount = activeChoiceSets.filter((c) => c.unresolved).length;

  // Filter & prioritize visible feat rows:
  // Defense-hole fixes (e.g. Iron Will on AC-39/Will+4) sort FIRST;
  // Imbalance-downgraded feats (e.g. Dodge/Shield Focus) sort BELOW healthy recommendations!
  const searchLower = state.featFilter.search.trim().toLowerCase();
  const typeLower = state.featFilter.featType.trim().toLowerCase();
  const statusFilter = state.featFilter.statusFilter;

  const filteredFeats = allFeatRows.filter((row) => {
    if (statusFilter !== "all" && row.status !== statusFilter) return false;
    if (typeLower && !row.types.some((t) => t.toLowerCase() === typeLower)) return false;
    if (searchLower && !row.name.toLowerCase().includes(searchLower) && !row.featId.includes(searchLower)) {
      return false;
    }
    return true;
  });

  const featPriorityRank = (row: BuilderFeatRowView): number => {
    if (row.isPromotedForDefenseHole && row.legal) return 0;
    if (row.status === "recommended") return 1;
    if (row.status === "eitr-consolidated" && !row.isDowngradedForImbalance) return 2;
    if (row.status === "available" && !row.isDowngradedForImbalance) return 3;
    if (row.isDowngradedForImbalance) return 4;
    if (row.status === "unavailable") return 5;
    return 6; // eitr-removed
  };

  filteredFeats.sort((a, b) => {
    const rankDiff = featPriorityRank(a) - featPriorityRank(b);
    if (rankDiff !== 0) return rankDiff;
    return a.name.localeCompare(b.name);
  });

  const visibleFeats = filteredFeats.slice(0, state.featFilter.maxVisible);

  // Step 5: Spells & Extracts (filtered strictly to active class spell lists when compendium map is available)
  const maxTrueSpellLevel = Math.max(
    derived.maxSpellLevelByTradition.arcane,
    derived.maxSpellLevelByTradition.divine,
    derived.maxSpellLevelByTradition.psychic,
  );
  const isCaster = maxTrueSpellLevel > 0;
  const maxSelectableSpellLevel = Math.max(maxTrueSpellLevel, derived.maxExtractLevel);
  const selectedSpellSet = new Set(state.selectedSpellIds);
  const spellClassMap = options?.spellClassMap;
  const spellListFilteredByClass = Boolean(spellClassMap && Object.keys(spellClassMap).length > 0);
  const spellSearchRaw = options?.spellSearch ?? "";
  const spellSearchLower = spellSearchRaw.trim().toLowerCase();

  // Compute max castable spell level per active casting class tag (including prestige casting advancement!)
  const classMaxSpellLevel = new Map<string, number>();
  for (const [clsTag, clsLvl] of Object.entries(state.classLevels)) {
    if (clsLvl <= 0) continue;
    const def = resolveClassDef(clsTag);
    if (!def.spellcasting) continue;
    const normTag = normalizeClassTag(def.tag);
    const abilityKey = archInfo.castingAbilityOverrides.get(def.tag) ?? def.spellcasting.ability;
    const castScore = derived.abilities[abilityKey] ?? 10;
    const effectiveCastLvl =
      clsLvl + (def.spellcasting.tradition === "extracts" ? 0 : (derived.prestigeCastingAdvancementByClass.get(normTag) ?? 0));
    const cap = computeMaxSpellLevelForClass(def.spellcasting, effectiveCastLvl, castScore);
    if (cap <= 0) continue;
    classMaxSpellLevel.set(normTag, Math.max(classMaxSpellLevel.get(normTag) ?? 0, cap));
    if (normTag.startsWith("unchained_")) {
      const baseTag = normTag.slice("unchained_".length);
      classMaxSpellLevel.set(baseTag, Math.max(classMaxSpellLevel.get(baseTag) ?? 0, cap));
    }
  }

  const SPELL_LIST_ALIASES: Readonly<Record<string, readonly string[]>> = {
    wizard: ["wizard", "sorcerer/wizard", "sorcerer"],
    sorcerer: ["sorcerer", "sorcerer/wizard", "wizard"],
    cleric: ["cleric", "cleric/oracle", "oracle"],
    oracle: ["oracle", "cleric/oracle", "cleric"],
    unchained_summoner: ["unchained summoner", "summoner"],
  };

  const resolveClassSpellLevel = (sp: CompiledSpellEffectLinkEntry): number | null => {
    if (!spellListFilteredByClass || !spellClassMap) {
      return sp.level >= 0 && sp.level <= maxSelectableSpellLevel ? sp.level : null;
    }
    const nameKey = sp.name.trim().toLowerCase();
    const learned = spellClassMap[sp.spellId.toLowerCase()] ?? spellClassMap[nameKey];
    if (!learned) return null;
    let bestLevel: number | null = null;
    for (const [clsTag, maxLvl] of classMaxSpellLevel.entries()) {
      const aliases = SPELL_LIST_ALIASES[clsTag] ?? [clsTag, clsTag.replaceAll("_", " ")];
      for (const alias of aliases) {
        const spLvl = learned[alias];
        if (typeof spLvl === "number" && spLvl >= 0 && spLvl <= maxLvl) {
          bestLevel = bestLevel === null ? spLvl : Math.min(bestLevel, spLvl);
        }
      }
    }
    return bestLevel;
  };

  const matchedSpellEntries: Array<{ readonly sp: CompiledSpellEffectLinkEntry; readonly effectiveLevel: number; readonly schoolLabel: string }> = [];
  if (maxSelectableSpellLevel > 0) {
    for (const sp of index.getAllCompiledSpellEffectLinks()) {
      const effectiveLevel = resolveClassSpellLevel(sp);
      if (effectiveLevel === null) continue;
      const schoolLabel = formatSchoolName(sp.school);
      if (spellSearchLower) {
        const hitName = sp.name.toLowerCase().includes(spellSearchLower);
        const hitSchool = schoolLabel.toLowerCase().includes(spellSearchLower);
        if (!hitName && !hitSchool) continue;
      }
      matchedSpellEntries.push({ sp, effectiveLevel, schoolLabel });
    }
  }

  matchedSpellEntries.sort((a, b) => {
    const aSel = selectedSpellSet.has(a.sp.spellId) ? 0 : 1;
    const bSel = selectedSpellSet.has(b.sp.spellId) ? 0 : 1;
    if (aSel !== bSel) return aSel - bSel;
    if (a.effectiveLevel !== b.effectiveLevel) return a.effectiveLevel - b.effectiveLevel;
    return a.sp.name.localeCompare(b.sp.name);
  });

  const MAX_VISIBLE_SPELLS = 40;
  const totalAvailableSpellCount = matchedSpellEntries.length;
  const spellsTruncated = totalAvailableSpellCount > MAX_VISIBLE_SPELLS;
  const spellTruncationLabel = spellsTruncated
    ? `Showing ${MAX_VISIBLE_SPELLS} of ${totalAvailableSpellCount} spells — search above to narrow.`
    : null;

  const allAvailableSpells: BuilderSpellOptionView[] = matchedSpellEntries.map(
    ({ sp, effectiveLevel, schoolLabel }) => ({
      spellId: sp.spellId,
      name: sp.name,
      level: effectiveLevel,
      school: schoolLabel,
      selected: selectedSpellSet.has(sp.spellId),
      linkKind: sp.linkKind,
    }),
  );

  const availableSpells: BuilderSpellOptionView[] = allAvailableSpells.slice(0, MAX_VISIBLE_SPELLS);

  const spellLevelCounts = new Map<number, number>();
  for (const sp of allAvailableSpells) {
    spellLevelCounts.set(sp.level, (spellLevelCounts.get(sp.level) ?? 0) + 1);
  }
  const availableLevels = [...spellLevelCounts.keys()].sort((a, b) => a - b);
  const rawSpellLevelFilter = String(options?.spellLevelFilter ?? "all");
  const spellLevelFilter =
    rawSpellLevelFilter !== "all" && spellLevelCounts.has(Number(rawSpellLevelFilter))
      ? rawSpellLevelFilter
      : "all";
  const spellLevelTabs: BuilderSpellLevelTabView[] = [
    {
      id: "all",
      label: "All",
      count: allAvailableSpells.length,
      active: spellLevelFilter === "all",
    },
    ...availableLevels.map((lvl) => ({
      id: String(lvl),
      label: `L${lvl}`,
      count: spellLevelCounts.get(lvl) ?? 0,
      active: spellLevelFilter === String(lvl),
    })),
  ];
  const levelFilteredSpells =
    spellLevelFilter === "all"
      ? allAvailableSpells
      : allAvailableSpells.filter((sp) => String(sp.level) === spellLevelFilter);
  const pagedSpells = paginateItems(levelFilteredSpells, options?.pages?.spell ?? 1, 15, "spells");

  const selectedSpells: BuilderSpellOptionView[] = state.selectedSpellIds.map((id) => {
    const found = index.getCompiledSpellEffectLink(id);
    return {
      spellId: found?.spellId ?? id,
      name: found?.name ?? humanizeSlug(id),
      level: found?.level ?? 1,
      school: formatSchoolName(found?.school ?? "universal"),
      selected: true,
      linkKind: found?.linkKind ?? "manual",
    };
  });

  const traditionLabel =
    derived.primaryCastingTradition === "extracts"
      ? "Alchemical Extracts (Non-Spellcasting)"
      : derived.primaryCastingTradition === "arcane"
        ? "Arcane Spellcasting"
        : derived.primaryCastingTradition === "divine"
          ? "Divine Spellcasting"
          : derived.primaryCastingTradition === "psychic"
            ? "Psychic Spellcasting"
            : "Non-Caster";

  const extractFaqNote = derived.hasAlchemistExtracts
    ? `Alchemist formulae unlock up to ${formatOrdinal(derived.maxExtractLevel)}-level extracts, which do not count as arcane spellcasting for feat prerequisites (Paizo FAQ 2013).`
    : null;

  // Blocking validation reasons & non-blocking warnings (Master Spec v2.5 L5.1–L5.3)
  const blockingReasons: string[] = [];
  const warnings: string[] = [...state.warnings];

  if (archInfo.allConflicts.length > 0) {
    for (const c of archInfo.allConflicts) {
      blockingReasons.push(c.message);
    }
  }
  const abpView = buildBuilderAbpView(derived, state);
  const abpEnabled = abpView !== null;
  if (abpView && abpView.hasValidationErrors) {
    for (const diag of abpView.validation.diagnostics) {
      if (diag.severity === "error") {
        blockingReasons.push(diag.message);
      }
    }
  }
  if (unresolvedChoiceSetCount > 0) {
    blockingReasons.push(
      `Resolve ${unresolvedChoiceSetCount} pending ChoiceSet ${unresolvedChoiceSetCount === 1 ? "selection" : "selections"} before creating the character.`,
    );
  }

  // L5.1: Validate alignment across EVERY active class in state.classLevels (+ archetype overrides)
  const activeClassTags = new Set<string>();
  for (const [clsTag, clsLvl] of Object.entries(state.classLevels)) {
    if (clsLvl <= 0) continue;
    const normCls = normalizeClassTag(clsTag);
    activeClassTags.add(normCls);
    const clsDef = resolveClassDef(normCls);
    const overrideAllowedList = archInfo.alignmentAllowedOverrides.get(normCls);
    const archAlignLegacy = archInfo.allActiveArchetypes.find((a) => {
      const ruleObj = a.rule as unknown as { readonly alignmentAllowed?: string };
      return normalizeClassTag(a.baseClassTag) === normCls && typeof ruleObj.alignmentAllowed === "string";
    });
    if (overrideAllowedList && overrideAllowedList.length > 0) {
      const allowedSet = new Set<PF1Alignment>();
      for (const token of overrideAllowedList) {
        const t = token.trim().toUpperCase();
        if ((PF1_ALIGNMENTS as readonly string[]).includes(t)) {
          allowedSet.add(t as PF1Alignment);
        } else {
          for (const a of parseAlignmentRequirement(token)) allowedSet.add(a);
        }
      }
      if (allowedSet.size > 0 && !allowedSet.has(state.alignment)) {
        const msg = `${clsDef.name} (archetype override) requires ${overrideAllowedList.join("/")} alignment (currently ${state.alignment}).`;
        if (state.exClassPolicy === "allow-existing") {
          warnings.push(`Ex-class alignment notice: ${msg}`);
        } else {
          blockingReasons.push(msg);
        }
      }
      continue;
    }
    const effectiveAlignReq =
      (archAlignLegacy?.rule as unknown as { readonly alignmentAllowed?: string } | undefined)
        ?.alignmentAllowed ?? clsDef.alignmentRequirement;
    if (effectiveAlignReq) {
      const allowed = parseAlignmentRequirement(effectiveAlignReq);
      if (!allowed.has(state.alignment)) {
        const msg = `${clsDef.name} requires ${effectiveAlignReq} alignment (currently ${state.alignment}).`;
        if (state.exClassPolicy === "allow-existing") {
          warnings.push(`Ex-class alignment notice: ${msg}`);
        } else {
          blockingReasons.push(msg);
        }
      }
    }
  }

  // L5.1: Mutually exclusive class pairs (CharacterLegality.lean:509-534)
  for (const [clsA, clsB] of MUTUALLY_EXCLUSIVE_CLASS_PAIRS) {
    if (activeClassTags.has(clsA) && activeClassTags.has(clsB)) {
      blockingReasons.push(
        `${resolveClassDef(clsA).name} and ${resolveClassDef(clsB).name} are mutually exclusive classes and cannot be multiclassed together.`,
      );
    }
  }

  // L5.2: Hard bounds across ALL generation modes
  for (const key of ABILITY_KEYS) {
    const score = state.baseAbilities[key];
    if (score < 3 || score > 25) {
      blockingReasons.push(
        `Base ${ABILITY_LABELS[key]} (${score}) must be between 3 and 25.`,
      );
    }
  }
  const totalLevelInc = ABILITY_KEYS.reduce((sum, key) => sum + state.levelAbilityIncreases[key], 0);
  const maxLevelInc = Math.floor(derived.level / 4);
  if (totalLevelInc > maxLevelInc) {
    blockingReasons.push(
      `Level-up ability increases (${totalLevelInc}) exceed maximum allowed at level ${derived.level} (${maxLevelInc}).`,
    );
  }
  for (const sk of skillRows) {
    if (sk.exceedsMaxRank) {
      blockingReasons.push(
        `Skill "${sk.name}" has ${sk.ranks} ranks, exceeding character level (${derived.level}).`,
      );
    }
  }
  for (const unmapped of unmappedOverCapSkills) {
    blockingReasons.push(
      `Skill "${unmapped.key}" has ${unmapped.ranks} ranks, exceeding character level (${derived.level}).`,
    );
  }

  // L5.2: Mode-gated point-buy [7, 18] + budget blockers
  const pointBuyOverBudget = customRange || pointBuySpent > state.pointBuyBudget;
  if (state.abilityGenMode === "point-buy") {
    if (customRange) {
      const outOfRange = ABILITY_KEYS.filter(
        (key) => state.baseAbilities[key] < 7 || state.baseAbilities[key] > 18,
      ).map((key) => `${key.toUpperCase()} ${state.baseAbilities[key]}`);
      blockingReasons.push(
        `Point-buy base abilities must stay within [7, 18] (out of range: ${outOfRange.join(", ")}).`,
      );
    } else if (pointBuySpent > state.pointBuyBudget) {
      blockingReasons.push(
        `Point-buy spent (${pointBuySpent}) exceeds budget (${state.pointBuyBudget}).`,
      );
    }
    if (skillsSpent > derived.skillRanksTotal) {
      blockingReasons.push(
        `Skill ranks spent (${skillsSpent}) exceed available budget (${derived.skillRanksTotal}).`,
      );
    }
    if (state.selectedFeats.length > derived.featSlotsTotal) {
      blockingReasons.push(
        `Selected feats (${state.selectedFeats.length}) exceed available feat slots (${derived.featSlotsTotal}).`,
      );
    }
  } else {
    if (skillsSpent > derived.skillRanksTotal) {
      warnings.push(
        `Skill ranks spent (${skillsSpent}) exceed calculated budget (${derived.skillRanksTotal}).`,
      );
    }
    if (state.selectedFeats.length > derived.featSlotsTotal) {
      warnings.push(
        `Selected feats (${state.selectedFeats.length}) exceed calculated feat slots (${derived.featSlotsTotal}).`,
      );
    }
  }

  // L5.3: Repeatable feat & distinct-choice validation
  const picksGroupedByFeat = new Map<string, SelectedBuilderFeat[]>();
  for (const sf of state.selectedFeats) {
    const normId = normalizeFeatId(sf.featId);
    const list = picksGroupedByFeat.get(normId);
    if (list) list.push(sf);
    else picksGroupedByFeat.set(normId, [sf]);
  }
  for (const [normId, picks] of picksGroupedByFeat.entries()) {
    const compiled = index.getCompiledFeatPrereq(normId);
    const featName = compiled?.name ?? picks[0]?.name ?? humanizeSlug(normId);
    const { repeatable: isRepeatable, requiresDistinctChoice: reqDistinct } = resolveFeatRepeatability(
      normId,
      compiled,
    );

    if (picks.length > 1 && !isRepeatable) {
      blockingReasons.push(
        `Feat "${featName}" is selected ${picks.length} times but is not repeatable.`,
      );
    } else if (picks.length > 1 && reqDistinct) {
      const seenChoices = new Set<string>();
      for (const p of picks) {
        const ch = getStoredChoiceForPick(p, state.choiceSelections, state.rulesetVariant, index);
        if (!ch) {
          blockingReasons.push(
            `Feat "${featName}" requires a distinct non-empty choice for each pick.`,
          );
        } else if (seenChoices.has(ch)) {
          blockingReasons.push(
            `Feat "${featName}" cannot select duplicate choice "${ch}" more than once.`,
          );
        } else {
          seenChoices.add(ch);
        }
      }
    }
  }

  const alternateRacialTraits = index.getCompiledRacialTraitsForRace(race.slug);
  const compiledRace = index.getCompiledRace(race.slug) ?? null;
  const selectedAlternateRacialTraitIds = state.selectedAlternateRacialTraitIds ?? [];
  const selectedCharacterTraitIds = state.selectedCharacterTraitIds ?? [];
  const drawbackCount = state.drawbackCount ?? 0;

  // Wave C6: Evaluate Alternate Racial Traits (fail closed on unknown/wrong-race/conflicting ARTs)
  const raceArtById = new Map<string, CompiledRacialTraitRuleEntry>();
  for (const rt of alternateRacialTraits) {
    raceArtById.set(rt.traitId.toLowerCase(), rt);
  }
  const resolvedSelectedArts: RacialTraitRuleLike[] = [];
  const unknownArtInvalidEntries: { readonly traitId: string; readonly reason: string }[] = [];
  const unknownArtReasons: string[] = [];
  const allRacialTraits = index.getAllCompiledRacialTraits();
  const normalizeTraitLookup = (raw: string): string =>
    raw.trim().toLowerCase().replace(/\s+/g, " ");
  const findCompiledRacialTrait = (rawId: string): CompiledRacialTraitRuleEntry | undefined => {
    const trimmed = rawId.trim();
    if (!trimmed) return undefined;
    const low = trimmed.toLowerCase();
    const norm = normalizeTraitLookup(trimmed);
    return (
      allRacialTraits.find(
        (rt) => rt.traitId.toLowerCase() === low || (rt.uuid !== undefined && rt.uuid.toLowerCase() === low),
      ) ?? allRacialTraits.find((rt) => normalizeTraitLookup(rt.name) === norm)
    );
  };
  for (const rawId of selectedAlternateRacialTraitIds) {
    const id = rawId.trim();
    if (!id) continue;
    const fromRace = raceArtById.get(id.toLowerCase());
    if (fromRace) {
      resolvedSelectedArts.push(fromRace);
      continue;
    }
    // Search ONLY racial traits — never resolve character traits as alternate racial traits.
    const fallback = findCompiledRacialTrait(id);
    if (fallback) {
      resolvedSelectedArts.push(fallback);
      continue;
    }
    const msg = `Unknown alternate racial trait selection: ${id}.`;
    unknownArtInvalidEntries.push({ traitId: id, reason: msg });
    unknownArtReasons.push(msg);
  }
  const baseArtEval = evaluateAlternateRacialTraits({
    raceSlug: race.slug,
    baseRacialTraits: race.baseTraits,
    selectedArts: resolvedSelectedArts,
  });
  const artValidation: EvaluateAlternateRacialTraitsResult = unknownArtReasons.length > 0
    ? {
        ...baseArtEval,
        legal: false,
        invalidArts: [...baseArtEval.invalidArts, ...unknownArtInvalidEntries],
        reasons: [...baseArtEval.reasons, ...unknownArtReasons],
      }
    : baseArtEval;
  if (selectedAlternateRacialTraitIds.length > 0 && !artValidation.legal) {
    for (const reason of artValidation.reasons) {
      blockingReasons.push(reason);
    }
  }

  // Wave C6: Evaluate Character Traits budget & APG p. 326 category stacking (fail closed on unknown IDs)
  const hasAdditionalTraitsFeat = state.selectedFeats.some((sf) => {
    const normId = normalizeFeatId(sf.featId);
    return normId === "feat:additional_traits" || normId === "additional_traits" || normId === "additional-traits";
  });
  const resolvedSelectedTraits: CharacterTraitRuleLike[] = [];
  const unknownCharTraitIds: string[] = [];
  const unknownCharTraitReasons: string[] = [];
  const allCharacterTraits = index.getAllCompiledTraits();
  const findCompiledCharacterTrait = (rawId: string): CharacterTraitRuleLike | undefined => {
    const trimmed = rawId.trim();
    if (!trimmed) return undefined;
    const low = trimmed.toLowerCase();
    const norm = normalizeTraitLookup(trimmed);
    return (
      allCharacterTraits.find(
        (tr) => tr.traitId.toLowerCase() === low || (tr.uuid !== undefined && tr.uuid.toLowerCase() === low),
      ) ?? allCharacterTraits.find((tr) => normalizeTraitLookup(tr.name) === norm)
    );
  };
  for (const rawId of selectedCharacterTraitIds) {
    const id = rawId.trim();
    if (!id) continue;
    // Search ONLY character traits (`index.getAllCompiledTraits()`), never `racialTraits`.
    const found = findCompiledCharacterTrait(id);
    if (found) {
      resolvedSelectedTraits.push(found);
      continue;
    }
    unknownCharTraitIds.push(id);
    unknownCharTraitReasons.push(`Unknown character trait selection: ${id}.`);
  }
  const baseTraitEval = evaluateCharacterTraits({
    selectedTraits: resolvedSelectedTraits,
    hasAdditionalTraitsFeat,
    drawbackCount,
  });
  const effectiveTraitUsed = selectedCharacterTraitIds.filter((id) => id.trim().length > 0).length;
  const traitBudgetReasons =
    unknownCharTraitReasons.length > 0 && effectiveTraitUsed > baseTraitEval.budget && baseTraitEval.used <= baseTraitEval.budget
      ? [`Trait budget exceeded: selected ${effectiveTraitUsed} trait(s), budget is ${baseTraitEval.budget}.`]
      : [];
  const characterTraitValidation: EvaluateCharacterTraitsResult = unknownCharTraitReasons.length > 0
    ? {
        ...baseTraitEval,
        legal: false,
        used: effectiveTraitUsed,
        remaining: baseTraitEval.budget - effectiveTraitUsed,
        unknownCategoryTraitIds: [...baseTraitEval.unknownCategoryTraitIds, ...unknownCharTraitIds],
        reasons: [...baseTraitEval.reasons, ...unknownCharTraitReasons, ...traitBudgetReasons],
      }
    : baseTraitEval;
  if (!characterTraitValidation.legal) {
    for (const reason of characterTraitValidation.reasons) {
      blockingReasons.push(reason);
    }
  }

  // Build ART option view-model with conflict badges
  const artConflictMap = new Map<string, string[]>();
  for (const conflict of artValidation.conflicts) {
    const msg = `Conflicts on ${humanizeSlug(conflict.baseTrait)}`;
    for (const artId of conflict.artIds) {
      const k = artId.toLowerCase();
      const list = artConflictMap.get(k) ?? [];
      list.push(msg);
      artConflictMap.set(k, list);
    }
  }
  for (const inv of artValidation.invalidArts) {
    const k = inv.traitId.toLowerCase();
    const list = artConflictMap.get(k) ?? [];
    list.push(inv.reason);
    artConflictMap.set(k, list);
  }
  const selectedArtSet = new Set(selectedAlternateRacialTraitIds.map((id) => id.trim().toLowerCase()));
  const artOptions: BuilderArtOptionView[] = alternateRacialTraits.map((rt) => {
    const k = rt.traitId.toLowerCase();
    const conflictList = artConflictMap.get(k) ?? [];
    return {
      traitId: rt.traitId,
      name: rt.name,
      raceSlug: rt.raceSlug,
      replacesTraits: rt.replacesTraits,
      replacesSummary:
        rt.replacesTraits.length > 0
          ? rt.replacesTraits.map((t) => humanizeSlug(t)).join(", ")
          : null,
      selected: selectedArtSet.has(k),
      hasConflict: conflictList.length > 0,
      conflictReason: conflictList.length > 0 ? conflictList.join("; ") : null,
    };
  });
  const selectedArtOptions = artOptions.filter((opt) => opt.selected);

  // Build Character Trait option & APG category group view-models
  const traitConflictMap = new Map<string, string[]>();
  for (const conflict of characterTraitValidation.categoryConflicts) {
    const msg = `Duplicate ${conflict.category} category`;
    for (const tId of conflict.traitIds) {
      const k = tId.toLowerCase();
      const list = traitConflictMap.get(k) ?? [];
      list.push(msg);
      traitConflictMap.set(k, list);
    }
  }
  for (const dupId of characterTraitValidation.duplicateTraitIds) {
    const k = dupId.toLowerCase();
    const list = traitConflictMap.get(k) ?? [];
    list.push("Duplicate trait selection");
    traitConflictMap.set(k, list);
  }
  const selectedCharTraitSet = new Set(selectedCharacterTraitIds.map((id) => id.trim().toLowerCase()));
  const traitGroupMap = new Map<string, BuilderCharacterTraitOptionView[]>();
  const characterTraitOptions: BuilderCharacterTraitOptionView[] = [];
  for (const tr of allCharacterTraits) {
    const normCat = normalizeTraitCategory(tr.category);
    if (normCat === null) continue;
    const k = tr.traitId.toLowerCase();
    const conflictList = traitConflictMap.get(k) ?? [];
    const opt: BuilderCharacterTraitOptionView = {
      traitId: tr.traitId,
      name: tr.name,
      category: normCat,
      categoryLabel: humanizeSlug(normCat),
      selected: selectedCharTraitSet.has(k),
      hasConflict: conflictList.length > 0,
      conflictReason: conflictList.length > 0 ? conflictList.join("; ") : null,
    };
    characterTraitOptions.push(opt);
    const list = traitGroupMap.get(normCat) ?? [];
    list.push(opt);
    traitGroupMap.set(normCat, list);
  }
  const characterTraitGroups: BuilderCharacterTraitGroupView[] = CANONICAL_TRAIT_CATEGORIES
    .map((cat) => {
      const traits = (traitGroupMap.get(cat) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
      return {
        category: cat,
        categoryLabel: humanizeSlug(cat),
        selectedCount: traits.filter((t) => t.selected).length,
        hasConflict: traits.some((t) => t.hasConflict),
        traits,
      };
    })
    .filter((g) => g.traits.length > 0);
  const selectedCharacterTraitOptions = characterTraitOptions.filter((opt) => opt.selected);

  // Wave UI-1A: Evaluate Prestige Classes (14 core/iconic classes) against base-class entry snapshot
  const prestigeClassLevels = sanitizePrestigeClassLevels(state.prestigeClassLevels);
  const prestigeCastingTargets = sanitizePrestigeCastingTargets(state.prestigeCastingTargets);
  const favoredPrestigeClassId = state.favoredPrestigeClassId
    ? normalizePrestigeClassId(state.favoredPrestigeClassId)
    : null;
  const prestigiousSpellcasterCount =
    typeof state.prestigiousSpellcasterCount === "number" &&
    Number.isFinite(state.prestigiousSpellcasterCount)
      ? Math.max(0, Math.floor(state.prestigiousSpellcasterCount))
      : 0;

  const { autoFeats } = computeRulesetAutoGrantedProficienciesAndFeats(
    state.classLevels,
    archInfo.allActiveArchetypes.map((a) => a.archetypeId),
    state.rulesetVariant,
  );
  const candidateFeatTokens = new Set<string>();
  for (const af of autoFeats) {
    candidateFeatTokens.add(af.replace(/^feat:/, ""));
  }
  for (const sf of state.selectedFeats) {
    const normId = normalizeFeatId(sf.featId).replace(/^feat:/, "");
    candidateFeatTokens.add(normId);
    const ch = getStoredChoiceForPick(sf, state.choiceSelections, state.rulesetVariant, index);
    if (normId === "weapon_focus" && ch && ch.toLowerCase().includes("bow")) {
      candidateFeatTokens.add("weapon_focus_bow");
    }
  }
  const candidateKnownSpells = new Set<string>();
  for (const spId of state.selectedSpellIds) {
    const cleaned = spId.trim().replace(/^spell:/i, "");
    if (cleaned) candidateKnownSpells.add(cleaned);
    const compiledSpell = index.getCompiledSpellEffectLink?.(spId);
    if (compiledSpell?.name) candidateKnownSpells.add(compiledSpell.name);
  }
  const arcaneMageHandClasses = new Set([
    "wizard",
    "sorcerer",
    "bard",
    "arcanist",
    "magus",
    "summoner",
    "unchained_summoner",
    "skald",
  ]);
  const hasArcaneMageHandCaster = derived.baseCastingClasses.some(
    (cc) =>
      cc.tradition === "arcane"
      && cc.baseLevels > 0
      && arcaneMageHandClasses.has(normalizeClassTag(cc.classSlug)),
  );
  if (hasArcaneMageHandCaster) {
    candidateKnownSpells.add("mage_hand");
    candidateKnownSpells.add("detect_magic");
    candidateKnownSpells.add("read_magic");
  }
  const completedAssassinKill =
    state.prestigeSpecialConfirmations?.completedAssassinKill !== undefined
      ? Boolean(state.prestigeSpecialConfirmations.completedAssassinKill)
      : (prestigeClassLevels.assassin ?? 0) > 0;
  const passedHellknightTest =
    state.prestigeSpecialConfirmations?.passedHellknightTest !== undefined
      ? Boolean(state.prestigeSpecialConfirmations.passedHellknightTest)
      : (prestigeClassLevels.hellknight ?? 0) > 0;

  const candidateSnapshot = {
    bab: derived.baseBab,
    alignment: state.alignment,
    skillRanks: state.skillRanks,
    feats: [...candidateFeatTokens],
    knownSpells: [...candidateKnownSpells],
    sneakAttackDice: derived.baseSneakAttackDice,
    castingClasses: derived.baseCastingClasses,
    rulesetVariant: state.rulesetVariant,
    ...(state.raceId ? { race: state.raceId } : {}),
    classLevels: state.classLevels,
    completedAssassinKill,
    passedHellknightTest,
  };

  const prestigeResultsById: Record<string, PrestigeProgressionResult> = {};
  const prestigeBlockingReasons: string[] = [];
  const prestigeAdvancementChips: string[] = [];
  const prestigeCatalog: BuilderPrestigeClassView[] = PRESTIGE_CLASS_IDS.map((pId) => {
    const spec = PRESTIGE_CLASS_CATALOG[pId]!;
    const currentLevel = prestigeClassLevels[pId] ?? 0;
    const rawTarget = prestigeCastingTargets[pId] ?? "";
    const boundTargets = parsePrestigeTargets(rawTarget);
    const evalLevel = currentLevel > 0 ? currentLevel : 1;
    const evalResult = evaluatePrestigeClassProgression({
      candidate: candidateSnapshot,
      advancement: {
        prestigeClassId: pId,
        prestigeLevels: evalLevel,
        boundTargetClasses: boundTargets,
      },
      ...(favoredPrestigeClassId ? { favoredPrestigeClass: favoredPrestigeClassId } : {}),
      ...(favoredPrestigeClassId === pId && prestigiousSpellcasterCount > 0
        ? { prestigiousSpellcasterCount }
        : {}),
    });

    if (currentLevel > 0) {
      prestigeResultsById[pId] = evalResult;
      if (!evalResult.legal) {
        for (const issue of evalResult.entryIssues) {
          prestigeBlockingReasons.push(`${spec.name} prerequisite not met: ${issue}`);
        }
        for (const issue of evalResult.bindingIssues) {
          prestigeBlockingReasons.push(`${spec.name} casting target issue: ${issue}`);
        }
      }
      if (spec.castingMode !== "none") {
        const targetLabel =
          boundTargets.length > 0
            ? boundTargets.map((t) => resolveClassDef(t).name).join(" + ")
            : "Unbound";
        prestigeAdvancementChips.push(
          `${spec.name} ${currentLevel} → +${evalResult.totalAdvancementLevels} ${targetLabel}`,
        );
      } else {
        prestigeAdvancementChips.push(`${spec.name} ${currentLevel}`);
      }
    }

    const availableTargets: BuilderPrestigeTargetOptionView[] = derived.baseCastingClasses
      .filter((cc) => {
        if (spec.castingMode === "arcane") return cc.tradition === "arcane";
        if (spec.castingMode === "divine") return cc.tradition === "divine";
        return spec.castingMode === "any_single" || spec.castingMode === "dual_arcane_divine";
      })
      .map((cc) => ({
        value: cc.classSlug,
        label: `${resolveClassDef(cc.classSlug).name} (${cc.tradition})`,
        tradition: cc.tradition,
        selected: boundTargets.includes(cc.classSlug),
      }));
    const targetArcaneTag =
      boundTargets.find((t) =>
        derived.baseCastingClasses.some((cc) => cc.classSlug === t && cc.tradition === "arcane"),
      ) ?? "";
    const targetDivineTag =
      boundTargets.find((t) =>
        derived.baseCastingClasses.some((cc) => cc.classSlug === t && cc.tradition === "divine"),
      ) ?? "";

    return {
      id: spec.id,
      name: spec.name,
      hitDie: spec.hitDie,
      maxLevels: spec.maxLevels,
      babRate: spec.babRate,
      castingMode: spec.castingMode,
      requiresCastingTarget: spec.castingMode !== "none",
      isDualCasting: spec.castingMode === "dual_arcane_divine",
      currentLevel,
      selected: currentLevel > 0,
      entryEligible: evalResult.entryEligible,
      entryIssues: evalResult.entryIssues,
      bindingIssues: evalResult.bindingIssues,
      legal: currentLevel > 0 ? evalResult.legal : evalResult.entryEligible,
      targetClassTag: rawTarget,
      targetArcaneTag,
      targetDivineTag,
      availableTargets,
      availableArcaneTargets: availableTargets.filter((t) => t.tradition === "arcane"),
      availableDivineTargets: availableTargets.filter((t) => t.tradition === "divine"),
      castingAdvancementSummary: buildPrestigeAdvancementSummary(
        spec,
        currentLevel > 0 ? evalResult.totalAdvancementLevels : 0,
        currentLevel,
      ),
      baseAdvancementLevels: currentLevel > 0 ? evalResult.baseAdvancementLevels : 0,
      deadLevelsTaken: currentLevel > 0 ? evalResult.deadLevelsTaken : [],
      deadLevelsRecovered: currentLevel > 0 ? evalResult.deadLevelsRecovered : 0,
      totalAdvancementLevels: currentLevel > 0 ? evalResult.totalAdvancementLevels : 0,
      isFavored: favoredPrestigeClassId === spec.id,
      prereqsSummary: formatPrestigePrereqsSummary(spec),
    };
  });
  const selectedPrestigeClasses = prestigeCatalog.filter((pc) => pc.selected);
  for (const reason of prestigeBlockingReasons) {
    blockingReasons.push(reason);
  }
  const prestigeEvaluation: BuilderPrestigeEvaluationSummary = {
    totalPrestigeLevels: computeTotalPrestigeLevel(prestigeClassLevels),
    selectedCount: selectedPrestigeClasses.length,
    hasSelectedPrestigeClasses: selectedPrestigeClasses.length > 0,
    legal: prestigeBlockingReasons.length === 0,
    favoredPrestigeClassId,
    prestigiousSpellcasterCount,
    resultsById: prestigeResultsById,
    blockingReasons: prestigeBlockingReasons,
    advancementChips: prestigeAdvancementChips,
  };

  const dedupedBlockingReasons = [...new Set(blockingReasons)];
  const blockingReasonsDisplay = dedupedBlockingReasons.map((reason) =>
    formatPrestigeReasonForDisplay(reason),
  );
  const step1BlockerSet = new Set<string>([
    ...(!artValidation.legal ? artValidation.reasons : []),
    ...(!characterTraitValidation.legal ? characterTraitValidation.reasons : []),
  ]);
  const step2BlockerSet = new Set<string>([
    ...archInfo.allConflicts.map((c) => c.message),
    ...prestigeBlockingReasons,
  ]);
  const blockingReasonItems: BuilderBlockerItemView[] = dedupedBlockingReasons.map((rawReason, idx) => {
    const message = blockingReasonsDisplay[idx] ?? rawReason;
    const isStep2 =
      step2BlockerSet.has(rawReason) ||
      /prestige|archetype|mutually exclusive|alignment/i.test(rawReason);
    if (isStep2) {
      return {
        message,
        stepTarget: "class-archetypes",
        stepNumber: 2,
        stepLabel: "Fix in Step 2",
      };
    }
    if (step1BlockerSet.has(rawReason)) {
      return {
        message,
        stepTarget: "identity-race",
        stepNumber: 1,
        stepLabel: "Fix in Step 1",
      };
    }
    if (/ChoiceSet|feat/i.test(rawReason)) {
      return {
        message,
        stepTarget: "feats-choices",
        stepNumber: 4,
        stepLabel: "Fix in Step 4",
      };
    }
    if (/Prowess/i.test(rawReason)) {
      return {
        message,
        stepTarget: "abilities-skills",
        stepNumber: 3,
        stepLabel: "Fix in Step 3",
      };
    }
    if (/Legendary Gift|Legendary Ability/i.test(rawReason)) {
      return {
        message,
        stepTarget: "spells-summary",
        stepNumber: 5,
        stepLabel: "Fix in Step 5",
      };
    }
    return {
      message,
      stepTarget: null,
      stepNumber: null,
      stepLabel: null,
    };
  });
  const hasStep2BlockerJump = blockingReasonItems.some((item) => item.stepNumber === 2);
  const dedupedWarnings = [...new Set(warnings)];

  // Step rail state (mutually exclusive visual stateClass: is-active | is-error | is-completed | is-upcoming)
  const activeStepIdx = BUILDER_STEPS.findIndex((s) => s.id === state.activeStep);
  const steps: BuilderStepRailItem[] = BUILDER_STEPS.map((step, idx) => {
    const active = step.id === state.activeStep;
    const hasWarning =
      (step.id === "identity-race" && (!artValidation.legal || !characterTraitValidation.legal)) ||
      (step.id === "class-archetypes" && (archInfo.allConflicts.length > 0 || !prestigeEvaluation.legal)) ||
      (step.id === "feats-choices" && (unresolvedChoiceSetCount > 0 || benchPanel.hasDefenseImbalance));
    const completed = !active && !hasWarning && idx < activeStepIdx;
    const stateClass = active
      ? "is-active"
      : hasWarning
        ? "is-error"
        : completed
          ? "is-completed"
          : "is-upcoming";
    return {
      id: step.id,
      number: step.number,
      title: step.title,
      shortLabel: step.shortLabel,
      active,
      completed,
      hasWarning,
      stateClass,
    };
  });

  // Active multiclass summary list (primary first, then descending level / alphabetical)
  const activeClasses: BuilderActiveClassView[] = Object.entries(state.classLevels)
    .filter(([, lv]) => lv > 0)
    .map(([clsTag, lv]) => {
      const def = resolveClassDef(clsTag);
      return {
        tag: def.tag,
        name: def.name,
        hd: def.hd,
        currentLevel: lv,
        isPrimary: def.tag === primaryClass.tag,
      };
    })
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      if (b.currentLevel !== a.currentLevel) return b.currentLevel - a.currentLevel;
      return a.name.localeCompare(b.name);
    });

  const step1Sub = options?.subTabs?.step1 ?? "core";
  const step2Sub = options?.subTabs?.step2 ?? "archetypes";
  const step3Sub = options?.subTabs?.step3 ?? "abilities";
  const step4Sub = options?.subTabs?.step4 ?? "browse";
  const step5Sub = options?.subTabs?.step5 ?? "guardrails";
  const effectiveStep5Sub =
    step5Sub === "spells" && !isCaster && !derived.hasAlchemistExtracts ? "guardrails" : step5Sub;
  const subTabs: BuilderStepSubTabsView = {
    step1: step1Sub,
    step2: step2Sub,
    step3: step3Sub,
    step4: step4Sub,
    step5: effectiveStep5Sub,
    isStep1Core: step1Sub === "core",
    isStep1Arts: step1Sub === "arts",
    isStep1Traits: step1Sub === "traits",
    isStep2Archetypes: step2Sub === "archetypes",
    isStep2Diff: step2Sub === "diff",
    isStep2Prestige: step2Sub === "prestige",
    isStep3Abilities: step3Sub === "abilities",
    isStep3Skills: step3Sub === "skills",
    isStep4Browse: step4Sub === "browse",
    isStep4Selected: step4Sub === "selected",
    isStep5Guardrails: effectiveStep5Sub === "guardrails",
    isStep5Spells: effectiveStep5Sub === "spells",
  };

  const pagedArtOptions = paginateItems(artOptions, options?.pages?.art ?? 1, 8, "traits");
  const traitSearchRaw = String(options?.traitSearch ?? "");
  const traitSearchLower = traitSearchRaw.trim().toLowerCase();
  const rawTraitCategory = String(options?.traitCategory ?? "all");
  const validTraitCategories = new Set(characterTraitGroups.map((g) => g.category));
  const traitCategory = rawTraitCategory !== "all" && validTraitCategories.has(rawTraitCategory)
    ? rawTraitCategory
    : "all";
  const traitCategoryTabs: BuilderTraitCategoryTabView[] = [
    {
      category: "all",
      label: "All",
      count: characterTraitOptions.length,
      active: traitCategory === "all",
    },
    ...characterTraitGroups.map((g) => ({
      category: g.category,
      label: g.categoryLabel,
      count: g.traits.length,
      active: traitCategory === g.category,
    })),
  ];
  const filteredCharacterTraits = characterTraitOptions.filter((tr) => {
    if (traitCategory !== "all" && tr.category !== traitCategory) return false;
    if (traitSearchLower) {
      return (
        tr.name.toLowerCase().includes(traitSearchLower) ||
        tr.categoryLabel.toLowerCase().includes(traitSearchLower)
      );
    }
    return true;
  });
  const pagedCharacterTraits = paginateItems(filteredCharacterTraits, options?.pages?.trait ?? 1, 8, "traits");
  const pagedArchetypes = paginateItems(archInfo.primaryDiff.availableArchetypes, options?.pages?.arch ?? 1, 6, "archetypes");
  const pagedTimelineLevels = paginateItems(archInfo.primaryDiff.nonEmptyTimeline, options?.pages?.diff ?? 1, 8, "levels");
  const pagedPrestigeCatalog = paginateItems(prestigeCatalog, options?.pages?.prestige ?? 1, 4, "classes");
  const pagedFeats = paginateItems(filteredFeats, options?.pages?.feat ?? 1, 5, "feats");
  const pagedActiveClassFeatures = paginateItems(derived.activeFeatureLabels, options?.pages?.feature ?? 1, 14, "features");

  return {
    template: CHARACTER_BUILDER_TEMPLATE,
    appOptions: CHARACTER_BUILDER_APP_OPTIONS,
    id: state.id,
    characterName: state.name,
    rulesetVariant: state.rulesetVariant,
    abilityGenMode: state.abilityGenMode,
    exClassPolicy: state.exClassPolicy,
    useFractionalBaseBonuses: state.useFractionalBaseBonuses,
    warnings: dedupedWarnings,
    isPaizo1pp: state.rulesetVariant === "paizo_1pp",
    isEitr2021: state.rulesetVariant === "eitr_2021",
    activeStep: state.activeStep,
    isStepIdentityRace: state.activeStep === "identity-race",
    isStepClassArchetypes: state.activeStep === "class-archetypes",
    isStepAbilitiesSkills: state.activeStep === "abilities-skills",
    isStepFeatsChoices: state.activeStep === "feats-choices",
    isStepSpellsSummary: state.activeStep === "spells-summary",
    subTabs,
    steps,
    canGoBack: activeStepIdx > 0,
    canGoNext:
      activeStepIdx >= 0 &&
      activeStepIdx < BUILDER_STEPS.length - 1 &&
      !(state.activeStep === "class-archetypes" && archInfo.allConflicts.length > 0),
    canFinalize: dedupedBlockingReasons.length === 0,
    blockingReasons: dedupedBlockingReasons,
    blockingReasonsDisplay,
    blockingReasonItems,
    hasStep2BlockerJump,
    hasBlockingReasons: dedupedBlockingReasons.length > 0,
    lastFeedback: state.lastFeedback,

    alignment: state.alignment,
    alignments: PF1_ALIGNMENTS.map((code) => ({ code, active: code === state.alignment })),
    race,
    raceName: race.name,
    races: BUILDER_RACES.map((r) => ({
      ...r,
      active: r.id === race.id,
      modsSummary: formatRaceModsSummary(r),
    })),
    hasFlexibleAbilityBonus: race.flexibleBonusCount > 0,
    racialAbilityBonus: state.racialAbilityBonus,
    racialAbilityChoices: ABILITY_KEYS.map((key) => ({
      key,
      label: key.toUpperCase(),
      active: state.racialAbilityBonus === key,
    })),
    alternateRacialTraits,
    hasAlternateRacialTraits: alternateRacialTraits.length > 0,
    compiledRace,
    selectedAlternateRacialTraitIds,
    selectedCharacterTraitIds,
    drawbackCount,
    artValidation,
    characterTraitValidation,
    artOptions,
    pagedArtOptions,
    selectedArtOptions,
    hasSelectedAlternateRacialTraits: selectedArtOptions.length > 0,
    hasArtConflict: !artValidation.legal,
    characterTraitOptions,
    characterTraitGroups,
    traitCategoryTabs,
    traitSearch: traitSearchRaw,
    pagedCharacterTraits,
    hasPagedCharacterTraits: pagedCharacterTraits.items.length > 0,
    selectedCharacterTraitOptions,
    hasSelectedCharacterTraits: selectedCharacterTraitOptions.length > 0,
    hasCharacterTraitConflict: !characterTraitValidation.legal,
    characterTraitBudgetLabel: `${characterTraitValidation.used} / ${characterTraitValidation.budget}`,
    role: derived.role,
    roleLabel: getRoleDisplayLabel(derived.role, "builder"),
    roles: BENCHPRESSING_ROLES.map((r) => ({
      id: r,
      label: getRoleDisplayLabel(r, "builder"),
      active: r === derived.role,
    })),

    level: derived.level,
    classSummary: buildClassSummary(state.classLevels, prestigeClassLevels),
    primaryClass,
    activeClasses,
    hasMultipleActiveClasses: activeClasses.length > 1,
    classes: BUILDER_CLASSES.filter((c) => !c.isPrestige).map((c) => {
      const currentLevel = state.classLevels[c.tag] ?? 0;
      return {
        ...c,
        active: c.tag === primaryClass.tag,
        currentLevel,
        hasLevels: currentLevel > 0,
      };
    }),
    classLevels: state.classLevels,
    archetypeDiff: archInfo.primaryDiff,
    pagedArchetypes,
    pagedTimelineLevels,
    fractionalBaseSummary: derived.fractionalBaseSummary,
    prestigeClassLevels,
    prestigeCastingTargets,
    favoredPrestigeClassId,
    prestigiousSpellcasterCount,
    prestigeCatalog,
    pagedPrestigeCatalog,
    selectedPrestigeClasses,
    prestigeEvaluation,
    hasVigilante: (state.classLevels.vigilante ?? 0) > 0,
    vigilanteSpecialization: state.vigilanteSpecialization ?? "stalker",
    vigilanteSpecializationOptions: [
      {
        id: "avenger" as const,
        label: "Avenger (Full BAB)",
        babRate: "high" as const,
        active: (state.vigilanteSpecialization ?? "stalker") === "avenger",
      },
      {
        id: "stalker" as const,
        label: "Stalker (3/4 BAB + Hidden Strike)",
        babRate: "med" as const,
        active: (state.vigilanteSpecialization ?? "stalker") === "stalker",
      },
    ],

    abilityRows,
    abilityGenModes: [
      { id: "point-buy", label: "Point Buy", active: state.abilityGenMode === "point-buy" },
      { id: "rolled", label: "Rolled", active: state.abilityGenMode === "rolled" },
      { id: "imported", label: "Imported", active: state.abilityGenMode === "imported" },
    ],
    pointBuyBudgetOptions: [10, 15, 20, 25].map((val) => ({
      value: val,
      label: `${val} pts`,
      active: state.pointBuyBudget === val,
    })),
    isPointBuyMode: state.abilityGenMode === "point-buy",
    levelAbilityBudget: {
      spent: totalLevelInc,
      max: maxLevelInc,
      remaining: Math.max(0, maxLevelInc - totalLevelInc),
      hasAny: maxLevelInc > 0,
      overBudget: totalLevelInc > maxLevelInc,
    },
    pointBuy: {
      budget: state.pointBuyBudget,
      spent: pointBuySpent,
      remaining: state.pointBuyBudget - pointBuySpent,
      overBudget: pointBuyOverBudget,
      customRange,
    },
    skillRows,
    skillsBudget: {
      total: derived.skillRanksTotal,
      spent: skillsSpent,
      remaining: derived.skillRanksTotal - skillsSpent,
      maxRankPerSkill: derived.level,
      overBudget: skillsSpent > derived.skillRanksTotal,
      ...(derived.abpIntBonusRanksTotal > 0
        ? { abpIntBonusRanks: derived.abpIntBonusRanksTotal }
        : {}),
    },
    abpEnabled,
    abp: abpView,

    featFilter: state.featFilter,
    featStatusFilterOptions: [
      { id: "all" as const, label: "All", active: state.featFilter.statusFilter === "all" },
      {
        id: "recommended" as const,
        label: "Recommended",
        active: state.featFilter.statusFilter === "recommended",
      },
      {
        id: "available" as const,
        label: "Available",
        active: state.featFilter.statusFilter === "available",
      },
      {
        id: "unavailable" as const,
        label: "Unavailable",
        active: state.featFilter.statusFilter === "unavailable",
      },
      ...(state.rulesetVariant === "eitr_2021"
        ? [
            {
              id: "eitr-consolidated" as const,
              label: "Consolidated",
              active: state.featFilter.statusFilter === "eitr-consolidated",
            },
            {
              id: "eitr-removed" as const,
              label: "Removed",
              active: state.featFilter.statusFilter === "eitr-removed",
            },
          ]
        : []),
    ],
    featBudget: {
      totalSlots: derived.featSlotsTotal,
      usedSlots: state.selectedFeats.length,
      remainingSlots: derived.featSlotsTotal - state.selectedFeats.length,
    },
    selectedFeats,
    hasSelectedFeats: selectedFeats.length > 0,
    activeChoiceSets,
    hasActiveChoiceSets: activeChoiceSets.length > 0,
    unresolvedChoiceSetCount,
    visibleFeats,
    pagedFeats,
    hasVisibleFeats: visibleFeats.length > 0,
    featById,
    eitrCapabilities: derived.eitrCapabilities,

    spellcasting: {
      isCaster,
      isExtractUser: derived.hasAlchemistExtracts,
      traditionLabel,
      castingAbility: derived.primaryCastingAbility,
      maxSpellLevelByTradition: derived.maxSpellLevelByTradition,
      maxExtractLevel: derived.maxExtractLevel,
      extractFaqNote,
      spellSearch: spellSearchRaw,
      spellListFilteredByClass,
      totalAvailableSpellCount,
      spellsTruncated,
      spellTruncationLabel,
      availableSpells,
      spellLevelFilter,
      spellLevelTabs,
      pagedSpells,
      hasPagedSpells: pagedSpells.items.length > 0,
      selectedSpells,
      hasAvailableSpells: availableSpells.length > 0,
      hasSelectedSpells: selectedSpells.length > 0,
    },
    summary: {
      bab: derived.bab,
      formattedBab: formatSigned(derived.bab),
      hpMax: derived.hpMax,
      acNormal: derived.ac.normal,
      acTouch: derived.ac.touch,
      acFlatFooted: derived.ac.flatFooted,
      fort: derived.saves.fort,
      ref: derived.saves.ref,
      will: derived.saves.will,
      formattedFort: formatSigned(derived.saves.fort),
      formattedRef: formatSigned(derived.saves.ref),
      formattedWill: formatSigned(derived.saves.will),
      initiative: derived.initiative,
      formattedInitiative: formatSigned(derived.initiative),
      spellDc: derived.spellDc,
      activeClassFeatures: derived.activeFeatureLabels,
      pagedActiveClassFeatures,
    },

    showBenchpressingAdvisor: benchPanel.visible,
    benchpressing: benchPanel,

    provenance: {
      original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
      originalBookVerified: DEFAULT_PROVENANCE.originalBookVerified,
      bestiarySampleSize: 3658,
      summary: "Calibrated against 3,658 Bestiary creatures · original_book_verified: false",
    },
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
    originalBookVerified: DEFAULT_PROVENANCE.originalBookVerified,
  };
}

/* -------------------------------------------------------------------------- */
/*  Finalize Builder State to Deterministic Actor Spec & Pipeline Input       */
/* -------------------------------------------------------------------------- */

export function finalizeBuilderToActorSpec(
  state: CharacterBuilderState,
  index: CompiledRuleIndex = getDefaultCompiledRuleIndex(),
): FinalizedBuilderActorSpec {
  const ctx = prepareCharacterBuilderContext(state, index);
  const archInfo = computeArchetypeDiffMatrix(state, index);
  const derived = computeDerivedMechanics(state, archInfo, index);
  const race = resolveRaceDef(state.raceId);

  const blockingReasons = [...ctx.blockingReasons];
  const featSpecs: FinalizedFeatSpec[] = [];
  const items: ActorItemInput[] = [];
  const storedChoices: Record<string, string> = {};

  // Build chronological per-level ActorPrerequisiteState slice `1..L` (CRB p. 112)
  const buildActorPrereqStateAtLevel = (
    targetLevel: number,
    priorFeats: readonly string[],
  ): ActorPrerequisiteState => {
    const clampedLvl = Math.max(1, Math.min(derived.level, Math.trunc(targetLevel)));
    // Allocate class levels chronologically: starting base class first, remaining base classes, then prestige classes
    const orderedBase = Object.entries(state.classLevels).filter(([, lv]) => lv > 0);
    const startNorm = normalizeClassTag(state.startingClassTag ?? orderedBase[0]?.[0] ?? state.primaryClassTag);
    orderedBase.sort(([a], [b]) => {
      const na = normalizeClassTag(a);
      const nb = normalizeClassTag(b);
      if (na === startNorm && nb !== startNorm) return -1;
      if (nb === startNorm && na !== startNorm) return 1;
      return 0;
    });
    const orderedPrestige = Object.entries(sanitizePrestigeClassLevels(state.prestigeClassLevels)).filter(
      ([, lv]) => lv > 0,
    );

    const sliceClassLevels: Record<string, number> = {};
    const slicePrestigeLevels: Record<string, number> = {};
    const sliceFracEntries: ClassProgressionEntry[] = [];
    let remaining = clampedLvl;
    let sliceBab = 0;

    for (const [clsTag, fullLv] of orderedBase) {
      if (remaining <= 0) break;
      const take = Math.min(fullLv, remaining);
      remaining -= take;
      const normCls = normalizeClassTag(clsTag);
      sliceClassLevels[normCls] = (sliceClassLevels[normCls] ?? 0) + take;
      const def = resolveClassDef(normCls);
      const vigSpec: VigilanteSpecialization = state.vigilanteSpecialization ?? "stalker";
      const baseDefBabRate =
        normCls === "vigilante" ? getVigilanteBabRate(vigSpec) : def.babRate;
      const effBabRate = archInfo.babRateOverrides.get(normCls) ?? baseDefBabRate;
      sliceFracEntries.push({
        classSlug: def.tag,
        level: take,
        babRate: effBabRate,
        fortRate: def.goodSaves.fort ? "good" : "poor",
        refRate: def.goodSaves.ref ? "good" : "poor",
        willRate: def.goodSaves.will ? "good" : "poor",
        ...(normCls === "vigilante" ? { vigilanteSpecialization: vigSpec } : {}),
      });
      if (!state.useFractionalBaseBonuses) {
        sliceBab += computeClassBab(effBabRate, take);
      }
    }
    for (const [pId, fullPLv] of orderedPrestige) {
      if (remaining <= 0) break;
      const take = Math.min(fullPLv, remaining);
      remaining -= take;
      const spec = PRESTIGE_CLASS_CATALOG[pId];
      if (!spec) continue;
      sliceClassLevels[pId] = (sliceClassLevels[pId] ?? 0) + take;
      slicePrestigeLevels[pId] = take;
      sliceFracEntries.push({
        classSlug: spec.id,
        level: take,
        babRate: spec.babRate,
        fortRate: spec.fortRate,
        refRate: spec.refRate,
        willRate: spec.willRate,
        isPrestige: true,
      });
      if (!state.useFractionalBaseBonuses) {
        sliceBab += computeClassBab(spec.babRate, take);
      }
    }
    if (state.useFractionalBaseBonuses) {
      sliceBab = computeFractionalBaseBonuses(sliceFracEntries).fractionalBab;
    }

    // Cap level-up ability increases to those actually earned by `clampedLvl` (floor(clampedLvl / 4))
    let allowedLevelInc = Math.floor(clampedLvl / 4);
    const sliceAbilities: Record<AbilityKey, number> = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
    for (const ab of ABILITY_KEYS) {
      const requested = Math.max(0, state.levelAbilityIncreases[ab] ?? 0);
      const applied = Math.min(requested, allowedLevelInc);
      allowedLevelInc -= applied;
      sliceAbilities[ab] = (state.baseAbilities[ab] ?? 10) + (derived.racialMods[ab] ?? 0) + applied;
    }

    // Compute max spell levels at `clampedLvl` (including prestige casting advancement unlocked by `clampedLvl`)
    const slicePrestigeAdv = computePrestigeAdvancementMap(
      slicePrestigeLevels,
      sanitizePrestigeCastingTargets(state.prestigeCastingTargets),
      state.favoredPrestigeClassId ? normalizePrestigeClassId(state.favoredPrestigeClassId) : null,
      typeof state.prestigiousSpellcasterCount === "number" ? Math.max(0, Math.floor(state.prestigiousSpellcasterCount)) : 0,
    );
    let sliceMaxArcane = 0;
    let sliceMaxDivine = 0;
    let sliceMaxPsychic = 0;
    for (const [clsTag, clsLv] of Object.entries(sliceClassLevels)) {
      if (PRESTIGE_CLASS_CATALOG[clsTag]) continue;
      const def = resolveClassDef(clsTag);
      if (!def.spellcasting || def.spellcasting.tradition === "extracts") continue;
      const castAb = archInfo.castingAbilityOverrides.get(def.tag) ?? def.spellcasting.ability;
      const effLv = clsLv + (slicePrestigeAdv.get(normalizeClassTag(clsTag)) ?? 0);
      const maxSl = computeMaxSpellLevelForClass(def.spellcasting, effLv, sliceAbilities[castAb]);
      if (def.spellcasting.tradition === "arcane") sliceMaxArcane = Math.max(sliceMaxArcane, maxSl);
      else if (def.spellcasting.tradition === "divine") sliceMaxDivine = Math.max(sliceMaxDivine, maxSl);
      else if (def.spellcasting.tradition === "psychic") sliceMaxPsychic = Math.max(sliceMaxPsychic, maxSl);
    }

    // Cap skill ranks at `clampedLvl`
    const sliceSkillRanks: Record<string, number> = {};
    for (const [sk, rk] of Object.entries(state.skillRanks)) {
      sliceSkillRanks[sk] = Math.min(clampedLvl, Math.max(0, Math.trunc(Number(rk) || 0)));
    }

    const expandedPrior = [...priorFeats];
    if (state.rulesetVariant === "eitr_2021") {
      const priorSet = new Set(priorFeats);
      if (priorSet.has("feat:weapon_focus")) expandedPrior.push("feat:weapon_focus_selected_weapon_group");
      if (priorSet.has("feat:greater_weapon_focus")) expandedPrior.push("feat:greater_weapon_focus_selected_weapon_group");
      if (priorSet.has("feat:weapon_specialization")) expandedPrior.push("feat:weapon_specialization_selected_weapon_group");
      if (priorSet.has("feat:greater_weapon_specialization")) expandedPrior.push("feat:greater_weapon_specialization_selected_weapon_group");
      if (priorSet.has("feat:improved_critical")) expandedPrior.push("feat:improved_critical_selected_weapon_group");
    }

    const ekSliceLv = slicePrestigeLevels.eldritch_knight ?? 0;
    const sliceEffectiveClassLevels: Record<string, number> = {};
    if (ekSliceLv > 0) {
      sliceEffectiveClassLevels.fighter = (sliceClassLevels.fighter ?? 0) + ekSliceLv;
    }

    return {
      ...derived.actorPrereqState,
      rulesetVariant: state.rulesetVariant,
      characterLevel: clampedLvl,
      bab: sliceBab,
      abilities: sliceAbilities,
      classLevels: sliceClassLevels,
      ...(Object.keys(sliceEffectiveClassLevels).length > 0 ? { effectiveClassLevels: sliceEffectiveClassLevels } : {}),
      skillRanks: sliceSkillRanks,
      ownedFeats: expandedPrior,
      maxSpellLevelByTradition: {
        arcane: sliceMaxArcane,
        divine: sliceMaxDivine,
        psychic: sliceMaxPsychic,
      },
    };
  };

  // L5.3: Validate full feat schedule chronologically via `validateEitrFeatSchedule`
  if (state.selectedFeats.length > 0) {
    const scheduledPicks: ScheduledFeatPick[] = state.selectedFeats.map((sf) => {
      const normId = normalizeFeatId(sf.featId);
      const compiledNode = index.getCompiledFeatPrereq(normId);
      const featDef = compiledNode
        ? toFeatDefinition(compiledNode)
        : { id: normId, name: sf.name, prerequisites: [] };
      return { feat: featDef, takenLevel: sf.takenLevel };
    });
    const sched = validateEitrFeatSchedule(scheduledPicks, buildActorPrereqStateAtLevel);
    if (sched.hasCycle) {
      blockingReasons.push(`Feat prerequisite cycle detected: ${sched.cycleNodes.join(" -> ")}.`);
    }
    for (const res of sched.results) {
      if (!res.legal && res.missingPrerequisites.length > 0) {
        blockingReasons.push(`Feat "${res.featId}" schedule invalid: ${res.missingPrerequisites.join("; ")}.`);
      }
    }
  }

  // Collect resolved Weapon Focus choices for same-weapon / same-weapon-group validation
  const weaponFocusChoices = new Set<string>();
  for (const sf of state.selectedFeats) {
    if (normalizeFeatId(sf.featId) === "feat:weapon_focus") {
      const ch = getStoredChoiceForPick(sf, state.choiceSelections, state.rulesetVariant, index);
      if (ch) weaponFocusChoices.add(ch);
    }
  }

  for (const sf of state.selectedFeats) {
    const normId = normalizeFeatId(sf.featId);
    const featRow = ctx.featById.get(normId);
    const compiledNode = index.getCompiledFeatPrereq(normId);

    // Strictly block EitR-exclusive feats under `paizo_1pp` (even when filtered from `ctx.featById`)
    if (
      state.rulesetVariant === "paizo_1pp" &&
      (EITR_EXCLUSIVE_FEAT_IDS.includes(normId) || compiledNode?.rulesetScope === "eitr_2021")
    ) {
      blockingReasons.push(
        `Feat "${sf.name}" is exclusive to Elephant in the Room (2021) and cannot be selected under Paizo 1PP RAW.`,
      );
    }

    if (featRow && !featRow.legal) {
      blockingReasons.push(
        `Feat "${sf.name}" is illegal: ${featRow.missingPrerequisites.join("; ")}.`,
      );
    }

    const prompt = buildChoiceSetPromptView(
      normId,
      sf.name,
      state.rulesetVariant,
      state.choiceSelections,
      index,
      {
        pickId: sf.pickId,
        pickChoiceValue: sf.choiceValue ?? null,
        allowLegacyFeatKey: false,
      },
    );

    // Validate same-group / ranged-group compatibility for Weapon Focus dependent feats
    const resolvedChoice = (prompt?.selectedValue ?? sf.choiceValue ?? "").trim().toLowerCase();
    if (
      (normId === "feat:weapon_specialization" ||
        normId === "feat:greater_weapon_focus" ||
        normId === "feat:greater_weapon_specialization") &&
      resolvedChoice &&
      weaponFocusChoices.size > 0 &&
      !weaponFocusChoices.has(resolvedChoice)
    ) {
      blockingReasons.push(
        `Feat "${sf.name}" (${resolvedChoice}) requires Weapon Focus in the matching ${state.rulesetVariant === "eitr_2021" ? "weapon group" : "weapon"}.`,
      );
    }
    if (normId === "feat:point_blank_master" && weaponFocusChoices.size > 0) {
      const validRanged = [...weaponFocusChoices].some((ch) =>
        state.rulesetVariant === "eitr_2021"
          ? RANGED_WEAPON_GROUPS.has(ch)
          : RANGED_WEAPON_SLUGS.has(ch) || ch.includes("bow") || ch.includes("sling") || ch.includes("gun") || ch.includes("pistol") || ch.includes("musket"),
      );
      if (!validRanged) {
        blockingReasons.push(
          `Feat "${sf.name}" requires Weapon Focus with a ranged weapon${state.rulesetVariant === "eitr_2021" ? " group (Bows, Crossbows, or Thrown)" : ""}.`,
        );
      }
    }

    const featChoices: Record<string, string> = {};
    if (prompt && prompt.selectedValue) {
      featChoices[prompt.flag] = prompt.selectedValue;
      storedChoices[prompt.flag] = prompt.selectedValue;
      storedChoices[prompt.key] = prompt.selectedValue;
    }

    const rawRules = index.getCompiledItemRules(normId);
    const adaptedRules = adaptRulesForRulesetVariant(rawRules, state.rulesetVariant);
    const choiceRule = getChoiceSetRuleForFeat(normId, sf.name, state.rulesetVariant, index);
    const hasChoiceRuleAlready = adaptedRules.some((r) => r.key === "ChoiceSet");
    const finalFeatRules: PF1RuleElementSource[] =
      choiceRule && !hasChoiceRuleAlready ? [choiceRule, ...adaptedRules] : adaptedRules;

    const adjustedName = prompt?.adjustedFeatName ?? sf.name;
    featSpecs.push({
      pickId: sf.pickId,
      featId: normId,
      name: sf.name,
      adjustedName,
      takenLevel: sf.takenLevel,
      ...(prompt?.selectedValue ? { choiceValue: prompt.selectedValue } : sf.choiceValue ? { choiceValue: sf.choiceValue } : {}),
      choiceSelections: featChoices,
      rules: finalFeatRules,
    });

    items.push({
      id: sf.pickId,
      name: adjustedName,
      tag: normId,
      type: "feat",
      ...(compiledNode?.uuid ? { uuid: compiledNode.uuid } : {}),
      enabled: true,
      rules: finalFeatRules,
      choices: featChoices,
    });
  }

  // Add active archetypes as rules/items
  const archetypeRules: PF1RuleElementSource[] = archInfo.allActiveArchetypes.map((a) => a.rule);
  for (const arch of archInfo.allActiveArchetypes) {
    items.push({
      id: arch.archetypeId,
      name: arch.name,
      tag: arch.archetypeId,
      type: "archetype",
      enabled: true,
      rules: [arch.rule],
    });
  }

  // Synthesize EitR universal rules (strictly [] when paizo_1pp!)
  const eitrSyntheticRules = buildEitrSyntheticRules(
    {
      bab: derived.bab,
      level: derived.level,
      abilities: derived.abilities,
      ownedFeats: state.selectedFeats.map((f) => f.featId),
      classLevels: state.classLevels,
    },
    state.rulesetVariant,
  );

  const actorRules: PF1RuleElementSource[] = [...archetypeRules, ...eitrSyntheticRules];

  const spells: FinalizedSpellSpec[] = state.selectedSpellIds.map((id) => {
    const sp = index.getCompiledSpellEffectLink(id);
    return {
      spellId: sp?.spellId ?? id,
      name: sp?.name ?? humanizeSlug(id),
      level: sp?.level ?? 1,
      school: sp?.school ?? "universal",
      uuid: sp?.uuid ?? "",
    };
  });

  const abpActive = derived.abpConfig.mode !== "disabled";
  const finalizedAbpSelections: ActorAbpSelections | undefined = abpActive
    ? sanitizeAbpSelections(state.abpSelections)
    : undefined;

  const pipelineInput: ActorPipelineInput = {
    actorId: state.id,
    rulesetVariant: state.rulesetVariant,
    rules: actorRules,
    baseRollContext: emptyRollContext(),
    items,
    baseAbilities: { ...derived.preAbpAbilities },
    baseSize: race.size,
    level: derived.level,
    bab: derived.bab,
    baseSaves: { ...derived.baseSaves },
    classes: { ...state.classLevels, ...sanitizePrestigeClassLevels(state.prestigeClassLevels) },
    baseClassFeatures: archInfo.baseFeatureDescriptors,
    storedChoices,
    knownSkills: Object.keys(state.skillRanks),
    ...(abpActive && finalizedAbpSelections
      ? {
          abp: {
            config: derived.abpConfig,
            selections: finalizedAbpSelections,
            actorKind: "pc" as const,
          },
        }
      : {}),
  };

  // Deduplicate blocking reasons cleanly
  const dedupedBlockers = [...new Set(blockingReasons)];
  const blocked = dedupedBlockers.length > 0;

  return {
    legal: !blocked,
    blocked,
    blockingReasons: dedupedBlockers,
    actorId: state.id,
    name: state.name,
    rulesetVariant: state.rulesetVariant,
    useFractionalBaseBonuses: state.useFractionalBaseBonuses,
    selectedAlternateRacialTraitIds: [...(state.selectedAlternateRacialTraitIds ?? [])],
    selectedCharacterTraitIds: [...(state.selectedCharacterTraitIds ?? [])],
    drawbackCount: state.drawbackCount ?? 0,
    prestigeClassLevels: sanitizePrestigeClassLevels(state.prestigeClassLevels),
    prestigeCastingTargets: sanitizePrestigeCastingTargets(state.prestigeCastingTargets),
    favoredPrestigeClassId: state.favoredPrestigeClassId
      ? normalizePrestigeClassId(state.favoredPrestigeClassId)
      : null,
    prestigiousSpellcasterCount:
      typeof state.prestigiousSpellcasterCount === "number" &&
      Number.isFinite(state.prestigiousSpellcasterCount)
        ? Math.max(0, Math.floor(state.prestigiousSpellcasterCount))
        : 0,
    alignment: state.alignment,
    raceId: race.id,
    raceName: race.name,
    size: race.size,
    speedFt: race.speedFt,
    level: derived.level,
    role: derived.role,
    classes: { ...state.classLevels, ...sanitizePrestigeClassLevels(state.prestigeClassLevels) },
    archetypes: archInfo.allActiveArchetypes.map((a) => a.archetypeId),
    archetypeConflicts: archInfo.allConflicts,
    baseAbilities: { ...state.baseAbilities },
    abilities: { ...derived.abilities },
    abilityMods: { ...derived.abilityMods },
    bab: derived.bab,
    baseSaves: { ...derived.baseSaves },
    saves: { ...derived.saves },
    hpMax: derived.hpMax,
    ac: derived.ac,
    skillRanks: { ...state.skillRanks },
    feats: featSpecs,
    choiceSelections: { ...state.choiceSelections },
    classFeatures: derived.activeFeatureLabels,
    delayedClassFeatures: archInfo.allDelayed,
    spells,
    maxSpellLevelByTradition: derived.maxSpellLevelByTradition,
    maxExtractLevel: derived.maxExtractLevel,
    rules: actorRules,
    items,
    pipelineInput,
    benchpressing: ctx.benchpressing.evaluation,
    ...(abpActive ? { abpConfig: derived.abpConfig } : {}),
    ...(abpActive && finalizedAbpSelections ? { abpSelections: finalizedAbpSelections } : {}),
    provenance: {
      original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
      originalBookVerified: DEFAULT_PROVENANCE.originalBookVerified,
      rulesetVariant: state.rulesetVariant,
      bestiarySampleSize: 3658,
    },
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
    originalBookVerified: DEFAULT_PROVENANCE.originalBookVerified,
  };
}

/* -------------------------------------------------------------------------- */
/*  ApplicationV2 Action Handler Adapter (Zero Foundry Globals)               */
/* -------------------------------------------------------------------------- */

export interface BuilderActionTarget {
  readonly dataset?: Readonly<Record<string, string | undefined>>;
  readonly value?: string;
}

export interface CharacterBuilderActionCallbacks {
  readonly onSetStep?: (step: BuilderStepId) => void;
  readonly onNextStep?: () => void;
  readonly onPrevStep?: () => void;
  readonly onSetRulesetVariant?: (variant: RulesetVariant) => void;
  readonly onSelectRace?: (raceId: string) => void;
  readonly onSelectRacialAbility?: (ability: AbilityKey) => void;
  readonly onSelectAlignment?: (alignment: PF1Alignment) => void;
  readonly onSelectRole?: (role: BenchpressingRole) => void;
  readonly onSelectClass?: (classTag: string) => void;
  readonly onAdjustClassLevel?: (delta: number) => void;
  readonly onToggleArchetype?: (archetypeId: string) => void;
  readonly onAdjustAbility?: (ability: AbilityKey, delta: number) => void;
  readonly onAdjustSkillRank?: (skillKey: string, delta: number) => void;
  readonly onFilterFeatStatus?: (status: FeatStatusFilter) => void;
  readonly onPickFeat?: (featId: string) => void;
  readonly onUnpickFeat?: (featId: string) => void;
  readonly onResolveChoiceSet?: (featId: string, value: string, flag?: string) => void;
  readonly onToggleSpell?: (spellId: string) => void;
  readonly onAdjustAbpProwess?: (pool: "mental" | "physical" | "unified", ability: AbilityKey, delta: number) => void;
  readonly onToggleAbpIntSkill?: (skillKey: string) => void;
  readonly onToggleAbpLegendaryGift?: (giftId: AbpLegendaryGiftId, targetAbility?: AbilityKey | null) => void;
  readonly onResetAbpSelections?: () => void;
  readonly onFinalize?: () => void;
  readonly onClose?: () => void;
}

export type BuilderActionHandler = (event: unknown, target: BuilderActionTarget) => void;

export function createCharacterBuilderActionHandlers(
  callbacks: CharacterBuilderActionCallbacks,
): Readonly<Record<string, BuilderActionHandler>> {
  return Object.freeze({
    setBuilderStep: (_event, target) => {
      const step = target.dataset?.step as BuilderStepId | undefined;
      if (step && BUILDER_STEPS.some((s) => s.id === step)) {
        callbacks.onSetStep?.(step);
      }
    },
    nextBuilderStep: () => {
      callbacks.onNextStep?.();
    },
    prevBuilderStep: () => {
      callbacks.onPrevStep?.();
    },
    setRulesetVariant: (_event, target) => {
      const variant = target.dataset?.ruleset;
      if (variant === "paizo_1pp" || variant === "eitr_2021") {
        callbacks.onSetRulesetVariant?.(variant);
      }
    },
    selectRace: (_event, target) => {
      const raceId = target.dataset?.raceId;
      if (raceId) callbacks.onSelectRace?.(raceId);
    },
    selectRacialAbility: (_event, target) => {
      const ab = target.dataset?.ability as AbilityKey | undefined;
      if (ab && ABILITY_KEYS.includes(ab)) {
        callbacks.onSelectRacialAbility?.(ab);
      }
    },
    selectAlignment: (_event, target) => {
      const alignment = target.dataset?.alignment as PF1Alignment | undefined;
      if (alignment && PF1_ALIGNMENTS.includes(alignment)) {
        callbacks.onSelectAlignment?.(alignment);
      }
    },
    selectRole: (_event, target) => {
      const role = target.dataset?.role as BenchpressingRole | undefined;
      if (role && BENCHPRESSING_ROLES.includes(role)) {
        callbacks.onSelectRole?.(role);
      }
    },
    selectClass: (_event, target) => {
      const classTag = target.dataset?.classTag;
      if (classTag) callbacks.onSelectClass?.(classTag);
    },
    adjustClassLevel: (_event, target) => {
      const delta = Number(target.dataset?.delta ?? "0");
      if (Number.isFinite(delta) && delta !== 0) {
        callbacks.onAdjustClassLevel?.(Math.trunc(delta));
      }
    },
    toggleArchetype: (_event, target) => {
      const archetypeId = target.dataset?.archetypeId;
      if (archetypeId) callbacks.onToggleArchetype?.(archetypeId);
    },
    adjustAbility: (_event, target) => {
      const ab = target.dataset?.ability as AbilityKey | undefined;
      const delta = Number(target.dataset?.delta ?? "0");
      if (ab && ABILITY_KEYS.includes(ab) && Number.isFinite(delta) && delta !== 0) {
        callbacks.onAdjustAbility?.(ab, Math.trunc(delta));
      }
    },
    adjustSkillRank: (_event, target) => {
      const skill = target.dataset?.skill;
      const delta = Number(target.dataset?.delta ?? "0");
      if (skill && Number.isFinite(delta) && delta !== 0) {
        callbacks.onAdjustSkillRank?.(skill, Math.trunc(delta));
      }
    },
    filterFeatStatus: (_event, target) => {
      const status = target.dataset?.status as FeatStatusFilter | undefined;
      if (status) callbacks.onFilterFeatStatus?.(status);
    },
    pickFeat: (_event, target) => {
      const featId = target.dataset?.featId;
      if (featId) callbacks.onPickFeat?.(featId);
    },
    unpickFeat: (_event, target) => {
      const key = target.dataset?.pickId || target.dataset?.featId;
      if (key) callbacks.onUnpickFeat?.(key);
    },
    resolveChoiceSet: (_event, target) => {
      const key = target.dataset?.pickId || target.dataset?.featId;
      const flag = target.dataset?.flag;
      const value = target.value ?? target.dataset?.value ?? "";
      if (key && value) {
        callbacks.onResolveChoiceSet?.(key, value, flag);
      }
    },
    toggleSpell: (_event, target) => {
      const spellId = target.dataset?.spellId;
      if (spellId) callbacks.onToggleSpell?.(spellId);
    },
    adjustAbpProwess: (_event, target) => {
      const pool = target.dataset?.pool;
      const ab = target.dataset?.ability as AbilityKey | undefined;
      const delta = Number(target.dataset?.delta ?? "0");
      if (
        (pool === "mental" || pool === "physical" || pool === "unified")
        && ab
        && ABILITY_KEYS.includes(ab)
        && Number.isFinite(delta)
        && delta !== 0
      ) {
        callbacks.onAdjustAbpProwess?.(pool, ab, Math.trunc(delta));
      }
    },
    toggleAbpIntSkill: (_event, target) => {
      const skillKey = target.dataset?.skill ?? target.value;
      if (skillKey) callbacks.onToggleAbpIntSkill?.(skillKey);
    },
    toggleAbpLegendaryGift: (_event, target) => {
      const giftId = target.dataset?.giftId as AbpLegendaryGiftId | undefined;
      const rawTarget = target.dataset?.targetAbility as AbilityKey | undefined;
      const targetAbility = rawTarget && ABILITY_KEYS.includes(rawTarget) ? rawTarget : null;
      if (giftId && giftId in ABP_LEGENDARY_GIFTS) {
        callbacks.onToggleAbpLegendaryGift?.(giftId, targetAbility);
      }
    },
    resetAbpSelections: () => {
      callbacks.onResetAbpSelections?.();
    },
    finalizeBuilder: () => {
      callbacks.onFinalize?.();
    },
    closeCharacterBuilder: () => {
      callbacks.onClose?.();
    },
  });
}

// Re-export convenience constants for downstream UX consumers
export { SAVE_KEYS, computeAutoGrantedProficienciesAndFeats };
