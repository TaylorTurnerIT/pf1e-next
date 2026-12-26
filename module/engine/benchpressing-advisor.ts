/**
 * Pure-TypeScript Role-Aware Bench-Pressing & Defense-Imbalance Linter.
 *
 * Zero Foundry VTT globals. Mirrors:
 * - docs/BENCHPRESSING_BUILDER_SPEC.md
 * - docs/audit/pf1_benchpressing_empirical_audit.json (n = 3,658 printed Bestiary creatures)
 * - pf1e-algebraic-engine/pf1_sys/benchpressing_audit.py
 *
 * Provenance: original_book_verified: false.
 */

import type { AbpRulesConfig } from "../rules/abp-engine";

export const BENCHPRESSING_ROLES = [
  "frontliner",
  "tank",
  "ranged",
  "flanker",
  "gish",
  "support",
  "controller",
] as const;

export type BenchpressingRole = (typeof BENCHPRESSING_ROLES)[number];

export const BENCHPRESSING_METRICS = [
  "attack_bonus",
  "edv",
  "spell_dc",
  "ac",
  "touch_ac",
  "fort",
  "ref",
  "will",
  "hp",
  "initiative",
] as const;

export type BenchpressingMetric = (typeof BENCHPRESSING_METRICS)[number];

export type MetricRelevance =
  | "PRIMARY"
  | "SECONDARY"
  | "DEFENSE_CORE"
  | "DEFENSE_FLEX"
  | "EXEMPT";

export type BenchpressingColor = "RED" | "ORANGE" | "GREEN" | "BLUE";

export interface TargetBand {
  readonly orange: number;
  readonly green: number;
  readonly blue: number;
}

export interface Table11Row {
  readonly hp: number;
  readonly ac: number;
  readonly highAtk: number;
  readonly lowAtk: number;
  readonly highDmg: number;
  readonly primaryDc: number;
  readonly goodSave: number;
  readonly poorSave: number;
}

export interface BestiaryMedians {
  readonly ac: number;
  readonly acP75: number;
  readonly touchAc: number;
  readonly flatFootedAc: number;
  readonly hp: number;
  readonly hpP75: number;
  readonly fort: number;
  readonly ref: number;
  readonly will: number;
  readonly fortMinusWillGap: number;
  readonly fortMinusRefGap: number;
  readonly cmd: number;
  readonly init: number;
  readonly srPrevalencePct: number;
  readonly srMedianWhenPresent: number;
}

export interface EmpiricalCRTargets {
  readonly attack_bonus: TargetBand;
  readonly touch_attack_bonus: TargetBand;
  readonly edv: TargetBand;
  readonly ac: TargetBand;
  readonly touch_ac: TargetBand;
  readonly fort: TargetBand;
  readonly ref: TargetBand;
  readonly will: TargetBand;
  readonly hp: TargetBand;
  readonly initiative: TargetBand;
  readonly spell_dc_vs_will: TargetBand;
  readonly spell_dc_vs_ref: TargetBand;
  readonly spell_dc_vs_fort: TargetBand;
}

export interface EmpiricalCRBenchmark {
  readonly cr: number;
  readonly sampleSize: number;
  readonly bestiaryMedians: BestiaryMedians;
  readonly calibratedTargets: EmpiricalCRTargets;
}

/**
 * Paizo Bestiary Table 1-1: Monster Statistics by CR 1-20 (original_book_verified: false).
 */
export const TABLE_1_1_BY_CR: Readonly<Record<number, Table11Row>> = Object.freeze({
  1: { hp: 15, ac: 12, highAtk: 4, lowAtk: 3, highDmg: 7, primaryDc: 12, goodSave: 4, poorSave: 1 },
  2: { hp: 20, ac: 14, highAtk: 6, lowAtk: 4, highDmg: 10, primaryDc: 13, goodSave: 5, poorSave: 1 },
  3: { hp: 30, ac: 15, highAtk: 7, lowAtk: 5, highDmg: 13, primaryDc: 14, goodSave: 6, poorSave: 2 },
  4: { hp: 40, ac: 17, highAtk: 8, lowAtk: 6, highDmg: 16, primaryDc: 15, goodSave: 7, poorSave: 3 },
  5: { hp: 55, ac: 18, highAtk: 10, lowAtk: 7, highDmg: 20, primaryDc: 15, goodSave: 8, poorSave: 4 },
  6: { hp: 70, ac: 19, highAtk: 12, lowAtk: 9, highDmg: 25, primaryDc: 16, goodSave: 9, poorSave: 5 },
  7: { hp: 85, ac: 20, highAtk: 13, lowAtk: 10, highDmg: 30, primaryDc: 17, goodSave: 10, poorSave: 6 },
  8: { hp: 100, ac: 21, highAtk: 15, lowAtk: 11, highDmg: 35, primaryDc: 18, goodSave: 11, poorSave: 7 },
  9: { hp: 115, ac: 23, highAtk: 17, lowAtk: 12, highDmg: 40, primaryDc: 18, goodSave: 12, poorSave: 8 },
  10: { hp: 130, ac: 24, highAtk: 18, lowAtk: 13, highDmg: 45, primaryDc: 19, goodSave: 13, poorSave: 9 },
  11: { hp: 145, ac: 25, highAtk: 19, lowAtk: 14, highDmg: 50, primaryDc: 20, goodSave: 14, poorSave: 10 },
  12: { hp: 160, ac: 27, highAtk: 20, lowAtk: 15, highDmg: 56, primaryDc: 21, goodSave: 15, poorSave: 11 },
  13: { hp: 180, ac: 28, highAtk: 22, lowAtk: 16, highDmg: 60, primaryDc: 21, goodSave: 16, poorSave: 12 },
  14: { hp: 200, ac: 29, highAtk: 23, lowAtk: 17, highDmg: 70, primaryDc: 22, goodSave: 17, poorSave: 12 },
  15: { hp: 220, ac: 30, highAtk: 24, lowAtk: 18, highDmg: 75, primaryDc: 23, goodSave: 18, poorSave: 13 },
  16: { hp: 240, ac: 31, highAtk: 26, lowAtk: 19, highDmg: 85, primaryDc: 24, goodSave: 19, poorSave: 14 },
  17: { hp: 270, ac: 32, highAtk: 27, lowAtk: 20, highDmg: 95, primaryDc: 24, goodSave: 20, poorSave: 15 },
  18: { hp: 300, ac: 33, highAtk: 28, lowAtk: 21, highDmg: 105, primaryDc: 25, goodSave: 20, poorSave: 16 },
  19: { hp: 330, ac: 34, highAtk: 29, lowAtk: 22, highDmg: 115, primaryDc: 26, goodSave: 21, poorSave: 16 },
  20: { hp: 370, ac: 36, highAtk: 30, lowAtk: 23, highDmg: 130, primaryDc: 27, goodSave: 22, poorSave: 17 },
});

