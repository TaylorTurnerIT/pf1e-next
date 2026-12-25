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
    const refund = Math.max(0, tx.refundOnCancel);
    const next = cap !== null ? Math.min(cap, current + refund) : current + refund;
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

  const cost = input.phase === "activate" ? tx.debitOnActivate : tx.tickOnTurnStart;
  const required = input.phase === "activate"
    ? Math.max(tx.minimumRemaining, cost)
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
  "self:mode:smite-evil": normalizeResourcePoolTransaction({ poolTag: "smite-evil", amount: 1, per: "use" }),
  "self:mode:smite-good": normalizeResourcePoolTransaction({ poolTag: "smite-good", amount: 1, per: "use" }),
  "self:mode:inspire-courage": normalizeResourcePoolTransaction({ poolTag: "bardic-performance", amount: 1, per: "round" }),
  "self:mode:inspire-competence": normalizeResourcePoolTransaction({ poolTag: "bardic-performance", amount: 1, per: "round" }),
  "self:mode:dirge-of-doom": normalizeResourcePoolTransaction({ poolTag: "bardic-performance", amount: 1, per: "round" }),
  "self:mode:inquisitor-bane": normalizeResourcePoolTransaction({ poolTag: "inquisitor-bane", amount: 1, per: "round" }),
  "self:mode:bane": normalizeResourcePoolTransaction({ poolTag: "inquisitor-bane", amount: 1, per: "round" }),
  "self:mode:judgment": normalizeResourcePoolTransaction({ poolTag: "inquisitor-judgment", amount: 1, per: "use" }),
  "self:mode:challenge": normalizeResourcePoolTransaction({ poolTag: "cavalier-challenge", amount: 1, per: "use" }),
  "self:mode:arcane-pool": normalizeResourcePoolTransaction({ poolTag: "arcane-pool", amount: 1, per: "minute" }),
  "self:mode:mutagen": normalizeResourcePoolTransaction({ poolTag: "mutagen", amount: 1, per: "use" }),
});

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
  const updatedPools: Record<string, number> = { ...input.pools };
  const entries: TurnStartModeTickEntry[] = [];
  const expiredModes: string[] = [];

  for (const opt of input.activeModes) {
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
  /** Barbarian or Bloodrager class level (controls +4/+6/+8 or +2/+3/+4 tier at L1/L11/L20). */
  readonly classLevel: number;
  /** Total character Hit Dice (Chained Barbarian / Bloodrager HP gain scales with total HD, CRB p. 32). */
  readonly totalHitDice?: number;
  readonly hasTirelessRage?: boolean;
  readonly hasMomentOfClarity?: boolean;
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
  /** Unchained Barbarian: temporary HP gained (`tierStep * barbarianLevel`). */
  readonly tempHpGain: number;
  readonly hpIsTemporary: boolean;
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
 *   Will saves, `-2` AC, `2/3/4 * barbLevel` temporary HP.
 */
export function resolveRageProfile(input: RageProfileInput): RageProfileResult {
  const clsLvl = Math.max(1, Math.floor(Number(input.classLevel) || 1));
  const totalHd = Math.max(clsLvl, Math.floor(Number(input.totalHitDice ?? clsLvl) || clsLvl));
  const tier: "base" | "greater" | "mighty" = clsLvl >= 20 ? "mighty" : (clsLvl >= 11 ? "greater" : "base");
  const step = tier === "mighty" ? 4 : (tier === "greater" ? 3 : 2);
  const isBloodrager = Boolean(input.isBloodrager) && !input.isUnchainedBarbarian;
  const tirelessByLevel = clsLvl >= 17;
  const preventsPostRageFatigue = Boolean(input.hasTirelessRage) || tirelessByLevel;

  if (input.isUnchainedBarbarian) {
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
      tempHpGain: step * clsLvl,
      hpIsTemporary: true,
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
  readonly fatigueImmune?: boolean;
}

export interface RageEndEffectsResult {
  readonly applyFatigued: boolean;
  readonly fatiguedRounds: number;
  readonly realHpRemoved: number;
  readonly tempHpRemoved: number;
  readonly projectedHp: number;
  readonly projectedTempHp: number;
  readonly suddenDeathHazard: boolean;
  readonly original_book_verified: false;
}

/**
 * Resolve post-rage cleanup when Rage or Bloodrage ends:
 * - Applies `fatigued` for `2 * roundsRaged` rounds unless Tireless Rage (L17+) or fatigue-immune.
 * - Strips Core/Bloodrager real Con HP (`realHpGain`) or Unchained temporary HP (`min(currentTempHp, tempHpGain)`).
 */
export function evaluateRageEndEffects(input: RageEndEffectsInput): RageEndEffectsResult {
  const profile = resolveRageProfile(input);
  const rounds = Math.max(1, Math.floor(Number(input.roundsRaged) || 1));
  const applyFatigued = !profile.preventsPostRageFatigue && !input.fatigueImmune;
  const fatiguedRounds = applyFatigued ? rounds * 2 : 0;
  const curTemp = Math.max(0, Math.floor(Number(input.currentTempHp ?? 0) || 0));
  const realHpRemoved = profile.hpIsTemporary ? 0 : profile.realHpGain;
  const tempHpRemoved = profile.hpIsTemporary ? Math.min(curTemp, profile.tempHpGain) : 0;
  const projectedHp = input.currentHp - realHpRemoved;
  const projectedTempHp = Math.max(0, curTemp - tempHpRemoved);

  return Object.freeze({
    applyFatigued,
    fatiguedRounds,
    realHpRemoved,
    tempHpRemoved,
    projectedHp,
    projectedTempHp,
    suddenDeathHazard: !profile.hpIsTemporary && projectedHp <= 0,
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
 * Evaluate Alchemist Mutagen / Greater / Grand Mutagen (APG p. 28, UM p. 16) or Cognatogen.
 * Always includes the RAW `-2` mental penalty (`-2 Int` for Str, `-2 Wis` for Dex, `-2 Cha` for Con).
 */
export function evaluateAlchemistMutagen(input: {
  readonly variant: MutagenVariant;
  readonly secondaryVariant?: MutagenVariant;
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

  if (isCognatogen) {
    const mentalKey = physicalToMental[input.variant];
    deltas[mentalKey] = primaryBonus;
    deltas[input.variant] = -2;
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
 * - While `currentKi >= 1`, unarmed strikes bypass `magic` (L4), `coldIron` + `alchemicalSilver` (L7),
 *   `lawful` (L10), and `adamantine` (L16).
 */
export function evaluateMonkKiPool(input: {
  readonly monkLevel: number;
  readonly abilityMod: number;
  readonly currentKi: number;
  readonly isUnchained?: boolean;
}): MonkKiPoolResult {
  const lvl = Math.max(0, Math.floor(Number(input.monkLevel) || 0));
  const unlockLvl = input.isUnchained ? 3 : 4;
  const unlocked = lvl >= unlockLvl;
  const maxPool = unlocked ? Math.max(1, Math.floor(lvl / 2) + Math.trunc(Number(input.abilityMod) || 0)) : 0;
  const currentKi = unlocked ? Math.max(0, Math.floor(Number(input.currentKi) || 0)) : 0;
  const traits: string[] = [];

  if (unlocked && currentKi >= 1) {
    if (lvl >= 4) traits.push("magic");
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
  readonly original_book_verified: false;
}

/**
 * Evaluate Magus Arcane Pool / Divine Bond / Sacred Weapon enhancement budget (CRB p. 468, UM p. 10):
 * - Weapon must have >= +1 numeric enhancement before special properties can apply.
 * - Numeric enhancement caps at +5; total modified bonus equivalent caps at +10.
 * - Automatically converts overflow enhancement on a +4 weapon into selected properties without wasting points.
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

  const errors: string[] = [];
  const appliedProperties: WeaponPropertyCostSpec[] = [];
  let propCost = 0;

  for (const rawKey of input.selectedProperties ?? []) {
    const key = String(rawKey).trim().toLowerCase().replaceAll(/\s+/g, "-");
    const spec = ARCANE_POOL_WEAPON_PROPERTIES[key];
    if (!spec) {
      errors.push(`Unknown weapon property "${rawKey}".`);
      continue;
    }
    if (classLvl < spec.minMagusLevel) {
      errors.push(`${spec.label} requires level ${spec.minMagusLevel}+ (current level ${classLvl}).`);
      continue;
    }
    if (!appliedProperties.some((p) => p.key === spec.key)) {
      appliedProperties.push(spec);
      propCost += spec.bonusEquivalent;
    }
  }

  const maxAddableNumeric = Math.max(0, maxNumericEnh - baseEnh);
  const desiredNumeric = input.allocatedNumericEnh !== undefined
    ? Math.max(0, Math.floor(input.allocatedNumericEnh))
    : Math.min(maxAddableNumeric, Math.max(0, budget - propCost));

  if (desiredNumeric > maxAddableNumeric) {
    errors.push(`Numeric enhancement cannot exceed +${maxNumericEnh} (weapon already +${baseEnh}).`);
  }

  const addedNumericEnh = Math.min(desiredNumeric, maxAddableNumeric);
  const finalNumericEnh = baseEnh + addedNumericEnh;
  const spentPoints = addedNumericEnh + propCost;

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
