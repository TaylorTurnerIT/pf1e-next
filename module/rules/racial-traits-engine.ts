/**
 * PF1e-Next Pure-TypeScript Races, Alternate Racial Traits (ARTs), and
 * Character Trait Category Stacking Engine (`module/rules/racial-traits-engine.ts`).
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies,
 * zero Node-only imports.
 *
 * Provenance: `original_book_verified: false`.
 */

/* -------------------------------------------------------------------------- */
/*  Canonical Constants & Types                                               */
/* -------------------------------------------------------------------------- */

export const CANONICAL_TRAIT_CATEGORIES = [
  "combat",
  "faith",
  "magic",
  "social",
  "regional",
  "campaign",
  "race",
  "religion",
  "equipment",
  "exemplar",
] as const;

export type CanonicalTraitCategory = (typeof CANONICAL_TRAIT_CATEGORIES)[number];

export interface CompiledRaceSenses {
  readonly blindsense: number | null;
  readonly darkvision: number | null;
  readonly lowLightVision: boolean;
  readonly seeInDarkness: boolean;
}

export interface CompiledRaceEnergyResistance {
  readonly amount: number;
  readonly types: readonly string[];
}

export interface CompiledRaceSource {
  readonly id?: string;
  readonly pages?: string;
  readonly title?: string;
}

export interface CompiledRaceEntry {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly uuid: string;
  readonly folder: string;
  readonly size: string;
  readonly creatureTypes: readonly string[];
  readonly creatureSubtypes: readonly string[];
  readonly abilityModifiers: Readonly<Record<string, number>>;
  readonly hasFlexibleAbilityBonus: boolean;
  readonly languages: readonly string[];
  readonly senses: CompiledRaceSenses;
  readonly speeds: Readonly<Record<string, number>>;
  readonly changeFlags: readonly string[];
  readonly classSkills: readonly string[];
  readonly weaponProficiencies: readonly string[];
  readonly energyResistances: readonly CompiledRaceEnergyResistance[];
  readonly damageImmunities: readonly string[];
  readonly conditionImmunities: readonly string[];
  readonly sources: readonly CompiledRaceSource[];
  readonly tags: readonly string[];
  readonly structuredChangesCount: number;
  readonly original_book_verified: false;
}

export interface CompiledRacesCatalogCounts {
  readonly racesCount: number;
  readonly coreRacesCount: number;
  readonly otherRacesCount: number;
  readonly flexibleAbilityBonusCount: number;
  readonly totalStructuredChanges: number;
  readonly folderDocsSkipped: number;
  readonly legacyUuidCount: number;
}

export interface CompiledRacesCatalogPack {
  readonly schemaVersion: string;
  readonly description?: string;
  readonly original_book_verified: false;
  readonly counts: CompiledRacesCatalogCounts;
  readonly races: readonly CompiledRaceEntry[];
}

/* -------------------------------------------------------------------------- */
/*  Fail-Closed Canonical Normalizers                                         */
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

/**
 * Normalize a race name or slug into canonical lowercase snake_case matching
 * `compiled_trait_rules.json` `raceSlug` values. Returns `null` on empty or
 * non-string input.
 */
export function normalizeRaceSlug(raw: unknown): string | null {
  return toSnakeToken(raw);
}

/**
 * Normalize a racial trait tag (such as `"Keen Senses"`, `"keen-senses"`,
 * `"keenSenses"`, `"bonus_feat"`) into canonical lowercase snake_case.
 * Returns `null` on empty or non-string input.
 */
export function normalizeRacialTraitTag(raw: unknown): string | null {
  return toSnakeToken(raw);
}

const TRAIT_CATEGORY_ALIASES: Readonly<Record<string, CanonicalTraitCategory>> = Object.freeze({
  combat: "combat",
  faith: "faith",
  magic: "magic",
  social: "social",
  regional: "regional",
  region: "regional", // Real compiled_trait_rules.json uses "region" (350 entries) & "regional" (1 entry).
  campaign: "campaign",
  race: "race",
  race_human: "race", // Exact alias for single "race/human" entry (Bred for War) in compiled_trait_rules.json.
  religion: "religion",
  equipment: "equipment",
  exemplar: "exemplar",
});

