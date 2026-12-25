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

export type TempHpDrainPriority = "rage_first" | "eidolon" | "standard";

export interface TempHpSourceEntry {
  readonly sourceTag: string;
  readonly amount: number;
  readonly priority?: TempHpDrainPriority;
}

export interface TempHpDrainResult {
  readonly totalBefore: number;
  readonly totalAfter: number;
  readonly totalConsumed: number;
  readonly remainingSources: Readonly<Record<string, number>>;
  readonly consumedBySource: Readonly<Record<string, number>>;
  readonly eidolonTempHpDepleted: boolean;
  readonly synthesistBanished: boolean;
}

export interface HpAdjustmentActorSnapshot {
  readonly actorId?: string;
  readonly name: string;
  readonly publicName?: string;
  readonly isNpc?: boolean;
  readonly hpCurrent: number;
  readonly hpMax: number;
  readonly hpTemp: number;
  /** Optional active Temp HP breakdown by source tag (CRB pp. 190, 208: same source replaces with max; distinct sources stack). */
  readonly tempHpSources?: Readonly<Record<string, number>>;
  /** Optional explicit drain priority per source tag (`rage_first` -> `eidolon` -> `standard`). */
  readonly tempHpSourcePriorities?: Readonly<Record<string, TempHpDrainPriority>>;
  /** Optional ordered Temp HP entries with explicit per-source priority. */
  readonly tempHpEntries?: readonly TempHpSourceEntry[];
  readonly hpNonlethal: number;
  /** Kineticist active burn points (OA p. 10: `burnPoints * characterLevel` nonlethal is unhealable until 8h rest). */
  readonly burnPoints?: number;
  /** Character level used with `burnPoints` to derive unhealable Burn nonlethal floor. */
  readonly characterLevel?: number;
  /** Explicit unhealable nonlethal floor (e.g. Kineticist Burn `burnPoints * characterLevel`). */
  readonly burnNonlethalFloor?: number;
  readonly isBleeding?: boolean;
  readonly bleedAmount?: number;
  readonly dualHeal?: boolean;
  /** Full PF1e target defenses (`dr`, `energyResistance`, `incorporeal`, `swarmSize`, `regeneration`, `isUndead`, `creatureTypes`, etc.). */
  readonly defenses?: TargetDefenseProfile;
}

