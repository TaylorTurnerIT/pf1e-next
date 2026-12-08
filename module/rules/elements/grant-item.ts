/**
 * Rule Element 5: GrantItem
 *
 * Declarative feature, bonus feat, and ephemeral item granting during Stage 1.
 */

import {
  SpecificityTier,
  type GrantItemRule,
  type RollContext,
  type RulesetVariant,
} from "../../engine/types";
import {
  evaluatePredicates,
  interpolateChoiceTemplate,
  matchesRulesetScope,
} from "../formula";
import {
  isNonEmptyString,
  isPlainObject,
  isPositiveInteger,
  normalizeBaseFields,
  validateBaseRuleFields,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const GRANTEE_DELETE_ACTIONS = new Set<string>(["cascade", "detach", "restrict"]);
const GRANTER_DELETE_ACTIONS = new Set<string>(["cascade", "detach"]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"GrantItem"> = Object.freeze({
  key: "GrantItem",
  stage: 1,
  specificityTier: SpecificityTier.CLASS_FEATURE,
  summary: "Declarative feature, bonus feat, and ephemeral item granting.",
});

export const GRANT_ITEM_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<GrantItemRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "GrantItem", errors)) {
    return { valid: false, errors };
  }

  if (!isNonEmptyString(source.uuid)) {
    errors.push("uuid must be a non-empty string");
  }
  if (source.minLevel !== undefined && !isPositiveInteger(source.minLevel)) {
    errors.push("minLevel must be a positive integer");
  }
  if (source.maxLevel !== undefined && !isPositiveInteger(source.maxLevel)) {
    errors.push("maxLevel must be a positive integer");
  }
  if (
    isPositiveInteger(source.minLevel)
    && isPositiveInteger(source.maxLevel)
    && source.minLevel > source.maxLevel
  ) {
    errors.push("minLevel cannot exceed maxLevel");
  }
  if (source.inMemoryOnly !== undefined && typeof source.inMemoryOnly !== "boolean") {
    errors.push("inMemoryOnly must be a boolean");
  }
  if (source.allowDuplicate !== undefined && typeof source.allowDuplicate !== "boolean") {
    errors.push("allowDuplicate must be a boolean");
  }
  if (source.trackAsBonusFeat !== undefined && typeof source.trackAsBonusFeat !== "boolean") {
    errors.push("trackAsBonusFeat must be a boolean");
  }
  if (source.preselectChoices !== undefined) {
    if (!isPlainObject(source.preselectChoices)) {
      errors.push("preselectChoices must be a Record<string, string>");
    } else {
      for (const [k, v] of Object.entries(source.preselectChoices)) {
        if (!isNonEmptyString(k) || !isNonEmptyString(v)) {
          errors.push(`preselectChoices.${k} must map non-empty key to non-empty string`);
        }
      }
    }
  }
  if (source.onDeleteActions !== undefined) {
    if (!isPlainObject(source.onDeleteActions)) {
      errors.push("onDeleteActions must be an object");
    } else {
      if (
        typeof source.onDeleteActions.grantee !== "string"
        || !GRANTEE_DELETE_ACTIONS.has(source.onDeleteActions.grantee)
      ) {
        errors.push('onDeleteActions.grantee must be "cascade", "detach", or "restrict"');
      }
      if (
        typeof source.onDeleteActions.granter !== "string"
        || !GRANTER_DELETE_ACTIONS.has(source.onDeleteActions.granter)
      ) {
        errors.push('onDeleteActions.granter must be "cascade" or "detach"');
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as GrantItemRule;
  const normalized: GrantItemRule = normalizeBaseFields(
    {
      ...raw,
      uuid: raw.uuid.trim(),
      inMemoryOnly: raw.inMemoryOnly ?? false,
      allowDuplicate: raw.allowDuplicate ?? false,
      trackAsBonusFeat: raw.trackAsBonusFeat ?? false,
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateGrantItem = validateRuleElement;

export function isGrantItemRule(source: unknown): source is GrantItemRule {
  return validateRuleElement(source).valid;
}

export interface EvaluatedGrantedItem {
  readonly uuid: string;
  readonly inMemoryOnly: boolean;
  readonly trackAsBonusFeat: boolean;
  readonly preselectChoices: Readonly<Record<string, string>>;
  readonly sourceTag: string;
  readonly skippedReason: "level-below-min" | "level-above-max" | "duplicate" | "unresolved-template" | null;
}

export function evaluateGrantItem(
  rule: GrantItemRule,
  actorOrClassLevel: number,
  choices: Readonly<Record<string, string>>,
  existingUuids: ReadonlySet<string>,
  context: RollContext,
  rulesetVariant: RulesetVariant = "paizo_1pp",
): EvaluatedGrantedItem | null {
  if (rule.ignored) return null;
  if (!matchesRulesetScope(rule.rulesetScope, rulesetVariant)) return null;
  if (!evaluatePredicates(rule.predicate, context)) return null;

  const resolvedUuid = interpolateChoiceTemplate(rule.uuid, choices);
  const sourceTag = rule.sourceTag ?? rule.id ?? rule.label ?? "grant-item";
  const preselectChoices = rule.preselectChoices ? { ...rule.preselectChoices } : {};

  if (resolvedUuid.includes("{")) {
    return {
      uuid: resolvedUuid,
      inMemoryOnly: rule.inMemoryOnly ?? false,
      trackAsBonusFeat: rule.trackAsBonusFeat ?? false,
      preselectChoices,
      sourceTag,
      skippedReason: "unresolved-template",
    };
  }

  if (rule.minLevel !== undefined && actorOrClassLevel < rule.minLevel) {
    return {
      uuid: resolvedUuid,
      inMemoryOnly: rule.inMemoryOnly ?? false,
      trackAsBonusFeat: rule.trackAsBonusFeat ?? false,
      preselectChoices,
      sourceTag,
      skippedReason: "level-below-min",
    };
  }

  if (rule.maxLevel !== undefined && actorOrClassLevel > rule.maxLevel) {
    return {
      uuid: resolvedUuid,
      inMemoryOnly: rule.inMemoryOnly ?? false,
      trackAsBonusFeat: rule.trackAsBonusFeat ?? false,
      preselectChoices,
      sourceTag,
      skippedReason: "level-above-max",
    };
  }

  if (!rule.allowDuplicate && existingUuids.has(resolvedUuid)) {
    return {
      uuid: resolvedUuid,
      inMemoryOnly: rule.inMemoryOnly ?? false,
      trackAsBonusFeat: rule.trackAsBonusFeat ?? false,
      preselectChoices,
      sourceTag,
      skippedReason: "duplicate",
    };
  }

  return {
    uuid: resolvedUuid,
    inMemoryOnly: rule.inMemoryOnly ?? false,
    trackAsBonusFeat: rule.trackAsBonusFeat ?? false,
    preselectChoices,
    sourceTag,
    skippedReason: null,
  };
}

export const GrantItemProcessor: RuleElementProcessor<GrantItemRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isGrantItemRule,
  validateRuleElement,
});