/**
 * Normalize a PF1e character trait category into one of the 10 canonical
 * categories (`combat`, `faith`, `magic`, `social`, `regional`, `campaign`,
 * `race`, `religion`, `equipment`, `exemplar`).
 *
 * Fails closed: returns `null` for unknown categories, empty strings, or
 * non-string inputs.
 */
export function normalizeTraitCategory(raw: unknown): CanonicalTraitCategory | null {
  const token = toSnakeToken(raw);
  if (token === null) return null;
  return TRAIT_CATEGORY_ALIASES[token] ?? null;
}

/* -------------------------------------------------------------------------- */
/*  Alternate Racial Trait (ART) Evaluation & Mutual-Exclusivity Engine       */
/* -------------------------------------------------------------------------- */

export interface RacialTraitRuleLike {
  readonly traitId: string;
  readonly name: string;
  readonly raceSlug: string;
  readonly isAlternate: boolean;
  readonly replacesTraits: readonly string[];
}

export interface EvaluateAlternateRacialTraitsInput {
  readonly raceSlug: string;
  readonly baseRacialTraits: readonly string[];
  readonly selectedArts: readonly RacialTraitRuleLike[];
  readonly strictBaseTraitCheck?: boolean;
}

export interface AlternateRacialTraitConflict {
  readonly baseTrait: string;
  readonly artIds: readonly string[];
}

export interface InvalidAlternateRacialTraitEntry {
  readonly traitId: string;
  readonly reason: string;
}

export interface EvaluateAlternateRacialTraitsResult {
  readonly legal: boolean;
  readonly raceSlug: string | null;
  readonly conflicts: readonly AlternateRacialTraitConflict[];
  readonly replacedBaseTraits: readonly string[];
  readonly remainingBaseTraits: readonly string[];
  readonly invalidArts: readonly InvalidAlternateRacialTraitEntry[];
  readonly reasons: readonly string[];
}

/**
 * Validate a set of selected Alternate Racial Traits (ARTs) against a base
 * race and its base racial traits.
 *
 * Enforces:
 * - Valid target `raceSlug` (fail-closed).
 * - Only `isAlternate: true` entries may be selected as ARTs.
 * - No duplicate ART `traitId`s.
 * - Exact normalized race match (`normalizeRaceSlug(art.raceSlug) === normalizeRaceSlug(raceSlug)`).
 * - Optional strict verification that every `replacesTraits` target exists on
 *   `baseRacialTraits` when `strictBaseTraitCheck: true`.
 * - Mutual-exclusivity conflict detection whenever 2+ selected ARTs replace
 *   the same normalized base racial trait.
 */
