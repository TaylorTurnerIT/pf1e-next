/**
 * Rule Element 10: Aura
 *
 * Spatial canvas aura emanations and line-of-effect enforcement (e.g. Paladin Aura of Courage,
 * Bardic Performance, Antimagic Field).
 */

import {
  SpecificityTier,
  type AuraRule,
  type PF1RuleElementSource,
  type PredicateStatement,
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
  isFiniteNumber,
  isNonEmptyString,
  isPF1RuleElementKey,
  isPlainObject,
  isSaveKey,
  normalizeBaseFields,
  validateBaseRuleFields,
  validateNumberOrFormula,
  validatePredicateArray,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const SHAPES = new Set<string>(["emanation", "cone"]);
const AFFECTS = new Set<string>(["self-and-allies", "allies", "enemies", "all"]);
const POWER_TYPES = new Set<string>(["Ex", "Su", "Sp", "spell", "magic-item", "mundane"]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"Aura"> = Object.freeze({
  key: "Aura",
  stage: 4,
  specificityTier: SpecificityTier.CLASS_FEATURE,
  summary: "Spatial canvas aura emanations and line-of-effect enforcement.",
});

export const AURA_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<AuraRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "Aura", errors)) {
    return { valid: false, errors };
  }

  if (!isNonEmptyString(source.slug)) {
    errors.push("slug must be a non-empty string");
  }
  validateNumberOrFormula(source.radiusFt, "radiusFt", errors);
  if (typeof source.radiusFt === "number" && source.radiusFt <= 0) {
    errors.push("radiusFt must be greater than 0");
  }
  if (source.shape !== undefined && (typeof source.shape !== "string" || !SHAPES.has(source.shape))) {
    errors.push('shape must be "emanation" or "cone"');
  }
  if (typeof source.affects !== "string" || !AFFECTS.has(source.affects)) {
    errors.push('affects must be "self-and-allies", "allies", "enemies", or "all"');
  }
  if (source.requiresLineOfEffect !== undefined && typeof source.requiresLineOfEffect !== "boolean") {
    errors.push("requiresLineOfEffect must be a boolean");
  }
  if (source.suppressesMagic !== undefined && typeof source.suppressesMagic !== "boolean") {
    errors.push("suppressesMagic must be a boolean");
  }
  if (source.powerType !== undefined && (typeof source.powerType !== "string" || !POWER_TYPES.has(source.powerType))) {
    errors.push('powerType must be "Ex", "Su", "Sp", "spell", "magic-item", or "mundane"');
  }

  if (!Array.isArray(source.effects)) {
    errors.push("effects must be an array");
  } else {
    for (let i = 0; i < source.effects.length; i += 1) {
      const eff = source.effects[i];
      if (!isPlainObject(eff)) {
        errors.push(`effects[${i}] must be an object`);
        continue;
      }
      if (eff.uuid !== undefined && !isNonEmptyString(eff.uuid)) {
        errors.push(`effects[${i}].uuid must be a non-empty string`);
      }
      if (eff.inlineRules !== undefined) {
        if (!Array.isArray(eff.inlineRules)) {
          errors.push(`effects[${i}].inlineRules must be an array`);
        } else {
          for (let j = 0; j < eff.inlineRules.length; j += 1) {
            const inner = eff.inlineRules[j];
            if (!isPlainObject(inner) || !isPF1RuleElementKey(inner.key)) {
              errors.push(`effects[${i}].inlineRules[${j}] must have a valid Rule Element key`);
            }
          }
        }
      }
      if (eff.save !== undefined) {
        if (!isPlainObject(eff.save)) {
          errors.push(`effects[${i}].save must be an object`);
        } else {
          if (!isSaveKey(eff.save.type)) {
            errors.push(`effects[${i}].save.type must be fort, ref, or will`);
          }
          if (!isNonEmptyString(eff.save.dc)) {
            errors.push(`effects[${i}].save.dc must be a non-empty formula string`);
          }
          if (
            eff.save.immuneOnSuccessHours !== undefined
            && (!isFiniteNumber(eff.save.immuneOnSuccessHours) || eff.save.immuneOnSuccessHours < 0)
          ) {
            errors.push(`effects[${i}].save.immuneOnSuccessHours must be a non-negative finite number`);
          }
        }
      }
      validatePredicateArray(eff.predicate, `effects[${i}].predicate`, errors);
    }
  }

  if (source.visual !== undefined) {
    if (!isPlainObject(source.visual)) {
      errors.push("visual must be an object");
    } else {
      if (!isNonEmptyString(source.visual.color)) {
        errors.push("visual.color must be a non-empty string");
      }
      if (!isFiniteNumber(source.visual.opacity) || source.visual.opacity < 0 || source.visual.opacity > 1) {
        errors.push("visual.opacity must be a number in [0, 1]");
      }
      if (typeof source.visual.showToPlayers !== "boolean") {
        errors.push("visual.showToPlayers must be a boolean");
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as AuraRule;
  const defaultTier = raw.suppressesMagic
    ? SpecificityTier.EXPLICIT_PROHIBITION_OR_ERRATA
    : SCHEMA_METADATA.specificityTier;

  const normalized: AuraRule = normalizeBaseFields(
    {
      ...raw,
      slug: raw.slug.trim(),
      shape: raw.shape ?? "emanation",
      requiresLineOfEffect: raw.requiresLineOfEffect ?? true,
      suppressesMagic: raw.suppressesMagic ?? false,
      ...(raw.powerType !== undefined ? { powerType: raw.powerType } : {}),
    },
    defaultTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateAura = validateRuleElement;

export function isAuraRule(source: unknown): source is AuraRule {
  return validateRuleElement(source).valid;
}

export interface EvaluatedAura {
  readonly id?: string;
  readonly slug: string;
  readonly label: string;
  readonly radiusFt: number;
  readonly shape: "emanation" | "cone";
  readonly affects: AuraRule["affects"];
  readonly requiresLineOfEffect: boolean;
  readonly suppressesMagic: boolean;
  readonly powerType: NonNullable<AuraRule["powerType"]>;
  readonly visual?: AuraRule["visual"];
  readonly effects: readonly {
    uuid?: string;
    inlineRules?: readonly PF1RuleElementSource[];
    predicate?: readonly PredicateStatement[];
    save?: { type: SaveKey; dc: number; immuneOnSuccessHours?: number };
  }[];
}

export function evaluateAuras(
  rules: readonly AuraRule[],
  context: RollContext,
  rollData: FormulaRollData,
  rulesetVariant: RulesetVariant = "paizo_1pp",
): EvaluatedAura[] {
  const active: EvaluatedAura[] = [];

  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]!;
    if (rule.ignored) continue;
    if (!matchesRulesetScope(rule.rulesetScope, rulesetVariant)) continue;
    if (!evaluatePredicates(rule.predicate, context)) continue;

    const radiusFt = Math.max(0, evaluateNumericValue(rule.radiusFt, rollData, context.values));
    if (radiusFt <= 0) continue;

    const powerType: NonNullable<AuraRule["powerType"]> =
      rule.powerType ?? (rule.suppressesMagic ? "spell" : "Su");

    active.push({
      ...(rule.id !== undefined ? { id: rule.id } : {}),
      slug: rule.slug,
      label: rule.label ?? rule.slug,
      radiusFt,
      shape: rule.shape ?? "emanation",
      affects: rule.affects,
      requiresLineOfEffect: rule.requiresLineOfEffect ?? true,
      suppressesMagic: rule.suppressesMagic ?? false,
      powerType,
      ...(rule.visual !== undefined ? { visual: rule.visual } : {}),
      effects: rule.effects.map((eff) => ({
        ...(eff.uuid !== undefined ? { uuid: eff.uuid } : {}),
        ...(eff.inlineRules !== undefined ? { inlineRules: eff.inlineRules } : {}),
        ...(eff.predicate !== undefined ? { predicate: eff.predicate } : {}),
        ...(eff.save
          ? {
            save: {
              type: eff.save.type,
              dc: Math.floor(evaluateNumericValue(eff.save.dc, rollData, context.values)),
              ...(eff.save.immuneOnSuccessHours !== undefined
                ? { immuneOnSuccessHours: eff.save.immuneOnSuccessHours }
                : {}),
            },
          }
          : {}),
      })),
    });
  }

  return active;
}

export const AuraProcessor: RuleElementProcessor<AuraRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isAuraRule,
  validateRuleElement,
});
