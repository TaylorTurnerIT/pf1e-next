/**
 * Wave L9 Invariant Suite: Pairwise Combinatorial Interaction Matrices (A-D)
 * + Zero-Wire GM Privacy Leak Property Fuzzer (E).
 *
 * Deterministic seed by default (`FUZZ_SEED=20261224`, `FUZZ_RUNS=600`).
 * Override via environment variables for overnight fuzz scaling:
 *   FUZZ_SEED=12345 FUZZ_RUNS=5000 npm run test:invariants
 *
 * Provenance: original_book_verified: false.
 */

import { beforeAll, describe, expect, it } from "vitest";
import {
  MATRIX_A_AXES,
  MATRIX_B_AXES,
  MATRIX_C_AXES,
  MATRIX_D_AXES,
  generatePairwiseMatrix,
  runMatrixABonusStackingAndAmf,
  runMatrixBCombatDefenses,
  runMatrixCSizePolymorphReach,
  runMatrixDSpellsAndMetamagic,
  runMatrixEPrivacyFuzzer,
  verifyPairwiseCoverage,
  type MatrixRunResult,
} from "../../tools/corpus-audit/pairwise-matrices";

function formatAnomalies(result: MatrixRunResult): string {
  return result.anomalies
    .slice(0, 10)
    .map(
      (a) =>
        `  [${a.matrix}#${a.rowIndex}] ${a.invariant}: ${a.detail} | row=${JSON.stringify(a.row)}`,
    )
    .join("\n");
}

function assertMatrixClean(result: MatrixRunResult): void {
  expect(
    result.coverage.coveragePct,
    `${result.name} missing pairs: ${result.coverage.missingPairs.slice(0, 5).join("; ")}`,
  ).toBe(100);
  expect(result.coverage.coveredPairs).toBe(result.coverage.totalPairs);
  expect(result.checksRun).toBeGreaterThan(0);
  expect(
    result.anomalies,
    `${result.name} reported ${result.anomalies.length} anomaly(ies):\n${formatAnomalies(result)}`,
  ).toEqual([]);
}

describe("L9: Pairwise Combinatorial Covering Array Generator", () => {
  it("guarantees deterministic 100% T=2 pair coverage across all 4 domain matrices", () => {
    for (const [label, axes] of [
      ["MatrixA", MATRIX_A_AXES],
      ["MatrixB", MATRIX_B_AXES],
      ["MatrixC", MATRIX_C_AXES],
      ["MatrixD", MATRIX_D_AXES],
    ] as const) {
      const run1 = generatePairwiseMatrix(axes);
      const run2 = generatePairwiseMatrix(axes);
      expect(run1, `${label} must be deterministic`).toEqual(run2);

      const cov = verifyPairwiseCoverage(axes, run1);
      expect(cov.missingPairs, `${label} missing pairs`).toEqual([]);
      expect(cov.coveredPairs).toBe(cov.totalPairs);
      expect(cov.coveragePct).toBe(100);
      expect(cov.rowCount).toBeLessThan(cov.cartesianSize);
    }
  });
});

describe("L9: PF1e Real-Engine Pairwise Interaction Matrices", () => {
  it("Matrix A: Bonus stacking, FAQ 2015 double-ability guard, penalties, adapter parity & AMF suppression", () => {
    const res = runMatrixABonusStackingAndAmf();
    assertMatrixClean(res);
  });

  it("Matrix B: Combat defenses, materials, enchantments, swarms, incorporeal & regeneration", () => {
    const res = runMatrixBCombatDefenses();
    assertMatrixClean(res);
  });

  it("Matrix C: Size, polymorph, damage die stepping, reach/Short Haft & 3D elevation bounds", () => {
    const res = runMatrixCSizePolymorphReach();
    assertMatrixClean(res);
  });

  it("Matrix D: Spells, metamagic, rods, caster type, SR thresholds & Selective/Persistent AoE", () => {
    const res = runMatrixDSpellsAndMetamagic();
    assertMatrixClean(res);
  });
});

describe("L9: Matrix E — Zero-Wire GM Privacy Leak Property Fuzzer", () => {
  const seed = Number(process.env.FUZZ_SEED) || 20261224;
  const numRuns = Math.max(500, Number(process.env.FUZZ_RUNS) || 600);
  let res: Awaited<ReturnType<typeof runMatrixEPrivacyFuzzer>>;

  beforeAll(async () => {
    res = await runMatrixEPrivacyFuzzer({ seed, numRuns });
  });

  it("leaks zero canary tokens across 500+ randomized trials (attack card, spell VM, hidden-target sanitizer, forged gmPrivacyMode: false, player hydration)", () => {
    expect(res.positiveControlPassed, "GM positive control must expose true name and DR label").toBe(true);
    expect(
      res.leakedCanaries,
      `Detected canary leak(s) (seed=${res.seed}, runs=${res.numRuns}): ${res.leakedCanaries.slice(0, 5).join("; ")}`,
    ).toEqual([]);
    expect(res.sanitizeTargetLeaks).toEqual([]);
    expect(res.numRuns).toBeGreaterThanOrEqual(500);
    expect(res.totalChecks).toBeGreaterThanOrEqual(res.numRuns * 3);
  });

  it("sanitizePublicSpellResolution redacts NPC caster true name when publicName differs", () => {
    expect(
      res.sanitizeCasterLeaks.length,
      `REAL BUG in module/combat-next/spell-resolver.ts:2120-2128: sanitizePublicSpellResolution leaked ${res.sanitizeCasterLeaks.length} NPC caster true-name canary(ies) when publicName was set (sample: ${res.sanitizeCasterLeaks.slice(0, 3).join(", ")}).`,
    ).toBe(0);
  });
});
