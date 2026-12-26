/**
 * Epoch-Tagged Propagator / TMS Belief Board & Value-of-Information Engine (`BeliefBoardV2`).
 *
 * Exact pure-TypeScript port of `engine/belief.py` from `pf1e-algebraic-engine`.
 * CRITICAL ZERO-LEAK INVARIANT:
 * - Under `"blind"` mode (or before Knowledge checks unlock specific facts), the AI NEVER reads
 *   hidden fields of `target.spec`. Round-1 priors derive strictly from `VisibleAppearance`
 *   plus observed `TacticalCombatEvent`s.
 * - Supports full JSON serialization/deserialization for persistence inside Foundry
 *   `combat.flags["pf1-next"].tacticalBeliefs`.
 *
 * Pure TypeScript only — zero Foundry globals, zero DOM dependencies.
 */

import {
  ENERGY_TYPES,
  PHYSICAL_TYPES,
  TYPE_KNOWLEDGE_SKILL,
  cloneTacticalUnit,
  isUnitAlive,
  type BeliefBoardMode,
  type TacticalAction,
  type TacticalAoESpec,
  type TacticalAttackSpec,
  type TacticalCombatEvent,
  type TacticalCreatureSpec,
  type TacticalUnit,
  type TacticalVisibleAppearance,
} from "./types";

