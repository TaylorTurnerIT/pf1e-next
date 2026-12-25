/**
 * Pure-TypeScript PF1e Shadow Magic Disbelief & Expected Reality Engine.
 *
 * Zero Foundry VTT globals. Exact analytical port of
 * `pf1e-algebraic-engine/engine/shadow_magic.py` matching to `< 1e-9`:
 * - CRB pp. 340-341: Shadow Conjuration (20%, L4, max 3), Shadow Evocation (20%, L5, max 4),
 *   Greater Shadow Conjuration (60%, L7, max 6), Greater Shadow Evocation (60%, L8, max 7),
 *   Shades (80%, L9, max 8).
 * - UM p. 156: Solid Shadows (+20% reality capped at 100%, +1 slot level unless rod/reducer).
 *
 * Provenance: original_book_verified: false.
 */

export type ShadowSpellKey =
  | "shadow_conjuration"
  | "shadow_evocation"
  | "greater_shadow_conjuration"
  | "greater_shadow_evocation"
  | "shades";

export interface ShadowSpellSpec {
  readonly key: ShadowSpellKey;
  readonly name: string;
  readonly schoolMimicked: string;
  readonly spellLevel: number;
  readonly maxMimickedLevel: number;
  readonly baseReality: number;
  readonly citation: string;
  readonly originalBookVerified: false;
}

export const SHADOW_SPELLS: Readonly<Record<ShadowSpellKey, ShadowSpellSpec>> = Object.freeze({
  shadow_conjuration: Object.freeze({
    key: "shadow_conjuration",
    name: "Shadow Conjuration",
    schoolMimicked: "Conjuration (summoning/creation)",
    spellLevel: 4,
    maxMimickedLevel: 3,
    baseReality: 0.2,
    citation: "CRB p. 340",
    originalBookVerified: false,
  }),
  shadow_evocation: Object.freeze({
    key: "shadow_evocation",
    name: "Shadow Evocation",
    schoolMimicked: "Evocation",
    spellLevel: 5,
    maxMimickedLevel: 4,
    baseReality: 0.2,
    citation: "CRB p. 340-341",
    originalBookVerified: false,
  }),
  greater_shadow_conjuration: Object.freeze({
    key: "greater_shadow_conjuration",
    name: "Greater Shadow Conjuration",
    schoolMimicked: "Conjuration (summoning/creation)",
    spellLevel: 7,
    maxMimickedLevel: 6,
    baseReality: 0.6,
    citation: "CRB p. 340",
    originalBookVerified: false,
  }),
  greater_shadow_evocation: Object.freeze({
    key: "greater_shadow_evocation",
    name: "Greater Shadow Evocation",
    schoolMimicked: "Evocation",
    spellLevel: 8,
    maxMimickedLevel: 7,
    baseReality: 0.6,
    citation: "CRB p. 341",
    originalBookVerified: false,
  }),
  shades: Object.freeze({
    key: "shades",
    name: "Shades",
    schoolMimicked: "Conjuration (summoning/creation)",
    spellLevel: 9,
    maxMimickedLevel: 8,
    baseReality: 0.8,
    citation: "CRB p. 340",
    originalBookVerified: false,
  }),
});

