/**
 * PF1e-Next compatibility seam: LegacyChangeAdapter & official `pf1` Importer.
 *
 * Preserves side-by-side operation with official `pf1` worlds while documenting
 * upstream path and namespace seams to migrate incrementally without churn.
 */

import { DEFAULT_PROVENANCE, type PF1RuleElementSource } from "../engine/types";

export const COMPAT_SEAM_STATUS = "phase-0a-scaffold" as const;
export const LEGACY_SYSTEM_ID = "pf1" as const;
export const NEXT_SYSTEM_ID = "pf1-next" as const;
export { DEFAULT_PROVENANCE };

export interface LegacyChangeInput {
  readonly id?: string;
  readonly formula: string;
  readonly target: string;
  readonly type: string;
  readonly operator?: "add" | "set";
  readonly priority?: number | null;
}

export interface LegacyChangeAdapterResult {
  readonly rules: PF1RuleElementSource[];
  readonly warnings: string[];
}

/**
 * Contract for lifting legacy `pf1` item `system.changes`, `changeFlags`,
 * `dr`, and `eres` into ephemeral Rule Elements during Stage 1.
 */
export interface LegacyChangeAdapter {
  adaptItemChanges(
    itemTag: string,
    itemName: string,
    changes: readonly LegacyChangeInput[],
  ): LegacyChangeAdapterResult;
}

export type Pf1ImportKind = "world" | "actor" | "item" | "pack";

export interface Pf1ImportPlan {
  readonly kind: Pf1ImportKind;
  readonly sourceSystemId: typeof LEGACY_SYSTEM_ID;
  readonly targetSystemId: typeof NEXT_SYSTEM_ID;
  readonly preserveLegacyBackupFlag: true;
  readonly dryRun: boolean;
}

export interface Pf1ImportResult {
  readonly importedCount: number;
  readonly rewrittenUuidCount: number;
  readonly warnings: readonly string[];
  readonly original_book_verified: false;
}

/**
 * Contract for the reversible `pf1` -> `pf1-next` world/actor/pack importer.
 */
export interface Pf1WorldImporter {
  planImport(kind: Pf1ImportKind, dryRun?: boolean): Pf1ImportPlan;
  executeImport(plan: Pf1ImportPlan, documents: readonly Record<string, unknown>[]): Pf1ImportResult;
}

/**
 * Documented upstream compatibility seams deferred past Wave 0A to keep
 * upstream merge churn near zero until Foundry runtime cutover.
 */
export const UPSTREAM_COMPAT_SEAMS = Object.freeze({
  manifestSystemId: NEXT_SYSTEM_ID,
  legacyAssetPrefix: `systems/${LEGACY_SYSTEM_ID}/`,
  nextAssetPrefix: `systems/${NEXT_SYSTEM_ID}/`,
  legacySettingsNamespace: LEGACY_SYSTEM_ID,
  notes: [
    "Upstream module/, public/templates/, and packs/ retain systems/pf1/ paths until runtime compatibility bridging is wired in Phase 0B/1.",
    "Upstream game.settings and DocumentSheetConfig registrations currently keep the 'pf1' namespace to avoid breaking legacy module imports.",
  ],
});
