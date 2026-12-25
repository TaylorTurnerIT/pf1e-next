/**
 * Rule Element 9: ResistanceDR
 *
 * Pure domain-layer DR, Energy Resistance, Hardness, Immunity, and Vulnerability engine.
 * Fixes RE-001 (Vulnerability +50%), RE-002 (UI-coupled defenses), RE-008 (DR AND vs OR
 * + enhancement bypass +1/+3/+4/+5), and RE-019 (Hardness applying to untyped damage).
 */

import {
  normalizeDamageTrait,
  resolveDamage,
  type DamagePart,
  type DamageResolutionResult,
  type PoolUpdate,
  type SaveDefenseFeatures,
  type SaveResolutionContext,
  type TargetDefenseProfile,
} from "../../engine/resistance-dr";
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
  readonly id?: string;
  readonly value: number;
  readonly bypassLogic: "none" | "or" | "and";
  readonly bypassTraits: readonly string[];
  readonly poolMax: number | null;
  readonly poolRemaining?: number | null;
  readonly sourceLabel: string;
}

export interface ResolvedEnergyResistanceEntry {
  readonly id?: string;
  readonly energyType: string;
  readonly value: number;
  readonly poolMax: number | null;
  readonly poolRemaining?: number | null;
  readonly sourceLabel: string;
}

export interface EvaluatedDefenses {
  readonly dr: readonly ResolvedDREntry[];
  readonly energyResistance: ReadonlyMap<string, number>;
  readonly energyResistancePools?: readonly ResolvedEnergyResistanceEntry[];
  readonly hardness: number;
  readonly damageImmunities: ReadonlySet<string>;
  readonly conditionImmunities: ReadonlySet<string>;
  readonly vulnerabilities: ReadonlySet<string>;
  readonly immunePrecision?: boolean;
  readonly immuneCritical?: boolean;
  readonly incorporeal?: boolean;
  readonly isObject?: boolean;
  readonly isUndead?: boolean;
  readonly creatureTypes?: readonly string[];
  readonly swarmSize?: "fine" | "diminutive" | "tiny" | null;
  readonly regeneration?: { readonly amount: number; readonly suppressedBy: readonly string[] } | null;
  readonly saveFeatures?: SaveDefenseFeatures;
}

