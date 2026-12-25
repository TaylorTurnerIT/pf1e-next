/**
 * PF1e-Next Pure-TypeScript Knowledge Check & Creature Identification Engine
 * (`module/engine/knowledge-engine.ts`).
 *
 * Zero Foundry VTT globals — compiles under strict `tsconfig.next.json` and runs
 * headlessly in Vitest.
 *
 * Integrates canonical tables and Zero-Leak 4-tier tactical disclosure ordering
 * from `pf1e-algebraic-engine` (`engine/types.py`, `engine/belief.py`) with full
 * Paizo 1PP PF1e RAW rules plus flexible arbitrary-skill selection (e.g.,
 * `Profession (sailor)`, Unchained `Lore`, `Craft`, `Survival`, `Spellcraft`).
 *
 * Provenance: `original_book_verified: false` until verified directly against
 * physical Paizo sourcebooks.
 */

import {
  canonicalizeSourceTag,
  resolveBonusLedger,
  type BonusLedgerEntry,
  type BonusResolution,
} from "./bonus-ledger";
import { DEFAULT_PROVENANCE, type AbilityKey, type PF1BonusType } from "./types";

/* -------------------------------------------------------------------------- */
/*  Canonical PF1e Knowledge & Creature-Type Tables                           */
/* -------------------------------------------------------------------------- */

export type KnowledgeSubSkillKey =
  | "arcana"
  | "dungeoneering"
  | "engineering"
  | "geography"
  | "history"
  | "local"
  | "nature"
  | "nobility"
  | "planes"
  | "religion";

export type CreatureKnowledgeSubSkillKey =
  | "arcana"
  | "dungeoneering"
  | "local"
  | "nature"
  | "planes"
  | "religion";

export type ConsolidatedKnowledgeSkillKey =
  | "nature"
  | "religion"
  | "society"
  | "spellcraft";

export type MonsterRarity = "common" | "standard" | "rare";

export type KnowledgeRulesMode = "paizo_1pp" | "pf2e_progressive";

export type KnowledgeCheckMode = "identify-creature" | "general-question";

export type PlayerKnowledgeTopicId =
  | "immunities_vulnerabilities"
  | "resistances_regeneration"
  | "dr_special_defenses"
  | "spell_resistance"
  | "saves"
  | "special_attacks"
  | "movement_reach"
  | "armor_class"
  | "creature_type";

export interface PlayerKnowledgeTopicMeta {
  readonly id: PlayerKnowledgeTopicId;
  readonly label: string;
  readonly shortLabel: string;
  readonly factIds: readonly string[];
  readonly factIdPrefixes?: readonly string[];
  readonly absentFactLabel?: string;
  readonly absentFactText?: string;
}

/**
 * Universal, spoiler-free tactical questions a player can select when recalling
 * knowledge. Identical for every creature so choosing topics never leaks secret stats.
 */
export const PLAYER_KNOWLEDGE_TOPICS: readonly PlayerKnowledgeTopicMeta[] = Object.freeze([
  Object.freeze({
    id: "immunities_vulnerabilities",
    label: "Immunities & Vulnerabilities",
    shortLabel: "Immunities / Vuln",
    factIds: Object.freeze(["defenses:immunities", "defenses:vulnerabilities"]),
    absentFactLabel: "Immunities & Vulnerabilities",
    absentFactText: "No unusual immunities or elemental vulnerabilities.",
  }),
  Object.freeze({
    id: "resistances_regeneration",
    label: "Energy Resistances & Regeneration",
    shortLabel: "Resist / Regen",
    factIds: Object.freeze(["defenses:energy_resistance", "defenses:regeneration", "defenses:fast_healing"]),
    absentFactLabel: "Resistances & Regeneration",
    absentFactText: "No known energy resistances, regeneration, or fast healing.",
  }),
  Object.freeze({
    id: "dr_special_defenses",
    label: "Damage Reduction & Special Defenses",
    shortLabel: "DR / Defenses",
    factIds: Object.freeze(["defenses:dr", "defenses:special_traits"]),
    absentFactLabel: "Damage Reduction",
    absentFactText: "No Damage Reduction or special defensive traits.",
  }),
  Object.freeze({
    id: "spell_resistance",
    label: "Spell Resistance",
    shortLabel: "Spell Resistance",
    factIds: Object.freeze(["defenses:sr"]),
    absentFactLabel: "Spell Resistance",
    absentFactText: "Does not possess Spell Resistance.",
  }),
  Object.freeze({
    id: "saves",
    label: "Weakest & Strongest Saves",
    shortLabel: "Saves",
    factIds: Object.freeze(["saves:profile", "saves:exact"]),
  }),
  Object.freeze({
    id: "special_attacks",
    label: "Special Attacks & Abilities",
    shortLabel: "Special Attacks",
    factIds: Object.freeze([]),
    factIdPrefixes: Object.freeze(["offense:ability:"]),
    absentFactLabel: "Special Attacks",
    absentFactText: "No notable special attacks beyond standard physical strikes.",
  }),
  Object.freeze({
    id: "movement_reach",
    label: "Movement, Flight & Reach",
    shortLabel: "Speed / Reach",
    factIds: Object.freeze(["offense:movement_reach"]),
  }),
  Object.freeze({
    id: "armor_class",
    label: "Armor Class & Touch AC",
    shortLabel: "AC / Touch",
    factIds: Object.freeze(["defenses:ac"]),
  }),
  Object.freeze({
    id: "creature_type",
    label: "Creature Type & Subtypes",
    shortLabel: "Type / Subtypes",
    factIds: Object.freeze(["identity:type"]),
  }),
]);

/**
 * PF2e-style progressive DC escalation steps by number of prior successes:
 * Attempt 1 (+0), Attempt 2 (+2), Attempt 3 (+5), Attempt 4 (+10), then +5 per further success.
 */
export const PROGRESSIVE_RECALL_DC_STEPS: readonly number[] = Object.freeze([0, 2, 5, 10]);

export function computeProgressiveRecallDcAdjustment(priorSuccessCount: number): number {
  const count = Math.max(0, Math.trunc(priorSuccessCount));
  if (count < PROGRESSIVE_RECALL_DC_STEPS.length) {
    return PROGRESSIVE_RECALL_DC_STEPS[count]!;
  }
  return 10 + (count - 3) * 5;
}

export type KnowledgeTakeMode = "roll" | "take10" | "take20";

export type KnowledgeSkillSelectionSource = "raw" | "consolidated" | "alternate";

export type MonsterFactTier = 0 | 1 | 2 | 3 | 4;

export type MonsterFactCategory =
  | "identity"
  | "defenses_critical"
  | "defenses_physical"
  | "saves"
  | "offense_mobility"
  | "custom";

export interface KnowledgeSubSkillMeta {
  readonly key: KnowledgeSubSkillKey;
  readonly skillId: `knowledge.${KnowledgeSubSkillKey}`;
  readonly legacyId: string;
  readonly label: string;
  readonly consolidatedSkillId: ConsolidatedKnowledgeSkillKey;
}

export const KNOWLEDGE_SUBSKILLS: Readonly<Record<KnowledgeSubSkillKey, KnowledgeSubSkillMeta>> =
  Object.freeze({
    arcana: Object.freeze({
      key: "arcana",
      skillId: "knowledge.arcana",
      legacyId: "kar",
      label: "Knowledge (arcana)",
      consolidatedSkillId: "spellcraft",
    }),
    dungeoneering: Object.freeze({
      key: "dungeoneering",
      skillId: "knowledge.dungeoneering",
      legacyId: "kdu",
      label: "Knowledge (dungeoneering)",
      consolidatedSkillId: "nature",
    }),
    engineering: Object.freeze({
      key: "engineering",
      skillId: "knowledge.engineering",
      legacyId: "ken",
      label: "Knowledge (engineering)",
      consolidatedSkillId: "society",
    }),
    geography: Object.freeze({
      key: "geography",
      skillId: "knowledge.geography",
      legacyId: "kge",
      label: "Knowledge (geography)",
      consolidatedSkillId: "nature",
    }),
    history: Object.freeze({
      key: "history",
      skillId: "knowledge.history",
      legacyId: "khi",
      label: "Knowledge (history)",
      consolidatedSkillId: "society",
    }),
    local: Object.freeze({
      key: "local",
      skillId: "knowledge.local",
      legacyId: "klo",
      label: "Knowledge (local)",
      consolidatedSkillId: "society",
    }),
    nature: Object.freeze({
      key: "nature",
      skillId: "knowledge.nature",
      legacyId: "kna",
      label: "Knowledge (nature)",
      consolidatedSkillId: "nature",
    }),
    nobility: Object.freeze({
      key: "nobility",
      skillId: "knowledge.nobility",
      legacyId: "kno",
      label: "Knowledge (nobility)",
      consolidatedSkillId: "society",
    }),
    planes: Object.freeze({
      key: "planes",
      skillId: "knowledge.planes",
      legacyId: "kpl",
      label: "Knowledge (planes)",
      consolidatedSkillId: "religion",
    }),
    religion: Object.freeze({
      key: "religion",
      skillId: "knowledge.religion",
      legacyId: "kre",
      label: "Knowledge (religion)",
      consolidatedSkillId: "religion",
    }),
  });

export const LEGACY_KNOWLEDGE_ID_TO_KEY: Readonly<Record<string, KnowledgeSubSkillKey>> =
  Object.freeze({
    kar: "arcana",
    kdu: "dungeoneering",
    ken: "engineering",
    kge: "geography",
    khi: "history",
    klo: "local",
    kna: "nature",
    kno: "nobility",
    kpl: "planes",
    kre: "religion",
  });