export function evaluateAlternateRacialTraits(
  input: EvaluateAlternateRacialTraitsInput,
): EvaluateAlternateRacialTraitsResult {
  const targetRaceSlug = normalizeRaceSlug(input.raceSlug);
  const reasons: string[] = [];
  const invalidArts: InvalidAlternateRacialTraitEntry[] = [];

  const baseTraitsNormalized: string[] = [];
  const baseTraitSet = new Set<string>();
  for (const rawBase of input.baseRacialTraits) {
    const tag = normalizeRacialTraitTag(rawBase);
    if (tag !== null && !baseTraitSet.has(tag)) {
      baseTraitSet.add(tag);
      baseTraitsNormalized.push(tag);
    }
  }
  baseTraitsNormalized.sort();

  if (targetRaceSlug === null) {
    const msg = `Invalid target race slug: ${JSON.stringify(input.raceSlug)}`;
    reasons.push(msg);
    return {
      legal: false,
      raceSlug: null,
      conflicts: [],
      replacedBaseTraits: [],
      remainingBaseTraits: baseTraitsNormalized,
      invalidArts: [],
      reasons,
    };
  }

  const strict = input.strictBaseTraitCheck === true;
  const seenArtIds = new Set<string>();
  const replacersByBaseTrait = new Map<string, string[]>();

  for (const art of input.selectedArts) {
    const traitId = typeof art.traitId === "string" ? art.traitId.trim() : "";
    const artIdKey = traitId.toLowerCase();

    if (artIdKey.length === 0) {
      const msg = "ART entry is missing a valid traitId.";
      reasons.push(msg);
      invalidArts.push({ traitId: "", reason: msg });
      continue;
    }

    if (seenArtIds.has(artIdKey)) {
      const msg = `Duplicate alternate racial trait selection: ${traitId}.`;
      reasons.push(msg);
      invalidArts.push({ traitId, reason: msg });
      continue;
    }
    seenArtIds.add(artIdKey);

    if (art.isAlternate !== true) {
      const msg = `Trait ${traitId} (${art.name}) is not an alternate racial trait (isAlternate !== true).`;
      reasons.push(msg);
      invalidArts.push({ traitId, reason: msg });
      continue;
    }

    const artRaceSlug = normalizeRaceSlug(art.raceSlug);
    if (artRaceSlug === null || artRaceSlug !== targetRaceSlug) {
      const msg = `ART ${traitId} (${art.name}) belongs to race "${art.raceSlug}", not "${targetRaceSlug}".`;
      reasons.push(msg);
      invalidArts.push({ traitId, reason: msg });
      continue;
    }

    const artReplacedSeen = new Set<string>();
    const rawTargets = Array.isArray(art.replacesTraits) ? art.replacesTraits : [];
    for (const rawTarget of rawTargets) {
      const normTarget = normalizeRacialTraitTag(rawTarget);
      if (normTarget === null) {
        const msg = `ART ${traitId} (${art.name}) declares an invalid replacesTraits target: ${JSON.stringify(rawTarget)}.`;
        reasons.push(msg);
        invalidArts.push({ traitId, reason: msg });
        continue;
      }
      if (artReplacedSeen.has(normTarget)) continue;
      artReplacedSeen.add(normTarget);

      if (strict && !baseTraitSet.has(normTarget)) {
        const msg = `ART ${traitId} (${art.name}) replaces "${normTarget}", which is not in baseRacialTraits for "${targetRaceSlug}".`;
        reasons.push(msg);
        invalidArts.push({ traitId, reason: msg });
      }

      let list = replacersByBaseTrait.get(normTarget);
      if (!list) {
        list = [];
        replacersByBaseTrait.set(normTarget, list);
      }
      list.push(traitId);
    }
  }

  const conflicts: AlternateRacialTraitConflict[] = [];
  const replacedBaseTraits: string[] = [];
  const replacedSet = new Set<string>();

  for (const [baseTrait, artIds] of Array.from(replacersByBaseTrait.entries()).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    replacedBaseTraits.push(baseTrait);
    replacedSet.add(baseTrait);
    if (artIds.length >= 2) {
      const sortedArtIds = [...artIds].sort((a, b) => a.localeCompare(b));
      conflicts.push({ baseTrait, artIds: sortedArtIds });
      reasons.push(
        `Mutual-exclusivity conflict on base racial trait "${baseTrait}": replaced by ${sortedArtIds.join(", ")}.`,
      );
    }
  }

  const remainingBaseTraits = baseTraitsNormalized.filter((t) => !replacedSet.has(t));

  return {
    legal: reasons.length === 0 && conflicts.length === 0,
    raceSlug: targetRaceSlug,
    conflicts,
    replacedBaseTraits,
    remainingBaseTraits,
    invalidArts,
    reasons,
  };
}

/* -------------------------------------------------------------------------- */
/*  Character Trait Budget & Category Stacking Engine (APG p. 326)            */
/* -------------------------------------------------------------------------- */

export interface CharacterTraitRuleLike {
  readonly traitId: string;
  readonly name: string;
  readonly category: string;
}

export interface EvaluateCharacterTraitsInput {
  readonly selectedTraits: readonly CharacterTraitRuleLike[];
  readonly baseTraitBudget?: number;
  readonly hasAdditionalTraitsFeat?: boolean;
  readonly drawbackCount?: number;
  readonly maxDrawbacks?: number;
  readonly allowMultipleInCategories?: readonly string[];
}

export interface CharacterTraitCategoryConflict {
  readonly category: CanonicalTraitCategory;
  readonly traitIds: readonly string[];
}

export interface EvaluateCharacterTraitsResult {
  readonly legal: boolean;
  readonly budget: number;
  readonly used: number;
  readonly remaining: number;
  readonly appliedDrawbacks: number;
  readonly categoryConflicts: readonly CharacterTraitCategoryConflict[];
  readonly duplicateTraitIds: readonly string[];
  readonly unknownCategoryTraitIds: readonly string[];
  readonly reasons: readonly string[];
}

