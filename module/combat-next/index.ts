/**
 * PF1e-Next combat automation seam (Phase 1 implemented).
 *
 * Exports Unified Strikes, target-aware ActionResolver, DamagePipeline,
 * and AoE Spell/Shadow/Concentration Resolver.
 */

import type { ShadowedModifierDiagnostic } from "../engine/types";

export const COMBAT_NEXT_STATUS = "phase-1-implemented" as const;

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

export * from "./strike-factory";
export * from "./target-defense-adapter";
export * from "./damage-pipeline";
export * from "./action-resolver";
export {
  type SpellRng,
  type SpellRngInput,
  createSequenceRng as createSpellSequenceRng,
  createSeededRng as createSpellSeededRng,
  type TargetDisposition,
  type TargetFilterMode,
  type SpellSaveResolutionMode,
  normalizeDisposition,
  type TargetSaves,
  type SpellTargetInput,
  type SpellSaveSpec,
  type SpellConditionSpec,
  type ShadowMagicSpellConfig,
  type SpellCasterInput,
  type SpellCastInput,
  type SpellResistanceOutcome,
  type ShadowDisbeliefOutcome,
  type SavingThrowOutcome,
  type AppliedSpellCondition,
  type TargetSpellResolutionState,
  type TargetSpellOutcome,
  type SkippedSpellTarget,
  type SpellCastResolution,
  filterTargetsByDisposition,
  resolveSpellCast,
  applyTargetSrRoll,
  applyTargetSaveRoll,
  resolvePendingNpcTargets,
  type ConcentrationSituation,
  type ConcentrationDCInput,
  type ConcentrationDCResult,
  computeConcentrationDC,
  type ConcentrationCheckInput,
  type ConcentrationCheckResult,
  resolveConcentrationCheck,
  type SpellChatCardOptions,
  type SpellChatConditionActionView,
  type SpellChatTargetRowView,
  type SpellChatDetailRowView,
  type SpellChatCardViewModel,
  buildSpellChatCardViewModel,
} from "./spell-resolver";
export * from "./conditions-next";
export * from "./buff-clock-manager";
export * from "./polymorph-manager";
export * from "./aura-manager";
export * from "./figment-manager";
export * from "./encounter-tuner";
export * from "./maneuver-inheritance";
export * from "./spell-defense-mechanics";
export * from "./universal-monster-rules";
export * from "./demoralize-and-area-effects";
export * from "./tactical-ai/index";
