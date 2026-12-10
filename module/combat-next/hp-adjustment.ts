/**
 * Pure-TypeScript Tracked Manual Damage & Healing Engine (`± HP` Popover).
 *
 * Zero Foundry VTT globals. Provides a single audited, previewable pipeline for manual
 * damage, healing, nonlethal damage, and temporary HP adjustments outside automated
 * attack/spell rolls:
 * - Routes manual damage through canonical `resolveDamage` (DR/ER/Immunity/Vulnerability/Hardness)
 *   when `resolveDefenses` is enabled.
 * - Enforces PF1e RAW Temp HP absorption (CRB p. 190) and non-stacking Temp HP (`max(cur, incoming)`).
 * - Enforces PF1e RAW dual-healing parity (`dualHeal` heals nonlethal alongside lethal HP).
 * - Enforces PF1e CRB p. 191 nonlethal thresholds (`=== HP` Staggered, `> HP` Unconscious)
 *   and lethal overflow past `hpMax`.
 * - Flags PF1e CRB p. 566 HP Bleed stop on magical healing.
 * - Produces privacy-safe audit chat cards (never leaking exact NPC HP or defenses to players
 *   when GM Privacy Mode is active).
 *
 * Provenance: original_book_verified: false.
 */

import {
  resolveDamage,
  type TargetDefenseProfile,
} from "../engine/resistance-dr";
import {
  evaluateNonlethalThresholds,
  type NonlethalThresholdEvaluation,
} from "./conditions-next";

export type HpAdjustmentMode = "damage" | "heal" | "nonlethal" | "temp-hp";

export const HP_ADJUST_DAMAGE_TYPES = Object.freeze([
  { value: "untyped", label: "Untyped" },
  { value: "bludgeoning", label: "Bludgeoning" },
  { value: "piercing", label: "Piercing" },
  { value: "slashing", label: "Slashing" },
  { value: "fire", label: "Fire" },
  { value: "cold", label: "Cold" },
  { value: "electricity", label: "Electricity" },
  { value: "acid", label: "Acid" },
  { value: "sonic", label: "Sonic" },
  { value: "force", label: "Force" },
  { value: "positive", label: "Positive" },
  { value: "negative", label: "Negative" },
] as const);

export interface HpAdjustmentActorSnapshot {
  readonly actorId?: string;
  readonly name: string;
  readonly publicName?: string;
  readonly isNpc?: boolean;
  readonly hpCurrent: number;
  readonly hpMax: number;
  readonly hpTemp: number;
  readonly hpNonlethal: number;
  readonly isBleeding?: boolean;
  readonly bleedAmount?: number;
  readonly dualHeal?: boolean;
  readonly defenses?: TargetDefenseProfile;
}

export interface HpAdjustmentInput {
  readonly mode: HpAdjustmentMode;
  readonly amount: number;
  readonly damageType?: string;
  readonly traits?: readonly string[];
  readonly isActualAdamantine?: boolean;
  /** Default `true` for `"damage"` and `false` for `"nonlethal"`. */
  readonly resolveDefenses?: boolean;
  /** Default `true` for `"heal"` (CRB p. 566: magical healing stops HP bleed). */
  readonly isMagicalHealing?: boolean;
  /** Defaults to `snapshot.dualHeal ?? true`. */
  readonly dualHeal?: boolean;
  readonly reason?: string;
}

export interface HpStateValues {
  readonly hp: number;
  readonly max: number;
  readonly temp: number;
  readonly nonlethal: number;
}

export interface HpAdjustmentPreview {
  readonly valid: boolean;
  readonly validationError: string | null;
  readonly mode: HpAdjustmentMode;
  readonly rawAmount: number;
  readonly effectiveAmount: number;
  readonly defenseReduction: number;
  readonly defenseSummary: string | null;
  readonly before: HpStateValues;
  readonly after: HpStateValues;
  readonly tempConsumed: number;
  readonly nonlethalOverflowLethal: number;
  readonly nonlethalTransition: NonlethalThresholdEvaluation;
  readonly bleedCleared: boolean;
  readonly tempHpReplaced: boolean;
  readonly damageType: string;
  readonly reason: string;
}

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function toSafeInt(val: number | undefined, fallback = 0): number {
  return typeof val === "number" && Number.isFinite(val) ? Math.trunc(val) : fallback;
}

