/**
 * Rule Element 4: ChoiceSet
 *
 * Item acquisition and level-up choice resolution (e.g. Weapon Focus,
 * Skill Focus, Spell Focus) with EitR 2021 weapon-group upgrade support.
 */

import {
  SpecificityTier,
  type ChoiceSetRule,
  type RollContext,
  type RulesetVariant,
} from "../../engine/types";
import { evaluatePredicates, matchesRulesetScope } from "../formula";
import {
  isNonEmptyString,
  isPlainObject,
  normalizeBaseFields,
  validateBaseRuleFields,
  validatePredicateArray,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const CHOICE_QUERIES = new Set<string>([
  "weapons",
  "weapon-groups",
  "skills",
  "spell-schools",
  "creature-types",
  "energy-types",
  "compendium",
]);

export const CANONICAL_CREATURE_TYPE_OPTIONS: readonly { readonly value: string; readonly label: string }[] = Object.freeze([
  Object.freeze({ value: "aberration", label: "Aberration" }),
  Object.freeze({ value: "animal", label: "Animal" }),
  Object.freeze({ value: "construct", label: "Construct" }),
  Object.freeze({ value: "dragon", label: "Dragon" }),
  Object.freeze({ value: "fey", label: "Fey" }),
  Object.freeze({ value: "humanoid", label: "Humanoid" }),
  Object.freeze({ value: "magical_beast", label: "Magical Beast" }),
  Object.freeze({ value: "monstrous_humanoid", label: "Monstrous Humanoid" }),
  Object.freeze({ value: "ooze", label: "Ooze" }),
  Object.freeze({ value: "outsider", label: "Outsider" }),
  Object.freeze({ value: "plant", label: "Plant" }),
  Object.freeze({ value: "undead", label: "Undead" }),
  Object.freeze({ value: "vermin", label: "Vermin" }),
]);

const CANONICAL_WEAPON_GROUPS = new Set<string>([
  "axes",
  "blades_heavy",
  "heavy_blades",
  "blades_light",
  "light_blades",
  "bows",
  "close",
  "crossbows",
  "double",
  "firearms",
  "flails",
  "hammers",
  "monk",
  "natural",
  "polearms",
  "siege_engines",
  "spears",
  "thrown",
  "tribal",
]);

const CANONICAL_SPELL_SCHOOLS = new Set<string>([
  "abjuration",
  "conjuration",
  "divination",
  "enchantment",
  "evocation",
  "illusion",
  "necromancy",
  "transmutation",
  "universal",
  "abj",
  "con",
  "div",
  "enc",
  "evo",
  "ill",
  "nec",
  "trs",
  "uni",
]);

const CANONICAL_ENERGY_TYPES = new Set<string>([
  "acid",
  "cold",
  "electricity",
  "electric",
  "fire",
  "sonic",
  "force",
  "negative",
  "positive",
]);

const CANONICAL_CREATURE_TYPES = new Set<string>(CANONICAL_CREATURE_TYPE_OPTIONS.map((c) => c.value));

const CANONICAL_SKILL_KEYS = new Set<string>([
  "acrobatics", "acr",
  "appraise", "apr",
  "artistry", "art",
  "bluff", "blf",
  "climb", "clm",
  "craft", "crf",
  "diplomacy", "dip",
  "disable_device", "dev",
  "disguise", "dis",
  "escape_artist", "esc",
  "fly",
  "handle_animal", "han",
  "heal", "hea",
  "intimidate", "int",
  "knowledge", "kno",
  "knowledge_arcana", "kar",
  "knowledge_dungeoneering", "kdu",
  "knowledge_engineering", "ken",
  "knowledge_geography", "kge",
  "knowledge_history", "khi",
  "knowledge_local", "klo",
  "knowledge_nature", "kna",
  "knowledge_nobility",
  "knowledge_planes", "kpl",
  "knowledge_religion", "kre",
  "linguistics", "lin",
  "lore", "lor",
  "perception", "per",
  "perform", "prf",
  "profession", "pro",
  "ride", "rid",
  "sense_motive", "sen",
  "sleight_of_hand", "slt",
  "spellcraft", "spl",
  "stealth", "ste",
  "survival", "sur",
  "swim", "swm",
  "use_magic_device", "umd",
]);

const WEAPON_GROUP_ONLY_SLUGS = new Set<string>([
  "blades_heavy",
  "heavy_blades",
  "blades_light",
  "light_blades",
  "axes",
  "bows",
  "crossbows",
  "firearms",
  "flails",
  "hammers",
  "polearms",
  "siege_engines",
  "spears",
  "thrown",
]);

function normalizeQueryToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9.]+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
}

