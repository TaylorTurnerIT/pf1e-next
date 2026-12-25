/**
 * PF1e-Next Pure-TypeScript Prestige Classes & Fractional Multiclass (`PU p. 96`)
 * Engine (`module/rules/prestige-and-fractional.ts`).
 *
 * Covers:
 * 1. Exact integer-rational Fractional Multiclass BAB & Base Saves (*Pathfinder Unchained* p. 96):
 *    - BAB denominator 4 (`high=4/4`, `med=3/4`, `low=2/4`).
 *    - Saves denominator 6 (`good=3/6`, `poor=2/6`, `+2` (`+12/6`) added ONCE per save if ANY class is good).
 *    - ZERO floating-point drift (e.g., `3 * 1/3 = 1` exact, never `0.9999999999 -> 0`).
 * 2. Structured catalog of 14 core/iconic PF1e prestige classes with HD, BAB rate, good saves,
 *    entry prerequisites, and exact level-by-level spellcasting advancement schedules.
 * 3. Strict single-target class binding (one prestige class cannot advance two arcane classes
 *    simultaneously; `mystic_theurge` binds strictly 1 arcane + 1 divine class).
 * 4. *Prestigious Spellcaster* feat recovery strictly bound to the chosen favored prestige class's
 *    actually taken dead levels.
 *
 * Track B parity references: `formal/PF1e/Tier3Systems.lean` (`babQuarterRate`,
 * `fractionalGoodSaveDipBonus`), `pf1_sys/feats_prestige.py`.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies,
 * zero Node-only imports.
 *
 * Provenance: `original_book_verified: false`.
 */

import { EITR_FEAT_ALIASES, isEitrUniversalPrereqSatisfied } from "../engine/prerequisite-dag";
import { normalizeClassTag } from "../engine/class-tags";
import type { RulesetVariant } from "../engine/types";

/* -------------------------------------------------------------------------- */
/*  Shared Helpers & Canonical Normalizers                                    */
/* -------------------------------------------------------------------------- */

function toSnakeToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const snake = trimmed
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return snake.length > 0 ? snake : null;
}

function toFiniteInt(value: number, fallback = 0): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.trunc(value);
}

/* -------------------------------------------------------------------------- */
/*  1. Fractional Multiclass BAB & Base Saves (PU p. 96)                      */
/* -------------------------------------------------------------------------- */

export type BabProgressionRate = "high" | "med" | "low";
export type SaveProgressionRate = "good" | "poor";
export type VigilanteSpecialization = "avenger" | "stalker";

/**
 * UI p. 11: Vigilante specialization sets BAB progression:
 * - Avenger -> `"high"` (full BAB = level)
 * - Stalker -> `"med"` (3/4 BAB = floor(3 * level / 4), grants Hidden Strike)
 */
export function getVigilanteBabRate(specialization: VigilanteSpecialization = "stalker"): BabProgressionRate {
  return specialization === "avenger" ? "high" : "med";
}

export interface ClassProgressionEntry {
  readonly classSlug: string;
  readonly level: number;
  readonly babRate: BabProgressionRate;
  readonly fortRate: SaveProgressionRate;
  readonly refRate: SaveProgressionRate;
  readonly willRate: SaveProgressionRate;
  /** True for PF1e Prestige Classes (CRB p. 375 save progression: good = floor((lvl+1)/2), poor = floor((lvl+1)/3)). */
  readonly isPrestige?: boolean;
  /** Optional Vigilante specialization override (`avenger` -> full BAB, `stalker` -> 3/4 BAB). */
  readonly vigilanteSpecialization?: VigilanteSpecialization;
}

export interface RationalValue {
  readonly numerator: number;
  readonly denominator: number;
}

export interface FractionalBaseBonusesResult {
  readonly totalLevel: number;
  readonly fractionalBab: number;
  readonly fractionalBabRational: RationalValue;
  readonly standardBab: number;
  readonly babDelta: number;
  readonly fractionalSaves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly fractionalSaveRationals: {
    readonly fort: RationalValue;
    readonly ref: RationalValue;
    readonly will: RationalValue;
  };
  readonly standardSaves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly saveGoodClassCounts: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly goodSaveOneTimeBonusApplied: {
    readonly fort: boolean;
    readonly ref: boolean;
    readonly will: boolean;
  };
  readonly original_book_verified: false;
}

function babQuarterNumerator(rate: BabProgressionRate): number {
  switch (rate) {
    case "high":
      return 4;
    case "med":
      return 3;
    case "low":
      return 2;
  }
}

function saveSixthNumerator(rate: SaveProgressionRate): number {
  return rate === "good" ? 3 : 2;
}

function standardBabForClass(rate: BabProgressionRate, level: number): number {
  return Math.floor((babQuarterNumerator(rate) * level) / 4);
}

function standardSaveForClass(
  rate: SaveProgressionRate,
  level: number,
  isPrestige = false,
): number {
  if (level <= 0) return 0;
  if (isPrestige) {
    // CRB p. 375 Table 11-1 Prestige Class Base Save Bonuses
    return rate === "good" ? Math.floor((level + 1) / 2) : Math.floor((level + 1) / 3);
  }
  return rate === "good" ? 2 + Math.floor(level / 2) : Math.floor(level / 3);
}

/**
 * Compute exact Fractional Base Bonuses (*Pathfinder Unchained* p. 96) using pure
 * integer-rational arithmetic (denominator `4` for BAB, denominator `6` for saves).
 *
 * Eliminates all IEEE 754 floating-point drift (e.g. `3 * 1/3` = `6/6` = `1` exact).
 * Adds the `+2` (`+12/6`) good-save bonus **ONCE** per save if any class with `level >= 1`
 * has that save as `"good"`.
 */
