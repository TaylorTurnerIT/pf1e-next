/**
 * PF1e-Next Pure-TypeScript Multi-Body Companions Engine
 * (`module/rules/multibody-companion-engine.ts`).
 *
 * Covers:
 * 1. Animal Companion Effective Druid Level (EDL) & exact CRB Table 3-8 progression
 *    (including Boon Companion +4 cap, Animal Archive body-form slot matrix, and Int < 3 feat gate).
 * 2. Familiar Bond (CRB p. 82: half master HP, better of base/master BAB/saves/skills,
 *    natural armor 1..10, Int 6..15, Speak with Master L5, SR masterLevel+5 L11)
 *    and strict Share Spells eligibility.
 * 3. Eidolon & Synthesist Fused State (APG Table 2-9 / Unchained Table 1-6 / UM p. 80:
 *    Eidolon physical stats + PC mental stats, temp HP pool with Rejuvenate/Life Link healing gate,
 *    no physical armor while fused, shared single action pool).
 * 4. Leadership (CRB p. 129 Table 7-5 exact 25-row cohort & follower progression,
 *    L7+ & feat gate, strictly derived score with no unverified arbitrary override).
 *
 * Track B parity references: `engine/dependents.py`, `formal/PF1e/MultiBody.lean`,
 * `formal/PF1e/Tier3Systems.lean`, `formal/PF1e/CharacterLegality.lean`.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies,
 * zero Node-only imports.
 *
 * Provenance: `original_book_verified: false`.
 */

import { BonusLedger, type BonusLedgerEntry } from "../engine/bonus-ledger";
import { normalizeClassTag } from "../engine/class-tags";
import {
  ABILITY_KEYS,
  type AbilityKey,
  type ShadowedModifierDiagnostic,
} from "../engine/types";
import {
  evaluateAbpProfile,
  normalizeAbpConfig,
  shouldApplyAbpToActor,
  type AbpResolvedProfile,
  type AbpRulesConfig,
  type AbpTweaksConfig,
  type ActorAbpSelections,
} from "./abp-engine";

export type AbpConfigInput = Partial<Omit<AbpRulesConfig, "tweaks">> & {
  readonly tweaks?: Partial<AbpTweaksConfig>;
};

export interface CompanionSharedMasterAttunementInfo {
  readonly active: true;
  readonly masterLevel: number;
  readonly masterEffectiveAbpLevel: number;
  readonly sharedWeaponSplitBonus: number;
  readonly sharedArmorSplitBonus: number;
  readonly weaponAttunementEnabled: boolean;
  readonly armorAttunementEnabled: boolean;
}

export interface CompanionAbpResolution {
  readonly mode: AbpTweaksConfig["companionAbpMode"];
  readonly applied: boolean;
  readonly companionEffectiveAbpLevel: number;
  readonly abpProfile: AbpResolvedProfile | null;
  readonly sharedMasterAttunement: CompanionSharedMasterAttunementInfo | null;
  readonly companionBigSixItemsExempt: boolean;
  readonly original_book_verified: false;
}

/**
 * Resolve Automatic Bonus Progression (ABP) for an Animal Companion or Eidolon,
 * honoring `abpMode`, `abpScope`, and all four `companionAbpMode` options:
 * - `"none"`: no companion ABP (`abpProfile: null`).
 * - `"edl_minus_4"`: evaluate companion ABP at `Math.max(0, edlOrMasterLevel - 4)`.
 * - `"shared_master_attunement"`: expose shared split weapon/armor attunement from master's ABP tier.
 * - `"companion_items_allowed"`: mark `companionBigSixItemsExempt: true` with no automatic ABP bloat.
 */
export function resolveCompanionAbp(params: {
  readonly hasCompanion: boolean;
  readonly companionEdlOrHd: number;
  readonly masterLevel: number;
  readonly abpConfig?: AbpConfigInput | null;
  readonly companionAbpSelections?: ActorAbpSelections | null;
}): CompanionAbpResolution {
  if (!params.hasCompanion || !params.abpConfig) {
    return Object.freeze({
      mode: "none" as const,
      applied: false,
      companionEffectiveAbpLevel: 0,
      abpProfile: null,
      sharedMasterAttunement: null,
      companionBigSixItemsExempt: false,
      original_book_verified: false as const,
    });
  }

  const norm = normalizeAbpConfig(params.abpConfig);
  const compMode = norm.tweaks.companionAbpMode;
  if (norm.mode === "disabled") {
    return Object.freeze({
      mode: compMode,
      applied: false,
      companionEffectiveAbpLevel: 0,
      abpProfile: null,
      sharedMasterAttunement: null,
      companionBigSixItemsExempt: false,
      original_book_verified: false as const,
    });
  }

  if (compMode === "companion_items_allowed") {
    return Object.freeze({
      mode: compMode,
      applied: false,
      companionEffectiveAbpLevel: 0,
      abpProfile: null,
      sharedMasterAttunement: null,
      companionBigSixItemsExempt: true,
      original_book_verified: false as const,
    });
  }

  if (compMode === "none") {
    return Object.freeze({
      mode: compMode,
      applied: false,
      companionEffectiveAbpLevel: 0,
      abpProfile: null,
      sharedMasterAttunement: null,
      companionBigSixItemsExempt: false,
      original_book_verified: false as const,
    });
  }

  // Respect explicit `scope: "pc"` strictly; if a caller passes a partial config omitting `scope`
  // alongside an active `companionAbpMode`, evaluate under `pc_and_companions`.
  const effectiveConfig: AbpRulesConfig =
    params.abpConfig.scope === undefined
      ? normalizeAbpConfig({ ...norm, scope: "pc_and_companions" })
      : norm;

  if (!shouldApplyAbpToActor(effectiveConfig, "companion")) {
    return Object.freeze({
      mode: compMode,
      applied: false,
      companionEffectiveAbpLevel: 0,
      abpProfile: null,
      sharedMasterAttunement: null,
      companionBigSixItemsExempt: false,
      original_book_verified: false as const,
    });
  }

  const safeCompLevel = Math.max(0, toFiniteInt(params.companionEdlOrHd, 0));
  const safeMasterLevel = Math.max(0, toFiniteInt(params.masterLevel, 0));

  if (compMode === "edl_minus_4") {
    const profile = evaluateAbpProfile(
      safeCompLevel,
      effectiveConfig,
      params.companionAbpSelections,
      { actorKind: "companion", masterLevel: safeCompLevel },
    );
    return Object.freeze({
      mode: compMode,
      applied: profile.effectiveLevel > 0,
      companionEffectiveAbpLevel: profile.effectiveLevel,
      abpProfile: profile,
      sharedMasterAttunement: null,
      companionBigSixItemsExempt: false,
      original_book_verified: false as const,
    });
  }

  // `shared_master_attunement`
  const profile = evaluateAbpProfile(
    safeCompLevel,
    effectiveConfig,
    params.companionAbpSelections,
    { actorKind: "companion", masterLevel: safeMasterLevel },
  );
  const sharedMasterAttunement: CompanionSharedMasterAttunementInfo = Object.freeze({
    active: true as const,
    masterLevel: safeMasterLevel,
    masterEffectiveAbpLevel: profile.effectiveLevel,
    sharedWeaponSplitBonus: profile.weaponAttunement.primaryBonus,
    sharedArmorSplitBonus: profile.armorAttunement.primaryBonus,
    weaponAttunementEnabled: profile.weaponAttunement.enabled,
    armorAttunementEnabled: profile.armorAttunement.enabled,
  });

  return Object.freeze({
    mode: compMode,
    applied: profile.effectiveLevel > 0,
    companionEffectiveAbpLevel: profile.effectiveLevel,
    abpProfile: profile,
    sharedMasterAttunement,
    companionBigSixItemsExempt: false,
    original_book_verified: false as const,
  });
}

/* -------------------------------------------------------------------------- */
/*  Shared Helpers & Canonical Normalizers                                    */
/* -------------------------------------------------------------------------- */

function toSnakeToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const norm = normalizeClassTag(trimmed);
  return norm.length > 0 ? norm : null;
}

function toFiniteInt(value: number, fallback = 0): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.trunc(value);
}

/* -------------------------------------------------------------------------- */
/*  1. Animal Companion EDL & CRB Table 3-8 Progression                       */
/* -------------------------------------------------------------------------- */

export type AnimalCompanionProgressionKind =
  | "full"
  | "ranger_minus_3"
  | "level_minus_3_min_1"
  | "paladin_mount";

const ANIMAL_COMPANION_CLASS_PROGRESSION: Readonly<Record<string, AnimalCompanionProgressionKind>> =
  Object.freeze({
    druid: "full",
    hunter: "full",
    cavalier: "full",
    sacred_huntsmaster: "full",
    samurai: "full",
    mad_dog: "full",
    wild_child: "full",
    nature_oracle: "full",
    lunar_oracle: "full",
    sylvan_sorcerer: "level_minus_3_min_1",
    beast_rider: "full",
    ranger: "ranger_minus_3",
    animal_domain: "ranger_minus_3",
    animal_ally: "ranger_minus_3",
    paladin: "paladin_mount",
    antipaladin: "paladin_mount",
  });

/** Normalize a companion-granting class or archetype slug. Returns `null` if unknown. */
export function normalizeAnimalCompanionClass(raw: unknown): string | null {
  const token = toSnakeToken(raw);
  if (!token) return null;
  return Object.prototype.hasOwnProperty.call(ANIMAL_COMPANION_CLASS_PROGRESSION, token)
    ? token
    : null;
}

export interface CompanionClassLevelEntry {
  readonly classSlug: string;
  readonly level: number;
  /** True when a feature-gated class (Sorcerer/Magus/Bloodrager/Arcanist/Alchemist) owns the qualifying bloodline/arcana/exploit/discovery. */
  readonly hasFamiliarFeature?: boolean;
  /** False when a bond-choice class (Druid/Ranger/Paladin/Antipaladin) chose Domain/Companions/Weapon instead of Animal Companion/Mount. */
  readonly hasCompanionFeature?: boolean;
}

export interface AnimalCompanionInput {
  readonly classLevels: readonly CompanionClassLevelEntry[];
  readonly totalCharacterLevel: number;
  readonly hasBoonCompanion?: boolean;
  readonly companionInt?: number;
  /** Optional explicit Nature/Hunter/Divine/Fiendish bond selections. */
  readonly druidNatureBondChoice?: "animal_companion" | "domain";
  readonly rangerHuntersBondChoice?: "animal_companion" | "companions";
  readonly paladinBondChoice?: "mount" | "weapon";
  readonly antipaladinBondChoice?: "mount" | "weapon";
  /** Optional Automatic Bonus Progression (ABP) world config & companion selections. */
  readonly abpConfig?: AbpConfigInput | null;
  readonly masterAbpLevel?: number;
  readonly companionAbpSelections?: ActorAbpSelections | null;
}

export interface AnimalCompanionSpecialAbilities {
  readonly link: boolean;
  readonly shareSpells: boolean;
  readonly evasion: boolean;
  readonly devotion: boolean;
  readonly multiattack: boolean;
  readonly improvedEvasion: boolean;
}

export interface AnimalCompanionTableRow {
  readonly effectiveDruidLevel: number;
  readonly hitDice: number;
  readonly baseAttackBonus: number;
  readonly fortSave: number;
  readonly refSave: number;
  readonly willSave: number;
  readonly skillRanks: number;
  readonly feats: number;
  readonly naturalArmorBonus: number;
  readonly strDexBonus: number;
  readonly bonusTricks: number;
  readonly abilityScoreIncreases: number;
  readonly specials: AnimalCompanionSpecialAbilities;
}

export interface AnimalCompanionProfile {
  readonly hasCompanion: boolean;
  readonly baseEffectiveDruidLevel: number;
  readonly boonCompanionBonus: number;
  readonly effectiveDruidLevel: number;
  readonly totalCharacterLevel: number;
  readonly table: AnimalCompanionTableRow | null;
  readonly animalFeatsOnly: boolean;
  readonly abpProfile: AbpResolvedProfile | null;
  readonly companionAbp: CompanionAbpResolution;
  readonly companionBigSixItemsExempt: boolean;
  readonly unrecognizedClasses: readonly string[];
  readonly warnings: readonly string[];
  readonly original_book_verified: false;
}

/** Exact CRB Table 3-8 HD column indexed by EDL 0..20. */
const CRB_TABLE_3_8_HD: readonly number[] = Object.freeze([
  0, 2, 3, 3, 4, 5, 6, 6, 7, 8, 9, 9, 10, 11, 12, 12, 13, 14, 15, 15, 16,
]);

