/**
 * Rule Element 14: MetamagicModifier
 *
 * Enforces PF1e metamagic axioms A_METAMAGIC_01–A_METAMAGIC_05:
 * - Effective spell slot cap <= 9
 * - Metamagic reducer floor >= 0 net slot adjust
 * - Spontaneous full-round casting override with Quicken Spell swift exception
 */

import {
  SpecificityTier,
  type MetamagicModifierRule,
  type RollContext,
  type RulesetVariant,
} from "../../engine/types";
import { evaluatePredicates, matchesRulesetScope } from "../formula";
import {
  isFiniteNumber,
  isNonEmptyString,
  isPlainObject,
  normalizeBaseFields,
  validateBaseRuleFields,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const SPONTANEOUS_CASTING_TIMES = new Set<string>(["full-round", "swift", "unchanged"]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"MetamagicModifier"> = Object.freeze({
  key: "MetamagicModifier",
  stage: 4,
  specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
  summary: "Slot-level, action-economy, and spell-effect metamagic modifiers.",
});

export const METAMAGIC_MODIFIER_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<MetamagicModifierRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "MetamagicModifier", errors)) {
    return { valid: false, errors };
  }

  if (!isNonEmptyString(source.metamagicId)) {
    errors.push("metamagicId must be a non-empty string");
  }
  if (
    typeof source.slotLevelAdjust !== "number"
    || !Number.isInteger(source.slotLevelAdjust)
    || source.slotLevelAdjust < -5
    || source.slotLevelAdjust > 9
  ) {
    errors.push("slotLevelAdjust must be an integer between -5 and 9");
  }
  if (
    source.spontaneousCastingTime !== undefined
    && (typeof source.spontaneousCastingTime !== "string" || !SPONTANEOUS_CASTING_TIMES.has(source.spontaneousCastingTime))
  ) {
    errors.push('spontaneousCastingTime must be "full-round", "swift", or "unchanged"');
  }

  if (!isPlainObject(source.effects)) {
    errors.push("effects must be an object");
  } else {
    const eff = source.effects;
    if (eff.damageDiceMultiplier !== undefined && (!isFiniteNumber(eff.damageDiceMultiplier) || eff.damageDiceMultiplier <= 0)) {
      errors.push("effects.damageDiceMultiplier must be a positive finite number");
    }
    if (eff.maximizeVariableDice !== undefined && typeof eff.maximizeVariableDice !== "boolean") {
      errors.push("effects.maximizeVariableDice must be a boolean");
    }
    if (eff.durationMultiplier !== undefined && (!isFiniteNumber(eff.durationMultiplier) || eff.durationMultiplier <= 0)) {
      errors.push("effects.durationMultiplier must be a positive finite number");
    }
    if (eff.saveRerollOnPass !== undefined && typeof eff.saveRerollOnPass !== "boolean") {
      errors.push("effects.saveRerollOnPass must be a boolean");
    }
    if (eff.realityBonus !== undefined && (!isFiniteNumber(eff.realityBonus) || eff.realityBonus < -1 || eff.realityBonus > 1)) {
      errors.push("effects.realityBonus must be a finite number in [-1, 1]");
    }
    if (eff.dismissAsSwift !== undefined && typeof eff.dismissAsSwift !== "boolean") {
      errors.push("effects.dismissAsSwift must be a boolean");
    }
    if (eff.concealOpposedCheck !== undefined) {
      if (!isPlainObject(eff.concealOpposedCheck)) {
        errors.push("effects.concealOpposedCheck must be an object");
      } else {
        if (
          !Array.isArray(eff.concealOpposedCheck.casterSkills)
          || !eff.concealOpposedCheck.casterSkills.every(isNonEmptyString)
        ) {
          errors.push("effects.concealOpposedCheck.casterSkills must be an array of non-empty strings");
        }
        if (
          !Array.isArray(eff.concealOpposedCheck.observerSkills)
          || !eff.concealOpposedCheck.observerSkills.every(isNonEmptyString)
        ) {
          errors.push("effects.concealOpposedCheck.observerSkills must be an array of non-empty strings");
        }
      }
    }
    if (eff.addConditionOnFail !== undefined) {
      if (
        !isPlainObject(eff.addConditionOnFail)
        || !isNonEmptyString(eff.addConditionOnFail.conditionId)
        || !isNonEmptyString(eff.addConditionOnFail.durationFormula)
      ) {
        errors.push("effects.addConditionOnFail must have non-empty conditionId and durationFormula");
      }
    }
    if (eff.dcDelta !== undefined && (!isFiniteNumber(eff.dcDelta) || !Number.isInteger(eff.dcDelta))) {
      errors.push("effects.dcDelta must be an integer");
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as MetamagicModifierRule;
  const normalized: MetamagicModifierRule = normalizeBaseFields(
    {
      ...raw,
      metamagicId: raw.metamagicId.trim(),
      spontaneousCastingTime: raw.spontaneousCastingTime ?? "full-round",
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateMetamagicModifier = validateRuleElement;

export function isMetamagicModifierRule(source: unknown): source is MetamagicModifierRule {
  return validateRuleElement(source).valid;
}

export interface EvaluatedMetamagicProfile {
  readonly baseSpellLevel: number;
  readonly rawSlotAdjust: number;
  readonly netSlotAdjust: number;
  readonly effectiveSpellLevel: number;
  readonly exceedsMaxSpellSlot: boolean;
  readonly castingTime: "standard" | "full-round" | "swift";
  readonly appliedIds: readonly string[];
  readonly damageDiceMultiplier: number;
  readonly maximizeVariableDice: boolean;
  readonly durationMultiplier: number;
  readonly saveRerollOnPass: boolean;
  readonly realityBonus: number;
  readonly dismissAsSwift: boolean;
  readonly dcDelta: number;
  readonly addedConditions: readonly { conditionId: string; durationFormula: string }[];
}

export function evaluateMetamagicModifiers(
  rules: readonly MetamagicModifierRule[],
  baseSpellLevel: number,
  context: RollContext,
  options: {
    rulesetVariant?: RulesetVariant;
    isSpontaneous?: boolean;
    slotLevelReduction?: number;
  } = {},
): EvaluatedMetamagicProfile {
  const seenIds = new Set<string>();
  const appliedIds: string[] = [];
  let rawSlotAdjust = 0;
  let damageDiceMultiplier = 1;
  let maximizeVariableDice = false;
  let durationMultiplier = 1;
  let saveRerollOnPass = false;
  let realityBonus = 0;
  let dismissAsSwift = false;
  let dcDelta = 0;
  const addedConditions: { conditionId: string; durationFormula: string }[] = [];

  let hasSwiftOverride = false;
  let hasFullRoundUpgrade = false;

  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]!;
    if (rule.ignored) continue;
    if (options.rulesetVariant && !matchesRulesetScope(rule.rulesetScope, options.rulesetVariant)) continue;
    if (!evaluatePredicates(rule.predicate, context)) continue;

    // Same metamagic feat cannot be applied twice to the same spell (CRB p. 113)
    if (seenIds.has(rule.metamagicId)) continue;
    seenIds.add(rule.metamagicId);
    appliedIds.push(rule.metamagicId);

    rawSlotAdjust += rule.slotLevelAdjust;

    if (rule.spontaneousCastingTime === "swift") {
      hasSwiftOverride = true;
    } else if (rule.spontaneousCastingTime === "full-round") {
      hasFullRoundUpgrade = true;
    }

    const eff = rule.effects;
    if (eff.damageDiceMultiplier !== undefined) {
      damageDiceMultiplier *= eff.damageDiceMultiplier;
    }
    if (eff.maximizeVariableDice) {
      maximizeVariableDice = true;
    }
    if (eff.durationMultiplier !== undefined) {
      durationMultiplier *= eff.durationMultiplier;
    }
    if (eff.saveRerollOnPass) {
      saveRerollOnPass = true;
    }
    if (eff.realityBonus !== undefined) {
      realityBonus += eff.realityBonus;
    }
    if (eff.dismissAsSwift) {
      dismissAsSwift = true;
    }
    if (eff.dcDelta !== undefined) {
      dcDelta += eff.dcDelta;
    }
    if (eff.addConditionOnFail) {
      addedConditions.push(eff.addConditionOnFail);
    }
  }

  // A_METAMAGIC: reducer floor >= 0 net slot adjust; max spell slot <= 9
  const reduction = Math.max(0, options.slotLevelReduction ?? 0);
  const netSlotAdjust = Math.max(0, rawSlotAdjust - reduction);
  const effectiveSpellLevel = baseSpellLevel + netSlotAdjust;
  const exceedsMaxSpellSlot = effectiveSpellLevel > 9;

  // Quicken Spell swift override beats spontaneous full-round casting rule
  let castingTime: "standard" | "full-round" | "swift" = "standard";
  if (hasSwiftOverride) {
    castingTime = "swift";
  } else if (options.isSpontaneous && appliedIds.length > 0 && hasFullRoundUpgrade) {
    castingTime = "full-round";
  }

  return {
    baseSpellLevel,
    rawSlotAdjust,
    netSlotAdjust,
    effectiveSpellLevel,
    exceedsMaxSpellSlot,
    castingTime,
    appliedIds,
    damageDiceMultiplier,
    maximizeVariableDice,
    durationMultiplier,
    saveRerollOnPass,
    realityBonus,
    dismissAsSwift,
    dcDelta,
    addedConditions,
  };
}

export const MetamagicModifierProcessor: RuleElementProcessor<MetamagicModifierRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isMetamagicModifierRule,
  validateRuleElement,
});
