/**
 * Rule Element 12: SpellEffectLink
 *
 * Declarative spell/ability-to-buff/debuff/figment binding with Personal-range
 * targeting guard and exact PF1e Shadow Magic reality scaling.
 */

import {
  SpecificityTier,
  type RollContext,
  type RulesetVariant,
  type SpellEffectLinkRule,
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
  isNonNegativeInteger,
  isPF1RuleElementKey,
  isPlainObject,
  normalizeBaseFields,
  validateBaseRuleFields,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const INLINE_SUBTYPES = new Set<string>(["spell", "temp", "debuff", "aura", "figment"]);
const TARGET_SCOPES = new Set<string>([
  "self",
  "target",
  "targets-in-template",
  "allies-in-template",
  "enemies-in-template",
  "canvas-marker",
]);
const APPLY_ONS = new Set<string>(["cast", "hit", "failed-save", "saved-partial", "manual-badge"]);
const DURATION_UNITS = new Set<string>(["round", "minute", "hour", "day", "concentration", "permanent"]);
const SHADOW_KEYS = new Set<string>([
  "shadow_conjuration",
  "shadow_evocation",
  "greater_shadow_conjuration",
  "greater_shadow_evocation",
  "shades",
]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"SpellEffectLink"> = Object.freeze({
  key: "SpellEffectLink",
  stage: 5,
  specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
  summary: "Spell-to-buff, debuff, figment, and Shadow Magic reality bindings.",
});

export const SPELL_EFFECT_LINK_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<SpellEffectLinkRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "SpellEffectLink", errors)) {
    return { valid: false, errors };
  }

  const hasUuid = isNonEmptyString(source.effectUuid);
  const hasInline = source.inlineEffect !== undefined && source.inlineEffect !== null;
  if (!hasUuid && !hasInline) {
    errors.push("SpellEffectLink requires either effectUuid or inlineEffect");
  }
  if (source.effectUuid !== undefined && source.effectUuid !== null && !isNonEmptyString(source.effectUuid)) {
    errors.push("effectUuid must be a non-empty string or null");
  }

  if (hasInline) {
    if (!isPlainObject(source.inlineEffect)) {
      errors.push("inlineEffect must be an object or null");
    } else {
      const ie = source.inlineEffect;
      if (!isNonEmptyString(ie.name)) errors.push("inlineEffect.name must be a non-empty string");
      if (ie.img !== undefined && !isNonEmptyString(ie.img)) errors.push("inlineEffect.img must be a non-empty string");
      if (typeof ie.subType !== "string" || !INLINE_SUBTYPES.has(ie.subType)) {
        errors.push('inlineEffect.subType must be "spell", "temp", "debuff", "aura", or "figment"');
      }
      if (ie.conditions !== undefined && (!Array.isArray(ie.conditions) || !ie.conditions.every(isNonEmptyString))) {
        errors.push("inlineEffect.conditions must be an array of non-empty strings");
      }
      if (!Array.isArray(ie.rules)) {
        errors.push("inlineEffect.rules must be an array");
      } else {
        for (let i = 0; i < ie.rules.length; i += 1) {
          const inner = ie.rules[i];
          if (!isPlainObject(inner) || !isPF1RuleElementKey(inner.key)) {
            errors.push(`inlineEffect.rules[${i}] must have a valid Rule Element key`);
          }
        }
      }
    }
  }

  if (typeof source.targetScope !== "string" || !TARGET_SCOPES.has(source.targetScope)) {
    errors.push("targetScope must be a valid SpellEffectLink targetScope");
  }
  if (typeof source.applyOn !== "string" || !APPLY_ONS.has(source.applyOn)) {
    errors.push("applyOn must be a valid SpellEffectLink trigger");
  }
  if (source.personalRangeGuard !== undefined && typeof source.personalRangeGuard !== "boolean") {
    errors.push("personalRangeGuard must be a boolean");
  }

  if (!isPlainObject(source.duration)) {
    errors.push("duration must be an object");
  } else {
    if (!isNonEmptyString(source.duration.formula)) {
      errors.push("duration.formula must be a non-empty formula string");
    }
    if (typeof source.duration.units !== "string" || !DURATION_UNITS.has(source.duration.units)) {
      errors.push("duration.units must be round, minute, hour, day, concentration, or permanent");
    }
    if (
      source.duration.concentrationPlusRounds !== undefined
      && !isNonNegativeInteger(source.duration.concentrationPlusRounds)
    ) {
      errors.push("duration.concentrationPlusRounds must be a non-negative integer");
    }
    if (source.duration.dismissible !== undefined && typeof source.duration.dismissible !== "boolean") {
      errors.push("duration.dismissible must be a boolean");
    }
  }

  if (source.shadowMagic !== undefined && source.shadowMagic !== null) {
    if (!isPlainObject(source.shadowMagic)) {
      errors.push("shadowMagic must be an object or null");
    } else {
      if (typeof source.shadowMagic.spellKey !== "string" || !SHADOW_KEYS.has(source.shadowMagic.spellKey)) {
        errors.push("shadowMagic.spellKey must be a canonical PF1e Shadow Magic spell key");
      }
      if (
        !isFiniteNumber(source.shadowMagic.baseReality)
        || source.shadowMagic.baseReality <= 0
        || source.shadowMagic.baseReality > 1
      ) {
        errors.push("shadowMagic.baseReality must be a number in (0, 1]");
      }
      if (typeof source.shadowMagic.allowSolidShadows !== "boolean") {
        errors.push("shadowMagic.allowSolidShadows must be a boolean");
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as SpellEffectLinkRule;
  const normalized: SpellEffectLinkRule = normalizeBaseFields(
    {
      ...raw,
      effectUuid: raw.effectUuid ? raw.effectUuid.trim() : null,
      inlineEffect: raw.inlineEffect ?? null,
      personalRangeGuard: raw.personalRangeGuard ?? (raw.targetScope === "self"),
      shadowMagic: raw.shadowMagic ?? null,
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateSpellEffectLink = validateRuleElement;

export function isSpellEffectLinkRule(source: unknown): source is SpellEffectLinkRule {
  return validateRuleElement(source).valid;
}

export interface EvaluatedSpellEffectLink {
  readonly blocked: boolean;
  readonly blockReason: "personal-range-non-self" | null;
  readonly effectUuid: string | null;
  readonly inlineEffectName: string | null;
  readonly targetScope: SpellEffectLinkRule["targetScope"];
  readonly applyOn: SpellEffectLinkRule["applyOn"];
  readonly durationValue: number;
  readonly durationUnits: SpellEffectLinkRule["duration"]["units"];
  readonly shadowReality: number | null;
}

export function evaluateSpellEffectLink(
  rule: SpellEffectLinkRule,
  context: RollContext,
  rollData: FormulaRollData,
  options: {
    rulesetVariant?: RulesetVariant;
    targetIsSelf?: boolean;
    solidShadowsActive?: boolean;
    extraRealityBonus?: number;
  } = {},
): EvaluatedSpellEffectLink | null {
  if (rule.ignored) return null;
  if (options.rulesetVariant && !matchesRulesetScope(rule.rulesetScope, options.rulesetVariant)) return null;
  if (!evaluatePredicates(rule.predicate, context)) return null;

  const targetIsSelf = options.targetIsSelf ?? true;
  if (rule.personalRangeGuard && !targetIsSelf) {
    return {
      blocked: true,
      blockReason: "personal-range-non-self",
      effectUuid: rule.effectUuid ?? null,
      inlineEffectName: rule.inlineEffect?.name ?? null,
      targetScope: rule.targetScope,
      applyOn: rule.applyOn,
      durationValue: 0,
      durationUnits: rule.duration.units,
      shadowReality: null,
    };
  }

  const durationValue = rule.duration.units === "permanent"
    ? Infinity
    : Math.max(0, Math.floor(evaluateNumericValue(rule.duration.formula, rollData, context.values)));

  let shadowReality: number | null = null;
  if (rule.shadowMagic) {
    let reality = rule.shadowMagic.baseReality;
    if (rule.shadowMagic.allowSolidShadows && options.solidShadowsActive) {
      reality += 0.2;
    }
    if (options.extraRealityBonus) {
      reality += options.extraRealityBonus;
    }
    shadowReality = Math.min(1, Math.max(0, Math.round(reality * 100) / 100));
  }

  return {
    blocked: false,
    blockReason: null,
    effectUuid: rule.effectUuid ?? null,
    inlineEffectName: rule.inlineEffect?.name ?? null,
    targetScope: rule.targetScope,
    applyOn: rule.applyOn,
    durationValue,
    durationUnits: rule.duration.units,
    shadowReality,
  };
}

export const SpellEffectLinkProcessor: RuleElementProcessor<SpellEffectLinkRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isSpellEffectLinkRule,
  validateRuleElement,
});
