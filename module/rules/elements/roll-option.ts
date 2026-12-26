/**
 * Rule Element 3: RollOption
 *
 * Declares toggleable combat stances, class modes, and predicate flags
 * resolved during Stage 1 with mutual-exclusivity enforcement.
 */

import {
  SpecificityTier,
  type RollContext,
  type RollOptionProhibitions,
  type RollOptionRule,
  type RulesetVariant,
} from "../../engine/types";
import {
  evaluateResourcePoolTransaction,
  normalizeResourcePoolTransaction,
  type ResourcePoolCheckInput,
  type ResourcePoolCheckResult,
  type ResourcePoolTransaction,
} from "../../combat-next/class-actions-engine";
import { evaluatePredicates, matchesRulesetScope } from "../formula";

export {
  evaluateResourcePoolTransaction,
  normalizeResourcePoolTransaction,
  type ResourcePoolCheckInput,
  type ResourcePoolCheckResult,
  type ResourcePoolTransaction,
};
import {
  isFiniteNumber,
  isNonEmptyString,
  isPlainObject,
  normalizeBaseFields,
  validateBaseRuleFields,
  validatePredicateArray,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const PLACEMENTS = new Set<string>(["combat-dock", "sheet-actions", "roll-dialog", "hidden"]);
const ACTION_COSTS = new Set<string>(["passive", "free", "swift", "move", "standard"]);
const RESOURCE_PERIODS = new Set<string>(["round", "use", "minute"]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"RollOption"> = Object.freeze({
  key: "RollOption",
  stage: 1,
  specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
  summary: "Toggleable combat stances, class modes, and predicate flags.",
});

export const ROLL_OPTION_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<RollOptionRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "RollOption", errors)) {
    return { valid: false, errors };
  }

  if (!isNonEmptyString(source.domain)) {
    errors.push("domain must be a non-empty string");
  }
  if (!isNonEmptyString(source.option)) {
    errors.push("option must be a non-empty string");
  }
  if (source.toggleable !== undefined && typeof source.toggleable !== "boolean") {
    errors.push("toggleable must be a boolean when provided");
  }
  if (
    source.defaultValue !== undefined
    && typeof source.defaultValue !== "boolean"
    && typeof source.defaultValue !== "string"
  ) {
    errors.push("defaultValue must be a boolean or string when provided");
  }
  if (source.placement !== undefined && (typeof source.placement !== "string" || !PLACEMENTS.has(source.placement))) {
    errors.push('placement must be "combat-dock", "sheet-actions", "roll-dialog", or "hidden"');
  }
  if (source.suboptions !== undefined) {
    if (!Array.isArray(source.suboptions)) {
      errors.push("suboptions must be an array");
    } else {
      for (let i = 0; i < source.suboptions.length; i += 1) {
        const sub = source.suboptions[i];
        if (!isPlainObject(sub)) {
          errors.push(`suboptions[${i}] must be an object`);
          continue;
        }
        if (!isNonEmptyString(sub.value)) {
          errors.push(`suboptions[${i}].value must be a non-empty string`);
        }
        if (!isNonEmptyString(sub.label)) {
          errors.push(`suboptions[${i}].label must be a non-empty string`);
        }
        validatePredicateArray(sub.predicate, `suboptions[${i}].predicate`, errors);
      }
    }
  }
  if (source.mutuallyExclusiveWith !== undefined) {
    if (!Array.isArray(source.mutuallyExclusiveWith)) {
      errors.push("mutuallyExclusiveWith must be an array of strings");
    } else {
      for (let i = 0; i < source.mutuallyExclusiveWith.length; i += 1) {
        if (!isNonEmptyString(source.mutuallyExclusiveWith[i])) {
          errors.push(`mutuallyExclusiveWith[${i}] must be a non-empty string`);
        }
      }
    }
  }
  if (source.exclusiveGroup !== undefined && !isNonEmptyString(source.exclusiveGroup)) {
    errors.push("exclusiveGroup must be a non-empty string when provided");
  }
  if (source.prohibitions !== undefined) {
    if (!isPlainObject(source.prohibitions)) {
      errors.push("prohibitions must be an object when provided");
    } else {
      if (
        source.prohibitions.blocksSpellcasting !== undefined
        && typeof source.prohibitions.blocksSpellcasting !== "boolean"
      ) {
        errors.push("prohibitions.blocksSpellcasting must be a boolean when provided");
      }
      if (
        source.prohibitions.blocksConcentration !== undefined
        && typeof source.prohibitions.blocksConcentration !== "boolean"
      ) {
        errors.push("prohibitions.blocksConcentration must be a boolean when provided");
      }
    }
  }
  if (
    source.actionCost !== undefined
    && (typeof source.actionCost !== "string" || !ACTION_COSTS.has(source.actionCost))
  ) {
    errors.push('actionCost must be "passive", "free", "swift", "move", or "standard"');
  }
  if (source.resourceCost !== undefined && source.resourceCost !== null) {
    if (!isPlainObject(source.resourceCost)) {
      errors.push("resourceCost must be an object or null");
    } else {
      if (!isNonEmptyString(source.resourceCost.poolTag)) {
        errors.push("resourceCost.poolTag must be a non-empty string");
      }
      if (!isFiniteNumber(source.resourceCost.amount) || source.resourceCost.amount <= 0) {
        errors.push("resourceCost.amount must be a positive finite number");
      }
      if (
        typeof source.resourceCost.per !== "string"
        || !RESOURCE_PERIODS.has(source.resourceCost.per)
      ) {
        errors.push('resourceCost.per must be "round", "use", or "minute"');
      }
      const rc = source.resourceCost as Record<string, unknown>;
      for (const field of ["debitOnActivate", "tickOnTurnStart", "refundOnCancel", "minimumRemaining"] as const) {
        if (rc[field] !== undefined && (!isFiniteNumber(rc[field]) || (rc[field] as number) < 0)) {
          errors.push(`resourceCost.${field} must be a non-negative finite number when provided`);
        }
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as RollOptionRule;
  const normalized: RollOptionRule = normalizeBaseFields(
    {
      ...raw,
      domain: raw.domain.trim(),
      option: raw.option.trim(),
      toggleable: raw.toggleable ?? false,
      defaultValue: raw.defaultValue ?? (raw.toggleable ? false : true),
      placement: raw.placement ?? (raw.toggleable ? "combat-dock" : "hidden"),
      actionCost: raw.actionCost ?? "passive",
      resourceCost: raw.resourceCost ?? null,
      ...(raw.exclusiveGroup !== undefined ? { exclusiveGroup: raw.exclusiveGroup.trim() } : {}),
      ...(raw.prohibitions !== undefined
        ? {
          prohibitions: {
            ...(raw.prohibitions.blocksSpellcasting !== undefined
              ? { blocksSpellcasting: raw.prohibitions.blocksSpellcasting }
              : {}),
            ...(raw.prohibitions.blocksConcentration !== undefined
              ? { blocksConcentration: raw.prohibitions.blocksConcentration }
              : {}),
          },
        }
        : {}),
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateRollOption = validateRuleElement;

export function isRollOptionRule(source: unknown): source is RollOptionRule {
  return validateRuleElement(source).valid;
}

export interface EvaluatedRollOption {
  readonly option: string;
  readonly domain: string;
  readonly enabled: boolean;
  readonly selectedSuboption: string | null;
  readonly selectedSuboptions?: readonly string[];
  readonly toggleable: boolean;
  readonly placement: NonNullable<RollOptionRule["placement"]>;
  readonly suppressedBy: string | null;
  readonly exclusiveGroup?: string;
  readonly prohibitions?: Readonly<RollOptionProhibitions>;
  readonly resourceTransaction?: ResourcePoolTransaction | null;
}

export interface RollOptionResolution {
  readonly activeOptions: ReadonlySet<string>;
  readonly entries: readonly EvaluatedRollOption[];
  readonly suppressedConflicts: readonly { option: string; suppressedBy: string }[];
}

export function evaluateRollOptions(
  rules: readonly RollOptionRule[],
  toggleState: Readonly<Record<string, boolean | string | readonly string[]>>,
  context: RollContext,
  rulesetVariant: RulesetVariant = "paizo_1pp",
): RollOptionResolution {
  const activeOptions = new Set<string>();
  const entries: EvaluatedRollOption[] = [];
  const suppressedConflicts: { option: string; suppressedBy: string }[] = [];

  // Deterministic ordering by descending specificityTier, descending priority, then option key
  const sorted = [...rules].sort((a, b) => {
    const tierDiff = (b.specificityTier ?? SCHEMA_METADATA.specificityTier)
      - (a.specificityTier ?? SCHEMA_METADATA.specificityTier);
    if (tierDiff !== 0) return tierDiff;
    const prioDiff = (b.priority ?? 0) - (a.priority ?? 0);
    if (prioDiff !== 0) return prioDiff;
    return a.option.localeCompare(b.option);
  });

  const enabledMap = new Map<string, RollOptionRule>();
  const enabledByGroup = new Map<string, string>();

  for (let i = 0; i < sorted.length; i += 1) {
    const rule = sorted[i]!;
    if (rule.ignored) continue;
    if (!matchesRulesetScope(rule.rulesetScope, rulesetVariant)) continue;
    if (!evaluatePredicates(rule.predicate, context)) continue;

    const rawToggle = toggleState[rule.option];
    const effective = rawToggle !== undefined
      ? rawToggle
      : (rule.defaultValue ?? (rule.toggleable ? false : true));

    let enabled = false;
    let selectedSuboption: string | null = null;
    let selectedSuboptions: string[] = [];

    if (typeof effective === "boolean") {
      enabled = effective;
    } else if (Array.isArray(effective)) {
      selectedSuboptions = effective.map((s) => String(s).trim()).filter(Boolean);
      enabled = selectedSuboptions.length > 0;
      selectedSuboption = selectedSuboptions[0] ?? null;
    } else if (typeof effective === "string" && effective.length > 0) {
      enabled = true;
      selectedSuboptions = effective.includes(",")
        ? effective.split(",").map((s) => s.trim()).filter(Boolean)
        : [effective];
      selectedSuboption = selectedSuboptions[0] ?? effective;
    }

    let suppressedBy: string | null = null;
    if (enabled && rule.mutuallyExclusiveWith && rule.mutuallyExclusiveWith.length > 0) {
      for (let j = 0; j < rule.mutuallyExclusiveWith.length; j += 1) {
        const conflictKey = rule.mutuallyExclusiveWith[j]!;
        if (enabledMap.has(conflictKey)) {
          suppressedBy = conflictKey;
          enabled = false;
          suppressedConflicts.push({ option: rule.option, suppressedBy: conflictKey });
          break;
        }
      }
    }

    // Also check if any already-enabled rule declared mutual exclusivity against this option
    if (enabled) {
      for (const [otherOption, otherRule] of enabledMap) {
        if (otherRule.mutuallyExclusiveWith?.includes(rule.option)) {
          suppressedBy = otherOption;
          enabled = false;
          suppressedConflicts.push({ option: rule.option, suppressedBy: otherOption });
          break;
        }
      }
    }

    // Enforce exclusiveGroup mutual exclusion across all options sharing the same group key
    const groupKey = typeof rule.exclusiveGroup === "string" ? rule.exclusiveGroup.trim() : "";
    if (enabled && groupKey.length > 0) {
      const existingWinner = enabledByGroup.get(groupKey);
      if (existingWinner !== undefined && existingWinner !== rule.option) {
        suppressedBy = existingWinner;
        enabled = false;
        suppressedConflicts.push({ option: rule.option, suppressedBy: existingWinner });
      }
    }

    if (enabled) {
      enabledMap.set(rule.option, rule);
      if (groupKey.length > 0) {
        enabledByGroup.set(groupKey, rule.option);
      }
      activeOptions.add(rule.option);
      for (const sub of selectedSuboptions) {
        activeOptions.add(`${rule.option}:${sub}`);
      }
    }

    const resourceTransaction = rule.resourceCost
      ? normalizeResourcePoolTransaction(rule.resourceCost)
      : null;

    entries.push({
      option: rule.option,
      domain: rule.domain,
      enabled,
      selectedSuboption,
      ...(selectedSuboptions.length > 0 ? { selectedSuboptions: Object.freeze(selectedSuboptions) } : {}),
      toggleable: rule.toggleable ?? false,
      placement: rule.placement ?? (rule.toggleable ? "combat-dock" : "hidden"),
      suppressedBy,
      ...(groupKey.length > 0 ? { exclusiveGroup: groupKey } : {}),
      ...(rule.prohibitions ? { prohibitions: Object.freeze({ ...rule.prohibitions }) } : {}),
      ...(resourceTransaction ? { resourceTransaction } : {}),
    });
  }

  return { activeOptions, entries, suppressedConflicts };
}

export const RollOptionProcessor: RuleElementProcessor<RollOptionRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isRollOptionRule,
  validateRuleElement,
});