/**
 * Validates a ChoiceSet selection value against the canonical PF1e query domain.
 * Prevents stale 1PP single-weapon values (e.g. `"longsword"`) from passing an EitR
 * `"weapon-groups"` ChoiceSet, and rejects out-of-domain selections on typed queries.
 */
export function isValidChoiceForQuery(
  query: string,
  value: string,
  validQueryValues?: ReadonlySet<string>,
): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (validQueryValues && validQueryValues.size > 0) {
    if (validQueryValues.has(trimmed)) return true;
    const norm = normalizeQueryToken(trimmed);
    for (const candidate of validQueryValues) {
      if (normalizeQueryToken(candidate) === norm) return true;
    }
    return false;
  }

  const norm = normalizeQueryToken(trimmed);
  if (!norm) return false;

  switch (query) {
    case "weapon-groups":
      return CANONICAL_WEAPON_GROUPS.has(norm);
    case "spell-schools":
      return CANONICAL_SPELL_SCHOOLS.has(norm);
    case "energy-types":
      return CANONICAL_ENERGY_TYPES.has(norm);
    case "creature-types":
      return (
        CANONICAL_CREATURE_TYPES.has(norm)
        || norm.startsWith("humanoid_")
        || norm.startsWith("outsider_")
      );
    case "skills":
      return (
        CANONICAL_SKILL_KEYS.has(norm)
        || norm.startsWith("knowledge_")
        || norm.startsWith("craft_")
        || norm.startsWith("perform_")
        || norm.startsWith("profession_")
        || norm.startsWith("artistry_")
        || norm.startsWith("lore_")
        || /^(?:kno|crf|prf|pro|art|lor)\.[a-z0-9_]+$/.test(norm)
      );
    case "weapons":
      return !WEAPON_GROUP_ONLY_SLUGS.has(norm);
    case "compendium":
      return trimmed.length > 0 && !trimmed.includes("{") && !trimmed.includes("}");
    default:
      return false;
  }
}

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"ChoiceSet"> = Object.freeze({
  key: "ChoiceSet",
  stage: 1,
  specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
  summary: "Item acquisition and level-up choice resolution with EitR weapon-group support.",
});

