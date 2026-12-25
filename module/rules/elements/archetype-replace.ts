/**
 * Rule Element 6: ArchetypeReplace
 *
 * First-class PF1e class feature swap, level-delay, and multi-archetype conflict
 * detection engine mirroring Z3 axioms A_ARCH_01–A_ARCH_03.
 */

import {
  SpecificityTier,
  type ArchetypeReplaceRule,
  type PF1RuleElementSource,
  type RollContext,
  type RulesetVariant,
} from "../../engine/types";
import { evaluatePredicates, matchesRulesetScope } from "../formula";
import {
  isAbilityKey,
  isFiniteNumber,
  isNonEmptyString,
  isPF1RuleElementKey,
  isPlainObject,
  isPositiveInteger,
  normalizeBaseFields,
  validateBaseRuleFields,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const BAB_RATES = new Set<string>(["low", "med", "high"]);

const BASE_TO_UNCHAINED_CLASS: Readonly<Record<string, string>> = Object.freeze({
  barbarian: "unchained_barbarian",
  monk: "unchained_monk",
  rogue: "unchained_rogue",
  summoner: "unchained_summoner",
});

function normalizeArchClassTag(raw: string): string {
  const lower = raw.trim().toLowerCase();
  const stripped = lower.startsWith("class:") ? lower.slice(6) : lower;
  return stripped.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function normalizeArchFeatureTag(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function shortArchFeatureSlug(raw: string): string {
  const norm = normalizeArchFeatureTag(raw);
  const idx = norm.lastIndexOf(":");
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"ArchetypeReplace"> = Object.freeze({
  key: "ArchetypeReplace",
  stage: 1,
  specificityTier: SpecificityTier.ARCHETYPE_OVERRIDE,
  summary: "Class feature swap, delay, and overlap conflict resolution.",
});

export const ARCHETYPE_REPLACE_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<ArchetypeReplaceRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "ArchetypeReplace", errors)) {
    return { valid: false, errors };
  }

  if (!isNonEmptyString(source.baseClassTag)) {
    errors.push("baseClassTag must be a non-empty string");
  }

  if (
    source.unchainedMonkCompatible !== undefined &&
    typeof source.unchainedMonkCompatible !== "boolean"
  ) {
    errors.push("unchainedMonkCompatible must be a boolean");
  }

  if (!Array.isArray(source.replaces)) {
    errors.push("replaces must be an array");
  } else {
    for (let i = 0; i < source.replaces.length; i += 1) {
      const entry = source.replaces[i];
      if (!isPlainObject(entry)) {
        errors.push(`replaces[${i}] must be an object`);
        continue;
      }
      if (!isNonEmptyString(entry.featureTag)) {
        errors.push(`replaces[${i}].featureTag must be a non-empty string`);
      }
      if (entry.atLevels !== undefined) {
        if (!Array.isArray(entry.atLevels) || entry.atLevels.length === 0) {
          errors.push(`replaces[${i}].atLevels must be a non-empty array of positive integers`);
        } else {
          for (let j = 0; j < entry.atLevels.length; j += 1) {
            if (!isPositiveInteger(entry.atLevels[j])) {
              errors.push(`replaces[${i}].atLevels[${j}] must be a positive integer`);
            }
          }
        }
      }
    }
  }

  if (!Array.isArray(source.alters)) {
    errors.push("alters must be an array");
  } else {
    for (let i = 0; i < source.alters.length; i += 1) {
      const entry = source.alters[i];
      if (!isPlainObject(entry)) {
        errors.push(`alters[${i}] must be an object`);
        continue;
      }
      if (!isNonEmptyString(entry.featureTag)) {
        errors.push(`alters[${i}].featureTag must be a non-empty string`);
      }
      if (entry.delayToLevel !== undefined && !isPositiveInteger(entry.delayToLevel)) {
        errors.push(`alters[${i}].delayToLevel must be a positive integer`);
      }
      if (entry.removeSubfeatures !== undefined) {
        if (!Array.isArray(entry.removeSubfeatures)) {
          errors.push(`alters[${i}].removeSubfeatures must be an array of strings`);
        } else {
          for (let j = 0; j < entry.removeSubfeatures.length; j += 1) {
            if (!isNonEmptyString(entry.removeSubfeatures[j])) {
              errors.push(`alters[${i}].removeSubfeatures[${j}] must be a non-empty string`);
            }
          }
        }
      }
      if (entry.patchRules !== undefined) {
        if (!Array.isArray(entry.patchRules)) {
          errors.push(`alters[${i}].patchRules must be an array of rule elements`);
        } else {
          for (let j = 0; j < entry.patchRules.length; j += 1) {
            const pr = entry.patchRules[j];
            if (!isPlainObject(pr) || !isPF1RuleElementKey(pr.key)) {
              errors.push(`alters[${i}].patchRules[${j}] must be an object with a valid Rule Element key`);
            }
          }
        }
      }
    }
  }

  if (!Array.isArray(source.adds)) {
    errors.push("adds must be an array");
  } else {
    for (let i = 0; i < source.adds.length; i += 1) {
      const entry = source.adds[i];
      if (!isPlainObject(entry)) {
        errors.push(`adds[${i}] must be an object`);
        continue;
      }
      if (!isNonEmptyString(entry.uuid)) {
        errors.push(`adds[${i}].uuid must be a non-empty string`);
      }
      if (!isNonEmptyString(entry.featureTag)) {
        errors.push(`adds[${i}].featureTag must be a non-empty string`);
      }
      if (!isPositiveInteger(entry.level)) {
        errors.push(`adds[${i}].level must be a positive integer`);
      }
    }
  }

  if (source.optionalSwaps !== undefined) {
    if (!Array.isArray(source.optionalSwaps)) {
      errors.push("optionalSwaps must be an array");
    } else {
      for (let i = 0; i < source.optionalSwaps.length; i += 1) {
        const entry = source.optionalSwaps[i];
        if (!isPlainObject(entry)) {
          errors.push(`optionalSwaps[${i}] must be an object`);
          continue;
        }
        if (!isNonEmptyString(entry.featureTag)) {
          errors.push(`optionalSwaps[${i}].featureTag must be a non-empty string`);
        }
        if (!isNonEmptyString(entry.replacementFeatureTag)) {
          errors.push(`optionalSwaps[${i}].replacementFeatureTag must be a non-empty string`);
        }
        if (entry.atLevels !== undefined) {
          if (!Array.isArray(entry.atLevels) || entry.atLevels.length === 0) {
            errors.push(`optionalSwaps[${i}].atLevels must be a non-empty array of positive integers`);
          } else {
            for (let j = 0; j < entry.atLevels.length; j += 1) {
              if (!isPositiveInteger(entry.atLevels[j])) {
                errors.push(`optionalSwaps[${i}].atLevels[${j}] must be a positive integer`);
              }
            }
          }
        }
        if (entry.level !== undefined && !isPositiveInteger(entry.level)) {
          errors.push(`optionalSwaps[${i}].level must be a positive integer`);
        }
        if (entry.uuid !== undefined && !isNonEmptyString(entry.uuid)) {
          errors.push(`optionalSwaps[${i}].uuid must be a non-empty string`);
        }
        if (entry.chosen !== undefined && typeof entry.chosen !== "boolean") {
          errors.push(`optionalSwaps[${i}].chosen must be a boolean`);
        }
      }
    }
  }

  if (source.overrides !== undefined) {
    if (!isPlainObject(source.overrides)) {
      errors.push("overrides must be an object");
    } else {
      const ov = source.overrides;
      if (ov.hd !== undefined && !isPositiveInteger(ov.hd)) {
        errors.push("overrides.hd must be a positive integer");
      }
      if (ov.babRate !== undefined && (typeof ov.babRate !== "string" || !BAB_RATES.has(ov.babRate))) {
        errors.push('overrides.babRate must be "low", "med", or "high"');
      }
      if (ov.skillsPerLevelDelta !== undefined && (!isFiniteNumber(ov.skillsPerLevelDelta) || !Number.isInteger(ov.skillsPerLevelDelta))) {
        errors.push("overrides.skillsPerLevelDelta must be an integer");
      }
      if (ov.alignmentAllowed !== undefined) {
        if (!Array.isArray(ov.alignmentAllowed) || !ov.alignmentAllowed.every(isNonEmptyString)) {
          errors.push("overrides.alignmentAllowed must be an array of non-empty strings");
        }
      }
      if (ov.castingAbility !== undefined && !isAbilityKey(ov.castingAbility)) {
        errors.push("overrides.castingAbility must be a valid AbilityKey");
      }
      if (ov.classSkillsAdd !== undefined) {
        if (!Array.isArray(ov.classSkillsAdd) || !ov.classSkillsAdd.every(isNonEmptyString)) {
          errors.push("overrides.classSkillsAdd must be an array of non-empty strings");
        }
      }
      if (ov.classSkillsRemove !== undefined) {
        if (!Array.isArray(ov.classSkillsRemove) || !ov.classSkillsRemove.every(isNonEmptyString)) {
          errors.push("overrides.classSkillsRemove must be an array of non-empty strings");
        }
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as ArchetypeReplaceRule;
  const normalized: ArchetypeReplaceRule = normalizeBaseFields(
    {
      ...raw,
      baseClassTag: raw.baseClassTag.trim(),
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateArchetypeReplace = validateRuleElement;

export function isArchetypeReplaceRule(source: unknown): source is ArchetypeReplaceRule {
  return validateRuleElement(source).valid;
}

export interface ClassFeatureDescriptor {
  readonly classTag: string;
  readonly featureTag: string;
  readonly minLevel: number;
  readonly atLevels?: readonly number[];
  readonly subfeatures?: readonly string[];
  readonly uuid?: string;
}

export type ArchetypeConflictKind =
  | "overlap-replace-replace"
  | "overlap-replace-alter"
  | "overlap-alter-alter"
  | "orphan-archetype"
  | "duplicate-archetype"
  | "unchained-monk-incompatible";

export interface ArchetypeConflict {
  readonly baseClassTag: string;
  readonly featureTag: string;
  readonly archetypeA: string;
  readonly archetypeB: string;
  readonly conflictingLevels: readonly number[] | "all";
  readonly reason: "overlap-replace-replace" | "overlap-replace-alter" | "overlap-alter-alter";
  readonly conflictKind?: ArchetypeConflictKind;
}

export interface RejectedArchetypeNotice {
  readonly archetypeTag: string;
  readonly baseClassTag: string;
  readonly reason: "orphan-archetype" | "duplicate-archetype" | "unchained-monk-incompatible";
}

export interface ResolvedClassFeature {
  readonly classTag: string;
  readonly featureTag: string;
  readonly minLevel: number;
  readonly activeLevels: readonly number[] | null;
  readonly removedSubfeatures: readonly string[];
  readonly addedByArchetype?: string;
  readonly uuid?: string;
}

export interface ArchetypeResolution {
  readonly conflicts: readonly ArchetypeConflict[];
  readonly rejectedArchetypes: readonly RejectedArchetypeNotice[];
  readonly activeFeatures: readonly ResolvedClassFeature[];
  readonly removedFeatureTags: ReadonlySet<string>;
  readonly patchRules: readonly PF1RuleElementSource[];
  readonly classOverrides: ReadonlyMap<string, NonNullable<ArchetypeReplaceRule["overrides"]>>;
}

interface FeatureClaim {
  readonly ruleIndex: number;
  readonly archetypeTag: string;
  readonly kind: "replace" | "alter";
  readonly levels: readonly number[] | "all";
}

function levelsOverlap(
  a: readonly number[] | "all",
  b: readonly number[] | "all",
): readonly number[] | "all" | null {
  if (a === "all" || b === "all") return "all";
  const setB = new Set(b);
  const intersection = a.filter((lvl) => setB.has(lvl));
  return intersection.length > 0 ? intersection : null;
}

function mergeClassOverrides(
  prev: NonNullable<ArchetypeReplaceRule["overrides"]> | undefined,
  next: NonNullable<ArchetypeReplaceRule["overrides"]>,
): NonNullable<ArchetypeReplaceRule["overrides"]> {
  if (!prev) {
    return {
      ...next,
      ...(next.alignmentAllowed ? { alignmentAllowed: [...next.alignmentAllowed] } : {}),
      ...(next.classSkillsAdd ? { classSkillsAdd: [...new Set(next.classSkillsAdd)] } : {}),
      ...(next.classSkillsRemove ? { classSkillsRemove: [...new Set(next.classSkillsRemove)] } : {}),
    };
  }

  let alignmentAllowed = prev.alignmentAllowed ? [...prev.alignmentAllowed] : undefined;
  if (next.alignmentAllowed !== undefined) {
    if (alignmentAllowed === undefined) {
      alignmentAllowed = [...next.alignmentAllowed];
    } else {
      const nextNorm = new Set(next.alignmentAllowed.map((a) => a.trim().toLowerCase()));
      alignmentAllowed = alignmentAllowed.filter((a) => nextNorm.has(a.trim().toLowerCase()));
    }
  }

  let classSkillsAdd = prev.classSkillsAdd ? [...prev.classSkillsAdd] : undefined;
  if (next.classSkillsAdd !== undefined) {
    classSkillsAdd = [...new Set([...(classSkillsAdd ?? []), ...next.classSkillsAdd])];
  }

  let classSkillsRemove = prev.classSkillsRemove ? [...prev.classSkillsRemove] : undefined;
  if (next.classSkillsRemove !== undefined) {
    classSkillsRemove = [...new Set([...(classSkillsRemove ?? []), ...next.classSkillsRemove])];
  }

  const skillsPerLevelDelta =
    prev.skillsPerLevelDelta !== undefined || next.skillsPerLevelDelta !== undefined
      ? (prev.skillsPerLevelDelta ?? 0) + (next.skillsPerLevelDelta ?? 0)
      : undefined;

  return {
    ...prev,
    ...next,
    ...(alignmentAllowed !== undefined ? { alignmentAllowed } : {}),
    ...(classSkillsAdd !== undefined ? { classSkillsAdd } : {}),
    ...(classSkillsRemove !== undefined ? { classSkillsRemove } : {}),
    ...(skillsPerLevelDelta !== undefined ? { skillsPerLevelDelta } : {}),
  };
}

export function evaluateArchetypeReplacements(
  rules: readonly ArchetypeReplaceRule[],
  baseFeatures: readonly ClassFeatureDescriptor[],
  classLevels: Readonly<Record<string, number>>,
  context: RollContext,
  rulesetVariant: RulesetVariant = "paizo_1pp",
): ArchetypeResolution {
  const activeRules = rules.filter(
    (r) => !r.ignored && matchesRulesetScope(r.rulesetScope, rulesetVariant) && evaluatePredicates(r.predicate, context),
  );

  // Normalize class levels map (combining aliases cleanly)
  const normClassLevels = new Map<string, number>();
  for (const [rawCls, lvl] of Object.entries(classLevels)) {
    if (!(lvl > 0)) continue;
    const normCls = normalizeArchClassTag(rawCls);
    normClassLevels.set(normCls, Math.max(normClassLevels.get(normCls) ?? 0, lvl));
  }

  const conflicts: ArchetypeConflict[] = [];
  const rejectedArchetypes: RejectedArchetypeNotice[] = [];
  const claimsByClassFeature = new Map<string, FeatureClaim[]>();

  const registerClaim = (
    effectiveClass: string,
    rawFeatureTag: string,
    ruleIndex: number,
    archetypeTag: string,
    kind: "replace" | "alter",
    levels: readonly number[] | "all",
  ) => {
    const featSlug = shortArchFeatureSlug(rawFeatureTag);
    const key = `${effectiveClass}::${featSlug}`;
    let claims = claimsByClassFeature.get(key);
    if (!claims) {
      claims = [];
      claimsByClassFeature.set(key, claims);
    }

    for (let i = 0; i < claims.length; i += 1) {
      const prior = claims[i]!;
      // Same single rule instance touching a feature twice (e.g. partial replace + alter) is allowed;
      // two separate rule instances (including duplicates of the same archetype!) MUST conflict.
      if (prior.ruleIndex === ruleIndex) continue;
      const overlap = levelsOverlap(prior.levels, levels);
      if (overlap !== null) {
        let reason: ArchetypeConflict["reason"] = "overlap-alter-alter";
        if (prior.kind === "replace" && kind === "replace") {
          reason = "overlap-replace-replace";
        } else if (prior.kind === "replace" || kind === "replace") {
          reason = "overlap-replace-alter";
        }
        conflicts.push({
          baseClassTag: effectiveClass,
          featureTag: rawFeatureTag,
          archetypeA: prior.archetypeTag,
          archetypeB: archetypeTag,
          conflictingLevels: overlap,
          reason,
          conflictKind: prior.archetypeTag === archetypeTag ? "duplicate-archetype" : reason,
        });
      }
    }

    claims.push({ ruleIndex, archetypeTag, kind, levels });
  };

  interface AcceptedRuleEntry {
    readonly ruleIndex: number;
    readonly rule: ArchetypeReplaceRule;
    readonly archTag: string;
    readonly normBaseClass: string;
    readonly effectiveClass: string;
  }

  const acceptedRules: AcceptedRuleEntry[] = [];
  const seenArchetypeByClass = new Map<string, string>();

  // Pass 1: Validate class ownership (orphan check), Unchained bridging + A_ARCH_03, and duplicate rejection
  for (let i = 0; i < activeRules.length; i += 1) {
    const rule = activeRules[i]!;
    const archTag = rule.sourceTag ?? rule.label ?? rule.id ?? `archetype-${i}`;
    const normBase = normalizeArchClassTag(rule.baseClassTag);
    const unchainedCounterpart = BASE_TO_UNCHAINED_CLASS[normBase];
    const hasBaseLevel = (normClassLevels.get(normBase) ?? 0) > 0;
    const hasUnchainedLevel =
      unchainedCounterpart !== undefined && (normClassLevels.get(unchainedCounterpart) ?? 0) > 0;

    // A_ARCH_03: Base Monk archetypes marked unchainedMonkCompatible === false cannot apply to Unchained Monk
    if (normBase === "monk" && hasUnchainedLevel && !hasBaseLevel && rule.unchainedMonkCompatible === false) {
      rejectedArchetypes.push({
        archetypeTag: archTag,
        baseClassTag: "unchained_monk",
        reason: "unchained-monk-incompatible",
      });
      conflicts.push({
        baseClassTag: "unchained_monk",
        featureTag: "class_chassis:unchained_monk",
        archetypeA: archTag,
        archetypeB: "unchained_monk",
        conflictingLevels: "all",
        reason: "overlap-replace-replace",
        conflictKind: "unchained-monk-incompatible",
      });
      continue;
    }

    // Resolve effective target class (bridging base archetype -> Unchained class when actor has Unchained levels)
    let effectiveClass: string | null = null;
    if (hasBaseLevel) {
      effectiveClass = normBase;
    } else if (hasUnchainedLevel && unchainedCounterpart) {
      effectiveClass = unchainedCounterpart;
    }

    if (!effectiveClass) {
      // Orphan archetype: actor has 0 levels in baseClassTag and its Unchained counterpart!
      rejectedArchetypes.push({
        archetypeTag: archTag,
        baseClassTag: normBase,
        reason: "orphan-archetype",
      });
      conflicts.push({
        baseClassTag: normBase,
        featureTag: "__orphan_archetype__",
        archetypeA: archTag,
        archetypeB: normBase,
        conflictingLevels: "all",
        reason: "overlap-replace-replace",
        conflictKind: "orphan-archetype",
      });
      continue;
    }

    // Duplicate archetype check (reject taking the same archetype twice on the same class)
    const dupKey = `${effectiveClass}::${archTag.trim().toLowerCase()}`;
    if (seenArchetypeByClass.has(dupKey)) {
      rejectedArchetypes.push({
        archetypeTag: archTag,
        baseClassTag: effectiveClass,
        reason: "duplicate-archetype",
      });
      conflicts.push({
        baseClassTag: effectiveClass,
        featureTag: "__duplicate_archetype__",
        archetypeA: archTag,
        archetypeB: archTag,
        conflictingLevels: "all",
        reason: "overlap-replace-replace",
        conflictKind: "duplicate-archetype",
      });
      continue;
    }
    seenArchetypeByClass.set(dupKey, archTag);

    acceptedRules.push({
      ruleIndex: i,
      rule,
      archTag,
      normBaseClass: normBase,
      effectiveClass,
    });
  }

  // Pass 2: Register feature claims for accepted rules (including chosen optionalSwaps)
  for (let i = 0; i < acceptedRules.length; i += 1) {
    const entry = acceptedRules[i]!;
    const { rule, archTag, effectiveClass, ruleIndex } = entry;

    for (let j = 0; j < rule.replaces.length; j += 1) {
      const rep = rule.replaces[j]!;
      registerClaim(
        effectiveClass,
        rep.featureTag,
        ruleIndex,
        archTag,
        "replace",
        rep.atLevels && rep.atLevels.length > 0 ? rep.atLevels : "all",
      );
    }
    for (let j = 0; j < rule.alters.length; j += 1) {
      const alt = rule.alters[j]!;
      registerClaim(effectiveClass, alt.featureTag, ruleIndex, archTag, "alter", "all");
    }
    for (let j = 0; j < (rule.optionalSwaps ?? []).length; j += 1) {
      const swap = rule.optionalSwaps![j]!;
      if (swap.chosen === false) continue;
      registerClaim(
        effectiveClass,
        swap.featureTag,
        ruleIndex,
        archTag,
        "replace",
        swap.atLevels && swap.atLevels.length > 0 ? swap.atLevels : "all",
      );
    }
  }

  // Build effective feature list strictly from accepted (non-orphan, non-duplicate, A_ARCH_03-legal) rules
  const removedFeatureTags = new Set<string>();
  const patchRules: PF1RuleElementSource[] = [];
  const activeFeatures: ResolvedClassFeature[] = [];
  const classOverrides = new Map<string, NonNullable<ArchetypeReplaceRule["overrides"]>>();

  // Index replacements & alterations by normalized effectiveClass::shortFeatureSlug
  const fullReplacements = new Set<string>();
  const partialReplacedLevels = new Map<string, Set<number>>();
  const delayByKey = new Map<string, number>();
  const removedSubfeaturesByKey = new Map<string, Set<string>>();

  for (let i = 0; i < acceptedRules.length; i += 1) {
    const { rule, effectiveClass } = acceptedRules[i]!;
    for (let j = 0; j < rule.replaces.length; j += 1) {
      const rep = rule.replaces[j]!;
      const key = `${effectiveClass}::${shortArchFeatureSlug(rep.featureTag)}`;
      if (!rep.atLevels || rep.atLevels.length === 0) {
        fullReplacements.add(key);
        removedFeatureTags.add(rep.featureTag);
      } else {
        let lvlSet = partialReplacedLevels.get(key);
        if (!lvlSet) {
          lvlSet = new Set<number>();
          partialReplacedLevels.set(key, lvlSet);
        }
        for (const lvl of rep.atLevels) lvlSet.add(lvl);
      }
    }

    for (let j = 0; j < (rule.optionalSwaps ?? []).length; j += 1) {
      const swap = rule.optionalSwaps![j]!;
      if (swap.chosen === false) continue;
      const key = `${effectiveClass}::${shortArchFeatureSlug(swap.featureTag)}`;
      if (!swap.atLevels || swap.atLevels.length === 0) {
        fullReplacements.add(key);
        removedFeatureTags.add(swap.featureTag);
      } else {
        let lvlSet = partialReplacedLevels.get(key);
        if (!lvlSet) {
          lvlSet = new Set<number>();
          partialReplacedLevels.set(key, lvlSet);
        }
        for (const lvl of swap.atLevels) lvlSet.add(lvl);
      }
    }

    for (let j = 0; j < rule.alters.length; j += 1) {
      const alt = rule.alters[j]!;
      const key = `${effectiveClass}::${shortArchFeatureSlug(alt.featureTag)}`;
      if (alt.delayToLevel !== undefined) {
        const currentDelay = delayByKey.get(key) ?? 0;
        delayByKey.set(key, Math.max(currentDelay, alt.delayToLevel));
      }
      if (alt.removeSubfeatures) {
        let subSet = removedSubfeaturesByKey.get(key);
        if (!subSet) {
          subSet = new Set<string>();
          removedSubfeaturesByKey.set(key, subSet);
        }
        for (const sub of alt.removeSubfeatures) subSet.add(sub);
      }
      if (alt.patchRules) {
        for (const pr of alt.patchRules) {
          patchRules.push(pr);
        }
      }
    }

    if (rule.overrides) {
      classOverrides.set(
        effectiveClass,
        mergeClassOverrides(classOverrides.get(effectiveClass), rule.overrides),
      );
    }
  }

  for (let i = 0; i < baseFeatures.length; i += 1) {
    const feat = baseFeatures[i]!;
    const featClsNorm = normalizeArchClassTag(feat.classTag);
    const clsLevel = normClassLevels.get(featClsNorm) ?? 0;
    if (clsLevel <= 0) continue;

    const featSlug = shortArchFeatureSlug(feat.featureTag);
    const key = `${featClsNorm}::${featSlug}`;

    if (fullReplacements.has(key)) {
      removedFeatureTags.add(feat.featureTag);
      continue;
    }

    const effectiveMinLevel = Math.max(feat.minLevel, delayByKey.get(key) ?? feat.minLevel);
    if (clsLevel < effectiveMinLevel) continue;

    const replacedLvls = partialReplacedLevels.get(key);
    let remainingLevels: number[] | null = null;
    if (feat.atLevels) {
      remainingLevels = feat.atLevels.filter((lvl) => lvl <= clsLevel && !replacedLvls?.has(lvl));
      if (remainingLevels.length === 0) {
        removedFeatureTags.add(feat.featureTag);
        continue;
      }
    } else if (replacedLvls && replacedLvls.has(effectiveMinLevel)) {
      // Partial replacement matching this feature's unlock level even when feat.atLevels is omitted
      removedFeatureTags.add(feat.featureTag);
      continue;
    }

    activeFeatures.push({
      classTag: feat.classTag,
      featureTag: feat.featureTag,
      minLevel: effectiveMinLevel,
      activeLevels: remainingLevels,
      removedSubfeatures: [...(removedSubfeaturesByKey.get(key) ?? [])],
      ...(feat.uuid !== undefined ? { uuid: feat.uuid } : {}),
    });
  }

  // Add archetype-granted features (and chosen optionalSwaps) unlocked at current class level
  for (let i = 0; i < acceptedRules.length; i += 1) {
    const { rule, archTag, effectiveClass } = acceptedRules[i]!;
    const clsLevel = normClassLevels.get(effectiveClass) ?? 0;

    for (let j = 0; j < rule.adds.length; j += 1) {
      const added = rule.adds[j]!;
      if (clsLevel < added.level) continue;
      activeFeatures.push({
        classTag: effectiveClass,
        featureTag: added.featureTag,
        minLevel: added.level,
        activeLevels: null,
        removedSubfeatures: [],
        addedByArchetype: archTag,
        uuid: added.uuid,
      });
    }

    for (let j = 0; j < (rule.optionalSwaps ?? []).length; j += 1) {
      const swap = rule.optionalSwaps![j]!;
      if (swap.chosen === false) continue;
      const swapLvl = swap.level ?? swap.atLevels?.[0] ?? 1;
      if (clsLevel < swapLvl) continue;
      activeFeatures.push({
        classTag: effectiveClass,
        featureTag: swap.replacementFeatureTag,
        minLevel: swapLvl,
        activeLevels: null,
        removedSubfeatures: [],
        addedByArchetype: archTag,
        ...(swap.uuid !== undefined ? { uuid: swap.uuid } : {}),
      });
    }
  }

  return {
    conflicts,
    rejectedArchetypes,
    activeFeatures,
    removedFeatureTags,
    patchRules,
    classOverrides,
  };
}

export const ArchetypeReplaceProcessor: RuleElementProcessor<ArchetypeReplaceRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isArchetypeReplaceRule,
  validateRuleElement,
});
