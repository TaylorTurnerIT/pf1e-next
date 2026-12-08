import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.spec.ts"],
    exclude: ["node_modules/**", "dist/**", "module/test/**"],
    globals: false,
    passWithNoTests: false,
    reporters: ["default"],
  },
});
