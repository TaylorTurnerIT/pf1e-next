/**
 * PF1e-Next Generalized Class Actions Engine (Wave 12).
 *
 * Pure-TypeScript domain layer (zero Foundry VTT globals) implementing the 6 generalized
 * high-frequency PF1e class action shapes under strict Paizo 1PP RAW (`original_book_verified: false`):
 * 1. `ResourceBackedMode` / `ResourcePoolTransaction` (Rage/Unchained Rage/Bloodrage, Smite Evil,
 *    Bardic Performance, Inquisitor Judgment & Bane, Alchemist Mutagen, Fighter Armor/Weapon Training,
 *    Monk Ki Pool & Stunning Fist).
 * 2. `WeaponEnhancementBudget` (Magus Arcane Pool numeric + special abilities within +5 enh / +10 total
 *    cap; Inquisitor Bane +2 effective enhancement & non-stacking guard).
 * 3. `SpellWeaponDelivery` (Magus Spellstrike: weapon threat range + strict x2 spell crit cap +
 *    Spell Combat integration).
 * 4. `EnergyBurstAction` (Cleric Channel Energy exclusive polarity + Selective Channeling + Channel
 *    Resistance; Paladin Lay on Hands swift self / standard touch + Mercies; Alchemist Splash Bombs +
 *    Precise Bombs).
 * 5. `CombatReactionTrigger` (Swashbuckler Panache & Opportune Parry and Riposte: 1 Panache + 1 AoO,
 *    light/1H piercing + Grace overrides, -2/size larger, Riposte >= 1 Panache immediate action).
 * 6. `SpellPoolRecall` (Magus Spell Recall / Improved Spell Recall alongside Pearl/Runestone of Power).
 */

import type { SizeKey } from "../engine/types";
import { normalizeClassTag } from "../engine/class-tags";
import {
  normalizeAbpConfig,
  type AbpRulesConfig,
} from "../rules/abp-engine";
import {
  WEAPON_ENCHANTMENTS,
  normalizeWeaponEnchantmentId,
} from "../rules/materials-and-enchantments";
import { SIZE_RANK_ORDER } from "./universal-monster-rules";

export const CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED = false as const;

/* -------------------------------------------------------------------------- */
/*  1. Generalized ResourcePoolTransaction / ResourceBackedMode               */
/* -------------------------------------------------------------------------- */

export type ResourcePoolPeriod = "use" | "round" | "minute";

export interface ResourcePoolTransaction {
  readonly poolTag: string;
  readonly amount: number;
  readonly per: ResourcePoolPeriod;
  /** Units debited immediately when toggling the mode ON (default `amount`). */
  readonly debitOnActivate: number;
  /** Units debited at the start of each subsequent turn while active (default `per === "round" ? amount : 0`). */
  readonly tickOnTurnStart: number;
  /** Units refunded if an activation is cancelled before resolution (default `0`). */
  readonly refundOnCancel: number;
  /** Minimum pool remaining required to activate or continue (default `amount`). */
  readonly minimumRemaining: number;
  /** Max simultaneous suboptions (e.g. Inquisitor Judgment: 1 / 2 at L8 / 3 at L16). */
  readonly maxActiveSuboptions?: number;
}

export interface ResourcePoolCheckInput {
  readonly transaction: ResourcePoolTransaction;
  readonly phase: "activate" | "turn-start" | "cancel";
  readonly available: number;
  readonly maxPool?: number | null;
}

export interface ResourcePoolCheckResult {
  readonly allowed: boolean;
  readonly blocked: boolean;
  readonly reason: "ok" | "insufficient-resource";
  readonly message: string | null;
  readonly debited: number;
  readonly refunded: number;
  readonly nextRemaining: number;
  readonly autoDisable: boolean;
}

export function normalizeResourcePoolTransaction(raw: {
  readonly poolTag: string;
  readonly amount?: number;
  readonly per?: ResourcePoolPeriod;
  readonly debitOnActivate?: number;
  readonly tickOnTurnStart?: number;
  readonly refundOnCancel?: number;
  readonly minimumRemaining?: number;
  readonly maxActiveSuboptions?: number;
}): ResourcePoolTransaction {
  const amount = Math.max(1, Math.floor(Number(raw.amount ?? 1) || 1));
  const per: ResourcePoolPeriod = raw.per ?? "use";
  const debitOnActivate = raw.debitOnActivate !== undefined
    ? Math.max(0, Math.floor(Number(raw.debitOnActivate) || 0))
    : amount;
  const tickOnTurnStart = raw.tickOnTurnStart !== undefined
    ? Math.max(0, Math.floor(Number(raw.tickOnTurnStart) || 0))
    : (per === "round" ? amount : 0);
  const refundOnCancel = raw.refundOnCancel !== undefined
    ? Math.max(0, Math.floor(Number(raw.refundOnCancel) || 0))
    : 0;
  const minimumRemaining = raw.minimumRemaining !== undefined
    ? Math.max(0, Math.floor(Number(raw.minimumRemaining) || 0))
    : Math.max(amount, debitOnActivate);

  return Object.freeze({
    poolTag: String(raw.poolTag).trim(),
    amount,
    per,
    debitOnActivate,
    tickOnTurnStart,
    refundOnCancel,
    minimumRemaining,
    ...(raw.maxActiveSuboptions !== undefined
      ? { maxActiveSuboptions: Math.max(1, Math.floor(raw.maxActiveSuboptions)) }
      : {}),
  });
}

/**
 * Evaluate a generalized `ResourcePoolTransaction` for mode activation, turn-start maintenance,
 * or cancellation refund. Fails closed when `available < required`.
 */
export function evaluateResourcePoolTransaction(
  input: ResourcePoolCheckInput,
): ResourcePoolCheckResult {
  const tx = input.transaction;
  const current = Math.max(0, Math.floor(Number(input.available) || 0));
  const cap = typeof input.maxPool === "number" && Number.isFinite(input.maxPool)
    ? Math.max(0, Math.floor(input.maxPool))
    : null;

  if (input.phase === "cancel") {
    const refund = Math.max(0, Math.floor(Number(tx.refundOnCancel) || 0));
    const next = cap !== null ? Math.max(current, Math.min(cap, current + refund)) : current + refund;
    return Object.freeze({
      allowed: true,
      blocked: false,
      reason: "ok",
      message: null,
      debited: 0,
      refunded: next - current,
      nextRemaining: next,
      autoDisable: false,
    });
  }

  const rawCost = input.phase === "activate" ? tx.debitOnActivate : tx.tickOnTurnStart;
  const cost = Math.max(0, Math.floor(Number(rawCost) || 0));
  const minReq = Math.max(0, Math.floor(Number(tx.minimumRemaining) || 0));
  const required = input.phase === "activate"
    ? Math.max(minReq, cost)
    : cost;

  if (required > 0 && current < required) {
    return Object.freeze({
      allowed: false,
      blocked: true,
      reason: "insufficient-resource",
      message: `Insufficient ${tx.poolTag} remaining (${current}/${required} required).`,
      debited: 0,
      refunded: 0,
      nextRemaining: current,
      autoDisable: input.phase === "turn-start",
    });
  }

  const next = Math.max(0, current - cost);
  return Object.freeze({
    allowed: true,
    blocked: false,
    reason: "ok",
    message: null,
    debited: cost,
    refunded: 0,
    nextRemaining: next,
    autoDisable: false,
  });
}

export const CANONICAL_STANCE_RESOURCE_TRANSACTIONS: Readonly<Record<string, ResourcePoolTransaction>> = Object.freeze({
  "self:mode:rage": normalizeResourcePoolTransaction({ poolTag: "rage", amount: 1, per: "round" }),
  "self:mode:bloodrage": normalizeResourcePoolTransaction({ poolTag: "bloodrage", amount: 1, per: "round" }),
  "self:mode:inspired-rage": normalizeResourcePoolTransaction({ poolTag: "raging-song", amount: 1, per: "round" }),
  "self:mode:smite-evil": normalizeResourcePoolTransaction({ poolTag: "smite-evil", amount: 1, per: "use" }),
  "self:mode:smite-good": normalizeResourcePoolTransaction({ poolTag: "smite-good", amount: 1, per: "use" }),
  "self:mode:inspire-courage": normalizeResourcePoolTransaction({ poolTag: "bardic-performance", amount: 1, per: "round" }),
  "self:mode:inspire-competence": normalizeResourcePoolTransaction({ poolTag: "bardic-performance", amount: 1, per: "round" }),
  "self:mode:inspire-greatness": normalizeResourcePoolTransaction({ poolTag: "bardic-performance", amount: 1, per: "round" }),
  "self:mode:inspire-heroics": normalizeResourcePoolTransaction({ poolTag: "bardic-performance", amount: 1, per: "round" }),
  "self:mode:dirge-of-doom": normalizeResourcePoolTransaction({ poolTag: "bardic-performance", amount: 1, per: "round" }),
  "self:mode:inquisitor-bane": normalizeResourcePoolTransaction({ poolTag: "inquisitor-bane", amount: 1, per: "round" }),
  "self:mode:bane": normalizeResourcePoolTransaction({ poolTag: "inquisitor-bane", amount: 1, per: "round" }),
  "self:mode:judgment": normalizeResourcePoolTransaction({ poolTag: "inquisitor-judgment", amount: 1, per: "use" }),
  "self:mode:challenge": normalizeResourcePoolTransaction({ poolTag: "cavalier-challenge", amount: 1, per: "use" }),
  "self:mode:arcane-pool": normalizeResourcePoolTransaction({ poolTag: "arcane-pool", amount: 1, per: "minute" }),
  "self:mode:mutagen": normalizeResourcePoolTransaction({ poolTag: "mutagen", amount: 1, per: "use" }),
});

/**
 * Mutual-exclusion stance groups under Paizo 1PP RAW:
 * - `rage-bloodrage` (ACG p. 17): Cannot combine Barbarian/Unchained Rage with Bloodrager Bloodrage.
 * - `bardic-performance` (CRB p. 36): Only one bardic performance / raging song active at once.
 */
export const CANONICAL_STANCE_EXCLUSIVITY_GROUPS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "rage-bloodrage": Object.freeze(["self:mode:rage", "self:mode:bloodrage"]),
  "bardic-performance": Object.freeze([
    "self:mode:inspire-courage",
    "self:mode:inspire-competence",
    "self:mode:inspire-greatness",
    "self:mode:inspire-heroics",
    "self:mode:dirge-of-doom",
    "self:mode:inspired-rage",
  ]),
});

export interface StanceMutualExclusionResult {
  readonly allowed: boolean;
  readonly conflictingModes: readonly string[];
  readonly exclusivityGroup: string | null;
  readonly reason: string | null;
  readonly original_book_verified: false;
}

/**
 * Evaluates whether `requestedMode` conflicts with any currently active stance modes
 * (e.g. `self:mode:rage` vs `self:mode:bloodrage` per ACG p. 17).
 */
