/**
 * Rule Element 9: ResistanceDR
 *
 * Pure domain-layer DR, Energy Resistance, Hardness, Immunity, and Vulnerability engine.
 * Fixes RE-001 (Vulnerability +50%), RE-002 (UI-coupled defenses), RE-008 (DR AND vs OR
 * + enhancement bypass +1/+3/+4/+5), and RE-019 (Hardness applying to untyped damage).
 */

import { ENERGY_DAMAGE_TYPES, normalizeDamageTrait } from "../../engine/resistance-dr";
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
  readonly isActualAdamantine?: boolean;
  readonly isPhysical?: boolean;
  readonly isPrecision?: boolean;
  /** Distinct hit group for per-hit DR/ER/Hardness pooling (e.g. non-clustered Manyshot arrow 0 vs arrow 1). Defaults to 0. */
  readonly hitGroup?: number;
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
 * Expand PF1e enhancement bonus DR penetration (CRB p. 562) using canonical `normalizeDamageTrait`:
 * +1: magic; +3: coldIron, alchemicalSilver; +4: adamantine; +5: good, evil, lawful, chaotic.
 */
export function expandEffectiveAttackTraits(
  baseTraits: readonly string[] = [],
  damageType = "",
  enhancementBonus = 0,
): Set<string> {
  const traits = new Set<string>();
  for (const t of baseTraits) {
    const norm = normalizeDamageTrait(t);
    if (norm) traits.add(norm);
  }
  if (damageType) {
    const norm = normalizeDamageTrait(damageType);
    if (norm) traits.add(norm);
  }

  if (enhancementBonus >= 1) {
    traits.add("magic");
  }
  if (enhancementBonus >= 3) {
    traits.add("coldIron");
    traits.add("alchemicalSilver");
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
      if (!attackTraits.has(normalizeDamageTrait(dr.bypassTraits[i]!))) return false;
    }
    return true;
  }
  // "or"
  for (let i = 0; i < dr.bypassTraits.length; i += 1) {
    if (attackTraits.has(normalizeDamageTrait(dr.bypassTraits[i]!))) return true;
  }
  return false;
}