/**
 * Exact Role Relevance Matrix from docs/BENCHPRESSING_BUILDER_SPEC.md Section 2.
 */
export const ROLE_METRIC_MATRIX: Readonly<
  Record<BenchpressingRole, Readonly<Record<BenchpressingMetric, MetricRelevance>>>
> = Object.freeze({
  frontliner: Object.freeze({
    attack_bonus: "PRIMARY",
    edv: "PRIMARY",
    spell_dc: "EXEMPT",
    ac: "DEFENSE_CORE",
    touch_ac: "DEFENSE_FLEX",
    fort: "DEFENSE_CORE",
    ref: "DEFENSE_CORE",
    will: "DEFENSE_CORE",
    hp: "DEFENSE_CORE",
    initiative: "SECONDARY",
  }),
  tank: Object.freeze({
    attack_bonus: "PRIMARY",
    edv: "SECONDARY",
    spell_dc: "EXEMPT",
    ac: "PRIMARY",
    touch_ac: "DEFENSE_CORE",
    fort: "DEFENSE_CORE",
    ref: "DEFENSE_CORE",
    will: "DEFENSE_CORE",
    hp: "PRIMARY",
    initiative: "SECONDARY",
  }),
  ranged: Object.freeze({
    attack_bonus: "PRIMARY",
    edv: "PRIMARY",
    spell_dc: "EXEMPT",
    ac: "DEFENSE_FLEX",
    touch_ac: "DEFENSE_FLEX",
    fort: "DEFENSE_CORE",
    ref: "DEFENSE_CORE",
    will: "DEFENSE_CORE",
    hp: "DEFENSE_CORE",
    initiative: "PRIMARY",
  }),
  flanker: Object.freeze({
    attack_bonus: "PRIMARY",
    edv: "PRIMARY",
    spell_dc: "EXEMPT",
    ac: "DEFENSE_CORE",
    touch_ac: "DEFENSE_CORE",
    fort: "DEFENSE_CORE",
    ref: "DEFENSE_CORE",
    will: "DEFENSE_CORE",
    hp: "DEFENSE_CORE",
    initiative: "PRIMARY",
  }),
  gish: Object.freeze({
    attack_bonus: "PRIMARY",
    edv: "PRIMARY",
    spell_dc: "SECONDARY",
    ac: "DEFENSE_CORE",
    touch_ac: "DEFENSE_FLEX",
    fort: "DEFENSE_CORE",
    ref: "DEFENSE_CORE",
    will: "DEFENSE_CORE",
    hp: "DEFENSE_CORE",
    initiative: "SECONDARY",
  }),
  support: Object.freeze({
    attack_bonus: "EXEMPT",
    edv: "EXEMPT",
    spell_dc: "SECONDARY",
    ac: "DEFENSE_FLEX",
    touch_ac: "DEFENSE_FLEX",
    fort: "DEFENSE_CORE",
    ref: "DEFENSE_CORE",
    will: "DEFENSE_CORE",
    hp: "DEFENSE_CORE",
    initiative: "PRIMARY",
  }),
  controller: Object.freeze({
    attack_bonus: "EXEMPT",
    edv: "EXEMPT",
    spell_dc: "PRIMARY",
    ac: "DEFENSE_FLEX",
    touch_ac: "DEFENSE_FLEX",
    fort: "DEFENSE_CORE",
    ref: "DEFENSE_CORE",
    will: "DEFENSE_CORE",
    hp: "DEFENSE_CORE",
    initiative: "PRIMARY",
  }),
});

export const DEFENSE_LETHALITY_WEIGHT: Readonly<Record<string, number>> = Object.freeze({
  will: 1.35,
  fort: 1.25,
  ac: 1.0,
  hp: 1.0,
  touch_ac: 0.85,
  ref: 0.75,
});

function buildEmpiricalRow(
  cr: number,
  sampleSize: number,
  m: readonly [
    number, number, number, number, number, number, number, number, number,
    number, number, number, number, number, number,
  ],
  t: readonly [
    readonly [number, number, number], // attack_bonus
    readonly [number, number, number], // touch_attack_bonus
    readonly [number, number, number], // edv
    readonly [number, number, number], // ac
    readonly [number, number, number], // touch_ac
    readonly [number, number, number], // fort
    readonly [number, number, number], // ref
    readonly [number, number, number], // will
    readonly [number, number, number], // hp
    readonly [number, number, number], // initiative
    readonly [number, number, number], // spell_dc_vs_will
    readonly [number, number, number], // spell_dc_vs_ref
    readonly [number, number, number], // spell_dc_vs_fort
  ],
): EmpiricalCRBenchmark {
  const band = (triple: readonly [number, number, number]): TargetBand =>
    Object.freeze({ orange: triple[0], green: triple[1], blue: triple[2] });
  return Object.freeze({
    cr,
    sampleSize,
    bestiaryMedians: Object.freeze({
      ac: m[0],
      acP75: m[1],
      touchAc: m[2],
      flatFootedAc: m[3],
      hp: m[4],
      hpP75: m[5],
      fort: m[6],
      ref: m[7],
      will: m[8],
      fortMinusWillGap: m[9],
      fortMinusRefGap: m[10],
      cmd: m[11],
      init: m[12],
      srPrevalencePct: m[13],
      srMedianWhenPresent: m[14],
    }),
    calibratedTargets: Object.freeze({
      attack_bonus: band(t[0]),
      touch_attack_bonus: band(t[1]),
      edv: band(t[2]),
      ac: band(t[3]),
      touch_ac: band(t[4]),
      fort: band(t[5]),
      ref: band(t[6]),
      will: band(t[7]),
      hp: band(t[8]),
      initiative: band(t[9]),
      spell_dc_vs_will: band(t[10]),
      spell_dc_vs_ref: band(t[11]),
      spell_dc_vs_fort: band(t[12]),
    }),
  });
}

/**
 * Exact empirical Bestiary (n = 3,658) CR 1-20 benchmarks imported verbatim from
 * docs/audit/pf1_benchpressing_empirical_audit.json (`original_book_verified: false`).
 */
