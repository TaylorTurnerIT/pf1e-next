/**
 * Rule Element 9: ResistanceDR
 *
 * Pure domain-layer DR, Energy Resistance, Hardness, Immunity, and Vulnerability engine.
 * Fixes RE-001 (Vulnerability +50%), RE-002 (UI-coupled defenses), RE-008 (DR AND vs OR
 * + enhancement bypass +1/+3/+4/+5), and RE-019 (Hardness applying to untyped damage).
 */

import {
  computeEffectiveBypassTraits,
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
  readonly stackExplicit?: boolean;
  readonly sourceLabel: string;
}

export interface ResolvedEnergyResistanceEntry {
  readonly id?: string;
  readonly energyType: string;
  readonly value: number;
  readonly poolMax: number | null;
  readonly poolRemaining?: number | null;
  readonly stackExplicit?: boolean;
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
  readonly negativeEnergyAffinity?: boolean;
  readonly isConstruct?: boolean;
  readonly constructImmune?: boolean;
  readonly creatureTypes?: readonly string[];
  readonly swarmSize?: "fine" | "diminutive" | "tiny" | null;
  readonly regeneration?: {
    readonly amount: number;
    readonly suppressedBy: readonly string[];
    readonly suppressedByGroups?: readonly (readonly string[])[];
  } | null;
  readonly saveFeatures?: SaveDefenseFeatures;
}