/**
 * Evaluate PF1e character trait legality (APG p. 326):
 * - Effective budget = `baseTraitBudget + (hasAdditionalTraitsFeat ? 2 : 0) + Math.min(maxDrawbacks, Math.max(0, drawbackCount))`.
 * - Rejects duplicate `traitId`s.
 * - Rejects unknown trait categories (fail-closed via `normalizeTraitCategory`).
 * - Rejects exceeding effective trait budget.
 * - Enforces at most 1 trait per canonical category unless explicitly exempted
 *   in `allowMultipleInCategories`.
 */
export function evaluateCharacterTraits(
  input: EvaluateCharacterTraitsInput,
): EvaluateCharacterTraitsResult {
  const baseTraitBudget = input.baseTraitBudget ?? 2;
  const hasAdditionalTraitsFeat = input.hasAdditionalTraitsFeat === true;
  const drawbackCount = input.drawbackCount ?? 0;
  const maxDrawbacks = input.maxDrawbacks ?? 1;
  const reasons: string[] = [];

  const safeBase =
    typeof baseTraitBudget === "number" && Number.isFinite(baseTraitBudget) && baseTraitBudget >= 0
      ? Math.floor(baseTraitBudget)
      : -1;
  const safeMaxDrawbacks =
    typeof maxDrawbacks === "number" && Number.isFinite(maxDrawbacks) && maxDrawbacks >= 0
      ? Math.floor(maxDrawbacks)
      : -1;
  const safeDrawbackCount =
    typeof drawbackCount === "number" && Number.isFinite(drawbackCount)
      ? Math.max(0, Math.floor(drawbackCount))
      : -1;

  if (safeBase < 0) {
    reasons.push(`Invalid baseTraitBudget: ${JSON.stringify(input.baseTraitBudget)}.`);
  }
  if (safeMaxDrawbacks < 0) {
    reasons.push(`Invalid maxDrawbacks: ${JSON.stringify(input.maxDrawbacks)}.`);
  }
  if (safeDrawbackCount < 0) {
    reasons.push(`Invalid drawbackCount: ${JSON.stringify(input.drawbackCount)}.`);
  }

  const appliedDrawbacks =
    safeDrawbackCount >= 0 && safeMaxDrawbacks >= 0
      ? Math.min(safeMaxDrawbacks, safeDrawbackCount)
      : 0;
  const budget =
    safeBase >= 0 ? safeBase + (hasAdditionalTraitsFeat ? 2 : 0) + appliedDrawbacks : 0;

  const allowedMultiple = new Set<CanonicalTraitCategory>();
  for (const rawCat of input.allowMultipleInCategories ?? []) {
    const norm = normalizeTraitCategory(rawCat);
    if (norm !== null) {
      allowedMultiple.add(norm);
    }
  }

  const seenTraitIds = new Set<string>();
  const duplicateTraitIds: string[] = [];
  const unknownCategoryTraitIds: string[] = [];
  const traitIdsByCategory = new Map<CanonicalTraitCategory, string[]>();

  for (const tr of input.selectedTraits) {
    const traitId = typeof tr.traitId === "string" ? tr.traitId.trim() : "";
    const idKey = traitId.toLowerCase();

    if (idKey.length === 0) {
      reasons.push("Character trait entry is missing a valid traitId.");
      continue;
    }

    if (seenTraitIds.has(idKey)) {
      duplicateTraitIds.push(traitId);
      reasons.push(`Duplicate character trait selection: ${traitId}.`);
      continue;
    }
    seenTraitIds.add(idKey);

    const category = normalizeTraitCategory(tr.category);
    if (category === null) {
      unknownCategoryTraitIds.push(traitId);
      reasons.push(
        `Unknown or disallowed trait category "${tr.category}" for trait ${traitId} (${tr.name}).`,
      );
      continue;
    }

    let list = traitIdsByCategory.get(category);
    if (!list) {
      list = [];
      traitIdsByCategory.set(category, list);
    }
    list.push(traitId);
  }

  const categoryConflicts: CharacterTraitCategoryConflict[] = [];
  for (const [category, traitIds] of Array.from(traitIdsByCategory.entries()).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (traitIds.length >= 2 && !allowedMultiple.has(category)) {
      const sortedIds = [...traitIds].sort((a, b) => a.localeCompare(b));
      categoryConflicts.push({ category, traitIds: sortedIds });
      reasons.push(
        `Trait category conflict in "${category}": multiple traits selected (${sortedIds.join(", ")}).`,
      );
    }
  }

  const used = input.selectedTraits.length;
  if (used > budget) {
    reasons.push(`Trait budget exceeded: selected ${used} trait(s), budget is ${budget}.`);
  }

  return {
    legal: reasons.length === 0 && categoryConflicts.length === 0,
    budget,
    used,
    remaining: budget - used,
    appliedDrawbacks,
    categoryConflicts,
    duplicateTraitIds,
    unknownCategoryTraitIds,
    reasons,
  };
}

