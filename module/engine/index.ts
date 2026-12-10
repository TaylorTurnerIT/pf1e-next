/**
 * PF1e-Next pure TypeScript algebraic engine entrypoint.
 *
 * Invariant: Zero Foundry VTT globals so all unit, golden-vector, and
 * property-based tests run headlessly in Vitest.
 */

export const PF1E_NEXT_SYSTEM_ID = "pf1-next" as const;
export const PF1E_NEXT_ENGINE_VERSION = "12.0.0-next.0" as const;

export * from "./types";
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
