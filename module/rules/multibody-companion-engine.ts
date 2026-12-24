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
/*  1. Animal Companion EDL & CRB Table 3-8 Progression                       */
/* -------------------------------------------------------------------------- */

export type AnimalCompanionProgressionKind = "full" | "ranger_minus_3" | "paladin_mount";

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
    sylvan_sorcerer: "full",
    beast_rider: "full",
    ranger: "ranger_minus_3",
    paladin: "paladin_mount",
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
}

export interface AnimalCompanionInput {
  readonly classLevels: readonly CompanionClassLevelEntry[];
  readonly totalCharacterLevel: number;
  readonly hasBoonCompanion?: boolean;
  readonly companionInt?: number;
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

    const kind = ANIMAL_COMPANION_CLASS_PROGRESSION[canonical];
    if (kind === "full") {
      baseEdl += level;
    } else if (kind === "ranger_minus_3") {
      baseEdl += level >= 4 ? level - 3 : 0;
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

  return {
    hasCompanion: table !== null,
    baseEffectiveDruidLevel: baseEdl,
    boonCompanionBonus,
    effectiveDruidLevel: tableEdl,
    totalCharacterLevel: totalCharLevel,
    table,
    animalFeatsOnly: companionInt < 3,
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

const FAMILIAR_CLASSES: ReadonlySet<string> = new Set([
  "wizard",
  "witch",
  "arcanist",
  "eldritch_guardian",
  "magus",
  "sorcerer",
  "shaman",
  "bloodrager",
  "adept",
]);

export function normalizeFamiliarClass(raw: unknown): string | null {
  const token = toSnakeToken(raw);
  if (!token) return null;
  return FAMILIAR_CLASSES.has(token) ? token : null;
}

export interface FamiliarInput {
  readonly masterClassLevels: readonly CompanionClassLevelEntry[];
  readonly masterMaxHp: number;
  readonly masterBab: number;
  readonly masterSaves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly baseFamiliarBab: number;
  readonly baseFamiliarSaves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly familiarOwnSkillRanks?: number;
  readonly masterSkillRanks?: number;
  readonly withinArmsReach?: boolean;
}

export interface FamiliarProfile {
  readonly hasFamiliar: boolean;
  readonly effectiveMasterLevel: number;
  readonly maxHp: number;
  readonly baseAttackBonus: number;
  readonly saves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly effectiveSkillRanks: number;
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

/**
 * Compute Familiar Bond stats per CRB p. 82 and `MultiBody.lean` (`familiarMaxHp`,
 * `familiarEffectiveSkillRanks`):
 * - HP = `max(1, floor(masterMaxHp / 2))`.
 * - BAB / Fort / Ref / Will / Skill ranks = `max(base, master)` (never summing).
 * - Natural armor `+1..+10`, Int `6..15`, Speak with Master (L5), SR `masterLevel + 5` (L11).
 * - Alertness applies strictly while within arm's reach.
 */
export function computeFamiliarProfile(input: FamiliarInput): FamiliarProfile {
  const unrecognizedClasses: string[] = [];
  const warnings: string[] = [];

  let effLvl = 0;
  for (const entry of input.masterClassLevels) {
    const level = toFiniteInt(entry.level, 0);
    if (level <= 0) {
      if (level < 0) warnings.push(`negative_class_level:${entry.classSlug}:${level}`);
      continue;
    }
    const canonical = normalizeFamiliarClass(entry.classSlug);
    if (!canonical) {
      unrecognizedClasses.push(entry.classSlug);
      warnings.push(`unrecognized_familiar_class:${entry.classSlug}`);
      continue;
    }
    if (canonical === "adept" && level < 2) {
      continue;
    }
    effLvl += level;
  }

  effLvl = Math.min(20, effLvl);
  const masterHp = Math.max(0, toFiniteInt(input.masterMaxHp, 0));
  const maxHp = Math.max(1, Math.floor(masterHp / 2));

  if (effLvl < 1) {
    return {
      hasFamiliar: false,
      effectiveMasterLevel: 0,
      maxHp: 0,
      baseAttackBonus: toFiniteInt(input.baseFamiliarBab, 0),
      saves: {
        fort: toFiniteInt(input.baseFamiliarSaves.fort, 0),
        ref: toFiniteInt(input.baseFamiliarSaves.ref, 0),
        will: toFiniteInt(input.baseFamiliarSaves.will, 0),
      },
      effectiveSkillRanks: Math.max(0, toFiniteInt(input.familiarOwnSkillRanks ?? 0, 0)),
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
  const ownRanks = Math.max(0, toFiniteInt(input.familiarOwnSkillRanks ?? 0, 0));
  const masterRanks = Math.max(0, toFiniteInt(input.masterSkillRanks ?? 0, 0));

  return {
    hasFamiliar: true,
    effectiveMasterLevel: effLvl,
    maxHp,
    baseAttackBonus: Math.max(toFiniteInt(input.baseFamiliarBab, 0), toFiniteInt(input.masterBab, 0)),
    saves: {
      fort: Math.max(
        toFiniteInt(input.baseFamiliarSaves.fort, 0),
        toFiniteInt(input.masterSaves.fort, 0),
      ),
      ref: Math.max(
        toFiniteInt(input.baseFamiliarSaves.ref, 0),
        toFiniteInt(input.masterSaves.ref, 0),
      ),
      will: Math.max(
        toFiniteInt(input.baseFamiliarSaves.will, 0),
        toFiniteInt(input.masterSaves.will, 0),
      ),
    },
    effectiveSkillRanks: Math.max(ownRanks, masterRanks),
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
  readonly claimedPermanentHp?: number;
  readonly claimedTempHp?: number;
  readonly wearsPhysicalArmorWhileFused: boolean;
  readonly claimedArmorAcBonus?: number;
  readonly claimedStandardActionsPerRound?: number;
  readonly claimedMoveActionsPerRound?: number;
  readonly claimedSwiftActionsPerRound?: number;
  readonly healingAttemptKind?: "none" | "cure_spell" | "rejuvenate_eidolon" | "life_link";
}

export interface SynthesistFusedState {
  readonly legal: boolean;
  readonly violations: readonly string[];
  readonly fusedAbilities: AbilityBlock;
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

  const fusedAbilities: AbilityBlock = {
    str: toFiniteInt(input.eidolonAbilities.str, 10),
    dex: toFiniteInt(input.eidolonAbilities.dex, 10),
    con: toFiniteInt(input.eidolonAbilities.con, 10),
    int: toFiniteInt(input.summonerAbilities.int, 10),
    wis: toFiniteInt(input.summonerAbilities.wis, 10),
    cha: toFiniteInt(input.summonerAbilities.cha, 10),
  };

  const permanentHpPool = Math.max(0, toFiniteInt(input.summonerMaxHp, 0));
  const tempHpPool = Math.max(0, toFiniteInt(input.eidolonMaxHp, 0));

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

  return {
    legal: violations.length === 0,
    violations,
    fusedAbilities,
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
