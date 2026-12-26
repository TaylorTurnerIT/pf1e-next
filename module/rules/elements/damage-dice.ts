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
  type SizeKey,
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

const DIE_SIZES = new Set<string>(["d2", "d3", "d4", "d6", "d8", "d10", "d12"]);
const DAMAGE_CATEGORIES = new Set<string>([
  "weapon-base",
  "weapon-extra",
  "precision",
  "elemental",
  "energy",
  "bleed",
  "vital-strike",
]);
const MODIFIER_SCOPES = new Set<string>(["actor", "this-item"]);
const SIZE_STEP_KINDS = new Set<string>(["actual", "effective"]);
const BASE_DIE_REGEX = /^(?:\d+d\d+|d\d+|1)$/;

const SIZE_INDEX: Readonly<Record<SizeKey, number>> = Object.freeze({
  fine: 0,
  dim: 1,
  tiny: 2,
  sm: 3,
  med: 4,
  lg: 5,
  huge: 6,
  grg: 7,
  col: 8,
});

/** Standard PF1e weapon damage die progression ladder (CRB Table 6-5 & Paizo May 2015 Size FAQ). */
export const PF1_DAMAGE_DIE_LADDER: readonly string[] = Object.freeze([
  "1",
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

const LADDER_INDEX_1D6 = 4; // "1d6"
const LADDER_INDEX_1D8 = 5; // "1d8"
const LADDER_INDEX_1D10 = 6; // "1d10"
const LADDER_INDEX_2D6 = 7; // "2d6"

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
      errors.push('dieSize must be "d2", "d3", "d4", "d6", "d8", "d10", "d12", or null');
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
      if (
        source.sizeStepDelta.isPolymorphSource !== undefined
        && typeof source.sizeStepDelta.isPolymorphSource !== "boolean"
      ) {
        errors.push("sizeStepDelta.isPolymorphSource must be a boolean");
      }
    }
  }
  if (source.overrideBaseDie !== undefined && source.overrideBaseDie !== null) {
    if (typeof source.overrideBaseDie !== "string" || !BASE_DIE_REGEX.test(source.overrideBaseDie.trim())) {
      errors.push('overrideBaseDie must match "<count>d<sides>" (e.g. "2d6") or be null');
    }
  }
  if (source.scope !== undefined && (typeof source.scope !== "string" || !MODIFIER_SCOPES.has(source.scope))) {
    errors.push('scope must be "actor" or "this-item" when provided');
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
      ...(raw.scope !== undefined ? { scope: raw.scope } : {}),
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
  readonly scope?: "actor" | "this-item";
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

function normalizeDamageDieExpression(raw: string): string {
  const trimmed = String(raw ?? "").trim().toLowerCase();
  if (/^d\d+$/.test(trimmed)) return `1${trimmed}`;
  return trimmed;
}

function parseDieParts(die: string): { count: number; sides: number } | null {
  const m = /^(\d+)d(\d+)$/.exec(die);
  if (!m) return null;
  const count = Number(m[1]);
  const sides = Number(m[2]);
  if (!Number.isInteger(count) || !Number.isInteger(sides) || count <= 0 || sides <= 0) return null;
  return { count, sides };
}

function clampLadderIndex(idx: number): number {
  return Math.min(PF1_DAMAGE_DIE_LADDER.length - 1, Math.max(0, idx));
}

function stepSingleChartOffset(die: string, chartSteps: number): string {
  const norm = normalizeDamageDieExpression(die);
  if (chartSteps === 0) return norm;

  const directIdx = PF1_DAMAGE_DIE_LADDER.indexOf(norm);
  if (directIdx !== -1) {
    return PF1_DAMAGE_DIE_LADDER[clampLadderIndex(directIdx + chartSteps)]!;
  }

  const parts = parseDieParts(norm);
  if (!parts) return norm;
  const { count, sides } = parts;

  // Paizo May 2015 Size FAQ non-ladder conversions:
  // - 1d12 -> 2d6; general Nd12 -> (2N)d6
  if (sides === 12) {
    return stepSingleChartOffset(`${count * 2}d6`, chartSteps);
  }

  // - 2d4 -> 1d8; even Nd4 -> (N/2)d8; odd 3d4 -> 2d6; general odd Nd4 -> nearest d6/d8 equivalent
  if (sides === 4 && count >= 2) {
    if (count % 2 === 0) {
      return stepSingleChartOffset(`${count / 2}d8`, chartSteps);
    }
    if (count === 3) {
      return stepSingleChartOffset("2d6", chartSteps);
    }
    const equivSixes = Math.max(2, Math.round((count * 2.5) / 3.5));
    return stepSingleChartOffset(`${equivSixes}d6`, chartSteps);
  }

  // - 2d10 -> scale 1d10 on chart and multiply die count by N (FAQ: 2d10 up +2 -> 4d8, down -1 -> 2d8, down -2 -> 2d6)
  if (sides === 10 && count >= 2) {
    const baseStepped = PF1_DAMAGE_DIE_LADDER[clampLadderIndex(LADDER_INDEX_1D10 + chartSteps)]!;
    const steppedParts = parseDieParts(baseStepped);
    if (steppedParts) {
      return `${steppedParts.count * count}d${steppedParts.sides}`;
    }
    return baseStepped;
  }

  // - Non-ladder Nd6 / Nd8 (e.g. Carnivorous Crystal 7d8, 5d6, 5d8, 7d6):
  //   bracket between adjacent same-die entries on the progression ladder.
  if (sides === 6 || sides === 8) {
    const sameDieIndices: Array<{ idx: number; count: number }> = [];
    for (let i = 0; i < PF1_DAMAGE_DIE_LADDER.length; i += 1) {
      const p = parseDieParts(PF1_DAMAGE_DIE_LADDER[i]!);
      if (p && p.sides === sides) {
        sameDieIndices.push({ idx: i, count: p.count });
      }
    }
    let lowerIdx = sameDieIndices[0]!.idx;
    let upperIdx = sameDieIndices[sameDieIndices.length - 1]!.idx;
    for (let i = 0; i < sameDieIndices.length - 1; i += 1) {
      const lo = sameDieIndices[i]!;
      const hi = sameDieIndices[i + 1]!;
      if (count > lo.count && count < hi.count) {
        lowerIdx = lo.idx;
        upperIdx = hi.idx;
        break;
      }
    }
    if (count > sameDieIndices[sameDieIndices.length - 1]!.count) {
      // Scale beyond 16d6 / 16d8 conservatively: every 2 chart steps doubles or halves
      const factor = chartSteps > 0 ? Math.pow(2, Math.floor((chartSteps + 1) / 2)) : 1 / Math.pow(2, Math.floor((Math.abs(chartSteps) + 1) / 2));
      return `${Math.max(1, Math.round(count * factor))}d${sides}`;
    }
    if (chartSteps > 0) {
      // +1 reaches upper bracket (e.g. 7d8 -> 8d8), +2 skips to next same-die tier (7d8 -> 12d8), +3/+4 -> 16d8
      if (chartSteps === 1) return PF1_DAMAGE_DIE_LADDER[upperIdx]!;
      if (chartSteps === 2) return PF1_DAMAGE_DIE_LADDER[clampLadderIndex(upperIdx + 2)]!;
      return PF1_DAMAGE_DIE_LADDER[clampLadderIndex(upperIdx + 4)]!;
    }
    const downSteps = Math.abs(chartSteps);
    if (downSteps === 1) return PF1_DAMAGE_DIE_LADDER[lowerIdx]!;
    return PF1_DAMAGE_DIE_LADDER[clampLadderIndex(lowerIdx - (downSteps - 1) * 2)]!;
  }

  return norm;
}

function effectiveLadderIndexForThreshold(die: string): number {
  const norm = normalizeDamageDieExpression(die);
  const directIdx = PF1_DAMAGE_DIE_LADDER.indexOf(norm);
  if (directIdx !== -1) return directIdx;
  if (norm === "1d12") return LADDER_INDEX_2D6;
  if (norm === "2d4") return LADDER_INDEX_1D8;
  const parts = parseDieParts(norm);
  if (!parts) return LADDER_INDEX_1D8;
  const avg = parts.count * (parts.sides + 1) / 2;
  if (avg <= 3.5) return LADDER_INDEX_1D6;
  if (avg <= 4.5) return LADDER_INDEX_1D8;
  return LADDER_INDEX_2D6;
}

/**
 * Raw chart-step advancement on `PF1_DAMAGE_DIE_LADDER` (preserving bare `"d2"`,
 * `"1"` floor, and FAQ conversions for `1d12`, `2d4`, `2d10`, `7d8`, etc.).
 */
export function stepDamageDie(baseDie: string, steps: number): string {
  const norm = normalizeDamageDieExpression(baseDie);
  if (steps === 0) return norm;
  return stepSingleChartOffset(norm, Math.trunc(steps));
}

/**
 * Exact Paizo CRB Table 6-5 & May 2015 Size Changes FAQ (`#v5748eaic9t3f`) weapon damage
 * die scaling by **size categories** (not raw chart steps).
 *
 * - Increasing by 1 size category advances **2 chart steps**, UNLESS current size is `<= Small`
 *   OR current damage die is `<= 1d6`, in which case it advances **1 chart step**.
 * - Decreasing by 1 size category drops **2 chart steps**, UNLESS current size is `<= Medium`
 *   OR current damage die is `<= 1d8`, in which case it drops **1 chart step**.
 * - Converts non-ladder dice (`1d12 -> 2d6`, `2d4 -> 1d8`, `2d10 -> 4d8/2d8/2d6`, `7d8 -> 12d8/16d8`,
 *   bare `"d2" -> "1d2"`).
 * - Optional APG p. 247 `Strong Jaw` cap: for Gargantuan or Colossal creatures, doubles natural
 *   attack damage dice when `options.isStrongJaw === true`.
 */
export function scaleDamageDieBySize(
  baseDie: string,
  initialSize: SizeKey = "med",
  sizeDelta = 0,
  options: { readonly isStrongJaw?: boolean } = {},
): string {
  const norm = normalizeDamageDieExpression(baseDie);
  const delta = Math.trunc(sizeDelta);
  if (delta === 0) return norm;

  // APG p. 247: Strong Jaw on Gargantuan or Colossal creatures doubles natural attack damage dice
  if (options.isStrongJaw && delta > 0 && (initialSize === "grg" || initialSize === "col")) {
    const parts = parseDieParts(norm);
    if (parts) return `${parts.count * 2}d${parts.sides}`;
    if (norm === "1") return "2";
    return norm;
  }

  const dir = delta > 0 ? 1 : -1;
  let currentDie = norm;
  let currentSizeIdx = SIZE_INDEX[initialSize] ?? SIZE_INDEX.med;

  for (let i = 0; i < Math.abs(delta); i += 1) {
    const thresholdIdx = effectiveLadderIndexForThreshold(currentDie);
    if (dir > 0) {
      // Increasing: 1 chart step if current size <= Small OR current die <= 1d6; else 2 chart steps
      const chartSteps = (currentSizeIdx <= SIZE_INDEX.sm || thresholdIdx <= LADDER_INDEX_1D6) ? 1 : 2;
      currentDie = stepSingleChartOffset(currentDie, chartSteps);
      currentSizeIdx = Math.min(SIZE_INDEX.col, currentSizeIdx + 1);
    } else {
      // Decreasing: 1 chart step if current size <= Medium OR current die <= 1d8; else 2 chart steps
      const chartSteps = (currentSizeIdx <= SIZE_INDEX.med || thresholdIdx <= LADDER_INDEX_1D8) ? -1 : -2;
      currentDie = stepSingleChartOffset(currentDie, chartSteps);
      currentSizeIdx = Math.max(SIZE_INDEX.fine, currentSizeIdx - 1);
    }
  }

  return currentDie;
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
      ? selectors.filter(
        (s) =>
          s === options.selectorFilter
          || s === "weapon-damage"
          || (s === "damage" && options.selectorFilter !== "kinetic-blast-damage"),
      )
      : selectors;
    if (matchedSelectors.length === 0) continue;

    if (rule.sizeStepDelta) {
      const { steps, kind } = rule.sizeStepDelta;
      const isPolymorphSource = Boolean(
        (rule.sizeStepDelta as { isPolymorphSource?: boolean }).isPolymorphSource,
      );
      if (kind === "actual") {
        // Under Polymorph, non-polymorph actual size spells are suppressed (CombatRules.lean:119-142),
        // while polymorph-sourced actual size shifts (e.g. Giant Form / Alter Self) still apply.
        if (!polymorphActive || isPolymorphSource) {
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
            ...(rule.scope !== undefined ? { scope: rule.scope } : {}),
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
