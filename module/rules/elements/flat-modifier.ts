/**
 * Rule Element 1: FlatModifier
 *
 * Typed or untyped numeric modifier routed into the Stage 3 (or Stage 5 deferred)
 * algebraic BonusLedger.
 */

import { normalizeBonusType } from "../../engine/bonus-ledger";
import {
  SpecificityTier,
  type AbilityDerivation,
  type FlatModifierRule,
  type RollContext,
  type RulesetVariant,
} from "../../engine/types";
import {
  evaluateNumericValue,
  evaluatePredicates,
  matchesRulesetScope,
  predicateUsesRollTimeNamespace,
  type FormulaRollData,
} from "../formula";
import type { LedgerModifierEntry } from "../stacking";
import {
  isAbilityKey,
  isFiniteNumber,
  isNonEmptyString,
  isPF1BonusType,
  isPositiveInteger,
  normalizeBaseFields,
  normalizeSelectors,
  validateBaseRuleFields,
  validateNumericFormulaOrBracket,
  validateSelector,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const ABILITY_DERIVATIONS = new Set<string>(["none", "untypedAbilityMod", "typedFromAbility"]);
const MODIFIER_SCOPES = new Set<string>(["actor", "this-item"]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"FlatModifier"> = Object.freeze({
  key: "FlatModifier",
  stage: 3,
  specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
  summary: "Typed/untyped bonus or penalty routed into the algebraic BonusLedger.",
});

export const FLAT_MODIFIER_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<FlatModifierRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "FlatModifier", errors)) {
    return { valid: false, errors };
  }

  validateSelector(source.selector, "selector", errors);
  validateNumericFormulaOrBracket(source.value, "value", errors, true);

  if (!isPF1BonusType(source.bonusType)) {
    errors.push("bonusType must be one of the 23 canonical PF1e bonus types or \"penalty\"");
  }

  if (
    source.bonusType === "penalty"
    && typeof source.value === "number"
    && Number.isFinite(source.value)
    && source.value > 0
  ) {
    errors.push('FlatModifier with bonusType "penalty" cannot have a positive numeric value');
  }

  if (source.abilitySource !== undefined && source.abilitySource !== null && !isAbilityKey(source.abilitySource)) {
    errors.push("abilitySource must be a valid AbilityKey or null");
  }

  if (
    source.abilityDerivation !== undefined
    && (typeof source.abilityDerivation !== "string" || !ABILITY_DERIVATIONS.has(source.abilityDerivation))
  ) {
    errors.push('abilityDerivation must be "none", "untypedAbilityMod", or "typedFromAbility"');
  }

  if (source.critical !== undefined && source.critical !== null && typeof source.critical !== "boolean") {
    errors.push("critical must be a boolean or null");
  }

  if (source.damageType !== undefined && source.damageType !== null && !isNonEmptyString(source.damageType)) {
    errors.push("damageType must be a non-empty string or null");
  }

  if (source.maxCap !== undefined && source.maxCap !== null && !isFiniteNumber(source.maxCap)) {
    errors.push("maxCap must be a finite number or null");
  }

  if (source.minFloor !== undefined && source.minFloor !== null && !isFiniteNumber(source.minFloor)) {
    errors.push("minFloor must be a finite number or null");
  }

  if (
    isFiniteNumber(source.minFloor)
    && isFiniteNumber(source.maxCap)
    && source.minFloor > source.maxCap
  ) {
    errors.push("minFloor cannot exceed maxCap");
  }

  if (source.deferred !== undefined && typeof source.deferred !== "boolean") {
    errors.push("deferred must be a boolean");
  }

  if (source.scope !== undefined && (typeof source.scope !== "string" || !MODIFIER_SCOPES.has(source.scope))) {
    errors.push('scope must be "actor" or "this-item" when provided');
  }

  if (source.enhancementDelta !== undefined && !isPositiveInteger(source.enhancementDelta)) {
    errors.push("enhancementDelta must be a positive integer when provided");
  }

  if (source.drBypass !== undefined) {
    if (source.drBypass !== "all") {
      if (!Array.isArray(source.drBypass) || source.drBypass.length === 0) {
        errors.push('drBypass must be "all" or a non-empty array of non-empty strings when provided');
      } else {
        for (let i = 0; i < source.drBypass.length; i += 1) {
          if (!isNonEmptyString(source.drBypass[i])) {
            errors.push(`drBypass[${i}] must be a non-empty string`);
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as FlatModifierRule;
  const normBonusType = normalizeBonusType(raw.bonusType);
  // Paizo June 2013 FAQ #v5748eaic9sgk: only untyped ability additions deduplicate in
  // `untypedAbilityMod`; typed bonuses derived from an ability default to `typedFromAbility`.
  const normalized: FlatModifierRule = normalizeBaseFields(
    {
      ...raw,
      selector: Array.isArray(raw.selector) ? raw.selector.map((s) => s.trim()) : raw.selector.trim(),
      abilitySource: raw.abilitySource ?? null,
      abilityDerivation:
        raw.abilityDerivation ??
        (raw.abilitySource
          ? normBonusType === "untyped"
            ? "untypedAbilityMod"
            : "typedFromAbility"
          : "none"),
      critical: raw.critical ?? null,
      damageType: raw.damageType ?? null,
      maxCap: raw.maxCap ?? null,
      minFloor: raw.minFloor ?? null,
      deferred: raw.deferred ?? false,
      ...(raw.scope !== undefined ? { scope: raw.scope } : {}),
      ...(raw.enhancementDelta !== undefined ? { enhancementDelta: raw.enhancementDelta } : {}),
      ...(raw.drBypass !== undefined
        ? {
          drBypass: Array.isArray(raw.drBypass)
            ? raw.drBypass.map((t) => t.trim())
            : raw.drBypass,
        }
        : {}),
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateFlatModifier = validateRuleElement;

export function isFlatModifierRule(source: unknown): source is FlatModifierRule {
  return validateRuleElement(source).valid;
}

export function isDeferredFlatModifier(rule: FlatModifierRule): boolean {
  if (rule.deferred === true) return true;
  if (rule.scope === "this-item") return true;
  return predicateUsesRollTimeNamespace(rule.predicate);
}

export interface EvaluatedFlatModifier extends LedgerModifierEntry {
  readonly critical: boolean | null;
  readonly damageType: string | null;
  readonly scope?: "actor" | "this-item";
  readonly enhancementDelta?: number;
  readonly drBypass?: "all" | readonly string[];
}

export function evaluateFlatModifier(
  rule: FlatModifierRule,
  context: RollContext,
  rollData: FormulaRollData,
  options: {
    rulesetVariant?: RulesetVariant;
    defaultSourceTag?: string;
    defaultSourceLabel?: string;
  } = {},
): EvaluatedFlatModifier[] {
  if (rule.ignored) return [];
  if (options.rulesetVariant && !matchesRulesetScope(rule.rulesetScope, options.rulesetVariant)) {
    return [];
  }
  if (!evaluatePredicates(rule.predicate, context)) {
    return [];
  }

  let value = evaluateNumericValue(rule.value, rollData, context.values);
  if (!Number.isFinite(value)) return [];

  const bonusType = normalizeBonusType(rule.bonusType);

  // Negate positive penalty values BEFORE applying minFloor/maxCap (matches bonus-ledger.ts).
  if (bonusType === "penalty" && value > 0) {
    value = -value;
  }
  if (rule.minFloor !== undefined && rule.minFloor !== null && value < rule.minFloor) {
    value = rule.minFloor;
  }
  if (rule.maxCap !== undefined && rule.maxCap !== null && value > rule.maxCap) {
    value = rule.maxCap;
  }
  if (value === 0 && rule.drBypass === undefined && rule.enhancementDelta === undefined) return [];

  const selectors = normalizeSelectors(rule.selector);
  const sourceTag = rule.sourceTag ?? options.defaultSourceTag ?? rule.id ?? rule.label ?? "flat-modifier";
  const sourceLabel = rule.label ?? options.defaultSourceLabel ?? sourceTag;
  const abilitySource = rule.abilitySource ?? null;
  const abilityDerivation: AbilityDerivation =
    rule.abilityDerivation ??
    (abilitySource
      ? bonusType === "untyped"
        ? "untypedAbilityMod"
        : "typedFromAbility"
      : "none");

  const resolved: EvaluatedFlatModifier[] = [];
  for (let i = 0; i < selectors.length; i += 1) {
    resolved.push({
      target: selectors[i]!,
      value,
      bonusType,
      sourceTag,
      sourceLabel,
      abilitySource,
      abilityDerivation,
      critical: rule.critical ?? null,
      damageType: rule.damageType ?? null,
      ...(rule.scope !== undefined ? { scope: rule.scope } : {}),
      ...(rule.enhancementDelta !== undefined ? { enhancementDelta: rule.enhancementDelta } : {}),
      ...(rule.drBypass !== undefined
        ? {
          drBypass: Array.isArray(rule.drBypass)
            ? Object.freeze([...rule.drBypass])
            : rule.drBypass,
        }
        : {}),
    });
  }
  return resolved;
}

export const FlatModifierProcessor: RuleElementProcessor<FlatModifierRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isFlatModifierRule,
  validateRuleElement,
});
