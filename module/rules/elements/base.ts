/**
 * Shared validation primitives and schema metadata contracts for all 14
 * PF1e-Next Rule Elements.
 *
 * Pure TypeScript only — zero Foundry VTT globals.
 */

import {
  ABILITY_KEYS,
  PF1_BONUS_TYPES,
  PF1_RULE_ELEMENT_KEYS,
  SAVE_KEYS,
  SIZE_KEYS,
  SPECIFICITY_TIER_ORDER,
  SpecificityTier,
  type AbilityKey,
  type BracketedValue,
  type FormulaString,
  type PF1BonusType,
  type PF1RuleElementBase,
  type PF1RuleElementKey,
  type PF1RuleElementSource,
  type PredicateStatement,
  type RulesetScope,
  type SaveKey,
  type SizeKey,
} from "../../engine/types";

export type PipelineStageNumber = 1 | 2 | 3 | 4 | 5;

export interface RuleElementSchemaMetadata<K extends PF1RuleElementKey = PF1RuleElementKey> {
  readonly key: K;
  readonly stage: PipelineStageNumber;
  readonly specificityTier: SpecificityTier;
  readonly summary: string;
}

export interface RuleValidationResult<T extends PF1RuleElementSource = PF1RuleElementSource> {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly rule?: T;
}

export interface RuleElementProcessor<T extends PF1RuleElementSource = PF1RuleElementSource> {
  readonly key: T["key"];
  readonly stage: PipelineStageNumber;
  readonly primaryStage: PipelineStageNumber;
  readonly specificityTier: SpecificityTier;
  readonly schema: RuleElementSchemaMetadata<T["key"]>;
  validate(source: unknown): source is T;
  validateRuleElement(source: unknown): RuleValidationResult<T>;
}

const ABILITY_SET = new Set<string>(ABILITY_KEYS);
const SAVE_SET = new Set<string>(SAVE_KEYS);
const SIZE_SET = new Set<string>(SIZE_KEYS);
const BONUS_TYPE_SET = new Set<string>(PF1_BONUS_TYPES);
const RULE_KEY_SET = new Set<string>(PF1_RULE_ELEMENT_KEYS);
const TIER_SET = new Set<number>(SPECIFICITY_TIER_ORDER);
const RULESET_SCOPE_SET = new Set<string>(["always", "paizo_1pp", "eitr_2021"]);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

export function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function isAbilityKey(value: unknown): value is AbilityKey {
  return typeof value === "string" && ABILITY_SET.has(value);
}

export function isSaveKey(value: unknown): value is SaveKey {
  return typeof value === "string" && SAVE_SET.has(value);
}

export function isSizeKey(value: unknown): value is SizeKey {
  return typeof value === "string" && SIZE_SET.has(value);
}

export function isPF1BonusType(value: unknown): value is PF1BonusType {
  return typeof value === "string" && BONUS_TYPE_SET.has(value);
}

export function isPF1RuleElementKey(value: unknown): value is PF1RuleElementKey {
  return typeof value === "string" && RULE_KEY_SET.has(value);
}

export function isSpecificityTier(value: unknown): value is SpecificityTier {
  return typeof value === "number" && TIER_SET.has(value);
}

export function isRulesetScope(value: unknown): value is RulesetScope {
  return typeof value === "string" && RULESET_SCOPE_SET.has(value);
}

export function validateSelector(selector: unknown, fieldPath: string, errors: string[]): void {
  if (typeof selector === "string") {
    if (!isNonEmptyString(selector)) {
      errors.push(`${fieldPath} must be a non-empty string`);
    }
    return;
  }

  if (Array.isArray(selector)) {
    if (selector.length === 0) {
      errors.push(`${fieldPath} array must not be empty`);
      return;
    }
    for (let i = 0; i < selector.length; i += 1) {
      if (!isNonEmptyString(selector[i])) {
        errors.push(`${fieldPath}[${i}] must be a non-empty string`);
      }
    }
    return;
  }

  errors.push(`${fieldPath} must be a non-empty string or array of non-empty strings`);
}