/** Look up an exact CRB Table 3-8 row for EDL 1..20. Returns `null` if out of range. */
export function getAnimalCompanionTableRow(edl: number): AnimalCompanionTableRow | null {
  const lvl = toFiniteInt(edl, 0);
  if (lvl < 1 || lvl > 20) return null;
  const hitDice = CRB_TABLE_3_8_HD[lvl] ?? 0;
  const step = Math.floor(lvl / 3);
  // CRB Table 3-8 grants ability score increases at 4, 8, 12, and 16 HD (EDL 4, 9, 14, 20).
  const abilityScoreIncreases = Math.floor(hitDice / 4);
  return {
    effectiveDruidLevel: lvl,
    hitDice,
    baseAttackBonus: Math.floor((hitDice * 3) / 4),
    fortSave: 2 + Math.floor(hitDice / 2),
    refSave: 2 + Math.floor(hitDice / 2),
    willSave: Math.floor(hitDice / 3),
    skillRanks: hitDice,
    feats: Math.ceil(hitDice / 2),
    naturalArmorBonus: 2 * step,
    strDexBonus: step,
    bonusTricks: 1 + step,
    abilityScoreIncreases,
    specials: {
      link: lvl >= 1,
      shareSpells: lvl >= 1,
      evasion: lvl >= 3,
      devotion: lvl >= 6,
      multiattack: lvl >= 9,
      improvedEvasion: lvl >= 15,
    },
  };
}

/**
 * Compute Animal Companion Effective Druid Level (EDL) and exact CRB Table 3-8 stats.
 *
 * Key PF1e RAW rules:
 * - Druid / Hunter / Cavalier / Sacred Huntsmaster / Mad Dog = full level.
 * - Ranger = `level - 3` starting at level 4 (`0` below level 4).
 * - Paladin (Divine Bond mount, CRB p. 63) = full Paladin level starting at level 5 (`0` below level 5).
 * - *Boon Companion* adds `+4` strictly when the character already has an active companion
 *   class feature (`baseEdl >= 1`), capped at `totalCharacterLevel` (and table max 20).
 * - Unknown class slugs fail closed (0 contribution, listed in `unrecognizedClasses`).
 * - Companions with `Int < 3` may only take feats from the Animal Feats list (`MultiBody.lean`).
 */
export function computeAnimalCompanionProfile(
  input: AnimalCompanionInput,
): AnimalCompanionProfile {
  const totalCharLevel = Math.max(0, toFiniteInt(input.totalCharacterLevel, 0));
  const unrecognizedClasses: string[] = [];
  const warnings: string[] = [];

  let baseEdl = 0;
  let totalProvidedLevels = 0;

  for (const entry of input.classLevels) {
    const level = toFiniteInt(entry.level, 0);
    if (level <= 0) {
      if (level < 0) {
        warnings.push(`negative_class_level:${entry.classSlug}:${level}`);
      }
      continue;
    }
    totalProvidedLevels += level;

    const canonical = normalizeAnimalCompanionClass(entry.classSlug);
    if (!canonical) {
      unrecognizedClasses.push(entry.classSlug);
      warnings.push(`unrecognized_companion_class:${entry.classSlug}`);
      continue;
    }

    if (
      entry.hasCompanionFeature === false
      || (canonical === "druid" && input.druidNatureBondChoice === "domain")
      || (canonical === "ranger" && input.rangerHuntersBondChoice === "companions")
      || (canonical === "paladin" && input.paladinBondChoice === "weapon")
      || (canonical === "antipaladin" && input.antipaladinBondChoice === "weapon")
    ) {
      warnings.push(`companion_bond_not_selected:${canonical}`);
      continue;
    }

    const kind = ANIMAL_COMPANION_CLASS_PROGRESSION[canonical];
    if (kind === "full") {
      baseEdl += level;
    } else if (kind === "ranger_minus_3") {
      baseEdl += level >= 4 ? level - 3 : 0;
    } else if (kind === "level_minus_3_min_1") {
      // UM p. 71 Sylvan Sorcerer: Animal Companion from L1 at Sorcerer level - 3 (minimum 1).
      baseEdl += Math.max(1, level - 3);
    } else if (kind === "paladin_mount") {
      baseEdl += level >= 5 ? level : 0;
    }
  }

  if (totalProvidedLevels > totalCharLevel) {
    warnings.push(
      `companion_class_levels_exceed_total_character_level:${totalProvidedLevels}>${totalCharLevel}`,
    );
  }

  const wantsBoon = Boolean(input.hasBoonCompanion);
  let boonCompanionBonus = 0;
  let effectiveDruidLevel = baseEdl;

  if (baseEdl >= 1) {
    if (wantsBoon) {
      const capped = Math.min(totalCharLevel, baseEdl + 4);
      boonCompanionBonus = Math.max(0, capped - baseEdl);
      effectiveDruidLevel = capped;
    } else {
      effectiveDruidLevel = Math.min(totalCharLevel, baseEdl);
    }
  } else {
    if (wantsBoon) {
      warnings.push("boon_companion_requires_existing_companion_feature");
    }
    effectiveDruidLevel = 0;
  }

  const tableEdl = Math.min(20, effectiveDruidLevel);
  const table = tableEdl >= 1 ? getAnimalCompanionTableRow(tableEdl) : null;
  const companionInt = toFiniteInt(input.companionInt ?? 2, 2);
  const masterAbpLevel =
    input.masterAbpLevel !== undefined
      ? Math.max(0, toFiniteInt(input.masterAbpLevel, 0))
      : totalCharLevel;
  const companionAbp = resolveCompanionAbp({
    hasCompanion: table !== null,
    companionEdlOrHd: tableEdl,
    masterLevel: masterAbpLevel,
    abpConfig: input.abpConfig,
    companionAbpSelections: input.companionAbpSelections,
  });

  return {
    hasCompanion: table !== null,
    baseEffectiveDruidLevel: baseEdl,
    boonCompanionBonus,
    effectiveDruidLevel: tableEdl,
    totalCharacterLevel: totalCharLevel,
    table,
    animalFeatsOnly: companionInt < 3,
    abpProfile: companionAbp.abpProfile,
    companionAbp,
    companionBigSixItemsExempt: companionAbp.companionBigSixItemsExempt,
    unrecognizedClasses,
    warnings,
    original_book_verified: false,
  };
}

/** CRB p. 53 & Int-3 FAQ: Companions with Int < 3 can only take feats from the Animal Feats list. */
export function isCompanionFeatEligible(
  companionInt: number,
  inAnimalFeatsList: boolean,
): boolean {
  return toFiniteInt(companionInt, 0) >= 3 || inAnimalFeatsList;
}

/* -------------------------------------------------------------------------- */
/*  Companion Body-Form Slot Matrix (Animal Archive p. 20 / MultiBody.lean)   */
/* -------------------------------------------------------------------------- */

export const COMPANION_BODY_FORMS = [
  "biped",
  "quadruped",
  "serpentine",
  "avian",
  "piscine",
  "vermin",
] as const;

export type CompanionBodyForm = (typeof COMPANION_BODY_FORMS)[number];

export const BODY_SLOTS = [
  "armor",
  "belt",
  "chest",
  "eyes",
  "feet",
  "hands",
  "head",
  "headband",
  "neck",
  "ring",
  "shoulders",
  "wrists",
  "weapon",
  "shield",
] as const;

export type CompanionBodySlot = (typeof BODY_SLOTS)[number];

const FORBIDDEN_BASE_SLOTS_BY_FORM: Readonly<Record<CompanionBodyForm, ReadonlySet<string>>> =
  Object.freeze({
    biped: new Set<string>(),
    quadruped: new Set<string>(["ring", "hands", "wrists", "feet", "weapon", "shield"]),
    serpentine: new Set<string>([
      "armor",
      "feet",
      "hands",
      "ring",
      "wrists",
      "chest",
      "weapon",
      "shield",
    ]),
    avian: new Set<string>(["hands", "ring", "wrists", "weapon", "shield"]),
    piscine: new Set<string>(["armor", "feet", "hands", "ring", "wrists", "weapon", "shield"]),
    vermin: new Set<string>([
      "armor",
      "belt",
      "chest",
      "eyes",
      "feet",
      "hands",
      "head",
      "headband",
      "neck",
      "ring",
      "shoulders",
      "wrists",
      "weapon",
      "shield",
    ]),
  });

export function normalizeCompanionBodyForm(raw: unknown): CompanionBodyForm | null {
  const token = toSnakeToken(raw);
  if (!token) return null;
  return (COMPANION_BODY_FORMS as readonly string[]).includes(token)
    ? (token as CompanionBodyForm)
    : null;
}

export function normalizeBodySlot(raw: unknown): CompanionBodySlot | null {
  const token = toSnakeToken(raw);
  if (!token) return null;
  return (BODY_SLOTS as readonly string[]).includes(token) ? (token as CompanionBodySlot) : null;
}

/**
 * Check whether a companion body form can use a magic item / equipment slot.
 * Exact parity with `MultiBody.lean` (`bodyFormSlotAllowedWithGrants`):
 * - Non-biped forms can NEVER use `weapon` or `shield` slots even with *Extra Item Slot*.
 * - Unknown body forms or slots fail closed (`false`).
 */
