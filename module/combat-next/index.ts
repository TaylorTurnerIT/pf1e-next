/**
 * PF1e-Next combat automation seam (Phase 1 stub).
 *
 * Reserves stable interfaces for Unified Strikes, target-aware ActionResolver,
 * DamagePipeline, AuraManager, and BuffClockManager.
 */

import type { ShadowedModifierDiagnostic } from "../engine/types";

export const COMBAT_NEXT_STATUS = "phase-1-stub" as const;

export type WeaponGrip = "1h" | "2h" | "offhand" | "thrown" | "natural" | "ranged";

export interface StrikeViewModel {
  readonly id: string;
  readonly label: string;
  readonly sourceItemId: string;
  readonly grip: WeaponGrip;
  readonly iterativeBonuses: readonly number[];
  readonly damageFormula: string;
  readonly critRange: string;
  readonly critMultiplier: number;
  readonly traits: readonly string[];
  readonly shadowed: readonly ShadowedModifierDiagnostic[];
}

export interface DamageResolutionBreakdown {
  readonly rawTotal: number;
  readonly finalTotal: number;
  readonly drBlocked: number;
  readonly energyResistBlocked: number;
  readonly hardnessBlocked: number;
  readonly vulnerabilityMultiplier: number;
}

export interface ActionResolutionOutcome {
  readonly targetTokenId: string;
  readonly hitStatus: "hit" | "critical-hit" | "miss" | "mirror-image-popped" | "concealment-miss";
  readonly damage?: DamageResolutionBreakdown;
}