function clip(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

/* -------------------------------------------------------------------------- */
/*  1. Epoch-Tagged Propagator / TMS Interval Cell                            */
/* -------------------------------------------------------------------------- */

export interface SerializedEpochIntervalCell {
  readonly name: string;
  readonly lo: number;
  readonly hi: number;
  readonly priorLo: number;
  readonly priorHi: number;
  readonly priorSource: string;
  readonly epoch: number;
  readonly knownExact: number | null;
  readonly hardLo: number | null;
  readonly hardHi: number | null;
  readonly retractionCount: number;
  readonly epochTransitions: number;
}

export class EpochIntervalCell {
  name: string;
  lo: number;
  hi: number;
  priorLo: number;
  priorHi: number;
  priorSource: string;
  epoch: number;
  knownExact: number | null;
  hardLo: number | null;
  hardHi: number | null;
  retractionCount: number;
  epochTransitions: number;

  constructor(params: {
    name: string;
    lo: number;
    hi: number;
    priorLo: number;
    priorHi: number;
    priorSource: string;
    epoch?: number;
    knownExact?: number | null;
    hardLo?: number | null;
    hardHi?: number | null;
    retractionCount?: number;
    epochTransitions?: number;
  }) {
    this.name = params.name;
    this.lo = Math.min(params.lo, params.hi);
    this.hi = Math.max(params.lo, params.hi);
    this.priorLo = params.priorLo;
    this.priorHi = params.priorHi;
    this.priorSource = params.priorSource;
    this.epoch = params.epoch ?? 0;
    this.knownExact = params.knownExact ?? null;
    this.hardLo = params.hardLo ?? null;
    this.hardHi = params.hardHi ?? null;
    this.retractionCount = params.retractionCount ?? 0;
    this.epochTransitions = params.epochTransitions ?? 0;
  }

  private floorVal(): number {
    return this.name.toLowerCase() === "sr" ? 0 : 5;
  }

  pointEstimate(): number {
    if (this.knownExact !== null) return this.knownExact;
    return 0.5 * (this.lo + this.hi);
  }

  uncertaintyWidth(): number {
    if (this.knownExact !== null) return 0;
    return Math.max(0, this.hi - this.lo);
  }

  setExact(val: number, source = "knowledge"): void {
    const ival = Math.trunc(val);
    this.knownExact = ival;
    this.lo = ival;
    this.hi = ival;
    this.hardLo = ival;
    this.hardHi = ival;
    if (source) this.priorSource = source;
  }

  startNewEpoch(reason: string, deltaHint = 0): string {
    const prevEpoch = this.epoch;
    this.epoch += 1;
    this.epochTransitions += 1;
    this.knownExact = null;
    this.hardLo = null;
    this.hardHi = null;

    const floor = this.floorVal();
    if (deltaHint > 0) {
      let newLo = Math.max(this.lo, this.lo + deltaHint - 1);
      const newHi = Math.min(45, this.hi + deltaHint + 2);
      if (newLo > newHi) newLo = newHi;
      this.lo = newLo;
      this.hi = newHi;
    } else if (deltaHint < 0) {
      const newLo = Math.max(floor, this.lo + deltaHint - 2);
      const newHi = Math.max(newLo, this.hi);
      this.lo = newLo;
      this.hi = newHi;
    } else {
      const newLo = Math.max(floor, this.lo - 2);
      const newHi = Math.max(newLo, Math.min(45, this.hi + 6));
      this.lo = newLo;
      this.hi = newHi;
    }

    return `${this.name}: Epoch ${prevEpoch}->${this.epoch} (${reason}) -> [${this.lo}, ${this.hi}]`;
  }

  observeRoll(
    rollTotal: number,
    hit: boolean,
    isNat1 = false,
    isNat20 = false,
  ): string | null {
    if (isNat1 || isNat20) return null;
    const floor = this.floorVal();

    if (hit) {
      if (this.hardLo !== null && rollTotal < this.hardLo) {
        const msg = this.startNewEpoch("hard_hit_below_prev_miss", rollTotal - this.hardLo);
        this.hardHi = rollTotal;
        this.hi = Math.min(this.hi, rollTotal);
        this.lo = Math.min(this.lo, rollTotal);
        return `${msg} [hit ${rollTotal}]`;
      }

      this.hardHi = this.hardHi === null ? rollTotal : Math.min(this.hardHi, rollTotal);

      if (rollTotal < this.lo) {
        const oldLo = this.lo;
        const oldHi = this.hi;
        this.retractionCount += 1;
        this.lo = Math.min(rollTotal, Math.max(floor, rollTotal - 3));
        this.hi = rollTotal;
        this.knownExact = null;
        return `${this.name}: Soft prior retracted (hit ${rollTotal} < ${oldLo}) [${oldLo}, ${oldHi}] -> [${this.lo}, ${this.hi}]`;
      }

      this.hi = Math.min(this.hi, rollTotal);
      if (this.lo === this.hi) this.knownExact = this.lo;
      return null;
    }

    const lb = rollTotal + 1;
    if (this.hardHi !== null && lb > this.hardHi) {
      const msg = this.startNewEpoch("hard_miss_above_prev_hit", lb - this.hardHi);
      this.hardLo = lb;
      this.lo = Math.max(this.lo, lb);
      this.hi = Math.max(this.lo, Math.min(45, Math.max(this.hi, lb + 4)));
      return `${msg} [miss ${rollTotal}]`;
    }

    this.hardLo = this.hardLo === null ? lb : Math.max(this.hardLo, lb);

    if (lb > this.hi) {
      const oldLo = this.lo;
      const oldHi = this.hi;
      this.retractionCount += 1;
      this.lo = lb;
      this.hi = Math.max(lb, Math.min(45, lb + 4));
      this.knownExact = null;
      return `${this.name}: Soft prior retracted (miss ${rollTotal} -> >= ${lb} > ${oldHi}) [${oldLo}, ${oldHi}] -> [${this.lo}, ${this.hi}]`;
    }

    this.lo = Math.max(this.lo, lb);
    if (this.lo === this.hi) this.knownExact = this.lo;
    return null;
  }

  copy(): EpochIntervalCell {
    return new EpochIntervalCell(this.toJSON());
  }

  toJSON(): SerializedEpochIntervalCell {
    return {
      name: this.name,
      lo: this.lo,
      hi: this.hi,
      priorLo: this.priorLo,
      priorHi: this.priorHi,
      priorSource: this.priorSource,
      epoch: this.epoch,
      knownExact: this.knownExact,
      hardLo: this.hardLo,
      hardHi: this.hardHi,
      retractionCount: this.retractionCount,
      epochTransitions: this.epochTransitions,
    };
  }
}

/* -------------------------------------------------------------------------- */
/*  2. Discrete 19-Point Bayesian Save Posterior Cell                         */
/* -------------------------------------------------------------------------- */

const SAVE_VALS = Array.from({ length: 19 }, (_, idx) => idx - 2); // [-2 .. +16]

export interface SerializedSavePosteriorCell {
  readonly priorMean: number;
  readonly priorStd: number;
  readonly probs: readonly number[];
}

export class SavePosteriorCell {
  readonly priorMean: number;
  readonly priorStd: number;
  probs: Float64Array;

  constructor(priorMean: number, priorStd = 3.0, initialProbs?: readonly number[]) {
    this.priorMean = priorMean;
    this.priorStd = Math.max(0.5, priorStd);
    this.probs = new Float64Array(SAVE_VALS.length);

    if (initialProbs && initialProbs.length === SAVE_VALS.length) {
      for (let i = 0; i < SAVE_VALS.length; i += 1) {
        this.probs[i] = initialProbs[i] ?? 0;
      }
      return;
    }

    let maxLogit = -Infinity;
    const logits = new Float64Array(SAVE_VALS.length);
    for (let i = 0; i < SAVE_VALS.length; i += 1) {
      const z = (SAVE_VALS[i]! - this.priorMean) / this.priorStd;
      const lg = -0.5 * z * z;
      logits[i] = lg;
      if (lg > maxLogit) maxLogit = lg;
    }
    let sum = 0;
    for (let i = 0; i < SAVE_VALS.length; i += 1) {
      const p = Math.exp(logits[i]! - maxLogit);
      this.probs[i] = p;
      sum += p;
    }
    for (let i = 0; i < SAVE_VALS.length; i += 1) {
      this.probs[i] = this.probs[i]! / sum;
    }
  }

  setExact(val: number): void {
    const clipped = Math.trunc(clip(val, -2, 16));
    this.probs.fill(0);
    this.probs[clipped + 2] = 1.0;
  }

  widenOnEpoch(shift = 0.0): void {
    const n = SAVE_VALS.length;
    const sigma = Math.abs(shift) > 1e-6 ? 1.5 : 1.8;
    const shifted = new Float64Array(n);

    for (let j = 0; j < n; j += 1) {
      let colSum = 0;
      const col = new Float64Array(n);
      const center = SAVE_VALS[j]! + shift;
      for (let i = 0; i < n; i += 1) {
        const d = (SAVE_VALS[i]! - center) / sigma;
        const k = Math.exp(-0.5 * d * d);
        col[i] = k;
        colSum += k;
      }
      const pj = this.probs[j]!;
      for (let i = 0; i < n; i += 1) {
        shifted[i] = shifted[i]! + (col[i]! / colSum) * pj;
      }
    }

    const uniform = 1.0 / n;
    let total = 0;
    for (let i = 0; i < n; i += 1) {
      const val = 0.85 * shifted[i]! + 0.15 * uniform;
      this.probs[i] = val;
      total += val;
    }
    for (let i = 0; i < n; i += 1) {
      this.probs[i] = this.probs[i]! / total;
    }
  }

  observeSave(dc: number, passed: boolean, isNat1 = false, isNat20 = false): void {
    if (isNat1 || isNat20) return;
    const n = SAVE_VALS.length;
    const post = new Float64Array(n);
    const lik = new Float64Array(n);
    let postSum = 0;
    let likSum = 0;
    for (let i = 0; i < n; i += 1) {
      const pPass = clip((21.0 - (dc - SAVE_VALS[i]!)) / 20.0, 0.05, 0.95);
      const l = passed ? pPass : 1.0 - pPass;
      lik[i] = l;
      likSum += l;
      const p = this.probs[i]! * l;
      post[i] = p;
      postSum += p;
    }
    if (postSum > 1e-12) {
      for (let i = 0; i < n; i += 1) this.probs[i] = post[i]! / postSum;
    } else {
      for (let i = 0; i < n; i += 1) this.probs[i] = lik[i]! / likSum;
    }
  }

  mean(): number {
    let m = 0;
    for (let i = 0; i < SAVE_VALS.length; i += 1) {
      m += SAVE_VALS[i]! * this.probs[i]!;
    }
    return m;
  }

  passProb(dc: number): number {
    let prob = 0;
    for (let i = 0; i < SAVE_VALS.length; i += 1) {
      const pPass = clip((21.0 - (dc - SAVE_VALS[i]!)) / 20.0, 0.05, 0.95);
      prob += pPass * this.probs[i]!;
    }
    return prob;
  }

  copy(): SavePosteriorCell {
    return new SavePosteriorCell(this.priorMean, this.priorStd, Array.from(this.probs));
  }

  toJSON(): SerializedSavePosteriorCell {
    return {
      priorMean: this.priorMean,
      priorStd: this.priorStd,
      probs: Array.from(this.probs),
    };
  }
}

/* -------------------------------------------------------------------------- */
/*  3. Visual Priors (Strictly from VisibleAppearance — Zero Leak)            */
/* -------------------------------------------------------------------------- */

const SR_SUSPECT_SILHOUETTES: ReadonlySet<string> = new Set([
  "outsider",
  "dragon",
  "aberration",
  "fey",
]);

const SIZE_REACH: Readonly<Record<string, number>> = Object.freeze({
  Fine: 1,
  Diminutive: 1,
  Tiny: 1,
  Small: 1,
  Medium: 1,
  Large: 2,
  Huge: 3,
  Gargantuan: 4,
  Colossal: 4,
});

const SIZE_HP_MULT: Readonly<Record<string, number>> = Object.freeze({
  Fine: 0.55,
  Diminutive: 0.6,
  Tiny: 0.65,
  Small: 0.85,
  Medium: 1.0,
  Large: 1.45,
  Huge: 2.0,
  Gargantuan: 2.6,
  Colossal: 3.0,
});

const SIZE_TOUCH_SHIFT: Readonly<Record<string, number>> = Object.freeze({
  Fine: 2,
  Diminutive: 2,
  Tiny: 2,
  Small: 1,
  Medium: 0,
  Large: -1,
  Huge: -2,
  Gargantuan: -3,
  Colossal: -3,
});

export interface VisualPriors {
  readonly acLo: number;
  readonly acHi: number;
  readonly touchLo: number;
  readonly touchHi: number;
  readonly srLo: number;
  readonly srHi: number;
  readonly srSuspected: boolean;
  readonly fortMean: number;
  readonly refMean: number;
  readonly willMean: number;
  readonly hpEst: number;
  readonly reachSq: number;
  readonly estFlySq: number;
  readonly estLandSq: number;
  readonly inferredCaster: boolean;
  readonly meleeAttacks: number;
  readonly meleeAtk: number;
  readonly meleeDmg: number;
  readonly meleeDmgType: string;
  readonly rangedAtk: number | null;
  readonly rangedDmg: number | null;
  readonly rangedRangeSq: number;
  readonly rangedDmgType: string;
  readonly rangedIsSpell: boolean;
  readonly priorSource: string;
}

export function visualPriorsFromAppearance(app: TacticalVisibleAppearance): VisualPriors {
  const armor = app.armorClassVisual.toLowerCase().trim();
  const weapon = app.weaponVisual.toLowerCase().trim();
  const sil = app.ctypeSilhouette.toLowerCase().trim();
  const size = app.size;

  let acLo = 12;
  let acHi = 17;
  let touchLo = 11;
  let touchHi = 15;
  let fortM = 5.0;
  let refM = 4.5;
  let willM = 4.0;
  let hpBase = 45.0;
  let inferredCaster = false;

  if (armor === "heavy_armor") {
    acLo = 17; acHi = 23; touchLo = 9; touchHi = 13;
    fortM = 7.0; refM = 2.0; willM = 4.0; hpBase = 55.0;
  } else if (armor === "light_armor") {
    acLo = 14; acHi = 19; touchLo = 12; touchHi = 16;
    fortM = 4.5; refM = 6.5; willM = 3.5; hpBase = 42.0;
  } else if (armor === "robes") {
    acLo = 11; acHi = 15; touchLo = 11; touchHi = 15;
    fortM = 3.0; refM = 4.0; willM = 7.0; hpBase = 34.0;
    inferredCaster = true;
  } else if (armor === "natural_scales") {
    acLo = 16; acHi = 22; touchLo = 9; touchHi = 13;
    fortM = 7.0; refM = 4.5; willM = 5.0; hpBase = 60.0;
  } else if (armor === "amorphous") {
    acLo = 7; acHi = 13; touchLo = 7; touchHi = 12;
    fortM = 5.0; refM = 1.0; willM = 1.5; hpBase = 52.0;
  } else if (armor === "incorporeal") {
    acLo = 13; acHi = 18; touchLo = 13; touchHi = 18;
    fortM = 3.0; refM = 6.0; willM = 6.5; hpBase = 40.0;
  }

  const srSuspected = SR_SUSPECT_SILHOUETTES.has(sil);
  const srLo = 0;
  const srHi = srSuspected ? 18 : 0;

  if (sil === "dragon") {
    fortM = Math.max(fortM, 7.5);
    refM = Math.max(refM, 6.0);
    willM = Math.max(willM, 7.0);
    hpBase = Math.max(hpBase, 72.0);
  } else if (sil === "outsider") {
    fortM = Math.max(fortM, 6.5);
    refM = Math.max(refM, 6.0);
    willM = Math.max(willM, 6.5);
  } else if (sil === "ooze") {
    fortM = Math.max(fortM, 5.5);
    refM = Math.min(refM, 1.0);
    willM = Math.min(willM, 1.5);
  } else if (sil === "undead") {
    fortM = Math.min(fortM, 3.5);
    willM = Math.max(willM, 6.5);
  } else if (sil === "construct") {
    fortM = Math.min(fortM, 3.0);
    refM = Math.min(refM, 2.5);
    willM = Math.min(willM, 2.5);
    hpBase += 10.0;
  } else if (sil === "aberration") {
    willM = Math.max(willM, 6.5);
  } else if (sil === "fey") {
    fortM = Math.min(fortM, 3.0);
    refM = Math.max(refM, 7.0);
    willM = Math.max(willM, 6.5);
    hpBase = Math.min(hpBase, 38.0);
  } else if (sil === "beast" || sil === "animal" || sil === "magical beast") {
    fortM = Math.max(fortM, 6.5);
    refM = Math.max(refM, 5.5);
    willM = Math.min(willM, 3.0);
  }

  let reachSq = SIZE_REACH[size] ?? 1;
  const hpEst = round1(hpBase * (SIZE_HP_MULT[size] ?? 1.0));
  const tShift = SIZE_TOUCH_SHIFT[size] ?? 0;
  touchLo = Math.max(5, touchLo + tShift);
  touchHi = Math.max(touchLo, touchHi + tShift);

  let meleeAttacks = 1;
  let meleeAtk = 6;
  let meleeDmg = 7.0;
  let meleeDmgType = "bludgeoning";
  let rangedAtk: number | null = null;
  let rangedDmg: number | null = null;
  let rangedRangeSq = 0;
  let rangedDmgType = "piercing";
  let rangedIsSpell = false;

  if (weapon === "two_handed_melee") {
    meleeAttacks = 1; meleeAtk = 10; meleeDmg = 15.0; meleeDmgType = "slashing";
  } else if (weapon === "shield_melee") {
    meleeAttacks = 1; meleeAtk = 9; meleeDmg = 11.0; meleeDmgType = "slashing";
    acLo = Math.min(45, acLo + 2);
    acHi = Math.min(45, acHi + 2);
  } else if (weapon === "dual_light") {
    meleeAttacks = 2; meleeAtk = 8; meleeDmg = 7.5; meleeDmgType = "piercing";
  } else if (weapon === "bow_ranged") {
    meleeAttacks = 1; meleeAtk = 6; meleeDmg = 6.0; meleeDmgType = "piercing";
    rangedAtk = 9; rangedDmg = 10.0; rangedRangeSq = 10; rangedDmgType = "piercing";
  } else if (weapon === "staff_focus") {
    inferredCaster = true;
    meleeAttacks = 1; meleeAtk = 4; meleeDmg = 5.0; meleeDmgType = "bludgeoning";
    rangedAtk = 7; rangedDmg = 14.0; rangedRangeSq = 10; rangedDmgType = "force";
    rangedIsSpell = true;
  } else if (weapon === "natural_claws") {
    meleeDmgType = "slashing";
    if (size === "Large") {
      meleeAttacks = 2; meleeAtk = 10; meleeDmg = 11.0;
    } else if (size === "Huge" || size === "Gargantuan" || size === "Colossal") {
      meleeAttacks = 2; meleeAtk = 13; meleeDmg = 16.0;
    } else if (size === "Small" || size === "Tiny" || size === "Diminutive" || size === "Fine") {
      meleeAttacks = 1; meleeAtk = 6; meleeDmg = 5.0;
    } else {
      meleeAttacks = 2; meleeAtk = 7; meleeDmg = 8.0;
    }
  } else if (weapon === "tentacles") {
    meleeAttacks = 2; meleeAtk = 8; meleeDmg = 9.0; meleeDmgType = "bludgeoning";
    reachSq = Math.max(reachSq, 2);
  }

  const estFlySq = app.hasVisibleWings ? 10 : 0;
  let estLandSq = 6;
  if (armor === "amorphous" || armor === "heavy_armor" || size === "Small" || size === "Tiny" || size === "Diminutive" || size === "Fine") {
    estLandSq = 4;
  } else if ((size === "Large" || size === "Huge" || size === "Gargantuan" || size === "Colossal") && weapon === "natural_claws") {
    estLandSq = 8;
  }

  return {
    acLo,
    acHi,
    touchLo,
    touchHi,
    srLo,
    srHi,
    srSuspected,
    fortMean: fortM,
    refMean: refM,
    willMean: willM,
    hpEst,
    reachSq,
    estFlySq,
    estLandSq,
    inferredCaster,
    meleeAttacks,
    meleeAtk,
    meleeDmg,
    meleeDmgType,
    rangedAtk,
    rangedDmg,
    rangedRangeSq,
    rangedDmgType,
    rangedIsSpell,
    priorSource: `visual:${armor}+${weapon}+${sil}`,
  };
}

/* -------------------------------------------------------------------------- */
/*  4. Per-Target UnitBeliefV2                                                */
/* -------------------------------------------------------------------------- */

export interface UnitBeliefV2 {
  readonly uid: number;
  readonly team: 0 | 1;
  readonly name: string;
  readonly appearance: TacticalVisibleAppearance;
  ac: EpochIntervalCell;
  touchAc: EpochIntervalCell;
  sr: EpochIntervalCell;
  fort: SavePosteriorCell;
  ref: SavePosteriorCell;
  will: SavePosteriorCell;
  hpEst: number;
  hpExact: number | null;
  dmgTaken: number;
  srSuspected: boolean;
  srObserved: boolean;
  energyImmune: Record<string, boolean | null>;
  energyResist: Record<string, number>;
  drEst: number;
  drKnown: boolean;
  knownDrBypass: Set<string>;
  failedDrMaterials: Set<string>;
  spellImmune: boolean | null;
  precisionImmune: boolean | null;
  mindImmune: boolean | null;
  regenActive: boolean;
  regenAmountEst: number;
  knownRegenSuppress: Set<string>;
  testedRegenTypes: Set<string>;
  inferredCaster: boolean;
  inferredDivine: boolean;
  observedFly: boolean;
  observedReachSq: number;
  observedMeleeAtk: number | null;
  observedMeleeDpr: number | null;
  observedRangedAtk: number | null;
  observedRangedDpr: number | null;
  observedAoeDmg: number | null;
  observedAoeType: string | null;
  knowledgeFactsUnlocked: number;
  priorMeleeAttacks: number;
  priorMeleeAtk: number;
  priorMeleeDmg: number;
  priorMeleeDmgType: string;
  priorRangedAtk: number | null;
  priorRangedDmg: number | null;
  priorRangedRangeSq: number;
  priorRangedDmgType: string;
  priorRangedIsSpell: boolean;
  priorFlySq: number;
  priorLandSq: number;
  observedAoeDc: number | null;
  observedAoeShape: "burst" | "line" | "cone";
  observedAoeRadiusSq: number;
  observedAoeRangeSq: number;
  knownAoes: readonly TacticalAoESpec[];
  observedConcealment: number;
  lastDmgRound: number;
  recentDmgTypesThisRound: Set<string>;
  lastKnownPos: [number, number] | null;
  lastKnownZ: number;
  posUncertaintyRadius: number;
  believedHidden: boolean;
  observedDamageDealt: number;
  observedBuffs: Set<string>;
  observedKills: number;
  knownSpecOverride: TacticalCreatureSpec | null;
}

export function expectedRemHp(b: UnitBeliefV2): number {
  const base = b.hpExact !== null ? b.hpExact : b.hpEst;
  return Math.max(1.0, base - b.dmgTaken);
}

/* -------------------------------------------------------------------------- */
/*  5. BeliefBoardV2                                                          */
/* -------------------------------------------------------------------------- */

const REACH_RE = /reach\s*[:= ]\s*(\d+)/;
const COORD_RE = /^(\d+),(\d+)(?:,(\d+))?/;

export interface SerializedBeliefBoardV2 {
  readonly team: 0 | 1;
  readonly mode: BeliefBoardMode;
  readonly tmsLog: readonly string[];
  readonly totalRetractions: number;
  readonly totalEpochTransitions: number;
  readonly beliefs: readonly Record<string, unknown>[];
}

export class BeliefBoardV2 {
  readonly team: 0 | 1;
  readonly mode: BeliefBoardMode;
  readonly beliefs: Map<number, UnitBeliefV2> = new Map();
  readonly tmsLog: string[] = [];
  totalRetractions = 0;
  totalEpochTransitions = 0;

  constructor(team: 0 | 1, mode: BeliefBoardMode = "realistic") {
    this.team = team;
    this.mode = mode;
  }

  initializeEncounter(
    allies: readonly TacticalUnit[],
    enemies: readonly TacticalUnit[],
    rng: () => number = Math.random,
  ): void {
    for (const e of enemies) {
      const app = e.spec.appearance;
      const priors = visualPriorsFromAppearance(app);
      const energyImmune: Record<string, boolean | null> = {};
      const energyResist: Record<string, number> = {};
      for (const et of ENERGY_TYPES) {
        energyImmune[et] = null;
        energyResist[et] = 0;
      }

      const b: UnitBeliefV2 = {
        uid: e.uid,
        team: e.team,
        name: e.spec.name || `Unit#${e.uid}`,
        appearance: app,
        ac: new EpochIntervalCell({
          name: "AC",
          lo: priors.acLo,
          hi: priors.acHi,
          priorLo: priors.acLo,
          priorHi: priors.acHi,
          priorSource: priors.priorSource,
        }),
        touchAc: new EpochIntervalCell({
          name: "TouchAC",
          lo: priors.touchLo,
          hi: priors.touchHi,
          priorLo: priors.touchLo,
          priorHi: priors.touchHi,
          priorSource: priors.priorSource,
        }),
        sr: new EpochIntervalCell({
          name: "SR",
          lo: priors.srLo,
          hi: priors.srHi,
          priorLo: priors.srLo,
          priorHi: priors.srHi,
          priorSource: `visual:${app.ctypeSilhouette}`,
        }),
        fort: new SavePosteriorCell(priors.fortMean, 3.0),
        ref: new SavePosteriorCell(priors.refMean, 3.0),
        will: new SavePosteriorCell(priors.willMean, 3.0),
        hpEst: priors.hpEst,
        hpExact: null,
        dmgTaken: 0,
        srSuspected: priors.srSuspected,
        srObserved: false,
        energyImmune,
        energyResist,
        drEst: 0,
        drKnown: false,
        knownDrBypass: new Set(),
        failedDrMaterials: new Set(),
        spellImmune: null,
        precisionImmune: null,
        mindImmune: null,
        regenActive: false,
        regenAmountEst: 0,
        knownRegenSuppress: new Set(),
        testedRegenTypes: new Set(),
        inferredCaster: priors.inferredCaster,
        inferredDivine: false,
        observedFly: Boolean(app.hasVisibleWings),
        observedReachSq: priors.reachSq,
        observedMeleeAtk: null,
        observedMeleeDpr: null,
        observedRangedAtk: null,
        observedRangedDpr: null,
        observedAoeDmg: null,
        observedAoeType: null,
        knowledgeFactsUnlocked: 0,
        priorMeleeAttacks: priors.meleeAttacks,
        priorMeleeAtk: priors.meleeAtk,
        priorMeleeDmg: priors.meleeDmg,
        priorMeleeDmgType: priors.meleeDmgType,
        priorRangedAtk: priors.rangedAtk,
        priorRangedDmg: priors.rangedDmg,
        priorRangedRangeSq: priors.rangedRangeSq,
        priorRangedDmgType: priors.rangedDmgType,
        priorRangedIsSpell: priors.rangedIsSpell,
        priorFlySq: priors.estFlySq,
        priorLandSq: priors.estLandSq,
        observedAoeDc: null,
        observedAoeShape: "burst",
        observedAoeRadiusSq: 2,
        observedAoeRangeSq: 10,
        knownAoes: [],
        observedConcealment: 0,
        lastDmgRound: -1,
        recentDmgTypesThisRound: new Set(),
        lastKnownPos: null,
        lastKnownZ: 0,
        posUncertaintyRadius: 0,
        believedHidden: false,
        observedDamageDealt: 0,
        observedBuffs: new Set(),
        observedKills: 0,
        knownSpecOverride: null,
      };
      this.beliefs.set(e.uid, b);

      if (this.mode === "omniscient") {
        this.unlockAllExact(b, e);
      } else if (this.mode === "realistic") {
        this.runKnowledgeCheck(b, e, allies, rng);
      }
    }
  }

  private runKnowledgeCheck(
    b: UnitBeliefV2,
    e: TacticalUnit,
    allies: readonly TacticalUnit[],
    rng: () => number,
  ): void {
    const skill = TYPE_KNOWLEDGE_SKILL[e.spec.ctype.toLowerCase()] ?? "arcana";
    const aliveAllies = allies.filter((a) => isUnitAlive(a));
    let bestAlly: TacticalUnit | null = null;
    let bestBonus = -999;
    let bestTrained = false;

    for (const a of aliveAllies) {
      const kbMap = new Map(a.spec.knowledgeBonuses ?? []);
      const trainedBonus = kbMap.get(skill);
      if (trainedBonus !== undefined) {
        if (!bestTrained || trainedBonus > bestBonus) {
          bestAlly = a;
          bestBonus = Math.trunc(trainedBonus);
          bestTrained = true;
        }
      } else if (!bestTrained) {
        const intMod = Math.floor(((a.spec.intVal ?? 10) - 10) / 2);
        if (bestAlly === null || intMod > bestBonus) {
          bestAlly = a;
          bestBonus = intMod;
        }
      }
    }

    const dc = 10 + Math.max(1, Math.round(e.spec.cr));
    if (!bestAlly) return;

    const d20 = Math.min(20, Math.max(1, Math.floor(rng() * 20) + 1));
    const rawTotal = d20 + bestBonus;
    const total = bestTrained ? rawTotal : Math.min(10, rawTotal);
    const passed = total >= dc;
    const facts = passed ? 1 + Math.floor((total - dc) / 5) : 0;

    if (facts > 0) {
      this.unlockKnowledgeFacts(b, e, facts);
    }
    const status = passed ? `PASS (${facts} facts)` : "FAIL";
    const trTag = bestTrained ? "trained" : "untrained cap 10";
    const sign = bestBonus >= 0 ? `+${bestBonus}` : `${bestBonus}`;
    this.tmsLog.push(
      `R0 [${b.name}] Knowledge(${skill}) by ${bestAlly.spec.name} (${trTag}): ${d20}${sign}=${total} vs DC ${dc} -> ${status}`,
    );
  }

  unlockKnowledgeFacts(b: UnitBeliefV2, e: TacticalUnit, facts: number): void {
    if (facts <= 0) return;
    const sp = e.spec;
    b.knowledgeFactsUnlocked = Math.max(b.knowledgeFactsUnlocked, Math.min(4, Math.trunc(facts)));

    if (facts >= 1) {
      b.spellImmune = Boolean(sp.spellImmune);
      b.precisionImmune = Boolean(sp.precisionImmune);
      b.mindImmune = Boolean(sp.mindImmune);
      const immSet = new Set(sp.energyImmune.map((x) => x.toLowerCase()));
      for (const et of ENERGY_TYPES) {
        b.energyImmune[et] = immSet.has(et);
      }
      for (const [et, amt] of sp.energyResist) {
        const etL = et.toLowerCase();
        b.energyResist[etL] = Math.max(b.energyResist[etL] ?? 0, Math.trunc(amt));
      }
      if (sp.regenAmount > 0) {
        b.regenActive = true;
        b.regenAmountEst = Math.trunc(sp.regenAmount);
        for (const s of sp.regenSuppress) b.knownRegenSuppress.add(s.toLowerCase());
      }
      if (sp.sr > 0) {
        b.sr.setExact(sp.sr, "knowledge");
        b.srSuspected = true;
        b.srObserved = true;
      } else {
        b.sr.setExact(0, "knowledge");
      }
    }

    if (facts >= 2) {
      b.ac.setExact(sp.ac, "knowledge");
      b.touchAc.setExact(sp.touchAc, "knowledge");
      b.drEst = Math.trunc(sp.drAmount);
      b.drKnown = true;
      b.knownDrBypass = new Set(sp.drBypass.map((m) => m.toLowerCase()));
      b.hpExact = Math.trunc(sp.hp);
      b.hpEst = sp.hp;
    }

    if (facts >= 3) {
      b.fort.setExact(sp.fort);
      b.ref.setExact(sp.ref);
      b.will.setExact(sp.will);
    }

    if (facts >= 4) {
      if (sp.aoes.length > 0) {
        const primary = sp.aoes.reduce((best, cur) => (cur.dmg > best.dmg ? cur : best));
        b.observedAoeDmg = primary.dmg;
        b.observedAoeType = primary.dmgType.toLowerCase();
        b.observedAoeDc = primary.dc;
        b.observedAoeShape = primary.shape;
        b.observedAoeRadiusSq = primary.radiusSq;
        b.observedAoeRangeSq = primary.rangeSq;
        b.knownAoes = [...sp.aoes];
      }
      b.observedReachSq = sp.reachSq;
      b.priorFlySq = sp.flySq;
      if (sp.flySq > 0) b.observedFly = true;
    }
  }

  private unlockAllExact(b: UnitBeliefV2, e: TacticalUnit): void {
    this.unlockKnowledgeFacts(b, e, 4);
    const sp = e.spec;
    b.knownSpecOverride = sp;
    b.priorLandSq = sp.landSq;
    if (sp.meleeFull.length > 0) {
      b.observedMeleeAtk = sp.meleeFull[0]!.atk;
      b.observedMeleeDpr = sp.meleeFull.reduce((s, a) => s + a.dmg, 0);
    } else if (sp.meleeSingle) {
      b.observedMeleeAtk = sp.meleeSingle.atk;
      b.observedMeleeDpr = sp.meleeSingle.dmg;
    }
    if (sp.rangedFull.length > 0) {
      b.observedRangedAtk = sp.rangedFull[0]!.atk;
      b.observedRangedDpr = sp.rangedFull.reduce((s, a) => s + a.dmg, 0);
    } else if (sp.rangedSingle) {
      b.observedRangedAtk = sp.rangedSingle.atk;
      b.observedRangedDpr = sp.rangedSingle.dmg;
    }
    if (
      sp.aoes.some((a) => a.isSpell)
      || sp.controls.some((c) => c.isSpell)
      || sp.buffs.length > 0
      || sp.heals.length > 0
    ) {
      b.inferredCaster = true;
    }
    this.tmsLog.push(`R0 [${b.name}] Omniscient exact profile loaded`);
  }

  observeEvent(ev: TacticalCombatEvent): void {
    const kind = ev.kind;
    if (kind === "attack") this.handleAttack(ev);
    else if (kind === "damage") this.handleDamage(ev);
    else if (kind === "immune_resist") this.handleImmuneResist(ev);
    else if (kind === "sr_block" || kind === "sr_pass" || kind === "sr_check") this.handleSr(ev, kind);
    else if (kind === "precision_immune") this.handlePrecisionImmune(ev);
    else if (kind === "save") this.handleSave(ev);
    else if (kind === "cast_buff") this.handleCastBuff(ev);
    else if (kind === "dispel") this.handleDispel(ev);
    else if (kind === "cast_spell") this.handleCastSpell(ev);
    else if (kind === "regen") this.handleRegen(ev);
    else if (kind === "fly") this.handleFly(ev);
    else if (kind === "stealth_hide") {
      const b = this.beliefs.get(ev.actorUid);
      if (b) {
        b.believedHidden = true;
        const m = COORD_RE.exec((ev.detail ?? "").trim());
        if (m) {
          b.lastKnownPos = [Number(m[1]), Number(m[2])];
          b.lastKnownZ = m[3] ? Number(m[3]) : 0;
        }
        b.posUncertaintyRadius = Math.max(1, b.posUncertaintyRadius);
        this.tmsLog.push(`R${ev.roundNum} [${b.name}] vanished at (${b.lastKnownPos?.[0] ?? 0}, ${b.lastKnownPos?.[1] ?? 0}) (±${b.posUncertaintyRadius} sq)`);
      }
    } else if (kind === "stealth_drift") {
      const b = this.beliefs.get(ev.actorUid);
      if (b && b.believedHidden) {
        b.posUncertaintyRadius = Math.min(8, b.posUncertaintyRadius + 3);
      }
    } else if (kind === "stealth_reveal") {
      const b = this.beliefs.get(ev.actorUid);
      if (b) {
        const wasHid = b.believedHidden;
        b.believedHidden = false;
        b.posUncertaintyRadius = 0;
        const m = COORD_RE.exec((ev.detail ?? "").trim());
        if (m) {
          b.lastKnownPos = [Number(m[1]), Number(m[2])];
          b.lastKnownZ = m[3] ? Number(m[3]) : 0;
        }
        if (wasHid) {
          this.tmsLog.push(`R${ev.roundNum} [${b.name}] revealed at (${b.lastKnownPos?.[0] ?? 0}, ${b.lastKnownPos?.[1] ?? 0})!`);
        }
      }
    }
  }

  private handleAttack(ev: TacticalCombatEvent): void {
    const rollTotal = ev.rollTotal ?? 0;
    const hit = Boolean(ev.hit);
    const isNat1 = Boolean(ev.isNat1);
    const isNat20 = Boolean(ev.isNat20);

    const tb = this.beliefs.get(ev.targetUid);
    if (tb) {
      const cell = ev.isTouch ? tb.touchAc : tb.ac;
      const prevRet = cell.retractionCount;
      const prevEp = cell.epochTransitions;
      const msg = cell.observeRoll(rollTotal, hit, isNat1, isNat20);
      this.totalRetractions += cell.retractionCount - prevRet;
      this.totalEpochTransitions += cell.epochTransitions - prevEp;
      if (msg) this.tmsLog.push(`R${ev.roundNum} [${tb.name}] ${msg}`);
    }

    const ab = this.beliefs.get(ev.actorUid);
    if (ab) {
      const det = (ev.detail ?? "").toLowerCase();
      const isRanged = ["ranged", "bow", "ray", "spell", "thrown", "crossbow"].some((t) => det.includes(t));
      const inferredAtk = isNat1 && rollTotal > 0
        ? rollTotal - 1
        : isNat20 && rollTotal >= 20
          ? rollTotal - 20
          : rollTotal - 10;

      if (isRanged) {
        ab.observedRangedAtk = ab.observedRangedAtk === null
          ? inferredAtk
          : Math.round(0.6 * ab.observedRangedAtk + 0.4 * inferredAtk);
      } else {
        ab.observedMeleeAtk = ab.observedMeleeAtk === null
          ? inferredAtk
          : Math.round(0.6 * ab.observedMeleeAtk + 0.4 * inferredAtk);
      }

      const m = REACH_RE.exec(det);
      if (m) {
        const rSq = Number(m[1]);
        if (rSq > ab.observedReachSq) {
          ab.observedReachSq = rSq;
          this.tmsLog.push(`R${ev.roundNum} [${ab.name}] observed reach=${rSq} sq`);
        }
      }
    }
  }

  private handleDamage(ev: TacticalCombatEvent): void {
    const dtype = (ev.dmgType ?? "").toLowerCase().trim();
    const det = (ev.detail ?? "").toLowerCase();
    const dealt = Math.max(0, Math.trunc(ev.dmgDealt ?? 0));
    const blocked = Math.max(0, Math.trunc(ev.dmgBlocked ?? 0));

    const tb = this.beliefs.get(ev.targetUid);
    if (tb) {
      tb.dmgTaken += dealt;
      if (tb.hpExact === null && !tb.regenActive && tb.dmgTaken >= tb.hpEst) {
        tb.hpEst = tb.dmgTaken + 12;
      }

      if (ev.roundNum !== tb.lastDmgRound) {
        tb.recentDmgTypesThisRound.clear();
        tb.lastDmgRound = ev.roundNum;
      }
      if (dtype) tb.recentDmgTypesThisRound.add(dtype);

      if (ENERGY_TYPES.has(dtype)) {
        if (dealt > 0) {
          tb.energyImmune[dtype] = false;
          if (blocked > 0 && blocked > (tb.energyResist[dtype] ?? 0)) {
            tb.energyResist[dtype] = blocked;
            this.tmsLog.push(`R${ev.roundNum} [${tb.name}] observed ${dtype} resist >= ${blocked}`);
          }
        } else if (dealt === 0 && blocked > 0) {
          if (blocked >= 15 || det.includes("immune")) {
            tb.energyImmune[dtype] = true;
            this.tmsLog.push(`R${ev.roundNum} [${tb.name}] inferred ${dtype} immunity (blocked ${blocked})`);
          } else if (blocked > (tb.energyResist[dtype] ?? 0)) {
            tb.energyResist[dtype] = blocked;
            this.tmsLog.push(`R${ev.roundNum} [${tb.name}] observed ${dtype} resist >= ${blocked}`);
          }
        }
      } else if (PHYSICAL_TYPES.has(dtype)) {
        const mats = (ev.materials ?? []).map((m) => m.toLowerCase());
        if (blocked > 0) {
          const wasKnown = tb.drKnown;
          const prevDr = tb.drEst;
          tb.drKnown = true;
          tb.drEst = Math.max(tb.drEst, blocked);
          if (mats.length > 0) {
            for (const m of mats) tb.failedDrMaterials.add(m);
          } else {
            tb.failedDrMaterials.add("nonmagical");
          }
          if (!wasKnown || tb.drEst > prevDr) {
            this.tmsLog.push(`R${ev.roundNum} [${tb.name}] observed DR >= ${tb.drEst}`);
          }
        } else if (blocked === 0 && dealt > 0 && tb.drKnown && mats.length > 0) {
          const newMats = mats.filter((m) => !tb.knownDrBypass.has(m)).sort();
          for (const m of mats) tb.knownDrBypass.add(m);
          if (newMats.length > 0) {
            this.tmsLog.push(`R${ev.roundNum} [${tb.name}] DR bypassed by [${newMats.join(", ")}]`);
          }
        }
      }
    }

    const ab = this.beliefs.get(ev.actorUid);
    if (ab) {
      const raw = dealt + blocked;
      if (raw > 0) {
        ab.observedDamageDealt += dealt;
        if (["aoe", "breath", "burst", "cone", "line"].some((t) => det.includes(t))) {
          ab.observedAoeDmg = ab.observedAoeDmg === null ? raw : 0.5 * ab.observedAoeDmg + 0.5 * raw;
          if (dtype) ab.observedAoeType = dtype;
        } else if (["ranged", "bow", "ray", "spell", "thrown"].some((t) => det.includes(t))) {
          ab.observedRangedDpr = ab.observedRangedDpr === null ? raw : 0.6 * ab.observedRangedDpr + 0.4 * raw;
        } else {
          ab.observedMeleeDpr = ab.observedMeleeDpr === null ? raw : 0.6 * ab.observedMeleeDpr + 0.4 * raw;
        }
      }
    }
  }

  private handleImmuneResist(ev: TacticalCombatEvent): void {
    const b = this.beliefs.get(ev.targetUid);
    if (!b) return;
    const det = (ev.detail ?? "").toLowerCase().trim();
    const dtype = (ev.dmgType ?? "").toLowerCase().trim();
    if (det.includes("spell_immune") || det.includes("spell immunity")) {
      b.spellImmune = true;
      this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: observed Spell Immunity`);
    } else if (det.includes("mind_immune") || det.includes("mind immunity")) {
      b.mindImmune = true;
      this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: observed Mind-Affecting Immunity`);
    } else if (det.includes("precision")) {
      b.precisionImmune = true;
      this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: observed Precision Immunity`);
    } else if (ENERGY_TYPES.has(dtype)) {
      if (det.includes("resist") && !det.includes("immune") && (ev.dmgBlocked ?? 0) > 0) {
        b.energyResist[dtype] = Math.max(b.energyResist[dtype] ?? 0, Math.trunc(ev.dmgBlocked ?? 0));
        this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: observed ${dtype} resistance ${b.energyResist[dtype]}`);
      } else {
        b.energyImmune[dtype] = true;
        this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: observed ${dtype} immunity`);
      }
    }
  }

  private handleSr(ev: TacticalCombatEvent, kind: string): void {
    const b = this.beliefs.get(ev.targetUid);
    if (!b) return;
    const rollTotal = ev.rollTotal ?? 0;
    const prevRet = b.sr.retractionCount;
    const prevEp = b.sr.epochTransitions;
    if (kind === "sr_block" || (kind === "sr_check" && !ev.passed)) {
      b.srObserved = true;
      b.srSuspected = true;
      const msg = b.sr.observeRoll(rollTotal, false, Boolean(ev.isNat1), Boolean(ev.isNat20));
      this.totalRetractions += b.sr.retractionCount - prevRet;
      this.totalEpochTransitions += b.sr.epochTransitions - prevEp;
      const suffix = msg ? ` (${msg})` : "";
      this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: SR blocked CL check ${rollTotal} -> SR [${b.sr.lo}, ${b.sr.hi}]${suffix}`);
    } else {
      const msg = b.sr.observeRoll(rollTotal, true, Boolean(ev.isNat1), Boolean(ev.isNat20));
      this.totalRetractions += b.sr.retractionCount - prevRet;
      this.totalEpochTransitions += b.sr.epochTransitions - prevEp;
      if (msg) this.tmsLog.push(`R${ev.roundNum} [${b.name}] ${msg}`);
    }
  }

  private handlePrecisionImmune(ev: TacticalCombatEvent): void {
    const b = this.beliefs.get(ev.targetUid);
    if (!b) return;
    b.precisionImmune = true;
    this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: observed Precision Immunity (crit/sneak negated)`);
  }

  private handleSave(ev: TacticalCombatEvent): void {
    const b = this.beliefs.get(ev.targetUid);
    if (!b) return;
    const st = (ev.saveType ?? "").toLowerCase().trim();
    const dc = ev.dc ?? 15;
    const passed = Boolean(ev.passed);
    if (st === "fort" || st === "fortitude") b.fort.observeSave(dc, passed, Boolean(ev.isNat1), Boolean(ev.isNat20));
    else if (st === "ref" || st === "reflex") b.ref.observeSave(dc, passed, Boolean(ev.isNat1), Boolean(ev.isNat20));
    else if (st === "will") b.will.observeSave(dc, passed, Boolean(ev.isNat1), Boolean(ev.isNat20));
  }

  private markCasterAndDivine(b: UnitBeliefV2, roundNum: number): void {
    b.inferredCaster = true;
    if (b.appearance.armorClassVisual === "heavy_armor" && !b.inferredDivine) {
      b.inferredDivine = true;
      b.will.widenOnEpoch(2.5);
      this.tmsLog.push(`R${roundNum} [${b.name}] inferred divine caster (heavy armor + spell) -> Will nudged up`);
    }
  }

  private handleCastBuff(ev: TacticalCombatEvent): void {
    const actorB = this.beliefs.get(ev.actorUid);
    if (actorB) this.markCasterAndDivine(actorB, ev.roundNum);

    const tgtUid = this.beliefs.has(ev.targetUid) ? ev.targetUid : ev.actorUid;
    const b = this.beliefs.get(tgtUid);
    if (!b) return;

    const rawName = (ev.detail ?? "").trim() || "buff";
    const det = rawName.toLowerCase();
    b.observedBuffs.add(rawName);

    if (det.includes("blur")) {
      b.observedConcealment = Math.max(b.observedConcealment, 0.2);
      this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: observed ${rawName} (20% concealment)`);
      return;
    }
    if (det.includes("displacement")) {
      b.observedConcealment = Math.max(b.observedConcealment, 0.5);
      this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: observed ${rawName} (50% concealment)`);
      return;
    }
    if (det.includes("stoneskin")) {
      b.drKnown = true;
      b.drEst = Math.max(b.drEst, 10);
      b.knownDrBypass.add("adamantine");
      this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: observed ${rawName} (DR 10/adamantine)`);
      return;
    }

    let acDelta = 0;
    let touchDelta = 0;
    let saveMode: "" | "ref" | "all" = "";
    let saveShift = 0;

    if (det.includes("shield of faith")) {
      acDelta = 3; touchDelta = 3;
    } else if (det.includes("shield")) {
      acDelta = 4;
    } else if (det.includes("mage armor") || det.includes("ironskin")) {
      acDelta = 4;
    } else if (det.includes("barkskin")) {
      acDelta = 3;
    } else if (det.includes("haste")) {
      acDelta = 1; touchDelta = 1; saveMode = "ref"; saveShift = 1.0;
    } else if (det.includes("protection") || det.includes("magic circle") || det.includes("deflection")) {
      acDelta = 2; touchDelta = 2; saveMode = "all"; saveShift = 2.0;
    } else if (det.includes("dodge") || det.includes("cat's grace")) {
      acDelta = 2; touchDelta = 2; saveMode = "ref"; saveShift = 1.0;
    } else {
      acDelta = 0; saveMode = "all"; saveShift = 0.5;
    }

    const msg = b.ac.startNewEpoch(`cast_buff:${rawName}`, acDelta);
    this.totalEpochTransitions += 1;
    this.tmsLog.push(`R${ev.roundNum} [${b.name}] ${msg}`);

    if (touchDelta > 0) {
      const tmsg = b.touchAc.startNewEpoch(`cast_buff:${rawName}`, touchDelta);
      this.totalEpochTransitions += 1;
      this.tmsLog.push(`R${ev.roundNum} [${b.name}] ${tmsg}`);
    }

    if (saveMode === "ref") {
      b.ref.widenOnEpoch(saveShift);
    } else if (saveMode === "all") {
      b.fort.widenOnEpoch(saveShift);
      b.ref.widenOnEpoch(saveShift);
      b.will.widenOnEpoch(saveShift);
    }
  }

  private handleDispel(ev: TacticalCombatEvent): void {
    const b = this.beliefs.get(ev.targetUid);
    if (!b) return;
    const rawName = (ev.detail ?? "").trim();
    if (rawName) {
      const lower = rawName.toLowerCase();
      b.observedBuffs = new Set([...b.observedBuffs].filter((bn) => bn.toLowerCase() !== lower));
      if (lower.includes("blur") || lower.includes("displacement")) {
        b.observedConcealment = 0;
      }
    }
    const msg = b.ac.startNewEpoch(`dispel:${rawName || "magic"}`, -2);
    this.totalEpochTransitions += 1;
    this.tmsLog.push(`R${ev.roundNum} [${b.name}] ${msg}`);
  }

  private handleCastSpell(ev: TacticalCombatEvent): void {
    const b = this.beliefs.get(ev.actorUid);
    if (!b) return;
    this.markCasterAndDivine(b, ev.roundNum);
    if (ev.detail) this.tmsLog.push(`R${ev.roundNum} [${b.name}] cast spell: ${ev.detail}`);
  }

  private handleRegen(ev: TacticalCombatEvent): void {
    const uid = this.beliefs.has(ev.targetUid) ? ev.targetUid : ev.actorUid;
    const b = this.beliefs.get(uid);
    if (!b) return;
    b.regenActive = true;
    const det = (ev.detail ?? "").toLowerCase().trim();
    const dtype = (ev.dmgType ?? "").toLowerCase().trim();

    if (det.includes("suppress")) {
      if (dtype) {
        b.knownRegenSuppress.add(dtype);
        b.testedRegenTypes.add(dtype);
        this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: regeneration suppressed by ${dtype}`);
      }
    } else {
      const healed = Math.max(0, Math.trunc(ev.dmgDealt ?? 0));
      if (healed > 0) {
        b.regenAmountEst = Math.max(b.regenAmountEst, healed);
        b.dmgTaken = Math.max(0, b.dmgTaken - healed);
      }
      if (b.lastDmgRound === ev.roundNum || b.lastDmgRound === ev.roundNum - 1) {
        for (const dt of b.recentDmgTypesThisRound) {
          if (!b.knownRegenSuppress.has(dt)) b.testedRegenTypes.add(dt);
        }
      }
      this.tmsLog.push(`R${ev.roundNum} [${b.name}] TMS: regenerated ${healed} HP (est regen=${b.regenAmountEst})`);
    }
  }

  private handleFly(ev: TacticalCombatEvent): void {
    const uid = this.beliefs.has(ev.actorUid) ? ev.actorUid : ev.targetUid;
    const b = this.beliefs.get(uid);
    if (!b) return;
    if (!b.observedFly) {
      b.observedFly = true;
      b.priorFlySq = Math.max(b.priorFlySq, 8);
      this.tmsLog.push(`R${ev.roundNum} [${b.name}] observed flight capability`);
    }
  }

  expectedDamageMultiplier(
    targetUid: number,
    dmgType: string,
    materials: readonly string[] = [],
    isSpell = false,
    subjectToSr = false,
    casterCl = 6,
  ): readonly [number, number] {
    const b = this.beliefs.get(targetUid);
    if (!b) return [1.0, 0.0];

    if (isSpell && b.spellImmune === true) return [0.0, 0.0];

    let srMult = 1.0;
    if (isSpell && subjectToSr) {
      if (b.sr.knownExact !== null || b.srObserved || b.sr.lo > 0) {
        const srEst = b.sr.pointEstimate();
        if (srEst > 0) {
          srMult = clip((21.0 - (srEst - casterCl)) / 20.0, 0.05, 1.0);
        }
      }
    }

    const dtype = dmgType.toLowerCase().trim();
    if (ENERGY_TYPES.has(dtype)) {
      if (b.energyImmune[dtype] === true) return [0.0, 0.0];
      return [srMult, b.energyResist[dtype] ?? 0];
    }

    if (PHYSICAL_TYPES.has(dtype)) {
      if (b.drKnown && b.drEst > 0) {
        const matsL = materials.map((m) => m.toLowerCase());
        const bypassed = b.knownDrBypass.size > 0 && matsL.some((m) => b.knownDrBypass.has(m));
        return [srMult, bypassed ? 0.0 : b.drEst];
      }
      return [srMult, 0.0];
    }

    return [srMult, 0.0];
  }

  private extractActionProbeMeta(
    actor: TacticalUnit,
    act: TacticalAction,
  ): readonly [string, readonly string[], boolean, boolean, number, boolean] {
    const sp = actor.spec;
    const k = act.kind;

    if (k === "full_melee") {
      if (sp.meleeFull.length > 0) {
        const atk = sp.meleeFull[0]!;
        const mats = [...new Set(sp.meleeFull.flatMap((a) => a.materials))];
        return [atk.dmgType.toLowerCase(), mats, atk.isSpell, atk.isSpell, 0, !atk.isTouch];
      }
      if (sp.meleeSingle) {
        const atk = sp.meleeSingle;
        return [atk.dmgType.toLowerCase(), atk.materials, atk.isSpell, atk.isSpell, 0, !atk.isTouch];
      }
      return ["slashing", [], false, false, 0, true];
    }

    if (k === "move_melee" || k === "charge") {
      const atk = sp.meleeSingle ?? sp.meleeFull[0] ?? null;
      if (atk) return [atk.dmgType.toLowerCase(), atk.materials, atk.isSpell, atk.isSpell, 0, !atk.isTouch];
      return ["slashing", [], false, false, 0, true];
    }

    if (k === "ranged") {
      const atk = sp.rangedSingle ?? sp.rangedFull[0] ?? null;
      if (atk) return [atk.dmgType.toLowerCase(), atk.materials, atk.isSpell, atk.isSpell, 0, !atk.isTouch];
      return ["piercing", [], false, false, 0, true];
    }

    if (k === "aoe") {
      const aoe = sp.aoes[act.abilityIdx];
      if (aoe) return [aoe.dmgType.toLowerCase(), [], aoe.isSpell, aoe.subjectToSr, aoe.spellLevel, false];
      return ["", [], true, true, 3, false];
    }

    if (k === "control") {
      const ctrl = sp.controls[act.abilityIdx];
      if (ctrl) return ["", [], ctrl.isSpell, ctrl.subjectToSr, ctrl.spellLevel, false];
      return ["", [], true, true, 2, false];
    }

    if (k === "probe") {
      const atk = sp.rangedFull[act.abilityIdx] ?? sp.rangedSingle;
      if (atk) return [atk.dmgType.toLowerCase(), atk.materials, atk.isSpell, atk.isSpell, 0, !atk.isTouch];
      const aoe = sp.aoes[act.abilityIdx];
      if (aoe && aoe.spellLevel <= 1) {
        return [aoe.dmgType.toLowerCase(), [], aoe.isSpell, aoe.subjectToSr, aoe.spellLevel, false];
      }
      if (sp.meleeSingle && ENERGY_TYPES.has(sp.meleeSingle.dmgType.toLowerCase())) {
        const m = sp.meleeSingle;
        return [m.dmgType.toLowerCase(), m.materials, m.isSpell, m.isSpell, 0, !m.isTouch];
      }
      return ["force", [], true, true, 0, false];
    }

    return ["", [], false, false, 0, false];
  }

  private static actorHasCheapProbe(actor: TacticalUnit): boolean {
    const sp = actor.spec;
    if (sp.rangedSingle?.isSpell) return true;
    if (sp.rangedFull.some((a) => a.isSpell)) return true;
    for (let i = 0; i < sp.aoes.length; i += 1) {
      const aoe = sp.aoes[i]!;
      if (aoe.isSpell && aoe.spellLevel <= 1 && (i >= actor.aoeUses.length || actor.aoeUses[i] !== 0)) {
        return true;
      }
    }
    for (let i = 0; i < sp.controls.length; i += 1) {
      const ctrl = sp.controls[i]!;
      if (ctrl.isSpell && ctrl.spellLevel <= 1 && (i >= actor.ctrlUses.length || actor.ctrlUses[i] !== 0)) {
        return true;
      }
    }
    return false;
  }

  computeVoiBonus(
    actor: TacticalUnit,
    act: TacticalAction,
    targetUid: number,
    roundNum: number,
  ): number {
    if (roundNum > 5 || !this.beliefs.has(targetUid)) return 0.0;
    if (["heal", "buff", "terrain", "disengage", "retreat", "defend", "delay"].includes(act.kind)) {
      return 0.0;
    }

    const b = this.beliefs.get(targetUid)!;
    const [dmgType, materials, isSpell, subjectToSr, spellLevel, attacksNormalAc] =
      this.extractActionProbeMeta(actor, act);

    let bonus = 0.0;
    const unprobedSrImm = b.srSuspected && b.spellImmune === null && !b.srObserved;
    if (isSpell && subjectToSr && spellLevel >= 2 && unprobedSrImm) {
      if (BeliefBoardV2.actorHasCheapProbe(actor)) bonus -= 1.5;
    } else if ((act.kind === "probe" || (isSpell && spellLevel <= 1)) && unprobedSrImm) {
      bonus += 4.0;
    }

    if (b.regenActive && b.knownRegenSuppress.size === 0) {
      if (ENERGY_TYPES.has(dmgType) && !b.testedRegenTypes.has(dmgType)) {
        bonus += dmgType === "fire" || dmgType === "acid" ? 6.0 : 3.5;
      }
    }

    if (b.drKnown && b.drEst >= 5 && b.knownDrBypass.size === 0 && PHYSICAL_TYPES.has(dmgType)) {
      const matsL = materials.map((m) => m.toLowerCase());
      if (matsL.length > 0 && matsL.some((m) => !b.failedDrMaterials.has(m))) {
        bonus += 3.0;
      }
    }

    if (attacksNormalAc && (act.kind === "move_melee" || act.kind === "ranged" || act.kind === "probe")) {
      if (b.ac.uncertaintyWidth() >= 6) bonus += 0.8;
    }

    return Math.min(8.0, bonus);
  }

  buildBeliefShadowUnit(liveTarget: TacticalUnit): TacticalUnit {
    const b = this.beliefs.get(liveTarget.uid);
    if (!b) return cloneTacticalUnit(liveTarget);

    const app = liveTarget.spec.appearance;
    const acVal = Math.round(b.ac.pointEstimate());
    const touchVal = Math.round(b.touchAc.pointEstimate());
    const srVal = b.sr.knownExact !== null || b.srObserved || b.sr.lo > 0
      ? Math.round(b.sr.pointEstimate())
      : 0;
    const fortVal = Math.round(b.fort.mean());
    const refVal = Math.round(b.ref.mean());
    const willVal = Math.round(b.will.mean());

    const shadowHp = isUnitAlive(liveTarget) ? Math.max(1, Math.round(b.hpEst - b.dmgTaken)) : 0;
    const baseMaxHp = Math.round(b.hpExact !== null ? b.hpExact : b.hpEst);
    const maxHp = Math.max(1, baseMaxHp, shadowHp);

    let shadowSpec: TacticalCreatureSpec;
    if (b.knownSpecOverride) {
      const ov = b.knownSpecOverride;
      shadowSpec = {
        ...ov,
        name: b.name,
        size: app.size,
        footprint: app.footprint,
        hp: maxHp,
        ac: acVal,
        touchAc: touchVal,
        fort: fortVal,
        ref: refVal,
        will: willVal,
        reachSq: b.observedReachSq,
        drAmount: b.drKnown ? b.drEst : 0,
        drBypass: [...b.knownDrBypass],
        energyResist: Object.entries(b.energyResist)
          .filter(([, v]) => v > 0)
          .sort(([a], [c]) => a.localeCompare(c)),
        energyImmune: Object.entries(b.energyImmune)
          .filter(([, v]) => v === true)
          .map(([k]) => k)
          .sort(),
        sr: srVal,
        spellImmune: b.spellImmune === true,
        precisionImmune: b.precisionImmune === true,
        mindImmune: b.mindImmune === true,
        regenAmount: b.regenActive ? b.regenAmountEst : 0,
        regenSuppress: [...b.knownRegenSuppress],
        appearance: app,
      };
    } else {
      const mAtk = b.observedMeleeAtk !== null ? b.observedMeleeAtk : b.priorMeleeAtk;
      const mDmg = b.observedMeleeDpr !== null ? b.observedMeleeDpr : b.priorMeleeDmg;
      const meleeSingle: TacticalAttackSpec = {
        name: "Estimated Melee",
        atk: Math.trunc(mAtk),
        dmg: mDmg,
        dmgType: b.priorMeleeDmgType,
        materials: [],
        isTouch: false,
        isSpell: false,
        hasGrab: false,
        hasTrip: false,
        critMult: 2.0,
        attackKind: "manufactured",
        bonusDiceDmg: 0,
        precisionDmg: 0,
        critRangeMin: 20,
        energyDrainLevels: 0,
      };
      const meleeFull = Array.from({ length: Math.max(1, b.priorMeleeAttacks) }, () => meleeSingle);

      let rangedSingle: TacticalAttackSpec | null = null;
      let rangedFull: TacticalAttackSpec[] = [];
      let rangedRangeSq = 0;
      if (b.observedRangedAtk !== null || b.observedRangedDpr !== null || b.priorRangedAtk !== null) {
        const rAtk = b.observedRangedAtk ?? b.priorRangedAtk ?? 7;
        const rDmg = b.observedRangedDpr ?? b.priorRangedDmg ?? 10.0;
        rangedRangeSq = b.priorRangedRangeSq > 0 ? b.priorRangedRangeSq : 10;
        rangedSingle = {
          name: "Estimated Ranged",
          atk: Math.trunc(rAtk),
          dmg: rDmg,
          dmgType: b.priorRangedDmgType,
          materials: [],
          isTouch: false,
          isSpell: b.priorRangedIsSpell,
          hasGrab: false,
          hasTrip: false,
          critMult: 2.0,
          attackKind: b.priorRangedIsSpell ? "spell" : "manufactured",
          bonusDiceDmg: 0,
          precisionDmg: 0,
          critRangeMin: 20,
          energyDrainLevels: 0,
        };
        rangedFull = [rangedSingle];
      }

      const aoes: readonly TacticalAoESpec[] = b.knownAoes.length > 0
        ? b.knownAoes
        : b.observedAoeDmg !== null
          ? [{
              name: "Observed AoE",
              shape: b.observedAoeShape,
              radiusSq: b.observedAoeRadiusSq,
              rangeSq: b.observedAoeRangeSq,
              dmg: b.observedAoeDmg,
              dmgType: b.observedAoeType ?? "fire",
              dc: b.observedAoeDc ?? 15,
              saveType: "ref",
              halfOnSave: true,
              isSpell: true,
              subjectToSr: true,
              uses: 1,
              cooldown: 0,
              spellLevel: 3,
            }]
          : [];

      let flySq = b.priorFlySq;
      if ((b.observedFly || liveTarget.z > 0) && flySq === 0) flySq = 8;

      shadowSpec = {
        name: b.name,
        cr: 5.0,
        ctype: app.ctypeSilhouette,
        size: app.size,
        footprint: app.footprint,
        hp: maxHp,
        ac: acVal,
        touchAc: touchVal,
        fort: fortVal,
        ref: refVal,
        will: willVal,
        cmd: 12 + Math.trunc(mAtk),
        initMod: Math.max(-2, refVal - 2),
        landSq: b.priorLandSq,
        flySq,
        reachSq: b.observedReachSq,
        minReachSq: null,
        meleeFull,
        meleeSingle,
        rangedFull,
        rangedSingle,
        rangedRangeSq,
        aoes,
        controls: [],
        heals: [],
        buffs: [],
        terrains: [],
        summons: [],
        polymorphs: [],
        drAmount: b.drKnown ? b.drEst : 0,
        drBypass: [...b.knownDrBypass],
        energyResist: Object.entries(b.energyResist)
          .filter(([, v]) => v > 0)
          .sort(([a], [c]) => a.localeCompare(c)),
        energyImmune: Object.entries(b.energyImmune)
          .filter(([, v]) => v === true)
          .map(([k]) => k)
          .sort(),
        sr: srVal,
        spellImmune: b.spellImmune === true,
        precisionImmune: b.precisionImmune === true,
        mindImmune: b.mindImmune === true,
        isIncorporeal: app.armorClassVisual === "incorporeal",
        fastHeal: 0,
        regenAmount: b.regenActive ? b.regenAmountEst : 0,
        regenSuppress: [...b.knownRegenSuppress],
        hasPounce: false,
        hasGrab: false,
        hasTrip: false,
        hasSneak: false,
        sneakDice: 0,
        aoosPerRound: 1,
        acrobaticsMod: 0,
        intVal: 10,
        intTier: 2,
        isMindless: false,
        moraleRetreatHp: 0,
        domArch: 1,
        archW: [0, 1, 0, 0, 0, 0],
        appearance: app,
        feats: [],
        tags: [],
        constrictDmg: 0,
        hasVitalStrike: false,
        useElephantInTheRoom: false,
        hasSavageCharge: false,
      };
    }

    let sx = liveTarget.x;
    let sy = liveTarget.y;
    let sz = liveTarget.z;
    let shidden = false;
    if (liveTarget.hidden && this.mode !== "omniscient") {
      sx = b.lastKnownPos?.[0] ?? 0;
      sy = b.lastKnownPos?.[1] ?? 0;
      sz = b.lastKnownZ;
      shidden = true;
    } else {
      b.lastKnownPos = [sx, sy];
      b.lastKnownZ = sz;
      b.believedHidden = false;
      b.posUncertaintyRadius = 0;
    }

    return {
      ...cloneTacticalUnit(liveTarget),
      spec: shadowSpec,
      x: sx,
      y: sy,
      z: sz,
      hp: shadowHp,
      hidden: shidden,
    };
  }

  expectedAc(targetUid: number, isTouch = false): number {
    const b = this.beliefs.get(targetUid);
    if (!b) return 15;
    return isTouch ? b.touchAc.pointEstimate() : b.ac.pointEstimate();
  }

  expectedSave(targetUid: number, saveType: string): number {
    const b = this.beliefs.get(targetUid);
    if (!b) return 5;
    const st = saveType.toLowerCase().trim();
    if (st === "fort" || st === "fortitude") return b.fort.mean();
    if (st === "ref" || st === "reflex") return b.ref.mean();
    return b.will.mean();
  }

  savePassProb(targetUid: number, saveType: string, dc: number): number {
    const b = this.beliefs.get(targetUid);
    if (!b) return 0.5;
    const st = saveType.toLowerCase().trim();
    if (st === "fort" || st === "fortitude") return b.fort.passProb(dc);
    if (st === "ref" || st === "reflex") return b.ref.passProb(dc);
    return b.will.passProb(dc);
  }

  summaryDict(): Record<string, string> {
    const nameCounts = new Map<string, number>();
    for (const b of this.beliefs.values()) {
      nameCounts.set(b.name, (nameCounts.get(b.name) ?? 0) + 1);
    }

    const out: Record<string, string> = {};
    const sorted = [...this.beliefs.entries()].sort(([a], [c]) => a - c);
    for (const [uid, b] of sorted) {
      const key = (nameCounts.get(b.name) ?? 0) > 1 ? `${b.name}#${uid}` : b.name;
      const acStr = b.ac.knownExact !== null ? `${b.ac.knownExact}` : `[${b.ac.lo},${b.ac.hi}]`;
      const tacStr = b.touchAc.knownExact !== null ? `${b.touchAc.knownExact}` : `[${b.touchAc.lo},${b.touchAc.hi}]`;
      const hpMax = b.hpExact !== null ? b.hpExact : b.hpEst;
      const parts = [
        `AC=${acStr}(E${b.ac.epoch})`,
        `T=${tacStr}`,
        `HP~${Math.round(expectedRemHp(b))}/${Math.round(hpMax)}`,
        `F/R/W=${b.fort.mean().toFixed(1)}/${b.ref.mean().toFixed(1)}/${b.will.mean().toFixed(1)}`,
      ];

      const traits: string[] = [];
      if (b.knowledgeFactsUnlocked > 0) traits.push(`Know:${b.knowledgeFactsUnlocked}`);
      if (b.spellImmune === true) traits.push("SpellImm");
      if (b.precisionImmune === true) traits.push("PrecImm");
      if (b.mindImmune === true) traits.push("MindImm");
      if (b.sr.knownExact !== null && b.sr.knownExact > 0) {
        traits.push(`SR=${b.sr.knownExact}`);
      } else if (b.srObserved || b.sr.lo > 0) {
        traits.push(`SR[${b.sr.lo},${b.sr.hi}]`);
      }
      if (b.drKnown && b.drEst > 0) {
        const byp = b.knownDrBypass.size > 0 ? [...b.knownDrBypass].sort().join("/") : "?";
        traits.push(`DR${b.drEst}/${byp}`);
      }
      const immE = Object.entries(b.energyImmune).filter(([, v]) => v === true).map(([k]) => k).sort();
      if (immE.length > 0) traits.push(`Imm:${immE.join(",")}`);
      const resE = Object.entries(b.energyResist)
        .filter(([, v]) => v > 0)
        .sort(([a], [c]) => a.localeCompare(c))
        .map(([k, v]) => `${k}${v}`);
      if (resE.length > 0) traits.push(`Res:${resE.join(",")}`);
      if (b.regenActive) {
        const sup = b.knownRegenSuppress.size > 0 ? [...b.knownRegenSuppress].sort().join(",") : "?";
        traits.push(`Regen${b.regenAmountEst}(${sup})`);
      }
      if (b.believedHidden) {
        traits.push(`Hidden@(${b.lastKnownPos?.[0] ?? 0}, ${b.lastKnownPos?.[1] ?? 0})±${b.posUncertaintyRadius}`);
      }
      if (b.inferredDivine) traits.push("DivineCaster");
      else if (b.inferredCaster) traits.push("Caster");

      if (traits.length > 0) parts.push(traits.join(" "));
      out[key] = parts.join(" | ");
    }
    return out;
  }

  recentTmsEvents(n = 5): string[] {
    if (n <= 0) return [];
    return this.tmsLog.slice(-n);
  }

  serialize(): SerializedBeliefBoardV2 {
    const beliefs: Record<string, unknown>[] = [];
    for (const b of this.beliefs.values()) {
      beliefs.push({
        uid: b.uid,
        team: b.team,
        name: b.name,
        appearance: b.appearance,
        ac: b.ac.toJSON(),
        touchAc: b.touchAc.toJSON(),
        sr: b.sr.toJSON(),
        fort: b.fort.toJSON(),
        ref: b.ref.toJSON(),
        will: b.will.toJSON(),
        hpEst: b.hpEst,
        hpExact: b.hpExact,
        dmgTaken: b.dmgTaken,
        srSuspected: b.srSuspected,
        srObserved: b.srObserved,
        energyImmune: b.energyImmune,
        energyResist: b.energyResist,
        drEst: b.drEst,
        drKnown: b.drKnown,
        knownDrBypass: [...b.knownDrBypass],
        failedDrMaterials: [...b.failedDrMaterials],
        spellImmune: b.spellImmune,
        precisionImmune: b.precisionImmune,
        mindImmune: b.mindImmune,
        regenActive: b.regenActive,
        regenAmountEst: b.regenAmountEst,
        knownRegenSuppress: [...b.knownRegenSuppress],
        testedRegenTypes: [...b.testedRegenTypes],
        inferredCaster: b.inferredCaster,
        inferredDivine: b.inferredDivine,
        observedFly: b.observedFly,
        observedReachSq: b.observedReachSq,
        observedMeleeAtk: b.observedMeleeAtk,
        observedMeleeDpr: b.observedMeleeDpr,
        observedRangedAtk: b.observedRangedAtk,
        observedRangedDpr: b.observedRangedDpr,
        observedAoeDmg: b.observedAoeDmg,
        observedAoeType: b.observedAoeType,
        knowledgeFactsUnlocked: b.knowledgeFactsUnlocked,
        priorMeleeAttacks: b.priorMeleeAttacks,
        priorMeleeAtk: b.priorMeleeAtk,
        priorMeleeDmg: b.priorMeleeDmg,
        priorMeleeDmgType: b.priorMeleeDmgType,
        priorRangedAtk: b.priorRangedAtk,
        priorRangedDmg: b.priorRangedDmg,
        priorRangedRangeSq: b.priorRangedRangeSq,
        priorRangedDmgType: b.priorRangedDmgType,
        priorRangedIsSpell: b.priorRangedIsSpell,
        priorFlySq: b.priorFlySq,
        priorLandSq: b.priorLandSq,
        observedAoeDc: b.observedAoeDc,
        observedAoeShape: b.observedAoeShape,
        observedAoeRadiusSq: b.observedAoeRadiusSq,
        observedAoeRangeSq: b.observedAoeRangeSq,
        knownAoes: b.knownAoes,
        observedConcealment: b.observedConcealment,
        lastDmgRound: b.lastDmgRound,
        recentDmgTypesThisRound: [...b.recentDmgTypesThisRound],
        lastKnownPos: b.lastKnownPos,
        lastKnownZ: b.lastKnownZ,
        posUncertaintyRadius: b.posUncertaintyRadius,
        believedHidden: b.believedHidden,
        observedDamageDealt: b.observedDamageDealt,
        observedBuffs: [...b.observedBuffs],
        observedKills: b.observedKills,
      });
    }
    return {
      team: this.team,
      mode: this.mode,
      tmsLog: [...this.tmsLog],
      totalRetractions: this.totalRetractions,
      totalEpochTransitions: this.totalEpochTransitions,
      beliefs,
    };
  }

  static deserialize(data: SerializedBeliefBoardV2): BeliefBoardV2 {
    const board = new BeliefBoardV2(data.team, data.mode);
    board.tmsLog.push(...data.tmsLog);
    board.totalRetractions = data.totalRetractions;
    board.totalEpochTransitions = data.totalEpochTransitions;
    for (const raw of data.beliefs) {
      const acRaw = raw.ac as SerializedEpochIntervalCell;
      const tacRaw = raw.touchAc as SerializedEpochIntervalCell;
      const srRaw = raw.sr as SerializedEpochIntervalCell;
      const fortRaw = raw.fort as SerializedSavePosteriorCell;
      const refRaw = raw.ref as SerializedSavePosteriorCell;
      const willRaw = raw.will as SerializedSavePosteriorCell;
      const b: UnitBeliefV2 = {
        uid: Number(raw.uid),
        team: (Number(raw.team) === 1 ? 1 : 0),
        name: String(raw.name ?? ""),
        appearance: raw.appearance as TacticalVisibleAppearance,
        ac: new EpochIntervalCell(acRaw),
        touchAc: new EpochIntervalCell(tacRaw),
        sr: new EpochIntervalCell(srRaw),
        fort: new SavePosteriorCell(fortRaw.priorMean, fortRaw.priorStd, fortRaw.probs),
        ref: new SavePosteriorCell(refRaw.priorMean, refRaw.priorStd, refRaw.probs),
        will: new SavePosteriorCell(willRaw.priorMean, willRaw.priorStd, willRaw.probs),
        hpEst: Number(raw.hpEst ?? 45),
        hpExact: raw.hpExact === null || raw.hpExact === undefined ? null : Number(raw.hpExact),
        dmgTaken: Number(raw.dmgTaken ?? 0),
        srSuspected: Boolean(raw.srSuspected),
        srObserved: Boolean(raw.srObserved),
        energyImmune: { ...(raw.energyImmune as Record<string, boolean | null>) },
        energyResist: { ...(raw.energyResist as Record<string, number>) },
        drEst: Number(raw.drEst ?? 0),
        drKnown: Boolean(raw.drKnown),
        knownDrBypass: new Set((raw.knownDrBypass as string[]) ?? []),
        failedDrMaterials: new Set((raw.failedDrMaterials as string[]) ?? []),
        spellImmune: raw.spellImmune === null || raw.spellImmune === undefined ? null : Boolean(raw.spellImmune),
        precisionImmune: raw.precisionImmune === null || raw.precisionImmune === undefined ? null : Boolean(raw.precisionImmune),
        mindImmune: raw.mindImmune === null || raw.mindImmune === undefined ? null : Boolean(raw.mindImmune),
        regenActive: Boolean(raw.regenActive),
        regenAmountEst: Number(raw.regenAmountEst ?? 0),
        knownRegenSuppress: new Set((raw.knownRegenSuppress as string[]) ?? []),
        testedRegenTypes: new Set((raw.testedRegenTypes as string[]) ?? []),
        inferredCaster: Boolean(raw.inferredCaster),
        inferredDivine: Boolean(raw.inferredDivine),
        observedFly: Boolean(raw.observedFly),
        observedReachSq: Number(raw.observedReachSq ?? 1),
        observedMeleeAtk: raw.observedMeleeAtk === null || raw.observedMeleeAtk === undefined ? null : Number(raw.observedMeleeAtk),
        observedMeleeDpr: raw.observedMeleeDpr === null || raw.observedMeleeDpr === undefined ? null : Number(raw.observedMeleeDpr),
        observedRangedAtk: raw.observedRangedAtk === null || raw.observedRangedAtk === undefined ? null : Number(raw.observedRangedAtk),
        observedRangedDpr: raw.observedRangedDpr === null || raw.observedRangedDpr === undefined ? null : Number(raw.observedRangedDpr),
        observedAoeDmg: raw.observedAoeDmg === null || raw.observedAoeDmg === undefined ? null : Number(raw.observedAoeDmg),
        observedAoeType: raw.observedAoeType === null || raw.observedAoeType === undefined ? null : String(raw.observedAoeType),
        knowledgeFactsUnlocked: Number(raw.knowledgeFactsUnlocked ?? 0),
        priorMeleeAttacks: Number(raw.priorMeleeAttacks ?? 1),
        priorMeleeAtk: Number(raw.priorMeleeAtk ?? 6),
        priorMeleeDmg: Number(raw.priorMeleeDmg ?? 7),
        priorMeleeDmgType: String(raw.priorMeleeDmgType ?? "bludgeoning"),
        priorRangedAtk: raw.priorRangedAtk === null || raw.priorRangedAtk === undefined ? null : Number(raw.priorRangedAtk),
        priorRangedDmg: raw.priorRangedDmg === null || raw.priorRangedDmg === undefined ? null : Number(raw.priorRangedDmg),
        priorRangedRangeSq: Number(raw.priorRangedRangeSq ?? 0),
        priorRangedDmgType: String(raw.priorRangedDmgType ?? "piercing"),
        priorRangedIsSpell: Boolean(raw.priorRangedIsSpell),
        priorFlySq: Number(raw.priorFlySq ?? 0),
        priorLandSq: Number(raw.priorLandSq ?? 6),
        observedAoeDc: raw.observedAoeDc === null || raw.observedAoeDc === undefined ? null : Number(raw.observedAoeDc),
        observedAoeShape: (raw.observedAoeShape as "burst" | "line" | "cone") ?? "burst",
        observedAoeRadiusSq: Number(raw.observedAoeRadiusSq ?? 2),
        observedAoeRangeSq: Number(raw.observedAoeRangeSq ?? 10),
        knownAoes: (raw.knownAoes as TacticalAoESpec[]) ?? [],
        observedConcealment: Number(raw.observedConcealment ?? 0),
        lastDmgRound: Number(raw.lastDmgRound ?? -1),
        recentDmgTypesThisRound: new Set((raw.recentDmgTypesThisRound as string[]) ?? []),
        lastKnownPos: Array.isArray(raw.lastKnownPos) ? [Number(raw.lastKnownPos[0]), Number(raw.lastKnownPos[1])] : null,
        lastKnownZ: Number(raw.lastKnownZ ?? 0),
        posUncertaintyRadius: Number(raw.posUncertaintyRadius ?? 0),
        believedHidden: Boolean(raw.believedHidden),
        observedDamageDealt: Number(raw.observedDamageDealt ?? 0),
        observedBuffs: new Set((raw.observedBuffs as string[]) ?? []),
        observedKills: Number(raw.observedKills ?? 0),
        knownSpecOverride: null,
      };
      board.beliefs.set(b.uid, b);
    }
    return board;
  }
}