export function evaluateStanceMutualExclusion(input: {
  readonly activeModes: readonly string[];
  readonly requestedMode: string;
}): StanceMutualExclusionResult {
  const req = String(input.requestedMode ?? "").trim().toLowerCase();
  const activeSet = new Set(input.activeModes.map((m) => String(m ?? "").trim().toLowerCase()).filter(Boolean));
  const conflicts: string[] = [];
  let matchedGroup: string | null = null;

  for (const [groupName, members] of Object.entries(CANONICAL_STANCE_EXCLUSIVITY_GROUPS)) {
    if (!members.includes(req)) continue;
    for (const member of members) {
      if (member !== req && activeSet.has(member)) {
        matchedGroup = groupName;
        if (!conflicts.includes(member)) conflicts.push(member);
      }
    }
  }

  return Object.freeze({
    allowed: conflicts.length === 0,
    conflictingModes: Object.freeze(conflicts),
    exclusivityGroup: matchedGroup,
    reason: conflicts.length > 0
      ? `Cannot activate "${req}" while mutually exclusive mode(s) [${conflicts.join(", ")}] are active.`
      : null,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export function getCanonicalStanceResourceTransaction(optionKey: string): ResourcePoolTransaction | null {
  return CANONICAL_STANCE_RESOURCE_TRANSACTIONS[optionKey] ?? null;
}

export interface TurnStartModeTickInput {
  readonly activeModes: readonly string[];
  readonly pools: Readonly<Record<string, number>>;
  readonly customTransactions?: Readonly<Record<string, ResourcePoolTransaction>>;
}

export interface TurnStartModeTickEntry {
  readonly option: string;
  readonly poolTag: string;
  readonly continued: boolean;
  readonly debited: number;
  readonly remainingAfter: number;
  readonly expired: boolean;
}

export interface TurnStartModeTickResult {
  readonly entries: readonly TurnStartModeTickEntry[];
  readonly expiredModes: readonly string[];
  readonly updatedPools: Readonly<Record<string, number>>;
  readonly original_book_verified: false;
}

/**
 * Tick all active per-round resource-backed modes (`rage`, `bloodrage`, `bardic-performance`,
 * `inquisitor-bane`) at turn start. Modes whose pool reaches 0 before the tick expire automatically.
 */
export function evaluateTurnStartModeTicks(input: TurnStartModeTickInput): TurnStartModeTickResult {
  const updatedPools: Record<string, number> = {};
  for (const [k, rawVal] of Object.entries(input.pools)) {
    updatedPools[k] = Math.max(0, Math.floor(Number(rawVal) || 0));
  }
  const entries: TurnStartModeTickEntry[] = [];
  const expiredModes: string[] = [];
  const seenModes = new Set<string>();

  for (const opt of input.activeModes) {
    if (seenModes.has(opt)) continue;
    seenModes.add(opt);
    const tx = input.customTransactions?.[opt] ?? CANONICAL_STANCE_RESOURCE_TRANSACTIONS[opt];
    if (!tx || tx.tickOnTurnStart <= 0) continue;
    const available = updatedPools[tx.poolTag];
    if (available === undefined) continue;
    const res = evaluateResourcePoolTransaction({
      transaction: tx,
      phase: "turn-start",
      available,
    });
    updatedPools[tx.poolTag] = res.nextRemaining;
    if (res.autoDisable) {
      expiredModes.push(opt);
    }
    entries.push({
      option: opt,
      poolTag: tx.poolTag,
      continued: res.allowed,
      debited: res.debited,
      remainingAfter: res.nextRemaining,
      expired: res.autoDisable,
    });
  }

  return Object.freeze({
    entries: Object.freeze(entries),
    expiredModes: Object.freeze(expiredModes),
    updatedPools: Object.freeze(updatedPools),
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  1B. Barbarian / Unchained Barbarian / Bloodrager Rage                     */
/* -------------------------------------------------------------------------- */

export interface RageProfileInput {
  readonly isUnchainedBarbarian: boolean;
  readonly isBloodrager?: boolean;
  /** Optional raw class tag (normalized via `normalizeClassTag`, e.g. `"barbarianUnchained"` -> Unchained Barbarian). */
  readonly classTag?: string;
  /** Barbarian or Bloodrager class level (controls +4/+6/+8 or +2/+3/+4 tier at L1/L11/L20). */
  readonly classLevel: number;
  /** Total character Hit Dice (Chained Barbarian / Bloodrager HP gain scales with total HD, CRB p. 32). */
  readonly totalHitDice?: number;
  readonly hasTirelessRage?: boolean;
  readonly hasMomentOfClarity?: boolean;
  /**
   * Rounds elapsed since previous Unchained Rage ended (PU p. 10: re-entering Rage within 1 minute
   * / 10 rounds grants `0` temporary HP).
   */
  readonly roundsSinceLastRageEnd?: number;
  /** Explicit remaining cooldown rounds before Unchained Rage Temp HP can refresh again (`> 0` blocks Temp HP). */
  readonly tempHpCooldownRoundsRemaining?: number;
  /** Optional currently active stances to enforce Rage vs Bloodrage mutual exclusion (ACG p. 17). */
  readonly activeModes?: readonly string[];
}

export interface RageProfileResult {
  readonly variant: "chained-barbarian" | "unchained-barbarian" | "bloodrager";
  readonly tier: "base" | "greater" | "mighty";
  readonly strBonus: number;
  readonly conBonus: number;
  readonly strConBonusType: "morale" | null;
  readonly meleeAttackBonus: number;
  readonly meleeDamageBonus: number;
  readonly thrownDamageBonus: number;
  readonly offenseBonusType: "untyped" | null;
  readonly willSaveBonus: number;
  readonly willBonusType: "morale" | "untyped";
  readonly acPenalty: number;
  /** Chained/Bloodrager: real max+current HP gained (`floor(conBonus/2) * totalHD`). */
  readonly realHpGain: number;
  /** Unchained Barbarian: temporary HP gained (`tierStep * barbarianLevel`, or `0` during 1-minute cooldown). */
  readonly tempHpGain: number;
  readonly hpIsTemporary: boolean;
  /** True when Unchained Barbarian re-entered rage within 1 minute (10 rounds) of ending a prior rage (PU p. 10). */
  readonly tempHpBlockedByCooldown?: boolean;
  /** True when blocked by simultaneous Rage + Bloodrage mutual exclusion (ACG p. 17). */
  readonly blockedByMutualExclusion?: boolean;
  readonly blocksSpellcasting: boolean;
  readonly allowsBloodragerSpells: boolean;
  readonly preventsPostRageFatigue: boolean;
  readonly original_book_verified: false;
}

/**
 * Compute exact Paizo 1PP RAW Rage / Unchained Rage / Bloodrage statistics:
 * - Chained Barbarian (CRB p. 32) & Bloodrager (ACG p. 16): `+4/+6/+8 morale` Str & Con,
 *   `+2/+3/+4 morale` Will, `-2` AC, `+2/+3/+4 * totalHD` max+current HP.
 * - Unchained Barbarian (Unchained p. 10): `+2/+3/+4` **untyped** melee atk, melee+thrown dmg,
 *   Will saves, `-2` AC, `2/3/4 * barbLevel` temporary HP (0 if re-raging within 1 minute / 10 rounds).
 * - Enforces Rage vs Bloodrage mutual exclusion when `activeModes` is provided (ACG p. 17).
 */
export function resolveRageProfile(input: RageProfileInput): RageProfileResult {
  const normTag = input.classTag ? normalizeClassTag(input.classTag) : "";
  const isUnchained = Boolean(input.isUnchainedBarbarian) || normTag === "unchained_barbarian";
  const isBloodrager = (Boolean(input.isBloodrager) || normTag === "bloodrager") && !isUnchained;
  const clsLvl = Math.max(1, Math.floor(Number(input.classLevel) || 1));
  const totalHd = Math.max(clsLvl, Math.floor(Number(input.totalHitDice ?? clsLvl) || clsLvl));
  const tier: "base" | "greater" | "mighty" = clsLvl >= 20 ? "mighty" : (clsLvl >= 11 ? "greater" : "base");
  const step = tier === "mighty" ? 4 : (tier === "greater" ? 3 : 2);
  const tirelessByLevel = clsLvl >= 17;
  const preventsPostRageFatigue = Boolean(input.hasTirelessRage) || tirelessByLevel;

  const requestedMode = isBloodrager ? "self:mode:bloodrage" : "self:mode:rage";
  const blockedByMutualExclusion = input.activeModes
    ? !evaluateStanceMutualExclusion({ activeModes: input.activeModes, requestedMode }).allowed
    : false;

  if (isUnchained) {
    const onCooldown =
      (typeof input.roundsSinceLastRageEnd === "number"
        && Number.isFinite(input.roundsSinceLastRageEnd)
        && input.roundsSinceLastRageEnd < 10)
      || (typeof input.tempHpCooldownRoundsRemaining === "number"
        && Number.isFinite(input.tempHpCooldownRoundsRemaining)
        && input.tempHpCooldownRoundsRemaining > 0);
    return Object.freeze({
      variant: "unchained-barbarian",
      tier,
      strBonus: 0,
      conBonus: 0,
      strConBonusType: null,
      meleeAttackBonus: step,
      meleeDamageBonus: step,
      thrownDamageBonus: step,
      offenseBonusType: "untyped",
      willSaveBonus: step,
      willBonusType: "untyped",
      acPenalty: -2,
      realHpGain: 0,
      tempHpGain: onCooldown ? 0 : step * clsLvl,
      hpIsTemporary: true,
      tempHpBlockedByCooldown: onCooldown,
      blockedByMutualExclusion,
      blocksSpellcasting: !input.hasMomentOfClarity,
      allowsBloodragerSpells: false,
      preventsPostRageFatigue,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const statBonus = step * 2; // +4 / +6 / +8
  return Object.freeze({
    variant: isBloodrager ? "bloodrager" : "chained-barbarian",
    tier,
    strBonus: statBonus,
    conBonus: statBonus,
    strConBonusType: "morale",
    meleeAttackBonus: 0,
    meleeDamageBonus: 0,
    thrownDamageBonus: 0,
    offenseBonusType: null,
    willSaveBonus: step,
    willBonusType: "morale",
    acPenalty: -2,
    realHpGain: step * totalHd,
    tempHpGain: 0,
    hpIsTemporary: false,
    tempHpBlockedByCooldown: false,
    blockedByMutualExclusion,
    blocksSpellcasting: !input.hasMomentOfClarity,
    allowsBloodragerSpells: isBloodrager && clsLvl >= 4,
    preventsPostRageFatigue,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface RageEndEffectsInput extends RageProfileInput {
  readonly roundsRaged: number;
  readonly currentHp: number;
  readonly currentTempHp?: number;
  /** Remaining Unchained Rage Temp HP pool (PU p. 10: ONLY remaining Rage Temp HP is removed, preserving False Life / Aid). */
  readonly remainingRageTempHp?: number;
  /** Non-Rage Temp HP currently active (e.g. False Life / Aid), never stolen when Rage ends. */
  readonly nonRageTempHp?: number;
  /** Tracked Temp HP breakdown by source tag; keys containing `"rage"` are stripped while others are preserved. */
  readonly tempHpSources?: Readonly<Record<string, number>>;
  readonly fatigueImmune?: boolean;
}

export interface RageEndEffectsResult {
  readonly applyFatigued: boolean;
  readonly fatiguedRounds: number;
  readonly realHpRemoved: number;
  readonly tempHpRemoved: number;
  readonly projectedHp: number;
  readonly projectedTempHp: number;
  /** Preserved non-rage Temp HP (e.g. False Life / Aid) after stripping remaining Unchained Rage Temp HP. */
  readonly nonRageTempHpPreserved?: number;
  /** Updated Temp HP sources after removing Rage Temp HP (when `tempHpSources` was provided). */
  readonly tempHpSourcesAfter?: Readonly<Record<string, number>>;
  /** PU p. 10: 1-minute (10-round) cooldown before Unchained Rage Temp HP can be gained again. */
  readonly rageTempHpCooldownRounds?: number;
  readonly suddenDeathHazard: boolean;
  readonly original_book_verified: false;
}

/**
 * Resolve post-rage cleanup when Rage or Bloodrage ends:
 * - Applies `fatigued` for `2 * roundsRaged` rounds unless Tireless Rage (L17+) or fatigue-immune.
 * - Strips Core/Bloodrager real Con HP (`realHpGain`) or ONLY remaining Unchained Rage temporary HP
 *   (never stealing `False Life` / `Aid` Temp HP, PU p. 10) and sets the 10-round (1-minute) re-rage
 *   Temp HP cooldown.
 */
export function evaluateRageEndEffects(input: RageEndEffectsInput): RageEndEffectsResult {
  const profile = resolveRageProfile(input);
  const rounds = Math.max(1, Math.floor(Number(input.roundsRaged) || 1));
  const applyFatigued = !profile.preventsPostRageFatigue && !input.fatigueImmune;
  const fatiguedRounds = applyFatigued ? rounds * 2 : 0;

  let curTemp = Math.max(0, Math.floor(Number(input.currentTempHp ?? 0) || 0));
  let tempHpRemoved = 0;
  let tempHpSourcesAfter: Readonly<Record<string, number>> | undefined;

  if (input.tempHpSources) {
    const remainingMap: Record<string, number> = {};
    let trackedTotal = 0;
    let ragePoolTotal = 0;
    for (const [k, rawVal] of Object.entries(input.tempHpSources)) {
      const amt = Math.max(0, Math.floor(Number(rawVal) || 0));
      if (amt <= 0) continue;
      trackedTotal += amt;
      if (k.trim().toLowerCase().includes("rage")) {
        ragePoolTotal += amt;
      } else {
        remainingMap[k] = amt;
      }
    }
    if (curTemp === 0 && trackedTotal > 0) {
      curTemp = trackedTotal;
    }
    if (profile.hpIsTemporary) {
      const explicitRemaining = input.remainingRageTempHp !== undefined
        ? Math.max(0, Math.floor(input.remainingRageTempHp))
        : ragePoolTotal;
      tempHpRemoved = Math.min(curTemp, explicitRemaining);
      tempHpSourcesAfter = Object.freeze(remainingMap);
    } else {
      tempHpSourcesAfter = Object.freeze({ ...input.tempHpSources });
    }
  } else if (profile.hpIsTemporary) {
    if (input.remainingRageTempHp !== undefined) {
      tempHpRemoved = Math.min(curTemp, Math.max(0, Math.floor(input.remainingRageTempHp)));
    } else if (input.nonRageTempHp !== undefined) {
      const protectedTemp = Math.max(0, Math.floor(input.nonRageTempHp));
      tempHpRemoved = Math.min(Math.max(0, curTemp - protectedTemp), profile.tempHpGain);
    } else {
      tempHpRemoved = Math.min(curTemp, profile.tempHpGain);
    }
  }

  const realHpRemoved = profile.hpIsTemporary ? 0 : profile.realHpGain;
  const projectedHp = input.currentHp - realHpRemoved;
  const projectedTempHp = Math.max(0, curTemp - tempHpRemoved);

  return Object.freeze({
    applyFatigued,
    fatiguedRounds,
    realHpRemoved,
    tempHpRemoved,
    projectedHp,
    projectedTempHp,
    nonRageTempHpPreserved: projectedTempHp,
    ...(tempHpSourcesAfter !== undefined ? { tempHpSourcesAfter } : {}),
    rageTempHpCooldownRounds: profile.hpIsTemporary ? 10 : 0,
    suddenDeathHazard: !profile.hpIsTemporary && projectedHp <= 0,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface SynthesistEidolonTempHpInput {
  readonly eidolonTempHpBefore: number;
  readonly damageApplied: number;
  readonly otherTempHp?: number;
  readonly summonerCurrentHp: number;
  /** Optional Fused Link sacrifice (UM p. 80: summoner may sacrifice own HP to prevent eidolon reaching 0 HP). */
  readonly fusedLinkSacrificeHp?: number;
}

export interface SynthesistEidolonTempHpResult {
  readonly eidolonTempHpAfter: number;
  readonly otherTempHpAfter: number;
  readonly overflowDamageToSummoner: number;
  readonly summonerHpAfter: number;
  readonly fusedLinkPreventedBanish: boolean;
  /** True when eidolon Temp HP reaches 0 and is NOT saved by Fused Link -> eidolon immediately banished (UM p. 80). */
  readonly banished: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluates Synthesist Summoner fused Eidolon Temp HP drain and zero-Temp-HP banishment (UM p. 80):
 * - When fused Eidolon Temp HP drops to `0`, the eidolon is immediately sent back to its home plane
 *   unless the Summoner uses Fused Link to sacrifice HP and keep the eidolon above `0` HP.
 */
export function evaluateSynthesistEidolonTempHp(
  input: SynthesistEidolonTempHpInput,
): SynthesistEidolonTempHpResult {
  const eidBefore = Math.max(0, Math.floor(Number(input.eidolonTempHpBefore) || 0));
  const dmg = Math.max(0, Math.floor(Number(input.damageApplied) || 0));
  const otherTemp = Math.max(0, Math.floor(Number(input.otherTempHp ?? 0) || 0));
  const sumHp = Math.trunc(Number(input.summonerCurrentHp) || 0);
  const sacrifice = Math.max(0, Math.floor(Number(input.fusedLinkSacrificeHp ?? 0) || 0));

  const absorbedByEidolon = Math.min(eidBefore, dmg);
  let eidAfter = eidBefore - absorbedByEidolon;
  let remainingDmg = dmg - absorbedByEidolon;

  const absorbedByOther = Math.min(otherTemp, remainingDmg);
  const otherTempHpAfter = otherTemp - absorbedByOther;
  remainingDmg -= absorbedByOther;

  let sumHpAfter = sumHp - remainingDmg;
  let fusedLinkPreventedBanish = false;

  if (eidBefore > 0 && eidAfter === 0 && sacrifice > 0 && remainingDmg === 0) {
    // Fused Link transfers damage points to the summoner so the eidolon stays at >= 1 HP
    const effectiveSacrifice = Math.min(sacrifice, absorbedByEidolon);
    if (effectiveSacrifice > 0) {
      eidAfter = effectiveSacrifice;
      sumHpAfter -= effectiveSacrifice;
      fusedLinkPreventedBanish = true;
    }
  }

  const banished = eidBefore > 0 && eidAfter <= 0;

  return Object.freeze({
    eidolonTempHpAfter: eidAfter,
    otherTempHpAfter,
    overflowDamageToSummoner: remainingDmg,
    summonerHpAfter: sumHpAfter,
    fusedLinkPreventedBanish,
    banished,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  1C. Paladin Smite Evil (CRB p. 60)                                        */
/* -------------------------------------------------------------------------- */

const SMITE_DOUBLE_TYPES = new Set(["outsider", "dragon", "undead"]);

export interface SmiteEvilEvaluationInput {
  readonly paladinLevel: number;
  readonly chaMod: number;
  readonly targetIsEvil: boolean | null;
  readonly targetCreatureTypes?: readonly string[];
  readonly isFirstHit?: boolean;
  readonly isSmitedTarget?: boolean;
  readonly gmPrivacyMode?: boolean;
  readonly targetName?: string;
}

export interface SmiteEvilEvaluationResult {
  readonly effective: boolean;
  readonly attackBonus: number;
  readonly damageBonus: number;
  readonly isDoubleFirstHit: boolean;
  readonly deflectionAcBonus: number;
  readonly deflectionScopedToTargetOnly: true;
  readonly bypassAllDr: boolean;
  readonly spendDailyUse: true;
  readonly warningMessage: string | null;
  readonly original_book_verified: false;
}

/**
 * Evaluate Paladin Smite Evil (CRB p. 60):
 * - Always uses `max(0, chaMod)` (never a negative Cha penalty).
 * - First hit vs evil outsider/dragon/undead deals `2 * paladinLevel` damage (1x thereafter).
 * - Bypasses ALL DR against the smited evil target.
 * - Deflection AC bonus applies ONLY against attacks from the smited target.
 * - Wastes the daily Smite use even if the target is non-evil, without leaking hidden NPC alignment
 *   under GM Privacy Mode.
 */
export function evaluateSmiteEvil(input: SmiteEvilEvaluationInput): SmiteEvilEvaluationResult {
  const palLvl = Math.max(1, Math.floor(Number(input.paladinLevel) || 1));
  const chaBonus = Math.max(0, Math.trunc(Number(input.chaMod) || 0));
  const isSmitedTarget = input.isSmitedTarget !== false;

  if (!isSmitedTarget) {
    return Object.freeze({
      effective: false,
      attackBonus: 0,
      damageBonus: 0,
      isDoubleFirstHit: false,
      deflectionAcBonus: 0,
      deflectionScopedToTargetOnly: true,
      bypassAllDr: false,
      spendDailyUse: true,
      warningMessage: null,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  if (input.targetIsEvil === false) {
    const safeTarget = input.targetName ? ` ${input.targetName}` : "";
    const warningMessage = input.gmPrivacyMode
      ? "Smite Evil has no effect against this target (daily use still expended)."
      : `Smite Evil has no effect against non-Evil target${safeTarget} (daily use still expended).`;
    return Object.freeze({
      effective: false,
      attackBonus: 0,
      damageBonus: 0,
      isDoubleFirstHit: false,
      deflectionAcBonus: 0,
      deflectionScopedToTargetOnly: true,
      bypassAllDr: false,
      spendDailyUse: true,
      warningMessage,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const normalizedTypes = (input.targetCreatureTypes ?? []).map((t) => String(t).trim().toLowerCase());
  const matchesDoubleType = normalizedTypes.some((t) => SMITE_DOUBLE_TYPES.has(t));
  const isDoubleFirstHit = Boolean(input.isFirstHit) && matchesDoubleType;
  const damageBonus = isDoubleFirstHit ? palLvl * 2 : palLvl;

  return Object.freeze({
    effective: true,
    attackBonus: chaBonus,
    damageBonus,
    isDoubleFirstHit,
    deflectionAcBonus: chaBonus,
    deflectionScopedToTargetOnly: true,
    bypassAllDr: true,
    spendDailyUse: true,
    warningMessage: null,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  1D. Inquisitor Judgment (All 9 + Second/Third Judgment, APG pp. 38-39)    */
/* -------------------------------------------------------------------------- */

export type InquisitorJudgmentKey =
  | "destruction"
  | "healing"
  | "justice"
  | "piercing"
  | "protection"
  | "purity"
  | "resiliency"
  | "resistance"
  | "smiting";

export const ALL_INQUISITOR_JUDGMENTS: readonly InquisitorJudgmentKey[] = Object.freeze([
  "destruction",
  "healing",
  "justice",
  "piercing",
  "protection",
  "purity",
  "resiliency",
  "resistance",
  "smiting",
]);

export function getMaxSimultaneousJudgments(inquisitorLevel: number): number {
  const lvl = Math.max(1, Math.floor(Number(inquisitorLevel) || 1));
  if (lvl >= 16) return 3; // Third Judgment (APG p. 40)
  if (lvl >= 8) return 2;  // Second Judgment (APG p. 40)
  return 1;
}

export interface InquisitorJudgmentInput {
  readonly inquisitorLevel: number;
  readonly activeJudgments: readonly InquisitorJudgmentKey[];
  /** Inquisitor alignment (e.g. `"lg"`, `"le"`, `"cg"`, `"ce"`, `"tn"`). Evil -> `"profane"`, else `"sacred"`. */
  readonly alignment?: string;
  readonly resistanceEnergyType?: "acid" | "cold" | "electricity" | "fire" | "sonic";
}

export interface InquisitorJudgmentResult {
  readonly maxSimultaneous: number;
  readonly activeJudgments: readonly InquisitorJudgmentKey[];
  readonly truncatedJudgments: readonly InquisitorJudgmentKey[];
  readonly bonusType: "sacred" | "profane";
  readonly damageBonus: number;
  readonly fastHealing: number;
  readonly attackBonus: number;
  readonly critConfirmExtraBonus: number;
  readonly concentrationAndSrBonus: number;
  readonly acBonus: number;
  readonly vsCritConfirmExtraAcBonus: number;
  readonly saveBonus: number;
  readonly vsCurseDiseasePoisonExtraSaveBonus: number;
  readonly drValue: number;
  readonly drBypassTrait: string | null;
  readonly energyResistanceType: string | null;
  readonly energyResistanceValue: number;
  readonly smitingDrBypassTraits: readonly string[];
  readonly freeSwiftSwitchInCombat: true;
  readonly original_book_verified: false;
}

function resolveAlignmentComponents(alignmentRaw: string | undefined): {
  readonly isGood: boolean;
  readonly isEvil: boolean;
  readonly isLawful: boolean;
  readonly isChaotic: boolean;
} {
  const raw = String(alignmentRaw ?? "").trim().toLowerCase();
  const isGood = raw === "lg" || raw === "ng" || raw === "cg" || raw.includes("good");
  const isEvil = raw === "le" || raw === "ne" || raw === "ce" || raw.includes("evil");
  const isLawful = raw === "lg" || raw === "ln" || raw === "le" || raw.includes("lawful");
  const isChaotic = raw === "cg" || raw === "cn" || raw === "ce" || raw.includes("chaotic");
  return { isGood, isEvil, isLawful, isChaotic };
}

/**
 * Evaluate all 9 Inquisitor Judgments (APG pp. 38–40) with exact scaling, L10+ doubled situational
 * bonuses & alignment DR, Evil=`profane` vs Good/Neutral=`sacred` typing, and Second/Third Judgment caps.
 */
export function evaluateInquisitorJudgments(
  input: InquisitorJudgmentInput,
): InquisitorJudgmentResult {
  const lvl = Math.max(1, Math.floor(Number(input.inquisitorLevel) || 1));
  const maxSimultaneous = getMaxSimultaneousJudgments(lvl);
  const deduped: InquisitorJudgmentKey[] = [];
  for (const j of input.activeJudgments) {
    if (ALL_INQUISITOR_JUDGMENTS.includes(j) && !deduped.includes(j)) {
      deduped.push(j);
    }
  }
  const activeJudgments = deduped.slice(0, maxSimultaneous);
  const truncatedJudgments = deduped.slice(maxSimultaneous);
  const activeSet = new Set(activeJudgments);

  const align = resolveAlignmentComponents(input.alignment);
  const bonusType: "sacred" | "profane" = align.isEvil ? "profane" : "sacred";
  const scale3 = 1 + Math.floor(lvl / 3);
  const scale5 = 1 + Math.floor(lvl / 5);

  // Resiliency DR: magic at L1-9; opposite alignment at L10+ (APG p. 39)
  let drBypassTrait: string | null = null;
  if (activeSet.has("resiliency")) {
    if (lvl >= 10) {
      if (align.isGood) drBypassTrait = "evil";
      else if (align.isEvil) drBypassTrait = "good";
      else if (align.isLawful) drBypassTrait = "chaotic";
      else if (align.isChaotic) drBypassTrait = "lawful";
      else drBypassTrait = "magic";
    } else {
      drBypassTrait = "magic";
    }
  }

  // Smiting: magic (L1+), caster alignment (L6+), adamantine (L10+)
  const smitingTraits: string[] = [];
  if (activeSet.has("smiting")) {
    smitingTraits.push("magic");
    if (lvl >= 6) {
      if (align.isGood) smitingTraits.push("good");
      if (align.isEvil) smitingTraits.push("evil");
      if (align.isLawful) smitingTraits.push("lawful");
      if (align.isChaotic) smitingTraits.push("chaotic");
    }
    if (lvl >= 10) {
      smitingTraits.push("adamantine");
    }
  }

  const energyType = activeSet.has("resistance") ? (input.resistanceEnergyType ?? "fire") : null;

  return Object.freeze({
    maxSimultaneous,
    activeJudgments: Object.freeze(activeJudgments),
    truncatedJudgments: Object.freeze(truncatedJudgments),
    bonusType,
    damageBonus: activeSet.has("destruction") ? scale3 : 0,
    fastHealing: activeSet.has("healing") ? scale3 : 0,
    attackBonus: activeSet.has("justice") ? scale5 : 0,
    critConfirmExtraBonus: activeSet.has("justice") && lvl >= 10 ? scale5 : 0,
    concentrationAndSrBonus: activeSet.has("piercing") ? scale3 : 0,
    acBonus: activeSet.has("protection") ? scale5 : 0,
    vsCritConfirmExtraAcBonus: activeSet.has("protection") && lvl >= 10 ? scale5 : 0,
    saveBonus: activeSet.has("purity") ? scale5 : 0,
    vsCurseDiseasePoisonExtraSaveBonus: activeSet.has("purity") && lvl >= 10 ? scale5 : 0,
    drValue: activeSet.has("resiliency") ? scale5 : 0,
    drBypassTrait,
    energyResistanceType: energyType,
    energyResistanceValue: activeSet.has("resistance") ? 2 * scale3 : 0,
    smitingDrBypassTraits: Object.freeze(smitingTraits),
    freeSwiftSwitchInCombat: true,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  1E. Bardic Performance, Alchemist Mutagen/Bombs, Fighter, Monk            */
/* -------------------------------------------------------------------------- */

export type BardicPerformanceMode = "inspire-courage" | "inspire-competence" | "dirge-of-doom";

export function getBardicPerformanceActionCost(bardLevel: number): "standard" | "move" | "swift" {
  const lvl = Math.max(1, Math.floor(Number(bardLevel) || 1));
  if (lvl >= 13) return "swift";
  if (lvl >= 7) return "move";
  return "standard";
}

export interface BardicPerformanceResult {
  readonly mode: BardicPerformanceMode;
  readonly unlocked: boolean;
  readonly startActionCost: "standard" | "move" | "swift";
  readonly maintainActionCost: "free";
  readonly attackBonus: number;
  readonly damageBonus: number;
  readonly saveVsCharmFearBonus: number;
  readonly skillCompetenceBonus: number;
  readonly affectsSelf: boolean;
  readonly affectsAllies: boolean;
  readonly radiusFt: number;
  readonly appliesShakenNoEscalation: boolean;
  readonly exclusivityGroup: "bardic-performance";
  readonly original_book_verified: false;
}

export function evaluateBardicPerformance(input: {
  readonly mode: BardicPerformanceMode;
  readonly bardLevel: number;
}): BardicPerformanceResult {
  const lvl = Math.max(1, Math.floor(Number(input.bardLevel) || 1));
  const startActionCost = getBardicPerformanceActionCost(lvl);

  if (input.mode === "inspire-courage") {
    const bonus = lvl >= 17 ? 4 : (lvl >= 11 ? 3 : (lvl >= 5 ? 2 : 1));
    return Object.freeze({
      mode: "inspire-courage",
      unlocked: true,
      startActionCost,
      maintainActionCost: "free",
      attackBonus: bonus,
      damageBonus: bonus,
      saveVsCharmFearBonus: bonus,
      skillCompetenceBonus: 0,
      affectsSelf: true,
      affectsAllies: true,
      radiusFt: 30,
      appliesShakenNoEscalation: false,
      exclusivityGroup: "bardic-performance",
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  if (input.mode === "inspire-competence") {
    const unlocked = lvl >= 3;
    const bonus = !unlocked ? 0 : (lvl >= 19 ? 6 : (lvl >= 15 ? 5 : (lvl >= 11 ? 4 : (lvl >= 7 ? 3 : 2))));
    return Object.freeze({
      mode: "inspire-competence",
      unlocked,
      startActionCost,
      maintainActionCost: "free",
      attackBonus: 0,
      damageBonus: 0,
      saveVsCharmFearBonus: 0,
      skillCompetenceBonus: bonus,
      affectsSelf: false, // CRB p. 37: Inspire Competence affects allies within 30 ft, never self!
      affectsAllies: unlocked,
      radiusFt: 30,
      appliesShakenNoEscalation: false,
      exclusivityGroup: "bardic-performance",
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const dirgeUnlocked = lvl >= 8;
  return Object.freeze({
    mode: "dirge-of-doom",
    unlocked: dirgeUnlocked,
    startActionCost,
    maintainActionCost: "free",
    attackBonus: 0,
    damageBonus: 0,
    saveVsCharmFearBonus: 0,
    skillCompetenceBonus: 0,
    affectsSelf: false,
    affectsAllies: false,
    radiusFt: 30,
    appliesShakenNoEscalation: dirgeUnlocked,
    exclusivityGroup: "bardic-performance",
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export type MutagenVariant = "str" | "dex" | "con";
export type MutagenTier = "standard" | "greater" | "grand";

export interface AlchemistMutagenResult {
  readonly variant: MutagenVariant;
  readonly tier: MutagenTier;
  readonly isCognatogen: boolean;
  readonly abilityDeltas: Readonly<Partial<Record<"str" | "dex" | "con" | "int" | "wis" | "cha", number>>>;
  readonly naturalArmorBonus: number;
  readonly original_book_verified: false;
}

/**
 * Evaluate Alchemist Mutagen / Greater / Grand Mutagen (APG p. 28, UM p. 16) or Cognatogen /
 * Greater Cognatogen / Grand Cognatogen (UM p. 16):
 * - Always includes the RAW `-2` paired penalty (`str<->int`, `dex<->wis`, `con<->cha`).
 * - Greater populates primary (`+6`) & secondary (`+4`) bonuses + `-2` to both paired scores (`+4` NA).
 * - Grand populates primary (`+8`), secondary (`+6`), & tertiary (`+4`) bonuses + `-2` to all three paired scores (`+6` NA).
 */
export function evaluateAlchemistMutagen(input: {
  readonly variant: MutagenVariant;
  readonly secondaryVariant?: MutagenVariant;
  readonly primaryMental?: "int" | "wis" | "cha";
  readonly secondaryMental?: "int" | "wis" | "cha";
  readonly tier?: MutagenTier;
  readonly isCognatogen?: boolean;
}): AlchemistMutagenResult {
  const tier: MutagenTier = input.tier ?? "standard";
  const isCognatogen = Boolean(input.isCognatogen);
  const deltas: Partial<Record<"str" | "dex" | "con" | "int" | "wis" | "cha", number>> = {};

  const primaryBonus = tier === "grand" ? 8 : (tier === "greater" ? 6 : 4);
  const secondaryBonus = tier === "grand" ? 6 : (tier === "greater" ? 4 : 0);
  const tertiaryBonus = tier === "grand" ? 4 : 0;
  const naturalArmorBonus = tier === "grand" ? 6 : (tier === "greater" ? 4 : 2);

  const physicalToMental: Record<MutagenVariant, "int" | "wis" | "cha"> = {
    str: "int",
    dex: "wis",
    con: "cha",
  };
  const mentalToPhysical: Record<"int" | "wis" | "cha", MutagenVariant> = {
    int: "str",
    wis: "dex",
    cha: "con",
  };

  if (isCognatogen) {
    const primaryPhys: MutagenVariant = input.primaryMental
      ? mentalToPhysical[input.primaryMental]
      : input.variant;
    deltas[physicalToMental[primaryPhys]] = primaryBonus;
    deltas[primaryPhys] = -2;
    if (tier === "greater" || tier === "grand") {
      const others = (["str", "dex", "con"] as const).filter((k) => k !== primaryPhys);
      const secPhys: MutagenVariant =
        input.secondaryMental && mentalToPhysical[input.secondaryMental] !== primaryPhys
          ? mentalToPhysical[input.secondaryMental]
          : (input.secondaryVariant && input.secondaryVariant !== primaryPhys
              ? input.secondaryVariant
              : others[0]!);
      const tertPhys = others.find((k) => k !== secPhys)!;
      deltas[physicalToMental[secPhys]] = secondaryBonus;
      deltas[secPhys] = -2;
      if (tier === "grand") {
        deltas[physicalToMental[tertPhys]] = tertiaryBonus;
        deltas[tertPhys] = -2;
      }
    }
  } else {
    deltas[input.variant] = primaryBonus;
    deltas[physicalToMental[input.variant]] = -2;
    if (tier === "greater" || tier === "grand") {
      const others = (["str", "dex", "con"] as const).filter((k) => k !== input.variant);
      const sec = input.secondaryVariant && input.secondaryVariant !== input.variant
        ? input.secondaryVariant
        : others[0]!;
      const tert = others.find((k) => k !== sec)!;
      deltas[sec] = secondaryBonus;
      deltas[physicalToMental[sec]] = -2;
      if (tier === "grand") {
        deltas[tert] = tertiaryBonus;
        deltas[physicalToMental[tert]] = -2;
      }
    }
  }

  return Object.freeze({
    variant: input.variant,
    tier,
    isCognatogen,
    abilityDeltas: Object.freeze(deltas),
    naturalArmorBonus,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface FighterArmorTrainingResult {
  readonly tier: number;
  readonly acpReduction: number;
  readonly effectiveAcp: number;
  readonly maxDexIncrease: number;
  readonly effectiveMaxDex: number | null;
  readonly fullSpeedInMediumArmor: boolean;
  readonly fullSpeedInHeavyArmor: boolean;
  readonly effectiveSpeedFt: number;
  readonly original_book_verified: false;
}

export function evaluateFighterArmorTraining(input: {
  readonly fighterLevel: number;
  readonly armorCategory: "none" | "light" | "medium" | "heavy";
  readonly baseAcp: number;
  readonly baseMaxDex: number | null;
  readonly baseSpeedFt: number;
  readonly replacedByArchetype?: boolean;
}): FighterArmorTrainingResult {
  const lvl = Math.max(0, Math.floor(Number(input.fighterLevel) || 0));
  const tier = input.replacedByArchetype
    ? 0
    : (lvl >= 15 ? 4 : (lvl >= 11 ? 3 : (lvl >= 7 ? 2 : (lvl >= 3 ? 1 : 0))));
  const wearsArmor = input.armorCategory !== "none";
  const acpReduction = wearsArmor ? tier : 0;
  const maxDexIncrease = wearsArmor ? tier : 0;
  const rawAcp = Math.min(0, Math.trunc(Number(input.baseAcp) || 0));
  const effectiveAcp = Math.min(0, rawAcp + acpReduction);
  const effectiveMaxDex = input.baseMaxDex === null ? null : Math.max(0, Math.trunc(input.baseMaxDex) + maxDexIncrease);
  const fullSpeedInMediumArmor = tier >= 1;
  const fullSpeedInHeavyArmor = tier >= 2;

  const baseSpeed = Math.max(5, Math.floor(Number(input.baseSpeedFt) || 30));
  const encumberedSpeed = baseSpeed === 30 ? 20 : (baseSpeed === 20 ? 15 : Math.floor((baseSpeed * 2) / 3 / 5) * 5);
  const movesFullSpeed = input.armorCategory === "none"
    || input.armorCategory === "light"
    || (input.armorCategory === "medium" && fullSpeedInMediumArmor)
    || (input.armorCategory === "heavy" && fullSpeedInHeavyArmor);

  return Object.freeze({
    tier,
    acpReduction,
    effectiveAcp,
    maxDexIncrease,
    effectiveMaxDex,
    fullSpeedInMediumArmor,
    fullSpeedInHeavyArmor,
    effectiveSpeedFt: movesFullSpeed ? baseSpeed : encumberedSpeed,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface FighterWeaponTrainingResult {
  readonly attackBonus: number;
  readonly damageBonus: number;
  readonly cmbBonus: number;
  readonly cmdVsDisarmSunderBonus: number;
  readonly matchedGroup: string | null;
  readonly includesGlovesOfDueling: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluate Fighter Weapon Training (CRB p. 56) with multi-group scaling (L5/L9/L13/L17),
 * Gloves of Dueling (+2, UE p. 242), and CMD vs Disarm & Sunder.
 */
export function evaluateFighterWeaponTraining(input: {
  readonly fighterLevel: number;
  readonly weaponGroups: readonly string[];
  /** Ordered list of trained groups (index 0 = L5 group, 1 = L9 group, 2 = L13 group, 3 = L17 group). */
  readonly trainedGroups: readonly string[];
  readonly hasGlovesOfDueling?: boolean;
}): FighterWeaponTrainingResult {
  const lvl = Math.max(0, Math.floor(Number(input.fighterLevel) || 0));
  const totalTiers = lvl >= 17 ? 4 : (lvl >= 13 ? 3 : (lvl >= 9 ? 2 : (lvl >= 5 ? 1 : 0)));
  if (totalTiers <= 0 || input.trainedGroups.length === 0 || input.weaponGroups.length === 0) {
    return Object.freeze({
      attackBonus: 0,
      damageBonus: 0,
      cmbBonus: 0,
      cmdVsDisarmSunderBonus: 0,
      matchedGroup: null,
      includesGlovesOfDueling: false,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const wepGroupSet = new Set(input.weaponGroups.map((g) => String(g).trim().toLowerCase()));
  let bestBonus = 0;
  let matchedGroup: string | null = null;
  const maxActiveGroups = Math.min(totalTiers, input.trainedGroups.length);

  for (let idx = 0; idx < maxActiveGroups; idx += 1) {
    const grp = String(input.trainedGroups[idx] ?? "").trim().toLowerCase();
    if (!grp || !wepGroupSet.has(grp)) continue;
    const grpBonus = totalTiers - idx;
    if (grpBonus > bestBonus) {
      bestBonus = grpBonus;
      matchedGroup = grp;
    }
  }

  if (bestBonus <= 0) {
    return Object.freeze({
      attackBonus: 0,
      damageBonus: 0,
      cmbBonus: 0,
      cmdVsDisarmSunderBonus: 0,
      matchedGroup: null,
      includesGlovesOfDueling: false,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const includesGlovesOfDueling = Boolean(input.hasGlovesOfDueling);
  const total = bestBonus + (includesGlovesOfDueling ? 2 : 0);
  return Object.freeze({
    attackBonus: total,
    damageBonus: total,
    cmbBonus: total,
    cmdVsDisarmSunderBonus: total,
    matchedGroup,
    includesGlovesOfDueling,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface MonkKiPoolResult {
  readonly unlocked: boolean;
  readonly maxPool: number;
  readonly currentKi: number;
  readonly drBypassTraits: readonly string[];
  readonly canSpendExtraFlurryAttack: boolean;
  readonly canSpendSpeedBoost: boolean;
  readonly canSpendDodgeAc: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluate Monk / Unchained Monk Ki Pool (CRB p. 59 / Unchained p. 16):
 * - Unlocked at L4 (Chained) or L3 (Unchained).
 * - While `currentKi >= 1`, unarmed strikes bypass `magic` (L4 Chained / L3 Unchained, PU p. 16),
 *   `coldIron` + `alchemicalSilver` (L7), `lawful` (L10), and `adamantine` (L16).
 */
export function evaluateMonkKiPool(input: {
  readonly monkLevel: number;
  readonly abilityMod: number;
  readonly currentKi: number;
  readonly isUnchained?: boolean;
  readonly classTag?: string;
}): MonkKiPoolResult {
  const lvl = Math.max(0, Math.floor(Number(input.monkLevel) || 0));
  const isUnchained = Boolean(input.isUnchained)
    || (typeof input.classTag === "string" && normalizeClassTag(input.classTag) === "unchained_monk");
  const unlockLvl = isUnchained ? 3 : 4;
  const unlocked = lvl >= unlockLvl;
  const maxPool = unlocked ? Math.max(1, Math.floor(lvl / 2) + Math.trunc(Number(input.abilityMod) || 0)) : 0;
  const currentKi = unlocked ? Math.max(0, Math.floor(Number(input.currentKi) || 0)) : 0;
  const traits: string[] = [];

  if (unlocked && currentKi >= 1) {
    if (lvl >= unlockLvl) traits.push("magic");
    if (lvl >= 7) traits.push("coldIron", "alchemicalSilver");
    if (lvl >= 10) traits.push("lawful");
    if (lvl >= 16) traits.push("adamantine");
  }

  return Object.freeze({
    unlocked,
    maxPool,
    currentKi,
    drBypassTraits: Object.freeze(traits),
    canSpendExtraFlurryAttack: unlocked && currentKi >= 1,
    canSpendSpeedBoost: unlocked && currentKi >= 1,
    canSpendDodgeAc: unlocked && currentKi >= 1,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

const STUNNING_FIST_IMMUNE_TYPES = new Set(["construct", "ooze", "plant", "undead"]);

export interface StunningFistResult {
  readonly allowed: boolean;
  readonly reason: "ok" | "no-uses" | "once-per-round" | "target-immune";
  readonly maxDailyUses: number;
  readonly fortDc: number;
  readonly unlockedConditions: readonly string[];
  readonly original_book_verified: false;
}

export function evaluateStunningFist(input: {
  readonly monkLevel: number;
  readonly totalCharacterLevel: number;
  readonly wisMod: number;
  readonly usesRemaining: number;
  readonly usedThisRound?: boolean;
  readonly targetCreatureTypes?: readonly string[];
  readonly targetImmuneToCrits?: boolean;
  readonly targetIncorporeal?: boolean;
}): StunningFistResult {
  const monkLvl = Math.max(0, Math.floor(Number(input.monkLevel) || 0));
  const charLvl = Math.max(monkLvl, Math.floor(Number(input.totalCharacterLevel) || 1));
  const nonMonkLvl = Math.max(0, charLvl - monkLvl);
  const maxDailyUses = monkLvl + Math.floor(nonMonkLvl / 4);
  const fortDc = 10 + Math.floor(charLvl / 2) + Math.trunc(Number(input.wisMod) || 0);

  const unlockedConditions: string[] = ["stunned"];
  if (monkLvl >= 4) unlockedConditions.push("fatigued");
  if (monkLvl >= 8) unlockedConditions.push("sickened");
  if (monkLvl >= 12) unlockedConditions.push("staggered");
  if (monkLvl >= 16) unlockedConditions.push("blinded", "deafened");
  if (monkLvl >= 20) unlockedConditions.push("paralyzed");

  if (input.usedThisRound) {
    return Object.freeze({
      allowed: false,
      reason: "once-per-round",
      maxDailyUses,
      fortDc,
      unlockedConditions: Object.freeze(unlockedConditions),
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }
  if (Math.max(0, Math.floor(Number(input.usesRemaining) || 0)) <= 0) {
    return Object.freeze({
      allowed: false,
      reason: "no-uses",
      maxDailyUses,
      fortDc,
      unlockedConditions: Object.freeze(unlockedConditions),
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const targetTypes = (input.targetCreatureTypes ?? []).map((t) => String(t).trim().toLowerCase());
  const immune = Boolean(input.targetImmuneToCrits)
    || Boolean(input.targetIncorporeal)
    || targetTypes.some((t) => STUNNING_FIST_IMMUNE_TYPES.has(t));
  if (immune) {
    return Object.freeze({
      allowed: false,
      reason: "target-immune",
      maxDailyUses,
      fortDc,
      unlockedConditions: Object.freeze(unlockedConditions),
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  return Object.freeze({
    allowed: true,
    reason: "ok",
    maxDailyUses,
    fortDc,
    unlockedConditions: Object.freeze(unlockedConditions),
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  2. Generalized WeaponEnhancementBudget (Arcane Pool & Inquisitor Bane)    */
/* -------------------------------------------------------------------------- */

export interface WeaponPropertyCostSpec {
  readonly key: string;
  readonly label: string;
  readonly bonusEquivalent: number;
  readonly minMagusLevel: number;
  readonly extraDamageDice?: { readonly diceNumber: number; readonly dieSize: "d6"; readonly damageType: string };
  readonly burstDamageDiceOnCrit?: { readonly dieSize: "d10"; readonly damageType: string };
  readonly grantsKeen?: boolean;
  readonly grantsSpeed?: boolean;
}

export const ARCANE_POOL_WEAPON_PROPERTIES: Readonly<Record<string, WeaponPropertyCostSpec>> = Object.freeze({
  flaming: {
    key: "flaming",
    label: "Flaming",
    bonusEquivalent: 1,
    minMagusLevel: 5,
    extraDamageDice: { diceNumber: 1, dieSize: "d6", damageType: "fire" },
  },
  frost: {
    key: "frost",
    label: "Frost",
    bonusEquivalent: 1,
    minMagusLevel: 5,
    extraDamageDice: { diceNumber: 1, dieSize: "d6", damageType: "cold" },
  },
  keen: {
    key: "keen",
    label: "Keen",
    bonusEquivalent: 1,
    minMagusLevel: 5,
    grantsKeen: true,
  },
  shock: {
    key: "shock",
    label: "Shock",
    bonusEquivalent: 1,
    minMagusLevel: 5,
    extraDamageDice: { diceNumber: 1, dieSize: "d6", damageType: "electricity" },
  },
  "flaming-burst": {
    key: "flaming-burst",
    label: "Flaming Burst",
    bonusEquivalent: 2,
    minMagusLevel: 9,
    extraDamageDice: { diceNumber: 1, dieSize: "d6", damageType: "fire" },
    burstDamageDiceOnCrit: { dieSize: "d10", damageType: "fire" },
  },
  "icy-burst": {
    key: "icy-burst",
    label: "Icy Burst",
    bonusEquivalent: 2,
    minMagusLevel: 9,
    extraDamageDice: { diceNumber: 1, dieSize: "d6", damageType: "cold" },
    burstDamageDiceOnCrit: { dieSize: "d10", damageType: "cold" },
  },
  "shocking-burst": {
    key: "shocking-burst",
    label: "Shocking Burst",
    bonusEquivalent: 2,
    minMagusLevel: 9,
    extraDamageDice: { diceNumber: 1, dieSize: "d6", damageType: "electricity" },
    burstDamageDiceOnCrit: { dieSize: "d10", damageType: "electricity" },
  },
  speed: {
    key: "speed",
    label: "Speed",
    bonusEquivalent: 3,
    minMagusLevel: 9,
    grantsSpeed: true,
  },
  dancing: {
    key: "dancing",
    label: "Dancing",
    bonusEquivalent: 4,
    minMagusLevel: 13,
  },
  vorpal: {
    key: "vorpal",
    label: "Vorpal",
    bonusEquivalent: 5,
    minMagusLevel: 17,
  },
});

export interface WeaponEnhancementBudgetInput {
  readonly baseNumericEnh: number;
  readonly baseSpecialEquivalent?: number;
  readonly pointBudget: number;
  readonly classLevel?: number;
  /** Desired numeric enhancement points spent from budget (auto-filled when omitted). */
  readonly allocatedNumericEnh?: number;
  readonly selectedProperties?: readonly string[];
  readonly maxNumericEnh?: number;
  readonly maxTotalBonus?: number;
  readonly minNumericEnhForProps?: number;
  /** Optional ABP rules config (disabled / omitted preserves strict 1PP behavior). */
  readonly abpConfig?: AbpRulesConfig | null;
  /** Optional ABP Weapon Attunement bonus currently active on the target weapon. */
  readonly abpWeaponAttunement?: number;
}

export interface WeaponEnhancementBudgetResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly pointBudget: number;
  readonly spentPoints: number;
  readonly remainingPoints: number;
  readonly addedNumericEnh: number;
  readonly finalNumericEnh: number;
  readonly appliedProperties: readonly WeaponPropertyCostSpec[];
  readonly totalEquivalentBonus: number;
  /** True when ABP `classFeatureCompensation === "convert_to_special_abilities"` is active. */
  readonly abpCompensationApplied?: boolean;
  /** Overlapping numeric enhancement points converted 1-for-1 into weapon special ability equivalents. */
  readonly convertedSpecialAbilityPoints?: number;
  /** Effective ABP Weapon Attunement baseline considered on the weapon. */
  readonly abpWeaponAttunement?: number;
  readonly original_book_verified: false;
}

function resolveBudgetWeaponPropertySpec(rawKey: string): WeaponPropertyCostSpec | null {
  const key = String(rawKey).trim().toLowerCase().replaceAll(/\s+/g, "-");
  const arcaneSpec = ARCANE_POOL_WEAPON_PROPERTIES[key];
  if (arcaneSpec) return arcaneSpec;

  const enchantId = normalizeWeaponEnchantmentId(rawKey);
  if (!enchantId) return null;
  const def = WEAPON_ENCHANTMENTS[enchantId];
  if (!def || def.equivalentBonus <= 0) return null;
  return {
    key: enchantId.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(),
    label: def.name,
    bonusEquivalent: def.equivalentBonus,
    minMagusLevel: 1,
  };
}

/**
 * Evaluate Magus Arcane Pool / Paladin Divine Bond / Warpriest Sacred Weapon / Occultist Legacy Weapon
 * enhancement budget (CRB p. 468, UM p. 10, ACG p. 60, OA p. 59):
 * - Weapon must have >= +1 numeric enhancement before special properties can apply.
 * - Numeric enhancement caps at +5; total modified bonus equivalent caps at +10.
 * - Automatically converts overflow enhancement on a +4 weapon into selected properties without wasting points.
 * - Under ABP `classFeatureCompensation === "convert_to_special_abilities"`, overlapping class enhancement
 *   points convert 1-for-1 into weapon special ability equivalents within the +5 flat / +10 total caps.
 */
export function evaluateWeaponEnhancementBudget(
  input: WeaponEnhancementBudgetInput,
): WeaponEnhancementBudgetResult {
  const maxNumericEnh = input.maxNumericEnh ?? 5;
  const maxTotalBonus = input.maxTotalBonus ?? 10;
  const minNumericEnhForProps = input.minNumericEnhForProps ?? 1;
  const baseEnh = Math.max(0, Math.floor(Number(input.baseNumericEnh) || 0));
  const baseSpec = Math.max(0, Math.floor(Number(input.baseSpecialEquivalent ?? 0) || 0));
  const budget = Math.max(0, Math.floor(Number(input.pointBudget) || 0));
  const classLvl = input.classLevel !== undefined ? Math.max(1, Math.floor(input.classLevel)) : 20;

  const normAbp = input.abpConfig ? normalizeAbpConfig(input.abpConfig) : null;
  const abpWeaponActive = Boolean(
    normAbp
    && normAbp.mode !== "disabled"
    && normAbp.tweaks.specialAbilityTaxMode !== "no_weapon_armor_abp",
  );
  const abpAttune = abpWeaponActive
    ? Math.max(0, Math.floor(Number(input.abpWeaponAttunement ?? 0) || 0))
    : 0;
  const abpCompensationActive = Boolean(
    abpWeaponActive
    && normAbp?.tweaks.classFeatureCompensation === "convert_to_special_abilities",
  );

  const errors: string[] = [];
  const appliedProperties: WeaponPropertyCostSpec[] = [];
  let propCost = 0;

  for (const rawKey of input.selectedProperties ?? []) {
    const spec = resolveBudgetWeaponPropertySpec(rawKey);
    if (!spec) {
      errors.push(`Unknown weapon property "${rawKey}".`);
      continue;
    }
    const bypassLowLevelForAbpConversion =
      abpCompensationActive && abpAttune > 0 && spec.bonusEquivalent === 1;
    if (classLvl < spec.minMagusLevel && !bypassLowLevelForAbpConversion) {
      errors.push(`${spec.label} requires level ${spec.minMagusLevel}+ (current level ${classLvl}).`);
      continue;
    }
    if (!appliedProperties.some((p) => p.key === spec.key)) {
      appliedProperties.push(spec);
      propCost += spec.bonusEquivalent;
    }
  }

  const effectiveBaseEnh = abpCompensationActive
    ? Math.max(baseEnh, Math.min(maxNumericEnh, abpAttune))
    : baseEnh;
  const abpNumericOverlap = Math.max(0, effectiveBaseEnh - baseEnh);
  const rawMaxAddableNumeric = Math.max(0, maxNumericEnh - baseEnh);
  const maxAddableNumeric = Math.max(0, maxNumericEnh - effectiveBaseEnh);

  let addedNumericEnh = 0;
  let overflowConvertedFromAbp = 0;

  if (input.allocatedNumericEnh !== undefined) {
    const requestedNumeric = Math.max(0, Math.floor(input.allocatedNumericEnh));
    if (abpCompensationActive && abpNumericOverlap > 0) {
      if (requestedNumeric > rawMaxAddableNumeric) {
        errors.push(`Numeric enhancement cannot exceed +${maxNumericEnh} (weapon already +${baseEnh}).`);
      }
      addedNumericEnh = Math.min(requestedNumeric, maxAddableNumeric);
      overflowConvertedFromAbp = Math.min(
        Math.max(0, Math.min(requestedNumeric, rawMaxAddableNumeric) - maxAddableNumeric),
        abpNumericOverlap,
      );
    } else {
      if (requestedNumeric > maxAddableNumeric) {
        errors.push(`Numeric enhancement cannot exceed +${maxNumericEnh} (weapon already +${effectiveBaseEnh}).`);
      }
      addedNumericEnh = Math.min(requestedNumeric, maxAddableNumeric);
    }
  } else {
    addedNumericEnh = Math.min(maxAddableNumeric, Math.max(0, budget - propCost));
  }

  const finalNumericEnh = effectiveBaseEnh + addedNumericEnh;
  const spentPoints = addedNumericEnh + propCost;

  if (finalNumericEnh > maxNumericEnh && !errors.some((e) => e.startsWith("Numeric enhancement cannot exceed"))) {
    errors.push(`Numeric enhancement cannot exceed +${maxNumericEnh} (weapon already +${baseEnh}).`);
  }

  if (spentPoints > budget) {
    errors.push(`Enhancement allocation costs ${spentPoints} points, exceeding budget of ${budget}.`);
  }
  if (appliedProperties.length > 0 && finalNumericEnh < minNumericEnhForProps) {
    errors.push(`Weapon must have at least +${minNumericEnhForProps} numeric enhancement before adding special abilities.`);
  }

  const totalEquivalentBonus = finalNumericEnh + baseSpec + propCost;
  if (totalEquivalentBonus > maxTotalBonus) {
    errors.push(`Total modified weapon bonus (+${totalEquivalentBonus}) exceeds PF1e maximum of +${maxTotalBonus}.`);
  }

  const convertedSpecialAbilityPoints = abpCompensationActive && abpNumericOverlap > 0
    ? Math.min(budget, Math.max(overflowConvertedFromAbp, Math.min(propCost, abpNumericOverlap)))
    : 0;

  return Object.freeze({
    valid: errors.length === 0,
    errors: Object.freeze(errors),
    pointBudget: budget,
    spentPoints,
    remainingPoints: Math.max(0, budget - spentPoints),
    addedNumericEnh,
    finalNumericEnh,
    appliedProperties: Object.freeze(appliedProperties),
    totalEquivalentBonus,
    ...(abpWeaponActive
      ? {
          abpCompensationApplied: abpCompensationActive && abpAttune > 0,
          convertedSpecialAbilityPoints,
          abpWeaponAttunement: abpAttune,
        }
      : {}),
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface InquisitorBaneResult {
  readonly active: boolean;
  readonly effectiveEnhancementBonus: number;
  readonly addedEnhancementBonus: number;
  readonly bonusDiceCount: number;
  readonly bonusDieSize: "d6";
  readonly bonusDamageCategory: "weapon-base";
  readonly multiplyOnCrit: false;
  readonly doubleStackPrevented: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluate Inquisitor Bane / Greater Bane (APG p. 40, CRB p. 469):
 * - Matches target creature type/subtype against selected Bane type.
 * - Raises effective enhancement by +2 for attack, damage, AND DR bypass thresholds
 *   (+1 -> +3 cold iron/silver, +3 -> +5 alignment).
 * - Never double-stacks with a weapon that already carries matching Bane!
 * - Bonus 2d6 (or 4d6 at L12+ Greater Bane) is untyped weapon bonus damage (`multiplyOnCrit: false`).
 */
export function evaluateInquisitorBane(input: {
  readonly inquisitorLevel: number;
  readonly baseWeaponEnh: number;
  readonly selectedBaneType: string | null | undefined;
  readonly targetCreatureTypes?: readonly string[];
  readonly targetCreatureSubtypes?: readonly string[];
  readonly weaponAlreadyHasMatchingBane?: boolean;
}): InquisitorBaneResult {
  const inqLvl = Math.max(1, Math.floor(Number(input.inquisitorLevel) || 1));
  const baseEnh = Math.max(0, Math.floor(Number(input.baseWeaponEnh) || 0));
  const baneType = String(input.selectedBaneType ?? "").trim().toLowerCase();

  const allTargetTags = [
    ...(input.targetCreatureTypes ?? []),
    ...(input.targetCreatureSubtypes ?? []),
  ].map((t) => String(t).trim().toLowerCase()).filter(Boolean);

  const typeMatches = !baneType
    ? allTargetTags.length === 0
    : (allTargetTags.length === 0 || allTargetTags.includes(baneType));

  if (!typeMatches) {
    return Object.freeze({
      active: false,
      effectiveEnhancementBonus: baseEnh,
      addedEnhancementBonus: 0,
      bonusDiceCount: 0,
      bonusDieSize: "d6",
      bonusDamageCategory: "weapon-base",
      multiplyOnCrit: false,
      doubleStackPrevented: false,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const greaterBane = inqLvl >= 12;
  if (input.weaponAlreadyHasMatchingBane) {
    // Non-stacking Bane quality: no extra +2 enhancement; Greater Bane only upgrades 2d6 -> 4d6 (+2d6 delta).
    return Object.freeze({
      active: true,
      effectiveEnhancementBonus: baseEnh + 2,
      addedEnhancementBonus: 0,
      bonusDiceCount: greaterBane ? 2 : 0,
      bonusDieSize: "d6",
      bonusDamageCategory: "weapon-base",
      multiplyOnCrit: false,
      doubleStackPrevented: true,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  return Object.freeze({
    active: true,
    effectiveEnhancementBonus: baseEnh + 2,
    addedEnhancementBonus: 2,
    bonusDiceCount: greaterBane ? 4 : 2,
    bonusDieSize: "d6",
    bonusDamageCategory: "weapon-base",
    multiplyOnCrit: false,
    doubleStackPrevented: false,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  3. Generalized SpellWeaponDelivery (Magus Spellstrike, UM p. 10)          */
/* -------------------------------------------------------------------------- */

export interface SpellWeaponDeliveryInput {
  readonly spellName: string;
  readonly isMeleeTouchSpell: boolean;
  readonly isRangedTouchSpell?: boolean;
  readonly allowRangedSpellstrike?: boolean;
  readonly weaponCritThreatMin: number;
  readonly weaponCritMultiplier: number;
  readonly spellCombatActive?: boolean;
  readonly spellDamageFormula: string;
  readonly spellDamageType: string;
  readonly weaponDamageFormula: string;
  readonly weaponDamageType: string;
}

export interface SpellWeaponDeliveryResult {
  readonly allowed: boolean;
  readonly reason: "ok" | "not-touch-spell";
  readonly attackPenalty: number;
  readonly usesWeaponThreatRange: true;
  readonly effectiveCritThreatMin: number;
  readonly weaponCritMultiplier: number;
  /** Strictly capped at x2 per UM p. 10 / Paizo FAQ even on x3/x4 weapons! */
  readonly spellCritMultiplier: 2;
  readonly freeDeliveryAttack: boolean;
  readonly targetsNormalAc: true;
  readonly combinedInstances: readonly {
    readonly formula: string;
    readonly damageType: string;
    readonly source: "weapon" | "spell";
    readonly critMultiplierCap: number;
  }[];
  readonly original_book_verified: false;
}

/**
 * Evaluate Magus Spellstrike (UM p. 10) / Eldritch Archer Ranged Spellstrike delivery:
 * - Delivers melee touch spell through a melee weapon strike (targeting normal AC, not Touch AC).
 * - Uses weapon's critical threat range (e.g., 15–20 Keen Scimitar).
 * - Strictly caps the **spell** critical multiplier at `x2`, even on `x3` or `x4` weapons!
 */
export function evaluateSpellWeaponDelivery(
  input: SpellWeaponDeliveryInput,
): SpellWeaponDeliveryResult {
  const eligible = input.isMeleeTouchSpell || (Boolean(input.isRangedTouchSpell) && Boolean(input.allowRangedSpellstrike));
  const weaponCritThreatMin = Math.max(2, Math.min(20, Math.floor(Number(input.weaponCritThreatMin) || 20)));
  const weaponCritMultiplier = Math.max(2, Math.floor(Number(input.weaponCritMultiplier) || 2));

  if (!eligible) {
    return Object.freeze({
      allowed: false,
      reason: "not-touch-spell",
      attackPenalty: 0,
      usesWeaponThreatRange: true,
      effectiveCritThreatMin: weaponCritThreatMin,
      weaponCritMultiplier,
      spellCritMultiplier: 2,
      freeDeliveryAttack: false,
      targetsNormalAc: true,
      combinedInstances: Object.freeze([]),
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  return Object.freeze({
    allowed: true,
    reason: "ok",
    attackPenalty: input.spellCombatActive ? -2 : 0,
    usesWeaponThreatRange: true,
    effectiveCritThreatMin: weaponCritThreatMin,
    weaponCritMultiplier,
    spellCritMultiplier: 2,
    freeDeliveryAttack: true,
    targetsNormalAc: true,
    combinedInstances: Object.freeze([
      {
        formula: input.weaponDamageFormula,
        damageType: input.weaponDamageType,
        source: "weapon" as const,
        critMultiplierCap: weaponCritMultiplier,
      },
      {
        formula: input.spellDamageFormula,
        damageType: input.spellDamageType,
        source: "spell" as const,
        critMultiplierCap: 2,
      },
    ]),
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  4. Generalized EnergyBurstAction (Channel Energy, Lay on Hands, Bombs)    */
/* -------------------------------------------------------------------------- */

export type ChannelEnergyChoice =
  | "positive-heal-living"
  | "positive-harm-undead"
  | "negative-harm-living"
  | "negative-heal-undead";

export interface EnergyBurstTargetInput {
  readonly id: string;
  readonly name: string;
  readonly isUndead: boolean;
  readonly isConstruct?: boolean;
  readonly negativeEnergyAffinity?: boolean;
  readonly channelResistance?: number;
  readonly willSaveBonus?: number;
  readonly willSaveRoll?: number;
}

export interface EnergyBurstTargetOutcome {
  readonly targetId: string;
  readonly targetName: string;
  readonly excludedBySelective: boolean;
  readonly affected: boolean;
  readonly effect: "heal" | "damage" | "none";
  readonly effectiveWillSaveBonus: number;
  readonly savePassed: boolean | null;
  readonly amount: number;
}

export interface ChannelEnergyResult {
  readonly choice: ChannelEnergyChoice;
  readonly mode: "exclusive-choice";
  readonly diceCount: number;
  readonly formula: string;
  readonly maxDailyUses: number;
  readonly saveDc: number;
  readonly maxExcludedTargets: number;
  readonly radiusFt: 30;
  readonly outcomes: readonly EnergyBurstTargetOutcome[];
  readonly original_book_verified: false;
}

/**
 * Evaluate Cleric / Paladin Channel Energy (CRB p. 40):
 * - Strictly EXCLUSIVE choice per burst: either heals living OR harms undead (positive), or harms
 *   living OR heals undead (negative) — NEVER both in the same burst!
 * - Daily uses = `max(0, 3 + chaMod)` (respects negative Cha).
 * - Selective Channeling excludes up to `max(0, chaMod)` targets (CRB p. 132).
 * - Channel Resistance adds `+N` to undead Will saves against Channel Energy.
 */
export function evaluateChannelEnergy(input: {
  readonly clericLevel: number;
  readonly chaMod: number;
  readonly choice: ChannelEnergyChoice;
  readonly rolledAmount: number;
  readonly hasSelectiveChanneling?: boolean;
  readonly excludedTargetIds?: readonly string[];
  readonly targets: readonly EnergyBurstTargetInput[];
}): ChannelEnergyResult {
  const lvl = Math.max(1, Math.floor(Number(input.clericLevel) || 1));
  const cha = Math.trunc(Number(input.chaMod) || 0);
  const diceCount = Math.max(1, Math.ceil(lvl / 2));
  const maxDailyUses = Math.max(0, 3 + cha);
  const saveDc = 10 + Math.floor(lvl / 2) + cha;
  const maxExcludedTargets = input.hasSelectiveChanneling ? Math.max(0, cha) : 0;
  const excludedSet = new Set((input.excludedTargetIds ?? []).slice(0, maxExcludedTargets));
  const rawRoll = Math.max(0, Math.floor(Number(input.rolledAmount) || 0));

  const outcomes: EnergyBurstTargetOutcome[] = input.targets.map((t) => {
    const channelRes = t.isUndead ? Math.max(0, Math.floor(Number(t.channelResistance ?? 0) || 0)) : 0;
    const effectiveWill = Math.trunc(Number(t.willSaveBonus ?? 0) || 0) + channelRes;

    if (excludedSet.has(t.id)) {
      return {
        targetId: t.id,
        targetName: t.name,
        excludedBySelective: true,
        affected: false,
        effect: "none",
        effectiveWillSaveBonus: effectiveWill,
        savePassed: null,
        amount: 0,
      };
    }
    if (t.isConstruct) {
      return {
        targetId: t.id,
        targetName: t.name,
        excludedBySelective: false,
        affected: false,
        effect: "none",
        effectiveWillSaveBonus: effectiveWill,
        savePassed: null,
        amount: 0,
      };
    }

    const reactsAsUndead = t.isUndead || Boolean(t.negativeEnergyAffinity);
    let effect: "heal" | "damage" | "none" = "none";
    if (input.choice === "positive-heal-living" && !reactsAsUndead) effect = "heal";
    else if (input.choice === "positive-harm-undead" && reactsAsUndead) effect = "damage";
    else if (input.choice === "negative-harm-living" && !reactsAsUndead) effect = "damage";
    else if (input.choice === "negative-heal-undead" && reactsAsUndead) effect = "heal";

    if (effect === "none") {
      return {
        targetId: t.id,
        targetName: t.name,
        excludedBySelective: false,
        affected: false,
        effect: "none",
        effectiveWillSaveBonus: effectiveWill,
        savePassed: null,
        amount: 0,
      };
    }

    if (effect === "heal") {
      return {
        targetId: t.id,
        targetName: t.name,
        excludedBySelective: false,
        affected: true,
        effect: "heal",
        effectiveWillSaveBonus: effectiveWill,
        savePassed: null,
        amount: rawRoll,
      };
    }

    const savePassed = input.targets.length > 0 && t.willSaveRoll !== undefined
      ? (t.willSaveRoll + effectiveWill) >= saveDc
      : null;
    const amount = savePassed === true ? Math.max(1, Math.floor(rawRoll / 2)) : rawRoll;
    return {
      targetId: t.id,
      targetName: t.name,
      excludedBySelective: false,
      affected: true,
      effect: "damage",
      effectiveWillSaveBonus: effectiveWill,
      savePassed,
      amount,
    };
  });

  return Object.freeze({
    choice: input.choice,
    mode: "exclusive-choice",
    diceCount,
    formula: `${diceCount}d6`,
    maxDailyUses,
    saveDc,
    maxExcludedTargets,
    radiusFt: 30,
    outcomes: Object.freeze(outcomes),
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface LayOnHandsResult {
  readonly unlocked: boolean;
  readonly diceCount: number;
  readonly formula: string;
  readonly maxDailyUses: number;
  readonly actionCost: "swift" | "standard";
  readonly provokesAoO: false;
  readonly requiresMeleeTouchAttack: boolean;
  readonly allowsSave: false;
  readonly allowsSpellResistance: false;
  readonly effect: "heal" | "damage-undead";
  readonly removedConditions: readonly string[];
  readonly original_book_verified: false;
}

const MERCY_CONDITION_MAP: Readonly<Record<string, readonly string[]>> = Object.freeze({
  fatigued: ["fatigued"],
  shaken: ["shaken"],
  sickened: ["sickened"],
  dazed: ["dazed"],
  diseased: ["diseased"],
  staggered: ["staggered"],
  cursed: ["cursed"],
  exhausted: ["exhausted", "fatigued"],
  frightened: ["frightened", "shaken"],
  nauseated: ["nauseated", "sickened"],
  poisoned: ["poisoned"],
  blinded: ["blinded"],
  deafened: ["deafened"],
  paralyzed: ["paralyzed"],
  stunned: ["stunned"],
});

/**
 * Evaluate Paladin Lay on Hands (CRB p. 61):
 * - Unlocked at Paladin L2 (`floor(lvl/2)d6`, daily uses = `max(1, floor(lvl/2) + chaMod)`).
 * - Swift action on self (no AoO); Standard action on ally or melee touch vs undead (no save, no SR).
 * - Strips conditions matching owned Mercies when healing a living target.
 */
export function evaluateLayOnHands(input: {
  readonly paladinLevel: number;
  readonly chaMod: number;
  readonly targetIsSelf: boolean;
  readonly targetIsUndead?: boolean;
  readonly ownedMercies?: readonly string[];
  readonly targetActiveConditions?: readonly string[];
}): LayOnHandsResult {
  const lvl = Math.max(0, Math.floor(Number(input.paladinLevel) || 0));
  const unlocked = lvl >= 2;
  const diceCount = unlocked ? Math.floor(lvl / 2) : 0;
  const cha = Math.trunc(Number(input.chaMod) || 0);
  const maxDailyUses = unlocked ? Math.max(1, Math.floor(lvl / 2) + cha) : 0;
  const isUndead = Boolean(input.targetIsUndead) && !input.targetIsSelf;

  const removedConditions: string[] = [];
  if (unlocked && !isUndead && input.ownedMercies && input.targetActiveConditions) {
    const activeSet = new Set(input.targetActiveConditions.map((c) => String(c).trim().toLowerCase()));
    for (const mercy of input.ownedMercies) {
      const norm = String(mercy).trim().toLowerCase();
      const targets = MERCY_CONDITION_MAP[norm] ?? [norm];
      for (const cond of targets) {
        if (activeSet.has(cond) && !removedConditions.includes(cond)) {
          removedConditions.push(cond);
        }
      }
    }
  }

  return Object.freeze({
    unlocked,
    diceCount,
    formula: diceCount > 0 ? `${diceCount}d6` : "0",
    maxDailyUses,
    actionCost: input.targetIsSelf ? "swift" : "standard",
    provokesAoO: false,
    requiresMeleeTouchAttack: isUndead,
    allowsSave: false,
    allowsSpellResistance: false,
    effect: isUndead ? "damage-undead" : "heal",
    removedConditions: Object.freeze(removedConditions),
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface AlchemistBombEvaluationResult {
  readonly baseDiceFormula: "1d6";
  readonly extraDiceFormula: string | null;
  readonly totalDiceCount: number;
  readonly baseIntDamage: number;
  readonly throwAnythingBonus: number;
  readonly splashDamage: number;
  readonly splashSaveDc: number;
  readonly maxExcludedSquares: number;
  readonly excludedTargetIds: readonly string[];
  readonly allowFullAttack: boolean;
  readonly actionCost: "standard" | "full-round";
  readonly original_book_verified: false;
}

/**
 * Evaluate Alchemist Bomb (APG p. 27) + Precise Bombs + Fast Bombs + Throw Anything:
 * - Base `1d6 + Int mod` multiplies `x2` on crit; extra `(ceil(lvl/2)-1)d6` does NOT multiply.
 * - Splash = `max(1, 1 + Int mod)`, Reflex DC `10 + floor(alchLvl/2) + Int mod` for half.
 * - Precise Bombs excludes up to `max(0, Int mod)` squares; Fast Bombs unlocks full-attack throwing.
 */
export function evaluateAlchemistBomb(input: {
  readonly alchemistLevel: number;
  readonly intMod: number;
  readonly hasPreciseBombs?: boolean;
  readonly hasFastBombs?: boolean;
  readonly hasThrowAnything?: boolean;
  readonly requestedFullAttack?: boolean;
  readonly excludedTargetIds?: readonly string[];
}): AlchemistBombEvaluationResult {
  const lvl = Math.max(1, Math.floor(Number(input.alchemistLevel) || 1));
  const intMod = Math.trunc(Number(input.intMod) || 0);
  const totalDiceCount = Math.max(1, Math.ceil(lvl / 2));
  const extraCount = Math.max(0, totalDiceCount - 1);
  const maxExcludedSquares = input.hasPreciseBombs ? Math.max(0, intMod) : 0;
  const allowFullAttack = Boolean(input.hasFastBombs);

  return Object.freeze({
    baseDiceFormula: "1d6",
    extraDiceFormula: extraCount > 0 ? `${extraCount}d6` : null,
    totalDiceCount,
    baseIntDamage: intMod,
    throwAnythingBonus: input.hasThrowAnything !== false ? 1 : 0,
    splashDamage: Math.max(1, 1 + intMod),
    splashSaveDc: 10 + Math.floor(lvl / 2) + intMod,
    maxExcludedSquares,
    excludedTargetIds: Object.freeze((input.excludedTargetIds ?? []).slice(0, maxExcludedSquares)),
    allowFullAttack,
    actionCost: input.requestedFullAttack && allowFullAttack ? "full-round" : "standard",
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  5. Generalized CombatReactionTrigger (Swashbuckler Parry & Riposte)       */
/* -------------------------------------------------------------------------- */

export interface OpportuneParryInput {
  readonly weapon: {
    readonly isMelee: boolean;
    readonly handedness: "light" | "1h" | "2h" | "natural";
    readonly damageTypes: readonly string[];
    readonly name?: string;
    readonly baseTypes?: readonly string[];
  };
  /** Owned piercing-equivalence feats (`Slashing Grace`, `Fencing Grace`, `Dervish Dance`). */
  readonly weaponEquivalenceFeats?: readonly string[];
  readonly panacheRemaining: number;
  readonly aoosRemaining: number;
  readonly attackerSize: SizeKey;
  readonly defenderSize: SizeKey;
  readonly parryAttackBonus: number;
  readonly parryD20Roll: number;
  readonly incomingAttackTotal: number;
  readonly targetWithinMeleeReach?: boolean;
  readonly immediateActionAvailable?: boolean;
}

export interface OpportuneParryResult {
  readonly eligible: boolean;
  readonly blockReason:
    | null
    | "ineligible-weapon"
    | "no-panache"
    | "no-aoo";
  readonly panacheSpent: number;
  readonly aooSpent: number;
  readonly panacheRemainingAfter: number;
  readonly aoosRemainingAfter: number;
  readonly sizePenalty: number;
  readonly effectiveParryTotal: number;
  readonly parrySucceeded: boolean;
  readonly attackNegated: boolean;
  readonly riposteEligible: boolean;
  readonly riposteActionCost: "immediate" | null;
  readonly ripostePanacheCost: 0;
  readonly original_book_verified: false;
}

export function isSwashbucklerWeaponEligible(
  weapon: OpportuneParryInput["weapon"],
  equivalenceFeats: readonly string[] = [],
): boolean {
  if (!weapon.isMelee) return false;
  if (weapon.handedness !== "light" && weapon.handedness !== "1h") return false;
  const dmgTypes = new Set(weapon.damageTypes.map((d) => String(d).trim().toLowerCase()));
  if (dmgTypes.has("piercing")) return true;

  const feats = equivalenceFeats.map((f) => String(f).trim().toLowerCase());
  const hasSlashingGrace = feats.some((f) => f.includes("slashing grace") || f.includes("slashing-grace"));
  const hasDervishDance = feats.some((f) => f.includes("dervish dance") || f.includes("dervish-dance"));
  if (hasSlashingGrace && dmgTypes.has("slashing")) return true;
  if (hasDervishDance) {
    const isScimitar = /\bscimitar\b/i.test(String(weapon.name ?? ""))
      || (weapon.baseTypes ?? []).some((b) => String(b).toLowerCase() === "scimitar");
    if (isScimitar) return true;
  }
  return false;
}

/**
 * Evaluate Swashbuckler Opportune Parry and Riposte (ACG pp. 56–57):
 * - Weapon must be a light or one-handed piercing melee weapon (or Slashing Grace / Dervish Dance override).
 * - Costs 1 Panache AND 1 Attack of Opportunity.
 * - Suffers `-2` per size category the attacker exceeds the Swashbuckler.
 * - Riposte requires parry success, `>= 1` Panache remaining after spending 1 for Parry,
 *   target within melee reach, and an available immediate action (0 extra Panache cost).
 */
export function evaluateOpportuneParryAndRiposte(
  input: OpportuneParryInput,
): OpportuneParryResult {
  const panache = Math.max(0, Math.floor(Number(input.panacheRemaining) || 0));
  const aoos = Math.max(0, Math.floor(Number(input.aoosRemaining) || 0));

  if (!isSwashbucklerWeaponEligible(input.weapon, input.weaponEquivalenceFeats)) {
    return Object.freeze({
      eligible: false,
      blockReason: "ineligible-weapon",
      panacheSpent: 0,
      aooSpent: 0,
      panacheRemainingAfter: panache,
      aoosRemainingAfter: aoos,
      sizePenalty: 0,
      effectiveParryTotal: 0,
      parrySucceeded: false,
      attackNegated: false,
      riposteEligible: false,
      riposteActionCost: null,
      ripostePanacheCost: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }
  if (panache < 1) {
    return Object.freeze({
      eligible: false,
      blockReason: "no-panache",
      panacheSpent: 0,
      aooSpent: 0,
      panacheRemainingAfter: panache,
      aoosRemainingAfter: aoos,
      sizePenalty: 0,
      effectiveParryTotal: 0,
      parrySucceeded: false,
      attackNegated: false,
      riposteEligible: false,
      riposteActionCost: null,
      ripostePanacheCost: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }
  if (aoos < 1) {
    return Object.freeze({
      eligible: false,
      blockReason: "no-aoo",
      panacheSpent: 0,
      aooSpent: 0,
      panacheRemainingAfter: panache,
      aoosRemainingAfter: aoos,
      sizePenalty: 0,
      effectiveParryTotal: 0,
      parrySucceeded: false,
      attackNegated: false,
      riposteEligible: false,
      riposteActionCost: null,
      ripostePanacheCost: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const sizeRankMap = SIZE_RANK_ORDER as Readonly<Record<string, number>>;
  const attackerRank = sizeRankMap[input.attackerSize] ?? 4;
  const defenderRank = sizeRankMap[input.defenderSize] ?? 4;
  const sizeStepsLarger = Math.max(0, attackerRank - defenderRank);
  const sizePenalty = sizeStepsLarger * -2;
  const effectiveParryTotal = Math.trunc(input.parryD20Roll) + Math.trunc(input.parryAttackBonus) + sizePenalty;
  const parrySucceeded = effectiveParryTotal >= Math.trunc(input.incomingAttackTotal);
  const panacheAfter = panache - 1;
  const aoosAfter = aoos - 1;
  const riposteEligible = parrySucceeded
    && panacheAfter >= 1
    && input.targetWithinMeleeReach !== false
    && input.immediateActionAvailable !== false;

  return Object.freeze({
    eligible: true,
    blockReason: null,
    panacheSpent: 1,
    aooSpent: 1,
    panacheRemainingAfter: panacheAfter,
    aoosRemainingAfter: aoosAfter,
    sizePenalty,
    effectiveParryTotal,
    parrySucceeded,
    attackNegated: parrySucceeded,
    riposteEligible,
    riposteActionCost: riposteEligible ? "immediate" : null,
    ripostePanacheCost: 0,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface PanacheRegainResult {
  readonly maxPanache: number;
  readonly regained: number;
  readonly nextPanache: number;
  readonly reason: "ok" | "at-cap" | "ineligible-weapon" | "target-hd-too-low" | "no-event";
  readonly original_book_verified: false;
}

/**
 * Evaluate Swashbuckler Panache pool cap (`max(1, Cha mod)`) and regain (+1 on confirmed crit or
 * killing blow with eligible weapon against a foe with `HD >= floor(characterLevel / 2)`).
 */
export function evaluatePanachePoolRegain(input: {
  readonly chaMod: number;
  readonly currentPanache: number;
  readonly maxPanacheOverride?: number;
  readonly event?: "confirmed-crit" | "killing-blow" | null;
  readonly targetHitDice?: number;
  readonly characterLevel?: number;
  readonly weaponEligible?: boolean;
}): PanacheRegainResult {
  const maxPanache = input.maxPanacheOverride !== undefined
    ? Math.max(1, Math.floor(input.maxPanacheOverride))
    : Math.max(1, Math.trunc(Number(input.chaMod) || 0));
  const cur = Math.max(0, Math.min(maxPanache, Math.floor(Number(input.currentPanache) || 0)));

  if (!input.event) {
    return Object.freeze({ maxPanache, regained: 0, nextPanache: cur, reason: "no-event", original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED });
  }
  if (input.weaponEligible === false) {
    return Object.freeze({ maxPanache, regained: 0, nextPanache: cur, reason: "ineligible-weapon", original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED });
  }
  const minHd = Math.max(1, Math.floor(Math.max(1, Number(input.characterLevel ?? 1)) / 2));
  if (input.targetHitDice !== undefined && input.targetHitDice < minHd) {
    return Object.freeze({ maxPanache, regained: 0, nextPanache: cur, reason: "target-hd-too-low", original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED });
  }
  if (cur >= maxPanache) {
    return Object.freeze({ maxPanache, regained: 0, nextPanache: cur, reason: "at-cap", original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED });
  }

  return Object.freeze({
    maxPanache,
    regained: 1,
    nextPanache: Math.min(maxPanache, cur + 1),
    reason: "ok",
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  6. Generalized SpellPoolRecall (Magus Spell Recall / Improved Recall)     */
/* -------------------------------------------------------------------------- */

export interface MagusSpellRecallInput {
  readonly magusLevel: number;
  readonly spellLevel: number;
  readonly arcanePoolRemaining: number;
  readonly spellWasPreparedToday: boolean;
}

export interface MagusSpellRecallResult {
  readonly allowed: boolean;
  readonly reason: "ok" | "not-unlocked" | "unprepared-requires-l11" | "insufficient-arcane-pool" | "invalid-spell-level";
  readonly actionCost: "swift";
  readonly poolCost: number;
  readonly remainingAfter: number;
  readonly usedImprovedRecall: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluate Magus Spell Recall (L4+, UM p. 11) and Improved Spell Recall (L11+):
 * - L4+: Swift action, spend Arcane Pool = spell level to recall a prepared spell cast today.
 * - L11+: Cost for prepared spells = `max(1, floor(spellLevel / 2))`; can also prepare an
 *   unprepared spell from spellbook by spending Arcane Pool = full `spellLevel`.
 */
export function evaluateMagusSpellRecall(input: MagusSpellRecallInput): MagusSpellRecallResult {
  const magusLvl = Math.max(0, Math.floor(Number(input.magusLevel) || 0));
  const spellLvl = Math.floor(Number(input.spellLevel) || 0);
  const pool = Math.max(0, Math.floor(Number(input.arcanePoolRemaining) || 0));

  if (spellLvl <= 0 || spellLvl > 6) {
    return Object.freeze({
      allowed: false,
      reason: "invalid-spell-level",
      actionCost: "swift",
      poolCost: 0,
      remainingAfter: pool,
      usedImprovedRecall: false,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }
  if (magusLvl < 4) {
    return Object.freeze({
      allowed: false,
      reason: "not-unlocked",
      actionCost: "swift",
      poolCost: 0,
      remainingAfter: pool,
      usedImprovedRecall: false,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const improved = magusLvl >= 11;
  if (!input.spellWasPreparedToday && !improved) {
    return Object.freeze({
      allowed: false,
      reason: "unprepared-requires-l11",
      actionCost: "swift",
      poolCost: spellLvl,
      remainingAfter: pool,
      usedImprovedRecall: false,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const poolCost = input.spellWasPreparedToday
    ? (improved ? Math.max(1, Math.floor(spellLvl / 2)) : spellLvl)
    : spellLvl;

  if (pool < poolCost) {
    return Object.freeze({
      allowed: false,
      reason: "insufficient-arcane-pool",
      actionCost: "swift",
      poolCost,
      remainingAfter: pool,
      usedImprovedRecall: improved,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  return Object.freeze({
    allowed: true,
    reason: "ok",
    actionCost: "swift",
    poolCost,
    remainingAfter: pool - poolCost,
    usedImprovedRecall: improved,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  7. Generalized Class Turn-Loop Evaluators (Core/Base/Hybrid/Occult/Alt)   */
/* -------------------------------------------------------------------------- */

/* --- 7A. Antipaladin Smite Good & Touch of Corruption (APG pp. 118-119) --- */

const SMITE_GOOD_DOUBLE_TYPES = new Set(["outsider", "dragon"]);

export interface SmiteGoodEvaluationInput {
  readonly antipaladinLevel: number;
  readonly chaMod: number;
  readonly targetIsGood: boolean | null;
  readonly targetCreatureTypes?: readonly string[];
  readonly targetHasClericOrPaladinLevels?: boolean;
  readonly isFirstHit?: boolean;
  readonly isSmitedTarget?: boolean;
  readonly gmPrivacyMode?: boolean;
  readonly targetName?: string;
}

export interface SmiteGoodEvaluationResult {
  readonly effective: boolean;
  readonly maxDailyUses: number;
  readonly attackBonus: number;
  readonly damageBonus: number;
  readonly isDoubleFirstHit: boolean;
  readonly deflectionAcBonus: number;
  readonly deflectionScopedToTargetOnly: true;
  readonly bypassAllDr: boolean;
  readonly spendDailyUse: true;
  readonly warningMessage: string | null;
  readonly original_book_verified: false;
}

/**
 * Evaluate Antipaladin Smite Good (APG p. 119):
 * - Daily uses = `1 + floor((antipaladinLevel - 1) / 3)` (strictly class-level scaled).
 * - Uses `max(0, chaMod)` for attack & deflection AC (scoped only to smited target).
 * - First hit vs good outsider, good dragon, or good cleric/paladin deals `2 * antipaladinLevel`.
 * - Bypasses ALL DR against the smited good target; expends daily use even if target is non-Good.
 */
export function evaluateSmiteGood(input: SmiteGoodEvaluationInput): SmiteGoodEvaluationResult {
  const lvl = Math.max(1, Math.floor(Number(input.antipaladinLevel) || 1));
  const chaBonus = Math.max(0, Math.trunc(Number(input.chaMod) || 0));
  const maxDailyUses = 1 + Math.floor((lvl - 1) / 3);
  const isSmitedTarget = input.isSmitedTarget !== false;

  if (!isSmitedTarget) {
    return Object.freeze({
      effective: false,
      maxDailyUses,
      attackBonus: 0,
      damageBonus: 0,
      isDoubleFirstHit: false,
      deflectionAcBonus: 0,
      deflectionScopedToTargetOnly: true,
      bypassAllDr: false,
      spendDailyUse: true,
      warningMessage: null,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  if (input.targetIsGood === false) {
    const safeTarget = input.targetName ? ` ${input.targetName}` : "";
    const warningMessage = input.gmPrivacyMode
      ? "Smite Good has no effect against this target (daily use still expended)."
      : `Smite Good has no effect against non-Good target${safeTarget} (daily use still expended).`;
    return Object.freeze({
      effective: false,
      maxDailyUses,
      attackBonus: 0,
      damageBonus: 0,
      isDoubleFirstHit: false,
      deflectionAcBonus: 0,
      deflectionScopedToTargetOnly: true,
      bypassAllDr: false,
      spendDailyUse: true,
      warningMessage,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const normalizedTypes = (input.targetCreatureTypes ?? []).map((t) => String(t).trim().toLowerCase());
  const matchesDoubleTarget = Boolean(input.targetHasClericOrPaladinLevels)
    || normalizedTypes.some((t) => SMITE_GOOD_DOUBLE_TYPES.has(t));
  const isDoubleFirstHit = Boolean(input.isFirstHit) && matchesDoubleTarget;

  return Object.freeze({
    effective: true,
    maxDailyUses,
    attackBonus: chaBonus,
    damageBonus: isDoubleFirstHit ? lvl * 2 : lvl,
    isDoubleFirstHit,
    deflectionAcBonus: chaBonus,
    deflectionScopedToTargetOnly: true,
    bypassAllDr: true,
    spendDailyUse: true,
    warningMessage: null,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

const CRUELTY_UNLOCK_LEVELS: Readonly<Record<string, { readonly minLevel: number; readonly condition: string }>> = Object.freeze({
  fatigued: { minLevel: 3, condition: "fatigued" },
  shaken: { minLevel: 3, condition: "shaken" },
  sickened: { minLevel: 3, condition: "sickened" },
  dazed: { minLevel: 6, condition: "dazed" },
  diseased: { minLevel: 6, condition: "diseased" },
  staggered: { minLevel: 6, condition: "staggered" },
  cursed: { minLevel: 9, condition: "cursed" },
  exhausted: { minLevel: 9, condition: "exhausted" },
  frightened: { minLevel: 9, condition: "frightened" },
  nauseated: { minLevel: 9, condition: "nauseated" },
  poisoned: { minLevel: 9, condition: "poisoned" },
  blinded: { minLevel: 12, condition: "blinded" },
  deafened: { minLevel: 12, condition: "deafened" },
  paralyzed: { minLevel: 12, condition: "paralyzed" },
  stunned: { minLevel: 12, condition: "stunned" },
});

export interface TouchOfCorruptionResult {
  readonly unlocked: boolean;
  readonly diceCount: number;
  readonly formula: string;
  readonly maxDailyUses: number;
  readonly actionCost: "swift" | "standard";
  readonly provokesAoO: false;
  readonly requiresMeleeTouchAttack: boolean;
  readonly allowsSaveForDamage: false;
  readonly allowsSpellResistance: false;
  readonly effect: "damage-living" | "heal-undead";
  readonly crueltySaveDc: number;
  readonly appliedCruelties: readonly string[];
  readonly original_book_verified: false;
}

/**
 * Evaluate Antipaladin Touch of Corruption & Cruelties (APG p. 119):
 * - Unlocked at L2 (`floor(lvl/2)d6`, daily uses = `max(1, floor(lvl/2) + chaMod)`).
 * - Harms living (melee touch, no save on damage, no SR; Cruelties allow Fort DC `10 + floor(lvl/2) + chaMod`).
 * - Heals undead (swift action on self if undead, standard touch on allied undead).
 */
export function evaluateTouchOfCorruption(input: {
  readonly antipaladinLevel: number;
  readonly chaMod: number;
  readonly targetIsSelf?: boolean;
  readonly targetIsUndead?: boolean;
  readonly ownedCruelties?: readonly string[];
  readonly selectedCruelties?: readonly string[];
}): TouchOfCorruptionResult {
  const lvl = Math.max(0, Math.floor(Number(input.antipaladinLevel) || 0));
  const unlocked = lvl >= 2;
  const diceCount = unlocked ? Math.floor(lvl / 2) : 0;
  const cha = Math.trunc(Number(input.chaMod) || 0);
  const maxDailyUses = unlocked ? Math.max(1, Math.floor(lvl / 2) + cha) : 0;
  const isUndead = Boolean(input.targetIsUndead);
  const isSelfUndead = Boolean(input.targetIsSelf) && isUndead;
  const crueltySaveDc = 10 + Math.floor(lvl / 2) + cha;

  const appliedCruelties: string[] = [];
  if (unlocked && !isUndead) {
    const ownedSet = new Set((input.ownedCruelties ?? []).map((c) => String(c).trim().toLowerCase()));
    const requested = input.selectedCruelties ?? input.ownedCruelties ?? [];
    for (const raw of requested) {
      const key = String(raw).trim().toLowerCase();
      const spec = CRUELTY_UNLOCK_LEVELS[key];
      if (!spec || lvl < spec.minLevel) continue;
      if (ownedSet.size > 0 && !ownedSet.has(key)) continue;
      if (!appliedCruelties.includes(spec.condition)) {
        appliedCruelties.push(spec.condition);
      }
    }
  }

  return Object.freeze({
    unlocked,
    diceCount,
    formula: diceCount > 0 ? `${diceCount}d6` : "0",
    maxDailyUses,
    actionCost: isSelfUndead ? "swift" : "standard",
    provokesAoO: false,
    requiresMeleeTouchAttack: !isUndead,
    allowsSaveForDamage: false,
    allowsSpellResistance: false,
    effect: isUndead ? "heal-undead" : "damage-living",
    crueltySaveDc,
    appliedCruelties: Object.freeze(appliedCruelties),
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7B. Cavalier & Samurai Challenge + Samurai Resolve (APG p. 32 / UC p. 19) --- */

export type SamuraiResolveMode = "determined" | "resolute" | "unstoppable" | "greater-resolve" | "true-resolve";

export interface SamuraiResolveEvaluation {
  readonly unlocked: boolean;
  readonly maxDailyUses: number;
  readonly greaterResolveUnlocked: boolean;
  readonly trueResolveUnlocked: boolean;
  readonly mode: SamuraiResolveMode | null;
  readonly actionCost: "standard" | "immediate" | "free" | null;
  readonly removesConditions: readonly string[];
  readonly rerollsFortOrWillSave: boolean;
  readonly autoStabilizesAndActsConscious: boolean;
  readonly preventsDeathAtOneHp: boolean;
}

export interface ChallengeEvaluationInput {
  readonly classTag?: string;
  readonly variant?: "cavalier" | "samurai";
  readonly classLevel: number;
  readonly isTargetChallenged?: boolean;
  readonly attackerIsChallengedTarget?: boolean;
  readonly resolveMode?: SamuraiResolveMode;
  readonly resolveUsesRemaining?: number;
}

export interface ChallengeEvaluationResult {
  readonly variant: "cavalier" | "samurai";
  readonly actionCost: "swift";
  readonly maxDailyUses: number;
  readonly meleeDamageBonus: number;
  readonly acPenaltyVsNonChallenged: -2;
  readonly effectiveAcPenalty: 0 | -2;
  readonly resolve: SamuraiResolveEvaluation | null;
  readonly original_book_verified: false;
}

/**
 * Evaluate Cavalier / Samurai Challenge (APG p. 32, UC pp. 19–20):
 * - Daily uses = `1 + floor((classLevel - 1) / 3)`.
 * - `+classLevel` melee damage vs challenged target; `-2` AC vs ALL attacks from non-challenged foes.
 * - For Samurai, evaluates Resolve (L1+, `ceil(lvl / 2)` uses/day), Greater Resolve (L9+), and True Resolve (L17+).
 */
export function evaluateChallenge(input: ChallengeEvaluationInput): ChallengeEvaluationResult {
  const normTag = input.classTag ? normalizeClassTag(input.classTag) : "";
  const variant: "cavalier" | "samurai" =
    input.variant === "samurai" || normTag === "samurai" ? "samurai" : "cavalier";
  const lvl = Math.max(1, Math.floor(Number(input.classLevel) || 1));
  const maxDailyUses = 1 + Math.floor((lvl - 1) / 3);
  const isTargetChallenged = input.isTargetChallenged !== false;
  const attackerIsChallenged = input.attackerIsChallengedTarget === true;

  let resolve: SamuraiResolveEvaluation | null = null;
  if (variant === "samurai") {
    const resolveMax = Math.max(1, Math.ceil(lvl / 2));
    const greaterUnlocked = lvl >= 9;
    const trueUnlocked = lvl >= 17;
    const usesAvail = input.resolveUsesRemaining ?? resolveMax;
    const mode = input.resolveMode ?? null;
    const hasUses = mode === "true-resolve" ? usesAvail >= 2 : usesAvail >= 1;
    const modeLegal = mode === null
      ? false
      : mode === "greater-resolve"
        ? greaterUnlocked && hasUses
        : mode === "true-resolve"
          ? trueUnlocked && hasUses
          : hasUses;

    resolve = Object.freeze({
      unlocked: true,
      maxDailyUses: resolveMax,
      greaterResolveUnlocked: greaterUnlocked,
      trueResolveUnlocked: trueUnlocked,
      mode: modeLegal ? mode : null,
      actionCost: !modeLegal
        ? null
        : mode === "determined"
          ? "standard"
          : mode === "unstoppable"
            ? "free"
            : "immediate",
      removesConditions: Object.freeze(
        modeLegal && mode === "determined" ? ["fatigued", "shaken", "sickened"] : [],
      ),
      rerollsFortOrWillSave: Boolean(modeLegal && (mode === "resolute" || mode === "greater-resolve")),
      autoStabilizesAndActsConscious: Boolean(modeLegal && mode === "unstoppable"),
      preventsDeathAtOneHp: Boolean(modeLegal && mode === "true-resolve"),
    });
  }

  return Object.freeze({
    variant,
    actionCost: "swift",
    maxDailyUses,
    meleeDamageBonus: isTargetChallenged ? lvl : 0,
    acPenaltyVsNonChallenged: -2,
    effectiveAcPenalty: attackerIsChallenged ? 0 : -2,
    resolve,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7C. Generalized TargetedScalingStance (Studied Combat/Target, Favored Enemy, Quarry) --- */

export type TargetedScalingStanceKind =
  | "studied-combat"
  | "studied-target"
  | "favored-enemy"
  | "quarry";

export interface TargetedScalingStanceInput {
  readonly kind: TargetedScalingStanceKind;
  readonly classLevel: number;
  readonly classTag?: string;
  readonly intMod?: number;
  readonly hasQuickStudy?: boolean;
  readonly targetIsDesignated?: boolean;
  readonly targetCreatureTypes?: readonly string[];
  readonly targetCreatureSubtypes?: readonly string[];
  /** For `favored-enemy`: list of `{ type, bonus }` pairs (e.g. `{ type: "undead", bonus: 4 }`). */
  readonly favoredEnemies?: readonly { readonly type: string; readonly bonus: number }[];
  /** Optional explicit Improved Quarry flag (auto-enabled at L19 Ranger/Slayer). */
  readonly improvedQuarry?: boolean;
}

export interface TargetedScalingStanceResult {
  readonly kind: TargetedScalingStanceKind;
  readonly unlocked: boolean;
  readonly active: boolean;
  readonly bonusType: "insight" | "untyped";
  readonly attackBonus: number;
  readonly damageBonus: number;
  readonly skillBonus: number;
  readonly abilityDcBonus: number;
  readonly autoConfirmCrits: boolean;
  readonly actionCost: "free" | "swift" | "move" | "standard" | null;
  readonly maxSimultaneousTargets: number;
  readonly durationRounds: number | null;
  readonly original_book_verified: false;
}

/**
 * Generalized targeted-bonus stance evaluator covering:
 * - Investigator `Studied Combat` (L4+, `+floor(L/2)` insight melee atk/dmg, ACG p. 31)
 * - Slayer `Studied Target` (L1+, `+1..+5` untyped atk/dmg/skills/DCs, ACG p. 53)
 * - Ranger `Favored Enemy` (L1+, `+2/+4/+6/+8/+10` untyped vs matching type/subtype, CRB p. 64)
 * - Ranger/Slayer `Quarry` & `Improved Quarry` (`+2/+4` insight atk + auto-confirm crits, CRB p. 66 / ACG p. 55)
 */
export function evaluateTargetedScalingStance(
  input: TargetedScalingStanceInput,
): TargetedScalingStanceResult {
  const lvl = Math.max(0, Math.floor(Number(input.classLevel) || 0));
  const designated = input.targetIsDesignated !== false;

  if (input.kind === "studied-combat") {
    const unlocked = lvl >= 4;
    const bonus = unlocked && designated ? Math.floor(lvl / 2) : 0;
    const durationRounds = unlocked ? Math.max(1, Math.trunc(Number(input.intMod ?? 1) || 1)) : 0;
    return Object.freeze({
      kind: "studied-combat",
      unlocked,
      active: unlocked && designated,
      bonusType: "insight",
      attackBonus: bonus,
      damageBonus: bonus,
      skillBonus: 0,
      abilityDcBonus: 0,
      autoConfirmCrits: false,
      actionCost: unlocked ? (input.hasQuickStudy ? "swift" : "move") : null,
      maxSimultaneousTargets: unlocked ? 1 : 0,
      durationRounds,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  if (input.kind === "studied-target") {
    const unlocked = lvl >= 1;
    const tier = unlocked ? Math.min(5, 1 + Math.floor(lvl / 5)) : 0;
    const bonus = unlocked && designated ? tier : 0;
    return Object.freeze({
      kind: "studied-target",
      unlocked,
      active: unlocked && designated,
      bonusType: "untyped",
      attackBonus: bonus,
      damageBonus: bonus,
      skillBonus: bonus,
      abilityDcBonus: bonus,
      autoConfirmCrits: false,
      actionCost: !unlocked ? null : (lvl >= 7 ? "swift" : "move"),
      maxSimultaneousTargets: tier,
      durationRounds: null,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  if (input.kind === "favored-enemy") {
    const unlocked = lvl >= 1;
    const maxLegalBonus = unlocked ? 2 + 2 * Math.floor(lvl / 5) : 0;
    const targetTags = new Set(
      [...(input.targetCreatureTypes ?? []), ...(input.targetCreatureSubtypes ?? [])]
        .map((t) => String(t).trim().toLowerCase())
        .filter(Boolean),
    );
    let bestBonus = 0;
    for (const fe of input.favoredEnemies ?? []) {
      const feType = String(fe.type ?? "").trim().toLowerCase();
      if (!feType) continue;
      if (targetTags.size === 0 || targetTags.has(feType)) {
        const clamped = Math.min(maxLegalBonus, Math.max(0, Math.floor(fe.bonus / 2) * 2));
        if (clamped > bestBonus) bestBonus = clamped;
      }
    }
    const active = unlocked && designated && bestBonus > 0;
    return Object.freeze({
      kind: "favored-enemy",
      unlocked,
      active,
      bonusType: "untyped",
      attackBonus: active ? bestBonus : 0,
      damageBonus: active ? bestBonus : 0,
      skillBonus: active ? bestBonus : 0,
      abilityDcBonus: 0,
      autoConfirmCrits: false,
      actionCost: null,
      maxSimultaneousTargets: unlocked ? 1 + Math.floor(lvl / 5) : 0,
      durationRounds: null,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  // kind === "quarry"
  const normTag = input.classTag ? normalizeClassTag(input.classTag) : "ranger";
  const unlockLvl = normTag === "slayer" ? 14 : 11;
  const unlocked = lvl >= unlockLvl;
  const improved = unlocked && (Boolean(input.improvedQuarry) || lvl >= 19);
  const active = unlocked && designated;
  const bonus = active ? (improved ? 4 : 2) : 0;

  return Object.freeze({
    kind: "quarry",
    unlocked,
    active,
    bonusType: "insight",
    attackBonus: bonus,
    damageBonus: 0,
    skillBonus: 0,
    abilityDcBonus: 0,
    autoConfirmCrits: active,
    actionCost: !unlocked ? null : (improved ? "free" : "standard"),
    maxSimultaneousTargets: unlocked ? 1 : 0,
    durationRounds: null,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7D. Generalized PrecisionRiderDice (Sneak Attack, Studied/Precise Strike, Painful Stare, Hidden Strike) --- */

export type PrecisionRiderKind =
  | "sneak-attack"
  | "studied-strike"
  | "precise-strike"
  | "painful-stare"
  | "hidden-strike";

export interface PrecisionRiderInput {
  readonly kind: PrecisionRiderKind;
  readonly classLevel: number;
  readonly classTag?: string;
  /** Optional explicit dice override for multiclass Sneak Attack stacks. */
  readonly diceCountOverride?: number;
  readonly targetImmuneToPrecision?: boolean;
  readonly targetHasConcealment?: boolean;
  readonly ignoresConcealment?: boolean;
  /** For `sneak-attack`: target is flanked or denied Dex to AC. */
  readonly targetDeniedDexOrFlanked?: boolean;
  /** For `precise-strike`: panache remaining (`>= 1` required), free off-hand, eligible weapon, swift double spend. */
  readonly panacheRemaining?: number;
  readonly offHandFree?: boolean;
  readonly weaponEligible?: boolean;
  readonly spendPanacheToDouble?: boolean;
  /** For `painful-stare`: true when triggered by Mesmerist's own attack (adds `+floor(L/3)d6`). */
  readonly triggeredByMesmeristSelf?: boolean;
  readonly alreadyTriggeredThisRound?: boolean;
  /** For `hidden-strike`: true when target is unaware (1d8 per die), false for reduced tier (1d4 per die). */
  readonly targetUnaware?: boolean;
}

export interface PrecisionRiderResult {
  readonly kind: PrecisionRiderKind;
  readonly active: boolean;
  readonly blockedReason: string | null;
  readonly diceCount: number;
  readonly dieSize: "d4" | "d6" | "d8" | null;
  readonly flatBonus: number;
  readonly formula: string;
  readonly multiplyOnCrit: false;
  readonly isPrecisionDamage: true;
  readonly endsStudiedCombat: boolean;
  readonly panacheSpent: number;
  readonly original_book_verified: false;
}

/**
 * Generalized precision damage rider evaluator covering Sneak Attack, Studied Strike,
 * Swashbuckler Precise Strike (`+L`/`2L`), Mesmerist Painful Stare, and Vigilante Hidden Strike (`1d8`/`1d4`).
 * Precision damage NEVER multiplies on critical hits (`multiplyOnCrit: false`).
 */
export function evaluatePrecisionRiderDice(input: PrecisionRiderInput): PrecisionRiderResult {
  const lvl = Math.max(0, Math.floor(Number(input.classLevel) || 0));
  const blocked = (reason: string): PrecisionRiderResult =>
    Object.freeze({
      kind: input.kind,
      active: false,
      blockedReason: reason,
      diceCount: 0,
      dieSize: null,
      flatBonus: 0,
      formula: "0",
      multiplyOnCrit: false,
      isPrecisionDamage: true,
      endsStudiedCombat: false,
      panacheSpent: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });

  if (input.targetImmuneToPrecision) {
    return blocked("target-immune-to-precision");
  }
  if (input.targetHasConcealment && !input.ignoresConcealment && input.kind !== "painful-stare") {
    return blocked("target-has-concealment");
  }

  if (input.kind === "sneak-attack") {
    if (input.targetDeniedDexOrFlanked === false) {
      return blocked("target-not-flanked-or-denied-dex");
    }
    const normTag = input.classTag ? normalizeClassTag(input.classTag) : "rogue";
    const diceCount = input.diceCountOverride !== undefined
      ? Math.max(0, Math.floor(input.diceCountOverride))
      : (normTag === "slayer" ? Math.floor(lvl / 3) : Math.ceil(lvl / 2));
    if (diceCount <= 0) return blocked("not-unlocked");
    return Object.freeze({
      kind: "sneak-attack",
      active: true,
      blockedReason: null,
      diceCount,
      dieSize: "d6",
      flatBonus: 0,
      formula: `${diceCount}d6`,
      multiplyOnCrit: false,
      isPrecisionDamage: true,
      endsStudiedCombat: false,
      panacheSpent: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  if (input.kind === "studied-strike") {
    if (lvl < 4) return blocked("not-unlocked");
    const diceCount = Math.floor((lvl - 2) / 2);
    return Object.freeze({
      kind: "studied-strike",
      active: true,
      blockedReason: null,
      diceCount,
      dieSize: "d6",
      flatBonus: 0,
      formula: `${diceCount}d6`,
      multiplyOnCrit: false,
      isPrecisionDamage: true,
      endsStudiedCombat: true,
      panacheSpent: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  if (input.kind === "precise-strike") {
    if (lvl < 3) return blocked("not-unlocked");
    const panache = Math.max(0, Math.floor(Number(input.panacheRemaining ?? 1) || 0));
    if (panache < 1) return blocked("no-panache");
    if (input.weaponEligible === false) return blocked("ineligible-weapon");
    if (input.offHandFree === false) return blocked("off-hand-not-free");
    const doubled = Boolean(input.spendPanacheToDouble) && panache >= 1;
    const flatBonus = doubled ? lvl * 2 : lvl;
    return Object.freeze({
      kind: "precise-strike",
      active: true,
      blockedReason: null,
      diceCount: 0,
      dieSize: null,
      flatBonus,
      formula: `${flatBonus}`,
      multiplyOnCrit: false,
      isPrecisionDamage: true,
      endsStudiedCombat: false,
      panacheSpent: doubled ? 1 : 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  if (input.kind === "painful-stare") {
    if (lvl < 1) return blocked("not-unlocked");
    if (input.alreadyTriggeredThisRound) return blocked("once-per-round");
    const flatBonus = Math.max(1, Math.floor(lvl / 2));
    const diceCount = input.triggeredByMesmeristSelf ? Math.floor(lvl / 3) : 0;
    const formula = diceCount > 0 ? `${diceCount}d6+${flatBonus}` : `${flatBonus}`;
    return Object.freeze({
      kind: "painful-stare",
      active: true,
      blockedReason: null,
      diceCount,
      dieSize: diceCount > 0 ? "d6" : null,
      flatBonus,
      formula,
      multiplyOnCrit: false,
      isPrecisionDamage: true,
      endsStudiedCombat: false,
      panacheSpent: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  // kind === "hidden-strike" (Vigilante Stalker, UI p. 11)
  if (lvl < 1) return blocked("not-unlocked");
  const diceCount = Math.ceil(lvl / 2);
  const dieSize: "d8" | "d4" = input.targetUnaware !== false ? "d8" : "d4";
  return Object.freeze({
    kind: "hidden-strike",
    active: true,
    blockedReason: null,
    diceCount,
    dieSize,
    flatBonus: 0,
    formula: `${diceCount}${dieSize}`,
    multiplyOnCrit: false,
    isPrecisionDamage: true,
    endsStudiedCombat: false,
    panacheSpent: 0,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7E. Warpriest Sacred Weapon, Fervor & Sacred Armor (ACG pp. 60-62) --- */

const SACRED_WEAPON_DICE_TABLE: Readonly<Record<"sm" | "med" | "lg", readonly [string, string, string, string, string]>> = Object.freeze({
  sm: Object.freeze(["1d4", "1d6", "1d8", "1d10", "2d6"] as const),
  med: Object.freeze(["1d6", "1d8", "1d10", "2d6", "2d8"] as const),
  lg: Object.freeze(["1d8", "2d6", "2d8", "3d6", "3d8"] as const),
});

export interface WarpriestSacredWeaponResult {
  readonly sacredDamageDie: string;
  readonly enhancementUnlocked: boolean;
  readonly enhancementBudget: number;
  readonly maxRoundsPerDay: number;
  readonly actionCost: "swift";
  readonly budgetResolution: WeaponEnhancementBudgetResult;
  readonly original_book_verified: false;
}

export function evaluateWarpriestSacredWeapon(input: {
  readonly warpriestLevel: number;
  readonly size?: "sm" | "med" | "lg";
  readonly baseWeaponEnh?: number;
  readonly baseSpecialEquivalent?: number;
  readonly allocatedNumericEnh?: number;
  readonly selectedProperties?: readonly string[];
  readonly abpConfig?: AbpRulesConfig | null;
  readonly abpWeaponAttunement?: number;
}): WarpriestSacredWeaponResult {
  const lvl = Math.max(1, Math.floor(Number(input.warpriestLevel) || 1));
  const tierIdx = lvl >= 20 ? 4 : (lvl >= 15 ? 3 : (lvl >= 10 ? 2 : (lvl >= 5 ? 1 : 0)));
  const size = input.size ?? "med";
  const sacredDamageDie = SACRED_WEAPON_DICE_TABLE[size][tierIdx]!;
  const enhancementUnlocked = lvl >= 4;
  const enhancementBudget = enhancementUnlocked ? Math.min(5, Math.floor(lvl / 4)) : 0;

  const budgetResolution = evaluateWeaponEnhancementBudget({
    baseNumericEnh: input.baseWeaponEnh ?? 0,
    baseSpecialEquivalent: input.baseSpecialEquivalent ?? 0,
    pointBudget: enhancementBudget,
    classLevel: lvl,
    ...(input.allocatedNumericEnh !== undefined ? { allocatedNumericEnh: input.allocatedNumericEnh } : {}),
    ...(input.selectedProperties ? { selectedProperties: input.selectedProperties } : {}),
    ...(input.abpConfig !== undefined ? { abpConfig: input.abpConfig } : {}),
    ...(input.abpWeaponAttunement !== undefined ? { abpWeaponAttunement: input.abpWeaponAttunement } : {}),
  });

  return Object.freeze({
    sacredDamageDie,
    enhancementUnlocked,
    enhancementBudget,
    maxRoundsPerDay: enhancementUnlocked ? lvl : 0,
    actionCost: "swift",
    budgetResolution,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface WarpriestFervorResult {
  readonly unlocked: boolean;
  readonly maxDailyUses: number;
  readonly diceCount: number;
  readonly formula: string;
  readonly mode: "heal" | "harm" | "swift-self-spell";
  readonly allowed: boolean;
  readonly reason: string | null;
  readonly actionCost: "swift" | "standard";
  readonly provokesAoO: false;
  readonly ignoresSomaticComponents: boolean;
  readonly expendsSpellSlot: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluate Warpriest Fervor (ACG p. 61):
 * - Unlocked at L2; daily uses = `max(1, floor(lvl / 2) + wisMod)`.
 * - Healing/harming scales `1d6` at L2, `+1d6` every 3 levels (`2d6` L5 .. `7d6` L20).
 * - `swift-self-spell` casts any Warpriest spell (`castingTime <= 1 round`) targeting self ONLY as a
 *   swift action without AoO or somatic components (still consumes the spell slot).
 */
export function evaluateWarpriestFervor(input: {
  readonly warpriestLevel: number;
  readonly wisMod: number;
  readonly mode: "heal" | "harm" | "swift-self-spell";
  readonly targetIsSelf?: boolean;
  readonly spellTargetsSelfOnly?: boolean;
  readonly spellCastingTimeExceedsOneRound?: boolean;
}): WarpriestFervorResult {
  const lvl = Math.max(0, Math.floor(Number(input.warpriestLevel) || 0));
  const unlocked = lvl >= 2;
  const wis = Math.trunc(Number(input.wisMod) || 0);
  const maxDailyUses = unlocked ? Math.max(1, Math.floor(lvl / 2) + wis) : 0;
  const diceCount = unlocked ? 1 + Math.floor((lvl - 2) / 3) : 0;

  if (!unlocked) {
    return Object.freeze({
      unlocked: false,
      maxDailyUses: 0,
      diceCount: 0,
      formula: "0",
      mode: input.mode,
      allowed: false,
      reason: "Fervor unlocks at Warpriest level 2.",
      actionCost: "standard",
      provokesAoO: false,
      ignoresSomaticComponents: false,
      expendsSpellSlot: false,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  if (input.mode === "swift-self-spell") {
    if (input.spellTargetsSelfOnly === false) {
      return Object.freeze({
        unlocked: true,
        maxDailyUses,
        diceCount,
        formula: `${diceCount}d6`,
        mode: "swift-self-spell",
        allowed: false,
        reason: "Fervor swift casting applies only to Warpriest spells targeting self.",
        actionCost: "swift",
        provokesAoO: false,
        ignoresSomaticComponents: true,
        expendsSpellSlot: true,
        original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
      });
    }
    if (input.spellCastingTimeExceedsOneRound) {
      return Object.freeze({
        unlocked: true,
        maxDailyUses,
        diceCount,
        formula: `${diceCount}d6`,
        mode: "swift-self-spell",
        allowed: false,
        reason: "Fervor cannot accelerate spells with casting time longer than 1 round.",
        actionCost: "swift",
        provokesAoO: false,
        ignoresSomaticComponents: true,
        expendsSpellSlot: true,
        original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
      });
    }
    return Object.freeze({
      unlocked: true,
      maxDailyUses,
      diceCount,
      formula: `${diceCount}d6`,
      mode: "swift-self-spell",
      allowed: true,
      reason: null,
      actionCost: "swift",
      provokesAoO: false,
      ignoresSomaticComponents: true,
      expendsSpellSlot: true,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  return Object.freeze({
    unlocked: true,
    maxDailyUses,
    diceCount,
    formula: `${diceCount}d6`,
    mode: input.mode,
    allowed: true,
    reason: null,
    actionCost: input.targetIsSelf ? "swift" : "standard",
    provokesAoO: false,
    ignoresSomaticComponents: false,
    expendsSpellSlot: false,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface WarpriestSacredArmorResult {
  readonly unlocked: boolean;
  readonly pointBudget: number;
  readonly maxMinutesPerDay: number;
  readonly actionCost: "swift";
  readonly addedNumericEnh: number;
  readonly finalNumericEnh: number;
  readonly totalEquivalentBonus: number;
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly original_book_verified: false;
}

/**
 * Evaluate Warpriest Sacred Armor (ACG p. 62):
 * - Unlocked at L7 (`+1` at L7, `+2` L10, `+3` L13, `+4` L16, `+5` L19), swift action, `warpriestLevel` minutes/day.
 * - Caps numeric armor enhancement at `+5` and total modified armor equivalent at `+10`.
 */
export function evaluateWarpriestSacredArmor(input: {
  readonly warpriestLevel: number;
  readonly baseArmorEnh?: number;
  readonly baseSpecialEquivalent?: number;
  readonly specialPropertyEquivalent?: number;
  readonly allocatedNumericEnh?: number;
}): WarpriestSacredArmorResult {
  const lvl = Math.max(0, Math.floor(Number(input.warpriestLevel) || 0));
  const unlocked = lvl >= 7;
  const pointBudget = unlocked ? Math.min(5, 1 + Math.floor((lvl - 7) / 3)) : 0;
  const baseEnh = Math.max(0, Math.floor(Number(input.baseArmorEnh ?? 0) || 0));
  const baseSpec = Math.max(0, Math.floor(Number(input.baseSpecialEquivalent ?? 0) || 0));
  const propCost = Math.max(0, Math.floor(Number(input.specialPropertyEquivalent ?? 0) || 0));
  const errors: string[] = [];

  if (!unlocked) {
    return Object.freeze({
      unlocked: false,
      pointBudget: 0,
      maxMinutesPerDay: 0,
      actionCost: "swift",
      addedNumericEnh: 0,
      finalNumericEnh: baseEnh,
      totalEquivalentBonus: baseEnh + baseSpec,
      valid: false,
      errors: Object.freeze(["Sacred Armor unlocks at Warpriest level 7."]),
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const maxAddableNumeric = Math.max(0, 5 - baseEnh);
  const desiredNumeric = input.allocatedNumericEnh !== undefined
    ? Math.max(0, Math.floor(input.allocatedNumericEnh))
    : Math.min(maxAddableNumeric, Math.max(0, pointBudget - propCost));
  if (desiredNumeric > maxAddableNumeric) {
    errors.push(`Numeric armor enhancement cannot exceed +5 (armor already +${baseEnh}).`);
  }
  const addedNumericEnh = Math.min(desiredNumeric, maxAddableNumeric);
  const finalNumericEnh = baseEnh + addedNumericEnh;
  const spent = addedNumericEnh + propCost;
  if (spent > pointBudget) {
    errors.push(`Sacred Armor allocation (${spent}) exceeds budget (${pointBudget}).`);
  }
  if (propCost > 0 && finalNumericEnh < 1) {
    errors.push("Armor must have at least +1 numeric enhancement before adding special properties.");
  }
  const totalEquivalentBonus = finalNumericEnh + baseSpec + propCost;
  if (totalEquivalentBonus > 10) {
    errors.push(`Total armor equivalent (+${totalEquivalentBonus}) exceeds maximum +10.`);
  }

  return Object.freeze({
    unlocked: true,
    pointBudget,
    maxMinutesPerDay: lvl,
    actionCost: "swift",
    addedNumericEnh,
    finalNumericEnh,
    totalEquivalentBonus,
    valid: errors.length === 0,
    errors: Object.freeze(errors),
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7F. Skald Inspired Rage (ACG p. 49) --- */

export interface SkaldInspiredRageInput {
  readonly skaldLevel: number;
  /** Ally MUST explicitly opt in to receive Inspired Rage (ACG p. 49). */
  readonly allyAccepted: boolean;
  readonly isSkaldSelf?: boolean;
  /** Optional ally Barbarian / Bloodrager class level for own-rage tier substitution (ACG p. 49). */
  readonly allyOwnRageClassTag?: string;
  readonly allyOwnRageLevel?: number;
  readonly allyUseOwnRageValues?: boolean;
  readonly allyHasMomentOfClarity?: boolean;
}

export interface SkaldInspiredRageResult {
  readonly active: boolean;
  readonly startActionCost: "standard" | "move" | "swift";
  readonly countsAsRageFeatureForPrereqs: false;
  readonly usedAllyOwnRageValues: boolean;
  readonly strBonus: number;
  readonly conBonus: number;
  readonly meleeAttackBonus: number;
  readonly meleeDamageBonus: number;
  readonly willSaveBonus: number;
  readonly bonusType: "morale" | "untyped" | null;
  readonly acPenalty: number;
  readonly blocksSpellcasting: boolean;
  readonly allowsSkaldSpells: boolean;
  readonly causesPostRageFatigue: false;
  readonly original_book_verified: false;
}

/**
 * Evaluate Skald Inspired Rage (ACG p. 49):
 * - Raging Song uses Bardic Performance rounds (NEVER grants Barbarian `rage` prerequisite).
 * - Opt-in per ally: `+2/+4/+6 morale` Str & Con (L1/L8/L16), `+1/+2/+3 morale` Will, `-1` AC,
 *   blocks spellcasting/concentration (Skald may cast Skald spells), NO post-rage fatigue.
 * - Allies with their own Rage / Bloodrage / Unchained Rage may substitute their own Rage values
 *   without spending their own Rage rounds or suffering fatigue.
 */
export function evaluateSkaldInspiredRage(
  input: SkaldInspiredRageInput,
): SkaldInspiredRageResult {
  const lvl = Math.max(1, Math.floor(Number(input.skaldLevel) || 1));
  const startActionCost: "standard" | "move" | "swift" = lvl >= 13 ? "swift" : (lvl >= 7 ? "move" : "standard");

  if (!input.allyAccepted) {
    return Object.freeze({
      active: false,
      startActionCost,
      countsAsRageFeatureForPrereqs: false,
      usedAllyOwnRageValues: false,
      strBonus: 0,
      conBonus: 0,
      meleeAttackBonus: 0,
      meleeDamageBonus: 0,
      willSaveBonus: 0,
      bonusType: null,
      acPenalty: 0,
      blocksSpellcasting: false,
      allowsSkaldSpells: Boolean(input.isSkaldSelf),
      causesPostRageFatigue: false,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const allyOwnTag = input.allyOwnRageClassTag ? normalizeClassTag(input.allyOwnRageClassTag) : "";
  const allyOwnLvl = Math.max(0, Math.floor(Number(input.allyOwnRageLevel ?? 0) || 0));
  const canSubstitute = allyOwnLvl >= 1
    && input.allyUseOwnRageValues !== false
    && (allyOwnTag === "barbarian" || allyOwnTag === "unchained_barbarian" || allyOwnTag === "bloodrager");

  if (canSubstitute) {
    const ownProfile = resolveRageProfile({
      isUnchainedBarbarian: allyOwnTag === "unchained_barbarian",
      isBloodrager: allyOwnTag === "bloodrager",
      classLevel: allyOwnLvl,
      hasMomentOfClarity: input.allyHasMomentOfClarity,
    });
    return Object.freeze({
      active: true,
      startActionCost,
      countsAsRageFeatureForPrereqs: false,
      usedAllyOwnRageValues: true,
      strBonus: ownProfile.strBonus,
      conBonus: ownProfile.conBonus,
      meleeAttackBonus: ownProfile.meleeAttackBonus,
      meleeDamageBonus: ownProfile.meleeDamageBonus,
      willSaveBonus: ownProfile.willSaveBonus,
      bonusType: ownProfile.variant === "unchained-barbarian" ? "untyped" : "morale",
      acPenalty: ownProfile.acPenalty,
      blocksSpellcasting: !input.allyHasMomentOfClarity && !input.isSkaldSelf,
      allowsSkaldSpells: Boolean(input.isSkaldSelf),
      causesPostRageFatigue: false,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const tier = lvl >= 16 ? 3 : (lvl >= 8 ? 2 : 1);
  return Object.freeze({
    active: true,
    startActionCost,
    countsAsRageFeatureForPrereqs: false,
    usedAllyOwnRageValues: false,
    strBonus: tier * 2,
    conBonus: tier * 2,
    meleeAttackBonus: 0,
    meleeDamageBonus: 0,
    willSaveBonus: tier,
    bonusType: "morale",
    acPenalty: -1,
    blocksSpellcasting: !input.allyHasMomentOfClarity && !input.isSkaldSelf,
    allowsSkaldSpells: Boolean(input.isSkaldSelf),
    causesPostRageFatigue: false,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7G. Witch Hex & Cackle (APG p. 66) + Unchained Rogue Debilitating Injury (PU p. 21) --- */

const CACKLE_EXTENDABLE_HEXES = new Set([
  "agony",
  "charm",
  "evil-eye",
  "fortune",
  "misfortune",
]);

export interface WitchHexEvaluationResult {
  readonly allowed: boolean;
  readonly reason: "ok" | "tier-not-unlocked" | "locked-out-24h";
  readonly saveDc: number;
  readonly locksOutTargetFor24Hours: boolean;
  readonly cackleExtendable: boolean;
  readonly extendedRoundsRemaining: number | null;
  readonly original_book_verified: false;
}

/**
 * Evaluate Witch Hex (APG p. 66):
 * - Save DC = `10 + floor(witchLevel / 2) + intMod + bonus`.
 * - Enforces Major Hex (L10+) and Grand Hex (L18+) unlock tiers.
 * - Enforces 24-hour per-target lockout and Cackle (`move` action) `+1` round extension on
 *   `agony`, `charm`, `evil-eye`, `fortune`, and `misfortune`.
 */
export function evaluateWitchHex(input: {
  readonly witchLevel: number;
  readonly intMod: number;
  readonly hexId: string;
  readonly tier?: "base" | "major" | "grand";
  readonly bonusDc?: number;
  readonly targetAlreadyTargetedWithin24h?: boolean;
  readonly exemptFrom24hLockout?: boolean;
  readonly currentDurationRounds?: number;
  readonly cackleUsedThisRound?: boolean;
}): WitchHexEvaluationResult {
  const lvl = Math.max(1, Math.floor(Number(input.witchLevel) || 1));
  const intMod = Math.trunc(Number(input.intMod) || 0);
  const saveDc = 10 + Math.floor(lvl / 2) + intMod + Math.trunc(Number(input.bonusDc ?? 0) || 0);
  const tier = input.tier ?? "base";
  const hexKey = String(input.hexId ?? "").trim().toLowerCase().replaceAll(/\s+/g, "-");
  const cackleExtendable = CACKLE_EXTENDABLE_HEXES.has(hexKey);
  const baseDur = typeof input.currentDurationRounds === "number" && Number.isFinite(input.currentDurationRounds)
    ? Math.max(0, Math.floor(input.currentDurationRounds))
    : null;
  const extendedRoundsRemaining = baseDur !== null
    ? (input.cackleUsedThisRound && cackleExtendable ? baseDur + 1 : baseDur)
    : null;

  if ((tier === "major" && lvl < 10) || (tier === "grand" && lvl < 18)) {
    return Object.freeze({
      allowed: false,
      reason: "tier-not-unlocked",
      saveDc,
      locksOutTargetFor24Hours: false,
      cackleExtendable,
      extendedRoundsRemaining,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  if (input.targetAlreadyTargetedWithin24h && !input.exemptFrom24hLockout) {
    return Object.freeze({
      allowed: false,
      reason: "locked-out-24h",
      saveDc,
      locksOutTargetFor24Hours: true,
      cackleExtendable,
      extendedRoundsRemaining,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  return Object.freeze({
    allowed: true,
    reason: "ok",
    saveDc,
    locksOutTargetFor24Hours: !input.exemptFrom24hLockout,
    cackleExtendable,
    extendedRoundsRemaining,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export type DebilitatingInjuryMode = "bewildered" | "disoriented" | "hampered";

export interface DebilitatingInjuryResult {
  readonly unlocked: boolean;
  readonly maxSimultaneous: number;
  readonly activeModes: readonly DebilitatingInjuryMode[];
  readonly acPenaltyVsAll: number;
  readonly acPenaltyVsRogue: number;
  readonly attackPenaltyVsAll: number;
  readonly attackPenaltyVsRogue: number;
  readonly speedMultiplier: 1 | 0.5;
  readonly blocksFiveFootStep: boolean;
  readonly durationRounds: 1;
  readonly original_book_verified: false;
}

/**
 * Evaluate Unchained Rogue Debilitating Injury (PU p. 21):
 * - Unlocked at L4 (1 injury; Double Debilitation L10+ allows 2 simultaneous distinct injuries).
 * - `bewildered`: `-2` AC vs all (`-4` L4, `-6` L10, `-8` L16 vs the rogue).
 * - `disoriented`: `-2` attack vs all (`-4` L4, `-6` L10, `-8` L16 vs the rogue).
 * - `hampered`: half speed and cannot take a 5-foot step.
 */
export function evaluateDebilitatingInjury(input: {
  readonly unchainedRogueLevel: number;
  readonly modes: readonly DebilitatingInjuryMode[];
}): DebilitatingInjuryResult {
  const lvl = Math.max(0, Math.floor(Number(input.unchainedRogueLevel) || 0));
  const unlocked = lvl >= 4;
  const maxSimultaneous = lvl >= 10 ? 2 : (unlocked ? 1 : 0);

  const deduped: DebilitatingInjuryMode[] = [];
  for (const m of input.modes) {
    if ((m === "bewildered" || m === "disoriented" || m === "hampered") && !deduped.includes(m)) {
      deduped.push(m);
    }
  }
  const activeModes = unlocked ? deduped.slice(0, maxSimultaneous) : [];
  const activeSet = new Set(activeModes);
  const vsSelfPenalty = unlocked ? -(4 + 2 * Math.floor((lvl - 4) / 6)) : 0;

  return Object.freeze({
    unlocked,
    maxSimultaneous,
    activeModes: Object.freeze(activeModes),
    acPenaltyVsAll: activeSet.has("bewildered") ? -2 : 0,
    acPenaltyVsRogue: activeSet.has("bewildered") ? vsSelfPenalty : 0,
    attackPenaltyVsAll: activeSet.has("disoriented") ? -2 : 0,
    attackPenaltyVsRogue: activeSet.has("disoriented") ? vsSelfPenalty : 0,
    speedMultiplier: activeSet.has("hampered") ? 0.5 : 1,
    blocksFiveFootStep: activeSet.has("hampered"),
    durationRounds: 1,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7H. Bard Versatile Performance (CRB p. 38) --- */

export type PerformCategoryKey =
  | "act"
  | "comedy"
  | "dance"
  | "keyboard"
  | "oratory"
  | "percussion"
  | "sing"
  | "string"
  | "wind";

export const VERSATILE_PERFORMANCE_TABLE: Readonly<Record<PerformCategoryKey, readonly [string, string]>> = Object.freeze({
  act: Object.freeze(["bluff", "disguise"] as const),
  comedy: Object.freeze(["bluff", "intimidate"] as const),
  dance: Object.freeze(["acrobatics", "fly"] as const),
  keyboard: Object.freeze(["diplomacy", "intimidate"] as const),
  oratory: Object.freeze(["diplomacy", "sense-motive"] as const),
  percussion: Object.freeze(["handle-animal", "intimidate"] as const),
  sing: Object.freeze(["bluff", "sense-motive"] as const),
  string: Object.freeze(["bluff", "diplomacy"] as const),
  wind: Object.freeze(["diplomacy", "handle-animal"] as const),
});

export interface VersatilePerformanceResult {
  readonly unlocked: boolean;
  readonly maxCategories: number;
  readonly activeCategories: readonly PerformCategoryKey[];
  readonly substitutedBy: PerformCategoryKey | null;
  readonly effectiveTotal: number;
  readonly usedSubstitution: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluate Bard Versatile Performance (CRB p. 38):
 * - Unlocks 1 Perform category at L2, +1 every 4 levels (L6, L10, L14, L18; max 5).
 * - Allows substituting the matching Perform skill total in place of either associated skill.
 */
export function evaluateVersatilePerformance(input: {
  readonly bardLevel: number;
  readonly selectedCategories: readonly PerformCategoryKey[];
  readonly performTotals: Readonly<Partial<Record<PerformCategoryKey, number>>>;
  readonly targetSkill: string;
  readonly baseSkillTotal: number;
}): VersatilePerformanceResult {
  const lvl = Math.max(0, Math.floor(Number(input.bardLevel) || 0));
  const unlocked = lvl >= 2;
  const maxCategories = unlocked ? Math.min(5, 1 + Math.floor((lvl - 2) / 4)) : 0;
  const activeCategories = input.selectedCategories
    .filter((c): c is PerformCategoryKey => c in VERSATILE_PERFORMANCE_TABLE)
    .slice(0, maxCategories);
  const normSkill = String(input.targetSkill ?? "").trim().toLowerCase().replaceAll(/[\s_]+/g, "-");
  const baseTotal = Math.trunc(Number(input.baseSkillTotal) || 0);

  let bestCat: PerformCategoryKey | null = null;
  let bestVal = baseTotal;

  for (const cat of activeCategories) {
    const skills = VERSATILE_PERFORMANCE_TABLE[cat];
    if (!skills.includes(normSkill)) continue;
    const perfTotal = input.performTotals[cat];
    if (typeof perfTotal === "number" && Number.isFinite(perfTotal) && Math.trunc(perfTotal) > bestVal) {
      bestVal = Math.trunc(perfTotal);
      bestCat = cat;
    }
  }

  return Object.freeze({
    unlocked,
    maxCategories,
    activeCategories: Object.freeze(activeCategories),
    substitutedBy: bestCat,
    effectiveTotal: bestVal,
    usedSubstitution: bestCat !== null,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7I. Weapon Class Damage Stat (UC Rogue Finesse Training & Gunslinger Gun Training) + Gunslinger Grit --- */

export type WeaponDamageGrip =
  | "light"
  | "1h"
  | "2h"
  | "offhand"
  | "primary-natural"
  | "secondary-natural"
  | "ranged-firearm";

export interface WeaponClassDamageStatResult {
  readonly feature: "finesse-training" | "gun-training" | "none";
  readonly unlocked: boolean;
  readonly applies: boolean;
  readonly damageAbility: "dex" | "str" | "none";
  readonly gripMultiplier: 1.5 | 1 | 0.5;
  readonly damageBonus: number;
  readonly preventsBrokenMisfireIncrease: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluate class-driven Dex-to-damage overrides:
 * - Unchained Rogue `Finesse Training` (L3+, PU p. 20): substitutes Dex for Str on trained
 *   finesseable melee weapons with full PF1e grip scaling (`1.5x` 2H, `1.0x` 1H/light, `0.5x` offhand/secondary).
 * - Gunslinger `Gun Training` (L5+, UC p. 11): adds Dex mod to trained firearm damage and prevents
 *   misfire value increase when firing a broken firearm.
 */
export function evaluateWeaponClassDamageStat(input: {
  readonly classTag: string;
  readonly classLevel: number;
  readonly dexMod: number;
  readonly strMod?: number;
  readonly weaponName: string;
  readonly trainedWeapons: readonly string[];
  readonly grip: WeaponDamageGrip;
  readonly isFinesseable?: boolean;
  readonly isFirearm?: boolean;
  readonly hasDoubleSlice?: boolean;
}): WeaponClassDamageStatResult {
  const normClass = normalizeClassTag(input.classTag);
  const lvl = Math.max(0, Math.floor(Number(input.classLevel) || 0));
  const dex = Math.trunc(Number(input.dexMod) || 0);
  const str = Math.trunc(Number(input.strMod ?? 0) || 0);
  const normWeapon = String(input.weaponName ?? "").trim().toLowerCase();
  const trainedSet = new Set(input.trainedWeapons.map((w) => String(w).trim().toLowerCase()).filter(Boolean));

  const scaleStat = (mod: number, mult: 1.5 | 1 | 0.5): number => {
    if (mod < 0) return mod; // PF1e CRB: negative ability penalties are never multiplied or halved
    return Math.floor(mod * mult);
  };

  if (normClass === "unchained_rogue") {
    const maxTrained = lvl >= 19 ? 3 : (lvl >= 11 ? 2 : (lvl >= 3 ? 1 : 0));
    const unlocked = lvl >= 3;
    const matched = unlocked
      && input.isFinesseable !== false
      && input.grip !== "ranged-firearm"
      && [...trainedSet].slice(0, maxTrained).includes(normWeapon);
    const mult: 1.5 | 1 | 0.5 = input.grip === "2h"
      ? 1.5
      : ((input.grip === "offhand" && !input.hasDoubleSlice) || input.grip === "secondary-natural" ? 0.5 : 1);
    return Object.freeze({
      feature: "finesse-training",
      unlocked,
      applies: matched,
      damageAbility: matched ? "dex" : "str",
      gripMultiplier: mult,
      damageBonus: matched ? scaleStat(dex, mult) : scaleStat(str, mult),
      preventsBrokenMisfireIncrease: false,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  if (normClass === "gunslinger") {
    const maxTrained = lvl >= 5 ? Math.min(4, 1 + Math.floor((lvl - 5) / 4)) : 0;
    const unlocked = lvl >= 5;
    const matched = unlocked
      && (input.isFirearm !== false || input.grip === "ranged-firearm")
      && [...trainedSet].slice(0, maxTrained).includes(normWeapon);
    return Object.freeze({
      feature: "gun-training",
      unlocked,
      applies: matched,
      damageAbility: matched ? "dex" : "none",
      gripMultiplier: 1,
      damageBonus: matched ? dex : 0,
      preventsBrokenMisfireIncrease: matched,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  return Object.freeze({
    feature: "none",
    unlocked: false,
    applies: false,
    damageAbility: input.grip === "ranged-firearm" ? "none" : "str",
    gripMultiplier: input.grip === "2h" ? 1.5 : (input.grip === "offhand" || input.grip === "secondary-natural" ? 0.5 : 1),
    damageBonus: input.grip === "ranged-firearm" ? 0 : scaleStat(str, input.grip === "2h" ? 1.5 : 1),
    preventsBrokenMisfireIncrease: false,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface GunslingerGritResult {
  readonly maxGrit: number;
  readonly regained: number;
  readonly nextGrit: number;
  readonly reason: "ok" | "at-cap" | "not-firearm" | "target-hd-too-low" | "no-event";
  readonly original_book_verified: false;
}

/**
 * Evaluate Gunslinger Grit pool cap (`max(1, wisMod)`, UC p. 9) and regain (+1 on confirmed firearm crit
 * or killing blow vs foe with `HD >= max(1, floor(characterLevel / 2))`).
 */
export function evaluateGunslingerGrit(input: {
  readonly wisMod: number;
  readonly currentGrit: number;
  readonly maxGritOverride?: number;
  readonly event?: "confirmed-crit" | "killing-blow" | "daring-act" | null;
  readonly isFirearm?: boolean;
  readonly targetHitDice?: number;
  readonly characterLevel?: number;
}): GunslingerGritResult {
  const maxGrit = input.maxGritOverride !== undefined
    ? Math.max(1, Math.floor(input.maxGritOverride))
    : Math.max(1, Math.trunc(Number(input.wisMod) || 0));
  const cur = Math.max(0, Math.min(maxGrit, Math.floor(Number(input.currentGrit) || 0)));

  if (!input.event) {
    return Object.freeze({ maxGrit, regained: 0, nextGrit: cur, reason: "no-event", original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED });
  }
  if (input.event !== "daring-act" && input.isFirearm === false) {
    return Object.freeze({ maxGrit, regained: 0, nextGrit: cur, reason: "not-firearm", original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED });
  }
  const minHd = Math.max(1, Math.floor(Math.max(1, Number(input.characterLevel ?? 1)) / 2));
  if (input.event !== "daring-act" && input.targetHitDice !== undefined && input.targetHitDice < minHd) {
    return Object.freeze({ maxGrit, regained: 0, nextGrit: cur, reason: "target-hd-too-low", original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED });
  }
  if (cur >= maxGrit) {
    return Object.freeze({ maxGrit, regained: 0, nextGrit: cur, reason: "at-cap", original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED });
  }

  return Object.freeze({
    maxGrit,
    regained: 1,
    nextGrit: Math.min(maxGrit, cur + 1),
    reason: "ok",
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7J. Investigator Inspiration (ACG p. 31) --- */

const BASE_FREE_INSPIRATION_SKILLS = new Set(["knowledge", "linguistics", "spellcraft"]);

export interface InvestigatorInspirationResult {
  readonly maxPool: number;
  readonly allowed: boolean;
  readonly reason: "ok" | "insufficient-inspiration" | "untrained-free-skill";
  readonly cost: 0 | 1 | 2;
  readonly isFreeUse: boolean;
  readonly dieFormula: "1d6" | "1d8";
  readonly actionCost: "free" | "immediate";
  readonly remainingAfter: number;
  readonly original_book_verified: false;
}

/**
 * Evaluate Investigator Inspiration (ACG p. 31):
 * - Pool max = `max(1, floor(investigatorLevel / 2) + intMod)`.
 * - Die = `1d6` (`1d8` at L20 True Inspiration or with Amazing Inspiration talent L7+).
 * - Free (0 uses) on trained Knowledge/Linguistics/Spellcraft (and talent-unlocked free skills; L20 free on all skills).
 * - 1 use on other skill/ability checks (free action); 2 uses on attacks/saves (immediate action, reduced to 1 by Combat Inspiration / L20).
 */
export function evaluateInvestigatorInspiration(input: {
  readonly investigatorLevel: number;
  readonly intMod: number;
  readonly currentInspiration: number;
  readonly checkKind: "skill" | "ability" | "attack" | "save";
  readonly skillKey?: string;
  readonly isTrained?: boolean;
  readonly talentFreeSkills?: readonly string[];
  readonly hasAmazingInspiration?: boolean;
  readonly hasCombatInspiration?: boolean;
}): InvestigatorInspirationResult {
  const lvl = Math.max(1, Math.floor(Number(input.investigatorLevel) || 1));
  const intMod = Math.trunc(Number(input.intMod) || 0);
  const maxPool = Math.max(1, Math.floor(lvl / 2) + intMod);
  const cur = Math.max(0, Math.floor(Number(input.currentInspiration) || 0));
  const dieFormula: "1d6" | "1d8" = lvl >= 20 || (Boolean(input.hasAmazingInspiration) && lvl >= 7) ? "1d8" : "1d6";

  const isAttackOrSave = input.checkKind === "attack" || input.checkKind === "save";
  const actionCost: "free" | "immediate" = isAttackOrSave ? "immediate" : "free";

  let cost: 0 | 1 | 2 = 1;
  if (isAttackOrSave) {
    cost = (Boolean(input.hasCombatInspiration) || lvl >= 20) ? 1 : 2;
  } else if (input.checkKind === "skill") {
    const normSkill = String(input.skillKey ?? "").trim().toLowerCase().replaceAll(/[\s_]+/g, "-");
    const extraFree = new Set((input.talentFreeSkills ?? []).map((s) => String(s).trim().toLowerCase().replaceAll(/[\s_]+/g, "-")));
    const matchesBaseFree = normSkill.startsWith("knowledge") || BASE_FREE_INSPIRATION_SKILLS.has(normSkill);
    const matchesTalentFree = extraFree.has(normSkill);
    if (lvl >= 20 || ((matchesBaseFree || matchesTalentFree) && input.isTrained !== false)) {
      cost = 0;
    } else {
      cost = 1;
    }
  }

  if (cur < cost) {
    return Object.freeze({
      maxPool,
      allowed: false,
      reason: "insufficient-inspiration",
      cost,
      isFreeUse: cost === 0,
      dieFormula,
      actionCost,
      remainingAfter: cur,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  return Object.freeze({
    maxPool,
    allowed: true,
    reason: "ok",
    cost,
    isFreeUse: cost === 0,
    dieFormula,
    actionCost,
    remainingAfter: cur - cost,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7K. Brawler Martial Flexibility (ACG p. 25) --- */

export interface BrawlerMartialFlexibilityResult {
  readonly allowed: boolean;
  readonly reason: "ok" | "no-uses" | "too-many-feats" | "no-feats-requested";
  readonly maxDailyUses: number;
  readonly maxSimultaneousFeats: number;
  readonly actionCost: "free" | "swift" | "move" | null;
  readonly durationRounds: 10;
  readonly grantedFeats: readonly string[];
  readonly usesRemainingAfter: number;
  readonly original_book_verified: false;
}

/**
 * Evaluate Brawler Martial Flexibility (ACG p. 25):
 * - Daily uses = `3 + floor(brawlerLevel / 2)`, duration = `1 minute` (10 rounds).
 * - Simultaneous temporary combat feats & action economy:
 *   - L1-5: 1 feat (`move`)
 *   - L6-9: 1 feat (`swift`) or 2 feats (`move`)
 *   - L10-11: 1-2 feats (`swift`) or 3 feats (`move`)
 *   - L12-19: 1 feat (`free`), 2 feats (`swift`), or 3 feats (`move`)
 *   - L20: 1 feat (`free`) or any number of feats (`swift`)
 */
export function evaluateBrawlerMartialFlexibility(input: {
  readonly brawlerLevel: number;
  readonly usesRemaining: number;
  readonly requestedFeats: readonly string[];
}): BrawlerMartialFlexibilityResult {
  const lvl = Math.max(1, Math.floor(Number(input.brawlerLevel) || 1));
  const maxDailyUses = 3 + Math.floor(lvl / 2);
  const uses = Math.max(0, Math.floor(Number(input.usesRemaining) || 0));
  const feats = input.requestedFeats.map((f) => String(f).trim()).filter(Boolean);
  const maxSimultaneousFeats = lvl >= 20 ? Math.max(3, feats.length) : (lvl >= 10 ? 3 : (lvl >= 6 ? 2 : 1));

  if (feats.length === 0) {
    return Object.freeze({
      allowed: false,
      reason: "no-feats-requested",
      maxDailyUses,
      maxSimultaneousFeats,
      actionCost: null,
      durationRounds: 10,
      grantedFeats: Object.freeze([]),
      usesRemainingAfter: uses,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }
  if (uses < 1) {
    return Object.freeze({
      allowed: false,
      reason: "no-uses",
      maxDailyUses,
      maxSimultaneousFeats,
      actionCost: null,
      durationRounds: 10,
      grantedFeats: Object.freeze([]),
      usesRemainingAfter: uses,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }
  if (lvl < 20 && feats.length > maxSimultaneousFeats) {
    return Object.freeze({
      allowed: false,
      reason: "too-many-feats",
      maxDailyUses,
      maxSimultaneousFeats,
      actionCost: null,
      durationRounds: 10,
      grantedFeats: Object.freeze([]),
      usesRemainingAfter: uses,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  let actionCost: "free" | "swift" | "move";
  if (lvl >= 20) {
    actionCost = feats.length === 1 ? "free" : "swift";
  } else if (lvl >= 12) {
    actionCost = feats.length === 1 ? "free" : (feats.length === 2 ? "swift" : "move");
  } else if (lvl >= 10) {
    actionCost = feats.length <= 2 ? "swift" : "move";
  } else if (lvl >= 6) {
    actionCost = feats.length === 1 ? "swift" : "move";
  } else {
    actionCost = "move";
  }

  return Object.freeze({
    allowed: true,
    reason: "ok",
    maxDailyUses,
    maxSimultaneousFeats,
    actionCost,
    durationRounds: 10,
    grantedFeats: Object.freeze(feats),
    usesRemainingAfter: uses - 1,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7L. Shifter Claws, Minor/Major Aspects & Defensive Instinct (UW pp. 26-28) --- */

export interface ShifterClawsAndAspectResult {
  readonly clawDamageDie: string;
  readonly clawCritMultiplier: 2 | 3;
  readonly clawDrBypassTraits: readonly string[];
  readonly aspectsKnown: number;
  readonly maxSimultaneousMinorAspects: number;
  readonly minorAspectMinutesPerDay: number;
  readonly minorAspectIsPolymorph: false;
  readonly majorAspectUnlocked: boolean;
  readonly majorAspectHoursPerDay: number;
  readonly defensiveInstinctUnlocked: boolean;
  readonly defensiveInstinctAcBonus: number;
  readonly defensiveInstinctCmdBonus: number;
  readonly stacksWithMonkAcBonus: false;
  readonly original_book_verified: false;
}

/**
 * Evaluate Shifter Claws, Shifter Aspects, and Defensive Instinct (UW pp. 26–28):
 * - Claws (Medium): `1d4` (L1), `1d6` (L7), `1d8` (L11), `1d10` (L13); crit `x3` at L17;
 *   bypasses `coldIron`/`magic`/`alchemicalSilver` at L3 and `adamantine`/`all` (`DR/—`) at L19.
 * - Minor Aspect: `3 + shifterLevel` min/day, non-polymorph; 1 aspect (L1), 2 (L5), 3 (L10), 4 (L15);
 *   Chimeric Aspect allows 2 simultaneous at L9+, Greater Chimeric 3 at L14+.
 * - Major Aspect (Wild Shape): unlocked at L4 (`shifterLevel + wisMod` hours/day, min 1).
 * - Defensive Instinct (L2+): unarmored = `max(0, wisMod) + floor(lvl/4)`; nonmetal armor/shield =
 *   `floor(max(0, wisMod)/2) + floor(lvl/4)`; metal armor/shield or immobilized/encumbered = `0`.
 */
export function evaluateShifterClawsAndAspect(input: {
  readonly shifterLevel: number;
  readonly wisMod: number;
  readonly size?: "sm" | "med";
  readonly armorState?: "unarmored" | "nonmetal-armor" | "metal-armor";
  readonly isEncumberedOrImmobilized?: boolean;
  readonly hasMonkAcBonus?: boolean;
}): ShifterClawsAndAspectResult {
  const lvl = Math.max(1, Math.floor(Number(input.shifterLevel) || 1));
  const wis = Math.trunc(Number(input.wisMod) || 0);
  const isSmall = input.size === "sm";

  const clawDamageDie = lvl >= 13
    ? (isSmall ? "1d8" : "1d10")
    : lvl >= 11
      ? (isSmall ? "1d6" : "1d8")
      : lvl >= 7
        ? (isSmall ? "1d4" : "1d6")
        : (isSmall ? "1d3" : "1d4");
  const clawCritMultiplier: 2 | 3 = lvl >= 17 ? 3 : 2;
  const drTraits: string[] = [];
  if (lvl >= 3) drTraits.push("coldIron", "magic", "alchemicalSilver");
  if (lvl >= 19) drTraits.push("adamantine", "all");

  const aspectsKnown = lvl >= 15 ? 4 : (lvl >= 10 ? 3 : (lvl >= 5 ? 2 : 1));
  const maxSimultaneousMinorAspects = lvl >= 14 ? 3 : (lvl >= 9 ? 2 : 1);
  const minorAspectMinutesPerDay = 3 + lvl;
  const majorAspectUnlocked = lvl >= 4;
  const majorAspectHoursPerDay = majorAspectUnlocked ? Math.max(1, lvl + wis) : 0;

  const defensiveInstinctUnlocked = lvl >= 2;
  const armorState = input.armorState ?? "unarmored";
  let acBonus = 0;
  if (defensiveInstinctUnlocked && !input.isEncumberedOrImmobilized && !input.hasMonkAcBonus && armorState !== "metal-armor") {
    const posWis = Math.max(0, wis);
    const wisPart = armorState === "nonmetal-armor" ? Math.floor(posWis / 2) : posWis;
    acBonus = wisPart + Math.floor(lvl / 4);
  }

  return Object.freeze({
    clawDamageDie,
    clawCritMultiplier,
    clawDrBypassTraits: Object.freeze(drTraits),
    aspectsKnown,
    maxSimultaneousMinorAspects,
    minorAspectMinutesPerDay,
    minorAspectIsPolymorph: false,
    majorAspectUnlocked,
    majorAspectHoursPerDay,
    defensiveInstinctUnlocked,
    defensiveInstinctAcBonus: acBonus,
    defensiveInstinctCmdBonus: acBonus,
    stacksWithMonkAcBonus: false,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7M. Medium Spirit Surge & Influence Tracking (OA p. 31) --- */

export interface MediumSpiritSurgeResult {
  readonly allowed: boolean;
  readonly reason: "ok" | "npc-locked";
  readonly spiritBonus: number;
  readonly surgeDieFormula: "1d6" | "1d8" | "1d10";
  readonly influenceBefore: number;
  readonly influenceAfter: number;
  readonly influencePenaltyActive: boolean;
  /** OA p. 31: At 5 points of Influence, the spirit takes control and the Medium becomes an NPC for 24 hours. */
  readonly npcLocked: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluate Medium Spirit Surge & Spirit Influence (OA p. 31):
 * - Spirit Surge die: `1d6` (L1–9), `1d8` (L10–19), `1d10` (L20).
 * - Spirit Bonus: `+1` (L1), `+2` (L4), `+3` (L8), `+4` (L12), `+5` (L16), `+6` (L20).
 * - Each surge adds `+1` Influence; at `>= 3` the spirit's Influence penalty applies; at `>= 5`
 *   the Medium loses control (`npcLocked: true`) for 24 hours.
 */
export function evaluateMediumSpiritSurge(input: {
  readonly mediumLevel: number;
  readonly currentInfluence: number;
  readonly invokeSurge?: boolean;
}): MediumSpiritSurgeResult {
  const lvl = Math.max(1, Math.floor(Number(input.mediumLevel) || 1));
  const before = Math.max(0, Math.floor(Number(input.currentInfluence) || 0));
  const spiritBonus = lvl < 4 ? 1 : 1 + Math.floor(lvl / 4);
  const surgeDieFormula: "1d6" | "1d8" | "1d10" = lvl >= 20 ? "1d10" : (lvl >= 10 ? "1d8" : "1d6");

  if (before >= 5) {
    return Object.freeze({
      allowed: false,
      reason: "npc-locked",
      spiritBonus,
      surgeDieFormula,
      influenceBefore: before,
      influenceAfter: before,
      influencePenaltyActive: true,
      npcLocked: true,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const invoke = input.invokeSurge !== false;
  const after = invoke ? Math.min(5, before + 1) : before;
  return Object.freeze({
    allowed: true,
    reason: "ok",
    spiritBonus,
    surgeDieFormula,
    influenceBefore: before,
    influenceAfter: after,
    influencePenaltyActive: after >= 3,
    npcLocked: after >= 5,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

/* --- 7N. Cleric/Druid Spontaneous Conversion & Wizard Opposition School Slot Cost (CRB pp. 41, 50, 79) --- */

export interface SpontaneousConversionResult {
  readonly allowed: boolean;
  readonly reason:
    | "ok"
    | "class-cannot-convert"
    | "domain-slot-cannot-convert"
    | "cantrip-cannot-convert"
    | "target-level-exceeds-slot"
    | "wrong-conversion-family";
  readonly allowedFamily: "cure" | "inflict" | "summon-natures-ally" | null;
  readonly slotLevelExpended: number;
  readonly convertedSpellLevel: number;
  readonly original_book_verified: false;
}

/**
 * Evaluate Cleric (Cure/Inflict) and Druid (Summon Nature's Ally) Spontaneous Conversion (CRB pp. 41, 50):
 * - Cannot convert 0-level orisons or Domain slots.
 * - Converted spell level must be `>= 1` and `<= preparedSlotLevel`.
 */
export function evaluateSpontaneousConversion(input: {
  readonly classTag: string;
  readonly preparedSlotLevel: number;
  readonly targetSpellLevel?: number;
  readonly isDomainSlot?: boolean;
  readonly clericPolarity?: "positive" | "negative";
  readonly requestedFamily?: "cure" | "inflict" | "summon-natures-ally";
}): SpontaneousConversionResult {
  const normClass = normalizeClassTag(input.classTag);
  const slotLvl = Math.floor(Number(input.preparedSlotLevel) || 0);
  const targetLvl = input.targetSpellLevel !== undefined ? Math.floor(input.targetSpellLevel) : slotLvl;

  let allowedFamily: "cure" | "inflict" | "summon-natures-ally" | null = null;
  if (normClass === "cleric") {
    allowedFamily = input.clericPolarity === "negative" ? "inflict" : "cure";
  } else if (normClass === "druid") {
    allowedFamily = "summon-natures-ally";
  }

  if (!allowedFamily) {
    return Object.freeze({
      allowed: false,
      reason: "class-cannot-convert",
      allowedFamily: null,
      slotLevelExpended: 0,
      convertedSpellLevel: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }
  if (input.isDomainSlot) {
    return Object.freeze({
      allowed: false,
      reason: "domain-slot-cannot-convert",
      allowedFamily,
      slotLevelExpended: 0,
      convertedSpellLevel: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }
  if (slotLvl <= 0 || targetLvl <= 0) {
    return Object.freeze({
      allowed: false,
      reason: "cantrip-cannot-convert",
      allowedFamily,
      slotLevelExpended: 0,
      convertedSpellLevel: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }
  if (targetLvl > slotLvl) {
    return Object.freeze({
      allowed: false,
      reason: "target-level-exceeds-slot",
      allowedFamily,
      slotLevelExpended: 0,
      convertedSpellLevel: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }
  if (input.requestedFamily && input.requestedFamily !== allowedFamily) {
    return Object.freeze({
      allowed: false,
      reason: "wrong-conversion-family",
      allowedFamily,
      slotLevelExpended: 0,
      convertedSpellLevel: 0,
      original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
    });
  }

  return Object.freeze({
    allowed: true,
    reason: "ok",
    allowedFamily,
    slotLevelExpended: slotLvl,
    convertedSpellLevel: targetLvl,
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface WizardOppositionSlotCostResult {
  readonly isOppositionSchool: boolean;
  readonly slotCost: 1 | 2;
  readonly allowed: boolean;
  readonly remainingSlotsAfter: number;
  readonly reason: "ok" | "insufficient-slots";
  readonly original_book_verified: false;
}

/**
 * Evaluate Wizard Opposition School preparation slot cost (CRB p. 79):
 * - Preparing a spell from an opposition school requires **2 spell slots** of that level.
 * - Universalist wizards have no opposition schools (`slotCost = 1`).
 */
export function evaluateWizardOppositionSlotCost(input: {
  readonly spellSchool: string;
  readonly oppositionSchools: readonly string[];
  readonly isUniversalist?: boolean;
  readonly availableSlotsAtLevel: number;
}): WizardOppositionSlotCostResult {
  const normSchool = String(input.spellSchool ?? "").trim().toLowerCase();
  const oppSet = new Set(input.oppositionSchools.map((s) => String(s).trim().toLowerCase()).filter(Boolean));
  const isOppositionSchool = !input.isUniversalist && normSchool.length > 0 && oppSet.has(normSchool);
  const slotCost: 1 | 2 = isOppositionSchool ? 2 : 1;
  const avail = Math.max(0, Math.floor(Number(input.availableSlotsAtLevel) || 0));
  const allowed = avail >= slotCost;

  return Object.freeze({
    isOppositionSchool,
    slotCost,
    allowed,
    remainingSlotsAfter: allowed ? avail - slotCost : avail,
    reason: allowed ? "ok" : "insufficient-slots",
    original_book_verified: CLASS_ACTIONS_ORIGINAL_BOOK_VERIFIED,
  });
}