export function normalizeSelectors(selector: string | string[]): string[] {
  return Array.isArray(selector) ? selector.map((s) => s.trim()) : [selector.trim()];
}

export function validatePredicateStatement(
  stmt: unknown,
  path: string,
  errors: string[],
): stmt is PredicateStatement {
  if (typeof stmt === "string") {
    if (!isNonEmptyString(stmt)) {
      errors.push(`${path} predicate string must not be empty`);
      return false;
    }
    return true;
  }

  if (!isPlainObject(stmt)) {
    errors.push(`${path} must be a string or predicate operator object`);
    return false;
  }

  const keys = Object.keys(stmt);
  if (keys.length !== 1) {
    errors.push(`${path} predicate object must have exactly one operator key`);
    return false;
  }

  const op = keys[0]!;
  const payload = stmt[op];

  switch (op) {
    case "and":
    case "or":
    case "nor": {
      if (!Array.isArray(payload) || payload.length === 0) {
        errors.push(`${path}.${op} must be a non-empty array of predicates`);
        return false;
      }
      let allValid = true;
      for (let i = 0; i < payload.length; i += 1) {
        if (!validatePredicateStatement(payload[i], `${path}.${op}[${i}]`, errors)) {
          allValid = false;
        }
      }
      return allValid;
    }
    case "not":
      return validatePredicateStatement(payload, `${path}.not`, errors);
    case "eq": {
      if (
        !Array.isArray(payload)
        || payload.length !== 2
        || !isNonEmptyString(payload[0])
        || (typeof payload[1] !== "string" && !isFiniteNumber(payload[1]))
      ) {
        errors.push(`${path}.eq must be [nonEmptyKey, string | finiteNumber]`);
        return false;
      }
      return true;
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      if (
        !Array.isArray(payload)
        || payload.length !== 2
        || !isNonEmptyString(payload[0])
        || !isFiniteNumber(payload[1])
      ) {
        errors.push(`${path}.${op} must be [nonEmptyKey, finiteNumber]`);
        return false;
      }
      return true;
    }
    default:
      errors.push(`${path} contains unsupported predicate operator "${op}"`);
      return false;
  }
}

export function validatePredicateArray(
  predicate: unknown,
  path: string,
  errors: string[],
): void {
  if (predicate === undefined) return;
  if (!Array.isArray(predicate)) {
    errors.push(`${path} must be an array of predicate statements`);
    return;
  }
  for (let i = 0; i < predicate.length; i += 1) {
    validatePredicateStatement(predicate[i], `${path}[${i}]`, errors);
  }
}

export function validateNumberOrFormula(
  value: unknown,
  path: string,
  errors: string[],
): value is number | FormulaString {
  if (isFiniteNumber(value)) return true;
  if (isNonEmptyString(value)) return true;
  errors.push(`${path} must be a finite number or non-empty formula string`);
  return false;
}

export function validateBracketedValue(
  value: unknown,
  path: string,
  errors: string[],
  allowFormulaValues: boolean,
): value is BracketedValue<number | FormulaString> {
  if (!isPlainObject(value)) {
    errors.push(`${path} must be a bracketed value object`);
    return false;
  }
  if (!isNonEmptyString(value.field)) {
    errors.push(`${path}.field must be a non-empty string`);
  }
  if (!Array.isArray(value.brackets) || value.brackets.length === 0) {
    errors.push(`${path}.brackets must be a non-empty array`);
    return false;
  }
  for (let i = 0; i < value.brackets.length; i += 1) {
    const entry = value.brackets[i];
    if (!isPlainObject(entry)) {
      errors.push(`${path}.brackets[${i}] must be an object`);
      continue;
    }
    if (entry.start !== undefined && !isFiniteNumber(entry.start)) {
      errors.push(`${path}.brackets[${i}].start must be a finite number`);
    }
    if (entry.end !== undefined && !isFiniteNumber(entry.end)) {
      errors.push(`${path}.brackets[${i}].end must be a finite number`);
    }
    if (
      isFiniteNumber(entry.start)
      && isFiniteNumber(entry.end)
      && entry.start > entry.end
    ) {
      errors.push(`${path}.brackets[${i}].start cannot exceed end`);
    }
    if (allowFormulaValues) {
      validateNumberOrFormula(entry.value, `${path}.brackets[${i}].value`, errors);
    } else if (!isFiniteNumber(entry.value)) {
      errors.push(`${path}.brackets[${i}].value must be a finite number`);
    }
  }
  return errors.length === 0;
}