/**
 * Computes a deterministic, non-mutating before/after preview for a tracked manual HP adjustment.
 */
export function previewTrackedHpAdjustment(
  snapshot: HpAdjustmentActorSnapshot,
  input: HpAdjustmentInput,
): HpAdjustmentPreview {
  const mode: HpAdjustmentMode = input.mode;
  const curHp = toSafeInt(snapshot.hpCurrent, 0);
  const maxHp = Math.max(0, toSafeInt(snapshot.hpMax, curHp));
  const curTemp = Math.max(0, toSafeInt(snapshot.hpTemp, 0));
  const curNonlethal = Math.max(0, toSafeInt(snapshot.hpNonlethal, 0));
  const before: HpStateValues = Object.freeze({
    hp: curHp,
    max: maxHp,
    temp: curTemp,
    nonlethal: curNonlethal,
  });

  const reason = String(input.reason ?? "").trim();
  const damageType = String(input.damageType ?? "untyped").trim().toLowerCase() || "untyped";

  if (!Number.isFinite(input.amount) || Math.floor(input.amount) <= 0) {
    return Object.freeze({
      valid: false,
      validationError: "Enter a positive whole number.",
      mode,
      rawAmount: 0,
      effectiveAmount: 0,
      defenseReduction: 0,
      defenseSummary: null,
      before,
      after: before,
      tempConsumed: 0,
      nonlethalOverflowLethal: 0,
      nonlethalTransition: evaluateNonlethalThresholds(curHp, curNonlethal),
      bleedCleared: false,
      tempHpReplaced: false,
      damageType,
      reason,
    });
  }

  const rawAmount = Math.floor(input.amount);
  const hasBleed = Boolean(snapshot.isBleeding || (snapshot.bleedAmount ?? 0) > 0);

  if (mode === "damage") {
    let effectiveAmount = rawAmount;
    let defenseReduction = 0;
    let defenseSummary: string | null = null;

    if (input.resolveDefenses !== false && snapshot.defenses) {
      const resolved = resolveDamage(
        {
          parts: [{ amount: rawAmount, damageType }],
          ...(input.traits && input.traits.length > 0 ? { traits: input.traits } : {}),
          ...(input.isActualAdamantine ? { isActualAdamantine: true } : {}),
        },
        snapshot.defenses,
      );
      effectiveAmount = Math.max(0, Math.floor(resolved.finalHpDamage));
      defenseReduction = rawAmount - effectiveAmount;
      if (defenseReduction > 0) {
        defenseSummary = `Defenses absorbed ${defenseReduction} (${rawAmount} -> ${effectiveAmount})`;
      } else if (defenseReduction < 0) {
        defenseSummary = `Vulnerability amplified by +${Math.abs(defenseReduction)} (${rawAmount} -> ${effectiveAmount})`;
      }
    }

    const tempConsumed = Math.min(curTemp, effectiveAmount);
    const afterTemp = curTemp - tempConsumed;
    const afterHp = curHp - (effectiveAmount - tempConsumed);
    const after: HpStateValues = Object.freeze({
      hp: afterHp,
      max: maxHp,
      temp: afterTemp,
      nonlethal: curNonlethal,
    });

    return Object.freeze({
      valid: true,
      validationError: null,
      mode,
      rawAmount,
      effectiveAmount,
      defenseReduction,
      defenseSummary,
      before,
      after,
      tempConsumed,
      nonlethalOverflowLethal: 0,
      nonlethalTransition: evaluateNonlethalThresholds(afterHp, curNonlethal),
      bleedCleared: false,
      tempHpReplaced: false,
      damageType,
      reason,
    });
  }

  if (mode === "heal") {
    const dualHeal = input.dualHeal ?? snapshot.dualHeal ?? true;
    const isMagical = input.isMagicalHealing !== false;
    const afterHp = Math.min(maxHp, curHp + rawAmount);
    const effectiveHeal = Math.max(0, afterHp - curHp);
    const afterNonlethal = dualHeal ? Math.max(0, curNonlethal - rawAmount) : curNonlethal;
    const bleedCleared = isMagical && hasBleed;

    const after: HpStateValues = Object.freeze({
      hp: afterHp,
      max: maxHp,
      temp: curTemp,
      nonlethal: afterNonlethal,
    });

    return Object.freeze({
      valid: true,
      validationError: null,
      mode,
      rawAmount,
      effectiveAmount: effectiveHeal,
      defenseReduction: 0,
      defenseSummary: null,
      before,
      after,
      tempConsumed: 0,
      nonlethalOverflowLethal: 0,
      nonlethalTransition: evaluateNonlethalThresholds(afterHp, afterNonlethal),
      bleedCleared,
      tempHpReplaced: false,
      damageType: "healing",
      reason,
    });
  }

  if (mode === "nonlethal") {
    let effectiveAmount = rawAmount;
    let defenseReduction = 0;
    let defenseSummary: string | null = null;

    if (input.resolveDefenses === true && snapshot.defenses) {
      const resolved = resolveDamage(
        {
          parts: [{ amount: rawAmount, damageType }],
          ...(input.traits && input.traits.length > 0 ? { traits: input.traits } : {}),
        },
        snapshot.defenses,
      );
      effectiveAmount = Math.max(0, Math.floor(resolved.finalHpDamage));
      defenseReduction = rawAmount - effectiveAmount;
      if (defenseReduction > 0) {
        defenseSummary = `Defenses absorbed ${defenseReduction} (${rawAmount} -> ${effectiveAmount})`;
      }
    }

    const nonlethalRoom = Math.max(0, maxHp - curNonlethal);
    const appliedNonlethal = Math.min(nonlethalRoom, effectiveAmount);
    const overflowLethal = Math.max(0, effectiveAmount - appliedNonlethal);
    const tempConsumed = Math.min(curTemp, overflowLethal);
    const afterTemp = curTemp - tempConsumed;
    const afterHp = curHp - (overflowLethal - tempConsumed);
    const afterNonlethal = curNonlethal + appliedNonlethal;

    const after: HpStateValues = Object.freeze({
      hp: afterHp,
      max: maxHp,
      temp: afterTemp,
      nonlethal: afterNonlethal,
    });

    return Object.freeze({
      valid: true,
      validationError: null,
      mode,
      rawAmount,
      effectiveAmount,
      defenseReduction,
      defenseSummary,
      before,
      after,
      tempConsumed,
      nonlethalOverflowLethal: overflowLethal,
      nonlethalTransition: evaluateNonlethalThresholds(afterHp, afterNonlethal),
      bleedCleared: false,
      tempHpReplaced: false,
      damageType: "nonlethal",
      reason,
    });
  }

  // mode === "temp-hp" (CRB p. 190: temporary HP from overlapping sources does NOT stack — keep higher)
  const afterTemp = Math.max(curTemp, rawAmount);
  const tempHpReplaced = rawAmount > curTemp;
  const after: HpStateValues = Object.freeze({
    hp: curHp,
    max: maxHp,
    temp: afterTemp,
    nonlethal: curNonlethal,
  });

  return Object.freeze({
    valid: true,
    validationError: null,
    mode,
    rawAmount,
    effectiveAmount: Math.max(0, afterTemp - curTemp),
    defenseReduction: 0,
    defenseSummary: null,
    before,
    after,
    tempConsumed: 0,
    nonlethalOverflowLethal: 0,
    nonlethalTransition: evaluateNonlethalThresholds(curHp, curNonlethal),
    bleedCleared: false,
    tempHpReplaced,
    damageType: "temp-hp",
    reason,
  });
}

