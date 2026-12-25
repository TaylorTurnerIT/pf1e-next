import { defineConfig } from "vitest/config";
import { PF1_VITEST_ALIASES } from "./vitest.aliases";

const includeBenchmark = process.argv.some((arg) => arg.includes("pipeline.benchmark"));

export default defineConfig({
  resolve: {
    alias: PF1_VITEST_ALIASES,
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.spec.ts"],
    exclude: [
      "node_modules/**",
      "dist/**",
      "module/test/**",
      "tests/invariants/**",
      "tests/fuzz/**",
      ...(includeBenchmark ? [] : ["tests/rules/pipeline.benchmark.test.ts"]),
    ],
    globals: false,
    passWithNoTests: false,
    testTimeout: process.env.CI ? 30_000 : 10_000,
    hookTimeout: process.env.CI ? 60_000 : 15_000,
    reporters: ["default"],
  },
});