export function validateNumericFormulaOrBracket(
  value: unknown,
  path: string,
  errors: string[],
  allowFormulaInBrackets = true,
): void {
  if (isFiniteNumber(value) || isNonEmptyString(value)) {
    return;
  }
  if (isPlainObject(value) && "field" in value && "brackets" in value) {
    validateBracketedValue(value, path, errors, allowFormulaInBrackets);
    return;
  }
  errors.push(`${path} must be a finite number, non-empty formula string, or BracketedValue`);
}

export function validateBaseRuleFields<K extends PF1RuleElementKey>(
  source: unknown,
  expectedKey: K,
  errors: string[],
): source is Record<string, unknown> & PF1RuleElementBase {
  if (!isPlainObject(source)) {
    errors.push("Rule element must be a plain object");
    return false;
  }

  if (source.key !== expectedKey) {
    errors.push(`key must be "${expectedKey}"`);
  }

  if (source.id !== undefined && !isNonEmptyString(source.id)) {
    errors.push("id must be a non-empty string when provided");
  }
  if (source.label !== undefined && typeof source.label !== "string") {
    errors.push("label must be a string when provided");
  }
  if (source.sourceTag !== undefined && !isNonEmptyString(source.sourceTag)) {
    errors.push("sourceTag must be a non-empty string when provided");
  }
  if (source.priority !== undefined && !isFiniteNumber(source.priority)) {
    errors.push("priority must be a finite number when provided");
  }
  if (source.specificityTier !== undefined && !isSpecificityTier(source.specificityTier)) {
    errors.push("specificityTier must be a valid SpecificityTier (0..6)");
  }
  if (source.rulesetScope !== undefined && !isRulesetScope(source.rulesetScope)) {
    errors.push('rulesetScope must be "always", "paizo_1pp", or "eitr_2021"');
  }
  if (source.ignored !== undefined && typeof source.ignored !== "boolean") {
    errors.push("ignored must be a boolean when provided");
  }
  if (source.citation !== undefined) {
    if (!isPlainObject(source.citation)) {
      errors.push("citation must be an object when provided");
    } else {
      if (!isNonEmptyString(source.citation.book)) {
        errors.push("citation.book must be a non-empty string");
      }
      if (source.citation.page !== undefined && !isPositiveInteger(source.citation.page)) {
        errors.push("citation.page must be a positive integer");
      }
      if (source.citation.faqId !== undefined && !isNonEmptyString(source.citation.faqId)) {
        errors.push("citation.faqId must be a non-empty string");
      }
      if (source.citation.originalBookVerified !== false) {
        errors.push("citation.originalBookVerified must be false unless book-verified");
      }
    }
  }

  validatePredicateArray(source.predicate, "predicate", errors);
  return true;
}

/**
 * Shallow-normalize base rule element defaults without mutating input.
 */
export function normalizeBaseFields<T extends PF1RuleElementSource>(
  source: T,
  defaultTier: SpecificityTier,
): T {
  return {
    ...source,
    priority: source.priority ?? 0,
    specificityTier: source.specificityTier ?? defaultTier,
    rulesetScope: source.rulesetScope ?? "always",
    ignored: source.ignored ?? false,
    predicate: source.predicate ? [...source.predicate] : [],
  };
}