export const CHOICE_SET_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<ChoiceSetRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "ChoiceSet", errors)) {
    return { valid: false, errors };
  }

  if (!isNonEmptyString(source.flag)) {
    errors.push("flag must be a non-empty string");
  }
  if (!isNonEmptyString(source.prompt)) {
    errors.push("prompt must be a non-empty string");
  }

  if (Array.isArray(source.choices)) {
    if (source.choices.length === 0) {
      errors.push("choices array must not be empty");
    } else {
      const seenValues = new Set<string>();
      for (let i = 0; i < source.choices.length; i += 1) {
        const entry = source.choices[i];
        if (!isPlainObject(entry)) {
          errors.push(`choices[${i}] must be an object`);
          continue;
        }
        if (!isNonEmptyString(entry.value)) {
          errors.push(`choices[${i}].value must be a non-empty string`);
        } else {
          const trimmedVal = entry.value.trim();
          if (seenValues.has(trimmedVal)) {
            errors.push(`choices[${i}].value '${trimmedVal}' is duplicated`);
          } else {
            seenValues.add(trimmedVal);
          }
        }
        if (!isNonEmptyString(entry.label)) {
          errors.push(`choices[${i}].label must be a non-empty string`);
        }
        validatePredicateArray(entry.predicate, `choices[${i}].predicate`, errors);
      }
    }
  } else if (isPlainObject(source.choices)) {
    if (typeof source.choices.query !== "string" || !CHOICE_QUERIES.has(source.choices.query)) {
      errors.push("choices.query must be a valid PF1e ChoiceSet query type");
    }
    if (source.choices.query === "compendium" && !isNonEmptyString(source.choices.pack)) {
      errors.push("choices.pack must be a non-empty string when choices.query is 'compendium'");
    } else if (source.choices.pack !== undefined && !isNonEmptyString(source.choices.pack)) {
      errors.push("choices.pack must be a non-empty string when provided");
    }
    if (source.choices.filter !== undefined && !isPlainObject(source.choices.filter)) {
      errors.push("choices.filter must be a plain object when provided");
    }
  } else {
    errors.push("choices must be a non-empty array or a query object");
  }

  if (source.adjustName !== undefined && typeof source.adjustName !== "boolean") {
    errors.push("adjustName must be a boolean when provided");
  }
  if (source.rollOptionPrefix !== undefined && !isNonEmptyString(source.rollOptionPrefix)) {
    errors.push("rollOptionPrefix must be a non-empty string when provided");
  }
  if (source.eitrGroupUpgrade !== undefined && typeof source.eitrGroupUpgrade !== "boolean") {
    errors.push("eitrGroupUpgrade must be a boolean when provided");
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as ChoiceSetRule;
  const normalizedChoices = Array.isArray(raw.choices)
    ? raw.choices.map((c) => ({
      ...c,
      value: c.value.trim(),
      label: c.label.trim(),
    }))
    : {
      ...raw.choices,
      ...(typeof raw.choices.pack === "string" ? { pack: raw.choices.pack.trim() } : {}),
    };
  const normalized: ChoiceSetRule = normalizeBaseFields(
    {
      ...raw,
      flag: raw.flag.trim(),
      prompt: raw.prompt.trim(),
      choices: normalizedChoices,
      ...(typeof raw.rollOptionPrefix === "string" ? { rollOptionPrefix: raw.rollOptionPrefix.trim() } : {}),
      adjustName: raw.adjustName ?? false,
      eitrGroupUpgrade: raw.eitrGroupUpgrade ?? false,
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateChoiceSet = validateRuleElement;

export function isChoiceSetRule(source: unknown): source is ChoiceSetRule {
  return validateRuleElement(source).valid;
}

export interface EvaluatedChoiceSet {
  readonly flag: string;
  readonly selection: string | null;
  readonly selectionLabel: string | null;
  readonly effectiveQuery: string | null;
  readonly emittedRollOption: string | null;
  readonly adjustedItemName: string | null;
  readonly unresolved: boolean;
}

function formatAdjustedChoiceName(
  baseItemName: string,
  selection: string,
  selectionLabel: string,
): string {
  const trimmedBase = baseItemName.trim();
  const trailingParenMatch = trimmedBase.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (trailingParenMatch) {
    const existingInner = normalizeQueryToken(trailingParenMatch[2]!);
    const normSel = normalizeQueryToken(selection);
    const normLbl = normalizeQueryToken(selectionLabel);
    if (existingInner === normSel || existingInner === normLbl) {
      return trimmedBase;
    }
    const stem = trailingParenMatch[1]!.trim();
    return stem ? `${stem} (${selectionLabel})` : `${trimmedBase} (${selectionLabel})`;
  }
  return `${trimmedBase} (${selectionLabel})`;
}

export function evaluateChoiceSet(
  rule: ChoiceSetRule,
  storedChoices: Readonly<Record<string, string>>,
  rulesetVariant: RulesetVariant,
  context: RollContext,
  baseItemName?: string,
  validQueryValues?: ReadonlySet<string>,
): EvaluatedChoiceSet | null {
  if (rule.ignored) return null;
  if (!matchesRulesetScope(rule.rulesetScope, rulesetVariant)) return null;
  if (!evaluatePredicates(rule.predicate, context)) return null;

  let effectiveQuery: string | null = null;
  if (!Array.isArray(rule.choices)) {
    effectiveQuery = rule.choices.query;
    if (rulesetVariant === "eitr_2021" && rule.eitrGroupUpgrade && effectiveQuery === "weapons") {
      effectiveQuery = "weapon-groups";
    }
  }

  const rawSelection = storedChoices[rule.flag];
  let selection: string | null = rawSelection && rawSelection.trim().length > 0 ? rawSelection.trim() : null;
  let selectionLabel: string | null = selection;

  if (Array.isArray(rule.choices)) {
    const validChoices = rule.choices.filter((c) => evaluatePredicates(c.predicate, context));
    if (selection) {
      const matched = validChoices.find((c) => c.value === selection);
      if (!matched) {
        selection = null;
        selectionLabel = null;
      } else {
        selectionLabel = matched.label;
      }
    }
  } else if (selection && effectiveQuery) {
    if (!isValidChoiceForQuery(effectiveQuery, selection, validQueryValues)) {
      selection = null;
      selectionLabel = null;
    }
  }

  const emittedRollOption = selection && rule.rollOptionPrefix
    ? `${rule.rollOptionPrefix}:${selection}`
    : null;

  const adjustedItemName = selection && selectionLabel && rule.adjustName && baseItemName
    ? formatAdjustedChoiceName(baseItemName, selection, selectionLabel)
    : null;

  return {
    flag: rule.flag,
    selection,
    selectionLabel,
    effectiveQuery,
    emittedRollOption,
    adjustedItemName,
    unresolved: selection === null,
  };
}

export const ChoiceSetProcessor: RuleElementProcessor<ChoiceSetRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isChoiceSetRule,
  validateRuleElement,
});