export const EMPIRICAL_BENCHPRESSING_BY_CR: Readonly<Record<number, EmpiricalCRBenchmark>> =
  Object.freeze({
    1: buildEmpiricalRow(1, 191, [14, 15, 12, 12, 13, 16, 4, 4, 1, 3, 0, 13, 2, 6.8, 12], [
      [4, 8, 12], [2, 6, 10], [3.2, 4.5, 6.5], [13, 17, 21], [1, 5, 9],
      [2, 6, 10], [1, 5, 9], [2, 6, 10], [9, 13, 19], [2, 6, 10],
      [12, 16, 20], [15, 19, 23], [15, 19, 23],
    ]),
    2: buildEmpiricalRow(2, 271, [15, 16, 12, 13, 19, 22, 4, 4, 2, 2, 0, 15, 2, 8.5, 13], [
      [5, 9, 13], [2, 6, 10], [4.8, 6.6, 9.5], [14, 18, 22], [2, 6, 10],
      [3, 7, 11], [2, 6, 10], [3, 7, 11], [14, 19, 28], [2, 6, 10],
      [13, 17, 21], [15, 19, 23], [15, 19, 23],
    ]),
    3: buildEmpiricalRow(3, 258, [15, 17, 12, 13, 30, 32, 5, 5, 3, 2, 0, 18, 3, 5.8, 14], [
      [5, 9, 13], [2, 6, 10], [7.5, 10.5, 15], [16, 20, 24], [3, 7, 11],
      [4, 8, 12], [3, 7, 11], [4, 8, 12], [18, 25, 36], [3, 7, 11],
      [14, 18, 22], [16, 20, 24], [16, 20, 24],
    ]),
    4: buildEmpiricalRow(4, 257, [17, 18, 12, 15, 39, 42, 6, 5, 5, 1, 1, 19, 3, 17.9, 15], [
      [7, 11, 15], [2, 6, 10], [9.8, 13.6, 19.5], [16, 20, 24], [4, 8, 12],
      [5, 9, 13], [4, 8, 12], [5, 9, 13], [22, 30, 44], [3, 7, 11],
      [16, 20, 24], [16, 20, 24], [17, 21, 25],
    ]),
    5: buildEmpiricalRow(5, 250, [18, 19, 12, 16, 52, 57, 7, 6, 5, 2, 1, 22, 3, 14, 16], [
      [8, 12, 16], [2, 6, 10], [13, 18.2, 26], [18, 22, 26], [5, 9, 13],
      [5, 9, 13], [4, 8, 12], [5, 9, 13], [27, 38, 55], [3, 7, 11],
      [16, 20, 24], [17, 21, 25], [18, 22, 26],
    ]),
    6: buildEmpiricalRow(6, 233, [19, 20, 12, 16, 67, 75, 8, 6, 6, 2, 2, 23, 4, 20.2, 17], [
      [9, 13, 17], [2, 6, 10], [16.8, 23.4, 33.5], [20, 24, 28], [7, 11, 15],
      [6, 10, 14], [5, 9, 13], [6, 10, 14], [34, 48, 69], [4, 8, 12],
      [17, 21, 25], [17, 21, 25], [19, 23, 27],
    ]),
    7: buildEmpiricalRow(7, 231, [20, 21, 13, 17, 84, 85, 9, 7, 7, 2, 2, 26, 5, 19.5, 18], [
      [10, 14, 18], [3, 7, 11], [21, 29.4, 42], [21, 25, 29], [8, 12, 16],
      [7, 11, 15], [6, 10, 14], [7, 11, 15], [40, 57, 82], [5, 9, 13],
      [18, 22, 26], [18, 22, 26], [20, 24, 28],
    ]),
    8: buildEmpiricalRow(8, 213, [21, 22, 12, 18, 95, 104, 9, 8, 8, 1, 1, 27, 5, 22.5, 19], [
      [11, 15, 19], [2, 6, 10], [23.8, 33.2, 47.5], [22, 26, 30], [9, 13, 17],
      [8, 12, 16], [7, 11, 15], [8, 12, 16], [47, 66, 96], [5, 9, 13],
      [19, 23, 27], [19, 23, 27], [20, 24, 28],
    ]),
    9: buildEmpiricalRow(9, 188, [23, 24, 13, 19, 114, 119, 11, 9, 8, 3, 2, 30, 5, 19.7, 20], [
      [13, 17, 21], [3, 7, 11], [28.5, 39.9, 57], [24, 28, 32], [10, 14, 18],
      [8, 12, 16], [7, 11, 15], [8, 12, 16], [54, 76, 110], [5, 9, 13],
      [19, 23, 27], [20, 24, 28], [22, 26, 30],
    ]),
    10: buildEmpiricalRow(10, 172, [24, 25, 13, 20, 126, 135.2, 11, 9, 9, 2, 2, 31, 5, 30.2, 21], [
      [14, 18, 22], [3, 7, 11], [31.5, 44.1, 63], [25, 29, 33], [11, 15, 19],
      [9, 13, 17], [8, 12, 16], [9, 13, 17], [61, 86, 124], [5, 9, 13],
      [20, 24, 28], [20, 24, 28], [22, 26, 30],
    ]),
    11: buildEmpiricalRow(11, 149, [25, 26, 13, 20, 144, 152, 12, 11, 10, 2, 1, 33, 6, 27.5, 22], [
      [15, 19, 23], [3, 7, 11], [36, 50.4, 72], [26, 30, 34], [12, 16, 20],
      [10, 14, 18], [9, 13, 17], [10, 14, 18], [68, 95, 138], [6, 10, 14],
      [21, 25, 29], [22, 26, 30], [23, 27, 31],
    ]),
    12: buildEmpiricalRow(12, 150, [26, 27, 13, 22, 157.5, 168, 13, 10, 12, 1, 3, 34.5, 5, 33.3, 23], [
      [16, 20, 24], [3, 7, 11], [39.4, 55.1, 78.8], [27, 31, 35], [13, 17, 21],
      [11, 15, 19], [10, 14, 18], [11, 15, 19], [76, 106, 154], [5, 9, 13],
      [23, 27, 31], [21, 25, 29], [24, 28, 32],
    ]),
    13: buildEmpiricalRow(13, 114, [28, 28, 12, 24, 175, 184, 15, 11, 11.5, 3.5, 4, 37, 5, 34.2, 24], [
      [18, 22, 26], [2, 6, 10], [43.8, 61.2, 87.5], [28, 32, 36], [14, 18, 22],
      [11, 15, 19], [10, 14, 18], [11, 15, 19], [81, 114, 165], [5, 9, 13],
      [22.5, 26.5, 30.5], [22, 26, 30], [26, 30, 34],
    ]),
    14: buildEmpiricalRow(14, 107, [29, 30, 14, 24, 200, 205, 15, 13, 13, 2, 2, 39, 7, 46.7, 25], [
      [19, 23, 27], [4, 8, 12], [50, 70, 100], [30, 34, 38], [15, 19, 23],
      [12, 16, 20], [11, 15, 19], [12, 16, 20], [94, 133, 192], [7, 11, 15],
      [24, 28, 32], [24, 28, 32], [26, 30, 34],
    ]),
    15: buildEmpiricalRow(15, 128, [30, 31, 13, 25, 215, 230, 17, 13, 14, 3, 4, 42, 7, 58.6, 26], [
      [20, 24, 28], [3, 7, 11], [53.8, 75.2, 107.5], [30, 34, 38], [16, 20, 24],
      [13, 17, 21], [12, 16, 20], [13, 17, 21], [101, 142, 206], [7, 11, 15],
      [25, 29, 33], [24, 28, 32], [28, 32, 36],
    ]),
    16: buildEmpiricalRow(16, 97, [31, 32, 13, 27, 241, 250, 17, 13, 15, 2, 4, 42, 6, 50.5, 27], [
      [21, 25, 29], [3, 7, 11], [60.2, 84.3, 120.5], [32, 36, 40], [17, 21, 25],
      [14, 18, 22], [13, 17, 21], [14, 18, 22], [115, 162, 234], [6, 10, 14],
      [26, 30, 34], [24, 28, 32], [28, 32, 36],
    ]),
    17: buildEmpiricalRow(17, 71, [32, 33, 14, 27, 270, 281, 19, 13, 16, 3, 6, 46, 6, 52.1, 28], [
      [22, 26, 30], [4, 8, 12], [67.5, 94.5, 135], [33, 37, 41], [18, 22, 26],
      [14, 18, 22], [13, 17, 21], [14, 18, 22], [128, 180, 261], [6, 10, 14],
      [27, 31, 35], [24, 28, 32], [30, 34, 38],
    ]),
    18: buildEmpiricalRow(18, 73, [33, 35, 13, 29, 297, 312, 20, 15, 17, 3, 5, 49, 6, 56.2, 29], [
      [23, 27, 31], [3, 7, 11], [74.2, 103.9, 148.5], [34, 38, 42], [19, 23, 27],
      [15, 19, 23], [14, 18, 22], [15, 19, 23], [142, 200, 289], [6, 10, 14],
      [28, 32, 36], [26, 30, 34], [31, 35, 39],
    ]),
    19: buildEmpiricalRow(19, 61, [34, 34, 14, 28, 324, 337, 18, 16, 18, 0, 2, 49, 6, 45.9, 30], [
      [24, 28, 32], [4, 8, 12], [81, 113.4, 162], [35, 39, 43], [20, 24, 28],
      [16, 20, 24], [15, 19, 23], [16, 20, 24], [155, 218, 316], [6, 10, 14],
      [29, 33, 37], [27, 31, 35], [29, 33, 37],
    ]),
    20: buildEmpiricalRow(20, 47, [36, 38, 14, 31, 371, 379, 23, 17, 21, 2, 6, 54.5, 10, 83, 31], [
      [26, 30, 34], [4, 8, 12], [92.8, 129.8, 185.5], [36, 40, 44], [21, 25, 29],
      [17, 21, 25], [16, 20, 24], [17, 21, 25], [176, 247, 358], [10, 14, 18],
      [32, 36, 40], [28, 32, 36], [34, 38, 42],
    ]),
  });

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round3(val: number): number {
  return Math.round(val * 1000) / 1000;
}