/* -------------------------------------------------------------------------- */
/*  Race Catalog & Racial-Trait Linkage Summary                               */
/* -------------------------------------------------------------------------- */

export interface RaceCatalogEntryLike {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
}

export interface PerRaceTraitSummary {
  readonly slug: string;
  readonly name: string;
  readonly totalRacialTraits: number;
  readonly alternateRacialTraits: number;
  readonly baseRacialTraits: number;
}

export interface RaceCatalogSummary {
  readonly totalRaces: number;
  readonly totalRacialTraitEntries: number;
  readonly totalAlternateRacialTraits: number;
  readonly racesWithArts: number;
  readonly racesWithoutArts: readonly string[];
  readonly matchedTraitRaceSlugs: readonly string[];
  readonly unmatchedTraitRaceSlugs: readonly string[];
  readonly perRace: readonly PerRaceTraitSummary[];
}

/**
 * Compute per-race racial trait & ART counts and verify how cleanly
 * `compiled_races_catalog.json` slugs link to `compiled_trait_rules.json`
 * `raceSlug` values.
 */
export function getRaceCatalogSummary(
  races: readonly RaceCatalogEntryLike[],
  racialTraits: readonly RacialTraitRuleLike[],
): RaceCatalogSummary {
  const raceBySlug = new Map<string, RaceCatalogEntryLike>();
  for (const race of races) {
    const slug = normalizeRaceSlug(race.slug);
    if (slug !== null && !raceBySlug.has(slug)) {
      raceBySlug.set(slug, race);
    }
  }

  const countsBySlug = new Map<string, { total: number; alt: number; base: number }>();
  const traitRaceSlugs = new Set<string>();
  let totalAlt = 0;

  for (const rt of racialTraits) {
    const slug = normalizeRaceSlug(rt.raceSlug);
    if (slug === null) continue;
    traitRaceSlugs.add(slug);
    let bucket = countsBySlug.get(slug);
    if (!bucket) {
      bucket = { total: 0, alt: 0, base: 0 };
      countsBySlug.set(slug, bucket);
    }
    bucket.total += 1;
    if (rt.isAlternate) {
      bucket.alt += 1;
      totalAlt += 1;
    } else {
      bucket.base += 1;
    }
  }

  const perRace: PerRaceTraitSummary[] = [];
  const racesWithoutArts: string[] = [];
  let racesWithArts = 0;

  for (const [slug, race] of Array.from(raceBySlug.entries()).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const bucket = countsBySlug.get(slug) ?? { total: 0, alt: 0, base: 0 };
    if (bucket.alt > 0) {
      racesWithArts += 1;
    } else {
      racesWithoutArts.push(slug);
    }
    perRace.push({
      slug,
      name: race.name,
      totalRacialTraits: bucket.total,
      alternateRacialTraits: bucket.alt,
      baseRacialTraits: bucket.base,
    });
  }

  const matchedTraitRaceSlugs: string[] = [];
  const unmatchedTraitRaceSlugs: string[] = [];
  for (const slug of Array.from(traitRaceSlugs).sort((a, b) => a.localeCompare(b))) {
    if (raceBySlug.has(slug)) {
      matchedTraitRaceSlugs.push(slug);
    } else {
      unmatchedTraitRaceSlugs.push(slug);
    }
  }

  return {
    totalRaces: raceBySlug.size,
    totalRacialTraitEntries: racialTraits.length,
    totalAlternateRacialTraits: totalAlt,
    racesWithArts,
    racesWithoutArts,
    matchedTraitRaceSlugs,
    unmatchedTraitRaceSlugs,
    perRace,
  };
}