export function isCompanionBodySlotAllowed(
  rawForm: string,
  rawSlot: string,
  extraItemSlotGrants: readonly string[] = [],
): boolean {
  const form = normalizeCompanionBodyForm(rawForm);
  const slot = normalizeBodySlot(rawSlot);
  if (!form || !slot) return false;
  if (form !== "biped" && (slot === "weapon" || slot === "shield")) return false;
  if (!FORBIDDEN_BASE_SLOTS_BY_FORM[form].has(slot)) return true;
  for (const grant of extraItemSlotGrants) {
    if (normalizeBodySlot(grant) === slot) return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/*  2. Familiar Bond & Share Spells (CRB p. 82)                               */
/* -------------------------------------------------------------------------- */

const UNCONDITIONAL_FAMILIAR_CLASSES: ReadonlySet<string> = new Set([
  "wizard",
  "witch",
  "eldritch_guardian",
  "shaman",
  "adept",
]);

/** Classes that only grant a familiar with a specific bloodline, arcana, exploit, or discovery. */
const FEATURE_GATED_FAMILIAR_CLASSES: ReadonlySet<string> = new Set([
  "arcanist",
  "magus",
  "sorcerer",
  "bloodrager",
  "alchemist",
]);

const FAMILIAR_CLASSES: ReadonlySet<string> = new Set([
  ...UNCONDITIONAL_FAMILIAR_CLASSES,
  ...FEATURE_GATED_FAMILIAR_CLASSES,
]);

const FAMILIAR_GRANTING_FEATURE_TOKENS: ReadonlySet<string> = new Set([
  "familiar",
  "arcane_bond",
  "arcane_bloodline",
  "bloodline_familiar",
  "familiar_arcana",
  "familiar_exploit",
  "familiar_bond",
  "improved_familiar",
  "tumor_familiar",
]);

export function normalizeFamiliarClass(raw: unknown): string | null {
  const token = toSnakeToken(raw);
  if (!token) return null;
  return FAMILIAR_CLASSES.has(token) ? token : null;
}

/** True when a familiar-capable class requires an explicit bloodline/arcana/exploit feature. */
export function isFeatureGatedFamiliarClass(raw: unknown): boolean {
  const token = toSnakeToken(raw);
  if (!token) return false;
  return FEATURE_GATED_FAMILIAR_CLASSES.has(token);
}

export const FAMILIAR_SPECIES_SLUGS = [
  "cat",
  "raven",
  "owl",
  "hawk",
  "toad",
  "viper",
  "bat",
  "fox",
  "hare",
  "greensting_scorpion",
  "compsognathus",
  "rat",
  "weasel",
  "monkey",
] as const;

export type FamiliarSpeciesSlug = (typeof FAMILIAR_SPECIES_SLUGS)[number];

export interface FamiliarSpeciesStats {
  readonly slug: FamiliarSpeciesSlug;
  readonly name: string;
  readonly baseBab: number;
  readonly baseSaves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly baseSkillRanksBySkill: Readonly<Record<string, number>>;
  readonly masterBonusLabel: string;
}

/** Bestiary / CRB p. 82 familiar species base stats (`original_book_verified: false`). */
export const FAMILIAR_SPECIES_STATS: Readonly<Record<FamiliarSpeciesSlug, FamiliarSpeciesStats>> =
  Object.freeze({
    cat: {
      slug: "cat",
      name: "Cat",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { clm: 1, ste: 1 },
      masterBonusLabel: "+3 Stealth",
    },
    raven: {
      slug: "raven",
      name: "Raven",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { fly: 1, per: 1 },
      masterBonusLabel: "+3 Appraise",
    },
    owl: {
      slug: "owl",
      name: "Owl",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { fly: 1, per: 1, ste: 1 },
      masterBonusLabel: "+3 Perception in dim light",
    },
    hawk: {
      slug: "hawk",
      name: "Hawk",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { fly: 1, per: 1 },
      masterBonusLabel: "+3 Perception in bright light",
    },
    toad: {
      slug: "toad",
      name: "Toad",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { per: 1, ste: 1 },
      masterBonusLabel: "+3 Hit Points",
    },
    viper: {
      slug: "viper",
      name: "Viper",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { clm: 1, per: 1, ste: 1, swm: 1 },
      masterBonusLabel: "+3 Bluff",
    },
    bat: {
      slug: "bat",
      name: "Bat",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { fly: 1, per: 1 },
      masterBonusLabel: "+3 Fly",
    },
    fox: {
      slug: "fox",
      name: "Fox",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { acr: 1, per: 1, ste: 1 },
      masterBonusLabel: "+2 Reflex saves",
    },
    hare: {
      slug: "hare",
      name: "Hare",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { acr: 1, per: 1, ste: 1 },
      masterBonusLabel: "+4 Initiative",
    },
    greensting_scorpion: {
      slug: "greensting_scorpion",
      name: "Greensting Scorpion",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 0, will: 0 },
      baseSkillRanksBySkill: { clm: 1, per: 1, ste: 1 },
      masterBonusLabel: "+4 Initiative",
    },
    compsognathus: {
      slug: "compsognathus",
      name: "Compsognathus",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { per: 1, swm: 1 },
      masterBonusLabel: "+4 Initiative",
    },
    rat: {
      slug: "rat",
      name: "Rat",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { clm: 1, ste: 1, swm: 1 },
      masterBonusLabel: "+2 Fortitude saves",
    },
    weasel: {
      slug: "weasel",
      name: "Weasel",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { acr: 1, clm: 1, ste: 1 },
      masterBonusLabel: "+2 Reflex saves",
    },
    monkey: {
      slug: "monkey",
      name: "Monkey",
      baseBab: 0,
      baseSaves: { fort: 2, ref: 2, will: 0 },
      baseSkillRanksBySkill: { acr: 1, clm: 1, per: 1 },
      masterBonusLabel: "+3 Acrobatics",
    },
  });

export function normalizeFamiliarSpecies(raw: unknown): FamiliarSpeciesSlug | null {
  const token = toSnakeToken(raw);
  if (!token) return null;
  return Object.prototype.hasOwnProperty.call(FAMILIAR_SPECIES_STATS, token)
    ? (token as FamiliarSpeciesSlug)
    : null;
}

export interface FamiliarInput {
  readonly masterClassLevels: readonly CompanionClassLevelEntry[];
  readonly masterMaxHp: number;
  readonly masterBab: number;
  /** Master BASE saves (CRB p. 82: familiars share base saves only, never Cloak/ability mods). */
  readonly masterBaseSaves?: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  /** Legacy alias for `masterBaseSaves` (kept for backward compatibility; must pass BASE saves). */
  readonly masterSaves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  /** Optional Bestiary familiar species slug (supplies real species base BAB, saves, and skill ranks). */
  readonly species?: string | null;
  readonly baseFamiliarBab?: number;
  readonly baseFamiliarSaves?: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  /** Optional per-skill ranks for the familiar itself (e.g. `{ per: 1, ste: 1 }`). */
  readonly familiarOwnSkillRanksBySkill?: Readonly<Record<string, number>>;
  /** Optional per-skill ranks for the master (e.g. `{ per: 8, ste: 2 }`). */
  readonly masterSkillRanksBySkill?: Readonly<Record<string, number>>;
  readonly familiarOwnSkillRanks?: number;
  readonly masterSkillRanks?: number;
  /** Feature/bloodline/arcana/exploit/discovery names owned by the master (gates Sorcerer/Magus/Bloodrager/Arcanist/Alchemist). */
  readonly grantedFeatureTokens?: readonly string[];
  readonly withinArmsReach?: boolean;
  /** Animal Archive p. 18: Boon Companion adds +4 to effective familiar master level (capped at totalCharacterLevel). */
  readonly hasBoonCompanion?: boolean;
  /** Master total character level (used for Boon Companion cap and familiar effectiveHitDice per CRB p. 82). */
  readonly totalCharacterLevel?: number;
  /** Familiar's own racial Hit Dice (default 1; effectiveHitDice = max(baseFamiliarHd, masterTotalCharacterLevel)). */
  readonly baseFamiliarHd?: number;
  /** Wizard Arcane Bond choice (`"familiar"` vs `"bonded_object"` — Bonded Object Wizards do NOT grant familiar levels). */
  readonly wizardArcaneBondChoice?: "familiar" | "bonded_object";
}

export interface FamiliarProfile {
  readonly hasFamiliar: boolean;
  readonly species: FamiliarSpeciesSlug | null;
  readonly speciesName: string | null;
  readonly masterBonusLabel: string | null;
  readonly effectiveMasterLevel: number;
  readonly boonCompanionBonus: number;
  /** CRB p. 82: For effects related to HD, a familiar uses `max(baseFamiliarHd, masterCharacterLevel)`. */
  readonly effectiveHitDice: number;
  readonly maxHp: number;
  readonly baseAttackBonus: number;
  readonly saves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly effectiveSkillRanks: number;
  readonly effectiveSkillRanksBySkill: Readonly<Record<string, number>>;
  readonly naturalArmorBonus: number;
  readonly intelligence: number;
  readonly spellResistance: number;
  readonly alertnessActive: boolean;
  readonly improvedEvasion: boolean;
  readonly shareSpells: boolean;
  readonly empathicLink: boolean;
  readonly deliverTouchSpells: boolean;
  readonly speakWithMaster: boolean;
  readonly speakWithKind: boolean;
  readonly scryOnFamiliar: boolean;
  readonly unrecognizedClasses: readonly string[];
  readonly warnings: readonly string[];
  readonly original_book_verified: false;
}

function hasQualifyingFamiliarFeature(
  classSlug: string,
  entry: CompanionClassLevelEntry,
  grantedTokens: readonly string[],
): boolean {
  if (entry.hasFamiliarFeature === true) return true;
  if (entry.hasFamiliarFeature === false) return false;
  const normalized = grantedTokens
    .map((t) => toSnakeToken(t))
    .filter((t): t is string => t !== null);
  // Strictly scope each feature-gated class to its OWN class-specific familiar feature
  // so possessing a familiar from another class (e.g. Witch 1) NEVER leaks into
  // Draconic Sorcerer 10 or base Arcanist 5!
  for (const tok of normalized) {
    if (
      classSlug === "sorcerer"
      && (tok === "arcane_bloodline" || tok === "bloodline_familiar" || tok === "sorcerer_familiar" || tok === "arcane_bond_familiar")
    ) {
      return true;
    }
    if (classSlug === "magus" && (tok === "familiar_arcana" || tok === "magus_familiar")) {
      return true;
    }
    if (classSlug === "bloodrager" && (tok === "bloodline_familiar" || tok === "bloodrager_familiar")) {
      return true;
    }
    if (classSlug === "arcanist" && (tok === "familiar_exploit" || tok === "arcanist_familiar")) {
      return true;
    }
    if (classSlug === "alchemist" && (tok === "tumor_familiar" || tok === "alchemist_familiar")) {
      return true;
    }
  }
  return false;
}

/**
 * Compute Familiar Bond stats per CRB p. 82 and `MultiBody.lean` (`familiarMaxHp`,
 * `familiarEffectiveSkillRanks`):
 * - HP = `max(1, floor(masterMaxHp / 2))`.
 * - BAB / BASE Fort / BASE Ref / BASE Will = `max(familiarBase, masterBase)` (never master total/item mods).
 * - Per-skill ranks = `max(familiarOwnRanks[skill], masterRanks[skill])` per skill (never master combined total).
 * - Sorcerer, Magus, Bloodrager, and Arcanist require qualifying bloodline/arcana/exploit ownership.
 * - Natural armor `+1..+10`, Int `6..15`, Speak with Master (L5), SR `masterLevel + 5` (L11).
 * - Alertness applies strictly while within arm's reach.
 */
export function computeFamiliarProfile(input: FamiliarInput): FamiliarProfile {
  const unrecognizedClasses: string[] = [];
  const warnings: string[] = [];
  const grantedTokens = input.grantedFeatureTokens ?? [];

  const speciesSlug = normalizeFamiliarSpecies(input.species);
  const speciesStats = speciesSlug ? FAMILIAR_SPECIES_STATS[speciesSlug] : null;
  const baseBab = toFiniteInt(input.baseFamiliarBab ?? speciesStats?.baseBab ?? 0, 0);
  const baseSaves = input.baseFamiliarSaves ?? speciesStats?.baseSaves ?? { fort: 2, ref: 2, will: 0 };
  const masterBaseSaves = input.masterBaseSaves ?? input.masterSaves;

  const normalizedGrantedTokens = grantedTokens
    .map((t) => toSnakeToken(t))
    .filter((t): t is string => t !== null);
  const wizardChoseBondedObject =
    input.wizardArcaneBondChoice === "bonded_object"
    || normalizedGrantedTokens.includes("bonded_object")
    || normalizedGrantedTokens.includes("arcane_bond_object");

  let totalClassLevelSum = 0;
  let effLvl = 0;
  for (const entry of input.masterClassLevels) {
    const level = toFiniteInt(entry.level, 0);
    if (level <= 0) {
      if (level < 0) warnings.push(`negative_class_level:${entry.classSlug}:${level}`);
      continue;
    }
    totalClassLevelSum += level;
    const canonical = normalizeFamiliarClass(entry.classSlug);
    if (!canonical) {
      unrecognizedClasses.push(entry.classSlug);
      warnings.push(`unrecognized_familiar_class:${entry.classSlug}`);
      continue;
    }
    if (canonical === "adept" && level < 2) {
      continue;
    }
    if (canonical === "wizard" && (entry.hasFamiliarFeature === false || (wizardChoseBondedObject && entry.hasFamiliarFeature !== true))) {
      warnings.push("wizard_bonded_object_does_not_grant_familiar");
      continue;
    }
    if (FEATURE_GATED_FAMILIAR_CLASSES.has(canonical)) {
      if (!hasQualifyingFamiliarFeature(canonical, entry, grantedTokens)) {
        warnings.push(`familiar_class_requires_feature:${canonical}`);
        continue;
      }
    }
    effLvl += level;
  }

  const masterTotalCharLevel = Math.max(
    totalClassLevelSum,
    toFiniteInt(input.totalCharacterLevel ?? totalClassLevelSum, totalClassLevelSum),
  );
  let boonCompanionBonus = 0;
  if (effLvl >= 1 && input.hasBoonCompanion) {
    const capped = Math.min(20, masterTotalCharLevel, effLvl + 4);
    boonCompanionBonus = Math.max(0, capped - effLvl);
    effLvl = capped;
  } else {
    if (effLvl === 0 && input.hasBoonCompanion) {
      warnings.push("boon_companion_requires_existing_familiar_feature");
    }
    effLvl = Math.min(20, effLvl);
  }
  const baseFamHd = Math.max(1, toFiniteInt(input.baseFamiliarHd ?? 1, 1));
  const effectiveHitDice = effLvl >= 1 ? Math.max(baseFamHd, masterTotalCharLevel) : baseFamHd;
  const masterHp = Math.max(0, toFiniteInt(input.masterMaxHp, 0));
  const maxHp = Math.max(1, Math.floor(masterHp / 2));

  const ownSkillMap: Record<string, number> = {
    ...(speciesStats?.baseSkillRanksBySkill ?? {}),
    ...(input.familiarOwnSkillRanksBySkill ?? {}),
  };
  const masterSkillMap: Readonly<Record<string, number>> = input.masterSkillRanksBySkill ?? {};

  if (effLvl < 1) {
    const ownOnly: Record<string, number> = {};
    let maxOwn = Math.max(0, toFiniteInt(input.familiarOwnSkillRanks ?? 0, 0));
    for (const [skillKey, rawVal] of Object.entries(ownSkillMap)) {
      const val = Math.max(0, toFiniteInt(rawVal, 0));
      ownOnly[skillKey] = val;
      if (val > maxOwn) maxOwn = val;
    }
    return {
      hasFamiliar: false,
      species: speciesSlug,
      speciesName: speciesStats?.name ?? null,
      masterBonusLabel: speciesStats?.masterBonusLabel ?? null,
      effectiveMasterLevel: 0,
      boonCompanionBonus: 0,
      effectiveHitDice,
      maxHp: 0,
      baseAttackBonus: baseBab,
      saves: {
        fort: toFiniteInt(baseSaves.fort, 0),
        ref: toFiniteInt(baseSaves.ref, 0),
        will: toFiniteInt(baseSaves.will, 0),
      },
      effectiveSkillRanks: maxOwn,
      effectiveSkillRanksBySkill: ownOnly,
      naturalArmorBonus: 0,
      intelligence: 2,
      spellResistance: 0,
      alertnessActive: false,
      improvedEvasion: false,
      shareSpells: false,
      empathicLink: false,
      deliverTouchSpells: false,
      speakWithMaster: false,
      speakWithKind: false,
      scryOnFamiliar: false,
      unrecognizedClasses,
      warnings,
      original_book_verified: false,
    };
  }

  const tier = Math.floor((effLvl + 1) / 2); // 1 at L1-2 .. 10 at L19-20
  const effectiveSkillRanksBySkill: Record<string, number> = {};
  const allSkillKeys = new Set([...Object.keys(ownSkillMap), ...Object.keys(masterSkillMap)]);
  let maxPerSkill = 0;
  for (const skillKey of allSkillKeys) {
    const own = Math.max(0, toFiniteInt(ownSkillMap[skillKey] ?? 0, 0));
    const master = Math.max(0, toFiniteInt(masterSkillMap[skillKey] ?? 0, 0));
    const best = Math.max(own, master);
    effectiveSkillRanksBySkill[skillKey] = best;
    if (best > maxPerSkill) maxPerSkill = best;
  }
  const hasPerSkillInput =
    input.masterSkillRanksBySkill !== undefined || input.familiarOwnSkillRanksBySkill !== undefined;
  const ownScalar = Math.max(0, toFiniteInt(input.familiarOwnSkillRanks ?? 0, 0));
  const masterScalar = Math.max(0, toFiniteInt(input.masterSkillRanks ?? 0, 0));
  const effectiveSkillRanks = hasPerSkillInput
    ? maxPerSkill
    : Math.max(ownScalar, masterScalar, maxPerSkill);

  return {
    hasFamiliar: true,
    species: speciesSlug,
    speciesName: speciesStats?.name ?? null,
    masterBonusLabel: speciesStats?.masterBonusLabel ?? null,
    effectiveMasterLevel: effLvl,
    boonCompanionBonus,
    effectiveHitDice,
    maxHp,
    baseAttackBonus: Math.max(baseBab, toFiniteInt(input.masterBab, 0)),
    saves: {
      fort: Math.max(toFiniteInt(baseSaves.fort, 0), toFiniteInt(masterBaseSaves.fort, 0)),
      ref: Math.max(toFiniteInt(baseSaves.ref, 0), toFiniteInt(masterBaseSaves.ref, 0)),
      will: Math.max(toFiniteInt(baseSaves.will, 0), toFiniteInt(masterBaseSaves.will, 0)),
    },
    effectiveSkillRanks,
    effectiveSkillRanksBySkill,
    naturalArmorBonus: tier,
    intelligence: 5 + tier,
    spellResistance: effLvl >= 11 ? effLvl + 5 : 0,
    alertnessActive: Boolean(input.withinArmsReach),
    improvedEvasion: true,
    shareSpells: true,
    empathicLink: true,
    deliverTouchSpells: effLvl >= 3,
    speakWithMaster: effLvl >= 5,
    speakWithKind: effLvl >= 7,
    scryOnFamiliar: effLvl >= 13,
    unrecognizedClasses,
    warnings,
    original_book_verified: false,
  };
}

export interface ShareSpellsRequest {
  readonly casterId: string;
  readonly casterAlive: boolean;
  readonly casterReachFt: number;
  readonly targetId: string;
  readonly targetAlive: boolean;
  readonly targetOwnerId: string | null;
  readonly targetHasShareSpells: boolean;
  readonly spellTargetScope: string;
  readonly sameClassSpell: boolean;
  readonly distanceFt: number;
}

export interface ShareSpellsResult {
  readonly allowed: boolean;
  readonly blockedReason: string | null;
}

const SHARE_SPELLS_VALID_SCOPES: ReadonlySet<string> = new Set([
  "you",
  "personal",
  "self",
]);

/**
 * Fail-closed Share Spells check (CRB p. 50 / `engine/dependents.py` `can_share_self_spell`).
 * Only `Target: You` / `personal` / `self` spells from the granting class may be shared
 * with a living owned dependent that has `shareSpells` and is within reach.
 */
export function canShareSpellWithDependent(req: ShareSpellsRequest): ShareSpellsResult {
  if (!req.casterAlive) return { allowed: false, blockedReason: "caster_not_alive" };
  if (!req.targetAlive) return { allowed: false, blockedReason: "target_not_alive" };
  if (!req.sameClassSpell) return { allowed: false, blockedReason: "different_class_spell" };

  const scope = toSnakeToken(req.spellTargetScope);
  if (!scope || !SHARE_SPELLS_VALID_SCOPES.has(scope)) {
    return { allowed: false, blockedReason: "invalid_share_spells_target_scope" };
  }

  if (req.casterId.length === 0 || req.targetId.length === 0) {
    return { allowed: false, blockedReason: "missing_actor_id" };
  }
  if (req.casterId === req.targetId) {
    return { allowed: true, blockedReason: null };
  }

  if (!req.targetOwnerId || req.targetOwnerId !== req.casterId) {
    return { allowed: false, blockedReason: "target_not_owned_dependent" };
  }
  if (!req.targetHasShareSpells) {
    return { allowed: false, blockedReason: "target_lacks_share_spells" };
  }

  const reachFt = Math.max(5, Number.isFinite(req.casterReachFt) ? req.casterReachFt : 5);
  const distFt = Number.isFinite(req.distanceFt) ? req.distanceFt : Infinity;
  if (distFt < 0 || distFt > reachFt) {
    return { allowed: false, blockedReason: "target_out_of_touch_reach" };
  }
  return { allowed: true, blockedReason: null };
}

/* -------------------------------------------------------------------------- */
/*  3. Eidolon Pools & Synthesist Fused State (APG / Unchained / UM p. 80)    */
/* -------------------------------------------------------------------------- */

const EIDOLON_APG_POOL: readonly number[] = Object.freeze([
  0, 3, 4, 5, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 25, 26,
]);

const EIDOLON_UNCHAINED_POOL: readonly number[] = Object.freeze([
  0, 1, 2, 3, 3, 4, 5, 6, 6, 7, 8, 9, 9, 10, 11, 12, 12, 13, 14, 15, 15,
]);

/** APG Table 2-9 / Unchained Table 1-6 evolution pool (`MultiBody.lean`). */
export function getEidolonEvolutionPool(summonerLevel: number, isUnchained: boolean): number {
  const lvl = toFiniteInt(summonerLevel, 0);
  if (lvl < 1) return 0;
  const clamped = Math.min(20, lvl);
  return isUnchained ? (EIDOLON_UNCHAINED_POOL[clamped] ?? 0) : (EIDOLON_APG_POOL[clamped] ?? 0);
}

/** APG Table 2-9 max natural attacks by effective summoner level (`MultiBody.lean`). */
export function getEidolonMaxNaturalAttacks(effectiveSummonerLevel: number): number {
  const lvl = toFiniteInt(effectiveSummonerLevel, 0);
  if (lvl <= 3) return 3;
  if (lvl <= 8) return 4;
  if (lvl <= 13) return 5;
  if (lvl <= 18) return 6;
  return 7;
}

export const EIDOLON_BASE_FORMS = [
  "biped",
  "quadruped",
  "serpentine",
  "aquatic",
  "tauric",
] as const;

export type EidolonBaseForm = (typeof EIDOLON_BASE_FORMS)[number];

const EIDOLON_BASE_FORM_ABILITIES: Readonly<Record<EidolonBaseForm, AbilityBlock>> = Object.freeze({
  biped: { str: 16, dex: 12, con: 13, int: 7, wis: 10, cha: 11 },
  quadruped: { str: 14, dex: 14, con: 13, int: 7, wis: 10, cha: 11 },
  serpentine: { str: 12, dex: 16, con: 13, int: 7, wis: 10, cha: 11 },
  aquatic: { str: 16, dex: 12, con: 13, int: 7, wis: 10, cha: 11 },
  tauric: { str: 14, dex: 14, con: 13, int: 7, wis: 10, cha: 11 },
});

const EIDOLON_GOOD_SAVES_BY_FORM: Readonly<
  Record<EidolonBaseForm, { readonly fort: boolean; readonly ref: boolean; readonly will: boolean }>
> = Object.freeze({
  biped: { fort: true, ref: false, will: true },
  quadruped: { fort: true, ref: true, will: false },
  serpentine: { fort: false, ref: true, will: true },
  aquatic: { fort: true, ref: true, will: false },
  tauric: { fort: true, ref: true, will: false },
});

/** Exact APG Table 2-9 / Unchained Table 1-6 Eidolon Hit Dice (`lvl - floor(lvl / 4)` for 1..20). */
export function getEidolonHitDice(effectiveSummonerLevel: number): number {
  const lvl = toFiniteInt(effectiveSummonerLevel, 0);
  if (lvl < 1) return 0;
  const clamped = Math.min(20, lvl);
  return clamped - Math.floor(clamped / 4);
}

/** Exact APG Table 2-9 / Unchained Table 1-6 Armor Bonus indexed by Summoner level 0..20. */
const EIDOLON_ARMOR_BONUS_TABLE: readonly number[] = Object.freeze([
  0, // 0
  0, 0, 2, 2, 4, // 1..5
  4, 6, 6, 6, 8, // 6..10
  8, 10, 10, 12, 12, // 11..15
  12, 14, 14, 16, 16, // 16..20
]);

/** APG Table 2-9 / Unchained Table 1-6 Armor Bonus (`+0` at L1..2, exact table up to `+16` at L20). */
export function getEidolonArmorBonus(effectiveSummonerLevel: number): number {
  const lvl = toFiniteInt(effectiveSummonerLevel, 0);
  if (lvl < 1) return 0;
  const clamped = Math.min(20, lvl);
  return EIDOLON_ARMOR_BONUS_TABLE[clamped] ?? 0;
}

/** APG Table 2-9 / Unchained Table 1-6 Str/Dex bonus (`+1` at L2, +1 every 2 levels up to +8 at L20). */
export function getEidolonStrDexBonus(effectiveSummonerLevel: number): number {
  const lvl = toFiniteInt(effectiveSummonerLevel, 0);
  if (lvl < 2) return 0;
  const clamped = Math.min(20, lvl);
  return Math.floor(getEidolonHitDice(clamped) / 2);
}

/**
 * Derive level-appropriate Eidolon base ability scores and average d10 Outsider HP
 * from effective Summoner level and base form (replaces hardcoded static placeholders).
 */
export function deriveEidolonBaseStats(
  effectiveSummonerLevel: number,
  baseForm: EidolonBaseForm = "biped",
  hasLargeEvolution = false,
  hasHugeEvolution = false,
  isUnchained = false,
): {
  readonly hitDice: number;
  readonly baseAttackBonus: number;
  readonly baseSaves: { readonly fort: number; readonly ref: number; readonly will: number };
  readonly armorBonus: number;
  readonly strDexBonus: number;
  readonly abilities: AbilityBlock;
  readonly averageMaxHp: number;
} {
  const lvl = Math.max(0, Math.min(20, toFiniteInt(effectiveSummonerLevel, 0)));
  const hd = getEidolonHitDice(lvl);
  const strDexBonus = getEidolonStrDexBonus(lvl);
  const base = EIDOLON_BASE_FORM_ABILITIES[baseForm] ?? EIDOLON_BASE_FORM_ABILITIES.biped;
  const goodSaves = EIDOLON_GOOD_SAVES_BY_FORM[baseForm] ?? EIDOLON_GOOD_SAVES_BY_FORM.biped;

  // PU p. 35: Unchained Eidolon Large/Huge evolutions grant half the Str/Con bonuses
  // (+4/+8 Str, +2/+4 Con total) compared to APG Chained Eidolon (+8/+16 Str, +4/+8 Con).
  const strStep = isUnchained ? 4 : 8;
  const conStep = isUnchained ? 2 : 4;
  const sizeStr = (hasLargeEvolution ? strStep : 0) + (hasHugeEvolution ? strStep : 0);
  const sizeDex = (hasLargeEvolution ? -2 : 0) + (hasHugeEvolution ? -2 : 0);
  const sizeCon = (hasLargeEvolution ? conStep : 0) + (hasHugeEvolution ? conStep : 0);

  const abilities: AbilityBlock = {
    str: base.str + strDexBonus + sizeStr,
    dex: Math.max(1, base.dex + strDexBonus + sizeDex),
    con: base.con + sizeCon,
    int: base.int,
    wis: base.wis,
    cha: base.cha,
  };
  const conMod = Math.floor((abilities.con - 10) / 2);
  // First HD full d10 (10), subsequent HD average 5.5 rounded up/down -> 10 + (hd - 1) * 5.5
  const averageMaxHp = hd <= 0
    ? 0
    : Math.max(hd, Math.floor(10 + Math.max(0, hd - 1) * 5.5 + hd * conMod));

  const good = hd <= 0 ? 0 : 2 + Math.floor(hd / 2);
  const poor = hd <= 0 ? 0 : Math.floor(hd / 3);
  return {
    hitDice: hd,
    baseAttackBonus: hd,
    baseSaves: {
      fort: goodSaves.fort ? good : poor,
      ref: goodSaves.ref ? good : poor,
      will: goodSaves.will ? good : poor,
    },
    armorBonus: getEidolonArmorBonus(lvl),
    strDexBonus,
    abilities,
    averageMaxHp,
  };
}

export interface EidolonProfileInput {
  readonly summonerLevel: number;
  readonly isUnchained?: boolean;
  readonly isMasterSummoner?: boolean;
  readonly baseForm?: EidolonBaseForm;
  readonly summonerCurrentHp?: number;
  readonly summonerUnconscious?: boolean;
  readonly eidolonActive?: boolean;
  readonly activeSlaSummons?: number;
  readonly naturalAttackCount?: number;
  readonly evolutionPointsSpent?: number;
  readonly hasLargeEvolution?: boolean;
  readonly hasHugeEvolution?: boolean;
  readonly hasPounceEvolution?: boolean;
  readonly summonerEquippedSlots?: readonly string[];
  readonly eidolonEquippedSlots?: readonly string[];
  readonly targetHasProtectionFromEvil?: boolean;
  readonly beatSpellResistance?: boolean;
  readonly lifeLinkTransferHp?: number;
  /** CRB p. 241 / APG p. 54: Eidolons wink out while inside an Antimagic Field. */
  readonly inAntimagicField?: boolean;
  /** Optional Automatic Bonus Progression (ABP) world config & companion selections. */
  readonly abpConfig?: AbpConfigInput | null;
  readonly masterAbpLevel?: number;
  readonly companionAbpSelections?: ActorAbpSelections | null;
}

export interface EidolonProfile {
  readonly hasEidolon: boolean;
  readonly summonerLevel: number;
  readonly effectiveEidolonLevel: number;
  readonly isUnchained: boolean;
  readonly isMasterSummoner: boolean;
  readonly baseForm: EidolonBaseForm;
  readonly hitDice: number;
  readonly baseAttackBonus: number;
  readonly baseSaves: { readonly fort: number; readonly ref: number; readonly will: number };
  readonly armorBonus: number;
  readonly strDexBonus: number;
  readonly evolutionPoolMax: number;
  readonly evolutionPointsSpent: number;
  readonly sizeEvolutionCost: number;
  readonly maxNaturalAttacks: number;
  readonly abilities: AbilityBlock;
  readonly averageMaxHp: number;
  readonly eidolonActive: boolean;
  readonly banishedBySummonerKo: boolean;
  readonly suppressedByAntimagicField: boolean;
  readonly concurrencyLegal: boolean;
  readonly maxConcurrentSlaWhileEidolonActive: number;
  readonly sharedSlotConflicts: readonly string[];
  readonly canAttackThroughProtectionFromEvil: boolean;
  readonly lifeLinkAvailable: boolean;
  readonly lifeLinkMaxSafeTransfer: number;
  readonly abpProfile: AbpResolvedProfile | null;
  readonly companionAbp: CompanionAbpResolution;
  readonly companionBigSixItemsExempt: boolean;
  readonly legal: boolean;
  readonly violations: readonly string[];
  readonly original_book_verified: false;
}

/**
 * Evaluate Standard, Unchained, and Master Summoner Eidolon progression & rules with exact
 * parity against `MultiBody.lean` and `Tier3Systems.lean`:
 * - Master Summoner uses Lesser Eidolon (`max(1, floor(lvl/2))`) and allows at most 1 SLA while active.
 * - Standard Summoner Eidolon and Summon Monster SLA are strictly mutually exclusive.
 * - Shared magic item slots between Summoner and Eidolon (max 2 rings, max 1 per other slot).
 * - Immediate Eidolon banishment on Summoner KO (`summonerCurrentHp <= 0 || summonerUnconscious`).
 * - Large (L8+, 4 EP) and Huge (L13+ and Large, +6 EP) size evolution gates.
 * - Pounce requires Quadruped base form for APG Eidolon (unrestricted for Unchained).
 * - Protection from Evil does NOT hedge Eidolons (called, not summoned; PZO1131 p. 25).
 * - Life Link (APG p. 55) HP transfer availability.
 */
export function evaluateEidolonProfile(input: EidolonProfileInput): EidolonProfile {
  const summonerLevel = Math.max(0, Math.min(20, toFiniteInt(input.summonerLevel, 0)));
  const isUnchained = Boolean(input.isUnchained);
  const isMasterSummoner = Boolean(input.isMasterSummoner);
  const baseForm: EidolonBaseForm = input.baseForm ?? "biped";

  if (summonerLevel < 1) {
    const emptyAbp = resolveCompanionAbp({
      hasCompanion: false,
      companionEdlOrHd: 0,
      masterLevel: 0,
      abpConfig: input.abpConfig,
      companionAbpSelections: input.companionAbpSelections,
    });
    return {
      hasEidolon: false,
      summonerLevel: 0,
      effectiveEidolonLevel: 0,
      isUnchained,
      isMasterSummoner,
      baseForm,
      hitDice: 0,
      baseAttackBonus: 0,
      baseSaves: { fort: 0, ref: 0, will: 0 },
      armorBonus: 0,
      strDexBonus: 0,
      evolutionPoolMax: 0,
      evolutionPointsSpent: 0,
      sizeEvolutionCost: 0,
      maxNaturalAttacks: 0,
      abilities: EIDOLON_BASE_FORM_ABILITIES[baseForm],
      averageMaxHp: 0,
      eidolonActive: false,
      banishedBySummonerKo: false,
      suppressedByAntimagicField: Boolean(input.inAntimagicField),
      concurrencyLegal: true,
      maxConcurrentSlaWhileEidolonActive: 0,
      sharedSlotConflicts: [],
      canAttackThroughProtectionFromEvil: true,
      lifeLinkAvailable: false,
      lifeLinkMaxSafeTransfer: 0,
      abpProfile: emptyAbp.abpProfile,
      companionAbp: emptyAbp,
      companionBigSixItemsExempt: emptyAbp.companionBigSixItemsExempt,
      legal: true,
      violations: [],
      original_book_verified: false,
    };
  }

  const effectiveEidolonLevel = isMasterSummoner
    ? Math.max(1, Math.floor(summonerLevel / 2))
    : summonerLevel;
  const evolutionPoolMax = getEidolonEvolutionPool(effectiveEidolonLevel, isUnchained);
  const maxNaturalAttacks = getEidolonMaxNaturalAttacks(effectiveEidolonLevel);

  const hasLarge = Boolean(input.hasLargeEvolution);
  const hasHuge = Boolean(input.hasHugeEvolution);
  const sizeEvolutionCost = (hasLarge ? 4 : 0) + (hasHuge ? 6 : 0);
  const evolutionPointsSpent = Math.max(
    sizeEvolutionCost,
    toFiniteInt(input.evolutionPointsSpent ?? sizeEvolutionCost, sizeEvolutionCost),
  );
  const naturalAttackCount = Math.max(0, toFiniteInt(input.naturalAttackCount ?? 2, 2));

  const violations: string[] = [];
  if (evolutionPointsSpent > evolutionPoolMax) {
    violations.push(`eidolon_evolution_pool_exceeded:${evolutionPointsSpent}>${evolutionPoolMax}`);
  }
  if (naturalAttackCount > maxNaturalAttacks) {
    violations.push(`eidolon_natural_attacks_exceed_cap:${naturalAttackCount}>${maxNaturalAttacks}`);
  }
  if (hasLarge && effectiveEidolonLevel < 8) {
    violations.push(`eidolon_large_requires_level_8:${effectiveEidolonLevel}<8`);
  }
  if (hasHuge && (!hasLarge || effectiveEidolonLevel < 13)) {
    violations.push(
      !hasLarge
        ? "eidolon_huge_requires_large_evolution"
        : `eidolon_huge_requires_level_13:${effectiveEidolonLevel}<13`,
    );
  }
  if (input.hasPounceEvolution && !isUnchained && baseForm !== "quadruped") {
    violations.push(`eidolon_pounce_requires_quadruped_form:${baseForm}`);
  }

  // Summoner KO immediate banishment (APG p. 54 / multibody_power_engine.py:337-341)
  // CRB p. 241: Antimagic Field suppresses summoned/called eidolon while inside area.
  const summonerHp = input.summonerCurrentHp !== undefined ? toFiniteInt(input.summonerCurrentHp, 1) : 1;
  const banishedBySummonerKo = Boolean(input.summonerUnconscious) || summonerHp <= 0;
  const suppressedByAntimagicField = Boolean(input.inAntimagicField);
  const requestedActive = input.eidolonActive ?? true;
  const eidolonActive = requestedActive && !banishedBySummonerKo && !suppressedByAntimagicField;
  if (requestedActive && banishedBySummonerKo) {
    violations.push("eidolon_banished_by_summoner_ko");
  }

  // Summon Monster SLA mutual exclusion / Master Summoner L/2 + 1 SLA cap (MultiBody.lean:40-46)
  const activeSla = Math.max(0, toFiniteInt(input.activeSlaSummons ?? 0, 0));
  const maxConcurrentSlaWhileEidolonActive = isMasterSummoner ? 1 : 0;
  const concurrencyLegal = !eidolonActive || activeSla <= maxConcurrentSlaWhileEidolonActive;
  if (!concurrencyLegal) {
    violations.push(
      isMasterSummoner
        ? `master_summoner_sla_cap_exceeded:${activeSla}>1`
        : `standard_summoner_eidolon_and_sla_mutually_exclusive:${activeSla}>0`,
    );
  }

  // Shared magic item slot check (MultiBody.lean:34-36)
  const slotCounts = new Map<string, number>();
  for (const raw of [...(input.summonerEquippedSlots ?? []), ...(input.eidolonEquippedSlots ?? [])]) {
    const slot = normalizeBodySlot(raw);
    if (!slot) continue;
    slotCounts.set(slot, (slotCounts.get(slot) ?? 0) + 1);
  }
  const sharedSlotConflicts: string[] = [];
  for (const [slot, count] of slotCounts.entries()) {
    const cap = slot === "ring" ? 2 : 1;
    if (count > cap) {
      sharedSlotConflicts.push(slot);
      violations.push(`summoner_eidolon_shared_slot_conflict:${slot}:${count}>${cap}`);
    }
  }

  const derived = deriveEidolonBaseStats(effectiveEidolonLevel, baseForm, hasLarge, hasHuge, isUnchained);
  const lifeLinkAvailable = summonerLevel >= 1 && !banishedBySummonerKo;
  const lifeLinkMaxSafeTransfer = Math.max(0, summonerHp - 1);
  if (input.lifeLinkTransferHp !== undefined) {
    const transfer = toFiniteInt(input.lifeLinkTransferHp, 0);
    if (transfer < 0) {
      violations.push(`negative_life_link_transfer:${transfer}`);
    } else if (transfer > lifeLinkMaxSafeTransfer) {
      violations.push(`life_link_would_ko_summoner:${transfer}>${lifeLinkMaxSafeTransfer}`);
    }
  }

  const eidolonAbpBaseLevel =
    input.masterAbpLevel !== undefined
      ? Math.max(0, toFiniteInt(input.masterAbpLevel, 0))
      : effectiveEidolonLevel;
  const masterAbpLevel =
    input.masterAbpLevel !== undefined
      ? Math.max(0, toFiniteInt(input.masterAbpLevel, 0))
      : summonerLevel;
  const companionAbp = resolveCompanionAbp({
    hasCompanion: true,
    companionEdlOrHd: eidolonAbpBaseLevel,
    masterLevel: masterAbpLevel,
    abpConfig: input.abpConfig,
    companionAbpSelections: input.companionAbpSelections,
  });

  return {
    hasEidolon: true,
    summonerLevel,
    effectiveEidolonLevel,
    isUnchained,
    isMasterSummoner,
    baseForm,
    hitDice: derived.hitDice,
    baseAttackBonus: derived.baseAttackBonus,
    baseSaves: derived.baseSaves,
    armorBonus: derived.armorBonus,
    strDexBonus: derived.strDexBonus,
    evolutionPoolMax,
    evolutionPointsSpent,
    sizeEvolutionCost,
    maxNaturalAttacks,
    abilities: derived.abilities,
    averageMaxHp: derived.averageMaxHp,
    eidolonActive,
    banishedBySummonerKo,
    suppressedByAntimagicField,
    concurrencyLegal,
    maxConcurrentSlaWhileEidolonActive,
    sharedSlotConflicts,
    // PZO1131 p. 25 & MultiBody.lean:111-116: Protection from Evil does not hedge Eidolons.
    canAttackThroughProtectionFromEvil: true,
    lifeLinkAvailable,
    lifeLinkMaxSafeTransfer,
    abpProfile: companionAbp.abpProfile,
    companionAbp,
    companionBigSixItemsExempt: companionAbp.companionBigSixItemsExempt,
    legal: violations.length === 0,
    violations,
    original_book_verified: false,
  };
}

/**
 * Check whether an Eidolon or summoned creature can melee-attack a target warded by
 * `Protection from Evil` (`MultiBody.lean:111-116`). Eidolons are called, not summoned,
 * so they bypass the hedge even without beating SR.
 */
export function canEidolonOrSummonAttackWardedTarget(params: {
  readonly isEidolon: boolean;
  readonly targetHasProtectionFromEvil: boolean;
  readonly beatSpellResistance?: boolean;
  readonly isEvilSummon?: boolean;
}): boolean {
  if (!params.targetHasProtectionFromEvil) return true;
  if (params.isEidolon) return true;
  if (params.isEvilSummon === false) return true;
  return Boolean(params.beatSpellResistance);
}

export interface AbilityBlock {
  readonly str: number;
  readonly dex: number;
  readonly con: number;
  readonly int: number;
  readonly wis: number;
  readonly cha: number;
}

export interface SynthesistFusedInput {
  readonly summonerAbilities: AbilityBlock;
  readonly eidolonAbilities: AbilityBlock;
  readonly summonerMaxHp: number;
  readonly eidolonMaxHp: number;
  /** Optional Summoner base BAB and Eidolon BAB (Paizo Synthesist FAQ: Eidolon BAB replaces ONLY Summoner class BAB, preserving multiclass BAB). */
  readonly summonerBab?: number;
  /** Optional Summoner-only class BAB (when provided alongside `summonerBab`, non-Summoner BAB = `max(0, summonerBab - summonerClassBab)`). */
  readonly summonerClassBab?: number;
  /** Optional non-Summoner multiclass BAB (e.g., Fighter 5 -> `+5`), added directly on top of `eidolonBab`. */
  readonly nonSummonerBab?: number;
  readonly eidolonBab?: number;
  /** Optional Summoner base saves (UM p. 80: fused uses Summoner base saves + Eidolon Con/Dex, PC Wis). */
  readonly summonerBaseSaves?: { readonly fort: number; readonly ref: number; readonly will: number };
  readonly claimedPermanentHp?: number;
  readonly claimedTempHp?: number;
  readonly wearsPhysicalArmorWhileFused: boolean;
  readonly claimedArmorAcBonus?: number;
  readonly claimedStandardActionsPerRound?: number;
  readonly claimedMoveActionsPerRound?: number;
  readonly claimedSwiftActionsPerRound?: number;
  readonly healingAttemptKind?: "none" | "cure_spell" | "rejuvenate_eidolon" | "life_link";
  /** CRB p. 241: Inside an Antimagic Field, the fused Eidolon winks out and physical stats revert to the Summoner. */
  readonly inAntimagicField?: boolean;
  /** Optional Automatic Bonus Progression (ABP) world config, master level, and selections. */
  readonly abpConfig?: AbpConfigInput | null;
  readonly masterAbpLevel?: number;
  readonly masterAbpSelections?: ActorAbpSelections | null;
  readonly companionAbpSelections?: ActorAbpSelections | null;
}

export interface SynthesistFusedAbpSummary {
  readonly enabled: boolean;
  readonly masterAbpProfile: AbpResolvedProfile | null;
  readonly eidolonAbpProfile: AbpResolvedProfile | null;
  readonly companionBigSixItemsExempt: boolean;
  readonly resistance: number;
  readonly deflection: number;
  readonly toughening: number;
  readonly weaponAttunementPrimary: number;
  readonly armorAttunementPrimary: number;
  readonly prowessBonuses: Readonly<Record<AbilityKey, number>>;
  readonly inherentBonuses: Readonly<Record<AbilityKey, number>>;
  readonly fusedAbilitiesWithAbp: AbilityBlock;
  readonly fusedSavesWithAbp: { readonly fort: number; readonly ref: number; readonly will: number } | null;
  readonly shadowedBonuses: readonly ShadowedModifierDiagnostic[];
  readonly doubleDipPrevented: boolean;
  readonly original_book_verified: false;
}

export interface SynthesistFusedState {
  readonly legal: boolean;
  readonly violations: readonly string[];
  readonly fusedActive: boolean;
  readonly suppressedByAntimagicField: boolean;
  readonly fusedAbilities: AbilityBlock;
  readonly fusedBab: number | null;
  readonly fusedSaves: { readonly fort: number; readonly ref: number; readonly will: number } | null;
  readonly permanentHpPool: number;
  readonly tempHpPool: number;
  readonly effectiveArmorAcBonus: number;
  readonly sharedActionPool: {
    readonly standard: 1;
    readonly move: 1;
    readonly swift: 1;
  };
  readonly tempHpHealingAllowed: boolean;
  readonly tempHpHealingReason: string | null;
  readonly fusedAbp: SynthesistFusedAbpSummary | null;
  readonly original_book_verified: false;
}

/**
 * Evaluate a Synthesist Summoner fused state per UM p. 80 and `Tier3Systems.lean`:
 * - Physical abilities (`str`, `dex`, `con`) come strictly from the Eidolon.
 * - Mental abilities (`int`, `wis`, `cha`) come strictly from the Summoner.
 * - Eidolon HP form a **temporary HP pool** (`tempHpPool`) — never permanent HP.
 *   Regular cure spells cannot heal the Eidolon temp HP pool (only *Rejuvenate Eidolon*
 *   or Summoner *Life Link*).
 * - Fused Synthesist cannot gain physical armor AC while fused.
 * - Shared single action pool (1 standard, 1 move, 1 swift — never 2 independent turns).
 */
export function evaluateSynthesistFusedState(
  input: SynthesistFusedInput,
): SynthesistFusedState {
  const violations: string[] = [];
  const suppressedByAntimagicField = Boolean(input.inAntimagicField);
  const fusedActive = !suppressedByAntimagicField;

  const fusedAbilities: AbilityBlock = fusedActive
    ? {
        str: toFiniteInt(input.eidolonAbilities.str, 10),
        dex: toFiniteInt(input.eidolonAbilities.dex, 10),
        con: toFiniteInt(input.eidolonAbilities.con, 10),
        int: toFiniteInt(input.summonerAbilities.int, 10),
        wis: toFiniteInt(input.summonerAbilities.wis, 10),
        cha: toFiniteInt(input.summonerAbilities.cha, 10),
      }
    : {
        str: toFiniteInt(input.summonerAbilities.str, 10),
        dex: toFiniteInt(input.summonerAbilities.dex, 10),
        con: toFiniteInt(input.summonerAbilities.con, 10),
        int: toFiniteInt(input.summonerAbilities.int, 10),
        wis: toFiniteInt(input.summonerAbilities.wis, 10),
        cha: toFiniteInt(input.summonerAbilities.cha, 10),
      };

  const permanentHpPool = Math.max(0, toFiniteInt(input.summonerMaxHp, 0));
  const tempHpPool = fusedActive ? Math.max(0, toFiniteInt(input.eidolonMaxHp, 0)) : 0;

  if (
    input.claimedPermanentHp !== undefined &&
    toFiniteInt(input.claimedPermanentHp, 0) > permanentHpPool
  ) {
    violations.push(
      `eidolon_hp_merged_into_permanent:${toFiniteInt(input.claimedPermanentHp, 0)}>${permanentHpPool}`,
    );
  }
  if (
    input.claimedTempHp !== undefined &&
    toFiniteInt(input.claimedTempHp, 0) > tempHpPool
  ) {
    violations.push(
      `temp_hp_exceeds_eidolon_pool:${toFiniteInt(input.claimedTempHp, 0)}>${tempHpPool}`,
    );
  }

  let effectiveArmorAcBonus = Math.max(0, toFiniteInt(input.claimedArmorAcBonus ?? 0, 0));
  if (input.wearsPhysicalArmorWhileFused) {
    effectiveArmorAcBonus = 0;
    violations.push("synthesist_cannot_wear_armor_while_fused");
  }

  if (
    input.claimedStandardActionsPerRound !== undefined &&
    toFiniteInt(input.claimedStandardActionsPerRound, 0) > 1
  ) {
    violations.push(
      `synthesist_exceeds_shared_standard_action:${toFiniteInt(input.claimedStandardActionsPerRound, 0)}>1`,
    );
  }
  if (
    input.claimedMoveActionsPerRound !== undefined &&
    toFiniteInt(input.claimedMoveActionsPerRound, 0) > 1
  ) {
    violations.push(
      `synthesist_exceeds_shared_move_action:${toFiniteInt(input.claimedMoveActionsPerRound, 0)}>1`,
    );
  }
  if (
    input.claimedSwiftActionsPerRound !== undefined &&
    toFiniteInt(input.claimedSwiftActionsPerRound, 0) > 1
  ) {
    violations.push(
      `synthesist_exceeds_shared_swift_action:${toFiniteInt(input.claimedSwiftActionsPerRound, 0)}>1`,
    );
  }

  const healKind = input.healingAttemptKind ?? "none";
  let tempHpHealingAllowed = false;
  let tempHpHealingReason: string | null = null;
  if (healKind === "none") {
    tempHpHealingAllowed = false;
    tempHpHealingReason = null;
  } else if (healKind === "cure_spell") {
    tempHpHealingAllowed = false;
    tempHpHealingReason = "cure_spell_cannot_heal_synthesist_temp_hp";
    violations.push("cure_spell_cannot_heal_synthesist_temp_hp");
  } else if (healKind === "rejuvenate_eidolon" || healKind === "life_link") {
    tempHpHealingAllowed = true;
    tempHpHealingReason = null;
  }

  // Paizo Synthesist FAQ: While fused, Eidolon BAB replaces ONLY Summoner class BAB,
  // preserving non-Summoner multiclass BAB (e.g. Synthesist 5 / Fighter 5 -> Eidolon 4 + Fighter 5 = 9).
  const derivedNonSummonerBab =
    input.nonSummonerBab !== undefined
      ? Math.max(0, toFiniteInt(input.nonSummonerBab, 0))
      : input.summonerBab !== undefined && input.summonerClassBab !== undefined
        ? Math.max(0, toFiniteInt(input.summonerBab, 0) - toFiniteInt(input.summonerClassBab, 0))
        : 0;
  const fusedBab = !fusedActive
    ? (input.summonerBab !== undefined ? Math.max(0, toFiniteInt(input.summonerBab, 0)) : null)
    : input.eidolonBab !== undefined
      ? Math.max(0, toFiniteInt(input.eidolonBab, 0)) + derivedNonSummonerBab
      : null;
  const fusedSaves = input.summonerBaseSaves
    ? {
        fort: toFiniteInt(input.summonerBaseSaves.fort, 0) + Math.floor((fusedAbilities.con - 10) / 2),
        ref: toFiniteInt(input.summonerBaseSaves.ref, 0) + Math.floor((fusedAbilities.dex - 10) / 2),
        will: toFiniteInt(input.summonerBaseSaves.will, 0) + Math.floor((fusedAbilities.wis - 10) / 2),
      }
    : null;

  let fusedAbp: SynthesistFusedAbpSummary | null = null;
  if (input.abpConfig) {
    const normAbp = normalizeAbpConfig(input.abpConfig);
    if (normAbp.mode !== "disabled") {
      const masterLvl = Math.max(0, toFiniteInt(input.masterAbpLevel ?? 0, 0));
      const masterAbpProfile =
        masterLvl > 0
          ? evaluateAbpProfile(masterLvl, normAbp, input.masterAbpSelections, { actorKind: "pc" })
          : null;
      const eidolonAbpRes = resolveCompanionAbp({
        hasCompanion: fusedActive && masterLvl > 0,
        companionEdlOrHd: masterLvl,
        masterLevel: masterLvl,
        abpConfig: input.abpConfig,
        companionAbpSelections: input.companionAbpSelections,
      });
      const eidolonAbpProfile = fusedActive ? eidolonAbpRes.abpProfile : null;

      // Resolve fused ABP bonuses through BonusLedger so master + eidolon typed bonuses
      // strictly take non-stacking maxima per type (never double-dipping!).
      const entries: BonusLedgerEntry[] = [];
      const pushBonus = (
        target: string,
        bonusType: BonusLedgerEntry["bonusType"],
        value: number,
        sourceTag: string,
        sourceLabel: string,
      ): void => {
        if (value > 0) {
          entries.push({ target, bonusType, value, sourceTag, sourceLabel });
        }
      };

      if (masterAbpProfile?.enabled) {
        pushBonus("allsaves", "resistance", masterAbpProfile.resistance, "abp:master:resistance", "Master ABP Resistance");
        pushBonus("ac", "deflection", masterAbpProfile.deflection, "abp:master:deflection", "Master ABP Deflection");
        pushBonus("ac", "naturalArmorEnhancement", masterAbpProfile.toughening, "abp:master:toughening", "Master ABP Toughening");
        pushBonus("attack", "enhancement", masterAbpProfile.weaponAttunement.primaryBonus, "abp:master:weapon", "Master ABP Weapon Attunement");
        if (!input.wearsPhysicalArmorWhileFused) {
          pushBonus("ac", "armorEnhancement", masterAbpProfile.armorAttunement.primaryBonus, "abp:master:armor", "Master ABP Armor Attunement");
        }
        // Master mental + physical ABP prowess & inherent bonuses
        for (const ab of ABILITY_KEYS) {
          pushBonus(ab, "enhancement", masterAbpProfile.prowessBonuses[ab], `abp:master:prowess:${ab}`, `Master ABP Prowess (${ab.toUpperCase()})`);
          pushBonus(ab, "inherent", masterAbpProfile.inherentBonuses[ab], `abp:master:inherent:${ab}`, `Master ABP Legendary Ability (${ab.toUpperCase()})`);
        }
      }

      if (fusedActive && eidolonAbpProfile?.enabled) {
        pushBonus("allsaves", "resistance", eidolonAbpProfile.resistance, "abp:eidolon:resistance", "Eidolon ABP Resistance");
        pushBonus("ac", "deflection", eidolonAbpProfile.deflection, "abp:eidolon:deflection", "Eidolon ABP Deflection");
        pushBonus("ac", "naturalArmorEnhancement", eidolonAbpProfile.toughening, "abp:eidolon:toughening", "Eidolon ABP Toughening");
        pushBonus("attack", "enhancement", eidolonAbpProfile.weaponAttunement.primaryBonus, "abp:eidolon:weapon", "Eidolon ABP Weapon Attunement");
        if (!input.wearsPhysicalArmorWhileFused) {
          pushBonus("ac", "armorEnhancement", eidolonAbpProfile.armorAttunement.primaryBonus, "abp:eidolon:armor", "Eidolon ABP Armor Attunement");
        }
        // UM p. 80: Eidolon contributes ONLY physical scores (str, dex, con) while fused;
        // Eidolon mental ABP bonuses are intentionally excluded so master mental scores stay cleanly isolated.
        for (const ab of ["str", "dex", "con"] as const) {
          pushBonus(ab, "enhancement", eidolonAbpProfile.prowessBonuses[ab], `abp:eidolon:prowess:${ab}`, `Eidolon ABP Prowess (${ab.toUpperCase()})`);
          pushBonus(ab, "inherent", eidolonAbpProfile.inherentBonuses[ab], `abp:eidolon:inherent:${ab}`, `Eidolon ABP Legendary Ability (${ab.toUpperCase()})`);
        }
      }

      const ledger = new BonusLedger(entries);
      const saveRes = ledger.resolve("fort");
      const acRes = ledger.resolve("ac");
      const atkRes = ledger.resolve("attack");

      const shadowedMap = new Map<string, ShadowedModifierDiagnostic>();
      const collectShadowed = (list: readonly ShadowedModifierDiagnostic[]): void => {
        for (const s of list) {
          const key = `${s.target}:${s.bonusType}:${s.sourceTag}`;
          if (!shadowedMap.has(key)) shadowedMap.set(key, s);
        }
      };
      collectShadowed(saveRes.shadowedModifiers);
      collectShadowed(acRes.shadowedModifiers);
      collectShadowed(atkRes.shadowedModifiers);

      const prowessBonuses: Record<AbilityKey, number> = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
      const inherentBonuses: Record<AbilityKey, number> = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
      for (const ab of ABILITY_KEYS) {
        const abRes = ledger.resolve(ab);
        prowessBonuses[ab] = abRes.byType.enhancement ?? 0;
        inherentBonuses[ab] = abRes.byType.inherent ?? 0;
        collectShadowed(abRes.shadowedModifiers);
      }

      const resistance = saveRes.byType.resistance ?? 0;
      const deflection = acRes.byType.deflection ?? 0;
      const toughening = acRes.byType.naturalArmorEnhancement ?? 0;
      const weaponAttunementPrimary = atkRes.byType.enhancement ?? 0;
      const armorAttunementPrimary = input.wearsPhysicalArmorWhileFused
        ? 0
        : (acRes.byType.armorEnhancement ?? 0);

      const fusedAbilitiesWithAbp: AbilityBlock = {
        str: fusedAbilities.str + prowessBonuses.str + inherentBonuses.str,
        dex: fusedAbilities.dex + prowessBonuses.dex + inherentBonuses.dex,
        con: fusedAbilities.con + prowessBonuses.con + inherentBonuses.con,
        int: fusedAbilities.int + prowessBonuses.int + inherentBonuses.int,
        wis: fusedAbilities.wis + prowessBonuses.wis + inherentBonuses.wis,
        cha: fusedAbilities.cha + prowessBonuses.cha + inherentBonuses.cha,
      };
      const fusedSavesWithAbp = input.summonerBaseSaves
        ? {
            fort: toFiniteInt(input.summonerBaseSaves.fort, 0) + Math.floor((fusedAbilitiesWithAbp.con - 10) / 2) + resistance,
            ref: toFiniteInt(input.summonerBaseSaves.ref, 0) + Math.floor((fusedAbilitiesWithAbp.dex - 10) / 2) + resistance,
            will: toFiniteInt(input.summonerBaseSaves.will, 0) + Math.floor((fusedAbilitiesWithAbp.wis - 10) / 2) + resistance,
          }
        : null;

      const shadowedBonuses = Object.freeze([...shadowedMap.values()]);
      fusedAbp = Object.freeze({
        enabled: true,
        masterAbpProfile,
        eidolonAbpProfile,
        companionBigSixItemsExempt: eidolonAbpRes.companionBigSixItemsExempt,
        resistance,
        deflection,
        toughening,
        weaponAttunementPrimary,
        armorAttunementPrimary,
        prowessBonuses: Object.freeze(prowessBonuses),
        inherentBonuses: Object.freeze(inherentBonuses),
        fusedAbilitiesWithAbp: Object.freeze(fusedAbilitiesWithAbp),
        fusedSavesWithAbp,
        shadowedBonuses,
        doubleDipPrevented: shadowedBonuses.length > 0,
        original_book_verified: false as const,
      });
    }
  }

  return {
    legal: violations.length === 0,
    violations,
    fusedActive,
    suppressedByAntimagicField,
    fusedAbilities,
    fusedBab,
    fusedSaves,
    permanentHpPool,
    tempHpPool,
    effectiveArmorAcBonus,
    sharedActionPool: {
      standard: 1,
      move: 1,
      swift: 1,
    },
    tempHpHealingAllowed,
    tempHpHealingReason,
    fusedAbp,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  4. Leadership (CRB p. 129, Table 7-5 exact 25-row cohort & followers)     */
/* -------------------------------------------------------------------------- */

const LEADERSHIP_TABLE_COHORT_MAX: readonly number[] = Object.freeze([
  0, 0, 1, 2, 3, 3, 4, 5, 5, 6, 7, 7, 8, 9, 10, 10, 11, 12, 12, 13, 14, 15, 15, 16, 17, 17,
]);

/** Exact CRB Table 7-5 follower caps `[1st, 2nd, 3rd, 4th, 5th, 6th]` matching `CharacterLegality.lean`. */
const LEADERSHIP_TABLE_FOLLOWERS: Readonly<readonly (readonly [number, number, number, number, number, number])[]> =
  Object.freeze([
    [0, 0, 0, 0, 0, 0], // 0
    [0, 0, 0, 0, 0, 0], // 1
    [0, 0, 0, 0, 0, 0], // 2
    [0, 0, 0, 0, 0, 0], // 3
    [0, 0, 0, 0, 0, 0], // 4
    [0, 0, 0, 0, 0, 0], // 5
    [0, 0, 0, 0, 0, 0], // 6
    [0, 0, 0, 0, 0, 0], // 7
    [0, 0, 0, 0, 0, 0], // 8
    [0, 0, 0, 0, 0, 0], // 9
    [5, 0, 0, 0, 0, 0], // 10
    [6, 0, 0, 0, 0, 0], // 11
    [8, 0, 0, 0, 0, 0], // 12
    [10, 1, 0, 0, 0, 0], // 13
    [15, 1, 0, 0, 0, 0], // 14
    [20, 2, 1, 0, 0, 0], // 15
    [25, 2, 1, 0, 0, 0], // 16
    [30, 3, 1, 1, 0, 0], // 17
    [35, 3, 1, 1, 0, 0], // 18
    [40, 4, 2, 1, 1, 0], // 19
    [50, 5, 3, 2, 1, 0], // 20
    [60, 6, 3, 2, 1, 1], // 21
    [75, 7, 4, 2, 2, 1], // 22
    [90, 9, 5, 3, 2, 1], // 23
    [110, 11, 6, 3, 2, 1], // 24
    [135, 13, 7, 4, 2, 2], // 25+
  ]);

/** Max positive modifier bonus from CRB p. 129 reputation/base modifiers (Track B parity: <= 6). */
export const MAX_LEADERSHIP_MODIFIER_BONUS = 6;

export function getLeadershipTableCohortLevel(score: number): number {
  const s = toFiniteInt(score, 0);
  if (s <= 1) return 0;
  if (s >= 25) return 17;
  return LEADERSHIP_TABLE_COHORT_MAX[s] ?? 0;
}

export function getLeadershipTableFollowers(
  score: number,
): readonly [number, number, number, number, number, number] {
  const s = toFiniteInt(score, 0);
  if (s <= 9) return LEADERSHIP_TABLE_FOLLOWERS[0] ?? [0, 0, 0, 0, 0, 0];
  if (s >= 25) return LEADERSHIP_TABLE_FOLLOWERS[25] ?? [135, 13, 7, 4, 2, 2];
  return LEADERSHIP_TABLE_FOLLOWERS[s] ?? [0, 0, 0, 0, 0, 0];
}

export interface LeadershipInput {
  readonly characterLevel: number;
  readonly hasLeadershipFeat: boolean;
  readonly chaMod: number;
  /** Optional CRB p. 129 situational modifiers (positive reputation bonus capped at +6). */
  readonly modifiers?: number;
  /** Optional claimed cohort level to validate. */
  readonly claimedCohortLevel?: number;
  /** Optional claimed followers `[1st, 2nd, 3rd, 4th, 5th, 6th]` to validate. */
  readonly claimedFollowers?: readonly [number, number, number, number, number, number];
}

export interface LeadershipEvaluation {
  readonly eligible: boolean;
  readonly legal: boolean;
  readonly violations: readonly string[];
  readonly derivedScore: number;
  readonly rawScore: number;
  readonly maxCohortLevel: number;
  readonly maxFollowersByLevel: readonly [number, number, number, number, number, number];
  readonly original_book_verified: false;
}

/**
 * Evaluate Leadership feat eligibility, derived score, cohort cap, and follower caps.
 *
 * Strictly derives `score = characterLevel + chaMod + clampedModifiers` (no arbitrary
 * score override accepted!). Requires `characterLevel >= 7` and `hasLeadershipFeat === true`.
 */
export function evaluateLeadership(input: LeadershipInput): LeadershipEvaluation {
  const violations: string[] = [];
  const charLevel = Math.max(0, toFiniteInt(input.characterLevel, 0));
  const chaMod = toFiniteInt(input.chaMod, 0);
  const rawMods = toFiniteInt(input.modifiers ?? 0, 0);

  if (rawMods > MAX_LEADERSHIP_MODIFIER_BONUS) {
    violations.push(`leadership_modifier_exceeds_cap:${rawMods}>${MAX_LEADERSHIP_MODIFIER_BONUS}`);
  }
  const boundedMods = Math.min(MAX_LEADERSHIP_MODIFIER_BONUS, rawMods);

  const rawScore = charLevel + chaMod + rawMods;
  const derivedScore = Math.max(0, charLevel + chaMod + boundedMods);

  const eligible = input.hasLeadershipFeat && charLevel >= 7;
  if (!input.hasLeadershipFeat) {
    violations.push("missing_leadership_feat");
  }
  if (charLevel < 7) {
    violations.push(`leadership_requires_level_7:${charLevel}<7`);
  }

  const maxCohortLevel = eligible
    ? Math.min(charLevel - 2, getLeadershipTableCohortLevel(derivedScore))
    : 0;
  const maxFollowersByLevel: readonly [number, number, number, number, number, number] = eligible
    ? getLeadershipTableFollowers(derivedScore)
    : [0, 0, 0, 0, 0, 0];

  if (input.claimedCohortLevel !== undefined) {
    const claimed = toFiniteInt(input.claimedCohortLevel, 0);
    if (claimed < 0) {
      violations.push(`negative_cohort_level:${claimed}`);
    } else if (claimed > maxCohortLevel) {
      violations.push(`cohort_level_exceeds_cap:${claimed}>${maxCohortLevel}`);
    }
  }

  if (input.claimedFollowers !== undefined) {
    for (let i = 0; i < 6; i++) {
      const claimed = toFiniteInt(input.claimedFollowers[i] ?? 0, 0);
      const cap = maxFollowersByLevel[i] ?? 0;
      if (claimed < 0) {
        violations.push(`negative_follower_count_tier_${i + 1}:${claimed}`);
      } else if (claimed > cap) {
        violations.push(`followers_tier_${i + 1}_exceed_cap:${claimed}>${cap}`);
      }
    }
  }

  return {
    eligible,
    legal: eligible && violations.length === 0,
    violations,
    derivedScore,
    rawScore,
    maxCohortLevel,
    maxFollowersByLevel,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  5. Spiritualist Phantom (OA pp. 72-76)                                    */
/* -------------------------------------------------------------------------- */

export type PhantomManifestationMode = "harbored" | "ectoplasmic" | "incorporeal";

export type PhantomEmotionalFocus =
  | "anger"
  | "dedication"
  | "despair"
  | "fear"
  | "hatred"
  | "jealousy"
  | "zeal"
  | string;

export interface SpiritualistPhantomInput {
  readonly spiritualistLevel: number;
  readonly manifestation: PhantomManifestationMode;
  readonly emotionalFocus?: PhantomEmotionalFocus;
  readonly baseAbilities?: Partial<AbilityBlock>;
  readonly inAntimagicField?: boolean;
  readonly spiritualistUnconscious?: boolean;
  readonly distanceFeetFromSpiritualist?: number;
}

export interface SpiritualistPhantomProfile {
  readonly hasPhantom: boolean;
  readonly spiritualistLevel: number;
  readonly manifestation: PhantomManifestationMode;
  readonly activeManifestation: boolean;
  readonly suppressedByAntimagicField: boolean;
  readonly hitDice: number;
  readonly baseAttackBonus: number;
  readonly baseSaves: { readonly fort: number; readonly ref: number; readonly will: number };
  readonly naturalArmorBonus: number;
  readonly deflectionAcBonus: number;
  readonly strDexBonus: number;
  readonly slamDamageDie: string;
  readonly drSlashing: number;
  readonly isIncorporeal: boolean;
  readonly sharedConsciousnessActive: boolean;
  readonly sharedConsciousnessWillBonus: number;
  readonly ethericTetherMaxRangeFeet: number;
  readonly withinEthericTether: boolean;
  readonly original_book_verified: false;
}

/** Exact OA Table 1-13 Phantom Hit Dice indexed by Spiritualist level 0..20. */
const PHANTOM_HD_TABLE: readonly number[] = Object.freeze([
  0,
  2, 2, 3, 3, 4,
  5, 5, 6, 6, 7,
  8, 8, 9, 9, 10,
  11, 11, 12, 12, 15,
]);

/**
 * Evaluates a Spiritualist's Phantom (OA pp. 72-76):
 * - Ectoplasmic form: corporeal, natural armor bonus, slam attacks, DR 5/slashing at L5 (DR 10/slashing at L15).
 * - Incorporeal form: incorporeal subtype, deflection AC = max(1, chaMod), no corporeal natural armor.
 * - Harbored in Spiritualist's consciousness: grants Shared Consciousness (`+4` Will vs mind-affecting).
 * - Antimagic Field suppresses a manifested Phantom (returning it to consciousness / winking out).
 */
export function evaluateSpiritualistPhantom(
  input: SpiritualistPhantomInput,
): SpiritualistPhantomProfile {
  const lvl = Math.max(0, Math.min(20, toFiniteInt(input.spiritualistLevel, 0)));
  const suppressedByAntimagicField = Boolean(input.inAntimagicField);
  if (lvl < 1) {
    return {
      hasPhantom: false,
      spiritualistLevel: 0,
      manifestation: input.manifestation,
      activeManifestation: false,
      suppressedByAntimagicField,
      hitDice: 0,
      baseAttackBonus: 0,
      baseSaves: { fort: 0, ref: 0, will: 0 },
      naturalArmorBonus: 0,
      deflectionAcBonus: 0,
      strDexBonus: 0,
      slamDamageDie: "1d6",
      drSlashing: 0,
      isIncorporeal: false,
      sharedConsciousnessActive: false,
      sharedConsciousnessWillBonus: 0,
      ethericTetherMaxRangeFeet: 0,
      withinEthericTether: true,
      original_book_verified: false,
    };
  }

  const hd = PHANTOM_HD_TABLE[lvl] ?? Math.max(2, Math.floor((lvl * 3) / 4) + 1);
  const bab = Math.floor((hd * 3) / 4);
  const goodSave = 2 + Math.floor(hd / 2);
  const poorSave = Math.floor(hd / 3);
  const strDexBonus = Math.floor(lvl / 2) > 0 ? Math.min(8, Math.floor((lvl + 1) / 3)) : 0;
  const armorBonus = lvl >= 2 ? 2 * Math.floor(lvl / 2) : 0;
  const chaScore = toFiniteInt(input.baseAbilities?.cha ?? 14, 14);
  const chaMod = Math.floor((chaScore - 10) / 2);

  const ethericTetherMaxRangeFeet = 50 + 10 * lvl;
  const dist = Math.max(0, toFiniteInt(input.distanceFeetFromSpiritualist ?? 0, 0));
  const withinEthericTether = dist <= ethericTetherMaxRangeFeet;

  const isHarbored =
    input.manifestation === "harbored"
    || suppressedByAntimagicField
    || Boolean(input.spiritualistUnconscious);
  const activeManifestation = !isHarbored && withinEthericTether;
  const isIncorporeal = activeManifestation && input.manifestation === "incorporeal";
  const isEctoplasmic = activeManifestation && input.manifestation === "ectoplasmic";

  const slamDamageDie =
    lvl >= 19 ? "2d8"
      : lvl >= 15 ? "2d6"
        : lvl >= 11 ? "1d10"
          : lvl >= 7 ? "1d8"
            : "1d6";
  const drSlashing = isEctoplasmic ? (lvl >= 15 ? 10 : lvl >= 5 ? 5 : 0) : 0;

  // Shared Consciousness (OA p. 73): active while harbored inside the Spiritualist's mind (+4 Will vs mind-affecting)
  const sharedConsciousnessActive = input.manifestation === "harbored" && !suppressedByAntimagicField;
  const sharedConsciousnessWillBonus = sharedConsciousnessActive ? 4 : 0;

  return {
    hasPhantom: true,
    spiritualistLevel: lvl,
    manifestation: input.manifestation,
    activeManifestation,
    suppressedByAntimagicField,
    hitDice: hd,
    baseAttackBonus: bab,
    baseSaves: {
      fort: goodSave,
      ref: poorSave,
      will: goodSave,
    },
    naturalArmorBonus: isEctoplasmic ? armorBonus : 0,
    deflectionAcBonus: isIncorporeal ? Math.max(1, chaMod) : 0,
    strDexBonus,
    slamDamageDie,
    drSlashing,
    isIncorporeal,
    sharedConsciousnessActive,
    sharedConsciousnessWillBonus,
    ethericTetherMaxRangeFeet,
    withinEthericTether,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  6. Shadowdancer Shadow Companion (CRB p. 385)                             */
/* -------------------------------------------------------------------------- */

export interface ShadowCompanionInput {
  readonly shadowdancerLevel: number;
  readonly masterMaxHp: number;
  readonly masterBab: number;
  readonly masterBaseSaves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly masterAlignment?: string;
  readonly masterSkillRanksBySkill?: Readonly<Record<string, number>>;
  readonly inAntimagicField?: boolean;
}

export interface ShadowCompanionProfile {
  readonly hasShadowCompanion: boolean;
  readonly active: boolean;
  readonly suppressedByAntimagicField: boolean;
  readonly maxHp: number;
  readonly baseAttackBonus: number;
  readonly saves: { readonly fort: number; readonly ref: number; readonly will: number };
  readonly isUndead: true;
  readonly isIncorporeal: true;
  readonly canCreateSpawn: false;
  readonly strengthDamageDie: "1d6";
  readonly alignment: string;
  readonly effectiveSkillRanksBySkill: Readonly<Record<string, number>>;
  readonly original_book_verified: false;
}

/**
 * Evaluates a Shadowdancer's Shadow Companion (CRB p. 385, unlocked at Shadowdancer L3+):
 * - Incorporeal Undead with 1d6 Str damage touch attack, cannot create spawn.
 * - Uses Shadowdancer's alignment, BAB, base saves, and `floor(masterMaxHp / 2)` HP.
 * - Suppressed inside an Antimagic Field (`Su` summoned shadow companion).
 */
export function evaluateShadowCompanion(
  input: ShadowCompanionInput,
): ShadowCompanionProfile {
  const sdLvl = Math.max(0, toFiniteInt(input.shadowdancerLevel, 0));
  const suppressedByAntimagicField = Boolean(input.inAntimagicField);
  const hasShadowCompanion = sdLvl >= 3;
  const masterHp = Math.max(0, toFiniteInt(input.masterMaxHp, 0));
  const maxHp = hasShadowCompanion ? Math.max(1, Math.floor(masterHp / 2)) : 0;

  const baseOwnSkills: Record<string, number> = { fly: 3, per: 3, ste: 3 };
  const effectiveSkillRanksBySkill: Record<string, number> = { ...baseOwnSkills };
  for (const [k, v] of Object.entries(input.masterSkillRanksBySkill ?? {})) {
    const val = Math.max(0, toFiniteInt(v, 0));
    effectiveSkillRanksBySkill[k] = Math.max(effectiveSkillRanksBySkill[k] ?? 0, val);
  }

  return {
    hasShadowCompanion,
    active: hasShadowCompanion && !suppressedByAntimagicField,
    suppressedByAntimagicField,
    maxHp,
    baseAttackBonus: hasShadowCompanion ? Math.max(0, toFiniteInt(input.masterBab, 0)) : 0,
    saves: hasShadowCompanion
      ? {
          fort: toFiniteInt(input.masterBaseSaves.fort, 0),
          ref: toFiniteInt(input.masterBaseSaves.ref, 0),
          will: toFiniteInt(input.masterBaseSaves.will, 0),
        }
      : { fort: 0, ref: 0, will: 0 },
    isUndead: true,
    isIncorporeal: true,
    canCreateSpawn: false,
    strengthDamageDie: "1d6",
    alignment: input.masterAlignment ?? "N",
    effectiveSkillRanksBySkill,
    original_book_verified: false,
  };
}
