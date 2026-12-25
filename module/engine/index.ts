/**
 * PF1e-Next pure TypeScript algebraic engine entrypoint.
 *
 * Invariant: Zero Foundry VTT globals so all unit, golden-vector, and
 * property-based tests run headlessly in Vitest.
 */

export const PF1E_NEXT_SYSTEM_ID = "pf1-next" as const;
/**
 * Canonical monotonic migration schema version, mirrored from `module/const.mjs`
 * (`MIGRATION_SCHEMA_VERSION`) to keep pure-TS engine modules free of `.mjs` imports.
 */
export const PF1E_NEXT_MIGRATION_SCHEMA_VERSION = "12.0.0" as const;
export const PF1E_NEXT_ENGINE_VERSION = PF1E_NEXT_MIGRATION_SCHEMA_VERSION;

export * from "./types";
export * from "./class-tags";
export * from "./bonus-ledger";
export * from "./deny-dex";
export * from "./legacy-change-reducer";
export * from "./predicate-evaluator";
export * from "./resistance-dr";
export * from "./prerequisite-dag";
export * from "./polymorph-engine";
export * from "./metamagic-resolver";
export * from "./shadow-disbelief";
export * from "./benchpressing-advisor";
export * from "./knowledge-engine";