export function evaluateResistanceDR(
  rules: readonly ResistanceDRRule[],
  context: RollContext,
  rollData: FormulaRollData,
  rulesetVariant: RulesetVariant = "paizo_1pp",
): EvaluatedDefenses {
  // Track highest-only max and explicit additive sums independently per signature
  // so rule ordering never changes resolved DR, ER, ER pool, or Hardness values.
  interface DrAccumulator {
    maxHighestOnly: number;
    highestEntry: ResolvedDREntry | null;
    explicitAdditiveSum: number;
    firstExplicitEntry: ResolvedDREntry | null;
    explicitLabels: string[];
  }
  interface ErPoolAccumulator {
    maxHighestOnly: number;
    highestEntry: ResolvedEnergyResistanceEntry | null;
    explicitAdditiveSum: number;
    explicitPoolMaxSum: number;
    firstExplicitEntry: ResolvedEnergyResistanceEntry | null;
    explicitLabels: string[];
  }

  const drAccBySig = new Map<string, DrAccumulator>();
  const erMaxByType = new Map<string, number>();
  const erAdditiveByType = new Map<string, number>();
  const erPoolAccBySig = new Map<string, ErPoolAccumulator>();
  let maxHardness = 0;
  let additiveHardness = 0;
  const damageImmunities = new Set<string>();
  const conditionImmunities = new Set<string>();
  const vulnerabilities = new Set<string>();

  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]!;
    if (rule.ignored) continue;
    if (!matchesRulesetScope(rule.rulesetScope, rulesetVariant)) continue;
    if (!evaluatePredicates(rule.predicate, context)) continue;

    const rawVal = rule.value !== undefined
      ? evaluateNumericValue(rule.value, rollData, context.values)
      : 0;
    const val = Number.isFinite(rawVal) ? Math.max(0, Math.floor(rawVal)) : 0;
    const rawPoolMax = rule.poolMax !== undefined && rule.poolMax !== null
      ? evaluateNumericValue(rule.poolMax, rollData, context.values)
      : null;
    const poolMax = rawPoolMax !== null && Number.isFinite(rawPoolMax)
      ? Math.max(0, Math.floor(rawPoolMax))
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
        let acc = drAccBySig.get(sig);
        if (!acc) {
          acc = {
            maxHighestOnly: 0,
            highestEntry: null,
            explicitAdditiveSum: 0,
            firstExplicitEntry: null,
            explicitLabels: [],
          };
          drAccBySig.set(sig, acc);
        }
        const label = rule.label ?? rule.sourceTag ?? "DR";
        if (stackingMode === "add-explicit") {
          acc.explicitAdditiveSum += val;
          acc.explicitLabels.push(label);
          if (!acc.firstExplicitEntry) {
            acc.firstExplicitEntry = {
              id: entryId,
              value: val,
              bypassLogic: logic,
              bypassTraits: traits,
              poolMax,
              stackExplicit: true,
              sourceLabel: label,
            };
          }
        } else if (val > acc.maxHighestOnly) {
          acc.maxHighestOnly = val;
          acc.highestEntry = {
            id: entryId,
            value: val,
            bypassLogic: logic,
            bypassTraits: traits,
            poolMax,
            sourceLabel: label,
          };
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
            let acc = erPoolAccBySig.get(sig);
            if (!acc) {
              acc = {
                maxHighestOnly: 0,
                highestEntry: null,
                explicitAdditiveSum: 0,
                explicitPoolMaxSum: 0,
                firstExplicitEntry: null,
                explicitLabels: [],
              };
              erPoolAccBySig.set(sig, acc);
            }
            const label = rule.label ?? rule.sourceTag ?? `ER ${val} (${key})`;
            if (stackingMode === "add-explicit") {
              acc.explicitAdditiveSum += val;
              acc.explicitPoolMaxSum += poolMax;
              acc.explicitLabels.push(label);
              if (!acc.firstExplicitEntry) {
                acc.firstExplicitEntry = {
                  id: entryId,
                  energyType: key,
                  value: val,
                  poolMax,
                  stackExplicit: true,
                  sourceLabel: label,
                };
              }
            } else if (val > acc.maxHighestOnly) {
              acc.maxHighestOnly = val;
              acc.highestEntry = {
                id: entryId,
                energyType: key,
                value: val,
                poolMax,
                sourceLabel: label,
              };
            }
          } else if (stackingMode === "add-explicit") {
            erAdditiveByType.set(key, (erAdditiveByType.get(key) ?? 0) + val);
          } else {
            erMaxByType.set(key, Math.max(erMaxByType.get(key) ?? 0, val));
          }
        }
        break;
      }
      case "hardness": {
        if (stackingMode === "add-explicit") {
          additiveHardness += val;
        } else {
          maxHardness = Math.max(maxHardness, val);
        }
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

  const resolvedDr: ResolvedDREntry[] = [];
  for (const acc of drAccBySig.values()) {
    if (acc.highestEntry) {
      resolvedDr.push({
        ...acc.highestEntry,
        value: acc.maxHighestOnly + acc.explicitAdditiveSum,
      });
    } else if (acc.firstExplicitEntry && acc.explicitAdditiveSum > 0) {
      resolvedDr.push({
        ...acc.firstExplicitEntry,
        value: acc.explicitAdditiveSum,
        stackExplicit: true,
        sourceLabel: acc.explicitLabels.join(" + ") || acc.firstExplicitEntry.sourceLabel,
      });
    }
  }

  const energyResistance = new Map<string, number>();
  const allErTypes = new Set<string>([...erMaxByType.keys(), ...erAdditiveByType.keys()]);
  for (const key of allErTypes) {
    const total = (erMaxByType.get(key) ?? 0) + (erAdditiveByType.get(key) ?? 0);
    if (total > 0) energyResistance.set(key, total);
  }

  const energyResistancePools: ResolvedEnergyResistanceEntry[] = [];
  for (const acc of erPoolAccBySig.values()) {
    if (acc.highestEntry) {
      energyResistancePools.push({
        ...acc.highestEntry,
        value: acc.maxHighestOnly + acc.explicitAdditiveSum,
        poolMax: (acc.highestEntry.poolMax ?? 0) + acc.explicitPoolMaxSum,
        ...(acc.explicitAdditiveSum > 0 ? { stackExplicit: true } : {}),
      });
    } else if (acc.firstExplicitEntry && acc.explicitAdditiveSum > 0) {
      energyResistancePools.push({
        ...acc.firstExplicitEntry,
        value: acc.explicitAdditiveSum,
        poolMax: acc.explicitPoolMaxSum,
        stackExplicit: true,
        sourceLabel: acc.explicitLabels.join(" + ") || acc.firstExplicitEntry.sourceLabel,
      });
    }
  }

  const hardness = maxHardness + additiveHardness;

  return {
    dr: resolvedDr,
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
  readonly partTraits?: readonly string[];
  readonly enhancementBonus?: number;
  readonly isActualAdamantine?: boolean;
  readonly isNaturalAttack?: boolean;
  readonly attackerDrTraits?: readonly string[];
  readonly attackerAlignmentSubtypes?: readonly string[];
  readonly isMagical?: boolean;
  readonly isSpell?: boolean;
  readonly isChannelEnergy?: boolean;
  readonly isRanged?: boolean;
  readonly ignoresDR?: boolean;
  readonly ignoresHardness?: boolean;
  readonly fullDamageToObjects?: boolean;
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
  readonly regenerationSuppressed?: boolean;
  readonly regenerationSuppressedBy?: readonly string[];
  readonly healedAmount?: number;
  readonly healedUndead?: boolean;
}

export interface ResolveIncomingDamageOptions {
  readonly save?: SaveResolutionContext;
  readonly isSpell?: boolean;
  readonly isSpellOrSupernatural?: boolean;
  readonly isWeaponAttack?: boolean;
  readonly isAreaEffect?: boolean;
  readonly ignoresDR?: boolean;
  readonly ignoresHardness?: boolean;
  readonly isNaturalAttack?: boolean;
  readonly attackerDrTraits?: readonly string[];
  readonly attackerAlignmentSubtypes?: readonly string[];
  readonly partTraits?: readonly string[];
  readonly fullDamageToObjects?: boolean;
  readonly isChannelEnergy?: boolean;
}

/**
 * Expand PF1e enhancement bonus DR penetration (CRB p. 562) by delegating directly
 * to canonical `computeEffectiveBypassTraits`.
 */
export function expandEffectiveAttackTraits(
  baseTraits: readonly string[] = [],
  damageType = "",
  enhancementBonus = 0,
  options: {
    readonly isActualAdamantine?: boolean;
    readonly isMagical?: boolean;
    readonly isSpell?: boolean;
    readonly isSpellOrSupernatural?: boolean;
    readonly isNaturalAttack?: boolean;
    readonly attackerDrTraits?: readonly string[];
    readonly attackerAlignmentSubtypes?: readonly string[];
  } = {},
): Set<string> {
  const traits = computeEffectiveBypassTraits({
    parts: damageType ? [{ amount: 0, damageType }] : [],
    traits: baseTraits,
    enhancementBonus,
    ...(options.isActualAdamantine !== undefined ? { isActualAdamantine: options.isActualAdamantine } : {}),
    ...(options.isMagical !== undefined ? { isMagical: options.isMagical } : {}),
    ...(options.isSpell !== undefined ? { isSpell: options.isSpell } : {}),
    ...(options.isSpellOrSupernatural !== undefined ? { isSpellOrSupernatural: options.isSpellOrSupernatural } : {}),
    ...(options.isNaturalAttack !== undefined ? { isNaturalAttack: options.isNaturalAttack } : {}),
    ...(options.attackerDrTraits ? { attackerDrTraits: options.attackerDrTraits } : {}),
    ...(options.attackerAlignmentSubtypes ? { attackerAlignmentSubtypes: options.attackerAlignmentSubtypes } : {}),
  });
  if (damageType) {
    const norm = normalizeDamageTrait(damageType);
    if (norm) traits.add(norm);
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
    return {
      totalDamage: 0,
      instances: [],
      regenerationSuppressed: false,
      regenerationSuppressedBy: [],
      healedAmount: 0,
      healedUndead: false,
    };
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
      ...(entry.stackExplicit ? { stackExplicit: true } : {}),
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
    ...(defenses.negativeEnergyAffinity ? { negativeEnergyAffinity: true } : {}),
    ...(defenses.isConstruct ? { isConstruct: true } : {}),
    ...(defenses.constructImmune ? { constructImmune: true } : {}),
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
  let regenerationSuppressed = false;
  const regenSuppressedBySet = new Set<string>();
  let healedAmount = 0;
  let healedUndead = false;

  for (const groupId of groupOrder) {
    const entries = groups.get(groupId)!;
    const parts: DamagePart[] = [];
    const traitSet = new Set<string>();
    const attackerDrTraitSet = new Set<string>(options.attackerDrTraits ?? []);
    const attackerAlignSet = new Set<string>(options.attackerAlignmentSubtypes ?? []);
    let maxEnh = 0;
    let anyActualAdamantineTrue = false;
    let anyActualAdamantineFalse = false;
    let anyMagicalTrue = false;
    let anyMagicalFalse = false;
    let anyRanged = false;
    let anyNaturalAttack = Boolean(options.isNaturalAttack);
    let anyIgnoresDR: boolean | undefined = options.ignoresDR;
    let anyIgnoresHardness = Boolean(options.ignoresHardness);
    let anyChannelEnergy = Boolean(options.isChannelEnergy);
    let resolvedIsSpell: boolean | undefined = options.isSpell;

    // Detect heterogeneous physical instances in the same hitGroup (e.g. Clustered Shots mixed ammo)
    // so per-arrow traits/enhancement bonuses stay isolated on `partTraits` instead of bleeding globally!
    const nonPrecisionPhysicalEntries = entries.filter(({ inst }) => {
      const nt = normalizeDamageTrait(inst.damageType);
      const isPrec = Boolean(inst.isPrecision || nt === "precision");
      const isPhys = inst.isPhysical === true || (inst.isPhysical !== false && PHYSICAL_DAMAGE_TYPES.has(nt));
      return isPhys && !isPrec;
    });
    const hasHeterogeneousPhysicalTraits =
      nonPrecisionPhysicalEntries.length > 1
      && nonPrecisionPhysicalEntries.some(({ inst }, idx, arr) => {
        if (idx === 0) return false;
        const prev = arr[0]!.inst;
        const curTraits = [...new Set((inst.traits ?? []).map(normalizeDamageTrait).filter(Boolean))].sort().join(",");
        const prevTraits = [...new Set((prev.traits ?? []).map(normalizeDamageTrait).filter(Boolean))].sort().join(",");
        const curEnh = typeof inst.enhancementBonus === "number" && Number.isFinite(inst.enhancementBonus) ? Math.floor(inst.enhancementBonus) : 0;
        const prevEnh = typeof prev.enhancementBonus === "number" && Number.isFinite(prev.enhancementBonus) ? Math.floor(prev.enhancementBonus) : 0;
        return curTraits !== prevTraits || curEnh !== prevEnh;
      });
    const minHeteroEnh = hasHeterogeneousPhysicalTraits
      ? Math.min(
          ...nonPrecisionPhysicalEntries.map(({ inst }) =>
            typeof inst.enhancementBonus === "number" && Number.isFinite(inst.enhancementBonus)
              ? Math.floor(inst.enhancementBonus)
              : 0,
          ),
        )
      : 0;
    const expandEnhToTraits = (enh: number): string[] => {
      const out: string[] = [];
      if (enh >= 1) out.push("magic");
      if (enh >= 3) out.push("coldIron", "alchemicalSilver");
      if (enh >= 4) out.push("adamantine");
      if (enh >= 5) out.push("good", "evil", "lawful", "chaotic");
      if (enh >= 6) out.push("epic");
      return out;
    };

    for (let k = 0; k < entries.length; k += 1) {
      const { inst } = entries[k]!;
      const normType = normalizeDamageTrait(inst.damageType);
      const secTypes = Array.isArray(inst.secondaryDamageTypes)
        ? inst.secondaryDamageTypes.map(normalizeDamageTrait).filter(Boolean)
        : [];
      const isPrecision = Boolean(inst.isPrecision || normType === "precision");
      const instTraits = Array.isArray(inst.traits)
        ? inst.traits.map(normalizeDamageTrait).filter(Boolean)
        : [];
      const instEnh = typeof inst.enhancementBonus === "number" && Number.isFinite(inst.enhancementBonus)
        ? Math.floor(inst.enhancementBonus)
        : 0;
      const isHeteroPhysPart =
        hasHeterogeneousPhysicalTraits
        && !isPrecision
        && (inst.isPhysical === true || (inst.isPhysical !== false && PHYSICAL_DAMAGE_TYPES.has(normType)));
      const instPartTraits = inst.partTraits !== undefined
        ? inst.partTraits.map(normalizeDamageTrait).filter(Boolean)
        : (options.partTraits !== undefined
            ? options.partTraits.map(normalizeDamageTrait).filter(Boolean)
            : (isHeteroPhysPart
                ? [...new Set([...instTraits, ...expandEnhToTraits(instEnh)])]
                : undefined));
      const fullToObjects = inst.fullDamageToObjects ?? options.fullDamageToObjects;
      parts.push({
        label: normType,
        amount: Number.isFinite(inst.amount) ? Math.max(0, Math.floor(inst.amount)) : 0,
        damageType: normType,
        ...(secTypes.length > 0 ? { secondaryDamageTypes: secTypes } : {}),
        ...(instTraits.length > 0 && !isHeteroPhysPart ? { traits: instTraits } : {}),
        ...(instPartTraits !== undefined ? { partTraits: instPartTraits } : {}),
        ...(isPrecision ? { isPrecision: true } : {}),
        ...(inst.isCritBonus ? { isCritBonus: true } : {}),
        ...(typeof inst.isPhysical === "boolean" ? { isPhysical: inst.isPhysical } : {}),
        ...(typeof inst.partGhostTouch === "boolean" ? { partGhostTouch: inst.partGhostTouch } : {}),
        ...(typeof inst.partMagical === "boolean"
          ? { partMagical: inst.partMagical }
          : (isHeteroPhysPart && typeof inst.isMagical === "boolean" ? { partMagical: inst.isMagical } : {})),
        ...(typeof fullToObjects === "boolean" ? { fullDamageToObjects: fullToObjects } : {}),
      });
      if (!isHeteroPhysPart) {
        for (const t of instTraits) {
          if (t) traitSet.add(t);
        }
        if (PHYSICAL_DAMAGE_TYPES.has(normType)) traitSet.add(normType);
        for (const s of secTypes) {
          if (PHYSICAL_DAMAGE_TYPES.has(s)) traitSet.add(s);
        }
        if (instEnh > maxEnh) {
          maxEnh = instEnh;
        }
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
      if (inst.isNaturalAttack) anyNaturalAttack = true;
      if (inst.isChannelEnergy) anyChannelEnergy = true;
      if (typeof inst.isSpell === "boolean" && resolvedIsSpell === undefined) {
        resolvedIsSpell = inst.isSpell;
      }
      if (typeof inst.ignoresDR === "boolean" && anyIgnoresDR === undefined) {
        anyIgnoresDR = inst.ignoresDR;
      }
      if (inst.ignoresHardness) anyIgnoresHardness = true;
      for (const t of inst.attackerDrTraits ?? []) attackerDrTraitSet.add(t);
      for (const t of inst.attackerAlignmentSubtypes ?? []) attackerAlignSet.add(t);
    }

    const effectiveGroupEnh = hasHeterogeneousPhysicalTraits ? minHeteroEnh : maxEnh;
    const isActualAdamantine = anyActualAdamantineTrue
      ? true
      : (anyActualAdamantineFalse ? false : undefined);
    const isMagical = hasHeterogeneousPhysicalTraits
      ? (anyMagicalFalse ? false : (anyMagicalTrue ? true : undefined))
      : (anyMagicalTrue ? true : (anyMagicalFalse ? false : undefined));

    const resolved = resolveDamage(
      {
        parts,
        traits: [...traitSet],
        enhancementBonus: effectiveGroupEnh,
        ...(isActualAdamantine !== undefined ? { isActualAdamantine } : {}),
        ...(anyNaturalAttack ? { isNaturalAttack: true } : {}),
        ...(attackerDrTraitSet.size > 0 ? { attackerDrTraits: [...attackerDrTraitSet] } : {}),
        ...(attackerAlignSet.size > 0 ? { attackerAlignmentSubtypes: [...attackerAlignSet] } : {}),
        ...(isMagical !== undefined ? { isMagical } : {}),
        ...(resolvedIsSpell !== undefined ? { isSpell: resolvedIsSpell } : {}),
        ...(anyChannelEnergy ? { isChannelEnergy: true } : {}),
        ...(anyRanged ? { isRanged: true } : {}),
        ...(anyIgnoresDR !== undefined ? { ignoresDR: anyIgnoresDR } : {}),
        ...(anyIgnoresHardness ? { ignoresHardness: true } : {}),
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
    if (resolved.regenerationSuppressed) {
      regenerationSuppressed = true;
      for (const t of resolved.regenerationSuppressedBy ?? []) {
        regenSuppressedBySet.add(t);
      }
    }
    if (typeof resolved.healedAmount === "number" && resolved.healedAmount > 0) {
      healedAmount += resolved.healedAmount;
    }
    if (resolved.healedUndead) {
      healedUndead = true;
    }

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
        vulnerabilityBonus: Math.max(0, p.afterVulnerability - p.afterObjectHalving),
        incorporealReduced: Math.max(0, p.afterResistance - p.afterIncorporeal),
        drAbsorbed: Math.max(0, (p.afterSwarmWeapon ?? p.afterIncorporeal) - p.afterDR),
        energyResistAbsorbed: Math.max(0, p.afterVulnerability - p.afterResistance),
        hardnessAbsorbed: Math.max(0, p.afterDR - p.afterHardness),
      };
    }
  }

  return {
    totalDamage,
    instances: breakdowns,
    ...(allDrPoolUpdates.length > 0 ? { drPoolUpdates: allDrPoolUpdates } : {}),
    ...(options.save ? { saveFeatureTriggered: lastSaveFeature, saveMultiplier: lastSaveMultiplier } : {}),
    regenerationSuppressed,
    regenerationSuppressedBy: [...regenSuppressedBySet].sort(),
    healedAmount,
    healedUndead,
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
