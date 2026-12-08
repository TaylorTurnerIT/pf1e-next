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

export interface ArchetypeConflict {
  readonly baseClassTag: string;
  readonly featureTag: string;
  readonly archetypeA: string;
  readonly archetypeB: string;
  readonly conflictingLevels: readonly number[] | "all";
  readonly reason: "overlap-replace-replace" | "overlap-replace-alter" | "overlap-alter-alter";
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
  readonly activeFeatures: readonly ResolvedClassFeature[];
  readonly removedFeatureTags: ReadonlySet<string>;
  readonly patchRules: readonly PF1RuleElementSource[];
  readonly classOverrides: ReadonlyMap<string, NonNullable<ArchetypeReplaceRule["overrides"]>>;
}

interface FeatureClaim {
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

  const conflicts: ArchetypeConflict[] = [];
  const claimsByClassFeature = new Map<string, FeatureClaim[]>();

  const registerClaim = (
    baseClassTag: string,
    featureTag: string,
    archetypeTag: string,
    kind: "replace" | "alter",
    levels: readonly number[] | "all",
  ) => {
    const key = `${baseClassTag}::${featureTag}`;
    let claims = claimsByClassFeature.get(key);
    if (!claims) {
      claims = [];
      claimsByClassFeature.set(key, claims);
    }

    for (let i = 0; i < claims.length; i += 1) {
      const prior = claims[i]!;
      if (prior.archetypeTag === archetypeTag) continue;
      const overlap = levelsOverlap(prior.levels, levels);
      if (overlap !== null) {
        let reason: ArchetypeConflict["reason"] = "overlap-alter-alter";
        if (prior.kind === "replace" && kind === "replace") {
          reason = "overlap-replace-replace";
        } else if (prior.kind === "replace" || kind === "replace") {
          reason = "overlap-replace-alter";
        }
        conflicts.push({
          baseClassTag,
          featureTag,
          archetypeA: prior.archetypeTag,
          archetypeB: archetypeTag,
          conflictingLevels: overlap,
          reason,
        });
      }
    }

    claims.push({ archetypeTag, kind, levels });
  };

  for (let i = 0; i < activeRules.length; i += 1) {
    const rule = activeRules[i]!;
    const archTag = rule.sourceTag ?? rule.label ?? rule.id ?? `archetype-${i}`;

    for (let j = 0; j < rule.replaces.length; j += 1) {
      const rep = rule.replaces[j]!;
      registerClaim(
        rule.baseClassTag,
        rep.featureTag,
        archTag,
        "replace",
        rep.atLevels && rep.atLevels.length > 0 ? rep.atLevels : "all",
      );
    }
    for (let j = 0; j < rule.alters.length; j += 1) {
      const alt = rule.alters[j]!;
      registerClaim(rule.baseClassTag, alt.featureTag, archTag, "alter", "all");
    }
  }

  // Build effective feature list
  const removedFeatureTags = new Set<string>();
  const patchRules: PF1RuleElementSource[] = [];
  const activeFeatures: ResolvedClassFeature[] = [];
  const classOverrides = new Map<string, NonNullable<ArchetypeReplaceRule["overrides"]>>();

  // Index replacements & alterations by class::feature
  const fullReplacements = new Set<string>();
  const partialReplacedLevels = new Map<string, Set<number>>();
  const delayByKey = new Map<string, number>();
  const removedSubfeaturesByKey = new Map<string, Set<string>>();

  for (let i = 0; i < activeRules.length; i += 1) {
    const rule = activeRules[i]!;
    for (let j = 0; j < rule.replaces.length; j += 1) {
      const rep = rule.replaces[j]!;
      const key = `${rule.baseClassTag}::${rep.featureTag}`;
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

    for (let j = 0; j < rule.alters.length; j += 1) {
      const alt = rule.alters[j]!;
      const key = `${rule.baseClassTag}::${alt.featureTag}`;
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
      const prev = classOverrides.get(rule.baseClassTag) ?? {};
      classOverrides.set(rule.baseClassTag, { ...prev, ...rule.overrides });
    }
  }

  for (let i = 0; i < baseFeatures.length; i += 1) {
    const feat = baseFeatures[i]!;
    const key = `${feat.classTag}::${feat.featureTag}`;
    const clsLevel = classLevels[feat.classTag] ?? 0;

    if (fullReplacements.has(key)) continue;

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

  // Add archetype-granted features unlocked at current class level
  for (let i = 0; i < activeRules.length; i += 1) {
    const rule = activeRules[i]!;
    const clsLevel = classLevels[rule.baseClassTag] ?? 0;
    const archTag = rule.sourceTag ?? rule.label ?? rule.id ?? `archetype-${i}`;

    for (let j = 0; j < rule.adds.length; j += 1) {
      const added = rule.adds[j]!;
      if (clsLevel < added.level) continue;
      activeFeatures.push({
        classTag: rule.baseClassTag,
        featureTag: added.featureTag,
        minLevel: added.level,
        activeLevels: null,
        removedSubfeatures: [],
        addedByArchetype: archTag,
        uuid: added.uuid,
      });
    }
  }

  return {
    conflicts,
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
