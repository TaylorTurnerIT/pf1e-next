/**
 * PF1e-Next compatibility seam: LegacyChangeAdapter, UuidRewriter, and
 * reversible official `pf1` World/Actor/Item/Pack Importer.
 *
 * Preserves side-by-side operation with official `pf1` worlds while lifting
 * legacy data into canonical PF1e-Next Rule Elements without mutating legacy fields.
 *
 * Pure TypeScript only — imports shared types from `../engine/types` ONLY.
 */

import { DEFAULT_PROVENANCE } from "../engine/types";

export const COMPAT_SEAM_STATUS = "phase-0a-scaffold" as const;
export const COMPAT_IMPORTER_STATUS = "phase-0b-importer-ready" as const;
export const LEGACY_SYSTEM_ID = "pf1" as const;
export const NEXT_SYSTEM_ID = "pf1-next" as const;
export { DEFAULT_PROVENANCE };

export {
  LegacyChangeAdapter,
  defaultLegacyChangeAdapter,
  adaptLegacyItem,
  adaptLegacyItemChanges,
  normalizeLegacyBonusType,
  normalizeLegacyTarget,
  parseStaticNumericFormula,
  slugifyItemTag,
  type LegacyActorTraitsInput,
  type LegacyAdapterDiagnostic,
  type LegacyChangeAdapterResult,
  type LegacyChangeFlagsInput,
  type LegacyChangeInput,
  type LegacyContextNoteInput,
  type LegacyDiagnosticCode,
  type LegacyDiagnosticSeverity,
  type LegacyItemDocumentInput,
  type LegacyItemSystemInput,
  type LegacyResistanceEntryInput,
  type LegacyResistanceFieldInput,
  type LegacyScriptCallInput,
  type LegacyTraitListInput,
  type NormalizedBonusTypeResult,
  type NormalizedTargetResult,
} from "./legacy-change-adapter";

export {
  KNOWN_PF1_NEXT_PACKS,
  LEGACY_PF1_PACK_RENAMES,
  PF1_PACK_DOCUMENT_TYPES,
  UuidRewriter,
  defaultUuidRewriter,
  rewriteDocumentUuids,
  rewriteStringReferences,
  type BrokenLegacyLink,
  type BrokenLegacyLinkReason,
  type PreservedExternalRef,
  type RewriteKind,
  type UuidRewriteRecord,
  type UuidRewriteResult,
  type UuidRewriterOptions,
} from "./uuid-rewriter";

export {
  IMPORTER_SCHEMA_VERSION,
  LEGACY_BACKUP_NAMESPACE,
  Pf1Importer,
  canRollbackDocument,
  defaultPf1Importer,
  importPf1Actor,
  importPf1ContentItems,
  importPf1Document,
  importPf1Item,
  importPf1World,
  importStatblockLibraryEntry,
  previewImportMigration,
  rollbackImportedDocument,
  rollbackImportedWorld,
  type ActorMigrationPreview,
  type ImportMigrationPreview,
  type ImportSourceFormat,
  type ImportStatSnapshot,
  type ImportStatSummary,
  type ImportedDocumentResult,
  type ImportedWorldResult,
  type LegacyBackupMetadata,
  type MigrationAlert,
  type MigrationAlertCategory,
  type MigrationAlertSeverity,
  type Pf1ImportExecutionResult,
  type Pf1ImportKind,
  type Pf1ImportOptions,
  type Pf1ImportPlan,
  type Pf1ImportResult,
  type Pf1NextBackupFlagEnvelope,
  type Pf1WorldBundleInput,
  type Pf1WorldImporter,
  type StatblockLibraryEntryInput,
} from "./pf1-importer";

export * from "./roguelike-bridge";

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