export interface HpAdjustmentInput {
  readonly mode: HpAdjustmentMode;
  readonly amount: number;
  readonly damageType?: string;
  readonly traits?: readonly string[];
  readonly isActualAdamantine?: boolean;
  readonly isMagical?: boolean;
  readonly isSpell?: boolean;
  readonly isSpellOrSupernatural?: boolean;
  readonly isWeaponAttack?: boolean;
  readonly isAreaEffect?: boolean;
  readonly isChannelEnergy?: boolean;
  /** Default `true` for `"damage"` and `false` for `"nonlethal"`. */
  readonly resolveDefenses?: boolean;
  /** Default `true` for `"heal"` (CRB p. 566: magical healing stops HP bleed). */
  readonly isMagicalHealing?: boolean;
  /** Defaults to `snapshot.dualHeal ?? true`. */
  readonly dualHeal?: boolean;
  /** Optional source tag for Temp HP stacking (same source takes max; distinct source stacks). */
  readonly sourceTag?: string;
  /** Optional drain priority for an incoming Temp HP source (`rage_first` | `eidolon` | `standard`). */
  readonly tempHpPriority?: TempHpDrainPriority;
  /** Explicit Temp HP stacking mode when `tempHpSources` is not tracked. */
  readonly tempHpStacking?: "same-source-replace" | "different-source-stack";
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
  /** Optional updated Temp HP breakdown by source tag after damage/temp-hp adjustment. */
  readonly tempHpSourcesAfter?: Readonly<Record<string, number>>;
  /** Optional Temp HP amount consumed per source tag according to `rage_first` -> `eidolon` -> `standard`. */
  readonly tempConsumedBySource?: Readonly<Record<string, number>>;
  /** True when a Synthesist Eidolon Temp HP source dropped from `> 0` to `0`, banishing the fused eidolon (UM p. 80). */
  readonly synthesistBanished?: boolean;
  /** Effective Kineticist unhealable Burn nonlethal floor respected during healing. */
  readonly burnNonlethalFloor?: number;
  readonly nonlethalOverflowLethal: number;
  readonly nonlethalTransition: NonlethalThresholdEvaluation;
  readonly bleedCleared: boolean;
  readonly tempHpReplaced: boolean;
  readonly healedAmount?: number;
  readonly healedUndead?: boolean;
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

const TEMP_HP_PRIORITY_ORDER: Readonly<Record<TempHpDrainPriority, number>> = Object.freeze({
  rage_first: 0,
  eidolon: 1,
  standard: 2,
});

/**
 * Classifies a Temp HP source tag into its PF1e RAW drain priority tier:
 * - `rage_first` (PU p. 10: Unchained Rage Temp HP drains first before False Life / Aid).
 * - `eidolon` (UM p. 80: Synthesist Eidolon Temp HP shell; hitting 0 banishes the eidolon).
 * - `standard` (spells & general sources like False Life / Aid / Vampiric Touch).
 */
export function classifyTempHpDrainPriority(
  sourceTag: string,
  explicitPriorities?: Readonly<Record<string, TempHpDrainPriority>>,
): TempHpDrainPriority {
  const norm = String(sourceTag ?? "").trim().toLowerCase();
  if (explicitPriorities) {
    for (const [k, p] of Object.entries(explicitPriorities)) {
      if (k.trim().toLowerCase() === norm) return p;
    }
  }
  if (norm.includes("rage")) return "rage_first";
  if (norm.includes("eidolon") || norm.includes("synthesist")) return "eidolon";
  return "standard";
}

/**
 * Drains tracked Temp HP sources in deterministic PF1e priority order (`rage_first` -> `eidolon` -> `standard`),
 * preserving remaining non-rage sources (`False Life` / `Aid`) and flagging Synthesist banishment when
 * an `eidolon` pool drops from `> 0` to `0` (UM p. 80).
 */
export function drainTempHpByPriority(
  sources: Readonly<Record<string, number>> | readonly TempHpSourceEntry[],
  damageAmount: number,
  explicitPriorities?: Readonly<Record<string, TempHpDrainPriority>>,
): TempHpDrainResult {
  const entries: Array<{ key: string; amount: number; priority: TempHpDrainPriority; index: number }> = [];
  if (Array.isArray(sources)) {
    sources.forEach((entry, idx) => {
      const amt = Math.max(0, toSafeInt(entry.amount, 0));
      if (amt <= 0) return;
      const key = String(entry.sourceTag ?? `source-${idx}`).trim() || `source-${idx}`;
      entries.push({
        key,
        amount: amt,
        priority: entry.priority ?? classifyTempHpDrainPriority(key, explicitPriorities),
        index: idx,
      });
    });
  } else {
    Object.entries(sources).forEach(([key, rawAmt], idx) => {
      const amt = Math.max(0, toSafeInt(rawAmt, 0));
      if (amt <= 0) return;
      entries.push({
        key,
        amount: amt,
        priority: classifyTempHpDrainPriority(key, explicitPriorities),
        index: idx,
      });
    });
  }

  const totalBefore = entries.reduce((s, e) => s + e.amount, 0);
  let remainingDamage = Math.max(0, Math.floor(Number(damageAmount) || 0));
  const sorted = [...entries].sort((a, b) => {
    const pDiff = TEMP_HP_PRIORITY_ORDER[a.priority] - TEMP_HP_PRIORITY_ORDER[b.priority];
    return pDiff !== 0 ? pDiff : a.index - b.index;
  });

  const remainingSources: Record<string, number> = {};
  const consumedBySource: Record<string, number> = {};
  let totalConsumed = 0;
  let hadEidolonTempHp = false;
  let remainingEidolonTempHp = 0;

  for (const item of sorted) {
    if (item.priority === "eidolon" && item.amount > 0) {
      hadEidolonTempHp = true;
    }
    const spent = Math.min(item.amount, remainingDamage);
    const left = item.amount - spent;
    remainingDamage -= spent;
    totalConsumed += spent;
    if (spent > 0) {
      consumedBySource[item.key] = (consumedBySource[item.key] ?? 0) + spent;
    }
    if (left > 0) {
      remainingSources[item.key] = (remainingSources[item.key] ?? 0) + left;
      if (item.priority === "eidolon") {
        remainingEidolonTempHp += left;
      }
    }
  }

  const totalAfter = Math.max(0, totalBefore - totalConsumed);
  const eidolonTempHpDepleted = hadEidolonTempHp && remainingEidolonTempHp === 0;

  return Object.freeze({
    totalBefore,
    totalAfter,
    totalConsumed,
    remainingSources: Object.freeze(remainingSources),
    consumedBySource: Object.freeze(consumedBySource),
    eidolonTempHpDepleted,
    synthesistBanished: eidolonTempHpDepleted,
  });
}

function resolveSnapshotBurnFloor(snapshot: HpAdjustmentActorSnapshot): number {
  const explicit = typeof snapshot.burnNonlethalFloor === "number" && Number.isFinite(snapshot.burnNonlethalFloor)
    ? Math.max(0, Math.floor(snapshot.burnNonlethalFloor))
    : 0;
  const computed = typeof snapshot.burnPoints === "number" && Number.isFinite(snapshot.burnPoints) && snapshot.burnPoints > 0
    ? Math.max(0, Math.floor(snapshot.burnPoints)) * Math.max(1, Math.floor(Number(snapshot.characterLevel ?? 1) || 1))
    : 0;
  return Math.max(explicit, computed);
}

function resolveSnapshotTempEntries(snapshot: HpAdjustmentActorSnapshot): {
  readonly hasTrackedSources: boolean;
  readonly sourcesMap: Record<string, number>;
  readonly prioritiesMap: Record<string, TempHpDrainPriority>;
  readonly trackedSum: number;
} {
  const sourcesMap: Record<string, number> = {};
  const prioritiesMap: Record<string, TempHpDrainPriority> = {
    ...(snapshot.tempHpSourcePriorities ?? {}),
  };
  let hasTrackedSources = false;

  if (snapshot.tempHpEntries && snapshot.tempHpEntries.length > 0) {
    hasTrackedSources = true;
    for (const entry of snapshot.tempHpEntries) {
      const amt = Math.max(0, toSafeInt(entry.amount, 0));
      if (amt <= 0) continue;
      const key = String(entry.sourceTag ?? "").trim();
      if (!key) continue;
      sourcesMap[key] = amt;
      if (entry.priority) prioritiesMap[key] = entry.priority;
    }
  } else if (snapshot.tempHpSources) {
    hasTrackedSources = true;
    for (const [key, val] of Object.entries(snapshot.tempHpSources)) {
      const amt = Math.max(0, toSafeInt(val, 0));
      if (amt > 0) sourcesMap[key] = amt;
    }
  }

  const trackedSum = Object.values(sourcesMap).reduce((s, v) => s + v, 0);
  return { hasTrackedSources, sourcesMap, prioritiesMap, trackedSum };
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
  const trackedTemp = resolveSnapshotTempEntries(snapshot);
  const rawHpTemp = Math.max(0, toSafeInt(snapshot.hpTemp, 0));
  const curTemp = trackedTemp.trackedSum > 0 && rawHpTemp === 0
    ? trackedTemp.trackedSum
    : rawHpTemp;
  const curNonlethal = Math.max(0, toSafeInt(snapshot.hpNonlethal, 0));
  const burnNonlethalFloor = resolveSnapshotBurnFloor(snapshot);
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
      burnNonlethalFloor,
      nonlethalOverflowLethal: 0,
      nonlethalTransition: evaluateNonlethalThresholds(curHp, curNonlethal, curTemp),
      bleedCleared: false,
      tempHpReplaced: false,
      damageType,
      reason,
    });
  }

  const rawAmount = Math.floor(input.amount);
  const hasBleed = Boolean(snapshot.isBleeding || (snapshot.bleedAmount ?? 0) > 0);
  const buildDefenseAttack = () => ({
    parts: [{ amount: rawAmount, damageType }],
    ...(input.traits && input.traits.length > 0 ? { traits: input.traits } : {}),
    ...(input.isActualAdamantine ? { isActualAdamantine: true } : {}),
    ...(typeof input.isMagical === "boolean" ? { isMagical: input.isMagical } : {}),
    ...(typeof input.isSpell === "boolean" ? { isSpell: input.isSpell } : {}),
    ...(typeof input.isSpellOrSupernatural === "boolean" ? { isSpellOrSupernatural: input.isSpellOrSupernatural } : {}),
    ...(typeof input.isWeaponAttack === "boolean" ? { isWeaponAttack: input.isWeaponAttack } : {}),
    ...(typeof input.isAreaEffect === "boolean" ? { isAreaEffect: input.isAreaEffect } : {}),
    ...(typeof input.isChannelEnergy === "boolean" ? { isChannelEnergy: input.isChannelEnergy } : {}),
  });

  if (mode === "damage") {
    let effectiveAmount = rawAmount;
    let defenseReduction = 0;
    let defenseSummary: string | null = null;
    let healedAmount = 0;
    let healedUndead = false;

    if (input.resolveDefenses !== false && snapshot.defenses) {
      const resolved = resolveDamage(buildDefenseAttack(), snapshot.defenses);
      effectiveAmount = Math.max(0, Math.floor(resolved.finalHpDamage));
      healedAmount = Math.max(0, Math.floor(resolved.healedAmount ?? 0));
      healedUndead = Boolean(resolved.healedUndead);
      defenseReduction = rawAmount - effectiveAmount;
      if (healedAmount > 0) {
        defenseSummary = healedUndead
          ? `Negative energy healed undead (+${healedAmount} HP)`
          : `Negative energy healed target (+${healedAmount} HP)`;
      } else if (defenseReduction > 0) {
        defenseSummary = `Defenses absorbed ${defenseReduction} (${rawAmount} -> ${effectiveAmount})`;
      } else if (defenseReduction < 0) {
        defenseSummary = `Vulnerability amplified by +${Math.abs(defenseReduction)} (${rawAmount} -> ${effectiveAmount})`;
      }
    }

    let tempConsumed = healedAmount > 0 ? 0 : Math.min(curTemp, effectiveAmount);
    let afterTemp = curTemp - tempConsumed;
    let tempHpSourcesAfter: Readonly<Record<string, number>> | undefined;
    let tempConsumedBySource: Readonly<Record<string, number>> | undefined;
    let synthesistBanished = false;

    if (healedAmount === 0 && trackedTemp.hasTrackedSources && trackedTemp.trackedSum > 0) {
      const drain = drainTempHpByPriority(
        trackedTemp.sourcesMap,
        effectiveAmount,
        trackedTemp.prioritiesMap,
      );
      tempConsumed = drain.totalConsumed;
      afterTemp = Math.max(0, curTemp - tempConsumed);
      tempHpSourcesAfter = drain.remainingSources;
      tempConsumedBySource = drain.consumedBySource;
      synthesistBanished = drain.synthesistBanished;
    }

    const afterHp = healedAmount > 0
      ? Math.min(maxHp, curHp + healedAmount)
      : curHp - (effectiveAmount - tempConsumed);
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
      ...(tempHpSourcesAfter !== undefined ? { tempHpSourcesAfter, tempConsumedBySource } : {}),
      synthesistBanished,
      burnNonlethalFloor,
      nonlethalOverflowLethal: 0,
      nonlethalTransition: evaluateNonlethalThresholds(afterHp, curNonlethal, afterTemp),
      bleedCleared: false,
      tempHpReplaced: false,
      ...(healedAmount > 0 ? { healedAmount, healedUndead } : {}),
      damageType,
      reason,
    });
  }

  if (mode === "heal") {
    const dualHeal = input.dualHeal ?? snapshot.dualHeal ?? true;
    const isMagical = input.isMagicalHealing !== false;
    const afterHp = Math.min(maxHp, curHp + rawAmount);
    const effectiveHeal = Math.max(0, afterHp - curHp);
    // OA p. 10: Kineticist Burn nonlethal (`burnPoints * characterLevel`) cannot be healed until 8h rest.
    const unhealableFloor = Math.min(curNonlethal, burnNonlethalFloor);
    const afterNonlethal = dualHeal
      ? Math.max(unhealableFloor, curNonlethal - rawAmount)
      : curNonlethal;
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
      burnNonlethalFloor,
      nonlethalOverflowLethal: 0,
      nonlethalTransition: evaluateNonlethalThresholds(afterHp, afterNonlethal, curTemp),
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
    let healedAmount = 0;
    let healedUndead = false;

    if (input.resolveDefenses === true && snapshot.defenses) {
      const resolved = resolveDamage(buildDefenseAttack(), snapshot.defenses);
      effectiveAmount = Math.max(0, Math.floor(resolved.finalHpDamage));
      healedAmount = Math.max(0, Math.floor(resolved.healedAmount ?? 0));
      healedUndead = Boolean(resolved.healedUndead);
      defenseReduction = rawAmount - effectiveAmount;
      if (healedAmount > 0) {
        defenseSummary = healedUndead
          ? `Negative energy healed undead (+${healedAmount} HP)`
          : `Negative energy healed target (+${healedAmount} HP)`;
      } else if (defenseReduction > 0) {
        defenseSummary = `Defenses absorbed ${defenseReduction} (${rawAmount} -> ${effectiveAmount})`;
      } else if (defenseReduction < 0) {
        defenseSummary = `Vulnerability amplified by +${Math.abs(defenseReduction)} (${rawAmount} -> ${effectiveAmount})`;
      }
    }

    const nonlethalRoom = Math.max(0, maxHp - curNonlethal);
    const appliedNonlethal = healedAmount > 0 ? 0 : Math.min(nonlethalRoom, effectiveAmount);
    const overflowLethal = healedAmount > 0 ? 0 : Math.max(0, effectiveAmount - appliedNonlethal);
    let tempConsumed = Math.min(curTemp, overflowLethal);
    let afterTemp = curTemp - tempConsumed;
    let tempHpSourcesAfter: Readonly<Record<string, number>> | undefined;
    let tempConsumedBySource: Readonly<Record<string, number>> | undefined;
    let synthesistBanished = false;

    if (overflowLethal > 0 && trackedTemp.hasTrackedSources && trackedTemp.trackedSum > 0) {
      const drain = drainTempHpByPriority(
        trackedTemp.sourcesMap,
        overflowLethal,
        trackedTemp.prioritiesMap,
      );
      tempConsumed = drain.totalConsumed;
      afterTemp = Math.max(0, curTemp - tempConsumed);
      tempHpSourcesAfter = drain.remainingSources;
      tempConsumedBySource = drain.consumedBySource;
      synthesistBanished = drain.synthesistBanished;
    }

    const afterHp = healedAmount > 0
      ? Math.min(maxHp, curHp + healedAmount)
      : curHp - (overflowLethal - tempConsumed);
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
      ...(tempHpSourcesAfter !== undefined ? { tempHpSourcesAfter, tempConsumedBySource } : {}),
      synthesistBanished,
      burnNonlethalFloor,
      nonlethalOverflowLethal: overflowLethal,
      nonlethalTransition: evaluateNonlethalThresholds(afterHp, afterNonlethal, afterTemp),
      bleedCleared: false,
      tempHpReplaced: false,
      ...(healedAmount > 0 ? { healedAmount, healedUndead } : {}),
      damageType: "nonlethal",
      reason,
    });
  }

  // mode === "temp-hp" (CRB pp. 190, 208: same source takes max; distinct sources stack)
  let afterTemp: number;
  let tempHpReplaced: boolean;
  let tempHpSourcesAfter: Readonly<Record<string, number>> | undefined;
  const normalizedTag = typeof input.sourceTag === "string" ? input.sourceTag.trim().toLowerCase() : "";

  if (input.tempHpStacking === "same-source-replace") {
    afterTemp = Math.max(curTemp, rawAmount);
    tempHpReplaced = rawAmount > curTemp;
  } else if (input.tempHpStacking === "different-source-stack") {
    afterTemp = curTemp + rawAmount;
    tempHpReplaced = rawAmount > 0;
    if (trackedTemp.hasTrackedSources || normalizedTag) {
      const nextMap: Record<string, number> = { ...trackedTemp.sourcesMap };
      if (!trackedTemp.hasTrackedSources && curTemp > 0) {
        nextMap.existing = curTemp;
      }
      const key = input.sourceTag?.trim() || "incoming";
      nextMap[key] = (nextMap[key] ?? 0) + rawAmount;
      tempHpSourcesAfter = Object.freeze(nextMap);
    }
  } else if (normalizedTag) {
    const nextMap: Record<string, number> = { ...trackedTemp.sourcesMap };
    if (!trackedTemp.hasTrackedSources && curTemp > 0) {
      nextMap.existing = curTemp;
    }
    let matchedKey: string | undefined;
    let existingForTag: number | undefined;
    for (const [k, v] of Object.entries(nextMap)) {
      if (k.trim().toLowerCase() === normalizedTag) {
        matchedKey = k;
        existingForTag = Math.max(0, toSafeInt(v, 0));
        break;
      }
    }
    if (existingForTag !== undefined && matchedKey !== undefined) {
      // Same source: keep higher value (CRB p. 208, e.g. False Life + False Life)
      const best = Math.max(existingForTag, rawAmount);
      const delta = Math.max(0, best - existingForTag);
      nextMap[matchedKey] = best;
      afterTemp = curTemp + delta;
      tempHpReplaced = delta > 0;
    } else {
      // Distinct source: stacks cleanly (CRB p. 208, e.g. Aid + False Life + Unchained Rage)
      nextMap[input.sourceTag!.trim()] = rawAmount;
      afterTemp = curTemp + rawAmount;
      tempHpReplaced = rawAmount > 0;
    }
    tempHpSourcesAfter = Object.freeze(nextMap);
  } else {
    afterTemp = Math.max(curTemp, rawAmount);
    tempHpReplaced = rawAmount > curTemp;
  }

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
    ...(tempHpSourcesAfter !== undefined ? { tempHpSourcesAfter } : {}),
    synthesistBanished: false,
    burnNonlethalFloor,
    nonlethalOverflowLethal: 0,
    nonlethalTransition: evaluateNonlethalThresholds(curHp, curNonlethal, afterTemp),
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

  const nonlethalHealed = Math.max(0, preview.before.nonlethal - preview.after.nonlethal);
  const modeVerb = preview.mode === "damage"
    ? ((preview.healedAmount ?? 0) > 0
      ? `Healed +${preview.healedAmount} HP (negative energy)`
      : `Took ${preview.effectiveAmount} ${preview.damageType !== "untyped" ? `${preview.damageType} ` : ""}damage`)
    : preview.mode === "heal"
      ? (preview.effectiveAmount === 0 && nonlethalHealed > 0
        ? `Healed ${nonlethalHealed} nonlethal damage`
        : `Healed +${preview.effectiveAmount} HP`)
      : preview.mode === "nonlethal"
        ? `Took ${preview.effectiveAmount} nonlethal damage`
        : preview.tempHpReplaced
          ? (preview.before.temp > 0 && preview.after.temp === preview.before.temp + preview.rawAmount
            ? `Gained +${preview.rawAmount} Temp HP (total ${preview.after.temp})`
            : `Gained ${preview.after.temp} Temp HP`)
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
