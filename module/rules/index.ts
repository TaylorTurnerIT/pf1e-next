/**
 * PF1e-Next Rule Elements & 5-Stage Acyclic ActorPreparationPipeline entrypoint.
 *
 * Wave 0B-2: exports all 14 PF1e-native Rule Element schemas, validators, and
 * processors, the pre-populated RULE_ELEMENT_REGISTRY, unified validateRuleElement,
 * and the deterministic 5-stage acyclic ActorPreparationPipeline.
 *
 * Pure TypeScript only — zero Foundry VTT globals.
 */

import {
  DEFAULT_PROVENANCE,
  PF1_RULE_ELEMENT_KEYS,
  type PF1RuleElementKey,
  type PF1RuleElementSource,
} from "../engine/types";
import {
  isPF1RuleElementKey,
  isPlainObject,
  type PipelineStageNumber,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./elements/base";
import {
  FLAT_MODIFIER_SCHEMA,
  FlatModifierProcessor,
  evaluateFlatModifier,
  isDeferredFlatModifier,
  isFlatModifierRule,
  validateFlatModifier,
} from "./elements/flat-modifier";
import {
  STAT_REPLACEMENT_SCHEMA,
  StatReplacementProcessor,
  evaluateStatReplacements,
  isStatReplacementRule,
  validateStatReplacement,
} from "./elements/stat-replacement";
import {
  ROLL_OPTION_SCHEMA,
  RollOptionProcessor,
  evaluateRollOptions,
  isRollOptionRule,
  validateRollOption,
} from "./elements/roll-option";
import {
  CHOICE_SET_SCHEMA,
  ChoiceSetProcessor,
  evaluateChoiceSet,
  isChoiceSetRule,
  validateChoiceSet,
} from "./elements/choice-set";
import {
  GRANT_ITEM_SCHEMA,
  GrantItemProcessor,
  evaluateGrantItem,
  isGrantItemRule,
  validateGrantItem,
} from "./elements/grant-item";
import {
  ARCHETYPE_REPLACE_SCHEMA,
  ArchetypeReplaceProcessor,
  evaluateArchetypeReplacements,
  isArchetypeReplaceRule,
  validateArchetypeReplace,
} from "./elements/archetype-replace";
import {
  DAMAGE_DICE_SCHEMA,
  DamageDiceProcessor,
  PF1_DAMAGE_DIE_LADDER,
  evaluateDamageDice,
  isDamageDiceRule,
  scaleDamageDieBySize,
  stepDamageDie,
  validateDamageDice,
} from "./elements/damage-dice";
import {
  CRITICAL_SPEC_SCHEMA,
  CriticalSpecProcessor,
  evaluateCriticalSpec,
  isCriticalSpecRule,
  validateCriticalSpec,
} from "./elements/critical-spec";
import {
  RESISTANCE_DR_SCHEMA,
  ResistanceDRProcessor,
  evaluateResistanceDR,
  expandEffectiveAttackTraits,
  isResistanceDRRule,
  resolveIncomingDamage,
  validateResistanceDR,
} from "./elements/resistance-dr";
import {
  AURA_SCHEMA,
  AuraProcessor,
  evaluateAuras,
  isAuraRule,
  validateAura,
} from "./elements/aura";
import {
  POLYMORPH_FORM_SCHEMA,
  PolymorphFormProcessor,
  evaluatePolymorphForms,
  isPolymorphFormRule,
  validatePolymorphForm,
} from "./elements/polymorph-form";
import {
  SPELL_EFFECT_LINK_SCHEMA,
  SpellEffectLinkProcessor,
  evaluateSpellEffectLink,
  isSpellEffectLinkRule,
  validateSpellEffectLink,
} from "./elements/spell-effect-link";
import {
  ACTION_TRIGGER_SCHEMA,
  ActionTriggerProcessor,
  evaluateActionTriggers,
  isActionTriggerRule,
  validateActionTrigger,
} from "./elements/action-trigger";
import {
  METAMAGIC_MODIFIER_SCHEMA,
  MetamagicModifierProcessor,
  evaluateMetamagicModifiers,
  isMetamagicModifierRule,
  validateMetamagicModifier,
} from "./elements/metamagic-modifier";
import {
  DEFAULT_ACTOR_PREPARATION_PIPELINE,
  PF1eActorPreparationPipeline,
  PIPELINE_STAGES,
  createActorPreparationPipeline,
  evaluateRollContext,
  type ActorEquipmentArmorInput,
  type ActorItemInput,
  type ActorPipelineInput,
  type ActorPreparationPipeline as ActorPreparationPipelineContract,
  type ActorPreparationPipelineOptions,
  type DerivedActorTotals,
  type ExtraRollPredicates,
  type PipelineStage1State,
  type PipelineStage2State,
  type PipelineStage3State,
  type PipelineStage4State,
  type PipelineStage5Result,
  type PipelineStageId,
  type PipelineStageMetadata,
  type PreparedActorState,
} from "./pipeline";

export const RULES_SEAM_STATUS = "phase-0b-implemented" as const;
export { DEFAULT_PROVENANCE, PF1_RULE_ELEMENT_KEYS };

export type {
  PipelineStageNumber,
  PipelineStageId,
  PipelineStageMetadata,
  RuleElementProcessor,
  RuleElementSchemaMetadata,
  RuleValidationResult,
  ActorEquipmentArmorInput,
  ActorItemInput,
  ActorPipelineInput,
  ActorPreparationPipelineOptions,
  DerivedActorTotals,
  ExtraRollPredicates,
  PipelineStage1State,
  PipelineStage2State,
  PipelineStage3State,
  PipelineStage4State,
  PipelineStage5Result,
  PreparedActorState,
};

export type { EvaluatedFlatModifier } from "./elements/flat-modifier";
export type { ResolvedStatReplacement, StatReplacementResolution } from "./elements/stat-replacement";
export type { EvaluatedRollOption, RollOptionResolution } from "./elements/roll-option";
export type { EvaluatedChoiceSet } from "./elements/choice-set";
export type { EvaluatedGrantedItem } from "./elements/grant-item";
export type {
  ArchetypeConflict,
  ArchetypeResolution,
  ClassFeatureDescriptor,
  ResolvedClassFeature,
} from "./elements/archetype-replace";
export type { DamageDiceResolution, EvaluatedDamageDiePart } from "./elements/damage-dice";
export type { EvaluatedCriticalSpec } from "./elements/critical-spec";
export type {
  EvaluatedDefenses,
  IncomingDamageInstance,
  ResolvedDREntry,
  ResolvedDamageInstanceBreakdown,
  ResolvedIncomingDamage,
} from "./elements/resistance-dr";
export type { EvaluatedAura } from "./elements/aura";
export type { EvaluatedPolymorphResult, PolymorphGearDescriptor } from "./elements/polymorph-form";
export type { EvaluatedSpellEffectLink } from "./elements/spell-effect-link";
export type { EvaluatedActionTrigger, TriggerWeaponInfo } from "./elements/action-trigger";
export type { EvaluatedMetamagicProfile } from "./elements/metamagic-modifier";

export {
  PIPELINE_STAGES,
  DEFAULT_ACTOR_PREPARATION_PIPELINE,
  PF1eActorPreparationPipeline,
  PF1eActorPreparationPipeline as ActorPreparationPipeline,
  createActorPreparationPipeline,
  evaluateRollContext,
};

export type { ActorPreparationPipelineContract };

export {
  RulesBonusLedger,
  projectTargetSelectors,
  type LedgerModifierEntry,
  type LedgerResolutionResult,
  type StackingLedgerLike,
  type StackingLedgerOptions,
} from "./stacking";

export {
  computeArmorTrainingMaxDexBonus,
  computeEffectiveArmorMaxDex,
  detectItemConstantMagicBonus,
  detectItemIsSizeSpell,
  detectItemWildEnchant,
  extractPipelineItemMetadata,
  mergeDeduplicatedItemRules,
  type ExtractedPipelineItemMetadata,
  type FoundryLikeActorContext,
  type FoundryLikeItem,
} from "./pipeline-item-metadata";

export {
  cloneRollContext,
  evaluateNumericValue,
  evaluatePredicateStatement,
  evaluatePredicates,
  interpolateChoiceTemplate,
  matchesRulesetScope,
  predicateUsesRollTimeNamespace,
  resolveRollDataPath,
  type FormulaRollData,
} from "./formula";

export {
  // 1. FlatModifier
  FLAT_MODIFIER_SCHEMA,
  FlatModifierProcessor,
  validateFlatModifier,
  isFlatModifierRule,
  isDeferredFlatModifier,
  evaluateFlatModifier,
  // 2. StatReplacement
  STAT_REPLACEMENT_SCHEMA,
  StatReplacementProcessor,
  validateStatReplacement,
  isStatReplacementRule,
  evaluateStatReplacements,
  // 3. RollOption
  ROLL_OPTION_SCHEMA,
  RollOptionProcessor,
  validateRollOption,
  isRollOptionRule,
  evaluateRollOptions,
  // 4. ChoiceSet
  CHOICE_SET_SCHEMA,
  ChoiceSetProcessor,
  validateChoiceSet,
  isChoiceSetRule,
  evaluateChoiceSet,
  // 5. GrantItem
  GRANT_ITEM_SCHEMA,
  GrantItemProcessor,
  validateGrantItem,
  isGrantItemRule,
  evaluateGrantItem,
  // 6. ArchetypeReplace
  ARCHETYPE_REPLACE_SCHEMA,
  ArchetypeReplaceProcessor,
  validateArchetypeReplace,
  isArchetypeReplaceRule,
  evaluateArchetypeReplacements,
  // 7. DamageDice
  DAMAGE_DICE_SCHEMA,
  DamageDiceProcessor,
  PF1_DAMAGE_DIE_LADDER,
  validateDamageDice,
  isDamageDiceRule,
  scaleDamageDieBySize,
  stepDamageDie,
  evaluateDamageDice,
  // 8. CriticalSpec
  CRITICAL_SPEC_SCHEMA,
  CriticalSpecProcessor,
  validateCriticalSpec,
  isCriticalSpecRule,
  evaluateCriticalSpec,
  // 9. ResistanceDR
  RESISTANCE_DR_SCHEMA,
  ResistanceDRProcessor,
  validateResistanceDR,
  isResistanceDRRule,
  evaluateResistanceDR,
  expandEffectiveAttackTraits,
  resolveIncomingDamage,
  // 10. Aura
  AURA_SCHEMA,
  AuraProcessor,
  validateAura,
  isAuraRule,
  evaluateAuras,
  // 11. PolymorphForm
  POLYMORPH_FORM_SCHEMA,
  PolymorphFormProcessor,
  validatePolymorphForm,
  isPolymorphFormRule,
  evaluatePolymorphForms,
  // 12. SpellEffectLink
  SPELL_EFFECT_LINK_SCHEMA,
  SpellEffectLinkProcessor,
  validateSpellEffectLink,
  isSpellEffectLinkRule,
  evaluateSpellEffectLink,
  // 13. ActionTrigger
  ACTION_TRIGGER_SCHEMA,
  ActionTriggerProcessor,
  validateActionTrigger,
  isActionTriggerRule,
  evaluateActionTriggers,
  // 14. MetamagicModifier
  METAMAGIC_MODIFIER_SCHEMA,
  MetamagicModifierProcessor,
  validateMetamagicModifier,
  isMetamagicModifierRule,
  evaluateMetamagicModifiers,
};

export interface RuleElementDescriptor<K extends PF1RuleElementKey = PF1RuleElementKey> {
  readonly key: K;
  readonly primaryStage: PipelineStageNumber;
  readonly summary: string;
}

export const ALL_RULE_ELEMENT_PROCESSORS: readonly RuleElementProcessor[] = Object.freeze([
  FlatModifierProcessor,
  StatReplacementProcessor,
  RollOptionProcessor,
  ChoiceSetProcessor,
  GrantItemProcessor,
  ArchetypeReplaceProcessor,
  DamageDiceProcessor,
  CriticalSpecProcessor,
  ResistanceDRProcessor,
  AuraProcessor,
  PolymorphFormProcessor,
  SpellEffectLinkProcessor,
  ActionTriggerProcessor,
  MetamagicModifierProcessor,
]);

export const RULE_ELEMENT_DESCRIPTORS: Readonly<Record<PF1RuleElementKey, RuleElementDescriptor>> = Object.freeze({
  FlatModifier: {
    key: FLAT_MODIFIER_SCHEMA.key,
    primaryStage: FLAT_MODIFIER_SCHEMA.stage,
    summary: FLAT_MODIFIER_SCHEMA.summary,
  },
  StatReplacement: {
    key: STAT_REPLACEMENT_SCHEMA.key,
    primaryStage: STAT_REPLACEMENT_SCHEMA.stage,
    summary: STAT_REPLACEMENT_SCHEMA.summary,
  },
  RollOption: {
    key: ROLL_OPTION_SCHEMA.key,
    primaryStage: ROLL_OPTION_SCHEMA.stage,
    summary: ROLL_OPTION_SCHEMA.summary,
  },
  ChoiceSet: {
    key: CHOICE_SET_SCHEMA.key,
    primaryStage: CHOICE_SET_SCHEMA.stage,
    summary: CHOICE_SET_SCHEMA.summary,
  },
  GrantItem: {
    key: GRANT_ITEM_SCHEMA.key,
    primaryStage: GRANT_ITEM_SCHEMA.stage,
    summary: GRANT_ITEM_SCHEMA.summary,
  },
  ArchetypeReplace: {
    key: ARCHETYPE_REPLACE_SCHEMA.key,
    primaryStage: ARCHETYPE_REPLACE_SCHEMA.stage,
    summary: ARCHETYPE_REPLACE_SCHEMA.summary,
  },
  DamageDice: {
    key: DAMAGE_DICE_SCHEMA.key,
    primaryStage: DAMAGE_DICE_SCHEMA.stage,
    summary: DAMAGE_DICE_SCHEMA.summary,
  },
  CriticalSpec: {
    key: CRITICAL_SPEC_SCHEMA.key,
    primaryStage: CRITICAL_SPEC_SCHEMA.stage,
    summary: CRITICAL_SPEC_SCHEMA.summary,
  },
  ResistanceDR: {
    key: RESISTANCE_DR_SCHEMA.key,
    primaryStage: RESISTANCE_DR_SCHEMA.stage,
    summary: RESISTANCE_DR_SCHEMA.summary,
  },
  Aura: {
    key: AURA_SCHEMA.key,
    primaryStage: AURA_SCHEMA.stage,
    summary: AURA_SCHEMA.summary,
  },
  PolymorphForm: {
    key: POLYMORPH_FORM_SCHEMA.key,
    primaryStage: POLYMORPH_FORM_SCHEMA.stage,
    summary: POLYMORPH_FORM_SCHEMA.summary,
  },
  SpellEffectLink: {
    key: SPELL_EFFECT_LINK_SCHEMA.key,
    primaryStage: SPELL_EFFECT_LINK_SCHEMA.stage,
    summary: SPELL_EFFECT_LINK_SCHEMA.summary,
  },
  ActionTrigger: {
    key: ACTION_TRIGGER_SCHEMA.key,
    primaryStage: ACTION_TRIGGER_SCHEMA.stage,
    summary: ACTION_TRIGGER_SCHEMA.summary,
  },
  MetamagicModifier: {
    key: METAMAGIC_MODIFIER_SCHEMA.key,
    primaryStage: METAMAGIC_MODIFIER_SCHEMA.stage,
    summary: METAMAGIC_MODIFIER_SCHEMA.summary,
  },
});

export interface RuleElementHandler<T extends PF1RuleElementSource = PF1RuleElementSource> {
  readonly key: T["key"];
  readonly primaryStage: PipelineStageNumber;
  readonly stage?: PipelineStageNumber;
  readonly specificityTier?: number;
  validate(source: unknown): source is T;
  validateRuleElement?(source: unknown): RuleValidationResult<T>;
}

export interface RuleElementRegistry {
  register<T extends PF1RuleElementSource>(handler: RuleElementHandler<T>): void;
  get<K extends PF1RuleElementKey>(key: K): RuleElementHandler<Extract<PF1RuleElementSource, { key: K }>> | undefined;
  has(key: PF1RuleElementKey): boolean;
  keys(): PF1RuleElementKey[];
}

/**
 * Creates an empty in-memory RuleElementRegistry (preserved for Wave 0A scaffold compatibility).
 */
export function createRuleElementRegistry(): RuleElementRegistry {
  const handlers = new Map<PF1RuleElementKey, RuleElementHandler>();

  return {
    register(handler) {
      handlers.set(handler.key, handler);
    },
    get<K extends PF1RuleElementKey>(key: K) {
      return handlers.get(key) as RuleElementHandler<Extract<PF1RuleElementSource, { key: K }>> | undefined;
    },
    has(key) {
      return handlers.has(key);
    },
    keys() {
      return [...handlers.keys()];
    },
  };
}

/**
 * Creates a RuleElementRegistry pre-populated with all 14 canonical PF1e Rule Element processors.
 */
export function createDefaultRuleElementRegistry(): RuleElementRegistry {
  const registry = createRuleElementRegistry();
  for (let i = 0; i < ALL_RULE_ELEMENT_PROCESSORS.length; i += 1) {
    registry.register(ALL_RULE_ELEMENT_PROCESSORS[i]!);
  }
  return registry;
}

/**
 * Canonical pre-populated registry containing all 14 PF1e-Next Rule Element processors.
 */
export const RULE_ELEMENT_REGISTRY: RuleElementRegistry = createDefaultRuleElementRegistry();

/**
 * Validate and normalize any PF1e-Next Rule Element (including recursive validation of
 * nested ArchetypeReplace.alters[].patchRules, Aura.effects[].inlineRules, and
 * SpellEffectLink.inlineEffect.rules).
 */
export function validateRuleElement(
  source: unknown,
  registry: RuleElementRegistry = RULE_ELEMENT_REGISTRY,
): RuleValidationResult<PF1RuleElementSource> {
  if (!isPlainObject(source)) {
    return { valid: false, errors: ["Rule element must be a plain object"] };
  }

  const key = source.key;
  if (!isPF1RuleElementKey(key)) {
    return { valid: false, errors: [`Unknown or missing rule element key "${String(key)}"`] };
  }

  const handler = registry.get(key);
  if (!handler) {
    return { valid: false, errors: [`No handler registered for rule element key "${key}"`] };
  }

  const result: RuleValidationResult<PF1RuleElementSource> = handler.validateRuleElement
    ? handler.validateRuleElement(source)
    : (handler.validate(source)
      ? { valid: true, errors: [], rule: source }
      : { valid: false, errors: [`Validation failed for rule element "${key}"`] });

  if (!result.valid || !result.rule) {
    return result;
  }

  // Recursive validation of nested rule arrays
  const nestedErrors: string[] = [];
  const rule = result.rule;

  if (rule.key === "ArchetypeReplace") {
    for (let i = 0; i < rule.alters.length; i += 1) {
      const patchRules = rule.alters[i]!.patchRules;
      if (!patchRules) continue;
      for (let j = 0; j < patchRules.length; j += 1) {
        const sub = validateRuleElement(patchRules[j], registry);
        if (!sub.valid) {
          for (const err of sub.errors) {
            nestedErrors.push(`alters[${i}].patchRules[${j}]: ${err}`);
          }
        }
      }
    }
  } else if (rule.key === "Aura") {
    for (let i = 0; i < rule.effects.length; i += 1) {
      const inlineRules = rule.effects[i]!.inlineRules;
      if (!inlineRules) continue;
      for (let j = 0; j < inlineRules.length; j += 1) {
        const sub = validateRuleElement(inlineRules[j], registry);
        if (!sub.valid) {
          for (const err of sub.errors) {
            nestedErrors.push(`effects[${i}].inlineRules[${j}]: ${err}`);
          }
        }
      }
    }
  } else if (rule.key === "SpellEffectLink" && rule.inlineEffect) {
    for (let i = 0; i < rule.inlineEffect.rules.length; i += 1) {
      const sub = validateRuleElement(rule.inlineEffect.rules[i], registry);
      if (!sub.valid) {
        for (const err of sub.errors) {
          nestedErrors.push(`inlineEffect.rules[${i}]: ${err}`);
        }
      }
    }
  }

  if (nestedErrors.length > 0) {
    return { valid: false, errors: nestedErrors };
  }

  return result;
}

export * from "./templates/core-mechanics";
export * from "./eitr-ruleset";
export * from "./abp-engine";
export * from "./compiled-index";
export * from "./materials-and-enchantments";
export * from "./consumables-engine";
export * from "./monster-templates-engine";
export * from "./racial-traits-engine";
export * from "./mythic-and-tech-engine";
export * from "./multibody-companion-engine";
export * from "./occult-subsystems-engine";
export * from "./prestige-and-fractional";
export {
  type PF1AbilityType,
  type AntimagicSuppressionOptions,
  type AbilityStateSkillKey,
  type EncumbranceLoad,
  type ParryWeaponHandedness,
  type ParryWeaponInfo,
  type AbilityStateExclusivityInput,
  type AbilityStateExclusivityResult,
  normalizeAbilityType,
  abilityTypeToAuraPowerType,
  isSuppressedByAntimagicField,
  evaluateAbilityStateExclusivity,
} from "./ability-type-amf";
export type { SuppressedAntimagicDiagnostic } from "./pipeline";
