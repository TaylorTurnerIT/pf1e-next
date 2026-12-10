import { expect } from "vitest";

/**
 * Structural Defect-Witness Harness (Spec v2.5 §8 Wave 0).
 *
 * Unlike bare `it.fails(...)`, which silently passes if an unrelated `TypeError` or
 * import error throws before the assertion, `expectDefectWitness` executes inside a
 * normal `it(...)` test and proves BOTH:
 *   1. The real production seam ran cleanly and produced `observed` strictly differing
 *      from the target specification result (`specExpected`).
 *   2. `observed` structurally equals the exact documented pre-fix `baselineDefect`.
 *
 * The moment an enforcement wave fixes the defect so `observed` matches `specExpected`,
 * this witness fails loudly, forcing explicit promotion to `expect(observed).toEqual(specExpected)`.
 * Wave 5 verifies zero remaining calls to `expectDefectWitness` under `tests/invariants/`.
 */
export function expectDefectWitness<T>(
  observed: T,
  specExpected: T,
  baselineDefect: T,
  defectId: string,
): void {
  expect(
    observed,
    `[${defectId}] Observed value now matches specExpected — promote this witness to a direct expect(...).toEqual(specExpected) assertion!`,
  ).not.toEqual(specExpected);
  expect(
    observed,
    `[${defectId}] Observed value drifted from documented baselineDefect without matching specExpected.`,
  ).toEqual(baselineDefect);
}