/**
 * Pure PF1e RAW damage mitigation resolver (domain-layer seam fixing RE-001, RE-002, RE-008, RE-019).
 * Pools DR, Energy Resistance (per energy type), and Hardness ONCE per `hitGroup` (default 0 for one
 * attack or Clustered Shots volley; separate groups for non-clustered Manyshot arrows per CRB p. 130),
 * while honoring secondary physical types (e.g. Morningstar B/P), canonical material trait normalization
 * (`silver` <-> `alchemicalSilver`, `cold-iron` <-> `coldIron`), precision DR pooling, and precision immunity.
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

  // Collect primary physical traits per hitGroup so precision dice inherit weapon physical types/traits (CRB p. 562)
  const groupPhysicalTraits = new Map<number, Set<string>>();
  for (let i = 0; i < incoming.length; i += 1) {
    const inst = incoming[i]!;
    const group = typeof inst.hitGroup === "number" && Number.isFinite(inst.hitGroup) ? inst.hitGroup : 0;
    const dmgType = normalizeDamageTrait(inst.damageType);
    const secTypes = Array.isArray(inst.secondaryDamageTypes)
      ? inst.secondaryDamageTypes.map(normalizeDamageTrait).filter(Boolean)
      : [];
    if (PHYSICAL_DAMAGE_TYPES.has(dmgType) || secTypes.some((t) => PHYSICAL_DAMAGE_TYPES.has(t))) {
      let set = groupPhysicalTraits.get(group);
      if (!set) {
        set = new Set<string>();
        groupPhysicalTraits.set(group, set);
      }
      if (PHYSICAL_DAMAGE_TYPES.has(dmgType)) set.add(dmgType);
      for (const s of secTypes) set.add(s);
      for (const t of inst.traits ?? []) {
        const norm = normalizeDamageTrait(t);
        if (norm) set.add(norm);
      }
    }
  }

  const drAbsorbedByGroup = new Map<number, number>();
  const erAbsorbedByGroupAndType = new Map<string, number>();
  const hardnessAbsorbedByGroup = new Map<number, number>();

  for (let i = 0; i < incoming.length; i += 1) {
    const inst = incoming[i]!;
    const group = typeof inst.hitGroup === "number" && Number.isFinite(inst.hitGroup) ? inst.hitGroup : 0;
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
    const isPrecisionPart = Boolean(inst.isPrecision || dmgType === "precision");
    const isPrecisionImmune = Boolean(defenses.immunePrecision && isPrecisionPart);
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

    const inheritedPhysicalTraits = isPrecisionPart && groupPhysicalTraits.has(group)
      ? Array.from(groupPhysicalTraits.get(group)!)
      : [];
    const combinedBaseTraits = [...(inst.traits ?? []), ...secondaryTypes, ...inheritedPhysicalTraits];
    const attackTraits = expandEffectiveAttackTraits(combinedBaseTraits, dmgType, inst.enhancementBonus ?? 0);
    const isEnergy = ENERGY_DAMAGE_TYPES.has(dmgType);
    const isPrecisionPhysical = isPrecisionPart && !isEnergy && dmgType !== "force" && dmgType !== "bleed";
    const isPhysical =
      inst.isPhysical
      ?? (PHYSICAL_DAMAGE_TYPES.has(dmgType)
        || secondaryTypes.some((t) => PHYSICAL_DAMAGE_TYPES.has(t))
        || isPrecisionPhysical);

    // 3. DR (physical + weapon precision damage; non-stacking highest DR applied ONCE per hitGroup)
    let drAbsorbed = 0;
    if (isPhysical && defenses.dr.length > 0) {
      let bestDR = 0;
      for (let d = 0; d < defenses.dr.length; d += 1) {
        const entry = defenses.dr[d]!;
        if (!isDRBypassed(entry, attackTraits) && entry.value > bestDR) {
          bestDR = entry.value;
        }
      }
      const drUsed = drAbsorbedByGroup.get(group) ?? 0;
      const remainingDR = Math.max(0, bestDR - drUsed);
      drAbsorbed = Math.min(current, remainingDR);
      drAbsorbedByGroup.set(group, drUsed + drAbsorbed);
      current -= drAbsorbed;
    }

    // 4. Energy Resistance (non-physical energy damage; applied ONCE per energy type per hitGroup)
    let energyResistAbsorbed = 0;
    if (!isPhysical) {
      const resist = normalizedEnergyRes.get(dmgType) ?? 0;
      if (resist > 0) {
        const erKey = `${group}:${dmgType}`;
        const usedER = erAbsorbedByGroupAndType.get(erKey) ?? 0;
        const remainingER = Math.max(0, resist - usedER);
        energyResistAbsorbed = Math.min(current, remainingER);
        erAbsorbedByGroupAndType.set(erKey, usedER + energyResistAbsorbed);
        current -= energyResistAbsorbed;
      }
    }

    // 5. Hardness (applies ONCE per hitGroup including untyped per RE-019; ONLY actual Adamantine bypasses hardness < 20)
    let hardnessAbsorbed = 0;
    if (defenses.hardness > 0 && current > 0) {
      const hasActualAdamantine =
        inst.isActualAdamantine === true
        || (inst.isActualAdamantine !== false
          && (inst.traits ?? []).some((t) => normalizeDamageTrait(t) === "adamantine"));
      const adamantineBypass = hasActualAdamantine && defenses.hardness < 20;
      if (!adamantineBypass) {
        const usedHardness = hardnessAbsorbedByGroup.get(group) ?? 0;
        const remainingHardness = Math.max(0, defenses.hardness - usedHardness);
        hardnessAbsorbed = Math.min(current, remainingHardness);
        hardnessAbsorbedByGroup.set(group, usedHardness + hardnessAbsorbed);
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