export function clampNumber(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

export function getShadowSpell(spellKey: ShadowSpellKey): ShadowSpellSpec {
  const spec = SHADOW_SPELLS[spellKey];
  if (!spec) {
    throw new Error(`Unknown shadow spell "${String(spellKey)}".`);
  }
  return spec;
}

/**
 * Computes PF1e Will disbelief save DC (`10 + base_spell_level + stat + focus + extra`).
 */
export function computeShadowDC(input: {
  readonly spellKey: ShadowSpellKey;
  readonly casterStatMod: number;
  readonly spellFocusBonus?: number;
  readonly extraDcBonus?: number;
  readonly dcOverride?: number;
}): number {
  if (input.dcOverride !== undefined) {
    if (!Number.isFinite(input.dcOverride)) {
      throw new RangeError(`dcOverride must be finite, got ${input.dcOverride}`);
    }
    return Math.trunc(input.dcOverride);
  }
  if (!Number.isFinite(input.casterStatMod)) {
    throw new RangeError(`casterStatMod must be finite, got ${input.casterStatMod}`);
  }
  const spellFocusBonus = input.spellFocusBonus ?? 0;
  if (!Number.isFinite(spellFocusBonus)) {
    throw new RangeError(`spellFocusBonus must be finite, got ${spellFocusBonus}`);
  }
  const extraDcBonus = input.extraDcBonus ?? 0;
  if (!Number.isFinite(extraDcBonus)) {
    throw new RangeError(`extraDcBonus must be finite, got ${extraDcBonus}`);
  }
  const spec = getShadowSpell(input.spellKey);
  return (
    10 +
    spec.spellLevel +
    Math.trunc(input.casterStatMod) +
    Math.trunc(spellFocusBonus) +
    Math.trunc(extraDcBonus)
  );
}

/**
 * Returns effective shadow reality fraction, accounting for Solid Shadows (+0.20, cap 1.0).
 */
export function effectiveRealityFraction(
  spellKey: ShadowSpellKey,
  solidShadows = false,
): number {
  const spec = getShadowSpell(spellKey);
  const bonus = solidShadows ? 0.2 : 0.0;
  return Math.min(1.0, spec.baseReality + bonus);
}

export type ShadowMetamagicRodTier = "lesser" | "normal" | "greater";

const SHADOW_ROD_MAX_SPELL_LEVEL: Readonly<Record<ShadowMetamagicRodTier, number>> = Object.freeze({
  lesser: 3,
  normal: 6,
  greater: 9,
});

export interface EffectiveShadowSlotResolution {
  readonly effectiveSlotLevel: number;
  readonly legal: boolean;
  readonly blockedReason: string | null;
  readonly rodApplied: boolean;
}

/**
 * Resolves effective spell slot level and rod/reducer legality for Solid Shadows (UM p. 156).
 * Matches `pf1e-algebraic-engine/engine/shadow_magic.py::resolve_effective_slot_level`.
 */
export function resolveEffectiveShadowSlotLevel(input: {
  readonly spellKey: ShadowSpellKey;
  readonly solidShadows?: boolean;
  readonly extraMetamagicAdjustment?: number;
  readonly metamagicReducer?: number;
  readonly metamagicRod?: boolean;
  readonly metamagicRodTier?: ShadowMetamagicRodTier | null;
  readonly metamagicRodCharges?: number;
  readonly chargesRemaining?: number;
}): EffectiveShadowSlotResolution {
  const spec = getShadowSpell(input.spellKey);
  const rawReducer = input.metamagicReducer ?? 0;
  if (!Number.isFinite(rawReducer) || rawReducer < 0) {
    throw new RangeError(`metamagicReducer must be finite and nonnegative, got ${rawReducer}`);
  }
  const rawExtra = input.extraMetamagicAdjustment ?? 0;
  if (!Number.isFinite(rawExtra) || rawExtra < 0) {
    throw new RangeError(`extraMetamagicAdjustment must be finite and nonnegative, got ${rawExtra}`);
  }
  const rawCharges = input.metamagicRodCharges ?? input.chargesRemaining;
  if (rawCharges !== undefined && !Number.isFinite(rawCharges)) {
    throw new RangeError(`metamagicRodCharges must be finite, got ${rawCharges}`);
  }
  const reducer = Math.trunc(rawReducer);
  const maxTraitReducer = spec.spellLevel <= 3 ? 2 : 1;
  let legal = true;
  let blockedReason: string | null = null;
  if (reducer > maxTraitReducer) {
    legal = false;
    blockedReason = `metamagic_reducer_${reducer}_exceeds_max_trait_cap_${maxTraitReducer}`;
  }

  let rodApplied = false;
  if (input.solidShadows && Boolean(input.metamagicRod)) {
    const hasCharges = rawCharges === undefined ? true : Math.trunc(rawCharges) > 0;
    const tierMaxLevel =
      input.metamagicRodTier !== undefined && input.metamagicRodTier !== null
        ? (SHADOW_ROD_MAX_SPELL_LEVEL[input.metamagicRodTier] ?? 0)
        : 9;
    if (!hasCharges) {
      legal = false;
      blockedReason = `metamagic_rod_charges_${Math.trunc(rawCharges ?? 0)}_exhausted`;
    } else if (spec.spellLevel > tierMaxLevel) {
      legal = false;
      blockedReason = `metamagic_rod_tier_${String(input.metamagicRodTier)}_max_level_${tierMaxLevel}_below_${spec.spellLevel}`;
    } else {
      rodApplied = true;
    }
  }

  const solidAdj = input.solidShadows && !rodApplied ? 1 : 0;
  const extraAdj = Math.trunc(rawExtra);
  const totalRaw = solidAdj + extraAdj;
  let effectiveSlotLevel = spec.spellLevel;
  if (totalRaw > 0) {
    // PF1e Round-10 (R10-07 #4): Wayang Spellhunter caps at <= 3rd-level spells (DEP p. 29);
    // 4th-9th level Shadow spells permit at most -1 from Magical Lineage.
    const effReducer = Math.min(reducer, maxTraitReducer);
    const adj = Math.max(0, totalRaw - effReducer);
    effectiveSlotLevel = spec.spellLevel + adj;
  }

  if (effectiveSlotLevel > 9) {
    legal = false;
    if (blockedReason === null) {
      blockedReason = `effective_slot_level_${effectiveSlotLevel}_exceeds_9_requires_reducer_or_rod`;
    }
  }

  return {
    effectiveSlotLevel,
    legal,
    blockedReason,
    rodApplied,
  };
}

/**
 * Returns effective spell slot level (+1 for Solid Shadows + any extra stacked metamagic unless rod/reducer).
 * Enforces PF1e metamagic rod tier maximum spell levels (`lesser <= 3`, `normal <= 6`, `greater <= 9`)
 * and remaining charge checks (`metamagicRodCharges` / `chargesRemaining > 0`).
 * When `strictRod: true` is passed and an illegal rod tier or depleted rod is supplied, throws `RangeError`.
 */
export function effectiveShadowSlotLevel(input: {
  readonly spellKey: ShadowSpellKey;
  readonly solidShadows?: boolean;
  readonly extraMetamagicAdjustment?: number;
  readonly metamagicReducer?: number;
  readonly metamagicRod?: boolean;
  readonly metamagicRodTier?: ShadowMetamagicRodTier | null;
  readonly metamagicRodCharges?: number;
  readonly chargesRemaining?: number;
  readonly strictRod?: boolean;
}): number {
  const res = resolveEffectiveShadowSlotLevel(input);
  if (input.strictRod && input.solidShadows && Boolean(input.metamagicRod) && !res.rodApplied) {
    throw new RangeError(res.blockedReason ?? "illegal_metamagic_rod");
  }
  return res.effectiveSlotLevel;
}

/**
 * Exact PF1e d20 Will disbelief save probability (nat 1 always fails, nat 20 always succeeds).
 */
export function disbeliefProbability(dc: number, targetWillMod: number): number {
  return clampNumber((21.0 - (dc - targetWillMod)) / 20.0, 0.05, 0.95);
}

function discreteCvarTail(
  outcomes: readonly (readonly [number, number])[],
  alpha = 0.1,
): number {
  if (alpha <= 0.0 || alpha > 1.0) {
    throw new Error(`alpha must be in (0, 1], got ${alpha}`);
  }
  const ordered = [...outcomes].sort((a, b) => a[1] - b[1]);
  let remaining = alpha;
  let weightedSum = 0.0;
  for (const [prob, val] of ordered) {
    if (prob <= 0.0) continue;
    const take = Math.min(remaining, prob);
    weightedSum += take * val;
    remaining -= take;
    if (remaining <= 1e-15) break;
  }
  return weightedSum / alpha;
}

export interface ShadowCastInput {
  readonly spellKey: ShadowSpellKey;
  readonly targetWillMod: number;
  readonly baseValue?: number;
  readonly casterStatMod?: number;
  readonly spellFocusBonus?: number;
  readonly solidShadows?: boolean;
  readonly extraDcBonus?: number;
  readonly dcOverride?: number;
  readonly secondarySaveFailProb?: number;
  readonly secondaryPartialMult?: number;
  readonly mimickedSpellLevel?: number;
  readonly extraMetamagicAdjustment?: number;
  readonly metamagicReducer?: number;
  readonly metamagicRod?: boolean;
  readonly metamagicRodTier?: ShadowMetamagicRodTier | null;
  readonly metamagicRodCharges?: number;
  readonly chargesRemaining?: number;
  /** CRB p. 341: Disbelieved nondamaging Shadow Evocation / Greater Shadow Evocation deals 0% effect. */
  readonly isDamaging?: boolean;
  /** CRB pp. 340-341: Objects automatically disbelieve shadow spells (`pDisbelieve = 1.0`). */
  readonly isObjectTarget?: boolean;
  /** CRB pp. 340-341: Shadow spells always allow Spell Resistance (`SR: yes`). */
  readonly targetSr?: number;
  readonly casterLevel?: number;
  readonly srPenetrationBonus?: number;
}

export interface ShadowCastResult {
  readonly spellKey: ShadowSpellKey;
  readonly spellName: string;
  readonly baseSpellLevel: number;
  readonly maxMimickedLevel: number;
  readonly mimickedSpellLevel: number | null;
  readonly effectiveSlotLevel: number;
  readonly requiresRodOrReducerAbove9th: boolean;
  readonly legal: boolean;
  readonly blockedReason: string | null;
  readonly solidShadows: boolean;
  readonly isDamaging: boolean;
  readonly isObjectTarget: boolean;
  readonly srApplies: true;
  readonly targetSr: number;
  readonly srPassProb: number;
  readonly baseReality: number;
  readonly effectiveReality: number;
  readonly disbelievedMultiplier: number;
  readonly dc: number;
  readonly targetWillMod: number;
  readonly pDisbelieve: number;
  readonly baseValue: number;
  readonly secondarySaveFailProb: number;
  readonly secondaryPartialMult: number;
  readonly expectedMultiplier: number;
  readonly expectedValue: number;
  readonly variance: number;
  readonly stdDev: number;
  readonly disbelievedFloorValue: number;
  readonly cvarTail10Pct: number;
  readonly breakEvenVersatilityFactor: number;
  readonly outcomes: readonly (readonly [number, number])[];
  readonly originalBookVerified: false;
}

/**
 * Computes exact analytical distribution of a Shadow Magic cast against a single target.
 * Matches `pf1e-algebraic-engine/engine/shadow_magic.py::evaluate_shadow_cast` to < 1e-9.
 */
export function evaluateShadowCast(input: ShadowCastInput): ShadowCastResult {
  const spec = getShadowSpell(input.spellKey);
  const solidShadows = Boolean(input.solidShadows);
  const isDamaging = input.isDamaging ?? true;
  const isObjectTarget = Boolean(input.isObjectTarget);
  const casterStatMod = input.casterStatMod ?? 6;
  const spellFocusBonus = input.spellFocusBonus ?? 0;
  const extraDcBonus = input.extraDcBonus ?? 0;
  const v = input.baseValue ?? 1.0;
  if (!Number.isFinite(v) || v < 0.0) {
    throw new RangeError(`baseValue must be finite and nonnegative, got ${v}`);
  }
  if (!Number.isFinite(input.targetWillMod)) {
    throw new RangeError(`targetWillMod must be finite, got ${input.targetWillMod}`);
  }
  const rawReducer = input.metamagicReducer ?? 0;
  if (!Number.isFinite(rawReducer) || rawReducer < 0) {
    throw new RangeError(`metamagicReducer must be finite and nonnegative, got ${rawReducer}`);
  }
  if (input.mimickedSpellLevel !== undefined && !Number.isFinite(input.mimickedSpellLevel)) {
    throw new RangeError(`mimickedSpellLevel must be finite, got ${input.mimickedSpellLevel}`);
  }
  const rawSecFail = input.secondarySaveFailProb ?? 1.0;
  const rawSecPart = input.secondaryPartialMult ?? 0.5;
  if (!Number.isFinite(rawSecFail)) {
    throw new RangeError(`secondarySaveFailProb must be finite, got ${rawSecFail}`);
  }
  if (!Number.isFinite(rawSecPart)) {
    throw new RangeError(`secondaryPartialMult must be finite, got ${rawSecPart}`);
  }
  const rawTargetSr = input.targetSr ?? 0;
  const rawCasterLevel = input.casterLevel ?? 10;
  const rawSrPen = input.srPenetrationBonus ?? 0;
  if (!Number.isFinite(rawTargetSr) || !Number.isFinite(rawCasterLevel) || !Number.isFinite(rawSrPen)) {
    throw new RangeError("targetSr, casterLevel, and srPenetrationBonus must be finite");
  }
  const pSecFail = clampNumber(rawSecFail, 0.0, 1.0);
  const secPart = clampNumber(rawSecPart, 0.0, 1.0);

  const dc = computeShadowDC({
    spellKey: input.spellKey,
    casterStatMod,
    spellFocusBonus,
    extraDcBonus,
    dcOverride: input.dcOverride,
  });
  // CRB pp. 340-341: Objects automatically disbelieve shadow spells (pDisbelieve = 1.0).
  const pDisbelieve = isObjectTarget
    ? 1.0
    : disbeliefProbability(dc, input.targetWillMod);
  const r = effectiveRealityFraction(input.spellKey, solidShadows);
  // CRB p. 341: Disbelieved nondamaging Shadow Evocation / Greater Shadow Evocation has 0% effect.
  const disbelievedMult =
    !isDamaging && (spec.key === "shadow_evocation" || spec.key === "greater_shadow_evocation")
      ? 0.0
      : r;
  // CRB pp. 340-341: Shadow spells always allow Spell Resistance (SR: yes), even when mimicking SR: no.
  const srApplies = true as const;
  const srVal = Math.max(0, Math.trunc(rawTargetSr));
  const srPassProb =
    srVal <= 0
      ? 1.0
      : clampNumber((21.0 + Math.trunc(rawCasterLevel) + Math.trunc(rawSrPen) - srVal) / 20.0, 0.0, 1.0);

  const reducer = Math.trunc(rawReducer);
  const slotInfo = resolveEffectiveShadowSlotLevel({
    spellKey: input.spellKey,
    solidShadows,
    extraMetamagicAdjustment: input.extraMetamagicAdjustment ?? 0,
    metamagicReducer: reducer,
    metamagicRod: input.metamagicRod ?? false,
    ...(input.metamagicRodTier !== undefined ? { metamagicRodTier: input.metamagicRodTier } : {}),
    ...(input.metamagicRodCharges !== undefined ? { metamagicRodCharges: input.metamagicRodCharges } : {}),
    ...(input.chargesRemaining !== undefined ? { chargesRemaining: input.chargesRemaining } : {}),
  });
  const slotLvl = slotInfo.effectiveSlotLevel;

  let legal = slotInfo.legal;
  let blockedReason = slotInfo.blockedReason;
  if (
    input.mimickedSpellLevel !== undefined &&
    (Math.trunc(input.mimickedSpellLevel) < 0 ||
      Math.trunc(input.mimickedSpellLevel) > spec.maxMimickedLevel)
  ) {
    legal = false;
    blockedReason = `mimicked_spell_level_${input.mimickedSpellLevel}_exceeds_cap_${spec.maxMimickedLevel}`;
  }

  let expectedMult: number;
  let expectedValue: number;
  let variance: number;
  let stdDev: number;
  let disbelievedFloorValue: number;
  let cvarTail10Pct: number;
  let outcomes: Array<readonly [number, number]>;

  // Any illegal shadow cast (slotLvl > 9, reducerExceeded, invalid/depleted rod, or mimicked level cap)
  // produces strictly 0 EV and 0 disbelieved floor (matching engine/shadow_magic.py Round-10 hardening).
  if (!legal) {
    expectedMult = 0.0;
    expectedValue = 0.0;
    variance = 0.0;
    stdDev = 0.0;
    disbelievedFloorValue = 0.0;
    cvarTail10Pct = 0.0;
    outcomes = [[1.0, 0.0]];
  } else if (Math.abs(pSecFail - 1.0) < 1e-12 && srPassProb >= 1.0 - 1e-12) {
    expectedMult = 1.0 - pDisbelieve + pDisbelieve * disbelievedMult;
    expectedValue = expectedMult * v;
    variance = pDisbelieve * (1.0 - pDisbelieve) * ((1.0 - disbelievedMult) * v) ** 2;
    stdDev = Math.sqrt(Math.max(0.0, variance));
    disbelievedFloorValue = disbelievedMult * v;
    if (pDisbelieve >= 0.1) {
      cvarTail10Pct = disbelievedMult * v;
    } else {
      cvarTail10Pct = (pDisbelieve * disbelievedMult * v + (0.1 - pDisbelieve) * v) / 0.1;
    }
    outcomes = [
      [1.0 - pDisbelieve, v],
      [pDisbelieve, disbelievedMult * v],
    ];
  } else {
    const baseOutcomes: Array<readonly [number, number]> =
      Math.abs(pSecFail - 1.0) < 1e-12
        ? [
          [1.0 - pDisbelieve, v],
          [pDisbelieve, disbelievedMult * v],
        ]
        : [
          [(1.0 - pDisbelieve) * pSecFail, v],
          [(1.0 - pDisbelieve) * (1.0 - pSecFail), secPart * v],
          [pDisbelieve * pSecFail, disbelievedMult * v],
          [pDisbelieve * (1.0 - pSecFail), disbelievedMult * secPart * v],
        ];
    if (srPassProb < 1.0 - 1e-12) {
      outcomes = [
        [1.0 - srPassProb, 0.0],
        ...baseOutcomes.map(([p, val]): readonly [number, number] => [srPassProb * p, val]),
      ];
    } else {
      outcomes = baseOutcomes;
    }
    expectedValue = outcomes.reduce((acc, [p, val]) => acc + p * val, 0.0);
    expectedMult = v !== 0.0 ? expectedValue / v : 0.0;
    variance = outcomes.reduce((acc, [p, val]) => acc + p * (val - expectedValue) ** 2, 0.0);
    stdDev = Math.sqrt(Math.max(0.0, variance));
    let minPositiveVal = Number.POSITIVE_INFINITY;
    for (const [p, val] of outcomes) {
      if (p > 0.0 && val < minPositiveVal) {
        minPositiveVal = val;
      }
    }
    disbelievedFloorValue = Number.isFinite(minPositiveVal) ? minPositiveVal : 0.0;
    cvarTail10Pct = discreteCvarTail(outcomes, 0.1);
  }

  const breakEvenVersatilityFactor =
    expectedMult > 0.0 ? 1.0 / expectedMult : Number.POSITIVE_INFINITY;

  return {
    spellKey: spec.key,
    spellName: spec.name,
    baseSpellLevel: spec.spellLevel,
    maxMimickedLevel: spec.maxMimickedLevel,
    mimickedSpellLevel: input.mimickedSpellLevel ?? null,
    effectiveSlotLevel: slotLvl,
    requiresRodOrReducerAbove9th: slotLvl > 9,
    legal,
    blockedReason,
    solidShadows,
    isDamaging,
    isObjectTarget,
    srApplies,
    targetSr: srVal,
    srPassProb,
    baseReality: spec.baseReality,
    effectiveReality: r,
    disbelievedMultiplier: disbelievedMult,
    dc,
    targetWillMod: input.targetWillMod,
    pDisbelieve,
    baseValue: v,
    secondarySaveFailProb: pSecFail,
    secondaryPartialMult: secPart,
    expectedMultiplier: expectedMult,
    expectedValue,
    variance,
    stdDev,
    disbelievedFloorValue,
    cvarTail10Pct,
    breakEvenVersatilityFactor,
    outcomes,
    originalBookVerified: false,
  };
}

export interface ShadowToolboxInput extends ShadowCastInput {
  readonly kTools?: number;
  readonly pSingle?: number;
  readonly perToolProbs?: readonly number[];
}

export interface ShadowToolboxResult {
  readonly spellKey: ShadowSpellKey;
  readonly legal: boolean;
  readonly blockedReason: string | null;
  readonly solidShadows: boolean;
  readonly isDamaging: boolean;
  readonly isObjectTarget: boolean;
  readonly srApplies: true;
  readonly targetSr: number;
  readonly srPassProb: number;
  readonly disbelievedMultiplier: number;
  readonly kTools: number;
  readonly pSingleReference: number;
  readonly pApplicableToolbox: number;
  readonly expectedMultiplier: number;
  readonly shadowPerCastEv: number;
  readonly toolboxExpectedValue: number;
  readonly singleRealSpellEv: number;
  readonly versatilityNetLift: number;
  readonly toolboxVsSingleRatio: number;
  readonly breakEvenVersatilityFactor: number;
  readonly breakEvenPApplicable: number;
  readonly breakEvenKTools: number | null;
  readonly originalBookVerified: false;
}

/**
 * Exact port of `pf1e-algebraic-engine/engine/shadow_magic.py::toolbox_expected_value`.
 */
export function evaluateShadowToolbox(input: ShadowToolboxInput): ShadowToolboxResult {
  const castRes = evaluateShadowCast(input);
  const v = input.baseValue ?? 1.0;

  let probs: number[];
  let kEff: number;
  let pSingleRef: number;

  if (input.perToolProbs !== undefined) {
    for (const p of input.perToolProbs) {
      if (!Number.isFinite(p)) {
        throw new RangeError(`perToolProbs entries must be finite, got ${p}`);
      }
    }
    probs = input.perToolProbs.map((p) => clampNumber(p, 0.0, 1.0));
    kEff = probs.length;
    pSingleRef = probs.length > 0 ? Math.max(...probs) : 0.0;
  } else {
    const kTools = input.kTools ?? 6;
    if (!Number.isFinite(kTools) || !Number.isInteger(kTools) || kTools < 1) {
      throw new RangeError(`kTools must be a finite integer >= 1, got ${kTools}`);
    }
    const rawPSingle = input.pSingle ?? 0.12;
    if (!Number.isFinite(rawPSingle)) {
      throw new RangeError(`pSingle must be finite, got ${rawPSingle}`);
    }
    const pS = clampNumber(rawPSingle, 0.0, 1.0);
    probs = Array.from({ length: kTools }, () => pS);
    kEff = kTools;
    pSingleRef = pS;
  }

  let pNone = 1.0;
  for (const p of probs) {
    pNone *= 1.0 - p;
  }
  const pApplicableToolbox = 1.0 - pNone;

  const shadowToolboxEv = pApplicableToolbox * castRes.expectedValue;
  const singleRealSpellEv = pSingleRef * v;
  const versatilityLift = shadowToolboxEv - singleRealSpellEv;
  const versatilityRatio =
    singleRealSpellEv > 0.0 ? shadowToolboxEv / singleRealSpellEv : Number.POSITIVE_INFINITY;

  const expMult = castRes.expectedMultiplier;
  const breakEvenPApplicable =
    expMult > 0.0 ? pSingleRef / expMult : Number.POSITIVE_INFINITY;

  let breakEvenK: number | null;
  if (pSingleRef > 0.0 && pSingleRef < 1.0 && breakEvenPApplicable < 1.0) {
    if (breakEvenPApplicable <= pSingleRef) {
      breakEvenK = 1;
    } else {
      breakEvenK = Math.ceil(
        Math.log(1.0 - breakEvenPApplicable) / Math.log(1.0 - pSingleRef),
      );
    }
  } else if (breakEvenPApplicable >= 1.0) {
    breakEvenK = null;
  } else {
    breakEvenK = 1;
  }

  return {
    spellKey: input.spellKey,
    legal: castRes.legal,
    blockedReason: castRes.blockedReason,
    solidShadows: Boolean(input.solidShadows),
    isDamaging: castRes.isDamaging,
    isObjectTarget: castRes.isObjectTarget,
    srApplies: true,
    targetSr: castRes.targetSr,
    srPassProb: castRes.srPassProb,
    disbelievedMultiplier: castRes.disbelievedMultiplier,
    kTools: kEff,
    pSingleReference: pSingleRef,
    pApplicableToolbox,
    expectedMultiplier: expMult,
    shadowPerCastEv: castRes.expectedValue,
    toolboxExpectedValue: shadowToolboxEv,
    singleRealSpellEv,
    versatilityNetLift: versatilityLift,
    toolboxVsSingleRatio: versatilityRatio,
    breakEvenVersatilityFactor: castRes.breakEvenVersatilityFactor,
    breakEvenPApplicable,
    breakEvenKTools: breakEvenK,
    originalBookVerified: false,
  };
}

/**
 * OO facade over the pure PF1e Shadow Magic disbelief & expected reality engine.
 */
export class ShadowDisbeliefResolver {
  static readonly SPELLS = SHADOW_SPELLS;
  static getSpell = getShadowSpell;
  static computeDC = computeShadowDC;
  static effectiveReality = effectiveRealityFraction;
  static resolveEffectiveSlotLevel = resolveEffectiveShadowSlotLevel;
  static effectiveSlotLevel = effectiveShadowSlotLevel;
  static disbeliefProbability = disbeliefProbability;
  static evaluateCast = evaluateShadowCast;
  static evaluateToolbox = evaluateShadowToolbox;

  evaluateCast(input: ShadowCastInput): ShadowCastResult {
    return evaluateShadowCast(input);
  }

  evaluateToolbox(input: ShadowToolboxInput): ShadowToolboxResult {
    return evaluateShadowToolbox(input);
  }
}
