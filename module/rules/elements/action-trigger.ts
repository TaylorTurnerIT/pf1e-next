/**
 * Rule Element 13: ActionTrigger
 *
 * Declarative event-driven combat reactions and on-hit hooks with strict weapon
 * and resource preconditions (e.g. Swashbuckler Opportune Parry requires light
 * or one-handed piercing melee weapon, blocking Longbow Parry).
 */

import {
  SpecificityTier,
  type ActionTriggerRule,
  type RollContext,
  type RulesetVariant,
} from "../../engine/types";
import { evaluatePredicates, matchesRulesetScope } from "../formula";
import {
  isFiniteNumber,
  isNonEmptyString,
  isPlainObject,
  isSaveKey,
  normalizeBaseFields,
  validateBaseRuleFields,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const TRIGGER_EVENTS = new Set<string>([
  "on-attack-roll",
  "on-hit",
  "on-crit",
  "on-miss",
  "on-save-roll",
  "on-save-fail",
  "on-save-pass",
  "on-damage-taken",
  "on-turn-start",
  "on-turn-end",
  "on-round-end",
]);
const ACTION_COSTS = new Set<string>(["none", "free", "immediate", "swift"]);
const HANDEDNESS_VALUES = new Set<string>(["light", "1h", "2h", "natural"]);
const MANEUVERS = new Set<string>(["grab", "trip", "bull-rush", "disarm", "sunder", "dirty-trick"]);
const OPPOSED_ROLLS = new Set<string>(["attack", "cmb", "save", "skill"]);
const CONCENTRATION_COSTS = new Set<string>(["swift", "move", "standard"]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"ActionTrigger"> = Object.freeze({
  key: "ActionTrigger",
  stage: 5,
  specificityTier: SpecificityTier.CLASS_FEATURE,
  summary: "Event-driven combat reactions, weapon preconditions, and on-hit triggers.",
});

export const ACTION_TRIGGER_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<ActionTriggerRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "ActionTrigger", errors)) {
    return { valid: false, errors };
  }

  if (typeof source.event !== "string" || !TRIGGER_EVENTS.has(source.event)) {
    errors.push("event must be a canonical ActionTrigger combat event");
  }
  if (typeof source.actionCost !== "string" || !ACTION_COSTS.has(source.actionCost)) {
    errors.push('actionCost must be "none", "free", "immediate", or "swift"');
  }

  if (source.weaponPreconditions !== undefined) {
    if (!isPlainObject(source.weaponPreconditions)) {
      errors.push("weaponPreconditions must be an object");
    } else {
      const wp = source.weaponPreconditions;
      if (wp.meleeOnly !== undefined && typeof wp.meleeOnly !== "boolean") {
        errors.push("weaponPreconditions.meleeOnly must be a boolean");
      }
      if (wp.handedness !== undefined) {
        if (!Array.isArray(wp.handedness) || !wp.handedness.every((h) => typeof h === "string" && HANDEDNESS_VALUES.has(h))) {
          errors.push('weaponPreconditions.handedness must contain "light", "1h", "2h", or "natural"');
        }
      }
      if (wp.damageTypes !== undefined) {
        if (!Array.isArray(wp.damageTypes) || !wp.damageTypes.every(isNonEmptyString)) {
          errors.push("weaponPreconditions.damageTypes must be an array of non-empty strings");
        }
      }
    }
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
    }
  }

  if (!isPlainObject(source.outcome) || typeof source.outcome.kind !== "string") {
    errors.push("outcome must be an object with a valid kind");
  } else {
    const out = source.outcome;
    switch (out.kind) {
      case "free-maneuver":
        if (typeof out.maneuver !== "string" || !MANEUVERS.has(out.maneuver)) {
          errors.push("outcome.maneuver must be a valid combat maneuver");
        }
        if (out.bonus !== undefined && !isNonEmptyString(out.bonus)) {
          errors.push("outcome.bonus must be a non-empty formula string");
        }
        break;
      case "apply-condition":
        if (!isNonEmptyString(out.conditionId)) errors.push("outcome.conditionId must be a non-empty string");
        if (!isNonEmptyString(out.duration)) errors.push("outcome.duration must be a non-empty string");
        if (out.save !== undefined) {
          if (!isPlainObject(out.save) || !isSaveKey(out.save.type) || !isNonEmptyString(out.save.dc)) {
            errors.push("outcome.save must have valid type (fort|ref|will) and non-empty dc");
          }
        }
        break;
      case "apply-damage":
        if (!isNonEmptyString(out.formula)) errors.push("outcome.formula must be a non-empty string");
        if (!isNonEmptyString(out.damageType)) errors.push("outcome.damageType must be a non-empty string");
        break;
      case "modify-save-damage":
        if (!isFiniteNumber(out.onPassMultiplier) || out.onPassMultiplier < 0) {
          errors.push("outcome.onPassMultiplier must be a non-negative finite number");
        }
        if (out.onFailMultiplier !== undefined && (!isFiniteNumber(out.onFailMultiplier) || out.onFailMultiplier < 0)) {
          errors.push("outcome.onFailMultiplier must be a non-negative finite number");
        }
        break;
      case "prompt-reaction":
        if (!isNonEmptyString(out.promptLabel)) errors.push("outcome.promptLabel must be a non-empty string");
        if (typeof out.opposedRoll !== "string" || !OPPOSED_ROLLS.has(out.opposedRoll)) {
          errors.push('outcome.opposedRoll must be "attack", "cmb", "save", or "skill"');
        }
        if (!isNonEmptyString(out.onSuccess)) errors.push("outcome.onSuccess must be a non-empty string");
        break;
      case "maintain-concentration":
        if (
          out.actionCostOverride !== undefined
          && (typeof out.actionCostOverride !== "string" || !CONCENTRATION_COSTS.has(out.actionCostOverride))
        ) {
          errors.push('outcome.actionCostOverride must be "swift", "move", or "standard"');
        }
        break;
      default:
        errors.push(`Unsupported ActionTrigger outcome.kind "${out.kind}"`);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as ActionTriggerRule;
  const normalized: ActionTriggerRule = normalizeBaseFields(
    {
      ...raw,
      resourceCost: raw.resourceCost ?? null,
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateActionTrigger = validateRuleElement;

export function isActionTriggerRule(source: unknown): source is ActionTriggerRule {
  return validateRuleElement(source).valid;
}

export interface TriggerWeaponInfo {
  readonly isMelee: boolean;
  readonly handedness: "light" | "1h" | "2h" | "natural";
  readonly damageTypes: readonly string[];
}

export interface EvaluatedActionTrigger {
  readonly label: string;
  readonly event: ActionTriggerRule["event"];
  readonly actionCost: ActionTriggerRule["actionCost"];
  readonly outcome: ActionTriggerRule["outcome"];
  readonly resourceCost: ActionTriggerRule["resourceCost"];
}

export function evaluateActionTriggers(
  rules: readonly ActionTriggerRule[],
  event: ActionTriggerRule["event"],
  context: RollContext,
  options: {
    rulesetVariant?: RulesetVariant;
    weapon?: TriggerWeaponInfo;
    resourcePools?: Readonly<Record<string, number>>;
  } = {},
): EvaluatedActionTrigger[] {
  const fired: EvaluatedActionTrigger[] = [];

  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]!;
    if (rule.ignored) continue;
    if (rule.event !== event) continue;
    if (options.rulesetVariant && !matchesRulesetScope(rule.rulesetScope, options.rulesetVariant)) continue;
    if (!evaluatePredicates(rule.predicate, context)) continue;

    if (rule.weaponPreconditions) {
      const wp = rule.weaponPreconditions;
      const weapon = options.weapon;
      if (!weapon) continue;
      if (wp.meleeOnly && !weapon.isMelee) continue;
      if (wp.handedness && wp.handedness.length > 0 && !wp.handedness.includes(weapon.handedness)) continue;
      if (wp.damageTypes && wp.damageTypes.length > 0) {
        const weaponTypes = new Set(weapon.damageTypes.map((d) => d.toLowerCase()));
        const matchesType = wp.damageTypes.some((req) => weaponTypes.has(req.toLowerCase()));
        if (!matchesType) continue;
      }
    }

    if (rule.resourceCost && options.resourcePools) {
      const available = options.resourcePools[rule.resourceCost.poolTag] ?? 0;
      if (available < rule.resourceCost.amount) continue;
    }

    fired.push({
      label: rule.label ?? rule.sourceTag ?? "ActionTrigger",
      event: rule.event,
      actionCost: rule.actionCost,
      outcome: rule.outcome,
      resourceCost: rule.resourceCost ?? null,
    });
  }

  return fired;
}

export const ActionTriggerProcessor: RuleElementProcessor<ActionTriggerRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isActionTriggerRule,
  validateRuleElement,
});