export function computeFractionalBaseBonuses(
  entries: readonly ClassProgressionEntry[],
): FractionalBaseBonusesResult {
  let totalLevel = 0;
  let babNum4 = 0;
  let stdBab = 0;

  let fortNum6 = 0;
  let refNum6 = 0;
  let willNum6 = 0;

  let stdFort = 0;
  let stdRef = 0;
  let stdWill = 0;

  let fortGoodClasses = 0;
  let refGoodClasses = 0;
  let willGoodClasses = 0;

  for (const entry of entries) {
    const lvl = Math.max(0, toFiniteInt(entry.level, 0));
    if (lvl === 0) continue;

    const effectiveBabRate: BabProgressionRate =
      normalizeClassTag(entry.classSlug) === "vigilante" && entry.vigilanteSpecialization !== undefined
        ? getVigilanteBabRate(entry.vigilanteSpecialization)
        : entry.babRate;

    totalLevel += lvl;
    babNum4 += babQuarterNumerator(effectiveBabRate) * lvl;
    stdBab += standardBabForClass(effectiveBabRate, lvl);

    fortNum6 += saveSixthNumerator(entry.fortRate) * lvl;
    refNum6 += saveSixthNumerator(entry.refRate) * lvl;
    willNum6 += saveSixthNumerator(entry.willRate) * lvl;

    const isPrestige = Boolean(entry.isPrestige);
    stdFort += standardSaveForClass(entry.fortRate, lvl, isPrestige);
    stdRef += standardSaveForClass(entry.refRate, lvl, isPrestige);
    stdWill += standardSaveForClass(entry.willRate, lvl, isPrestige);

    if (entry.fortRate === "good") fortGoodClasses += 1;
    if (entry.refRate === "good") refGoodClasses += 1;
    if (entry.willRate === "good") willGoodClasses += 1;
  }

  const fortBonusApplied = fortGoodClasses > 0;
  const refBonusApplied = refGoodClasses > 0;
  const willBonusApplied = willGoodClasses > 0;

  const totalFortNum6 = fortNum6 + (fortBonusApplied ? 12 : 0);
  const totalRefNum6 = refNum6 + (refBonusApplied ? 12 : 0);
  const totalWillNum6 = willNum6 + (willBonusApplied ? 12 : 0);

  const fractionalBab = Math.floor(babNum4 / 4);

  return {
    totalLevel,
    fractionalBab,
    fractionalBabRational: { numerator: babNum4, denominator: 4 },
    standardBab: stdBab,
    babDelta: fractionalBab - stdBab,
    fractionalSaves: {
      fort: Math.floor(totalFortNum6 / 6),
      ref: Math.floor(totalRefNum6 / 6),
      will: Math.floor(totalWillNum6 / 6),
    },
    fractionalSaveRationals: {
      fort: { numerator: totalFortNum6, denominator: 6 },
      ref: { numerator: totalRefNum6, denominator: 6 },
      will: { numerator: totalWillNum6, denominator: 6 },
    },
    standardSaves: {
      fort: stdFort,
      ref: stdRef,
      will: stdWill,
    },
    saveGoodClassCounts: {
      fort: fortGoodClasses,
      ref: refGoodClasses,
      will: willGoodClasses,
    },
    goodSaveOneTimeBonusApplied: {
      fort: fortBonusApplied,
      ref: refBonusApplied,
      will: willBonusApplied,
    },
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  2. Prestige Class Catalog (14 Core / Iconic PF1e Prestige Classes)        */
/* -------------------------------------------------------------------------- */

export type PrestigeCastingMode = "none" | "arcane" | "divine" | "any_single" | "dual_arcane_divine";

export interface PrestigeEntryPrereqs {
  readonly minBab?: number;
  readonly skillRanks?: Readonly<Record<string, number>>;
  readonly requiredFeats?: readonly string[];
  readonly alignmentConstraint?: "lawful" | "evil" | "non_lawful";
  readonly minArcaneSpellLevel?: number;
  readonly minDivineSpellLevel?: number;
  readonly minAnySpellLevel?: number;
  readonly requiresSpontaneousArcane?: boolean;
  readonly minSneakAttackDice?: number;
  /** CRB p. 381 Eldritch Knight: proficiency with ALL martial weapons (not a single-weapon feat). */
  readonly requiresAllMartialWeapons?: boolean;
  /** CRB p. 376 Arcane Trickster: specific required spell(s) such as Mage Hand. */
  readonly requiredSpells?: readonly string[];
  /** CRB p. 374 Arcane Archer: allowed races (Elf or Half-Elf). */
  readonly allowedRaces?: readonly string[];
  /** CRB p. 374 Arcane Archer: Weapon Focus with any bow (or EitR Bows weapon group). */
  readonly requiresWeaponFocusBow?: boolean;
  /** CRB p. 383 Loremaster: minimum metamagic/item-creation feats (3). */
  readonly minMetamagicOrItemCreationFeats?: number;
  /** CRB p. 383 Loremaster: Skill Focus (Knowledge). */
  readonly requiresSkillFocusKnowledge?: boolean;
  /** CRB p. 383 Loremaster: ability to cast 7 different divination spells (one >= 3rd level). */
  readonly minDivinationSpells?: number;
  /** APG p. 280 Stalwart Defender: proficiency with light and medium armor. */
  readonly requiresLightAndMediumArmorProficiency?: boolean;
  /** CRB p. 378 Dragon Disciple: race cannot already be of the dragon type. */
  readonly forbidDragonRace?: boolean;
  /** CRB p. 378 Dragon Disciple: required known language(s) (e.g. Draconic). */
  readonly requiredLanguages?: readonly string[];
  /** CRB p. 378 Dragon Disciple: if candidate has Sorcerer levels, bloodline must be Draconic. */
  readonly requiresSorcererDraconicBloodline?: boolean;
  /** ISWG p. 279 Hellknight: must slay a devil with HD > character HD in single combat. */
  readonly requiresHellknightDevilSlay?: boolean;
  /** CRB p. 378 Assassin: must kill someone for no other reason than to join the assassins. */
  readonly requiresAssassinSpecialKill?: boolean;
}

export interface PrestigeClassSpec {
  readonly id: string;
  readonly name: string;
  readonly hitDie: 6 | 8 | 10 | 12;
  readonly maxLevels: 10;
  readonly babRate: BabProgressionRate;
  readonly fortRate: SaveProgressionRate;
  readonly refRate: SaveProgressionRate;
  readonly willRate: SaveProgressionRate;
  readonly skillsPerLevel: number;
  readonly classSkills: readonly string[];
  readonly bonusFeatLevels: readonly number[];
  readonly castingMode: PrestigeCastingMode;
  /** ISG p. 198 Evangelist: Aligned Class may be a non-casting martial class. */
  readonly allowNonCastingAlignedClass?: boolean;
  /** Prestige class levels (1..10) that grant `+1 level of existing spellcasting class`. */
  readonly castingAdvancementLevels: readonly number[];
  /** Prestige class levels (1..10) that do NOT advance spellcasting (used by Prestigious Spellcaster). */
  readonly deadLevels: readonly number[];
  readonly prereqs: PrestigeEntryPrereqs;
  readonly original_book_verified: false;
}

function makePrestige(
  id: string,
  name: string,
  hitDie: 6 | 8 | 10 | 12,
  babRate: BabProgressionRate,
  fortRate: SaveProgressionRate,
  refRate: SaveProgressionRate,
  willRate: SaveProgressionRate,
  castingMode: PrestigeCastingMode,
  castingAdvancementLevels: readonly number[],
  prereqs: PrestigeEntryPrereqs,
  extras: {
    readonly allowNonCastingAlignedClass?: boolean;
    readonly skillsPerLevel: number;
    readonly classSkills: readonly string[];
    readonly bonusFeatLevels?: readonly number[];
  },
): PrestigeClassSpec {
  const advSet = new Set(castingAdvancementLevels);
  const deadLevels: number[] = [];
  if (castingMode !== "none") {
    for (let lvl = 1; lvl <= 10; lvl++) {
      if (!advSet.has(lvl)) deadLevels.push(lvl);
    }
  }
  return {
    id,
    name,
    hitDie,
    maxLevels: 10,
    babRate,
    fortRate,
    refRate,
    willRate,
    skillsPerLevel: extras.skillsPerLevel,
    classSkills: Object.freeze([...extras.classSkills]),
    bonusFeatLevels: Object.freeze([...(extras.bonusFeatLevels ?? [])]),
    castingMode,
    ...(extras.allowNonCastingAlignedClass ? { allowNonCastingAlignedClass: true } : {}),
    castingAdvancementLevels: Object.freeze([...castingAdvancementLevels]),
    deadLevels: Object.freeze(deadLevels),
    prereqs,
    original_book_verified: false,
  };
}

const ALL_KNOWLEDGE_SKILLS: readonly string[] = Object.freeze([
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
]);

const ALL_10: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const SKIP_1: readonly number[] = [2, 3, 4, 5, 6, 7, 8, 9, 10];
const SKIP_1_5_9: readonly number[] = [2, 3, 4, 6, 7, 8, 10];

export const PRESTIGE_CLASS_CATALOG: Readonly<Record<string, PrestigeClassSpec>> = Object.freeze({
  eldritch_knight: makePrestige(
    "eldritch_knight",
    "Eldritch Knight",
    10,
    "high",
    "good",
    "poor",
    "poor",
    "arcane",
    SKIP_1,
    {
      requiresAllMartialWeapons: true,
      minArcaneSpellLevel: 3,
    },
    {
      skillsPerLevel: 2,
      classSkills: [
        "Climb",
        "Knowledge (arcana)",
        "Knowledge (nobility)",
        "Linguistics",
        "Ride",
        "Sense Motive",
        "Spellcraft",
        "Swim",
      ],
      bonusFeatLevels: [1, 5, 9],
    },
  ),
  arcane_trickster: makePrestige(
    "arcane_trickster",
    "Arcane Trickster",
    6,
    "low",
    "poor",
    "good",
    "good",
    "arcane",
    ALL_10,
    {
      alignmentConstraint: "non_lawful",
      skillRanks: { disable_device: 4, escape_artist: 4, knowledge_arcana: 4 },
      minArcaneSpellLevel: 2,
      minSneakAttackDice: 2,
      requiredSpells: ["mage_hand"],
    },
    {
      skillsPerLevel: 4,
      classSkills: [
        "Acrobatics",
        "Appraise",
        "Bluff",
        "Climb",
        "Diplomacy",
        "Disable Device",
        "Disguise",
        "Escape Artist",
        ...ALL_KNOWLEDGE_SKILLS,
        "Perception",
        "Sense Motive",
        "Sleight of Hand",
        "Spellcraft",
        "Stealth",
        "Swim",
      ],
    },
  ),
  mystic_theurge: makePrestige(
    "mystic_theurge",
    "Mystic Theurge",
    6,
    "low",
    "poor",
    "poor",
    "good",
    "dual_arcane_divine",
    ALL_10,
    {
      skillRanks: { knowledge_arcana: 3, knowledge_religion: 3 },
      minArcaneSpellLevel: 2,
      minDivineSpellLevel: 2,
    },
    {
      skillsPerLevel: 2,
      classSkills: [
        "Knowledge (arcana)",
        "Knowledge (religion)",
        "Sense Motive",
        "Spellcraft",
      ],
    },
  ),
  dragon_disciple: makePrestige(
    "dragon_disciple",
    "Dragon Disciple",
    12,
    "med",
    "good",
    "poor",
    "good",
    "arcane",
    SKIP_1_5_9,
    {
      skillRanks: { knowledge_arcana: 5 },
      minArcaneSpellLevel: 1,
      requiresSpontaneousArcane: true,
      forbidDragonRace: true,
      requiredLanguages: ["draconic"],
      requiresSorcererDraconicBloodline: true,
    },
    {
      skillsPerLevel: 2,
      classSkills: [
        "Diplomacy",
        "Escape Artist",
        "Fly",
        ...ALL_KNOWLEDGE_SKILLS,
        "Perception",
        "Spellcraft",
      ],
      bonusFeatLevels: [2, 5, 8],
    },
  ),
  shadowdancer: makePrestige(
    "shadowdancer",
    "Shadowdancer",
    8,
    "med",
    "poor",
    "good",
    "poor",
    "none",
    [],
    {
      skillRanks: { perform_dance: 2, stealth: 5 },
      requiredFeats: ["combat_reflexes", "dodge", "mobility"],
    },
    {
      skillsPerLevel: 6,
      classSkills: [
        "Acrobatics",
        "Bluff",
        "Diplomacy",
        "Disguise",
        "Escape Artist",
        "Perception",
        "Perform",
        "Perform (dance)",
        "Sleight of Hand",
        "Stealth",
      ],
    },
  ),
  assassin: makePrestige(
    "assassin",
    "Assassin",
    8,
    "med",
    "poor",
    "good",
    "poor",
    "none",
    [],
    {
      alignmentConstraint: "evil",
      skillRanks: { disguise: 2, stealth: 5 },
      requiresAssassinSpecialKill: true,
    },
    {
      skillsPerLevel: 4,
      classSkills: [
        "Acrobatics",
        "Bluff",
        "Climb",
        "Diplomacy",
        "Disable Device",
        "Disguise",
        "Escape Artist",
        "Intimidate",
        "Linguistics",
        "Perception",
        "Sense Motive",
        "Sleight of Hand",
        "Stealth",
        "Swim",
        "Use Magic Device",
      ],
    },
  ),
  duelist: makePrestige(
    "duelist",
    "Duelist",
    10,
    "high",
    "poor",
    "good",
    "poor",
    "none",
    [],
    {
      minBab: 6,
      skillRanks: { acrobatics: 2, perform: 2 },
      requiredFeats: ["dodge", "mobility", "weapon_finesse"],
    },
    {
      skillsPerLevel: 4,
      classSkills: [
        "Acrobatics",
        "Bluff",
        "Escape Artist",
        "Perception",
        "Perform",
        "Sense Motive",
      ],
    },
  ),
  loremaster: makePrestige(
    "loremaster",
    "Loremaster",
    6,
    "low",
    "poor",
    "poor",
    "good",
    "any_single",
    ALL_10,
    {
      skillRanks: { knowledge_any_1: 7, knowledge_any_2: 7 },
      minAnySpellLevel: 3,
      minMetamagicOrItemCreationFeats: 3,
      requiresSkillFocusKnowledge: true,
      minDivinationSpells: 7,
    },
    {
      skillsPerLevel: 4,
      classSkills: [
        "Appraise",
        "Diplomacy",
        "Handle Animal",
        "Heal",
        ...ALL_KNOWLEDGE_SKILLS,
        "Linguistics",
        "Perform",
        "Spellcraft",
        "Use Magic Device",
      ],
    },
  ),
  arcane_archer: makePrestige(
    "arcane_archer",
    "Arcane Archer",
    10,
    "high",
    "good",
    "good",
    "poor",
    "arcane",
    SKIP_1_5_9,
    {
      minBab: 6,
      allowedRaces: ["elf", "half_elf"],
      requiredFeats: ["point_blank_shot", "precise_shot"],
      requiresWeaponFocusBow: true,
      minArcaneSpellLevel: 1,
    },
    {
      skillsPerLevel: 4,
      classSkills: [
        "Perception",
        "Ride",
        "Stealth",
        "Survival",
      ],
    },
  ),
  stalwart_defender: makePrestige(
    "stalwart_defender",
    "Stalwart Defender",
    12,
    "high",
    "good",
    "poor",
    "good",
    "none",
    [],
    {
      alignmentConstraint: "lawful",
      minBab: 7,
      requiredFeats: ["dodge", "endurance", "toughness"],
      requiresLightAndMediumArmorProficiency: true,
    },
    {
      skillsPerLevel: 2,
      classSkills: [
        "Acrobatics",
        "Climb",
        "Intimidate",
        "Perception",
        "Sense Motive",
      ],
    },
  ),
  hellknight: makePrestige(
    "hellknight",
    "Hellknight",
    10,
    "high",
    "good",
    "poor",
    "poor",
    "none",
    [],
    {
      alignmentConstraint: "lawful",
      minBab: 5,
      skillRanks: { intimidate: 5, knowledge_planes: 2 },
      requiredFeats: ["heavy_armor_proficiency"],
      requiresHellknightDevilSlay: true,
    },
    {
      skillsPerLevel: 2,
      classSkills: [
        "Intimidate",
        "Knowledge (planes)",
        "Perception",
        "Ride",
        "Sense Motive",
      ],
    },
  ),
  pathfinder_chronicler: makePrestige(
    "pathfinder_chronicler",
    "Pathfinder Chronicler",
    8,
    "med",
    "poor",
    "good",
    "good",
    "none",
    [],
    {
      skillRanks: { linguistics: 3, perform_oratory: 5, profession_scribe: 5 },
    },
    {
      skillsPerLevel: 8,
      classSkills: [
        "Appraise",
        "Bluff",
        "Diplomacy",
        "Disguise",
        "Escape Artist",
        "Intimidate",
        ...ALL_KNOWLEDGE_SKILLS,
        "Linguistics",
        "Perception",
        "Perform",
        "Perform (oratory)",
        "Profession",
        "Profession (scribe)",
        "Ride",
        "Sense Motive",
        "Sleight of Hand",
        "Survival",
        "Use Magic Device",
      ],
    },
  ),
  evangelist: makePrestige(
    "evangelist",
    "Evangelist",
    8,
    "med",
    "poor",
    "good",
    "poor",
    "any_single",
    SKIP_1,
    {
      requiredFeats: ["deific_obedience"],
    },
    {
      allowNonCastingAlignedClass: true,
      skillsPerLevel: 6,
      classSkills: [
        "Acrobatics",
        "Climb",
        "Diplomacy",
        "Escape Artist",
        "Fly",
        "Heal",
        "Intimidate",
        ...ALL_KNOWLEDGE_SKILLS,
        "Linguistics",
        "Perception",
        "Perform",
        "Profession",
        "Sense Motive",
        "Stealth",
        "Survival",
        "Swim",
      ],
    },
  ),
  horizon_walker: makePrestige(
    "horizon_walker",
    "Horizon Walker",
    10,
    "high",
    "good",
    "poor",
    "poor",
    "none",
    [],
    {
      skillRanks: { knowledge_geography: 6 },
      requiredFeats: ["endurance"],
    },
    {
      skillsPerLevel: 6,
      classSkills: [
        "Climb",
        "Diplomacy",
        "Handle Animal",
        "Knowledge (geography)",
        "Knowledge (nature)",
        "Knowledge (planes)",
        "Linguistics",
        "Perception",
        "Stealth",
        "Survival",
        "Swim",
      ],
    },
  ),
});

export const PRESTIGE_CLASS_IDS: readonly string[] = Object.freeze(
  Object.keys(PRESTIGE_CLASS_CATALOG),
);

/** Fail-closed normalizer for Prestige Class IDs. Returns `null` on unknown strings. */
export function normalizePrestigeClassId(raw: unknown): string | null {
  const token = toSnakeToken(raw);
  if (!token) return null;
  return Object.prototype.hasOwnProperty.call(PRESTIGE_CLASS_CATALOG, token) ? token : null;
}

/* -------------------------------------------------------------------------- */
/*  3. Selective Casting Advancement & Prestigious Spellcaster                */
/* -------------------------------------------------------------------------- */

export interface CastingClassDescriptor {
  readonly classSlug: string;
  readonly tradition: "arcane" | "divine" | "psychic";
  readonly baseLevels: number;
  readonly maxSpellLevel: number;
  readonly isSpontaneous?: boolean;
  /** Paizo 2015 FAQ: Spell-Like Abilities (SLAs) do NOT qualify for prestige entry or casting advancement. */
  readonly isSpellLikeAbility?: boolean;
}

export interface PrestigeCandidateSnapshot {
  readonly bab: number;
  readonly alignment: string;
  readonly skillRanks: Readonly<Record<string, number>>;
  readonly feats: readonly string[];
  readonly sneakAttackDice?: number;
  readonly castingClasses: readonly CastingClassDescriptor[];
  /** Active ruleset variant (expands EitR 2021 aliases like Dodge->Mobility & universal Weapon Finesse). */
  readonly rulesetVariant?: RulesetVariant;
  /** Optional race slug/name (required for race-gated prestige classes like Arcane Archer). */
  readonly race?: string;
  /** Optional explicit all-martial proficiency flag (CRB p. 381 Eldritch Knight). */
  readonly hasAllMartialWeaponProficiency?: boolean;
  /** Optional class levels map (used to infer all-martial proficiency and Evangelist non-casting Aligned Class). */
  readonly classLevels?: Readonly<Record<string, number>>;
  /** Optional known/castable spell names (e.g. ["mage hand"] for Arcane Trickster). */
  readonly knownSpells?: readonly string[];
  /** Optional explicit Weapon Focus choices (e.g. ["longbow"] or ["bows"] for Arcane Archer). */
  readonly weaponFocusChoices?: readonly string[];
  /** Optional explicit count of metamagic + item-creation feats (Loremaster requires 3). */
  readonly metamagicOrItemCreationFeatCount?: number;
  /** Optional explicit count of known/castable divination spells (Loremaster requires 7). */
  readonly divinationSpellCount?: number;
  /** Optional Evangelist aligned class slug (may be a non-casting martial class per ISG p. 198). */
  readonly alignedClassSlug?: string;
  /** Optional armor proficiencies (e.g. `["light", "medium"]` for Stalwart Defender). */
  readonly armorProficiencies?: readonly string[];
  /** Optional explicit flag for light + medium armor proficiency (APG p. 280 Stalwart Defender). */
  readonly hasLightAndMediumArmorProficiency?: boolean;
  /** Optional creature type (e.g. `"dragon"` fails Dragon Disciple nondragon gate). */
  readonly creatureType?: string;
  /** Optional known languages (e.g. `["common", "draconic"]` for Dragon Disciple). */
  readonly languages?: readonly string[];
  /** Optional Sorcerer bloodline slug (Dragon Disciple requires `"draconic"` if candidate has Sorcerer levels). */
  readonly sorcererBloodline?: string;
  /** Optional Hellknight test completion flag (slaying a devil in single combat). */
  readonly passedHellknightTest?: boolean;
  /** Optional Assassin initiation special kill completion flag. */
  readonly completedAssassinKill?: boolean;
}

const LIGHT_AND_MEDIUM_ARMOR_CLASSES: ReadonlySet<string> = new Set([
  "fighter",
  "barbarian",
  "unchained_barbarian",
  "paladin",
  "antipaladin",
  "ranger",
  "cavalier",
  "samurai",
  "cleric",
  "druid",
  "inquisitor",
  "oracle",
  "warpriest",
  "hunter",
  "slayer",
  "bloodrager",
  "skald",
  "shaman",
  "shifter",
  "occultist",
  "hellknight",
  "stalwart_defender",
]);

const ALL_MARTIAL_PROF_CLASSES: ReadonlySet<string> = new Set([
  "fighter",
  "barbarian",
  "unchained_barbarian",
  "paladin",
  "antipaladin",
  "ranger",
  "cavalier",
  "samurai",
  "gunslinger",
  "swashbuckler",
  "slayer",
  "bloodrager",
  "magus",
  "hunter",
  "skald",
  "warpriest",
  "hellknight",
  "duelist",
  "stalwart_defender",
]);

const KNOWN_METAMAGIC_OR_ITEM_CREATION_FEATS: ReadonlySet<string> = new Set([
  // Metamagic feats
  "bouncing_spell", "dazing_spell", "disruptive_spell", "echoing_spell", "ectoplasmic_spell",
  "elemental_spell", "empower_spell", "enlarge_spell", "extend_spell", "fleeting_spell",
  "heighten_spell", "intensified_spell", "lingering_spell", "logical_spell", "maximize_spell",
  "merciful_spell", "persistent_spell", "piercing_spell", "quicken_spell", "reach_spell",
  "rime_spell", "rimed_spell", "selective_spell", "sickening_spell", "silent_spell",
  "solid_shadows", "still_spell", "tenebrous_spell", "thanatopic_spell", "threnodic_spell",
  "toppling_spell", "umbral_spell", "widen_spell",
  // Item Creation feats
  "brew_potion", "craft_construct", "craft_magic_arms_and_armor", "craft_ooze", "craft_poppet",
  "craft_rod", "craft_shadow_piercing", "craft_staff", "craft_wand", "craft_wondrous_item",
  "forge_ring", "inscribe_magical_tattoo", "scribe_scroll",
]);

function isSpontaneousArcaneCaster(desc: CastingClassDescriptor): boolean {
  if (desc.tradition !== "arcane" || desc.isSpellLikeAbility) return false;
  const slug = toSnakeToken(desc.classSlug);
  return Boolean(desc.isSpontaneous) || slug === "arcanist";
}

export interface PrestigeAdvancementBinding {
  readonly prestigeClassId: string;
  readonly prestigeLevels: number;
  /** Target casting class slug(s). Non-dual classes allow at most 1; `mystic_theurge` requires 1 arcane + 1 divine. */
  readonly boundTargetClasses: readonly string[];
}

export interface PrestigeProgressionInput {
  readonly candidate: PrestigeCandidateSnapshot;
  readonly advancement: PrestigeAdvancementBinding;
  /** Optional Favored Prestige Class feat target (required for Prestigious Spellcaster). */
  readonly favoredPrestigeClass?: string;
  /** Number of times Prestigious Spellcaster feat was taken (recovers dead levels of favored prestige class ONLY). */
  readonly prestigiousSpellcasterCount?: number;
}

export interface PrestigeProgressionResult {
  readonly legal: boolean;
  readonly prestigeClass: PrestigeClassSpec | null;
  readonly entryEligible: boolean;
  readonly entryIssues: readonly string[];
  readonly bindingIssues: readonly string[];
  readonly baseAdvancementLevels: number;
  readonly deadLevelsTaken: readonly number[];
  readonly deadLevelsRecovered: number;
  readonly totalAdvancementLevels: number;
  readonly advancementsByTargetClass: Readonly<Record<string, number>>;
  readonly original_book_verified: false;
}

function normalizeSkillMap(raw: Readonly<Record<string, number>>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [k, v] of Object.entries(raw)) {
    const token = toSnakeToken(k);
    if (!token) continue;
    const prev = out.get(token) ?? 0;
    out.set(token, Math.max(prev, toFiniteInt(v, 0)));
  }
  return out;
}

const CANONICAL_ALIGNMENTS: Readonly<Record<string, "lg" | "ng" | "cg" | "ln" | "n" | "cn" | "le" | "ne" | "ce">> =
  Object.freeze({
    lg: "lg",
    lawful_good: "lg",
    ng: "ng",
    neutral_good: "ng",
    cg: "cg",
    chaotic_good: "cg",
    ln: "ln",
    lawful_neutral: "ln",
    n: "n",
    tn: "n",
    neutral: "n",
    true_neutral: "n",
    cn: "cn",
    chaotic_neutral: "cn",
    le: "le",
    lawful_evil: "le",
    ne: "ne",
    neutral_evil: "ne",
    ce: "ce",
    chaotic_evil: "ce",
  });

function checkAlignmentConstraint(
  rawAlignment: string,
  constraint: PrestigeEntryPrereqs["alignmentConstraint"],
): boolean {
  if (!constraint) return true;
  const tok = toSnakeToken(rawAlignment);
  if (!tok) return false;
  const canonical = Object.prototype.hasOwnProperty.call(CANONICAL_ALIGNMENTS, tok)
    ? CANONICAL_ALIGNMENTS[tok]
    : undefined;
  if (!canonical) return false;
  const isLawful = canonical === "lg" || canonical === "ln" || canonical === "le";
  const isEvil = canonical === "le" || canonical === "ne" || canonical === "ce";
  switch (constraint) {
    case "lawful":
      return isLawful;
    case "evil":
      return isEvil;
    case "non_lawful":
      return !isLawful;
  }
}

/**
 * Evaluate Prestige Class entry eligibility, exact dead-level casting advancement,
 * strict single-target class binding, and *Prestigious Spellcaster* recovery.
 */
export function evaluatePrestigeClassProgression(
  input: PrestigeProgressionInput,
): PrestigeProgressionResult {
  const entryIssues: string[] = [];
  const bindingIssues: string[] = [];

  const prestigeId = normalizePrestigeClassId(input.advancement.prestigeClassId);
  if (!prestigeId) {
    return {
      legal: false,
      prestigeClass: null,
      entryEligible: false,
      entryIssues: [`unknown_prestige_class:${input.advancement.prestigeClassId}`],
      bindingIssues: [],
      baseAdvancementLevels: 0,
      deadLevelsTaken: [],
      deadLevelsRecovered: 0,
      totalAdvancementLevels: 0,
      advancementsByTargetClass: {},
      original_book_verified: false,
    };
  }

  const spec = PRESTIGE_CLASS_CATALOG[prestigeId]!;
  const pLvl = toFiniteInt(input.advancement.prestigeLevels, 0);
  if (pLvl < 1 || pLvl > spec.maxLevels) {
    entryIssues.push(`invalid_prestige_level:${pLvl}`);
  }

  // --- 1. Entry Prerequisite Checks ---
  const cand = input.candidate;
  const prereqs = spec.prereqs;
  if (prereqs.minBab !== undefined && toFiniteInt(cand.bab, 0) < prereqs.minBab) {
    entryIssues.push(`bab_below_min:${toFiniteInt(cand.bab, 0)}<${prereqs.minBab}`);
  }
  if (!checkAlignmentConstraint(cand.alignment, prereqs.alignmentConstraint)) {
    entryIssues.push(`alignment_fails:${cand.alignment}:${prereqs.alignmentConstraint}`);
  }

  const rawFeatSet = new Set<string>();
  for (const f of cand.feats) {
    const t = toSnakeToken(f.replace(/^feat:/i, ""));
    if (t) rawFeatSet.add(t);
  }

  // Effective feat set for entry prerequisites: expand EitR 2021 aliases when eitr_2021 is active
  const featSet = new Set<string>(rawFeatSet);
  const effectiveVariant: RulesetVariant = cand.rulesetVariant ?? "paizo_1pp";
  if (effectiveVariant === "eitr_2021") {
    for (const fTok of [...rawFeatSet]) {
      const aliases = EITR_FEAT_ALIASES[`feat:${fTok}`];
      if (aliases) {
        for (const a of aliases) {
          featSet.add(a.replace(/^feat:/, ""));
        }
      }
    }
  }

  const candBab = toFiniteInt(cand.bab, 0);
  for (const reqFeat of prereqs.requiredFeats ?? []) {
    if (featSet.has(reqFeat)) continue;
    if (
      effectiveVariant === "eitr_2021" &&
      isEitrUniversalPrereqSatisfied(candBab, `feat:${reqFeat}`)
    ) {
      continue;
    }
    entryIssues.push(`missing_feat:${reqFeat}`);
  }

  // CRB p. 381 Eldritch Knight: proficiency with ALL martial weapons (not a single-weapon MWP feat!)
  if (prereqs.requiresAllMartialWeapons) {
    let hasAllMartial = false;
    if (cand.hasAllMartialWeaponProficiency === true) {
      hasAllMartial = true;
    } else if (cand.hasAllMartialWeaponProficiency === false) {
      hasAllMartial = false;
    } else {
      const hasMartialClass = Object.entries(cand.classLevels ?? {}).some(
        ([cls, lvl]) => lvl > 0 && ALL_MARTIAL_PROF_CLASSES.has(normalizeClassTag(cls)),
      );
      if (hasMartialClass) {
        hasAllMartial = true;
      } else if (!cand.classLevels && rawFeatSet.has("martial_weapon_proficiency")) {
        // Legacy backward-compatible token when classLevels and hasAllMartialWeaponProficiency are omitted
        hasAllMartial = true;
      }
    }
    if (!hasAllMartial) {
      entryIssues.push("missing_all_martial_weapon_proficiency");
    }
  }

  // APG p. 280 Stalwart Defender: proficiency with light and medium armor
  if (prereqs.requiresLightAndMediumArmorProficiency) {
    let hasArmorProf = false;
    if (cand.hasLightAndMediumArmorProficiency === true) {
      hasArmorProf = true;
    } else if (cand.hasLightAndMediumArmorProficiency === false) {
      hasArmorProf = false;
    } else if (cand.armorProficiencies) {
      const armorSet = new Set(cand.armorProficiencies.map((a) => toSnakeToken(a) ?? ""));
      const hasLight = armorSet.has("light") || armorSet.has("light_armor") || armorSet.has("medium") || armorSet.has("heavy");
      const hasMedium = armorSet.has("medium") || armorSet.has("medium_armor") || armorSet.has("heavy") || armorSet.has("heavy_armor");
      hasArmorProf = hasLight && hasMedium;
    } else if (
      rawFeatSet.has("medium_armor_proficiency")
      || rawFeatSet.has("heavy_armor_proficiency")
      || rawFeatSet.has("armor_proficiency_medium")
      || rawFeatSet.has("armor_proficiency_heavy")
    ) {
      hasArmorProf = true;
    } else if (cand.classLevels) {
      hasArmorProf = Object.entries(cand.classLevels).some(
        ([cls, lvl]) => lvl > 0 && LIGHT_AND_MEDIUM_ARMOR_CLASSES.has(normalizeClassTag(cls)),
      );
    }
    if (!hasArmorProf) {
      entryIssues.push("missing_light_and_medium_armor_proficiency");
    }
  }

  // CRB p. 378 Dragon Disciple: nondragon race, Draconic language, and Sorcerer Draconic Bloodline
  if (prereqs.forbidDragonRace) {
    const raceTok = toSnakeToken(cand.race);
    const typeTok = toSnakeToken(cand.creatureType);
    if (typeTok === "dragon" || raceTok === "dragon" || (raceTok !== null && raceTok.includes("true_dragon"))) {
      entryIssues.push(`race_forbids_dragon:${cand.creatureType ?? cand.race ?? "dragon"}`);
    }
  }
  if (prereqs.requiredLanguages && prereqs.requiredLanguages.length > 0 && cand.languages !== undefined) {
    const langSet = new Set(cand.languages.map((l) => toSnakeToken(l) ?? ""));
    for (const reqLang of prereqs.requiredLanguages) {
      if (!langSet.has(reqLang)) {
        entryIssues.push(`missing_language:${reqLang}`);
      }
    }
  }
  if (prereqs.requiresSorcererDraconicBloodline) {
    const hasSorcerer =
      cand.castingClasses.some((c) => normalizeClassTag(c.classSlug) === "sorcerer" && c.baseLevels > 0)
      || Object.entries(cand.classLevels ?? {}).some(([cls, lvl]) => normalizeClassTag(cls) === "sorcerer" && lvl > 0);
    if (hasSorcerer && cand.sorcererBloodline !== undefined) {
      const blTok = toSnakeToken(cand.sorcererBloodline);
      if (blTok !== "draconic") {
        entryIssues.push(`dragon_disciple_requires_draconic_bloodline:${cand.sorcererBloodline}`);
      }
    }
  }

  // ISWG p. 279 Hellknight: devil-slaying test
  if (prereqs.requiresHellknightDevilSlay && cand.passedHellknightTest !== true) {
    entryIssues.push("missing_hellknight_devil_slay_test");
  }

  // CRB p. 378 Assassin: special kill requirement
  if (prereqs.requiresAssassinSpecialKill && cand.completedAssassinKill !== true) {
    entryIssues.push("missing_assassin_special_kill");
  }

  // CRB p. 374 Arcane Archer: Elf or Half-Elf race + Weapon Focus (any bow / EitR Bows group)
  if (prereqs.allowedRaces && prereqs.allowedRaces.length > 0) {
    const raceTok = toSnakeToken(cand.race);
    if (!raceTok || !prereqs.allowedRaces.includes(raceTok)) {
      entryIssues.push(`race_fails:${cand.race ?? "unspecified"}:${prereqs.allowedRaces.join("|")}`);
    }
  }
  if (prereqs.requiresWeaponFocusBow) {
    const hasWfBowFeat = [...rawFeatSet].some(
      (f) =>
        f === "weapon_focus_bow" ||
        f === "weapon_focus_bows" ||
        f === "weapon_focus_longbow" ||
        f === "weapon_focus_shortbow" ||
        f === "weapon_focus_composite_longbow" ||
        f === "weapon_focus_composite_shortbow",
    );
    const hasWfBowChoice =
      rawFeatSet.has("weapon_focus") &&
      (cand.weaponFocusChoices ?? []).some((ch) => {
        const tok = toSnakeToken(ch) ?? "";
        return tok === "bow" || tok === "bows" || tok.includes("longbow") || tok.includes("shortbow");
      });
    if (!hasWfBowFeat && !hasWfBowChoice) {
      entryIssues.push("missing_feat:weapon_focus_bow");
    }
  }

  // CRB p. 376 Arcane Trickster: required named spells (e.g. Mage Hand)
  if (prereqs.requiredSpells && prereqs.requiredSpells.length > 0) {
    const knownSet = new Set<string>();
    for (const sp of cand.knownSpells ?? []) {
      const tok = toSnakeToken(sp);
      if (tok) knownSet.add(tok);
    }
    for (const reqSp of prereqs.requiredSpells) {
      if (!knownSet.has(reqSp)) {
        entryIssues.push(`missing_spell:${reqSp}`);
      }
    }
  }

  // CRB p. 383 Loremaster: 3 metamagic/item-creation feats, Skill Focus (Knowledge), 7 divination spells
  if (prereqs.minMetamagicOrItemCreationFeats !== undefined) {
    const inferredCount = [...rawFeatSet].filter((f) =>
      KNOWN_METAMAGIC_OR_ITEM_CREATION_FEATS.has(f),
    ).length;
    const actualCount =
      cand.metamagicOrItemCreationFeatCount !== undefined
        ? Math.max(inferredCount, toFiniteInt(cand.metamagicOrItemCreationFeatCount, 0))
        : inferredCount;
    if (actualCount < prereqs.minMetamagicOrItemCreationFeats) {
      entryIssues.push(
        `metamagic_or_item_creation_feats_below_min:${actualCount}<${prereqs.minMetamagicOrItemCreationFeats}`,
      );
    }
  }
  if (prereqs.requiresSkillFocusKnowledge) {
    const hasSfKnow = [...rawFeatSet].some(
      (f) => f === "skill_focus" || f.startsWith("skill_focus_knowledge"),
    );
    if (!hasSfKnow) {
      entryIssues.push("missing_feat:skill_focus_knowledge");
    }
  }
  if (prereqs.minDivinationSpells !== undefined) {
    const divCount = toFiniteInt(cand.divinationSpellCount ?? 0, 0);
    if (divCount < prereqs.minDivinationSpells) {
      entryIssues.push(`divination_spells_below_min:${divCount}<${prereqs.minDivinationSpells}`);
    }
  }

  const skills = normalizeSkillMap(cand.skillRanks);
  for (const [reqSkill, minRanks] of Object.entries(prereqs.skillRanks ?? {})) {
    if (reqSkill.startsWith("knowledge_any_")) {
      const idx = reqSkill === "knowledge_any_1" ? 0 : 1;
      const qualCount = [...skills.entries()].filter(
        ([k, v]) => k.startsWith("knowledge") && v >= minRanks,
      ).length;
      if (qualCount <= idx) {
        entryIssues.push(`missing_knowledge_skill_ranks:${reqSkill}:${minRanks}`);
      }
      continue;
    }
    const actual = skills.get(reqSkill) ?? 0;
    if (actual < minRanks) {
      entryIssues.push(`skill_below_min:${reqSkill}:${actual}<${minRanks}`);
    }
  }

  // Paizo 2015 FAQ: Exclude Spell-Like Abilities (SLAs) from all spellcasting prerequisites!
  const trueCastingClasses = cand.castingClasses.filter((c) => !c.isSpellLikeAbility);

  const maxArcane = trueCastingClasses
    .filter((c) => c.tradition === "arcane")
    .reduce((m, c) => Math.max(m, toFiniteInt(c.maxSpellLevel, 0)), 0);
  const maxDivine = trueCastingClasses
    .filter((c) => c.tradition === "divine")
    .reduce((m, c) => Math.max(m, toFiniteInt(c.maxSpellLevel, 0)), 0);
  const maxAny = trueCastingClasses.reduce(
    (m, c) => Math.max(m, toFiniteInt(c.maxSpellLevel, 0)),
    0,
  );
  const hasSpontArcane = trueCastingClasses.some(
    (c) => isSpontaneousArcaneCaster(c) && toFiniteInt(c.maxSpellLevel, 0) >= 1,
  );

  if (prereqs.minArcaneSpellLevel !== undefined && maxArcane < prereqs.minArcaneSpellLevel) {
    entryIssues.push(`arcane_spell_level_below_min:${maxArcane}<${prereqs.minArcaneSpellLevel}`);
  }
  if (prereqs.minDivineSpellLevel !== undefined && maxDivine < prereqs.minDivineSpellLevel) {
    entryIssues.push(`divine_spell_level_below_min:${maxDivine}<${prereqs.minDivineSpellLevel}`);
  }
  if (prereqs.minAnySpellLevel !== undefined && maxAny < prereqs.minAnySpellLevel) {
    entryIssues.push(`spell_level_below_min:${maxAny}<${prereqs.minAnySpellLevel}`);
  }
  if (prereqs.requiresSpontaneousArcane && !hasSpontArcane) {
    entryIssues.push("requires_spontaneous_arcane_casting");
  }
  if (
    prereqs.minSneakAttackDice !== undefined &&
    toFiniteInt(cand.sneakAttackDice ?? 0, 0) < prereqs.minSneakAttackDice
  ) {
    entryIssues.push(
      `sneak_attack_below_min:${toFiniteInt(cand.sneakAttackDice ?? 0, 0)}<${prereqs.minSneakAttackDice}`,
    );
  }

  // --- 2. Strict Single-Target (or Dual Arcane+Divine) Class Binding ---
  const castingBySlug = new Map<string, CastingClassDescriptor>();
  for (const c of cand.castingClasses) {
    const slug = toSnakeToken(c.classSlug);
    if (slug) castingBySlug.set(slug, c);
  }

  const ownedClassSlugs = new Set<string>();
  for (const [rawCls, lvl] of Object.entries(cand.classLevels ?? {})) {
    if (!(lvl > 0)) continue;
    const s = toSnakeToken(rawCls);
    if (s) ownedClassSlugs.add(s);
  }
  if (cand.alignedClassSlug) {
    const s = toSnakeToken(cand.alignedClassSlug);
    if (s) ownedClassSlugs.add(s);
  }

  const normalizedTargets: string[] = [];
  for (const rawTarget of input.advancement.boundTargetClasses) {
    const slug = toSnakeToken(rawTarget);
    if (!slug) {
      bindingIssues.push(`invalid_target_class:${rawTarget}`);
      continue;
    }
    normalizedTargets.push(slug);
  }

  const uniqueTargets = new Set(normalizedTargets);
  if (uniqueTargets.size !== normalizedTargets.length) {
    bindingIssues.push("duplicate_bound_target_class");
  }

  let advancingNonCastingAlignedClass = false;

  if (spec.castingMode === "none") {
    if (normalizedTargets.length > 0) {
      bindingIssues.push(`non_casting_prestige_cannot_advance:${prestigeId}`);
    }
  } else if (spec.castingMode === "dual_arcane_divine") {
    if (normalizedTargets.length !== 2) {
      bindingIssues.push(
        `dual_prestige_requires_1_arcane_and_1_divine:got_${normalizedTargets.length}`,
      );
    } else {
      let arcCount = 0;
      let divCount = 0;
      for (const slug of normalizedTargets) {
        const desc = castingBySlug.get(slug);
        if (!desc) {
          bindingIssues.push(`bound_target_not_owned_casting_class:${slug}`);
          continue;
        }
        if (desc.isSpellLikeAbility) {
          bindingIssues.push(`bound_target_sla_cannot_advance:${slug}`);
          continue;
        }
        if (toFiniteInt(desc.maxSpellLevel, 0) < 1) {
          bindingIssues.push(`bound_target_cannot_cast_spells:${slug}`);
          continue;
        }
        if (desc.tradition === "arcane") arcCount += 1;
        else if (desc.tradition === "divine") divCount += 1;
        else bindingIssues.push(`dual_prestige_rejects_tradition:${slug}:${desc.tradition}`);
      }
      if (arcCount !== 1 || divCount !== 1) {
        bindingIssues.push(`dual_prestige_requires_1_arcane_and_1_divine:got_${arcCount}a_${divCount}d`);
      }
    }
  } else {
    // Evangelist (ISG p. 198): Aligned Class may be a non-casting martial class
    if (
      spec.allowNonCastingAlignedClass &&
      ((normalizedTargets.length === 0 && trueCastingClasses.length === 0) ||
        (normalizedTargets.length === 1 &&
          !castingBySlug.has(normalizedTargets[0]!) &&
          (ownedClassSlugs.size === 0 || ownedClassSlugs.has(normalizedTargets[0]!))))
    ) {
      advancingNonCastingAlignedClass = true;
    } else if (normalizedTargets.length !== 1) {
      bindingIssues.push(
        `single_target_prestige_requires_exactly_1_class:got_${normalizedTargets.length}`,
      );
    } else {
      const target = normalizedTargets[0]!;
      const desc = castingBySlug.get(target);
      if (!desc) {
        bindingIssues.push(`bound_target_not_owned_casting_class:${target}`);
      } else if (desc.isSpellLikeAbility) {
        bindingIssues.push(`bound_target_sla_cannot_advance:${target}`);
      } else if (toFiniteInt(desc.maxSpellLevel, 0) < 1) {
        bindingIssues.push(`bound_target_cannot_cast_spells:${target}`);
      } else if (spec.castingMode === "arcane" && desc.tradition !== "arcane") {
        bindingIssues.push(`prestige_requires_arcane_target:${target}:${desc.tradition}`);
      } else if (spec.prereqs.requiresSpontaneousArcane && !isSpontaneousArcaneCaster(desc)) {
        bindingIssues.push(`prestige_requires_spontaneous_arcane_target:${target}`);
      } else if (spec.castingMode === "divine" && desc.tradition !== "divine") {
        bindingIssues.push(`prestige_requires_divine_target:${target}:${desc.tradition}`);
      }
    }
  }

  // --- 3. Dead Levels & Prestigious Spellcaster Recovery ---
  const clampedLvl = Math.max(0, Math.min(spec.maxLevels, pLvl));
  const advLevelsSet = new Set(spec.castingAdvancementLevels);
  let baseAdvancementLevels = 0;
  const deadLevelsTaken: number[] = [];

  if (spec.castingMode !== "none" && !advancingNonCastingAlignedClass) {
    for (let lvl = 1; lvl <= clampedLvl; lvl++) {
      if (advLevelsSet.has(lvl)) {
        baseAdvancementLevels += 1;
      } else {
        deadLevelsTaken.push(lvl);
      }
    }
  }

  const psCount = toFiniteInt(input.prestigiousSpellcasterCount ?? 0, 0);
  const favoredId =
    input.favoredPrestigeClass !== undefined
      ? normalizePrestigeClassId(input.favoredPrestigeClass)
      : null;

  let deadLevelsRecovered = 0;
  if (psCount < 0) {
    bindingIssues.push(`negative_prestigious_spellcaster_count:${psCount}`);
  } else if (psCount > 0) {
    if (spec.castingMode === "none" || advancingNonCastingAlignedClass) {
      bindingIssues.push(`prestigious_spellcaster_invalid_for_non_caster:${prestigeId}`);
    } else if (!rawFeatSet.has("favored_prestige_class")) {
      bindingIssues.push("prestigious_spellcaster_requires_feat:favored_prestige_class");
    } else if (!rawFeatSet.has("prestigious_spellcaster")) {
      bindingIssues.push("prestigious_spellcaster_requires_feat:prestigious_spellcaster");
    } else if (!favoredId || favoredId !== prestigeId) {
      bindingIssues.push(
        `prestigious_spellcaster_requires_matching_favored_prestige_class:${input.favoredPrestigeClass ?? "none"}!=${prestigeId}`,
      );
    } else if (psCount > deadLevelsTaken.length) {
      bindingIssues.push(
        `prestigious_spellcaster_exceeds_dead_levels:${psCount}>${deadLevelsTaken.length}`,
      );
    } else {
      deadLevelsRecovered = psCount;
    }
  }

  const totalAdvancementLevels = baseAdvancementLevels + deadLevelsRecovered;
  const advancementsByTargetClass: Record<string, number> = {};
  if (spec.castingMode !== "none" && !advancingNonCastingAlignedClass && bindingIssues.length === 0) {
    for (const slug of normalizedTargets) {
      advancementsByTargetClass[slug] = totalAdvancementLevels;
    }
  }

  const entryEligible = entryIssues.length === 0;
  return {
    legal: entryEligible && bindingIssues.length === 0,
    prestigeClass: spec,
    entryEligible,
    entryIssues,
    bindingIssues,
    baseAdvancementLevels,
    deadLevelsTaken,
    deadLevelsRecovered,
    totalAdvancementLevels,
    advancementsByTargetClass,
    original_book_verified: false,
  };
}