/**
 * Clamps any numeric level/CR to the valid CR 1..20 table bounds, guarding NaN/Infinity.
 */
function clampBenchmarkLevel(levelOrCr: number): number {
  if (typeof levelOrCr !== "number" || !Number.isFinite(levelOrCr)) {
    return 1;
  }
  return Math.max(1, Math.min(20, Math.round(levelOrCr)));
}

/**
 * Retrieves the empirical CR benchmark clamped to CR 1..20.
 */
export function getEmpiricalCRBenchmark(levelOrCr: number): EmpiricalCRBenchmark {
  const cr = clampBenchmarkLevel(levelOrCr);
  return EMPIRICAL_BENCHPRESSING_BY_CR[cr]!;
}

/**
 * Classifies a numeric metric against an Orange/Green/Blue TargetBand.
 */
export function gradeMetric(value: number, band: TargetBand): BenchpressingColor {
  if (value >= band.blue) return "BLUE";
  if (value >= band.green) return "GREEN";
  if (value >= band.orange) return "ORANGE";
  return "RED";
}

/**
 * Exact PF1e d20 save failure probability (nat 1 always fails, nat 20 always succeeds).
 */
export function d20FailProbSave(saveMod: number, dc: number): number {
  const need = Math.round(dc - saveMod);
  const failFaces = Math.max(1, Math.min(19, need - 1));
  return round3(failFaces / 20.0);
}

/**
 * Exact PF1e d20 enemy hit probability against PC AC (nat 1 misses, nat 20 hits).
 */
export function d20HitProbEnemy(enemyAtk: number, pcAc: number): number {
  const need = Math.round(pcAc - enemyAtk);
  const hitFaces = Math.max(1, Math.min(19, 21 - need));
  return round3(hitFaces / 20.0);
}

export type SpellDcTargetSave = "fort" | "ref" | "will";

export interface AbpBenchpressingOptions {
  /** When true, adapts defense/upgrade advice to Automatic Bonus Progression (no Big Six item advice). */
  readonly abpEnabled?: boolean;
  /** Optional ABP rules config (enables ABP when `mode !== "disabled"`, respects `no_weapon_armor_abp`). */
  readonly abpConfig?: AbpRulesConfig | null;
}

const STANDARD_SUGGESTED_FIXES_BY_METRIC: Readonly<Record<BenchpressingMetric, readonly string[]>> = Object.freeze({
  will: Object.freeze([
    "Cloak of Resistance",
    "Clear Spindle Ioun Stone (Wayfinder)",
    "Amber Spindle Ioun Stone",
    "Iron Will",
  ]),
  fort: Object.freeze([
    "Cloak of Resistance",
    "Amber Spindle Ioun Stone",
    "Belt of Mighty Constitution",
    "Great Fortitude",
  ]),
  ref: Object.freeze([
    "Cloak of Resistance",
    "Amber Spindle Ioun Stone",
    "Belt of Incredible Dexterity",
    "Lightning Reflexes",
  ]),
  ac: Object.freeze([
    "Dusty Rose Prism Ioun Stone",
    "Ring of Protection",
    "Amulet of Natural Armor",
  ]),
  touch_ac: Object.freeze([
    "Ring of Protection",
    "Dusty Rose Prism Ioun Stone",
    "Dodge",
  ]),
  hp: Object.freeze([
    "Belt of Mighty Constitution",
    "Toughness",
  ]),
  attack_bonus: Object.freeze(["Weapon Enhancement", "Belt of Physical Might"]),
  edv: Object.freeze(["Weapon Enhancement", "Boots of Speed"]),
  spell_dc: Object.freeze(["Primary Casting Headband", "Spell Focus"]),
  initiative: Object.freeze(["Cracked Dusty Rose Prism Ioun Stone", "Improved Initiative"]),
});