/**
 * Canonical 13-type PF1e Creature Type -> Knowledge sub-skill mapping,
 * aligned with `pf1e-algebraic-engine/engine/types.py` (`TYPE_KNOWLEDGE_SKILL`)
 * and `module/config.mjs` (`creatureTypes`).
 */
export const CREATURE_TYPE_TO_KNOWLEDGE: Readonly<Record<string, CreatureKnowledgeSubSkillKey>> =
  Object.freeze({
    aberration: "dungeoneering",
    animal: "nature",
    construct: "arcana",
    dragon: "arcana",
    fey: "nature",
    humanoid: "local",
    "magical beast": "arcana",
    "monstrous humanoid": "nature",
    ooze: "dungeoneering",
    outsider: "planes",
    plant: "nature",
    undead: "religion",
    vermin: "nature",
  });

/**
 * Intrinsic creature-type immunities ported from `pf1e-algebraic-engine/engine/types.py`
 * (`_INTRINSIC_CTYPE_IMMUNITIES`).
 */
export const INTRINSIC_CREATURE_TYPE_IMMUNITIES: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    undead: Object.freeze([
      "mind-affecting",
      "bleed",
      "death effects",
      "disease",
      "paralysis",
      "poison",
      "sleep",
      "stun",
      "nonlethal damage",
      "energy drain",
      "ability drain",
      "fatigue",
      "exhaustion",
    ]),
    construct: Object.freeze([
      "mind-affecting",
      "bleed",
      "death effects",
      "disease",
      "paralysis",
      "poison",
      "sleep",
      "stun",
      "nonlethal damage",
      "energy drain",
      "ability damage",
      "ability drain",
      "fatigue",
      "exhaustion",
    ]),
    ooze: Object.freeze([
      "mind-affecting",
      "paralysis",
      "poison",
      "polymorph",
      "sleep",
      "stun",
      "gaze attacks",
      "critical hits",
      "precision damage",
      "flanking",
    ]),
    plant: Object.freeze([
      "mind-affecting",
      "paralysis",
      "poison",
      "polymorph",
      "sleep",
      "stun",
    ]),
    vermin: Object.freeze(["mind-affecting"]),
  });

export const MONSTER_RARITY_BASE_DC: Readonly<Record<MonsterRarity, number>> = Object.freeze({
  common: 5,
  standard: 10,
  rare: 15,
});

export const GENERAL_KNOWLEDGE_DC_PRESETS: Readonly<Record<string, { readonly label: string; readonly dc: number }>> =
  Object.freeze({
    easy: Object.freeze({ label: "Easy Question", dc: 10 }),
    basic: Object.freeze({ label: "Basic Question", dc: 15 }),
    tough: Object.freeze({ label: "Tough Question", dc: 20 }),
    veryTough: Object.freeze({ label: "Very Tough Question", dc: 25 }),
    obscure: Object.freeze({ label: "Obscure / Legendary Lore", dc: 30 }),
  });

/* -------------------------------------------------------------------------- */
/*  Deterministic Injectable RNG                                              */
/* -------------------------------------------------------------------------- */

export interface KnowledgeRollRng {
  /** Returns an integer in [1, sides]. */
  rollDie(sides: number): number;
}

export type KnowledgeRollRngInput = KnowledgeRollRng | (() => number);

export function createKnowledgeSequenceRng(rolls: readonly number[]): KnowledgeRollRng {
  let idx = 0;
  return {
    rollDie(sides: number): number {
      if (idx >= rolls.length) {
        throw new Error(
          `Knowledge RNG sequence exhausted after ${rolls.length} roll(s) (requested d${sides}).`,
        );
      }
      const val = Math.trunc(rolls[idx]!);
      idx += 1;
      if (val < 1 || val > sides) {
        throw new Error(`Rolled value ${val} is out of bounds for d${sides}.`);
      }
      return val;
    },
  };
}

function normalizeRng(rng?: KnowledgeRollRngInput): KnowledgeRollRng {
  if (!rng) {
    return {
      rollDie(sides: number): number {
        return Math.floor(Math.random() * sides) + 1;
      },
    };
  }
  if (typeof rng === "function") {
    return {
      rollDie(sides: number): number {
        const u = Math.max(0, Math.min(0.999999999999, rng()));
        return Math.floor(u * sides) + 1;
      },
    };
  }
  return rng;
}

/* -------------------------------------------------------------------------- */
/*  Input & Output Contracts                                                  */
/* -------------------------------------------------------------------------- */

export interface KnowledgeActorSkillOption {
  readonly id: string;
  readonly label: string;
  readonly fullName: string;
  readonly grouping: string | null;
  readonly rank: number;
  readonly mod: number;
  readonly ability: AbilityKey | null;
  readonly requiresTraining: boolean;
  readonly isKnowledge: boolean;
  readonly isProfession: boolean;
  readonly isLore: boolean;
  /** Canonical source tags already baked into `mod` (guards against double-counting). */
  readonly appliedSourceTags?: readonly string[];
}

export interface FavoredEnemyEntry {
  readonly creatureType: string;
  readonly subtype?: string | null;
  readonly bonus: number;
}

export interface KnowledgeActorCapabilities {
  readonly intMod?: number;
  readonly wisMod?: number;
  readonly chaMod?: number;
  /** True for mindless creatures (Int: —), which cannot make Knowledge checks by PF1e RAW. */
  readonly isMindless?: boolean;
  /** Bard / Skald Bardic Knowledge: +max(1, floor(lvl/2)) & untrained Knowledge allowed. */
  readonly hasBardicKnowledge?: boolean;
  readonly bardicKnowledgeLevel?: number;
  /** Bard (L5+) / Skald (L7+) Lore Master: Take 10 on trained Knowledge in combat; Take 20 1-3/day. */
  readonly hasLoreMaster?: boolean;
  readonly loreMasterUsesRemaining?: number;
  /** Inquisitor Monster Lore: +Wis untyped on Identify Creature checks. */
  readonly hasMonsterLore?: boolean;
  readonly hasImprovedMonsterLore?: boolean;
  readonly inquisitorLevel?: number;
  /** Breadth of Experience feat: +2 Knowledge & Profession, and untrained allowed on both. */
  readonly hasBreadthOfExperience?: boolean;
  /** Dilettante feat: untrained Knowledge up to DC 15; +2 when 1-5 ranks in skill. */
  readonly hasDilettante?: boolean;
  /** Investigator / Amateur Investigator Inspiration on trained Knowledge skills. */
  readonly hasInspiration?: boolean;
  readonly inspirationDieSides?: number;
  readonly inspirationUsesRemaining?: number;
  readonly inspirationFreeOnKnowledge?: boolean;
  /** Investigator Eidetic Recollection talent: Take 10 trained in combat; Take 20 for 2 uses. */
  readonly hasEideticRecollection?: boolean;
  /** Kirin Style feat: swift action DC 15 + CR for combat buff. */
  readonly hasKirinStyle?: boolean;
  /** Know Weakness bardic performance / feat reminder. */
  readonly hasKnowWeakness?: boolean;
  /** Ranger Favored Enemy entries. */
  readonly favoredEnemies?: readonly FavoredEnemyEntry[];
  /** Slayer / Sanctified Slayer active Studied Target bonus against this target. */
  readonly studiedTargetBonus?: number;
}

export interface KnowledgeRetryRecord {
  readonly actorId: string;
  readonly targetKey: string;
  readonly lastModifier: number;
  readonly passed: boolean;
  readonly factsUnlocked: number;
  /** Number of successful attempts recorded against this target (used by PF2e progressive mode). */
  readonly successCount?: number;
  /** True once an attempt failed (locks retries in PF2e progressive mode until modifier/library/override). */
  readonly failed?: boolean;
  readonly timestamp?: number;
}

export interface KnowledgeAidHelperInput {
  readonly actorId: string;
  readonly actorName: string;
  readonly skill: KnowledgeActorSkillOption | null;
  readonly capabilities?: KnowledgeActorCapabilities;
  /** Bonus granted on DC 10 Aid Another success (default +2; e.g., +3/+4 with Helpful trait). */
  readonly aidBonus?: number;
}

export interface KnowledgeAidHelperResult {
  readonly actorId: string;
  readonly actorName: string;
  readonly eligible: boolean;
  readonly ineligibilityReason: string | null;
  readonly d20: number | null;
  readonly modifier: number;
  readonly total: number | null;
  readonly succeeded: boolean;
  readonly bonusGranted: number;
}

export interface KnowledgeGmOverrides {
  /** Allows attempting a trained-only or DC > 10 untrained check by GM fiat. */
  readonly allowUntrained?: boolean;
  /** Allows retrying an already-attempted creature/topic by GM fiat. */
  readonly allowRetry?: boolean;
  /** Allows Take 10 even while in combat/distracted. */
  readonly allowTake10?: boolean;
  /** Allows Take 20 even without Lore Master / Eidetic Recollection. */
  readonly allowTake20?: boolean;
}

export interface KnowledgeTargetProfile {
  readonly targetId?: string | null;
  readonly speciesKey: string;
  readonly name: string;
  readonly cr: number;
  readonly creatureTypes: readonly string[];
  readonly creatureSubtypes?: readonly string[];
  readonly rarity?: MonsterRarity;
}

