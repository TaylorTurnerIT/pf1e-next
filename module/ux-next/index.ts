/**
 * PF1e-Next ApplicationV2 UX seam (Phase 1 implemented).
 *
 * Exports Unified Strikes sheet part, Character-Scoped Stance Bar (Roll Options
 * Dock), and On-Demand Click-to-Inspect Modifier Popover.
 */

import type { PF1BonusType, ShadowedModifierDiagnostic } from "../engine/types";

export const UX_NEXT_STATUS = "phase-1-implemented" as const;

export type RollOptionDockGroup = "stances-and-feats" | "class-modes" | "tactical-situation";

export interface RollOptionDockEntry {
  readonly option: string;
  readonly label: string;
  readonly group: RollOptionDockGroup;
  readonly active: boolean;
  readonly disabledReason?: string;
}

export interface ModifierTooltipEntry {
  readonly label: string;
  readonly sourceTag: string;
  readonly bonusType: PF1BonusType;
  readonly value: number;
  readonly active: boolean;
  readonly shadowedBy?: string;
}

export interface LegalityLinterSummary {
  readonly shadowedCount: number;
  readonly warningCount: number;
  readonly errorCount: number;
  readonly shadowed: readonly ShadowedModifierDiagnostic[];
}

export * from "./sheets/character-sheet";
export * from "./sheets/strikes-part";
export * from "./sheets/roll-options-dock";
export * from "./sheets/npc-compact-sheet";
export * from "./components/modifier-popover";
export * from "./components/portal-tooltip";
export * from "./components/tooltip-catalog";
export * from "./apps/disbelief-tracker";
export * from "./apps/metamagic-drawer";
export * from "./apps/build-inspector";
export * from "./apps/party-monitor";
export * from "./apps/knowledge-check";
export * from "./party/party-sheet-engine";
export * from "./apps/gm-tactical-advisor";
export * from "./apps/character-builder";
export * from "./apps/subsystems-hub";
export * from "./apps/content-resolver";
export * from "./apps/actor-builder-commit-service";
export * from "./apps/feat-spotlight";
export * from "./chat/auto-apply-policy";
export * from "./history/resource-history-engine";
export * from "./sheets/play-mode-helpers";
export {
  REST_8H_DURATION_SECONDS,
  LAST_PREPARED_SPELLS_FLAG,
  normalizePreparedSpellsSnapshot,
  snapshotPreparedSpells,
  buildNonClobberingPreparedSpellsFlagUpdate,
  planKeepYesterdaysPreparations,
  buildSmartRestSummary,
  type ActorItemLike,
  type ActorSnapshotLike,
  type ExpendedSpellSlotEntry,
  type DepletedDailyItemEntry,
  type ExpiringRestBuffEntry,
  type SmartRestSummary,
  type PreparedSpellEntry,
  type LastPreparedSpellsSnapshot,
  type PreparedSpellItemUpdate,
  type CappedPreparationEntry,
  type KeepPreparationsPlan,
} from "./apps/smart-rest-helpers";
export * from "./canvas/tactical-overlays";
export * from "./canvas/gm-tactical-preview-controller";
export * from "./formatters";
export * from "./foundry-bindings";