const ABP_SUGGESTED_FIXES_BY_METRIC: Readonly<Record<BenchpressingMetric, readonly string[]>> = Object.freeze({
  will: Object.freeze([
    "Prowess reallocation (Wisdom)",
    "Iron Will",
    "Clear Spindle Ioun Stone (Wayfinder)",
    "Luck/sacred/trait save items (e.g., Luckstone)",
    "Legendary Mind / Legendary Ability",
  ]),
  fort: Object.freeze([
    "Prowess reallocation (Constitution)",
    "Great Fortitude",
    "Luck/sacred/trait save items (e.g., Luckstone)",
    "Legendary Body / Legendary Ability",
  ]),
  ref: Object.freeze([
    "Prowess reallocation (Dexterity)",
    "Lightning Reflexes",
    "Luck/sacred/trait save items (e.g., Luckstone)",
    "Legendary Ability",
  ]),
  ac: Object.freeze([
    "Dusty Rose Prism Ioun Stone",
    "Prowess reallocation (Dexterity)",
    "Dodge / Shield Focus",
    "Luck/sacred/trait AC items",
    "Legendary Armor",
  ]),
  touch_ac: Object.freeze([
    "Dusty Rose Prism Ioun Stone",
    "Prowess reallocation (Dexterity)",
    "Dodge",
    "Luck/sacred/trait AC items",
    "Legendary Ability",
  ]),
  hp: Object.freeze([
    "Prowess reallocation (Constitution)",
    "Toughness",
    "Favored Class HP",
    "Legendary Ability",
  ]),
  attack_bonus: Object.freeze([
    "Prowess reallocation (Strength/Dexterity)",
    "Weapon Focus",
    "Luck/sacred/trait attack items",
    "Legendary Weapon",
  ]),
  edv: Object.freeze([
    "Boots of Speed",
    "Prowess reallocation (Strength/Dexterity)",
    "Weapon special abilities",
    "Legendary Weapon",
  ]),
  spell_dc: Object.freeze([
    "Prowess reallocation (Casting Ability)",
    "Spell Focus",
    "Legendary Ability",
  ]),
  initiative: Object.freeze([
    "Cracked Dusty Rose Prism Ioun Stone",
    "Improved Initiative",
    "Prowess reallocation (Dexterity)",
  ]),
});

const ABP_BIG_FOUR_ONLY_FIX_OVERRIDES: Readonly<Partial<Record<BenchpressingMetric, readonly string[]>>> = Object.freeze({
  ac: Object.freeze([
    "Magic armor/shield upgrades",
    "Dusty Rose Prism Ioun Stone",
    "Prowess reallocation (Dexterity)",
    "Dodge / Shield Focus",
    "Legendary Armor",
  ]),
  attack_bonus: Object.freeze([
    "Weapon Enhancement",
    "Prowess reallocation (Strength/Dexterity)",
    "Weapon Focus",
  ]),
  edv: Object.freeze([
    "Weapon Enhancement",
    "Boots of Speed",
    "Prowess reallocation (Strength/Dexterity)",
  ]),
});

const REMOVED_BIG_SIX_NAME_PATTERNS: readonly RegExp[] = Object.freeze([
  /\bcloak\s+of\s+resistance\b/i,
  /\bring\s+of\s+protection\b/i,
  /\bamulet\s+of\s+natural\s+armor\b/i,
  /\bbelt\s+of\s+(giant\s+strength|incredible\s+dexterity|mighty\s+constitution|physical\s+might|physical\s+perfection)\b/i,
  /\bheadband\s+of\s+(vast\s+intelligence|inspired\s+wisdom|alluring\s+charisma|mental\s+prowess|mental\s+superiority)\b/i,
  /\bprimary\s+casting\s+headband\b/i,
]);

const REMOVED_WEAPON_ARMOR_ENH_PATTERNS: readonly RegExp[] = Object.freeze([
  /\b(weapon|armor|shield)\s+enhancement\b/i,
  /^\s*\+\d+\s+(weapon|armor|shield)\b/i,
]);

function resolveAbpBenchpressingContext(
  abpEnabled?: boolean,
  abpConfig?: AbpRulesConfig | null,
): { readonly active: boolean; readonly noWeaponArmorAbp: boolean } {
  if (abpEnabled === false) {
    return { active: false, noWeaponArmorAbp: false };
  }
  const configActive = Boolean(abpConfig && abpConfig.mode !== "disabled");
  const active = abpEnabled === true || configActive;
  const noWeaponArmorAbp =
    active && abpConfig?.tweaks?.specialAbilityTaxMode === "no_weapon_armor_abp";
  return { active, noWeaponArmorAbp };
}

function isRemovedBigSixUpgradeName(name: string, noWeaponArmorAbp: boolean): boolean {
  const probe = String(name ?? "").trim();
  if (!probe) return false;
  if (REMOVED_BIG_SIX_NAME_PATTERNS.some((re) => re.test(probe))) return true;
  if (!noWeaponArmorAbp && REMOVED_WEAPON_ARMOR_ENH_PATTERNS.some((re) => re.test(probe))) {
    return true;
  }
  return false;
}

/**
 * Returns concrete suggested fixes for a weak defense or metric, adapting cleanly
 * when Automatic Bonus Progression is active so removed Big Six items are never advised.
 */
export function getBenchpressingSuggestedFixes(
  metric: BenchpressingMetric,
  options?: AbpBenchpressingOptions,
): readonly string[] {
  const abpCtx = resolveAbpBenchpressingContext(options?.abpEnabled, options?.abpConfig);
  if (!abpCtx.active) {
    return STANDARD_SUGGESTED_FIXES_BY_METRIC[metric] ?? Object.freeze(["Cloak of Resistance"]);
  }
  if (abpCtx.noWeaponArmorAbp && ABP_BIG_FOUR_ONLY_FIX_OVERRIDES[metric]) {
    return ABP_BIG_FOUR_ONLY_FIX_OVERRIDES[metric]!;
  }
  return ABP_SUGGESTED_FIXES_BY_METRIC[metric] ?? Object.freeze(["Prowess reallocation", "Luck/sacred/trait items"]);
}

export interface CharacterBenchpressingInput extends AbpBenchpressingOptions {
  readonly name: string;
  readonly level: number;
  readonly role: BenchpressingRole;
  readonly stats: Readonly<Partial<Record<BenchpressingMetric, number | null>>>;
  /** Target save band for `spell_dc` grading (`"fort" | "ref" | "will"`; defaults to `"will"`). */
  readonly spellDcTargetSave?: SpellDcTargetSave;
  /** Active concealment / Mirror Image / Displacement miss chance percentage (0..100). */
  readonly missChancePct?: number;
  /** True for Alchemist Bombers, Kineticists, Ray Casters targeting Monster Touch AC. */
  readonly isTouchAttacker?: boolean;
  /** Optional 3-regime attrition profile (rounds of sustainable peak output per day). */
  readonly sustainablePeakRoundsPerDay?: number;
}

export interface MetricTooltipDetails {
  readonly sampleSize: number;
  readonly bestiaryMedian: number | null;
  readonly primaryFailureOrHitPct: number | null;
  readonly brutePeakHitPct: number | null;
  readonly diminishingReturnsAdvisory: string | null;
}

