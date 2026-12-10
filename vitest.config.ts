import { defineConfig } from "vitest/config";
import { PF1_VITEST_ALIASES } from "./vitest.aliases";

export default defineConfig({
  resolve: {
    alias: PF1_VITEST_ALIASES,
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.spec.ts"],
    exclude: ["node_modules/**", "dist/**", "module/test/**", "tests/invariants/**"],
    globals: false,
    passWithNoTests: false,
    reporters: ["default"],
  },
});
