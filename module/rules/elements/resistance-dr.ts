/**
 * Rule Element 9: ResistanceDR
 *
 * Pure domain-layer DR, Energy Resistance, Hardness, Immunity, and Vulnerability engine.
 * Fixes RE-001 (Vulnerability +50%), RE-002 (UI-coupled defenses), RE-008 (DR AND vs OR
 * + enhancement bypass +1/+3/+4/+5), and RE-019 (Hardness applying to untyped damage).
 */

import { normalizeDamageTrait } from "../../engine/resistance-dr";
import {
  SpecificityTier,
  type ResistanceDRRule,
  type RollContext,
  type RulesetVariant,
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
  validateBaseRuleFields,
  validateNumericFormulaOrBracket,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const KINDS = new Set<string>(["dr", "energy-resistance", "hardness", "immunity", "vulnerability"]);
const BYPASS_LOGICS = new Set<string>(["none", "or", "and"]);
const STACKING_MODES = new Set<string>(["highest-only", "add-explicit"]);
const PHYSICAL_DAMAGE_TYPES = new Set<string>(["physical", "bludgeoning", "piercing", "slashing"]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"ResistanceDR"> = Object.freeze({
  key: "ResistanceDR",
  stage: 3,
  specificityTier: SpecificityTier.CLASS_FEATURE,
  summary: "DR, Energy Resistance, Hardness, Immunity, and Vulnerability resolution.",
});

export const RESISTANCE_DR_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<ResistanceDRRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "ResistanceDR", errors)) {
    return { valid: false, errors };
  }

  if (typeof source.kind !== "string" || !KINDS.has(source.kind)) {
    errors.push('kind must be "dr", "energy-resistance", "hardness", "immunity", or "vulnerability"');
  }

  const requiresValue = source.kind === "dr" || source.kind === "energy-resistance" || source.kind === "hardness";
  if (requiresValue || source.value !== undefined) {
    validateNumericFormulaOrBracket(source.value, "value", errors, false);
  }

  if (source.energyTypes !== undefined) {
    if (!Array.isArray(source.energyTypes) || !source.energyTypes.every(isNonEmptyString)) {
      errors.push("energyTypes must be an array of non-empty strings");
    }
  } else if (source.kind === "energy-resistance" || source.kind === "vulnerability") {
    errors.push(`energyTypes is required for kind "${source.kind}"`);
  }

  if (source.conditionOrTraitImmunities !== undefined) {
    if (!Array.isArray(source.conditionOrTraitImmunities) || !source.conditionOrTraitImmunities.every(isNonEmptyString)) {
      errors.push("conditionOrTraitImmunities must be an array of non-empty strings");
    }
  }

  if (
    source.kind === "immunity"
    && (!Array.isArray(source.energyTypes) || source.energyTypes.length === 0)
    && (!Array.isArray(source.conditionOrTraitImmunities) || source.conditionOrTraitImmunities.length === 0)
  ) {
    errors.push('kind "immunity" requires non-empty energyTypes or conditionOrTraitImmunities');
  }

  if (source.bypass !== undefined) {
    if (!isPlainObject(source.bypass)) {
      errors.push("bypass must be an object");
    } else {
      if (typeof source.bypass.logic !== "string" || !BYPASS_LOGICS.has(source.bypass.logic)) {
        errors.push('bypass.logic must be "none", "or", or "and"');
      }
      if (!Array.isArray(source.bypass.traits) || !source.bypass.traits.every(isNonEmptyString)) {
        errors.push("bypass.traits must be an array of non-empty strings");
      } else if (source.bypass.logic !== "none" && source.bypass.traits.length === 0) {
        errors.push('bypass.traits must not be empty when bypass.logic is "or" or "and"');
      }
    }
  }

  if (source.poolMax !== undefined && source.poolMax !== null) {
    validateNumericFormulaOrBracket(source.poolMax, "poolMax", errors, false);
  }

  if (
    source.stackingMode !== undefined
    && (typeof source.stackingMode !== "string" || !STACKING_MODES.has(source.stackingMode))
  ) {
    errors.push('stackingMode must be "highest-only" or "add-explicit"');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as ResistanceDRRule;
  const normalized: ResistanceDRRule = normalizeBaseFields(
    {
      ...raw,
      stackingMode: raw.stackingMode ?? "highest-only",
      poolMax: raw.poolMax ?? null,
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateResistanceDR = validateRuleElement;

export function isResistanceDRRule(source: unknown): source is ResistanceDRRule {
  return validateRuleElement(source).valid;
}

export interface ResolvedDREntry {
  readonly value: number;
  readonly bypassLogic: "none" | "or" | "and";
  readonly bypassTraits: readonly string[];
  readonly poolMax: number | null;
  readonly sourceLabel: string;
}

export interface EvaluatedDefenses {
  readonly dr: readonly ResolvedDREntry[];
  readonly energyResistance: ReadonlyMap<string, number>;
  readonly hardness: number;
  readonly damageImmunities: ReadonlySet<string>;
  readonly conditionImmunities: ReadonlySet<string>;
  readonly vulnerabilities: ReadonlySet<string>;
  readonly immunePrecision?: boolean;
}

export function evaluateResistanceDR(
  rules: readonly ResistanceDRRule[],
  context: RollContext,
  rollData: FormulaRollData,
  rulesetVariant: RulesetVariant = "paizo_1pp",
): EvaluatedDefenses {
  const drBySignature = new Map<string, ResolvedDREntry>();
  const energyResistance = new Map<string, number>();
  let hardness = 0;
  const damageImmunities = new Set<string>();
  const conditionImmunities = new Set<string>();
  const vulnerabilities = new Set<string>();

  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]!;
    if (rule.ignored) continue;
    if (!matchesRulesetScope(rule.rulesetScope, rulesetVariant)) continue;
    if (!evaluatePredicates(rule.predicate, context)) continue;

    const val = rule.value !== undefined
      ? Math.max(0, Math.floor(evaluateNumericValue(rule.value, rollData, context.values)))
      : 0;
    const poolMax = rule.poolMax !== undefined && rule.poolMax !== null
      ? Math.max(0, Math.floor(evaluateNumericValue(rule.poolMax, rollData, context.values)))
      : null;
    const stackingMode = rule.stackingMode ?? "highest-only";

    switch (rule.kind) {
      case "dr": {
        if (val <= 0) break;
        const logic = rule.bypass?.logic ?? "none";
        const traits = rule.bypass ? [...rule.bypass.traits].map((t) => t.trim()).sort() : [];
        const sig = `${logic}:${traits.join(",")}`;
        const existing = drBySignature.get(sig);
        if (!existing) {
          drBySignature.set(sig, {
            value: val,
            bypassLogic: logic,
            bypassTraits: traits,
            poolMax,
            sourceLabel: rule.label ?? rule.sourceTag ?? "DR",
          });
        } else if (stackingMode === "add-explicit") {
          drBySignature.set(sig, {
            ...existing,
            value: existing.value + val,
          });
        } else if (val > existing.value) {
          drBySignature.set(sig, {
            value: val,
            bypassLogic: logic,
            bypassTraits: traits,
            poolMax,
            sourceLabel: rule.label ?? rule.sourceTag ?? "DR",
          });
        }
        break;
      }
      case "energy-resistance": {
        if (val <= 0 || !rule.energyTypes) break;
        for (const energy of rule.energyTypes) {
          const key = normalizeDamageTrait(energy);
          const current = energyResistance.get(key) ?? 0;
          energyResistance.set(key, stackingMode === "add-explicit" ? current + val : Math.max(current, val));
        }
        break;
      }
      case "hardness": {
        hardness = stackingMode === "add-explicit" ? hardness + val : Math.max(hardness, val);
        break;
      }
      case "immunity": {
        if (rule.energyTypes) {
          for (const e of rule.energyTypes) damageImmunities.add(normalizeDamageTrait(e));
        }
        if (rule.conditionOrTraitImmunities) {
          for (const c of rule.conditionOrTraitImmunities) conditionImmunities.add(c.toLowerCase());
        }
        break;
      }
      case "vulnerability": {
        if (rule.energyTypes) {
          for (const e of rule.energyTypes) vulnerabilities.add(normalizeDamageTrait(e));
        }
        break;
      }
    }
  }

  return {
    dr: [...drBySignature.values()],
    energyResistance,
    hardness,
    damageImmunities,
    conditionImmunities,
    vulnerabilities,
  };
}

export interface IncomingDamageInstance {
  readonly amount: number;
  readonly damageType: string;
  readonly secondaryDamageTypes?: readonly string[];
  readonly traits?: readonly string[];
  readonly enhancementBonus?: number;
  readonly isPhysical?: boolean;
  readonly isPrecision?: boolean;
}

export interface ResolvedDamageInstanceBreakdown {
  readonly rawAmount: number;
  readonly finalAmount: number;
  readonly damageType: string;
  readonly immune: boolean;
  readonly vulnerabilityBonus: number;
  readonly drAbsorbed: number;
  readonly energyResistAbsorbed: number;
  readonly hardnessAbsorbed: number;
}

export interface ResolvedIncomingDamage {
  readonly totalDamage: number;
  readonly instances: readonly ResolvedDamageInstanceBreakdown[];
}

/**
 * Expand PF1e enhancement bonus DR penetration (CRB p. 562):
 * +1: magic; +3: coldIron, alchemicalSilver; +4: adamantine; +5: good, evil, lawful, chaotic.
 */
export function expandEffectiveAttackTraits(
  baseTraits: readonly string[] = [],
  damageType = "",
  enhancementBonus = 0,
): Set<string> {
  const traits = new Set<string>();
  for (const t of baseTraits) traits.add(t.toLowerCase());
  if (damageType) traits.add(damageType.toLowerCase());

  if (enhancementBonus >= 1) {
    traits.add("magic");
  }
  if (enhancementBonus >= 3) {
    traits.add("coldiron");
    traits.add("alchemicalsilver");
    traits.add("silver");
  }
  if (enhancementBonus >= 4) {
    traits.add("adamantine");
  }
  if (enhancementBonus >= 5) {
    traits.add("good");
    traits.add("evil");
    traits.add("lawful");
    traits.add("chaotic");
  }
  return traits;
}

function isDRBypassed(dr: ResolvedDREntry, attackTraits: ReadonlySet<string>): boolean {
  if (dr.bypassLogic === "none" || dr.bypassTraits.length === 0) return false;
  if (dr.bypassLogic === "and") {
    for (let i = 0; i < dr.bypassTraits.length; i += 1) {
      if (!attackTraits.has(dr.bypassTraits[i]!.toLowerCase())) return false;
    }
    return true;
  }
  // "or"
  for (let i = 0; i < dr.bypassTraits.length; i += 1) {
    if (attackTraits.has(dr.bypassTraits[i]!.toLowerCase())) return true;
  }
  return false;
}

/**
 * Pure PF1e RAW damage mitigation resolver (domain-layer seam fixing RE-001, RE-002, RE-008, RE-019).
 * Pools DR, Energy Resistance (per energy type), and Hardness ONCE across all instances belonging to
 * a single attack or Clustered Shots volley (CRB p. 562), while honoring secondary physical types
 * (e.g. Morningstar bludgeoning/piercing) and precision immunity.
 */
export function resolveIncomingDamage(
  defenses: EvaluatedDefenses,
  incoming: readonly IncomingDamageInstance[],
): ResolvedIncomingDamage {
  const breakdowns: ResolvedDamageInstanceBreakdown[] = [];
  let totalDamage = 0;

  const normalizedImmunities = new Set<string>(Array.from(defenses.damageImmunities, normalizeDamageTrait));
  const normalizedVulnerabilities = new Set<string>(Array.from(defenses.vulnerabilities, normalizeDamageTrait));
  const normalizedEnergyRes = new Map<string, number>();
  for (const [rawKey, val] of defenses.energyResistance.entries()) {
    const key = normalizeDamageTrait(rawKey);
    normalizedEnergyRes.set(key, Math.max(normalizedEnergyRes.get(key) ?? 0, val));
  }

  let drAbsorbedSoFar = 0;
  const erAbsorbedByType = new Map<string, number>();
  let hardnessAbsorbedSoFar = 0;

  for (let i = 0; i < incoming.length; i += 1) {
    const inst = incoming[i]!;
    const rawAmount = Math.max(0, Math.floor(inst.amount));
    const dmgType = normalizeDamageTrait(inst.damageType);
    const secondaryTypes = Array.isArray(inst.secondaryDamageTypes)
      ? inst.secondaryDamageTypes.map(normalizeDamageTrait).filter(Boolean)
      : [];

    if (rawAmount === 0) {
      breakdowns.push({
        rawAmount: 0,
        finalAmount: 0,
        damageType: dmgType,
        immune: false,
        vulnerabilityBonus: 0,
        drAbsorbed: 0,
        energyResistAbsorbed: 0,
        hardnessAbsorbed: 0,
      });
      continue;
    }

    // 1. Immunity (including precision immunity for Sneak Attack / precision dice)
    const isPrecisionImmune = Boolean(defenses.immunePrecision && (inst.isPrecision || dmgType === "precision"));
    if (isPrecisionImmune || normalizedImmunities.has(dmgType)) {
      breakdowns.push({
        rawAmount,
        finalAmount: 0,
        damageType: dmgType,
        immune: true,
        vulnerabilityBonus: 0,
        drAbsorbed: 0,
        energyResistAbsorbed: 0,
        hardnessAbsorbed: 0,
      });
      continue;
    }

    let current = rawAmount;

    // 2. Vulnerability (+50% per PF1e RAW, RE-001)
    let vulnerabilityBonus = 0;
    if (normalizedVulnerabilities.has(dmgType)) {
      vulnerabilityBonus = Math.floor(current * 0.5);
      current += vulnerabilityBonus;
    }

    const combinedBaseTraits = [...(inst.traits ?? []), ...secondaryTypes];
    const attackTraits = expandEffectiveAttackTraits(combinedBaseTraits, dmgType, inst.enhancementBonus ?? 0);
    const isPhysical =
      inst.isPhysical
      ?? (PHYSICAL_DAMAGE_TYPES.has(dmgType) || secondaryTypes.some((t) => PHYSICAL_DAMAGE_TYPES.has(t)));

    // 3. DR (only physical damage; non-stacking highest DR applied ONCE across the pooled attack/volley)
    let drAbsorbed = 0;
    if (isPhysical && defenses.dr.length > 0) {
      let bestDR = 0;
      for (let d = 0; d < defenses.dr.length; d += 1) {
        const entry = defenses.dr[d]!;
        if (!isDRBypassed(entry, attackTraits) && entry.value > bestDR) {
          bestDR = entry.value;
        }
      }
      const remainingDR = Math.max(0, bestDR - drAbsorbedSoFar);
      drAbsorbed = Math.min(current, remainingDR);
      drAbsorbedSoFar += drAbsorbed;
      current -= drAbsorbed;
    }

    // 4. Energy Resistance (non-physical energy damage; applied ONCE per energy type per attack)
    let energyResistAbsorbed = 0;
    if (!isPhysical) {
      const resist = normalizedEnergyRes.get(dmgType) ?? 0;
      if (resist > 0) {
        const usedER = erAbsorbedByType.get(dmgType) ?? 0;
        const remainingER = Math.max(0, resist - usedER);
        energyResistAbsorbed = Math.min(current, remainingER);
        erAbsorbedByType.set(dmgType, usedER + energyResistAbsorbed);
        current -= energyResistAbsorbed;
      }
    }

    // 5. Hardness (applies ONCE across the attack including untyped per RE-019; Adamantine bypasses hardness < 20)
    let hardnessAbsorbed = 0;
    if (defenses.hardness > 0 && current > 0) {
      const adamantineBypass = attackTraits.has("adamantine") && defenses.hardness < 20;
      if (!adamantineBypass) {
        const remainingHardness = Math.max(0, defenses.hardness - hardnessAbsorbedSoFar);
        hardnessAbsorbed = Math.min(current, remainingHardness);
        hardnessAbsorbedSoFar += hardnessAbsorbed;
        current -= hardnessAbsorbed;
      }
    }

    totalDamage += current;
    breakdowns.push({
      rawAmount,
      finalAmount: current,
      damageType: dmgType,
      immune: false,
      vulnerabilityBonus,
      drAbsorbed,
      energyResistAbsorbed,
      hardnessAbsorbed,
    });
  }

  return { totalDamage, instances: breakdowns };
}

export const ResistanceDRProcessor: RuleElementProcessor<ResistanceDRRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isResistanceDRRule,
  validateRuleElement,
});