export interface GradedMetricResult {
  readonly metric: BenchpressingMetric;
  readonly relevance: MetricRelevance;
  readonly rawValue: number;
  readonly effectiveValue: number;
  readonly grade: BenchpressingColor;
  readonly targets: TargetBand;
  readonly marginVsGreen: number;
  readonly marginVsOrange: number;
  readonly note: string;
  readonly tooltip: MetricTooltipDetails;
}

export interface DefenseImbalanceWarning {
  readonly severity: "CRITICAL_DEFENSE_IMBALANCE" | "MODERATE_DEFENSE_IMBALANCE";
  readonly overInvestedDefenses: readonly BenchpressingMetric[];
  readonly abandonedDefense: BenchpressingMetric;
  readonly abandonedGrade: BenchpressingColor;
  readonly failureProbability: number | null;
  readonly reason: string;
  readonly recommendation: string;
  readonly suggestedFixes?: readonly string[];
}

export interface AttritionOverlay {
  readonly sustainablePeakRoundsPerDay: number;
  readonly shortDayCovered: boolean;
  readonly normalDayCovered: boolean;
  readonly gruelingCrawlCovered: boolean;
  readonly warning: string | null;
}

export interface CharacterBenchpressingEvaluation {
  readonly name: string;
  readonly level: number;
  readonly role: BenchpressingRole;
  readonly exemptMetrics: readonly BenchpressingMetric[];
  readonly grades: Readonly<Partial<Record<BenchpressingMetric, GradedMetricResult>>>;
  readonly overInvestedDefenses: readonly BenchpressingMetric[];
  readonly weakDefenses: readonly BenchpressingMetric[];
  readonly standaloneRedCoreDefenses: readonly BenchpressingMetric[];
  readonly defenseImbalanceWarnings: readonly DefenseImbalanceWarning[];
  readonly defenseBalanceScore: number;
  readonly attritionOverlay: AttritionOverlay | null;
  readonly abpEnabled?: boolean;
  readonly abpConfig?: AbpRulesConfig;
  readonly originalBookVerified: false;
}

/**
 * Evaluates a character build using Role-Aware Bench-Pressing and Defense-Imbalance Linting.
 * Exact numerical parity with `pf1e-algebraic-engine/pf1_sys/benchpressing_audit.py`.
 */
