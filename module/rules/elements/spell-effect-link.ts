/**
 * Rule Element 12: SpellEffectLink
 *
 * Declarative spell/ability-to-buff/debuff/figment binding with Personal-range
 * targeting guard and exact PF1e Shadow Magic reality scaling.
 */

import {
  SHADOW_SPELLS,
  evaluateShadowCast,
  type ShadowCastResult,
  type ShadowMetamagicRodTier,
  type ShadowSpellKey,
} from "../../engine/shadow-disbelief";
import {
  SpecificityTier,
  type PF1RuleElementSource,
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
import { validateActionTrigger } from "./action-trigger";
import { validateArchetypeReplace } from "./archetype-replace";
import { validateAura } from "./aura";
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
import { validateChoiceSet } from "./choice-set";
import { validateCriticalSpec } from "./critical-spec";
import { validateDamageDice } from "./damage-dice";
import { validateFlatModifier } from "./flat-modifier";
import { validateGrantItem } from "./grant-item";
import { validateMetamagicModifier } from "./metamagic-modifier";
import { validatePolymorphForm } from "./polymorph-form";
import { validateResistanceDR } from "./resistance-dr";
import { validateRollOption } from "./roll-option";
import { validateStatReplacement } from "./stat-replacement";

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

const MAX_INLINE_RULE_DEPTH = 4;

function validateInlineRule(inner: unknown, depth: number): RuleValidationResult<PF1RuleElementSource> {
  if (!isPlainObject(inner) || !isPF1RuleElementKey(inner.key)) {
    return { valid: false, errors: ["must have a valid Rule Element key"] };
  }
  switch (inner.key) {
    case "FlatModifier":
      return validateFlatModifier(inner);
    case "ResistanceDR":
      return validateResistanceDR(inner);
    case "DamageDice":
      return validateDamageDice(inner);
    case "RollOption":
      return validateRollOption(inner);
    case "ChoiceSet":
      return validateChoiceSet(inner);
    case "GrantItem":
      return validateGrantItem(inner);
    case "StatReplacement":
      return validateStatReplacement(inner);
    case "CriticalSpec":
      return validateCriticalSpec(inner);
    case "MetamagicModifier":
      return validateMetamagicModifier(inner);
    case "PolymorphForm":
      return validatePolymorphForm(inner);
    case "Aura":
      return validateAura(inner);
    case "ActionTrigger":
      return validateActionTrigger(inner);
    case "ArchetypeReplace":
      return validateArchetypeReplace(inner);
    case "SpellEffectLink":
      if (depth >= MAX_INLINE_RULE_DEPTH) {
        return { valid: false, errors: ["nested SpellEffectLink exceeds max recursion depth"] };
      }
      return validateSpellEffectLinkInternal(inner, depth + 1);
  }
}

export function validateRuleElement(source: unknown): RuleValidationResult<SpellEffectLinkRule> {
  return validateSpellEffectLinkInternal(source, 0);
}

function validateSpellEffectLinkInternal(
  source: unknown,
  depth: number,
): RuleValidationResult<SpellEffectLinkRule> {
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
          const innerRes = validateInlineRule(ie.rules[i], depth);
          if (!innerRes.valid) {
            for (const err of innerRes.errors) {
              errors.push(`inlineEffect.rules[${i}]: ${err}`);
            }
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
    const units = source.duration.units;
    if (typeof units !== "string" || !DURATION_UNITS.has(units)) {
      errors.push("duration.units must be round, minute, hour, day, concentration, or permanent");
    }
    const formulaOptional = units === "concentration" || units === "permanent";
    if (formulaOptional) {
      if (source.duration.formula !== undefined && typeof source.duration.formula !== "string") {
        errors.push("duration.formula must be a string when provided");
      }
    } else if (!isNonEmptyString(source.duration.formula)) {
      errors.push("duration.formula must be a non-empty formula string");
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
      const spellKey = source.shadowMagic.spellKey;
      const validKey = typeof spellKey === "string" && SHADOW_KEYS.has(spellKey);
      if (!validKey) {
        errors.push("shadowMagic.spellKey must be a canonical PF1e Shadow Magic spell key");
      }
      if (
        !isFiniteNumber(source.shadowMagic.baseReality)
        || source.shadowMagic.baseReality <= 0
        || source.shadowMagic.baseReality > 1
      ) {
        errors.push("shadowMagic.baseReality must be a number in (0, 1]");
      } else if (validKey) {
        const canonical = SHADOW_SPELLS[spellKey as ShadowSpellKey].baseReality;
        if (Math.abs(source.shadowMagic.baseReality - canonical) > 1e-9) {
          errors.push(
            `shadowMagic.baseReality (${source.shadowMagic.baseReality}) must match canonical ${spellKey} reality (${canonical})`,
          );
        }
      }
      if (typeof source.shadowMagic.allowSolidShadows !== "boolean") {
        errors.push("shadowMagic.allowSolidShadows must be a boolean");
      }
      if (
        source.shadowMagic.isDamaging !== undefined
        && typeof source.shadowMagic.isDamaging !== "boolean"
      ) {
        errors.push("shadowMagic.isDamaging must be a boolean when provided");
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as SpellEffectLinkRule;
  const normalizedDuration = {
    ...raw.duration,
    formula:
      typeof raw.duration.formula === "string"
        ? raw.duration.formula
        : "",
  };
  const normalized: SpellEffectLinkRule = normalizeBaseFields(
    {
      ...raw,
      effectUuid: raw.effectUuid ? raw.effectUuid.trim() : null,
      inlineEffect: raw.inlineEffect ?? null,
      personalRangeGuard: raw.personalRangeGuard ?? (raw.targetScope === "self"),
      duration: normalizedDuration,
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
  readonly blockReason: string | null;
  readonly effectUuid: string | null;
  readonly inlineEffectName: string | null;
  readonly targetScope: SpellEffectLinkRule["targetScope"];
  readonly applyOn: SpellEffectLinkRule["applyOn"];
  readonly durationValue: number;
  readonly durationUnits: SpellEffectLinkRule["duration"]["units"];
  readonly concentrationPlusRounds: number;
  readonly dismissible: boolean;
  readonly shadowReality: number | null;
  readonly shadowCast: ShadowCastResult | null;
  readonly srApplies: boolean | null;
}

export function evaluateSpellEffectLink(
  rule: SpellEffectLinkRule,
  context: RollContext,
  rollData: FormulaRollData,
  options: {
    rulesetVariant?: RulesetVariant;
    targetIsSelf?: boolean;
    /** CRB pp. 53, 82: Share Spells allows Personal-range spells on the caster's owned companion/familiar. */
    shareSpellsEligible?: boolean;
    solidShadowsActive?: boolean;
    extraRealityBonus?: number;
    isDamaging?: boolean;
    isObjectTarget?: boolean;
    targetWillMod?: number;
    targetSr?: number;
    casterLevel?: number;
    srPenetrationBonus?: number;
    mimickedSpellLevel?: number;
    metamagicReducer?: number;
    metamagicRod?: boolean;
    metamagicRodTier?: ShadowMetamagicRodTier | null;
    metamagicRodCharges?: number;
  } = {},
): EvaluatedSpellEffectLink | null {
  if (rule.ignored) return null;
  if (options.rulesetVariant && !matchesRulesetScope(rule.rulesetScope, options.rulesetVariant)) return null;
  if (!evaluatePredicates(rule.predicate, context)) return null;

  const concentrationPlusRounds = rule.duration.concentrationPlusRounds ?? 0;
  const dismissible = rule.duration.dismissible ?? false;

  // Fail closed when personalRangeGuard is active: require explicit targetIsSelf === true OR Share Spells exemption.
  const targetIsSelf = options.targetIsSelf === true;
  const shareSpellsExempt = options.shareSpellsEligible === true;
  if (rule.personalRangeGuard && !targetIsSelf && !shareSpellsExempt) {
    return {
      blocked: true,
      blockReason: "personal-range-non-self",
      effectUuid: rule.effectUuid ?? null,
      inlineEffectName: rule.inlineEffect?.name ?? null,
      targetScope: rule.targetScope,
      applyOn: rule.applyOn,
      durationValue: 0,
      durationUnits: rule.duration.units,
      concentrationPlusRounds,
      dismissible,
      shadowReality: null,
      shadowCast: null,
      srApplies: rule.shadowMagic ? true : null,
    };
  }

  let durationValue: number;
  if (rule.duration.units === "permanent") {
    durationValue = Infinity;
  } else if (rule.duration.units === "concentration") {
    const formulaStr = (rule.duration.formula ?? "").trim();
    durationValue = formulaStr.length > 0
      ? Math.max(0, Math.floor(evaluateNumericValue(formulaStr, rollData, context.values)))
      : 0;
  } else {
    durationValue = Math.max(0, Math.floor(evaluateNumericValue(rule.duration.formula, rollData, context.values)));
  }

  let shadowReality: number | null = null;
  let shadowCast: ShadowCastResult | null = null;
  let srApplies: boolean | null = null;

  if (rule.shadowMagic) {
    if (options.extraRealityBonus !== undefined && !Number.isFinite(options.extraRealityBonus)) {
      return {
        blocked: true,
        blockReason: "non_finite_extra_reality_bonus",
        effectUuid: rule.effectUuid ?? null,
        inlineEffectName: rule.inlineEffect?.name ?? null,
        targetScope: rule.targetScope,
        applyOn: rule.applyOn,
        durationValue: 0,
        durationUnits: rule.duration.units,
        concentrationPlusRounds,
        dismissible,
        shadowReality: 0,
        shadowCast: null,
        srApplies: true,
      };
    }

    const solidShadows = Boolean(rule.shadowMagic.allowSolidShadows && options.solidShadowsActive);
    const ruleIsDamaging = (rule.shadowMagic as { readonly isDamaging?: boolean }).isDamaging;
    const isDamaging = options.isDamaging ?? ruleIsDamaging ?? true;

    shadowCast = evaluateShadowCast({
      spellKey: rule.shadowMagic.spellKey,
      targetWillMod: options.targetWillMod ?? 0,
      solidShadows,
      isDamaging,
      isObjectTarget: options.isObjectTarget ?? false,
      targetSr: options.targetSr ?? 0,
      casterLevel: options.casterLevel ?? 10,
      srPenetrationBonus: options.srPenetrationBonus ?? 0,
      ...(options.mimickedSpellLevel !== undefined ? { mimickedSpellLevel: options.mimickedSpellLevel } : {}),
      ...(options.metamagicReducer !== undefined ? { metamagicReducer: options.metamagicReducer } : {}),
      ...(options.metamagicRod !== undefined ? { metamagicRod: options.metamagicRod } : {}),
      ...(options.metamagicRodTier !== undefined ? { metamagicRodTier: options.metamagicRodTier } : {}),
      ...(options.metamagicRodCharges !== undefined ? { metamagicRodCharges: options.metamagicRodCharges } : {}),
    });
    srApplies = shadowCast.srApplies;

    if (!shadowCast.legal) {
      return {
        blocked: true,
        blockReason: shadowCast.blockedReason ?? "illegal-shadow-cast",
        effectUuid: rule.effectUuid ?? null,
        inlineEffectName: rule.inlineEffect?.name ?? null,
        targetScope: rule.targetScope,
        applyOn: rule.applyOn,
        durationValue: 0,
        durationUnits: rule.duration.units,
        concentrationPlusRounds,
        dismissible,
        shadowReality: 0,
        shadowCast,
        srApplies: true,
      };
    }

    const extra = options.extraRealityBonus ?? 0;
    const baseReality = shadowCast.disbelievedMultiplier;
    const combined = baseReality === 0 && !isDamaging ? 0 : baseReality + extra;
    shadowReality = Math.min(1, Math.max(0, Math.round(combined * 100) / 100));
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
    concentrationPlusRounds,
    dismissible,
    shadowReality,
    shadowCast,
    srApplies,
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