export function evaluateResistanceDR(
  rules: readonly ResistanceDRRule[],
  context: RollContext,
  rollData: FormulaRollData,
  rulesetVariant: RulesetVariant = "paizo_1pp",
): EvaluatedDefenses {
  const drBySignature = new Map<string, ResolvedDREntry>();
  const energyResistance = new Map<string, number>();
  const energyResistancePoolsBySig = new Map<string, ResolvedEnergyResistanceEntry>();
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
        const entryId = typeof rule.id === "string" && rule.id.length > 0
          ? rule.id
          : `re-dr:${i}:${logic}:${traits.join(",")}:${val}`;
        const sig = poolMax !== null
          ? `${logic}:${traits.join(",")}:pool:${entryId}`
          : `${logic}:${traits.join(",")}`;
        const existing = drBySignature.get(sig);
        if (!existing) {
          drBySignature.set(sig, {
            id: entryId,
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
            id: entryId,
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
          if (poolMax !== null) {
            const entryId = typeof rule.id === "string" && rule.id.length > 0
              ? (rule.energyTypes.length > 1 ? `${rule.id}:${key}` : rule.id)
              : `re-er:${i}:${key}:${val}`;
            const sig = `${key}:pool:${entryId}`;
            const existing = energyResistancePoolsBySig.get(sig);
            if (!existing || val > existing.value) {
              energyResistancePoolsBySig.set(sig, {
                id: entryId,
                energyType: key,
                value: val,
                poolMax,
                sourceLabel: rule.label ?? rule.sourceTag ?? `ER ${val} (${key})`,
              });
            }
          } else {
            const current = energyResistance.get(key) ?? 0;
            energyResistance.set(key, stackingMode === "add-explicit" ? current + val : Math.max(current, val));
          }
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

  const energyResistancePools = [...energyResistancePoolsBySig.values()];
  return {
    dr: [...drBySignature.values()],
    energyResistance,
    ...(energyResistancePools.length > 0 ? { energyResistancePools } : {}),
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
  readonly isMagical?: boolean;
  readonly isRanged?: boolean;
  readonly isCritBonus?: boolean;
  readonly isPhysical?: boolean;
  readonly isPrecision?: boolean;
  readonly partGhostTouch?: boolean;
  readonly partMagical?: boolean;
  /** Distinct hit group for per-hit DR/ER/Hardness pooling (e.g. non-clustered Manyshot arrow 0 vs arrow 1). Defaults to 0. */
  readonly hitGroup?: number;
}

export interface ResolvedDamageInstanceBreakdown {
  readonly rawAmount: number;
  readonly finalAmount: number;
  readonly damageType: string;
  readonly immune: boolean;
  readonly objectHalved: number;
  readonly vulnerabilityBonus: number;
  readonly incorporealReduced: number;
  readonly drAbsorbed: number;
  readonly energyResistAbsorbed: number;
  readonly hardnessAbsorbed: number;
}

export interface ResolvedIncomingDamage {
  readonly totalDamage: number;
  readonly instances: readonly ResolvedDamageInstanceBreakdown[];
  readonly drPoolUpdates?: readonly PoolUpdate[];
  readonly saveFeatureTriggered?: DamageResolutionResult["saveFeatureTriggered"];
  readonly saveMultiplier?: number;
}

export interface ResolveIncomingDamageOptions {
  readonly save?: SaveResolutionContext;
  readonly isSpellOrSupernatural?: boolean;
  readonly isWeaponAttack?: boolean;
  readonly isAreaEffect?: boolean;
}

/**
 * Expand PF1e enhancement bonus DR penetration (CRB p. 562) using canonical `normalizeDamageTrait`:
 * +1: magic; +3: coldIron, alchemicalSilver; +4: adamantine; +5: good, evil, lawful, chaotic; +6: epic.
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
  if (enhancementBonus >= 6) {
    traits.add("epic");
  }
  return traits;
}

/**
 * Pure PF1e RAW damage mitigation resolver (domain-layer seam fixing RE-001, RE-002, RE-008, RE-019).
 * Delegates each `hitGroup` directly to the canonical `resolveDamage` engine (`module/engine/resistance-dr.ts`),
 * guaranteeing exact 1:1 Engine-to-Apply parity for DR, ER-before-Vulnerability, Hardness (`isActualAdamantine`),
 * Incorporeal 50%/non-magical/ghostTouch, Object halving, Precision/Critical immunity, and multi-type weapons.
 */
export function resolveIncomingDamage(
  defenses: EvaluatedDefenses,
  incoming: readonly IncomingDamageInstance[],
  options: ResolveIncomingDamageOptions = {},
): ResolvedIncomingDamage {
  if (incoming.length === 0) {
    return { totalDamage: 0, instances: [] };
  }

  let activeDrSpecs = defenses.dr.map((entry, idx) => {
    const resolvedPoolRem = entry.poolRemaining !== undefined
      ? entry.poolRemaining
      : (entry.poolMax !== undefined ? entry.poolMax : null);
    return {
      id: entry.id ?? `dr-${idx}`,
      value: entry.value,
      bypassLogic: entry.bypassLogic,
      bypassTraits: [...entry.bypassTraits],
      ...(resolvedPoolRem !== null ? { poolRemaining: resolvedPoolRem } : {}),
      sourceLabel: entry.sourceLabel,
    };
  });
  let activeErSpecs = [
    ...Array.from(defenses.energyResistance.entries(), ([energyType, value], idx) => ({
      id: `er-${idx}:${energyType}`,
      energyType,
      value,
      sourceLabel: `ER ${value} (${energyType})`,
    })),
    ...(defenses.energyResistancePools ?? []).map((entry, idx) => {
      const resolvedPoolRem = entry.poolRemaining !== undefined
        ? entry.poolRemaining
        : (entry.poolMax !== undefined ? entry.poolMax : null);
      return {
        id: entry.id ?? `er-pool-${idx}:${entry.energyType}`,
        energyType: entry.energyType,
        value: entry.value,
        ...(resolvedPoolRem !== null ? { poolRemaining: resolvedPoolRem } : {}),
        sourceLabel: entry.sourceLabel,
      };
    }),
  ];
  const baseTargetDefense: Omit<TargetDefenseProfile, "dr" | "energyResistance"> = {
    energyImmunity: [...defenses.damageImmunities],
    energyVulnerability: [...defenses.vulnerabilities],
    hardness: defenses.hardness,
    isObject: Boolean(defenses.isObject),
    incorporeal: Boolean(defenses.incorporeal),
    immunePrecision: Boolean(defenses.immunePrecision),
    immuneCritical: Boolean(defenses.immuneCritical),
    ...(defenses.isUndead ? { isUndead: true } : {}),
    ...(defenses.creatureTypes && defenses.creatureTypes.length > 0 ? { creatureTypes: defenses.creatureTypes } : {}),
    ...(defenses.swarmSize ? { swarmSize: defenses.swarmSize } : {}),
    ...(defenses.regeneration ? { regeneration: defenses.regeneration } : {}),
    ...(defenses.saveFeatures ? { saveFeatures: defenses.saveFeatures } : {}),
  };

  // Preserve original instance ordering while resolving each distinct hitGroup independently
  const groupOrder: number[] = [];
  const groups = new Map<number, Array<{ readonly idx: number; readonly inst: IncomingDamageInstance }>>();
  for (let i = 0; i < incoming.length; i += 1) {
    const inst = incoming[i]!;
    const groupId = typeof inst.hitGroup === "number" && Number.isFinite(inst.hitGroup) ? inst.hitGroup : 0;
    let bucket = groups.get(groupId);
    if (!bucket) {
      bucket = [];
      groups.set(groupId, bucket);
      groupOrder.push(groupId);
    }
    bucket.push({ idx: i, inst });
  }

  const breakdowns = new Array<ResolvedDamageInstanceBreakdown>(incoming.length);
  const allDrPoolUpdates: PoolUpdate[] = [];
  let totalDamage = 0;
  let lastSaveFeature: DamageResolutionResult["saveFeatureTriggered"] = "none";
  let lastSaveMultiplier = 1;

  for (const groupId of groupOrder) {
    const entries = groups.get(groupId)!;
    const parts: DamagePart[] = [];
    const traitSet = new Set<string>();
    let maxEnh = 0;
    let anyActualAdamantineTrue = false;
    let anyActualAdamantineFalse = false;
    let anyMagicalTrue = false;
    let anyMagicalFalse = false;
    let anyRanged = false;

    for (let k = 0; k < entries.length; k += 1) {
      const { inst } = entries[k]!;
      const normType = normalizeDamageTrait(inst.damageType);
      const secTypes = Array.isArray(inst.secondaryDamageTypes)
        ? inst.secondaryDamageTypes.map(normalizeDamageTrait).filter(Boolean)
        : [];
      const isPrecision = Boolean(inst.isPrecision || normType === "precision");
      parts.push({
        label: normType,
        amount: Math.max(0, Math.floor(inst.amount)),
        damageType: normType,
        ...(secTypes.length > 0 ? { secondaryDamageTypes: secTypes } : {}),
        ...(isPrecision ? { isPrecision: true } : {}),
        ...(inst.isCritBonus ? { isCritBonus: true } : {}),
        ...(typeof inst.isPhysical === "boolean" ? { isPhysical: inst.isPhysical } : {}),
        ...(typeof inst.partGhostTouch === "boolean" ? { partGhostTouch: inst.partGhostTouch } : {}),
        ...(typeof inst.partMagical === "boolean" ? { partMagical: inst.partMagical } : {}),
      });
      for (const t of inst.traits ?? []) {
        const norm = normalizeDamageTrait(t);
        if (norm) traitSet.add(norm);
      }
      if (PHYSICAL_DAMAGE_TYPES.has(normType)) traitSet.add(normType);
      for (const s of secTypes) {
        if (PHYSICAL_DAMAGE_TYPES.has(s)) traitSet.add(s);
      }
      if (typeof inst.enhancementBonus === "number" && inst.enhancementBonus > maxEnh) {
        maxEnh = inst.enhancementBonus;
      }
      if (inst.isActualAdamantine === true) {
        anyActualAdamantineTrue = true;
      }
      if (inst.isActualAdamantine === false) {
        anyActualAdamantineFalse = true;
      }
      if (inst.isMagical === true) anyMagicalTrue = true;
      if (inst.isMagical === false) anyMagicalFalse = true;
      if (inst.isRanged) anyRanged = true;
    }

    const isActualAdamantine = anyActualAdamantineTrue
      ? true
      : (anyActualAdamantineFalse ? false : undefined);
    const isMagical = anyMagicalTrue
      ? true
      : (anyMagicalFalse ? false : undefined);

    const resolved = resolveDamage(
      {
        parts,
        traits: [...traitSet],
        enhancementBonus: maxEnh,
        ...(isActualAdamantine !== undefined ? { isActualAdamantine } : {}),
        ...(isMagical !== undefined ? { isMagical } : {}),
        ...(anyRanged ? { isRanged: true } : {}),
        ...(options.isSpellOrSupernatural ? { isSpellOrSupernatural: true } : {}),
        ...(typeof options.isWeaponAttack === "boolean" ? { isWeaponAttack: options.isWeaponAttack } : {}),
        ...(typeof options.isAreaEffect === "boolean" ? { isAreaEffect: options.isAreaEffect } : {}),
        ...(options.save ? { save: options.save } : {}),
      },
      { ...baseTargetDefense, dr: activeDrSpecs, energyResistance: activeErSpecs },
    );

    if (resolved.saveFeatureTriggered !== "none") {
      lastSaveFeature = resolved.saveFeatureTriggered;
    }
    lastSaveMultiplier = resolved.saveMultiplier;

    if (resolved.poolUpdates.length > 0) {
      const drRemById = new Map<string, number>();
      const erRemById = new Map<string, number>();
      for (const upd of resolved.poolUpdates) {
        if (upd.kind === "dr") {
          allDrPoolUpdates.push(upd);
          drRemById.set(upd.id, upd.remainingAfter);
        } else if (upd.kind === "energy-resistance") {
          allDrPoolUpdates.push(upd);
          erRemById.set(upd.id, upd.remainingAfter);
        }
      }
      if (drRemById.size > 0) {
        activeDrSpecs = activeDrSpecs.map((spec) =>
          drRemById.has(spec.id) ? { ...spec, poolRemaining: drRemById.get(spec.id)! } : spec,
        );
      }
      if (erRemById.size > 0) {
        activeErSpecs = activeErSpecs.map((spec) =>
          erRemById.has(spec.id) ? { ...spec, poolRemaining: erRemById.get(spec.id)! } : spec,
        );
      }
    }

    totalDamage += resolved.finalHpDamage;
    for (let k = 0; k < entries.length; k += 1) {
      const entry = entries[k]!;
      const p = resolved.partBreakdowns[k]!;
      breakdowns[entry.idx] = {
        rawAmount: p.rawAmount,
        finalAmount: p.finalDamage,
        damageType: p.damageType,
        immune: p.rawAmount > 0 && p.afterImmunity === 0,
        objectHalved: Math.max(0, p.afterImmunity - p.afterObjectHalving),
        vulnerabilityBonus: Math.max(0, p.afterVulnerability - p.afterResistance),
        incorporealReduced: Math.max(0, p.afterVulnerability - p.afterIncorporeal),
        drAbsorbed: Math.max(0, p.afterIncorporeal - p.afterDR),
        energyResistAbsorbed: Math.max(0, p.afterObjectHalving - p.afterResistance),
        hardnessAbsorbed: Math.max(0, p.afterDR - p.afterHardness),
      };
    }
  }

  return {
    totalDamage,
    instances: breakdowns,
    ...(allDrPoolUpdates.length > 0 ? { drPoolUpdates: allDrPoolUpdates } : {}),
    ...(options.save ? { saveFeatureTriggered: lastSaveFeature, saveMultiplier: lastSaveMultiplier } : {}),
  };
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
