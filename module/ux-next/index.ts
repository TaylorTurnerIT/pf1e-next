/**
 * PF1e-Next ApplicationV2 UX seam (Phase 1 / Phase 3 stub).
 *
 * Reserves stable interfaces for WotR-inspired hoverable bonus tooltips,
 * the persistent Roll Options Dock, Guided Builder, and Legality Linter.
 */

import type { PF1BonusType, ShadowedModifierDiagnostic } from "../engine/types";

export const UX_NEXT_STATUS = "phase-1-3-stub" as const;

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