export interface CanonicalCreatureKnowledgeRouting {
  readonly primaryCreatureType: string | null;
  readonly subSkillKey: CreatureKnowledgeSubSkillKey;
  readonly canonicalSkillId: `knowledge.${CreatureKnowledgeSubSkillKey}`;
  readonly legacySkillId: string;
  readonly consolidatedSkillId: ConsolidatedKnowledgeSkillKey;
  readonly effectiveSkillId: string;
  readonly label: string;
  readonly secondaryOptions: ReadonlyArray<{
    readonly creatureType: string;
    readonly subSkillKey: CreatureKnowledgeSubSkillKey;
    readonly skillId: `knowledge.${CreatureKnowledgeSubSkillKey}`;
    readonly label: string;
  }>;
}

export interface MonsterIdentificationDcResult {
  readonly dc: number;
  readonly baseDc: number;
  readonly crContribution: number;
  readonly progressiveAdjustment: number;
  readonly attemptNumber: number;
  readonly gmModifier: number;
  readonly rarity: MonsterRarity;
  readonly kirinStyle: boolean;
  readonly isManualDc: boolean;
  readonly formulaLabel: string;
}

export type KnowledgeEligibilityBlockReason =
  | "mindless-creature"
  | "untrained-dc-exceeds-10"
  | "trained-only-skill"
  | "retry-blocked"
  | "take10-blocked-in-combat"
  | "take20-blocked-no-retries";

export interface KnowledgeResourceDebit {
  readonly resource: "lore_master" | "inspiration";
  readonly amount: number;
  readonly label: string;
}

export interface KnowledgeEligibilityResult {
  readonly eligible: boolean;
  readonly blockReasons: readonly KnowledgeEligibilityBlockReason[];
  readonly blockMessages: readonly string[];
  readonly untrainedBypassSource: string | null;
  readonly take10Allowed: boolean;
  readonly take10Reason: string | null;
  readonly take20Allowed: boolean;
  readonly take20Reason: string | null;
  readonly resourceDebit: KnowledgeResourceDebit | null;
  readonly retryBlocked: boolean;
  readonly retryReason: string | null;
}

export interface ResolveKnowledgeCheckInput {
  readonly mode: KnowledgeCheckMode;
  readonly rulesMode?: KnowledgeRulesMode;
  readonly actorId: string;
  readonly actorName: string;
  readonly selectedSkill: KnowledgeActorSkillOption;
  readonly capabilities?: KnowledgeActorCapabilities;
  /** Target NPC profile (required for `identify-creature` mode). */
  readonly target?: KnowledgeTargetProfile | null;
  /** Explicit DC (for `general-question` mode or manual DC override on creature ID). */
  readonly manualDc?: number | null;
  readonly rarity?: MonsterRarity;
  readonly gmDcModifier?: number;
  readonly consolidatedSkills?: boolean;
  readonly takeMode?: KnowledgeTakeMode;
  readonly inCombat?: boolean;
  readonly useLibrary?: boolean;
  readonly libraryBonus?: number;
  readonly useInspiration?: boolean;
  readonly useKirinStyle?: boolean;
  /** Pathfinder Unchained partial-relatedness -5 penalty for adjacent Lore/Profession skills. */
  readonly applyPartialRelatednessPenalty?: boolean;
  /** Arbitrary GM situational modifier (e.g., +2 circumstance or -2 penalty). */
  readonly situationalModifier?: number;
  readonly situationalLabel?: string;
  readonly situationalBonusType?: PF1BonusType;
  readonly aidHelpers?: readonly KnowledgeAidHelperInput[];
  readonly priorAttempt?: KnowledgeRetryRecord | null;
  readonly gmOverrides?: KnowledgeGmOverrides;
  readonly rng?: KnowledgeRollRngInput;
}

export interface KnowledgeCheckResult {
  readonly mode: KnowledgeCheckMode;
  readonly rulesMode: KnowledgeRulesMode;
  readonly attemptNumber: number;
  readonly progressiveDcAdjustment: number;
  readonly actorId: string;
  readonly actorName: string;
  readonly targetSpeciesKey: string | null;
  readonly targetName: string | null;
  readonly canonicalSkillId: string | null;
  readonly canonicalSkillLabel: string | null;
  readonly selectedSkillId: string;
  readonly selectedSkillLabel: string;
  readonly skillSource: KnowledgeSkillSelectionSource;
  readonly partialPenaltyApplied: boolean;
  readonly trained: boolean;
  readonly rank: number;
  readonly dc: number;
  readonly dcFormulaLabel: string;
  readonly rarity: MonsterRarity | null;
  readonly kirinStyle: boolean;
  readonly takeMode: KnowledgeTakeMode;
  readonly eligibility: KnowledgeEligibilityResult;
  readonly baseSkillMod: number;
  readonly situationalDelta: number;
  readonly effectiveModifier: number;
  readonly ledger: BonusResolution;
  readonly d20: number | null;
  readonly inspirationRoll: number | null;
  readonly inspirationDieSides: number | null;
  readonly total: number | null;
  readonly margin: number | null;
  readonly passed: boolean;
  readonly factsUnlocked: number;
  readonly aidResults: readonly KnowledgeAidHelperResult[];
  readonly resourceDebit: KnowledgeResourceDebit | null;
  readonly notes: readonly string[];
  readonly original_book_verified: false;
}

/* -------------------------------------------------------------------------- */
/*  Normalization & Routing Helpers                                           */
/* -------------------------------------------------------------------------- */

/**
 * Normalizes PF1e creature types from both Foundry camelCase (`"magicalBeast"`,
 * `"monstrousHumanoid"`) and Bestiary strings (`"outsider (evil, demon)"`).
 */