export interface TrackedHpAuditCard {
  readonly html: string;
  readonly summaryLine: string;
  readonly whisperToGmOnly: boolean;
}

/**
 * Formats a compact, privacy-aware tracked HP audit chat card.
 * Under GM Privacy Mode, NPC cards whisper exact HP/defense numbers strictly to GMs
 * and omit raw NPC HP totals from any player-visible view.
 */
export function formatTrackedHpAuditCard(
  snapshot: HpAdjustmentActorSnapshot,
  preview: HpAdjustmentPreview,
  options: { readonly gmPrivacyMode?: boolean; readonly viewer?: "gm" | "player" } = {},
): TrackedHpAuditCard {
  const isNpc = Boolean(snapshot.isNpc);
  const gmPrivacy = options.gmPrivacyMode !== false;
  const whisperToGmOnly = isNpc && gmPrivacy;
  const redactNumbers = isNpc && gmPrivacy && options.viewer === "player";

  const displayName = redactNumbers
    ? (snapshot.publicName ?? "Target")
    : snapshot.name;

  const modeVerb = preview.mode === "damage"
    ? `Took ${preview.effectiveAmount} ${preview.damageType !== "untyped" ? `${preview.damageType} ` : ""}damage`
    : preview.mode === "heal"
      ? `Healed +${preview.effectiveAmount} HP`
      : preview.mode === "nonlethal"
        ? `Took ${preview.effectiveAmount} nonlethal damage`
        : preview.tempHpReplaced
          ? `Gained ${preview.after.temp} Temp HP`
          : `Kept existing ${preview.after.temp} Temp HP (higher than ${preview.rawAmount})`;

  const lines: string[] = [];
  if (redactNumbers) {
    const publicVerb = preview.mode === "damage"
      ? "Took damage"
      : preview.mode === "heal"
        ? "Recovered health"
        : preview.mode === "nonlethal"
          ? "Took nonlethal damage"
          : "Adjusted temporary protection";
    lines.push(publicVerb);
  } else {
    lines.push(`${modeVerb} (HP ${preview.before.hp}/${preview.before.max} → ${preview.after.hp}/${preview.after.max})`);
    if (preview.tempConsumed > 0) {
      lines.push(`Temp HP absorbed ${preview.tempConsumed} (${preview.before.temp} → ${preview.after.temp})`);
    } else if (preview.before.temp !== preview.after.temp) {
      lines.push(`Temp HP: ${preview.before.temp} → ${preview.after.temp}`);
    }
    if (preview.before.nonlethal !== preview.after.nonlethal) {
      lines.push(`Nonlethal: ${preview.before.nonlethal} → ${preview.after.nonlethal}`);
    }
    if (preview.defenseSummary) {
      lines.push(preview.defenseSummary);
    }
    if (preview.bleedCleared) {
      lines.push("Bleed stopped by magical healing.");
    }
    if (preview.nonlethalTransition.conditionToApply === "staggered") {
      lines.push("Nonlethal equals current HP: Staggered.");
    } else if (preview.nonlethalTransition.conditionToApply === "unconscious") {
      lines.push("Nonlethal exceeds current HP: Unconscious.");
    }
  }

  if (preview.reason) {
    lines.push(`Note: ${preview.reason}`);
  }

  const summaryLine = `${displayName}: ${lines[0] ?? modeVerb}`;
  const html = [
    `<div class="pf1-next-card pf1-next-hp-audit-card" data-mode="${escapeHtml(preview.mode)}">`,
    `<header class="card-header"><div class="spell-heading"><h3 class="spell-name">${escapeHtml(displayName)} — Tracked HP</h3></div></header>`,
    `<ul class="detail-lines">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>`,
    "</div>",
  ].join("");

  return Object.freeze({
    html,
    summaryLine,
    whisperToGmOnly,
  });
}