export function evaluateCharacterBenchpressing(
  input: CharacterBenchpressingInput,
): CharacterBenchpressingEvaluation {
  const clampedCr = clampBenchmarkLevel(input.level);
  const crBench = EMPIRICAL_BENCHPRESSING_BY_CR[clampedCr]!;
  const t11 = TABLE_1_1_BY_CR[clampedCr]!;
  const role: BenchpressingRole =
    input.role in ROLE_METRIC_MATRIX ? input.role : "frontliner";
  const relMap = ROLE_METRIC_MATRIX[role];
  const targets = crBench.calibratedTargets;
  const med = crBench.bestiaryMedians;
  const abpCtx = resolveAbpBenchpressingContext(input.abpEnabled, input.abpConfig);

  // Miss chance / Mirror Image adds effective AC equivalence for DEFENSE_FLEX roles.
  // 20% miss ~ +3 AC, 50% miss ~ +7 AC (docs/BENCHPRESSING_BUILDER_SPEC.md Section 1.4).
  const missPct = input.missChancePct ?? 0;
  const effAcBonus = missPct >= 50 ? 7 : missPct >= 20 ? 3 : 0;

  const grades: Partial<Record<BenchpressingMetric, GradedMetricResult>> = {};
  const exemptMetrics: BenchpressingMetric[] = [];

  for (const metric of BENCHPRESSING_METRICS) {
    const relevance = relMap[metric];
    if (relevance === "EXEMPT") {
      exemptMetrics.push(metric);
      continue;
    }

    const rawVal = input.stats[metric];
    if (rawVal === undefined || rawVal === null || !Number.isFinite(rawVal)) {
      continue;
    }

    let effVal = rawVal;
    let note = "";
    if (metric === "ac" && effAcBonus > 0 && relevance === "DEFENSE_FLEX") {
      effVal += effAcBonus;
      note = `raw AC ${rawVal.toFixed(0)} + ${effAcBonus.toFixed(0)} concealment/Mirror Image equivalence`;
    }

    let band: TargetBand;
    let bestiaryMedian: number | null = null;
    let primaryProb: number | null = null;
    let brutePeakHitPct: number | null = null;

    if (metric === "attack_bonus" && input.isTouchAttacker) {
      band = targets.touch_attack_bonus;
      bestiaryMedian = med.touchAc;
      note = note ? `${note}; touch attack curve` : "graded against empirical Monster Touch AC";
    } else if (metric === "spell_dc") {
      const targetSave: SpellDcTargetSave = input.spellDcTargetSave ?? "will";
      if (targetSave === "fort") {
        band = targets.spell_dc_vs_fort;
        bestiaryMedian = med.fort;
        note = note ? `${note}; vs Fortitude` : "graded against empirical Monster Fortitude saves";
      } else if (targetSave === "ref") {
        band = targets.spell_dc_vs_ref;
        bestiaryMedian = med.ref;
        note = note ? `${note}; vs Reflex` : "graded against empirical Monster Reflex saves";
      } else {
        band = targets.spell_dc_vs_will;
        bestiaryMedian = med.will;
      }
    } else {
      band = targets[metric];
      if (metric === "attack_bonus") bestiaryMedian = med.ac;
      else if (metric === "edv") bestiaryMedian = med.hp;
      else if (metric === "ac") bestiaryMedian = med.ac;
      else if (metric === "touch_ac") bestiaryMedian = med.touchAc;
      else if (metric === "fort") bestiaryMedian = med.fort;
      else if (metric === "ref") bestiaryMedian = med.ref;
      else if (metric === "will") bestiaryMedian = med.will;
      else if (metric === "hp") bestiaryMedian = med.hp;
      else if (metric === "initiative") bestiaryMedian = med.init;
    }

    if (metric === "fort" || metric === "ref" || metric === "will") {
      primaryProb = round1(d20FailProbSave(effVal, t11.primaryDc) * 100);
    } else if (metric === "ac") {
      const avgAtk = (t11.highAtk + t11.lowAtk) / 2.0;
      primaryProb = round1(d20HitProbEnemy(avgAtk, effVal) * 100);
      brutePeakHitPct = round1(d20HitProbEnemy(t11.highAtk, effVal) * 100);
    }

    const color = gradeMetric(effVal, band);
    const isOverCapDefense =
      (metric === "ac" ||
        metric === "fort" ||
        metric === "ref" ||
        metric === "will" ||
        metric === "touch_ac") &&
      color === "BLUE";

    grades[metric] = {
      metric,
      relevance,
      rawValue: round1(rawVal),
      effectiveValue: round1(effVal),
      grade: color,
      targets: band,
      marginVsGreen: round1(effVal - band.green),
      marginVsOrange: round1(effVal - band.orange),
      note,
      tooltip: {
        sampleSize: crBench.sampleSize,
        bestiaryMedian,
        primaryFailureOrHitPct: primaryProb,
        brutePeakHitPct,
        diminishingReturnsAdvisory: isOverCapDefense
          ? "Diminishing returns reached — avoid spending additional feats or WBL here"
          : null,
      },
    };
  }

  // Defense-Imbalance Linter (exact match to benchpressing_audit.py lines 377-442).
  const allDefenseKeys: readonly BenchpressingMetric[] = [
    "ac",
    "fort",
    "ref",
    "will",
    "hp",
    "touch_ac",
  ];
  const overCheckKeys: readonly BenchpressingMetric[] = [
    "ac",
    "fort",
    "ref",
    "will",
    "touch_ac",
  ];

  const presentDefenses = allDefenseKeys.filter((k) => grades[k] !== undefined);
  const overInvestedDefenses = overCheckKeys.filter((k) => grades[k]?.grade === "BLUE");
  const weakDefenses = presentDefenses.filter((k) => {
    const g = grades[k]!;
    if (g.grade === "RED" && (g.relevance === "DEFENSE_CORE" || g.relevance === "PRIMARY")) {
      return true;
    }
    if ((k === "will" || k === "fort") && g.grade === "ORANGE" && g.marginVsGreen <= -4.0) {
      return true;
    }
    return false;
  });

  const defenseImbalanceWarnings: DefenseImbalanceWarning[] = [];
  if (overInvestedDefenses.length > 0 && weakDefenses.length > 0) {
    const overListStr = overInvestedDefenses.map((d) => d.toUpperCase()).join(", ");
    for (const wk of weakDefenses) {
      const wkG = grades[wk]!;
      const severity =
        wkG.grade === "RED" ? "CRITICAL_DEFENSE_IMBALANCE" : "MODERATE_DEFENSE_IMBALANCE";

      let failProb: number | null = null;
      let reason: string;

      if (wk === "fort" || wk === "ref" || wk === "will") {
        failProb = d20FailProbSave(wkG.effectiveValue, t11.primaryDc);
        reason = `${wk.toUpperCase()} (+${wkG.rawValue.toFixed(0)}, ${wkG.grade}) fails ${(failProb * 100).toFixed(0)}% of CR ${clampedCr} primary abilities (DC ${t11.primaryDc.toFixed(0)}) while ${overListStr} is over-invested (BLUE / >=+3 above Green).`;
      } else if (wk === "ac") {
        failProb = d20HitProbEnemy(t11.highAtk, wkG.effectiveValue);
        reason = `AC (${wkG.rawValue.toFixed(0)}, ${wkG.grade}) gets hit ${(failProb * 100).toFixed(0)}% by CR ${clampedCr} high attacks (+${t11.highAtk.toFixed(0)}) while ${overListStr} is over-invested.`;
      } else {
        reason = `${wk.toUpperCase()} (${wkG.rawValue.toFixed(0)}, ${wkG.grade}) sits below the CR ${clampedCr} floor while ${overListStr} is over-invested.`;
      }

      const suggestedFixes = getBenchpressingSuggestedFixes(wk, {
        abpEnabled: abpCtx.active,
        abpConfig: input.abpConfig ?? null,
      });
      const recommendation = abpCtx.active
        ? `NOT RECOMMENDED to push ${overListStr} higher. Shift feats, Prowess, or utility gear from ${overListStr} into ${wk.toUpperCase()} (e.g., ${suggestedFixes.slice(0, 3).join(", ")}) until ${wk.toUpperCase()} reaches at least Orange (${wkG.targets.orange.toFixed(0)}) or Green (${wkG.targets.green.toFixed(0)}).`
        : `NOT RECOMMENDED to push ${overListStr} higher. Reallocate WBL/feats from ${overListStr} into ${wk.toUpperCase()} (e.g., Cloak of Resistance +4/+5, Iron Will/Great Fortitude, Ring/Belt rebalance) until ${wk.toUpperCase()} reaches at least Orange (${wkG.targets.orange.toFixed(0)}) or Green (${wkG.targets.green.toFixed(0)}).`;

      defenseImbalanceWarnings.push({
        severity,
        overInvestedDefenses,
        abandonedDefense: wk,
        abandonedGrade: wkG.grade,
        failureProbability: failProb,
        reason,
        recommendation,
        suggestedFixes,
      });
    }
  }

  const warnedAbandoned = new Set(defenseImbalanceWarnings.map((w) => w.abandonedDefense));
  const standaloneRedCoreDefenses = presentDefenses.filter(
    (k) =>
      grades[k]!.grade === "RED" &&
      (grades[k]!.relevance === "DEFENSE_CORE" || grades[k]!.relevance === "PRIMARY") &&
      !warnedAbandoned.has(k),
  );

  // Defense Balance Score (0..100), exact match to benchpressing_audit.py lines 434-441.
  let redPenalty = 0;
  for (const k of presentDefenses) {
    if (k === "hp") continue;
    const g = grades[k]!;
    if (g.relevance !== "DEFENSE_CORE" && g.relevance !== "PRIMARY") continue;
    if (g.marginVsOrange < 0) {
      redPenalty += 18.0 * (DEFENSE_LETHALITY_WEIGHT[k] ?? 1.0);
    }
  }
  const imbalancePenalty = 15.0 * defenseImbalanceWarnings.length;
  const defenseBalanceScore = round1(
    Math.max(0.0, Math.min(100.0, 100.0 - redPenalty - imbalancePenalty)),
  );

  // 3-Regime Attrition Overlay (Short 6 rd / Normal 16 rd / Grueling Crawl 32 rd).
  let attritionOverlay: AttritionOverlay | null = null;
  if (
    typeof input.sustainablePeakRoundsPerDay === "number" &&
    Number.isFinite(input.sustainablePeakRoundsPerDay)
  ) {
    const rds = Math.max(0, input.sustainablePeakRoundsPerDay);
    const shortDayCovered = rds >= 6;
    const normalDayCovered = rds >= 16;
    const gruelingCrawlCovered = rds >= 32;
    let warning: string | null = null;
    if (!shortDayCovered) {
      warning = `FIFTEEN_MINUTE_NOVA risk: peak output lasts only ${rds} rounds/day (below 6-round Short Day, 16-round Normal Day, and 32-round Grueling Crawl).`;
    } else if (!normalDayCovered) {
      warning = `Attrition warning: peak output lasts ${rds} rounds/day (covers 6-round Short Day, runs dry during 16-round Normal Day).`;
    } else if (!gruelingCrawlCovered) {
      warning = `Grueling Crawl note: peak output covers Normal Day (16 rd) but tapers before 32-round Grueling Crawl (${rds} rd).`;
    }
    attritionOverlay = {
      sustainablePeakRoundsPerDay: rds,
      shortDayCovered,
      normalDayCovered,
      gruelingCrawlCovered,
      warning,
    };
  }

  return {
    name: input.name,
    level: clampedCr,
    role,
    exemptMetrics,
    grades,
    overInvestedDefenses,
    weakDefenses,
    standaloneRedCoreDefenses,
    defenseImbalanceWarnings,
    defenseBalanceScore,
    attritionOverlay,
    ...(abpCtx.active ? { abpEnabled: true } : {}),
    ...(abpCtx.active && input.abpConfig ? { abpConfig: input.abpConfig } : {}),
    originalBookVerified: false,
  };
}

