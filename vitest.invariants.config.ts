import { defineConfig } from "vitest/config";
import { PF1_VITEST_ALIASES } from "./vitest.aliases";

/**
 * Standalone Vitest config for the Lean-grounded invariant test suite (Wave 0 -> Wave 5).
 * Intentionally does NOT use `mergeConfig` against `vitest.config.ts` so the unit suite's
 * `tests/invariants/**` exclusion is never concatenated here.
 */
export default defineConfig({
  resolve: {
    alias: PF1_VITEST_ALIASES,
  },
  test: {
    environment: "node",
    include: ["tests/invariants/**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**"],
    globals: false,
    passWithNoTests: false,
    reporters: ["default"],
  },
});
