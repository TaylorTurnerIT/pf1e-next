/**
 * Rule Element 7: DamageDice
 *
 * Scaling, elemental, precision, vital-strike, and effective-size damage dice.
 * Enforces the Paizo Size-Increase FAQ (at most one actual + one effective size increase).
 */

import {
  SpecificityTier,
  type DamageDiceRule,
  type RollContext,
  type RulesetVariant,
} from "../../engine/types";
import {
  evaluateNumericValue,
  evaluatePredicates,
  matchesRulesetScope,
  type FormulaRollData,
} from "../formula";
import {
  isNonEmptyString,
  isPlainObject,
  normalizeBaseFields,
  normalizeSelectors,
  validateBaseRuleFields,
  validateNumericFormulaOrBracket,
  validateSelector,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const DIE_SIZES = new Set<string>(["d3", "d4", "d6", "d8", "d10", "d12"]);
const DAMAGE_CATEGORIES = new Set<string>([
  "weapon-base",
  "precision",
  "elemental",
  "energy",
  "bleed",
  "vital-strike",
]);
const SIZE_STEP_KINDS = new Set<string>(["actual", "effective"]);
const BASE_DIE_REGEX = /^\d+d\d+$/;

/** Standard PF1e weapon damage die progression ladder (Paizo Size FAQ). */
export const PF1_DAMAGE_DIE_LADDER: readonly string[] = Object.freeze([
  "1d2",
  "1d3",
  "1d4",
  "1d6",
  "1d8",
  "1d10",
  "2d6",
  "2d8",
  "3d6",
  "3d8",
  "4d6",
  "4d8",
  "6d6",
  "6d8",
  "8d6",
  "8d8",
  "12d6",
  "12d8",
  "16d6",
  "16d8",
]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"DamageDice"> = Object.freeze({
  key: "DamageDice",
  stage: 4,
  specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
  summary: "Scaling, elemental, precision, and effective-size damage dice.",
});

export const DAMAGE_DICE_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<DamageDiceRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "DamageDice", errors)) {
    return { valid: false, errors };
  }

  validateSelector(source.selector, "selector", errors);

  if (source.diceNumber !== undefined) {
    validateNumericFormulaOrBracket(source.diceNumber, "diceNumber", errors, false);
  }
  if (source.dieSize !== undefined && source.dieSize !== null) {
    if (typeof source.dieSize !== "string" || !DIE_SIZES.has(source.dieSize)) {
      errors.push('dieSize must be "d3", "d4", "d6", "d8", "d10", "d12", or null');
    }
  }
  if (!isNonEmptyString(source.damageType)) {
    errors.push("damageType must be a non-empty string");
  }
  if (typeof source.category !== "string" || !DAMAGE_CATEGORIES.has(source.category)) {
    errors.push("category must be a valid DamageDice category");
  }
  if (source.multiplyOnCrit !== undefined && typeof source.multiplyOnCrit !== "boolean") {
    errors.push("multiplyOnCrit must be a boolean");
  }
  if (source.sizeStepDelta !== undefined && source.sizeStepDelta !== null) {
    if (!isPlainObject(source.sizeStepDelta)) {
      errors.push("sizeStepDelta must be an object or null");
    } else {
      if (
        typeof source.sizeStepDelta.steps !== "number"
        || !Number.isInteger(source.sizeStepDelta.steps)
      ) {
        errors.push("sizeStepDelta.steps must be an integer");
      }
      if (
        typeof source.sizeStepDelta.kind !== "string"
        || !SIZE_STEP_KINDS.has(source.sizeStepDelta.kind)
      ) {
        errors.push('sizeStepDelta.kind must be "actual" or "effective"');
      }
    }
  }
  if (source.overrideBaseDie !== undefined && source.overrideBaseDie !== null) {
    if (typeof source.overrideBaseDie !== "string" || !BASE_DIE_REGEX.test(source.overrideBaseDie.trim())) {
      errors.push('overrideBaseDie must match "<count>d<sides>" (e.g. "2d6") or be null');
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as DamageDiceRule;
  const normalized: DamageDiceRule = normalizeBaseFields(
    {
      ...raw,
      selector: Array.isArray(raw.selector) ? raw.selector.map((s) => s.trim()) : raw.selector.trim(),
      damageType: raw.damageType.trim(),
      multiplyOnCrit: raw.multiplyOnCrit ?? (raw.category === "weapon-base"),
      dieSize: raw.dieSize ?? null,
      sizeStepDelta: raw.sizeStepDelta ?? null,
      overrideBaseDie: raw.overrideBaseDie ? raw.overrideBaseDie.trim() : null,
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateDamageDice = validateRuleElement;

export function isDamageDiceRule(source: unknown): source is DamageDiceRule {
  return validateRuleElement(source).valid;
}

export interface EvaluatedDamageDiePart {
  readonly selector: string;
  readonly formula: string;
  readonly diceNumber: number;
  readonly dieSize: string;
  readonly damageType: string;
  readonly category: DamageDiceRule["category"];
  readonly multiplyOnCrit: boolean;
  readonly sourceLabel: string;
}

export interface DamageDiceResolution {
  readonly extraDice: readonly EvaluatedDamageDiePart[];
  readonly actualSizeSteps: number;
  readonly effectiveSizeSteps: number;
  readonly totalSizeSteps: number;
  readonly overrideBaseDie: string | null;
  readonly outcome: "resolved" | "ambiguous-gm-ruling";
  readonly ambiguities: readonly { readonly tiedOverrides: readonly string[]; readonly tier: SpecificityTier }[];
}

export function stepDamageDie(baseDie: string, steps: number): string {
  if (steps === 0) return baseDie;
  const idx = PF1_DAMAGE_DIE_LADDER.indexOf(baseDie);
  if (idx === -1) {
    // Paizo Size-Increase FAQ support for non-chart monster dice such as Carnivorous Crystal `7d8`:
    // 7d8 -> +1 step (8d8) -> +2 steps / +1 size (12d8) -> +3/+4 steps / +2 sizes Strong Jaw (16d8).
    if (baseDie === "7d8") {
      if (steps <= -2) return "4d8";
      if (steps === -1) return "6d8";
      if (steps === 1) return "8d8";
      if (steps === 2) return "12d8";
      return "16d8";
    }
    return baseDie;
  }
  const targetIdx = Math.min(PF1_DAMAGE_DIE_LADDER.length - 1, Math.max(0, idx + steps));
  return PF1_DAMAGE_DIE_LADDER[targetIdx]!;
}

export function evaluateDamageDice(
  rules: readonly DamageDiceRule[],
  context: RollContext,
  rollData: FormulaRollData,
  options: { rulesetVariant?: RulesetVariant; selectorFilter?: string; polymorphActive?: boolean } = {},
): DamageDiceResolution {
  const extraDice: EvaluatedDamageDiePart[] = [];
  let maxActualPositive = 0;
  let minActualNegative = 0;
  let maxEffectivePositive = 0;
  let minEffectiveNegative = 0;
  const overrideCandidates: Array<{
    readonly die: string;
    readonly tier: SpecificityTier;
    readonly priority: number;
    readonly index: number;
  }> = [];
  const polymorphActive = Boolean(options.polymorphActive);

  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]!;
    if (rule.ignored) continue;
    if (options.rulesetVariant && !matchesRulesetScope(rule.rulesetScope, options.rulesetVariant)) continue;
    if (!evaluatePredicates(rule.predicate, context)) continue;

    const selectors = normalizeSelectors(rule.selector);
    const matchedSelectors = options.selectorFilter
      ? selectors.filter((s) => s === options.selectorFilter || s === "weapon-damage")
      : selectors;
    if (matchedSelectors.length === 0) continue;

    if (rule.sizeStepDelta) {
      const { steps, kind } = rule.sizeStepDelta;
      if (kind === "actual") {
        // Under Polymorph, non-polymorph actual size spells are suppressed (CombatRules.lean:119-142).
        if (!polymorphActive) {
          if (steps > maxActualPositive) maxActualPositive = steps;
          if (steps < minActualNegative) minActualNegative = steps;
        }
      } else {
        if (steps > maxEffectivePositive) maxEffectivePositive = steps;
        if (steps < minEffectiveNegative) minEffectiveNegative = steps;
      }
    }

    if (rule.overrideBaseDie) {
      overrideCandidates.push({
        die: rule.overrideBaseDie,
        tier: (rule.specificityTier ?? SCHEMA_METADATA.specificityTier) as SpecificityTier,
        priority: rule.priority ?? 0,
        index: i,
      });
    }

    if (rule.diceNumber !== undefined && rule.dieSize) {
      const count = Math.floor(evaluateNumericValue(rule.diceNumber, rollData, context.values));
      if (count > 0) {
        for (let s = 0; s < matchedSelectors.length; s += 1) {
          extraDice.push({
            selector: matchedSelectors[s]!,
            formula: `${count}${rule.dieSize}`,
            diceNumber: count,
            dieSize: rule.dieSize,
            damageType: rule.damageType,
            category: rule.category,
            multiplyOnCrit: rule.multiplyOnCrit ?? (rule.category === "weapon-base"),
            sourceLabel: rule.label ?? rule.sourceTag ?? "DamageDice",
          });
        }
      }
    }
  }

  let overrideBaseDie: string | null = null;
  const ambiguities: Array<{ readonly tiedOverrides: readonly string[]; readonly tier: SpecificityTier }> = [];
  if (overrideCandidates.length > 0) {
    overrideCandidates.sort((a, b) => {
      if (b.tier !== a.tier) return b.tier - a.tier;
      if (b.priority !== a.priority) return b.priority - a.priority;
      return b.index - a.index;
    });
    const winner = overrideCandidates[0]!;
    overrideBaseDie = winner.die;
    const topTied = overrideCandidates.filter(
      (c) => c.tier === winner.tier && c.priority === winner.priority,
    );
    const distinctDice = new Set(topTied.map((c) => c.die));
    if (distinctDice.size > 1) {
      ambiguities.push({
        tiedOverrides: topTied.map((c) => c.die),
        tier: winner.tier,
      });
    }
  }

  // Paizo Size-Increase FAQ: at most one actual + one effective size increase stack
  const actualSizeSteps = maxActualPositive + minActualNegative;
  const effectiveSizeSteps = maxEffectivePositive + minEffectiveNegative;

  return {
    extraDice,
    actualSizeSteps,
    effectiveSizeSteps,
    totalSizeSteps: actualSizeSteps + effectiveSizeSteps,
    overrideBaseDie,
    outcome: ambiguities.length > 0 ? "ambiguous-gm-ruling" : "resolved",
    ambiguities,
  };
}

export const DamageDiceProcessor: RuleElementProcessor<DamageDiceRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isDamageDiceRule,
  validateRuleElement,
});
