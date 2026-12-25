import { defineConfig } from "vitest/config";
import { PF1_VITEST_ALIASES } from "./vitest.aliases";

/**
 * Standalone Vitest config for deterministic blocking property-based fuzz suites (`tests/fuzz/`).
 * Intentionally does NOT use `mergeConfig` against `vitest.config.ts` so the unit suite's
 * `tests/fuzz/**` exclusion is never concatenated here.
 */
export default defineConfig({
  resolve: {
    alias: PF1_VITEST_ALIASES,
  },
  test: {
    environment: "node",
    include: ["tests/fuzz/**/*.fuzz.test.ts"],
    exclude: ["node_modules/**", "dist/**"],
    globals: false,
    passWithNoTests: false,
    reporters: ["default"],
  },
});