export function normalizeCreatureType(raw: string | null | undefined): string {
  const cleaned = String(raw ?? "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split("(", 1)[0]!
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  if (cleaned === "magicalbeast") return "magical beast";
  if (cleaned === "monstroushumanoid") return "monstrous humanoid";
  return cleaned;
}

/**
 * Extracts canonical Knowledge sub-skill key from a skill ID such as
 * `"knowledge.arcana"`, `"kar"`, `"knowledge_arcana"`, or `"knowledge.subSkills.arcana"`.
 */
export function parseKnowledgeSubSkillKey(skillId: string | null | undefined): KnowledgeSubSkillKey | null {
  const raw = String(skillId ?? "").trim().toLowerCase();
  if (!raw) return null;
  if (raw in LEGACY_KNOWLEDGE_ID_TO_KEY) {
    return LEGACY_KNOWLEDGE_ID_TO_KEY[raw]!;
  }
  const stripped = raw
    .replace(/^skill:/, "")
    .replace(/^knowledge\.subskills\./, "knowledge.")
    .replace(/^knowledge_/, "knowledge.");
  if (stripped.startsWith("knowledge.")) {
    const sub = stripped.slice("knowledge.".length);
    if (sub in KNOWLEDGE_SUBSKILLS) {
      return sub as KnowledgeSubSkillKey;
    }
  }
  if (stripped in KNOWLEDGE_SUBSKILLS) {
    return stripped as KnowledgeSubSkillKey;
  }
  return null;
}

/**
 * Routes one or more PF1e creature types to the canonical RAW Knowledge sub-skill
 * (or consolidated skill equivalent when Unchained Consolidated Skills are enabled).
 */
export function resolveCanonicalCreatureKnowledgeSkill(
  creatureTypes: readonly string[],
  options: { readonly consolidated?: boolean } = {},
): CanonicalCreatureKnowledgeRouting {
  const normalizedList: string[] = [];
  for (const raw of creatureTypes) {
    const norm = normalizeCreatureType(raw);
    if (norm && !normalizedList.includes(norm)) {
      normalizedList.push(norm);
    }
  }

  let primaryType: string | null = null;
  let primarySubKey: CreatureKnowledgeSubSkillKey = "arcana";
  const secondaryOptions: Array<{
    readonly creatureType: string;
    readonly subSkillKey: CreatureKnowledgeSubSkillKey;
    readonly skillId: `knowledge.${CreatureKnowledgeSubSkillKey}`;
    readonly label: string;
  }> = [];

  for (const ct of normalizedList) {
    const mapped = CREATURE_TYPE_TO_KNOWLEDGE[ct];
    if (!mapped) continue;
    if (primaryType === null) {
      primaryType = ct;
      primarySubKey = mapped;
    } else if (mapped !== primarySubKey && !secondaryOptions.some((s) => s.subSkillKey === mapped)) {
      const meta = KNOWLEDGE_SUBSKILLS[mapped];
      secondaryOptions.push({
        creatureType: ct,
        subSkillKey: mapped,
        skillId: meta.skillId as `knowledge.${CreatureKnowledgeSubSkillKey}`,
        label: meta.label,
      });
    }
  }

  const meta = KNOWLEDGE_SUBSKILLS[primarySubKey];
  const consolidated = Boolean(options.consolidated);
  const effectiveSkillId = consolidated ? meta.consolidatedSkillId : meta.skillId;
  const label = consolidated
    ? `${meta.consolidatedSkillId[0]!.toUpperCase()}${meta.consolidatedSkillId.slice(1)} (${meta.label})`
    : meta.label;

  return {
    primaryCreatureType: primaryType,
    subSkillKey: primarySubKey,
    canonicalSkillId: meta.skillId as `knowledge.${CreatureKnowledgeSubSkillKey}`,
    legacySkillId: meta.legacyId,
    consolidatedSkillId: meta.consolidatedSkillId,
    effectiveSkillId,
    label,
    secondaryOptions,
  };
}

/**
 * Computes exact PF1e RAW monster identification DC:
 * - Common: `floor(5 + CR)`
 * - Standard: `floor(10 + CR)`
 * - Rare: `floor(15 + CR)`
 * - Kirin Style: `floor(15 + CR)`
 *
 * Fractional CRs (1/8, 1/6, 1/4, 1/3, 1/2) round down per CRB general rounding rules,
 * so a CR 1/2 standard creature has DC 10 (allowing untrained Knowledge checks).
 */
export function computeMonsterIdentificationDc(params: {
  readonly cr: number;
  readonly rarity?: MonsterRarity;
  readonly kirinStyle?: boolean;
  readonly gmModifier?: number;
  readonly manualDc?: number | null;
  readonly progressiveSuccessCount?: number;
}): MonsterIdentificationDcResult {
  const rarity: MonsterRarity = params.rarity ?? "standard";
  const kirinStyle = Boolean(params.kirinStyle);
  const gmModifier = Number.isFinite(params.gmModifier) ? Math.trunc(params.gmModifier!) : 0;
  const cr = Number.isFinite(params.cr) ? Math.max(0, params.cr) : 0;
  const priorSuccesses = Math.max(0, Math.trunc(params.progressiveSuccessCount ?? 0));
  const progressiveAdjustment = computeProgressiveRecallDcAdjustment(priorSuccesses);
  const attemptNumber = priorSuccesses + 1;

  if (params.manualDc !== undefined && params.manualDc !== null && Number.isFinite(params.manualDc)) {
    const manual = Math.max(0, Math.trunc(params.manualDc));
    return {
      dc: manual,
      baseDc: manual,
      crContribution: 0,
      progressiveAdjustment: 0,
      attemptNumber,
      gmModifier: 0,
      rarity,
      kirinStyle,
      isManualDc: true,
      formulaLabel: `Manual DC ${manual}`,
    };
  }

  const baseDc = kirinStyle ? 15 : MONSTER_RARITY_BASE_DC[rarity];
  const crContribution = Math.floor(cr);
  const dc = Math.max(5, baseDc + crContribution + progressiveAdjustment + gmModifier);

  const rarityTag = kirinStyle
    ? "Kirin Style"
    : rarity === "common"
      ? "Common"
      : rarity === "rare"
        ? "Rare"
        : "Standard";
  const crText = cr > 0 && cr < 1 ? `${cr} (floored to 0)` : String(crContribution);
  const progText = progressiveAdjustment > 0 ? ` + ${progressiveAdjustment} (Attempt #${attemptNumber})` : "";
  const modText = gmModifier !== 0 ? ` ${gmModifier > 0 ? "+" : "-"} ${Math.abs(gmModifier)} GM` : "";

  return {
    dc,
    baseDc,
    crContribution,
    progressiveAdjustment,
    attemptNumber,
    gmModifier,
    rarity,
    kirinStyle,
    isManualDc: false,
    formulaLabel: `${rarityTag}: ${baseDc} + CR ${crText}${progText}${modText} = DC ${dc}`,
  };
}

/**
 * Computes PF1e pieces of useful information recalled:
 * 1 on success, plus 1 for every 5 points by which the check exceeds the DC.
 */
export function computeKnowledgeFactsUnlocked(total: number, dc: number, passed: boolean): number {
  if (!passed || total < dc) return 0;
  return 1 + Math.floor((total - dc) / 5);
}

/* -------------------------------------------------------------------------- */
/*  Bonus Ledger & Eligibility Evaluation                                     */
/* -------------------------------------------------------------------------- */

function hasAppliedTag(skill: KnowledgeActorSkillOption, tag: string): boolean {
  const canon = canonicalizeSourceTag(tag);
  return (skill.appliedSourceTags ?? []).some((t) => canonicalizeSourceTag(t) === canon);
}

function matchFavoredEnemyBonus(
  favoredEnemies: readonly FavoredEnemyEntry[] | undefined,
  target: KnowledgeTargetProfile | null | undefined,
): { readonly bonus: number; readonly label: string } | null {
  if (!favoredEnemies?.length || !target) return null;
  const targetTypes = new Set(target.creatureTypes.map(normalizeCreatureType).filter(Boolean));
  const targetSubs = new Set((target.creatureSubtypes ?? []).map(normalizeCreatureType).filter(Boolean));

  let best: { readonly bonus: number; readonly label: string } | null = null;
  for (const fe of favoredEnemies) {
    const feType = normalizeCreatureType(fe.creatureType);
    const feSub = fe.subtype ? normalizeCreatureType(fe.subtype) : "";
    if (!feType || !targetTypes.has(feType)) continue;
    if (feSub && !targetSubs.has(feSub)) continue;
    const val = Math.trunc(fe.bonus);
    if (val > 0 && (!best || val > best.bonus)) {
      best = {
        bonus: val,
        label: feSub ? `Favored Enemy (${feType}: ${feSub})` : `Favored Enemy (${feType})`,
      };
    }
  }
  return best;
}

function determineSkillSelectionSource(
  selectedSkill: KnowledgeActorSkillOption,
  routing: CanonicalCreatureKnowledgeRouting | null,
  consolidated: boolean,
): KnowledgeSkillSelectionSource {
  if (!routing) return "raw";
  const selectedSub = parseKnowledgeSubSkillKey(selectedSkill.id);
  if (selectedSub && selectedSub === routing.subSkillKey) {
    return "raw";
  }
  if (consolidated && selectedSkill.id.trim().toLowerCase() === routing.consolidatedSkillId) {
    return "consolidated";
  }
  return "alternate";
}

function resolveUntrainedGate(params: {
  readonly skill: KnowledgeActorSkillOption;
  readonly capabilities: KnowledgeActorCapabilities;
  readonly dc: number;
  readonly useLibrary: boolean;
  readonly gmAllowUntrained: boolean;
}): { readonly allowed: boolean; readonly blockReason: KnowledgeEligibilityBlockReason | null; readonly bypassSource: string | null } {
  const { skill, capabilities, dc, useLibrary, gmAllowUntrained } = params;
  if (skill.rank >= 1) {
    return { allowed: true, blockReason: null, bypassSource: null };
  }

  if (skill.isKnowledge) {
    if (capabilities.hasBardicKnowledge) {
      return { allowed: true, blockReason: null, bypassSource: "Bardic Knowledge" };
    }
    if (capabilities.hasBreadthOfExperience) {
      return { allowed: true, blockReason: null, bypassSource: "Breadth of Experience" };
    }
    if (useLibrary) {
      return { allowed: true, blockReason: null, bypassSource: "Library Research (1d4 hours)" };
    }
    if (capabilities.hasDilettante && dc <= 15) {
      return { allowed: true, blockReason: null, bypassSource: "Dilettante (untrained up to DC 15)" };
    }
    if (dc <= 10) {
      return { allowed: true, blockReason: null, bypassSource: "RAW Untrained Knowledge (DC <= 10)" };
    }
    if (gmAllowUntrained) {
      return { allowed: true, blockReason: null, bypassSource: "GM Override (Allow Untrained)" };
    }
    return { allowed: false, blockReason: "untrained-dc-exceeds-10", bypassSource: null };
  }

  if (!skill.requiresTraining) {
    return { allowed: true, blockReason: null, bypassSource: null };
  }

  if (skill.isProfession && capabilities.hasBreadthOfExperience) {
    return { allowed: true, blockReason: null, bypassSource: "Breadth of Experience" };
  }
  if (gmAllowUntrained) {
    return { allowed: true, blockReason: null, bypassSource: "GM Override (Allow Untrained)" };
  }
  return { allowed: false, blockReason: "trained-only-skill", bypassSource: null };
}

function buildSituationalEntries(params: {
  readonly mode: KnowledgeCheckMode;
  readonly selectedSkill: KnowledgeActorSkillOption;
  readonly capabilities: KnowledgeActorCapabilities;
  readonly target: KnowledgeTargetProfile | null;
  readonly useLibrary: boolean;
  readonly libraryBonus: number;
  readonly applyPartialRelatednessPenalty: boolean;
  readonly situationalModifier: number;
  readonly situationalLabel?: string;
  readonly situationalBonusType?: PF1BonusType;
  readonly totalAidBonus: number;
  readonly aidSuccessCount: number;
}): { readonly entries: BonusLedgerEntry[]; readonly notes: string[] } {
  const {
    mode,
    selectedSkill,
    capabilities,
    target,
    useLibrary,
    libraryBonus,
    applyPartialRelatednessPenalty,
    situationalModifier,
    situationalLabel,
    situationalBonusType,
    totalAidBonus,
    aidSuccessCount,
  } = params;

  const entries: BonusLedgerEntry[] = [];
  const notes: string[] = [];
  const targetKey = "knowledge-check";

  // 1. Bardic Knowledge (only if not already baked into actor skill.mod)
  if (
    selectedSkill.isKnowledge
    && capabilities.hasBardicKnowledge
    && !hasAppliedTag(selectedSkill, "bardic_knowledge")
    && !hasAppliedTag(selectedSkill, "bardic knowledge")
  ) {
    const bkVal = Math.max(1, Math.floor((capabilities.bardicKnowledgeLevel ?? 1) / 2));
    entries.push({
      target: targetKey,
      bonusType: "untyped",
      value: bkVal,
      sourceTag: "bardic_knowledge",
      sourceLabel: "Bardic Knowledge",
    });
  }

  // 2. Breadth of Experience (only if not already baked into skill.mod)
  if (
    (selectedSkill.isKnowledge || selectedSkill.isProfession)
    && capabilities.hasBreadthOfExperience
    && !hasAppliedTag(selectedSkill, "breadth_of_experience")
    && !hasAppliedTag(selectedSkill, "breadth of experience")
  ) {
    entries.push({
      target: targetKey,
      bonusType: "untyped",
      value: 2,
      sourceTag: "breadth_of_experience",
      sourceLabel: "Breadth of Experience",
    });
  }

  // 3. Dilettante (+2 when actor has 1-5 ranks in the Knowledge skill and not already baked in)
  if (
    selectedSkill.isKnowledge
    && capabilities.hasDilettante
    && selectedSkill.rank >= 1
    && selectedSkill.rank <= 5
    && !hasAppliedTag(selectedSkill, "dilettante")
  ) {
    entries.push({
      target: targetKey,
      bonusType: "untyped",
      value: 2,
      sourceTag: "dilettante",
      sourceLabel: "Dilettante",
    });
  }

  // 4. Inquisitor Monster Lore (+Wis untyped on Identify Creature checks; legal alongside Int per June 2013 FAQ)
  if (mode === "identify-creature" && selectedSkill.isKnowledge && capabilities.hasMonsterLore) {
    const wisMod = Math.trunc(capabilities.wisMod ?? 0);
    if (wisMod !== 0) {
      entries.push({
        target: targetKey,
        bonusType: "untyped",
        value: wisMod,
        sourceTag: "monster_lore",
        sourceLabel: "Monster Lore (Wis)",
        abilitySource: "wis",
        abilityDerivation: "untypedAbilityMod",
      });
    }
    if (capabilities.hasImprovedMonsterLore) {
      const impBonus = Math.max(1, Math.floor((capabilities.inquisitorLevel ?? 1) / 2));
      entries.push({
        target: targetKey,
        bonusType: "sacred",
        value: impBonus,
        sourceTag: "improved_monster_lore",
        sourceLabel: "Improved Monster Lore",
      });
    }
  }

  // 5. Ranger Favored Enemy (vs matching creature type/subtype)
  if (mode === "identify-creature" && selectedSkill.isKnowledge) {
    const feMatch = matchFavoredEnemyBonus(capabilities.favoredEnemies, target);
    if (feMatch) {
      entries.push({
        target: targetKey,
        bonusType: "untyped",
        value: feMatch.bonus,
        sourceTag: "favored_enemy",
        sourceLabel: feMatch.label,
      });
    }
  }

  // 6. Slayer / Sanctified Slayer Studied Target
  if (mode === "identify-creature" && selectedSkill.isKnowledge) {
    const stBonus = Math.trunc(capabilities.studiedTargetBonus ?? 0);
    if (stBonus > 0) {
      entries.push({
        target: targetKey,
        bonusType: "untyped",
        value: stBonus,
        sourceTag: "studied_target",
        sourceLabel: "Studied Target",
      });
    }
  }

  // 7. Library Research circumstance bonus
  if (useLibrary) {
    notes.push("Library research requires 1d4 hours and removes the untrained DC 10 limit.");
    const libVal = Math.trunc(libraryBonus);
    if (libVal > 0) {
      entries.push({
        target: targetKey,
        bonusType: "circumstance",
        value: libVal,
        sourceTag: "library_research",
        sourceLabel: "Library Research",
      });
    }
  }

  // 8. Pathfinder Unchained partially-related Lore/Alternate skill -5 penalty
  if (applyPartialRelatednessPenalty) {
    entries.push({
      target: targetKey,
      bonusType: "penalty",
      value: -5,
      sourceTag: "partial_relatedness",
      sourceLabel: "Partially Related Skill",
    });
  }

  // 9. Aid Another (each successful helper grants +2 untyped; distinct sources stack)
  if (totalAidBonus > 0) {
    entries.push({
      target: targetKey,
      bonusType: "untyped",
      value: totalAidBonus,
      sourceTag: "aid_another",
      sourceLabel: `Aid Another (${aidSuccessCount})`,
    });
  }

  // 10. Custom GM situational bonus / penalty
  const customMod = Math.trunc(situationalModifier);
  if (customMod !== 0) {
    entries.push({
      target: targetKey,
      bonusType: customMod < 0 ? "penalty" : (situationalBonusType ?? "circumstance"),
      value: customMod,
      sourceTag: "gm_situational",
      sourceLabel: situationalLabel?.trim() || "Situational Modifier",
    });
  }

  if (mode === "identify-creature" && capabilities.hasKnowWeakness) {
    notes.push("Know Weakness: on success, grants +1 insight bonus on attack and damage rolls against this creature.");
  }

  return { entries, notes };
}

/**
 * Evaluates full PF1e RAW eligibility for a Knowledge or alternate-skill check,
 * including trained/untrained gates, retry locks, and Take 10 / Take 20 rules.
 */
export function evaluateKnowledgeEligibility(params: {
  readonly rulesMode?: KnowledgeRulesMode;
  readonly selectedSkill: KnowledgeActorSkillOption;
  readonly capabilities?: KnowledgeActorCapabilities;
  readonly dc: number;
  readonly effectiveModifier: number;
  readonly useLibrary?: boolean;
  readonly inCombat?: boolean;
  readonly takeMode?: KnowledgeTakeMode;
  readonly priorAttempt?: KnowledgeRetryRecord | null;
  readonly gmOverrides?: KnowledgeGmOverrides;
}): KnowledgeEligibilityResult {
  const rulesMode: KnowledgeRulesMode = params.rulesMode ?? "paizo_1pp";
  const caps = params.capabilities ?? {};
  const overrides = params.gmOverrides ?? {};
  const useLibrary = Boolean(params.useLibrary);
  const inCombat = Boolean(params.inCombat);
  const takeMode: KnowledgeTakeMode = params.takeMode ?? "roll";

  const blockReasons: KnowledgeEligibilityBlockReason[] = [];
  const blockMessages: string[] = [];

  // 0. Mindless creature gate (Int: — cannot make Knowledge checks by PF1e RAW unless GM overrides)
  if (caps.isMindless && !overrides.allowUntrained) {
    blockReasons.push("mindless-creature");
    blockMessages.push("Mindless creatures (Int: —) cannot make Knowledge checks by PF1e RAW.");
  }

  // 1. Untrained / Trained-only check
  const untrainedGate = resolveUntrainedGate({
    skill: params.selectedSkill,
    capabilities: caps,
    dc: params.dc,
    useLibrary,
    gmAllowUntrained: Boolean(overrides.allowUntrained),
  });
  if (!untrainedGate.allowed && untrainedGate.blockReason) {
    blockReasons.push(untrainedGate.blockReason);
    if (untrainedGate.blockReason === "untrained-dc-exceeds-10") {
      blockMessages.push(
        `Untrained ${params.selectedSkill.label} cannot attempt DC ${params.dc} (PF1e RAW maximum DC 10 untrained).`,
      );
    } else {
      blockMessages.push(
        `${params.selectedSkill.label} is Trained Only and this actor has 0 ranks.`,
      );
    }
  }

  // 2. Retry lock
  // - Paizo 1PP RAW: no retries unless modifier increased or using a library.
  // - PF2e-Style Progressive Recall (Homebrew): continue trying with escalating DC until failure.
  let retryBlocked = false;
  let retryReason: string | null = null;
  if (params.priorAttempt) {
    const priorFailed = params.priorAttempt.failed === true || !params.priorAttempt.passed;
    const priorSuccesses = Math.max(
      0,
      Math.trunc(params.priorAttempt.successCount ?? (params.priorAttempt.passed ? 1 : 0)),
    );

    if (rulesMode === "pf2e_progressive" && !priorFailed) {
      const nextAdj = computeProgressiveRecallDcAdjustment(priorSuccesses);
      retryReason = `Progressive Recall Attempt #${priorSuccesses + 1} (+${nextAdj} DC) — continue until failure.`;
    } else if (useLibrary) {
      retryReason = "Retry unlocked via Library research.";
    } else if (params.effectiveModifier > params.priorAttempt.lastModifier) {
      retryReason = `Retry unlocked: modifier increased (${params.priorAttempt.lastModifier} -> ${params.effectiveModifier}).`;
    } else if (overrides.allowRetry) {
      retryReason = "Retry allowed by GM override.";
    } else {
      retryBlocked = true;
      retryReason = rulesMode === "pf2e_progressive"
        ? `Previous progressive recall attempt failed at modifier ${params.priorAttempt.lastModifier >= 0 ? "+" : ""}${params.priorAttempt.lastModifier}; cannot retry without a higher modifier, library, or GM override.`
        : `Already attempted at modifier ${params.priorAttempt.lastModifier >= 0 ? "+" : ""}${params.priorAttempt.lastModifier}; PF1e RAW allows no retry without a higher modifier or new research.`;
      blockReasons.push("retry-blocked");
      blockMessages.push(retryReason);
    }
  }

  // 3. Take 10 legality
  const isTrainedKnowledge = params.selectedSkill.isKnowledge && params.selectedSkill.rank >= 1;
  let take10Allowed = false;
  let take10Reason: string | null = null;
  if (!inCombat) {
    take10Allowed = true;
    take10Reason = "Out of combat (not threatened or distracted).";
  } else if (isTrainedKnowledge && caps.hasLoreMaster) {
    take10Allowed = true;
    take10Reason = "Lore Master allows Take 10 on trained Knowledge checks in combat.";
  } else if (isTrainedKnowledge && caps.hasEideticRecollection) {
    take10Allowed = true;
    take10Reason = "Eidetic Recollection allows Take 10 on trained Knowledge checks in combat.";
  } else if (overrides.allowTake10) {
    take10Allowed = true;
    take10Reason = "Take 10 allowed by GM override.";
  } else {
    take10Allowed = false;
    take10Reason = "Cannot Take 10 while in combat or distracted.";
  }

  if (takeMode === "take10" && !take10Allowed) {
    blockReasons.push("take10-blocked-in-combat");
    blockMessages.push(take10Reason);
  }

  // 4. Take 20 legality (prohibited on Knowledge due to no retries, unless Lore Master / Eidetic Recollection)
  let take20Allowed = false;
  let take20Reason: string | null = null;
  let resourceDebit: KnowledgeResourceDebit | null = null;
  if (params.selectedSkill.isKnowledge && caps.hasLoreMaster && (caps.loreMasterUsesRemaining ?? 0) > 0) {
    take20Allowed = true;
    take20Reason = "Lore Master (standard action, 1 daily use).";
    if (takeMode === "take20") {
      resourceDebit = { resource: "lore_master", amount: 1, label: "Lore Master (Take 20)" };
    }
  } else if (
    isTrainedKnowledge
    && caps.hasEideticRecollection
    && (caps.inspirationUsesRemaining ?? 0) >= 2
  ) {
    take20Allowed = true;
    take20Reason = "Eidetic Recollection (2 Inspiration uses).";
    if (takeMode === "take20") {
      resourceDebit = { resource: "inspiration", amount: 2, label: "Eidetic Recollection (Take 20)" };
    }
  } else if (overrides.allowTake20) {
    take20Allowed = true;
    take20Reason = "Take 20 allowed by GM override.";
  } else {
    take20Allowed = false;
    take20Reason = "PF1e RAW prohibits Take 20 on Knowledge checks (no retries). Requires Lore Master or Eidetic Recollection.";
  }

  if (takeMode === "take20" && !take20Allowed) {
    blockReasons.push("take20-blocked-no-retries");
    blockMessages.push(take20Reason);
  }

  return {
    eligible: blockReasons.length === 0,
    blockReasons,
    blockMessages,
    untrainedBypassSource: untrainedGate.bypassSource,
    take10Allowed,
    take10Reason,
    take20Allowed,
    take20Reason,
    resourceDebit,
    retryBlocked,
    retryReason,
  };
}

/**
 * Resolves a complete PF1e Knowledge or arbitrary-skill creature-identification check.
 * Pure, deterministic with injectable RNG, and 100% compliant with `BonusLedger`.
 */
export function resolveKnowledgeCheck(input: ResolveKnowledgeCheckInput): KnowledgeCheckResult {
  const rng = normalizeRng(input.rng);
  const rulesMode: KnowledgeRulesMode = input.rulesMode ?? "paizo_1pp";
  const caps = input.capabilities ?? {};
  const takeMode: KnowledgeTakeMode = input.takeMode ?? "roll";
  const useLibrary = Boolean(input.useLibrary);
  const consolidated = Boolean(input.consolidatedSkills);

  const priorProgressiveSuccesses =
    rulesMode === "pf2e_progressive"
    && input.priorAttempt
    && input.priorAttempt.failed !== true
    && input.priorAttempt.passed
      ? Math.max(1, Math.trunc(input.priorAttempt.successCount ?? 1))
      : 0;

  // 1. Canonical routing & DC
  let routing: CanonicalCreatureKnowledgeRouting | null = null;
  let dc = 15;
  let dcFormulaLabel = "DC 15";
  let rarity: MonsterRarity | null = null;
  let attemptNumber = priorProgressiveSuccesses + 1;
  let progressiveDcAdjustment = 0;
  const kirinStyle = input.mode === "identify-creature" && Boolean(input.useKirinStyle);

  if (input.mode === "identify-creature" && input.target) {
    routing = resolveCanonicalCreatureKnowledgeSkill(input.target.creatureTypes, { consolidated });
    rarity = input.rarity ?? input.target.rarity ?? "standard";
    const dcRes = computeMonsterIdentificationDc({
      cr: input.target.cr,
      rarity,
      kirinStyle,
      gmModifier: input.gmDcModifier,
      manualDc: input.manualDc,
      progressiveSuccessCount: priorProgressiveSuccesses,
    });
    dc = dcRes.dc;
    dcFormulaLabel = dcRes.formulaLabel;
    attemptNumber = dcRes.attemptNumber;
    progressiveDcAdjustment = dcRes.progressiveAdjustment;
  } else {
    progressiveDcAdjustment = computeProgressiveRecallDcAdjustment(priorProgressiveSuccesses);
    const baseQuestionDc = input.manualDc !== undefined && input.manualDc !== null && Number.isFinite(input.manualDc)
      ? Math.max(0, Math.trunc(input.manualDc))
      : 15;
    dc = baseQuestionDc + progressiveDcAdjustment;
    dcFormulaLabel = progressiveDcAdjustment > 0
      ? `Question DC ${baseQuestionDc} + ${progressiveDcAdjustment} (Attempt #${attemptNumber}) = DC ${dc}`
      : `Question DC ${dc}`;
  }

  const skillSource = determineSkillSelectionSource(input.selectedSkill, routing, consolidated);

  // 2. Aid Another resolution (helpers must themselves be eligible to attempt the check)
  const aidResults: KnowledgeAidHelperResult[] = [];
  let totalAidBonus = 0;
  let aidSuccessCount = 0;
  for (const helper of input.aidHelpers ?? []) {
    if (!helper.skill) {
      aidResults.push({
        actorId: helper.actorId,
        actorName: helper.actorName,
        eligible: false,
        ineligibilityReason: "Helper does not possess this skill.",
        d20: null,
        modifier: 0,
        total: null,
        succeeded: false,
        bonusGranted: 0,
      });
      continue;
    }
    const helperGate = resolveUntrainedGate({
      skill: helper.skill,
      capabilities: helper.capabilities ?? {},
      dc,
      useLibrary,
      gmAllowUntrained: Boolean(input.gmOverrides?.allowUntrained),
    });
    if (!helperGate.allowed) {
      aidResults.push({
        actorId: helper.actorId,
        actorName: helper.actorName,
        eligible: false,
        ineligibilityReason:
          helperGate.blockReason === "untrained-dc-exceeds-10"
            ? `Helper is untrained and cannot Aid Another on Knowledge DC ${dc} (> 10).`
            : "Helper is untrained in a Trained Only skill.",
        d20: null,
        modifier: helper.skill.mod,
        total: null,
        succeeded: false,
        bonusGranted: 0,
      });
      continue;
    }
    const hd20 = rng.rollDie(20);
    const hMod = Math.trunc(helper.skill.mod);
    const hTotal = hd20 + hMod;
    const hSuccess = hTotal >= 10;
    const grant = hSuccess ? Math.max(1, Math.trunc(helper.aidBonus ?? 2)) : 0;
    if (hSuccess) {
      totalAidBonus += grant;
      aidSuccessCount += 1;
    }
    aidResults.push({
      actorId: helper.actorId,
      actorName: helper.actorName,
      eligible: true,
      ineligibilityReason: null,
      d20: hd20,
      modifier: hMod,
      total: hTotal,
      succeeded: hSuccess,
      bonusGranted: grant,
    });
  }

  // 3. Situational BonusLedger evaluation
  const { entries, notes } = buildSituationalEntries({
    mode: input.mode,
    selectedSkill: input.selectedSkill,
    capabilities: caps,
    target: input.target ?? null,
    useLibrary,
    libraryBonus: input.libraryBonus ?? 0,
    applyPartialRelatednessPenalty: Boolean(input.applyPartialRelatednessPenalty),
    situationalModifier: input.situationalModifier ?? 0,
    situationalLabel: input.situationalLabel,
    situationalBonusType: input.situationalBonusType,
    totalAidBonus,
    aidSuccessCount,
  });

  // Seed ledger with the actor's base ability source on the skill if it is Int so
  // BonusLedger's June 2013 FAQ double-ability-mod guard protects against duplicate +Int,
  // while still allowing Monster Lore (+Wis) to stack cleanly.
  const ledger = resolveBonusLedger("knowledge-check", entries);
  const baseSkillMod = Math.trunc(input.selectedSkill.mod);
  const situationalDelta = ledger.total;
  const effectiveModifier = baseSkillMod + situationalDelta;

  // 4. Eligibility check
  const eligibility = evaluateKnowledgeEligibility({
    rulesMode,
    selectedSkill: input.selectedSkill,
    capabilities: caps,
    dc,
    effectiveModifier,
    useLibrary,
    inCombat: input.inCombat,
    takeMode,
    priorAttempt: input.priorAttempt,
    gmOverrides: input.gmOverrides,
  });

  if (skillSource === "alternate" && routing) {
    notes.push(`Alternate skill used: ${input.selectedSkill.label} (RAW creature-type skill: ${routing.label}).`);
  }
  if (kirinStyle) {
    notes.push("Kirin Style (swift action, DC 15 + CR): on success, +2 dodge AC vs AoOs and +2 saves vs this creature's attacks.");
  }

  // 5. Inspiration die (free on trained Knowledge for Investigator; 1 pool use otherwise)
  let inspirationRoll: number | null = null;
  let inspirationDieSides: number | null = null;
  let resourceDebit = eligibility.resourceDebit;

  if (!eligibility.eligible) {
    return {
      mode: input.mode,
      rulesMode,
      attemptNumber,
      progressiveDcAdjustment,
      actorId: input.actorId,
      actorName: input.actorName,
      targetSpeciesKey: input.target?.speciesKey ?? null,
      targetName: input.target?.name ?? null,
      canonicalSkillId: routing?.effectiveSkillId ?? null,
      canonicalSkillLabel: routing?.label ?? null,
      selectedSkillId: input.selectedSkill.id,
      selectedSkillLabel: input.selectedSkill.label,
      skillSource,
      partialPenaltyApplied: Boolean(input.applyPartialRelatednessPenalty),
      trained: input.selectedSkill.rank >= 1,
      rank: input.selectedSkill.rank,
      dc,
      dcFormulaLabel,
      rarity,
      kirinStyle,
      takeMode,
      eligibility,
      baseSkillMod,
      situationalDelta,
      effectiveModifier,
      ledger,
      d20: null,
      inspirationRoll: null,
      inspirationDieSides: null,
      total: null,
      margin: null,
      passed: false,
      factsUnlocked: 0,
      aidResults,
      resourceDebit: null,
      notes,
      original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
    };
  }

  const d20 = takeMode === "take10" ? 10 : takeMode === "take20" ? 20 : rng.rollDie(20);

  if (input.useInspiration && caps.hasInspiration) {
    const isFree =
      Boolean(caps.inspirationFreeOnKnowledge ?? true)
      && input.selectedSkill.isKnowledge
      && input.selectedSkill.rank >= 1;
    const hasUses = (caps.inspirationUsesRemaining ?? 0) >= 1;
    if (isFree || hasUses) {
      inspirationDieSides = Math.max(4, Math.trunc(caps.inspirationDieSides ?? 6));
      inspirationRoll = rng.rollDie(inspirationDieSides);
      if (isFree) {
        notes.push(`Free Investigator Inspiration (+1d${inspirationDieSides} = +${inspirationRoll}) on trained Knowledge.`);
      } else {
        notes.push(`Inspiration (+1d${inspirationDieSides} = +${inspirationRoll}, 1 use).`);
        if (!resourceDebit) {
          resourceDebit = { resource: "inspiration", amount: 1, label: "Inspiration" };
        }
      }
    }
  }

  // PF1e RAW: skill checks do NOT auto-fail on natural 1 or auto-succeed on natural 20.
  const total = d20 + effectiveModifier + (inspirationRoll ?? 0);
  const passed = total >= dc;
  const margin = total - dc;
  const factsUnlocked = computeKnowledgeFactsUnlocked(total, dc, passed);

  return {
    mode: input.mode,
    rulesMode,
    attemptNumber,
    progressiveDcAdjustment,
    actorId: input.actorId,
    actorName: input.actorName,
    targetSpeciesKey: input.target?.speciesKey ?? null,
    targetName: input.target?.name ?? null,
    canonicalSkillId: routing?.effectiveSkillId ?? null,
    canonicalSkillLabel: routing?.label ?? null,
    selectedSkillId: input.selectedSkill.id,
    selectedSkillLabel: input.selectedSkill.label,
    skillSource,
    partialPenaltyApplied: Boolean(input.applyPartialRelatednessPenalty),
    trained: input.selectedSkill.rank >= 1,
    rank: input.selectedSkill.rank,
    dc,
    dcFormulaLabel,
    rarity,
    kirinStyle,
    takeMode,
    eligibility,
    baseSkillMod,
    situationalDelta,
    effectiveModifier,
    ledger,
    d20,
    inspirationRoll,
    inspirationDieSides,
    total,
    margin,
    passed,
    factsUnlocked,
    aidResults,
    resourceDebit,
    notes,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
  };
}

/* -------------------------------------------------------------------------- */
/*  4-Tier Tactical Fact Catalog (BeliefBoardV2 Parity + Zero-Wire Sanitizer) */
/* -------------------------------------------------------------------------- */

export interface MonsterFactSnapshotInput {
  readonly speciesKey: string;
  readonly name: string;
  readonly creatureTypes: readonly string[];
  readonly creatureSubtypes?: readonly string[];
  readonly ac?: number | null;
  readonly touchAc?: number | null;
  readonly flatFootedAc?: number | null;
  readonly saves?: { readonly fort: number; readonly ref: number; readonly will: number } | null;
  readonly sr?: number;
  readonly dr?: ReadonlyArray<{
    readonly amount: number;
    readonly bypassLabel?: string;
    readonly bypassTypes?: readonly string[];
    readonly bypassLogic?: "or" | "and" | "none";
  }>;
  readonly energyResistance?: ReadonlyArray<{ readonly energyType: string; readonly amount: number }>;
  readonly energyImmunity?: readonly string[];
  readonly energyVulnerability?: readonly string[];
  readonly conditionImmunity?: readonly string[];
  readonly regeneration?: {
    readonly amount: number;
    readonly suppressedBy: readonly string[];
  } | null;
  readonly fastHealing?: number;
  readonly incorporeal?: boolean;
  readonly swarmSize?: string | null;
  readonly fortificationPercent?: number;
  readonly hardness?: number;
  readonly reachFt?: number | null;
  readonly speeds?: {
    readonly land?: number;
    readonly fly?: number;
    readonly swim?: number;
    readonly climb?: number;
    readonly burrow?: number;
  } | null;
  readonly specialAbilities?: ReadonlyArray<{ readonly name: string; readonly summary?: string }>;
}

export interface MonsterFactItem {
  readonly id: string;
  readonly tier: MonsterFactTier;
  readonly category: MonsterFactCategory;
  readonly label: string;
  readonly detail: string;
  /** Compact player-safe statement shown when GM approves disclosure. */
  readonly playerText: string;
}

export interface SanitizedRevealedFact {
  readonly id: string;
  readonly category: MonsterFactCategory;
  readonly label: string;
  readonly text: string;
}

function titleWords(raw: string): string {
  return String(raw ?? "")
    .replace(/_+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|[\s-])(\w)/g, (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

/**
 * Extracts GM-selectable tactical facts from a creature snapshot, ordered by
 * `pf1e-algebraic-engine/engine/belief.py` priority tiers (Tier 1 critical defenses
 * -> Tier 2 physical defenses -> Tier 3 saves -> Tier 4 offense & mobility, plus
 * Tier 0 identity/intrinsic type traits).
 */
export function buildMonsterFactCatalog(snapshot: MonsterFactSnapshotInput): readonly MonsterFactItem[] {
  const facts: MonsterFactItem[] = [];
  const normTypes = snapshot.creatureTypes.map(normalizeCreatureType).filter(Boolean);
  const normSubs = (snapshot.creatureSubtypes ?? []).map((s) => s.trim()).filter(Boolean);

  // Tier 0: Creature Type, Subtypes & Intrinsic Type Traits
  if (normTypes.length > 0) {
    const typeText = normTypes.map(titleWords).join(", ");
    const subText = normSubs.length > 0 ? ` (${normSubs.map(titleWords).join(", ")})` : "";
    facts.push({
      id: "identity:type",
      tier: 0,
      category: "identity",
      label: "Creature Type",
      detail: `${typeText}${subText}`,
      playerText: `Type: ${typeText}${subText}`,
    });
  }

  // Merge explicit condition immunities with intrinsic creature-type immunities
  const combinedImmunities = new Set<string>();
  for (const ci of snapshot.conditionImmunity ?? []) {
    const clean = ci.trim();
    if (clean) combinedImmunities.add(clean.toLowerCase());
  }
  for (const ct of normTypes) {
    for (const intrinsic of INTRINSIC_CREATURE_TYPE_IMMUNITIES[ct] ?? []) {
      combinedImmunities.add(intrinsic);
    }
  }
  for (const ei of snapshot.energyImmunity ?? []) {
    const clean = ei.trim();
    if (clean) combinedImmunities.add(clean.toLowerCase());
  }

  // Tier 1 (BeliefBoardV2 Fact 1): Immunities, Vulnerabilities, Energy Resistances, Regeneration, SR
  if (combinedImmunities.size > 0) {
    const list = Array.from(combinedImmunities).map(titleWords).join(", ");
    facts.push({
      id: "defenses:immunities",
      tier: 1,
      category: "defenses_critical",
      label: "Immunities",
      detail: list,
      playerText: `Immune to ${list}.`,
    });
  }

  if ((snapshot.energyVulnerability?.length ?? 0) > 0) {
    const list = snapshot.energyVulnerability!.map(titleWords).join(", ");
    facts.push({
      id: "defenses:vulnerabilities",
      tier: 1,
      category: "defenses_critical",
      label: "Vulnerabilities",
      detail: list,
      playerText: `Vulnerable to ${list} (+50% damage).`,
    });
  }

  if ((snapshot.energyResistance?.length ?? 0) > 0) {
    const list = snapshot.energyResistance!
      .filter((r) => r.amount > 0)
      .map((r) => `${titleWords(r.energyType)} ${Math.trunc(r.amount)}`)
      .join(", ");
    if (list) {
      facts.push({
        id: "defenses:energy_resistance",
        tier: 1,
        category: "defenses_critical",
        label: "Energy Resistance",
        detail: list,
        playerText: `Energy resistance: ${list}.`,
      });
    }
  }

  if (snapshot.regeneration && snapshot.regeneration.amount > 0) {
    const sup = snapshot.regeneration.suppressedBy.length > 0
      ? ` (halted by ${snapshot.regeneration.suppressedBy.map(titleWords).join(", ")})`
      : "";
    facts.push({
      id: "defenses:regeneration",
      tier: 1,
      category: "defenses_critical",
      label: "Regeneration",
      detail: `Regeneration ${Math.trunc(snapshot.regeneration.amount)}${sup}`,
      playerText: `Regenerates ${Math.trunc(snapshot.regeneration.amount)} HP/round${sup}.`,
    });
  } else if ((snapshot.fastHealing ?? 0) > 0) {
    facts.push({
      id: "defenses:fast_healing",
      tier: 1,
      category: "defenses_critical",
      label: "Fast Healing",
      detail: `Fast Healing ${Math.trunc(snapshot.fastHealing!)}`,
      playerText: `Fast Healing ${Math.trunc(snapshot.fastHealing!)} HP/round.`,
    });
  }

  if ((snapshot.sr ?? 0) > 0) {
    facts.push({
      id: "defenses:sr",
      tier: 1,
      category: "defenses_critical",
      label: "Spell Resistance",
      detail: `SR ${Math.trunc(snapshot.sr!)}`,
      playerText: `Possesses Spell Resistance (SR ${Math.trunc(snapshot.sr!)}).`,
    });
  }

  // Tier 2 (BeliefBoardV2 Fact 2): DR & Bypass, Special Defenses, AC Profile
  if ((snapshot.dr?.length ?? 0) > 0) {
    const drParts = snapshot.dr!
      .filter((d) => d.amount > 0)
      .map((d) => {
        if (d.bypassLabel) return `DR ${Math.trunc(d.amount)}/${d.bypassLabel}`;
        const joiner = d.bypassLogic === "and" ? " and " : " or ";
        const bypass = (d.bypassTypes?.length ?? 0) > 0
          ? d.bypassTypes!.map(titleWords).join(joiner)
          : "—";
        return `DR ${Math.trunc(d.amount)}/${bypass}`;
      });
    if (drParts.length > 0) {
      const joined = drParts.join("; ");
      facts.push({
        id: "defenses:dr",
        tier: 2,
        category: "defenses_physical",
        label: "Damage Reduction",
        detail: joined,
        playerText: `Damage Reduction: ${joined}.`,
      });
    }
  }

  const specialDefBits: string[] = [];
  if (snapshot.incorporeal) specialDefBits.push("Incorporeal (half damage from magic weapons; immune to nonmagical)");
  if (snapshot.swarmSize) specialDefBits.push(`Swarm (${titleWords(snapshot.swarmSize)} constituent creatures)`);
  if ((snapshot.fortificationPercent ?? 0) > 0) specialDefBits.push(`Fortification ${Math.trunc(snapshot.fortificationPercent!)}%`);
  if ((snapshot.hardness ?? 0) > 0) specialDefBits.push(`Hardness ${Math.trunc(snapshot.hardness!)}`);
  if (specialDefBits.length > 0) {
    facts.push({
      id: "defenses:special_traits",
      tier: 2,
      category: "defenses_physical",
      label: "Special Defenses",
      detail: specialDefBits.join("; "),
      playerText: `Special defenses: ${specialDefBits.join("; ")}.`,
    });
  }

  if (snapshot.ac !== undefined && snapshot.ac !== null && Number.isFinite(snapshot.ac)) {
    const acVal = Math.trunc(snapshot.ac);
    const touchText = snapshot.touchAc !== undefined && snapshot.touchAc !== null ? `, Touch ${Math.trunc(snapshot.touchAc)}` : "";
    const ffText = snapshot.flatFootedAc !== undefined && snapshot.flatFootedAc !== null ? `, Flat-Footed ${Math.trunc(snapshot.flatFootedAc)}` : "";
    facts.push({
      id: "defenses:ac",
      tier: 2,
      category: "defenses_physical",
      label: "Armor Class",
      detail: `AC ${acVal}${touchText}${ffText}`,
      playerText: `Defenses: AC ${acVal}${touchText}${ffText}.`,
    });
  }

  // Tier 3 (BeliefBoardV2 Fact 3): Weakest/Strongest Saves
  if (snapshot.saves) {
    const entries: Array<{ readonly key: string; readonly val: number }> = [
      { key: "Fortitude", val: Math.trunc(snapshot.saves.fort) },
      { key: "Reflex", val: Math.trunc(snapshot.saves.ref) },
      { key: "Will", val: Math.trunc(snapshot.saves.will) },
    ];
    const sorted = [...entries].sort((a, b) => a.val - b.val);
    const weakest = sorted[0]!;
    const strongest = sorted[sorted.length - 1]!;
    const fmt = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
    facts.push({
      id: "saves:profile",
      tier: 3,
      category: "saves",
      label: "Saving Throws (Weakest / Strongest)",
      detail: `Weakest: ${weakest.key} (${fmt(weakest.val)}); Strongest: ${strongest.key} (${fmt(strongest.val)})`,
      playerText: `Weakest save: ${weakest.key}. Strongest save: ${strongest.key}.`,
    });
    facts.push({
      id: "saves:exact",
      tier: 3,
      category: "saves",
      label: "Exact Saving Throws",
      detail: `Fort ${fmt(snapshot.saves.fort)}, Ref ${fmt(snapshot.saves.ref)}, Will ${fmt(snapshot.saves.will)}`,
      playerText: `Saves: Fort ${fmt(snapshot.saves.fort)}, Ref ${fmt(snapshot.saves.ref)}, Will ${fmt(snapshot.saves.will)}.`,
    });
  }

  // Tier 4 (BeliefBoardV2 Fact 4): Special Attacks, Reach, Movement/Flight
  if (snapshot.speeds || (snapshot.reachFt && snapshot.reachFt > 5)) {
    const moveBits: string[] = [];
    if (snapshot.speeds?.land) moveBits.push(`Land ${snapshot.speeds.land} ft`);
    if (snapshot.speeds?.fly) moveBits.push(`Fly ${snapshot.speeds.fly} ft`);
    if (snapshot.speeds?.swim) moveBits.push(`Swim ${snapshot.speeds.swim} ft`);
    if (snapshot.speeds?.climb) moveBits.push(`Climb ${snapshot.speeds.climb} ft`);
    if (snapshot.speeds?.burrow) moveBits.push(`Burrow ${snapshot.speeds.burrow} ft`);
    if (snapshot.reachFt && snapshot.reachFt > 5) moveBits.push(`Reach ${snapshot.reachFt} ft`);
    if (moveBits.length > 0) {
      facts.push({
        id: "offense:movement_reach",
        tier: 4,
        category: "offense_mobility",
        label: "Movement & Reach",
        detail: moveBits.join(", "),
        playerText: `Movement & reach: ${moveBits.join(", ")}.`,
      });
    }
  }

  for (let i = 0; i < (snapshot.specialAbilities?.length ?? 0); i += 1) {
    const ab = snapshot.specialAbilities![i]!;
    const cleanName = ab.name.trim();
    if (!cleanName) continue;
    const summary = ab.summary?.trim();
    const text = summary ? `${cleanName}: ${summary}` : cleanName;
    facts.push({
      id: `offense:ability:${i}:${canonicalizeSourceTag(cleanName)}`,
      tier: 4,
      category: "offense_mobility",
      label: cleanName,
      detail: text,
      playerText: `Special ability — ${text}`,
    });
  }

  return Object.freeze(facts);
}

/**
 * Matches a player's requested spoiler-free tactical topic IDs against a creature's
 * fact catalog. Also synthesizes clean "absent" confirmation facts when a player
 * specifically asks about a trait the creature does not have (e.g., Spell Resistance
 * or Vulnerabilities) so the GM can confirm its absence in one click.
 */
export function resolvePlayerRequestedFacts(params: {
  readonly catalog: readonly MonsterFactItem[];
  readonly requestedTopicIds: readonly PlayerKnowledgeTopicId[];
}): {
  readonly augmentedCatalog: readonly MonsterFactItem[];
  readonly matchedFactIds: ReadonlySet<string>;
} {
  const requestedSet = new Set(params.requestedTopicIds);
  if (requestedSet.size === 0) {
    return { augmentedCatalog: params.catalog, matchedFactIds: new Set() };
  }

  const augmented: MonsterFactItem[] = [...params.catalog];
  const matchedFactIds = new Set<string>();

  for (const topic of PLAYER_KNOWLEDGE_TOPICS) {
    if (!requestedSet.has(topic.id)) continue;
    let foundAny = false;
    for (const item of params.catalog) {
      const exactMatch = topic.factIds.includes(item.id);
      const prefixMatch = (topic.factIdPrefixes ?? []).some((p) => item.id.startsWith(p));
      if (exactMatch || prefixMatch) {
        matchedFactIds.add(item.id);
        foundAny = true;
      }
    }
    if (!foundAny && topic.absentFactLabel && topic.absentFactText) {
      const absentId = `absent:${topic.id}`;
      augmented.push({
        id: absentId,
        tier: 1,
        category: "defenses_critical",
        label: topic.absentFactLabel,
        detail: topic.absentFactText,
        playerText: topic.absentFactText,
      });
      matchedFactIds.add(absentId);
    }
  }

  return {
    augmentedCatalog: Object.freeze(augmented),
    matchedFactIds,
  };
}

/**
 * Produces strictly player-safe, Zero-Wire sanitized facts containing ONLY
 * GM-approved items and optional custom note text. Never includes CR, DC, or
 * unapproved creature fields.
 */
export function sanitizeRevealedFactsForPlayers(params: {
  readonly catalog: readonly MonsterFactItem[];
  readonly selectedFactIds: readonly string[];
  readonly customNote?: string | null;
}): readonly SanitizedRevealedFact[] {
  const selectedSet = new Set(params.selectedFactIds);
  const out: SanitizedRevealedFact[] = [];
  for (const item of params.catalog) {
    if (!selectedSet.has(item.id)) continue;
    out.push({
      id: item.id,
      category: item.category,
      label: item.label,
      text: item.playerText,
    });
  }
  const cleanNote = params.customNote?.trim();
  if (cleanNote) {
    out.push({
      id: `custom:${out.length}`,
      category: "custom",
      label: "GM Note",
      text: cleanNote,
    });
  }
  return Object.freeze(out);
}
