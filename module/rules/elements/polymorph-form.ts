/**
 * Rule Element 11: PolymorphForm
 *
 * Enforces PF1e CRB pp. 211–213 & Paizo FAQ #v5748eaic9t5u:
 * - Single-polymorph law (only one polymorph effect active at a time)
 * - Gear melding policy (with optional Wild armor enchantment preservation)
 * - Suppression of non-polymorph size-changing spells (Enlarge/Reduce Person)
 */

import {
  SpecificityTier,
  type AbilityKey,
  type PolymorphFormRule,
  type RollContext,
  type RulesetVariant,
} from "../../engine/types";
import { evaluatePredicates, matchesRulesetScope } from "../formula";
import {
  isAbilityKey,
  isFiniteNumber,
  isNonEmptyString,
  isPlainObject,
  isPositiveInteger,
  isSizeKey,
  normalizeBaseFields,
  validateBaseRuleFields,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const SUBSCHOOL_TAGS = new Set<string>([
  "alter-self",
  "beast-shape",
  "elemental-body",
  "fey-form",
  "form-of-the-dragon",
  "giant-form",
  "ooze-form",
  "plant-shape",
  "undead-anatomy",
  "vermin-shape",
  "wild-shape",
]);
export const POLY_BONUS_TYPES: ReadonlySet<string> = new Set<string>(["size"]);
const SPEED_KEYS = new Set<string>(["land", "fly", "swim", "climb", "burrow"]);
const FLY_MANEUVERABILITIES = new Set<string>(["clumsy", "poor", "average", "good", "perfect"]);
const MELD_POLICIES = new Set<string>(["meld-all-non-constant", "resize-keep-worn", "keep-all"]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"PolymorphForm"> = Object.freeze({
  key: "PolymorphForm",
  stage: 2,
  specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
  summary: "Single-polymorph form law, gear melding, and size-spell suppression.",
});

export const POLYMORPH_FORM_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<PolymorphFormRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "PolymorphForm", errors)) {
    return { valid: false, errors };
  }

  if (typeof source.subschoolTag !== "string" || !SUBSCHOOL_TAGS.has(source.subschoolTag)) {
    errors.push("subschoolTag must be a canonical PF1e polymorph subschool tag");
  }
  if (!isNonEmptyString(source.formName)) {
    errors.push("formName must be a non-empty string");
  }
  if (!isSizeKey(source.targetSize)) {
    errors.push("targetSize must be a valid PF1e SizeKey");
  }
  if (!isPlainObject(source.abilityBonuses)) {
    errors.push("abilityBonuses must be an object mapping AbilityKey to { value, bonusType }");
  } else {
    for (const [abl, bonus] of Object.entries(source.abilityBonuses)) {
      if (!isAbilityKey(abl)) {
        errors.push(`abilityBonuses.${abl} is not a valid AbilityKey`);
        continue;
      }
      if (!isPlainObject(bonus)) {
        errors.push(`abilityBonuses.${abl} must be an object`);
        continue;
      }
      if (!isFiniteNumber(bonus.value)) {
        errors.push(`abilityBonuses.${abl}.value must be a finite number`);
      }
      if (typeof bonus.bonusType !== "string" || !POLY_BONUS_TYPES.has(bonus.bonusType)) {
        errors.push(`abilityBonuses.${abl}.bonusType must be "size"`);
      }
    }
  }

  if (source.naturalArmorBonus !== undefined && !isFiniteNumber(source.naturalArmorBonus)) {
    errors.push("naturalArmorBonus must be a finite number");
  }
  if (source.speeds !== undefined) {
    if (!isPlainObject(source.speeds)) {
      errors.push("speeds must be an object");
    } else {
      for (const [k, v] of Object.entries(source.speeds)) {
        if (!SPEED_KEYS.has(k)) {
          errors.push(`speeds.${k} is not a valid movement mode`);
        }
        if (!isFiniteNumber(v) || v < 0) {
          errors.push(`speeds.${k} must be a non-negative finite number`);
        }
      }
    }
  }
  if (
    source.flyManeuverability !== undefined
    && (typeof source.flyManeuverability !== "string" || !FLY_MANEUVERABILITIES.has(source.flyManeuverability))
  ) {
    errors.push("flyManeuverability must be clumsy, poor, average, good, or perfect");
  }
  if (source.senses !== undefined) {
    if (!isPlainObject(source.senses)) {
      errors.push("senses must be an object");
    } else {
      for (const [k, v] of Object.entries(source.senses)) {
        if (!isNonEmptyString(k) || (typeof v !== "boolean" && !isFiniteNumber(v))) {
          errors.push(`senses.${k} must map to boolean or finite number`);
        }
      }
    }
  }
  if (source.reachFt !== undefined && (!isFiniteNumber(source.reachFt) || source.reachFt < 0)) {
    errors.push("reachFt must be a non-negative finite number");
  }
  if (source.naturalAttacks !== undefined) {
    if (!Array.isArray(source.naturalAttacks)) {
      errors.push("naturalAttacks must be an array");
    } else {
      for (let i = 0; i < source.naturalAttacks.length; i += 1) {
        const atk = source.naturalAttacks[i];
        if (!isPlainObject(atk)) {
          errors.push(`naturalAttacks[${i}] must be an object`);
          continue;
        }
        if (!isNonEmptyString(atk.name)) errors.push(`naturalAttacks[${i}].name must be a non-empty string`);
        if (!isNonEmptyString(atk.dice)) errors.push(`naturalAttacks[${i}].dice must be a non-empty string`);
        if (!Array.isArray(atk.damageTypes) || !atk.damageTypes.every(isNonEmptyString)) {
          errors.push(`naturalAttacks[${i}].damageTypes must be an array of non-empty strings`);
        }
        if (typeof atk.primary !== "boolean") errors.push(`naturalAttacks[${i}].primary must be a boolean`);
        if (!isPositiveInteger(atk.count)) errors.push(`naturalAttacks[${i}].count must be a positive integer`);
        if (!isNonEmptyString(atk.limbId)) errors.push(`naturalAttacks[${i}].limbId must be a non-empty string`);
      }
    }
  }
  if (source.specialQualities !== undefined) {
    if (!Array.isArray(source.specialQualities) || !source.specialQualities.every(isNonEmptyString)) {
      errors.push("specialQualities must be an array of non-empty strings");
    }
  }
  if (typeof source.meldGearPolicy !== "string" || !MELD_POLICIES.has(source.meldGearPolicy)) {
    errors.push('meldGearPolicy must be "meld-all-non-constant", "resize-keep-worn", or "keep-all"');
  }
  if (source.respectsWildArmorEnchant !== undefined && typeof source.respectsWildArmorEnchant !== "boolean") {
    errors.push("respectsWildArmorEnchant must be a boolean");
  }
  if (
    source.suppressNonPolymorphSizeSpells !== undefined
    && typeof source.suppressNonPolymorphSizeSpells !== "boolean"
  ) {
    errors.push("suppressNonPolymorphSizeSpells must be a boolean");
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as PolymorphFormRule;
  const normalized: PolymorphFormRule = normalizeBaseFields(
    {
      ...raw,
      formName: raw.formName.trim(),
      respectsWildArmorEnchant: raw.respectsWildArmorEnchant ?? (raw.subschoolTag === "wild-shape"),
      suppressNonPolymorphSizeSpells: raw.suppressNonPolymorphSizeSpells ?? true,
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validatePolymorphForm = validateRuleElement;

export function isPolymorphFormRule(source: unknown): source is PolymorphFormRule {
  return validateRuleElement(source).valid;
}

export interface PolymorphGearDescriptor {
  readonly id: string;
  readonly isPhysicalGear: boolean;
  readonly isArmorOrShield?: boolean;
  readonly isConstantMagicBonus?: boolean;
  readonly hasWildEnchant?: boolean;
}

export interface EvaluatedPolymorphResult {
  readonly activeForm: PolymorphFormRule | null;
  readonly suppressedForms: readonly string[];
  readonly meldedItemIds: ReadonlySet<string>;
  readonly suppressNonPolymorphSizeSpells: boolean;
  readonly abilityBonuses: Partial<Record<AbilityKey, { value: number; bonusType: "size" }>>;
  readonly outcome: "resolved" | "ambiguous-gm-ruling";
  readonly ambiguities: readonly { readonly tiedForms: readonly string[]; readonly tier: SpecificityTier }[];
}

export function evaluatePolymorphForms(
  rules: readonly PolymorphFormRule[],
  gearItems: readonly PolymorphGearDescriptor[],
  context: RollContext,
  rulesetVariant: RulesetVariant = "paizo_1pp",
): EvaluatedPolymorphResult {
  const candidates = rules.filter(
    (r) => !r.ignored && matchesRulesetScope(r.rulesetScope, rulesetVariant) && evaluatePredicates(r.predicate, context),
  );

  if (candidates.length === 0) {
    return {
      activeForm: null,
      suppressedForms: [],
      meldedItemIds: new Set<string>(),
      suppressNonPolymorphSizeSpells: false,
      abilityBonuses: {},
      outcome: "resolved",
      ambiguities: [],
    };
  }

  // Single-Polymorph Law (CRB p. 211): highest specificityTier / priority wins (later index breaks ties)
  const indexed = candidates.map((rule, index) => ({ rule, index }));
  indexed.sort((a, b) => {
    const tierDiff = (b.rule.specificityTier ?? SCHEMA_METADATA.specificityTier)
      - (a.rule.specificityTier ?? SCHEMA_METADATA.specificityTier);
    if (tierDiff !== 0) return tierDiff;
    const prioDiff = (b.rule.priority ?? 0) - (a.rule.priority ?? 0);
    if (prioDiff !== 0) return prioDiff;
    return b.index - a.index;
  });

  const activeForm = indexed[0]!.rule;
  const topTier = (activeForm.specificityTier ?? SCHEMA_METADATA.specificityTier) as SpecificityTier;
  const topPrio = activeForm.priority ?? 0;
  const topTied = indexed.filter(
    (x) =>
      (x.rule.specificityTier ?? SCHEMA_METADATA.specificityTier) === topTier &&
      (x.rule.priority ?? 0) === topPrio,
  );
  const distinctTopForms = new Set(topTied.map((x) => x.rule.formName));
  const ambiguities: Array<{ readonly tiedForms: readonly string[]; readonly tier: SpecificityTier }> =
    distinctTopForms.size > 1
      ? [{ tiedForms: topTied.map((x) => x.rule.formName), tier: topTier }]
      : [];
  const suppressedForms = indexed.slice(1).map((x) => x.rule.formName);
  const meldedItemIds = new Set<string>();

  if (activeForm.meldGearPolicy === "meld-all-non-constant") {
    const respectsWild = activeForm.respectsWildArmorEnchant ?? (activeForm.subschoolTag === "wild-shape");
    for (let i = 0; i < gearItems.length; i += 1) {
      const item = gearItems[i]!;
      if (!item.isPhysicalGear) continue;
      if (item.isArmorOrShield && respectsWild && item.hasWildEnchant) continue;
      if (item.isConstantMagicBonus && !item.isArmorOrShield) continue;
      meldedItemIds.add(item.id);
    }
  }

  return {
    activeForm,
    suppressedForms,
    meldedItemIds,
    suppressNonPolymorphSizeSpells: activeForm.suppressNonPolymorphSizeSpells ?? true,
    abilityBonuses: activeForm.abilityBonuses,
    outcome: ambiguities.length > 0 ? "ambiguous-gm-ruling" : "resolved",
    ambiguities,
  };
}

export const PolymorphFormProcessor: RuleElementProcessor<PolymorphFormRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isPolymorphFormRule,
  validateRuleElement,
});
