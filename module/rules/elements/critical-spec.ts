/**
 * Rule Element 8: CriticalSpec
 *
 * Non-stacking threat range doubling (Keen + Improved Critical never stack per CRB pp. 127, 469),
 * flat threat expansions, multiplier deltas, confirm bonuses, and on-crit conditions.
 */

import {
  resolveBonusLedger,
  type BonusLedgerEntry,
} from "../../engine/bonus-ledger";
import {
  SpecificityTier,
  type CriticalSpecRule,
  type PF1BonusType,
  type RollContext,
  type RulesetVariant,
  type SaveKey,
} from "../../engine/types";
import {
  evaluateNumericValue,
  evaluatePredicates,
  matchesRulesetScope,
  type FormulaRollData,
} from "../formula";
import {
  isNonEmptyString,
  isNonNegativeInteger,
  isPlainObject,
  isSaveKey,
  normalizeBaseFields,
  normalizeSelectors,
  validateBaseRuleFields,
  validateNumberOrFormula,
  validateSelector,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const THREAT_EXPANSION_SOURCES = new Set<string>([
  "keen",
  "improved-critical",
  "spell-keen-edge",
  "class-feature",
  "flat",
]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"CriticalSpec"> = Object.freeze({
  key: "CriticalSpec",
  stage: 3,
  specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
  summary: "Non-stacking threat expansion and critical multiplier algebra.",
});

export const CRITICAL_SPEC_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<CriticalSpecRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "CriticalSpec", errors)) {
    return { valid: false, errors };
  }

  validateSelector(source.selector, "selector", errors);

  if (
    source.threatExpansionSource !== undefined
    && (typeof source.threatExpansionSource !== "string" || !THREAT_EXPANSION_SOURCES.has(source.threatExpansionSource))
  ) {
    errors.push('threatExpansionSource must be "keen", "improved-critical", "spell-keen-edge", "class-feature", or "flat"');
  }
  if (source.threatRangeMultiplier !== undefined && source.threatRangeMultiplier !== 2) {
    errors.push("threatRangeMultiplier must be 2 when provided");
  }
  if (source.flatThreatExpand !== undefined && !isNonNegativeInteger(source.flatThreatExpand)) {
    errors.push("flatThreatExpand must be a non-negative integer");
  }
  if (
    source.multiplierDelta !== undefined
    && (typeof source.multiplierDelta !== "number" || !Number.isInteger(source.multiplierDelta))
  ) {
    errors.push("multiplierDelta must be an integer");
  }
  if (source.confirmBonus !== undefined) {
    validateNumberOrFormula(source.confirmBonus, "confirmBonus", errors);
  }
  if (source.onCritApplyCondition !== undefined) {
    if (!isPlainObject(source.onCritApplyCondition)) {
      errors.push("onCritApplyCondition must be an object");
    } else {
      if (!isNonEmptyString(source.onCritApplyCondition.conditionId)) {
        errors.push("onCritApplyCondition.conditionId must be a non-empty string");
      }
      if (!isNonEmptyString(source.onCritApplyCondition.duration)) {
        errors.push("onCritApplyCondition.duration must be a non-empty string");
      }
      if (source.onCritApplyCondition.save !== undefined) {
        if (!isPlainObject(source.onCritApplyCondition.save)) {
          errors.push("onCritApplyCondition.save must be an object");
        } else {
          if (!isSaveKey(source.onCritApplyCondition.save.type)) {
            errors.push("onCritApplyCondition.save.type must be fort, ref, or will");
          }
          if (!isNonEmptyString(source.onCritApplyCondition.save.dc)) {
            errors.push("onCritApplyCondition.save.dc must be a non-empty formula string");
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as CriticalSpecRule;
  const normalized: CriticalSpecRule = normalizeBaseFields(
    {
      ...raw,
      selector: Array.isArray(raw.selector) ? raw.selector.map((s) => s.trim()) : raw.selector.trim(),
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateCriticalSpec = validateRuleElement;

export function isCriticalSpecRule(source: unknown): source is CriticalSpecRule {
  return validateRuleElement(source).valid;
}

export interface EvaluatedCriticalSpec {
  readonly baseThreatMin: number;
  readonly effectiveThreatMin: number;
  readonly threatRangeMultiplier: 1 | 2;
  readonly flatThreatExpand: number;
  readonly baseMultiplier: number;
  readonly effectiveMultiplier: number;
  readonly confirmBonus: number;
  readonly shadowedThreatExpansions: readonly { source: string; shadowedBy: string }[];
  readonly onCritConditions: readonly {
    conditionId: string;
    duration: string;
    save?: { type: SaveKey; dc: number };
  }[];
}

/**
 * PF1e CRB p. 12 additive damage multiplier composition (e.g., Spirited Charge x2 + Mounted Lance x2 = x3;
 * Lance Critical x3 + Spirited Charge x2 = x4): `1 + sum(max(1, m) - 1)`.
 */
export function composeAdditiveDamageMultiplier(
  baseMultiplier: number,
  ...extraMultipliers: readonly number[]
): number {
  let total = Math.max(1, Math.floor(Number.isFinite(baseMultiplier) ? baseMultiplier : 1));
  for (let i = 0; i < extraMultipliers.length; i += 1) {
    const m = extraMultipliers[i]!;
    if (!Number.isFinite(m) || m <= 1) continue;
    total += Math.floor(m) - 1;
  }
  return total;
}

export function evaluateCriticalSpec(
  rules: readonly CriticalSpecRule[],
  baseThreatMin: number,
  baseMultiplier: number,
  context: RollContext,
  rollData: FormulaRollData,
  options: { rulesetVariant?: RulesetVariant; selectorFilter?: string } = {},
): EvaluatedCriticalSpec {
  let threatRangeMultiplier: 1 | 2 = 1;
  let winningDoubleSource: string | null = null;
  const shadowedThreatExpansions: { source: string; shadowedBy: string }[] = [];
  let flatThreatExpand = 0;
  let multiplierDelta = 0;
  const confirmEntries: BonusLedgerEntry[] = [];
  const seenMultiplierSources = new Set<string>();
  const onCritConditions: { conditionId: string; duration: string; save?: { type: SaveKey; dc: number } }[] = [];

  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]!;
    if (rule.ignored) continue;
    if (options.rulesetVariant && !matchesRulesetScope(rule.rulesetScope, options.rulesetVariant)) continue;
    if (!evaluatePredicates(rule.predicate, context)) continue;

    if (options.selectorFilter) {
      const selectors = normalizeSelectors(rule.selector);
      if (
        !selectors.includes(options.selectorFilter)
        && !selectors.includes("weapon-attack")
        && !selectors.includes("attack")
        && !selectors.includes("all-attacks")
        && !selectors.includes("allattacks")
      ) {
        continue;
      }
    }

    const sourceLabel = rule.label ?? rule.sourceTag ?? rule.threatExpansionSource ?? "critical-spec";

    // CRB pp. 127, 469: Threat doubling never stacks (max multiplier = 2)
    if (rule.threatRangeMultiplier === 2) {
      if (threatRangeMultiplier === 1) {
        threatRangeMultiplier = 2;
        winningDoubleSource = sourceLabel;
      } else {
        shadowedThreatExpansions.push({
          source: sourceLabel,
          shadowedBy: winningDoubleSource ?? "critical-spec",
        });
      }
    }

    if (rule.flatThreatExpand) {
      flatThreatExpand += rule.flatThreatExpand;
    }

    if (rule.multiplierDelta) {
      const srcTag = rule.sourceTag ?? rule.id ?? sourceLabel;
      if (!seenMultiplierSources.has(srcTag)) {
        seenMultiplierSources.add(srcTag);
        multiplierDelta += rule.multiplierDelta;
      }
    }

    if (rule.confirmBonus !== undefined) {
      const val = Math.floor(evaluateNumericValue(rule.confirmBonus, rollData, context.values));
      if (val !== 0) {
        const rawType = (rule as { bonusType?: PF1BonusType }).bonusType;
        confirmEntries.push({
          target: "crit-confirm",
          value: val,
          bonusType: rawType ?? (val < 0 ? "penalty" : "untyped"),
          sourceTag: rule.sourceTag ?? rule.id ?? `crit-confirm-${i}`,
          sourceLabel,
        });
      }
    }

    if (rule.onCritApplyCondition) {
      const cond = rule.onCritApplyCondition;
      onCritConditions.push({
        conditionId: cond.conditionId,
        duration: cond.duration,
        ...(cond.save
          ? {
            save: {
              type: cond.save.type,
              dc: Math.floor(evaluateNumericValue(cond.save.dc, rollData, context.values)),
            },
          }
          : {}),
      });
    }
  }

  const confirmBonus = confirmEntries.length > 0
    ? resolveBonusLedger("crit-confirm", confirmEntries).total
    : 0;

  const baseThreatWidth = Math.max(1, 21 - baseThreatMin);
  const expandedWidth = baseThreatWidth * threatRangeMultiplier + flatThreatExpand;
  const effectiveThreatMin = Math.max(2, Math.min(20, 21 - expandedWidth));
  const effectiveMultiplier = Math.max(2, baseMultiplier + multiplierDelta);

  return {
    baseThreatMin,
    effectiveThreatMin,
    threatRangeMultiplier,
    flatThreatExpand,
    baseMultiplier,
    effectiveMultiplier,
    confirmBonus,
    shadowedThreatExpansions,
    onCritConditions,
  };
}

export const CriticalSpecProcessor: RuleElementProcessor<CriticalSpecRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isCriticalSpecRule,
  validateRuleElement,
});