export type BuilderRecommendationBadge =
  | "RECOMMENDED (Closes Defense Hole)"
  | "NOT RECOMMENDED (Defense Imbalance)"
  | "DIMINISHING RETURNS"
  | "NEUTRAL";

export interface BuilderUpgradeCandidate {
  readonly id: string;
  readonly name: string;
  readonly improvesMetrics: readonly BenchpressingMetric[];
}

export interface BuilderUpgradeAdvice {
  readonly candidateId: string;
  readonly candidateName: string;
  readonly badge: BuilderRecommendationBadge;
  readonly reason: string;
}

/**
 * Applies Section 3 of docs/BENCHPRESSING_BUILDER_SPEC.md to downgrade options that
 * over-invest in an already-BLUE defense during a defense imbalance and promote
 * options that patch abandoned RED / lethal low-ORANGE defenses.
 */
export function evaluateBuilderUpgrade(
  evaluation: CharacterBenchpressingEvaluation,
  candidate: BuilderUpgradeCandidate,
  options?: AbpBenchpressingOptions,
): BuilderUpgradeAdvice {
  const abpCtx = resolveAbpBenchpressingContext(
    options?.abpEnabled ?? evaluation.abpEnabled,
    options?.abpConfig ?? evaluation.abpConfig,
  );
  const overSet = new Set(evaluation.overInvestedDefenses);
  const weakSet = new Set(evaluation.weakDefenses);

  const patchesWeak = candidate.improvesMetrics.filter((m) => weakSet.has(m));
  const pushesOver = candidate.improvesMetrics.filter((m) => overSet.has(m));

  // Under ABP, never recommend buying removed Big Six items whose flat bonuses are replaced by ABP.
  if (abpCtx.active && isRemovedBigSixUpgradeName(candidate.name, abpCtx.noWeaponArmorAbp)) {
    const primaryMetric = patchesWeak[0] ?? candidate.improvesMetrics[0] ?? "will";
    const abpFixes = getBenchpressingSuggestedFixes(primaryMetric, {
      abpEnabled: true,
      abpConfig: options?.abpConfig ?? evaluation.abpConfig ?? null,
    });
    const fixText = abpFixes.slice(0, 3).join(", ");
    if (evaluation.defenseImbalanceWarnings.length > 0 && pushesOver.length > 0) {
      return {
        candidateId: candidate.id,
        candidateName: candidate.name,
        badge: "NOT RECOMMENDED (Defense Imbalance)",
        reason: `${candidate.name} is replaced under Automatic Bonus Progression and pushes an already-BLUE defense. Prefer ABP-legal options (${fixText}).`,
      };
    }
    return {
      candidateId: candidate.id,
      candidateName: candidate.name,
      badge: "DIMINISHING RETURNS",
      reason: `${candidate.name} is replaced under Automatic Bonus Progression. Use ABP-legal fixes instead (${fixText}).`,
    };
  }

  // Promoting fixes for abandoned defenses takes priority if the option directly patches a hole.
  if (patchesWeak.length > 0) {
    const holeNames = patchesWeak.map((m) => m.toUpperCase()).join(", ");
    return {
      candidateId: candidate.id,
      candidateName: candidate.name,
      badge: "RECOMMENDED (Closes Defense Hole)",
      reason: `Improves abandoned defense ${holeNames} for ${evaluation.name} (CR ${evaluation.level}).`,
    };
  }

  // Defense-Imbalance Guard: BLUE defense + abandoned RED/low-ORANGE core defense => NOT RECOMMENDED.
  if (pushesOver.length > 0 && evaluation.weakDefenses.length > 0) {
    const firstWarning = evaluation.defenseImbalanceWarnings[0];
    const pushedStr = pushesOver.map((m) => m.toUpperCase()).join(", ");
    return {
      candidateId: candidate.id,
      candidateName: candidate.name,
      badge: "NOT RECOMMENDED (Defense Imbalance)",
      reason:
        firstWarning?.reason ??
        `${pushedStr} is already BLUE while core defense(s) ${evaluation.weakDefenses.map((w) => w.toUpperCase()).join(", ")} sit below threshold.`,
    };
  }

  // Over-Investment Advisory without an abandoned hole.
  if (pushesOver.length > 0) {
    const pushedStr = pushesOver.map((m) => m.toUpperCase()).join(", ");
    return {
      candidateId: candidate.id,
      candidateName: candidate.name,
      badge: "DIMINISHING RETURNS",
      reason: abpCtx.active
        ? `${pushedStr} is already BLUE — diminishing returns reached; avoid spending additional feats, Prowess, or reduced ABP WBL here.`
        : `${pushedStr} is already BLUE — diminishing returns reached; avoid spending additional feats or WBL here.`,
    };
  }

  return {
    candidateId: candidate.id,
    candidateName: candidate.name,
    badge: "NEUTRAL",
    reason: `No defense imbalance or diminishing-returns conflict for ${candidate.name}.`,
  };
}

/**
 * OO facade over the pure Role-Aware Bench-Pressing & Defense-Imbalance Linter.
 */
export class BenchpressingAdvisor {
  static readonly ROLES = BENCHPRESSING_ROLES;
  static readonly ROLE_METRIC_MATRIX = ROLE_METRIC_MATRIX;
  static readonly TABLE_1_1_BY_CR = TABLE_1_1_BY_CR;
  static readonly EMPIRICAL_BENCHPRESSING_BY_CR = EMPIRICAL_BENCHPRESSING_BY_CR;

  static getCRBenchmark = getEmpiricalCRBenchmark;
  static gradeMetric = gradeMetric;
  static evaluate = evaluateCharacterBenchpressing;
  static evaluateUpgrade = evaluateBuilderUpgrade;

  evaluate(input: CharacterBenchpressingInput): CharacterBenchpressingEvaluation {
    return evaluateCharacterBenchpressing(input);
  }

  evaluateUpgrade(
    evaluation: CharacterBenchpressingEvaluation,
    candidate: BuilderUpgradeCandidate,
    options?: AbpBenchpressingOptions,
  ): BuilderUpgradeAdvice {
    return evaluateBuilderUpgrade(evaluation, candidate, options);
  }
}
