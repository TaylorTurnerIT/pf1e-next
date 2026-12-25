/**
 * Pure-TypeScript Mythic Tiers, Technology Guide, Racial HD Progression,
 * and Deterministic Ultimate Equipment Loot Table Engine.
 *
 * ZERO Foundry VTT globals, ZERO DOM dependencies, ZERO Node.js imports.
 * Provenance: `original_book_verified: false` on all generated profiles/metadata.
 */

import type { AbilityKey, SizeKey } from "../engine/types";

export const ORIGINAL_BOOK_VERIFIED = false as const;

// ---------------------------------------------------------------------------
// 1. Mythic Tier Engine (Mythic Adventures, PZO1126)
// ---------------------------------------------------------------------------

export const MYTHIC_PATH_SLUGS = [
  "archmage",
  "champion",
  "guardian",
  "hierophant",
  "marshal",
  "trickster",
] as const;

export type MythicPathSlug = (typeof MYTHIC_PATH_SLUGS)[number];

export interface MythicPathMetadata {
  readonly slug: MythicPathSlug;
  readonly name: string;
  readonly hpPerTier: number;
  readonly pages: string;
}

export const MYTHIC_PATH_METADATA: Readonly<Record<MythicPathSlug, MythicPathMetadata>> = {
  archmage: { slug: "archmage", name: "Archmage", hpPerTier: 3, pages: "14" },
  champion: { slug: "champion", name: "Champion", hpPerTier: 5, pages: "20" },
  guardian: { slug: "guardian", name: "Guardian", hpPerTier: 5, pages: "26" },
  hierophant: { slug: "hierophant", name: "Hierophant", hpPerTier: 4, pages: "32" },
  marshal: { slug: "marshal", name: "Marshal", hpPerTier: 4, pages: "38" },
  trickster: { slug: "trickster", name: "Trickster", hpPerTier: 4, pages: "44" },
};

export interface MythicUniversalUnlock {
  readonly tier: number;
  readonly ability: string;
}

export const MYTHIC_UNIVERSAL_UNLOCKS: readonly MythicUniversalUnlock[] = [
  { tier: 1, ability: "Hard to Kill" },
  { tier: 1, ability: "Surge" },
  { tier: 2, ability: "Amazing Initiative" },
  { tier: 3, ability: "Recuperation" },
  { tier: 5, ability: "Mythic Saves" },
  { tier: 7, ability: "Force of Will" },
  { tier: 8, ability: "Unstoppable" },
  { tier: 9, ability: "Immortal" },
  { tier: 10, ability: "Legendary Hero" },
];

export type MythicSurgeDie = "1d6" | "1d8" | "1d10" | "1d12";

export interface MythicProfileInput {
  readonly path: string;
  readonly tier: number;
}

export interface MythicProfile {
  readonly ok: true;
  readonly path: MythicPathSlug;
  readonly pathName: string;
  readonly tier: number;
  readonly hpPerTier: number;
  readonly bonusHp: number;
  readonly mythicPowerMax: number;
  readonly surgeDie: MythicSurgeDie;
  readonly surgeDieSides: number;
  readonly universalUnlocks: readonly string[];
  readonly original_book_verified: false;
}

export interface EngineError {
  readonly ok: false;
  readonly reason: string;
}

/**
 * Normalize a mythic path name, slug, or YAML tag (`mythicArchmage`, `Archmage`, etc.).
 * Fails closed by returning `null` on unknown inputs.
 */
export function normalizeMythicPath(raw: unknown): MythicPathSlug | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^mythic[\s_-]*/, "")
    .replace(/[^a-z0-9]+/g, "");
  switch (cleaned) {
    case "archmage":
      return "archmage";
    case "champion":
      return "champion";
    case "guardian":
      return "guardian";
    case "hierophant":
      return "hierophant";
    case "marshal":
      return "marshal";
    case "trickster":
      return "trickster";
    default:
      return null;
  }
}

export function getMythicSurgeDie(tier: number): { die: MythicSurgeDie; sides: number } | null {
  if (!Number.isInteger(tier) || tier < 1 || tier > 10) return null;
  if (tier <= 3) return { die: "1d6", sides: 6 };
  if (tier <= 6) return { die: "1d8", sides: 8 };
  if (tier <= 9) return { die: "1d10", sides: 10 };
  return { die: "1d12", sides: 12 };
}

/**
 * Compute full Mythic Tier profile for a path and tier (1..10).
 * Fails closed on unknown path or out-of-range / non-integer tier.
 */
export function computeMythicProfile(input: MythicProfileInput): MythicProfile | EngineError {
  const path = normalizeMythicPath(input.path);
  if (!path) {
    return { ok: false, reason: `Unknown mythic path: ${String(input.path)}` };
  }
  if (!Number.isInteger(input.tier) || input.tier < 1 || input.tier > 10) {
    return { ok: false, reason: `Mythic tier must be an integer between 1 and 10, got ${String(input.tier)}` };
  }
  const meta = MYTHIC_PATH_METADATA[path];
  const surge = getMythicSurgeDie(input.tier);
  if (!surge) {
    return { ok: false, reason: `Invalid mythic tier for surge die: ${String(input.tier)}` };
  }
  const universalUnlocks = MYTHIC_UNIVERSAL_UNLOCKS.filter((u) => u.tier <= input.tier).map(
    (u) => u.ability,
  );
  return {
    ok: true,
    path,
    pathName: meta.name,
    tier: input.tier,
    hpPerTier: meta.hpPerTier,
    bonusHp: meta.hpPerTier * input.tier,
    mythicPowerMax: 3 + 2 * input.tier,
    surgeDie: surge.die,
    surgeDieSides: surge.sides,
    universalUnlocks,
    original_book_verified: ORIGINAL_BOOK_VERIFIED,
  };
}

export interface SpendMythicPowerResult {
  readonly ok: true;
  readonly previousPool: number;
  readonly spent: number;
  readonly remaining: number;
}

/**
 * Spend Mythic Power with strict conservation (never goes negative).
 * Fails closed on invalid pool, invalid cost, or insufficient remaining power.
 */
export function spendMythicPower(pool: number, cost: number): SpendMythicPowerResult | EngineError {
  if (!Number.isInteger(pool) || pool < 0) {
    return { ok: false, reason: `Mythic power pool must be a non-negative integer, got ${String(pool)}` };
  }
  if (!Number.isInteger(cost) || cost <= 0) {
    return { ok: false, reason: `Mythic power cost must be a positive integer, got ${String(cost)}` };
  }
  if (cost > pool) {
    return {
      ok: false,
      reason: `Insufficient mythic power: need ${cost}, have ${pool}`,
    };
  }
  return {
    ok: true,
    previousPool: pool,
    spent: cost,
    remaining: pool - cost,
  };
}

export interface MythicSurgeEvaluation {
  readonly ok: true;
  readonly tier: number;
  readonly surgeDie: MythicSurgeDie;
  readonly surgeDieSides: number;
  readonly rolledValue: number;
  readonly bonus: number;
}

/**
 * Evaluate a Mythic Surge roll for a given tier (1..10) and die result.
 * Fails closed if tier is outside 1..10 or rolledValue is outside 1..dieSides.
 */
export function evaluateMythicSurge(
  tier: number,
  rolledValue: number,
): MythicSurgeEvaluation | EngineError {
  const surge = getMythicSurgeDie(tier);
  if (!surge) {
    return { ok: false, reason: `Mythic tier must be an integer between 1 and 10, got ${String(tier)}` };
  }
  if (!Number.isInteger(rolledValue) || rolledValue < 1 || rolledValue > surge.sides) {
    return {
      ok: false,
      reason: `Surge roll for ${surge.die} must be an integer between 1 and ${surge.sides}, got ${String(rolledValue)}`,
    };
  }
  return {
    ok: true,
    tier,
    surgeDie: surge.die,
    surgeDieSides: surge.sides,
    rolledValue,
    bonus: rolledValue,
  };
}

export const MYTHIC_ABILITY_INCREASE_TIERS = [2, 4, 6, 8, 10] as const;

export interface HardToKillInput {
  readonly conScore: number;
  readonly currentHp: number;
  readonly mythicTier: number;
  readonly hasHardToKill?: boolean;
}

export interface HardToKillResult {
  readonly active: boolean;
  readonly autoStabilizes: boolean;
  readonly deathThresholdHp: number;
  readonly isDead: boolean;
  readonly original_book_verified: false;
}

/**
 * Compute PF1e death threshold HP (CRB p. 189: `-Con`; Mythic Adventures p. 11 Hard to Kill: `-2 * Con`).
 * Exported as a pure-TS helper for `turn-start-strip.ts` and `hp-state-machine.ts`.
 */
export function getDeathThresholdHp(
  conScore: number,
  mythicTier = 0,
  options: { readonly hasHardToKill?: boolean } = {},
): number {
  const safeCon = Number.isFinite(conScore) ? Math.max(0, Math.trunc(conScore)) : 10;
  if (safeCon <= 0) return 0;
  const safeTier = Number.isFinite(mythicTier) ? Math.max(0, Math.trunc(mythicTier)) : 0;
  const hardToKill = options.hasHardToKill === true || safeTier >= 1;
  return hardToKill ? -2 * safeCon : -safeCon;
}

/**
 * Evaluate Mythic Tier 1 Hard to Kill (MA p. 11, Tier4Systems.lean:302-313):
 * automatically stabilizes below 0 HP and does not die until `-2 * Con`.
 */
export function evaluateHardToKill(input: HardToKillInput): HardToKillResult {
  const safeTier = Number.isFinite(input.mythicTier) ? Math.max(0, Math.trunc(input.mythicTier)) : 0;
  const active = input.hasHardToKill === true || safeTier >= 1;
  const deathThresholdHp = getDeathThresholdHp(input.conScore, safeTier, {
    hasHardToKill: input.hasHardToKill,
  });
  const currentHp = Number.isFinite(input.currentHp) ? Math.trunc(input.currentHp) : 0;
  const isDead = currentHp <= deathThresholdHp;
  return {
    active,
    autoStabilizes: active && currentHp < 0 && !isDead,
    deathThresholdHp,
    isDead,
    original_book_verified: ORIGINAL_BOOK_VERIFIED,
  };
}

export interface AmazingInitiativeInput {
  readonly mythicTier: number;
  readonly mythicPowerRemaining: number;
  readonly spendForExtraStandardAction?: boolean;
  readonly intendedActionIsSpell?: boolean;
}

export interface AmazingInitiativeResult {
  readonly unlocked: boolean;
  readonly initiativeBonus: number;
  readonly extraStandardActionGranted: boolean;
  readonly mythicPowerSpent: number;
  readonly mythicPowerRemainingAfter: number;
  readonly blockedReason: string | null;
  readonly original_book_verified: false;
}

/**
 * Evaluate Mythic Tier 2 Amazing Initiative (MA p. 12, Tier4Systems.lean:273-294):
 * grants `+tier` bonus to Initiative and allows spending 1 Mythic Power as a free action
 * for 1 additional standard action (strictly forbidding spellcasting).
 */
export function evaluateAmazingInitiative(
  input: AmazingInitiativeInput,
): AmazingInitiativeResult {
  const tier = Number.isFinite(input.mythicTier) ? Math.max(0, Math.trunc(input.mythicTier)) : 0;
  const pool = Number.isFinite(input.mythicPowerRemaining)
    ? Math.max(0, Math.trunc(input.mythicPowerRemaining))
    : 0;
  const unlocked = tier >= 2;
  const initiativeBonus = unlocked ? tier : 0;

  if (!input.spendForExtraStandardAction) {
    return {
      unlocked,
      initiativeBonus,
      extraStandardActionGranted: false,
      mythicPowerSpent: 0,
      mythicPowerRemainingAfter: pool,
      blockedReason: null,
      original_book_verified: ORIGINAL_BOOK_VERIFIED,
    };
  }

  if (!unlocked) {
    return {
      unlocked: false,
      initiativeBonus: 0,
      extraStandardActionGranted: false,
      mythicPowerSpent: 0,
      mythicPowerRemainingAfter: pool,
      blockedReason: "amazing_initiative_requires_tier_2",
      original_book_verified: ORIGINAL_BOOK_VERIFIED,
    };
  }
  if (input.intendedActionIsSpell) {
    return {
      unlocked: true,
      initiativeBonus,
      extraStandardActionGranted: false,
      mythicPowerSpent: 0,
      mythicPowerRemainingAfter: pool,
      blockedReason: "amazing_initiative_forbids_spellcasting",
      original_book_verified: ORIGINAL_BOOK_VERIFIED,
    };
  }
  if (pool < 1) {
    return {
      unlocked: true,
      initiativeBonus,
      extraStandardActionGranted: false,
      mythicPowerSpent: 0,
      mythicPowerRemainingAfter: pool,
      blockedReason: "insufficient_mythic_power",
      original_book_verified: ORIGINAL_BOOK_VERIFIED,
    };
  }
  return {
    unlocked: true,
    initiativeBonus,
    extraStandardActionGranted: true,
    mythicPowerSpent: 1,
    mythicPowerRemainingAfter: pool - 1,
    blockedReason: null,
    original_book_verified: ORIGINAL_BOOK_VERIFIED,
  };
}

export interface MythicPipelineModifiersInput {
  readonly path: string;
  readonly tier: number;
  /** Chosen ability scores for Tier 2/4/6/8/10 `+2` ability increases (up to `floor(tier / 2)` picks). */
  readonly abilityPicks?: readonly AbilityKey[];
}

export interface MythicPipelineModifiers {
  readonly ok: true;
  readonly path: MythicPathSlug;
  readonly tier: number;
  readonly bonusHp: number;
  readonly initiativeBonus: number;
  readonly abilityIncreaseCount: number;
  readonly abilityBonuses: Readonly<Record<AbilityKey, number>>;
  readonly deathThresholdMultiplier: 1 | 2;
  readonly original_book_verified: false;
}

/**
 * Pure-TS Mythic bonus HP, Amazing Initiative `+tier` bonus, Hard to Kill multiplier,
 * and Tier 2/4/6/8/10 `+2` ability score increases helper for pipeline consumption.
 */
export function computeMythicPipelineModifiers(
  input: MythicPipelineModifiersInput,
): MythicPipelineModifiers | EngineError {
  const profile = computeMythicProfile({ path: input.path, tier: input.tier });
  if (!profile.ok) return profile;

  const abilityIncreaseCount = Math.floor(profile.tier / 2);
  const picks = input.abilityPicks ?? [];
  if (picks.length > abilityIncreaseCount) {
    return {
      ok: false,
      reason: `Mythic Tier ${profile.tier} grants at most ${abilityIncreaseCount} ability increase(s), got ${picks.length}`,
    };
  }

  const abilityBonuses: Record<AbilityKey, number> = {
    str: 0,
    dex: 0,
    con: 0,
    int: 0,
    wis: 0,
    cha: 0,
  };
  for (const key of picks) {
    if (!(key in abilityBonuses)) {
      return { ok: false, reason: `Unknown ability key for mythic increase: ${String(key)}` };
    }
    abilityBonuses[key] += 2;
  }

  return {
    ok: true,
    path: profile.path,
    tier: profile.tier,
    bonusHp: profile.bonusHp,
    initiativeBonus: profile.tier >= 2 ? profile.tier : 0,
    abilityIncreaseCount,
    abilityBonuses,
    deathThresholdMultiplier: profile.tier >= 1 ? 2 : 1,
    original_book_verified: ORIGINAL_BOOK_VERIFIED,
  };
}

// ---------------------------------------------------------------------------
// 2. Technology Guide Engine (PZO9272)
// ---------------------------------------------------------------------------

export type TimewornGlitchOutcome =
  | "no-effect"
  | "drain-extra-charge"
  | "jam"
  | "shock"
  | "explode";

export interface TimewornGlitchResult {
  readonly roll: number;
  readonly outcome: TimewornGlitchOutcome;
  readonly extraChargesDrained: number;
  readonly jammed: boolean;
  readonly shockDamageFormula: string | null;
  readonly destroyed: boolean;
  readonly activatesItem: boolean;
}

/**
 * Deterministic timeworn glitch outcome lookup for a 1..100 roll.
 */
export function resolveTimewornGlitch(roll: number): TimewornGlitchResult | EngineError {
  if (!Number.isInteger(roll) || roll < 1 || roll > 100) {
    return { ok: false, reason: `Glitch table roll must be an integer between 1 and 100, got ${String(roll)}` };
  }
  if (roll <= 20) {
    return {
      roll,
      outcome: "no-effect",
      extraChargesDrained: 0,
      jammed: false,
      shockDamageFormula: null,
      destroyed: false,
      activatesItem: false,
    };
  }
  if (roll <= 40) {
    return {
      roll,
      outcome: "drain-extra-charge",
      extraChargesDrained: 1,
      jammed: false,
      shockDamageFormula: null,
      destroyed: false,
      activatesItem: true,
    };
  }
  if (roll <= 60) {
    return {
      roll,
      outcome: "jam",
      extraChargesDrained: 0,
      jammed: true,
      shockDamageFormula: null,
      destroyed: false,
      activatesItem: false,
    };
  }
  if (roll <= 85) {
    return {
      roll,
      outcome: "shock",
      extraChargesDrained: 0,
      jammed: false,
      shockDamageFormula: "1d6",
      destroyed: false,
      activatesItem: false,
    };
  }
  return {
    roll,
    outcome: "explode",
    extraChargesDrained: 0,
    jammed: true,
    shockDamageFormula: "2d6",
    destroyed: true,
    activatesItem: false,
  };
}

export interface TechChargeUsageInput {
  readonly capacity: number;
  readonly chargesRemaining: number;
  readonly cost: number;
  readonly isTimeworn: boolean;
  /** Optional persistent jammed state from a prior timeworn glitch. */
  readonly jammed?: boolean;
  /** Optional persistent destroyed state from a prior timeworn explode glitch. */
  readonly destroyed?: boolean;
  /** Optional d20 check roll (natural 1 triggers the 5% timeworn glitch). */
  readonly glitchRoll?: number;
  /** Optional d100 outcome roll (1..100) when a timeworn glitch triggers. */
  readonly glitchOutcomeRoll?: number;
}

export interface TechChargeUsageResult {
  readonly ok: true;
  readonly capacity: number;
  readonly previousCharges: number;
  readonly baseCost: number;
  readonly extraChargesDrained: number;
  readonly totalChargesSpent: number;
  readonly chargesRemaining: number;
  readonly isTimeworn: boolean;
  readonly canRecharge: boolean;
  readonly glitchTriggered: boolean;
  readonly glitchOutcome: TimewornGlitchOutcome | null;
  readonly glitchDetails: TimewornGlitchResult | null;
  readonly jammed: boolean;
  readonly destroyed: boolean;
  readonly activatesItem: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluate technological charge expenditure with strict conservation and
 * timeworn glitch handling. Fails closed on invalid inputs, jammed/destroyed devices,
 * or insufficient charges.
 */
export function evaluateTechChargeUsage(
  input: TechChargeUsageInput,
): TechChargeUsageResult | EngineError {
  if (input.destroyed === true) {
    return {
      ok: false,
      reason: "Timeworn device is destroyed and cannot be activated",
    };
  }
  if (input.jammed === true) {
    return {
      ok: false,
      reason: "Timeworn device is jammed and must be cleared before activation",
    };
  }
  if (!Number.isInteger(input.capacity) || input.capacity < 0) {
    return { ok: false, reason: `Capacity must be a non-negative integer, got ${String(input.capacity)}` };
  }
  if (!Number.isInteger(input.chargesRemaining) || input.chargesRemaining < 0) {
    return {
      ok: false,
      reason: `chargesRemaining must be a non-negative integer, got ${String(input.chargesRemaining)}`,
    };
  }
  if (input.chargesRemaining > input.capacity) {
    return {
      ok: false,
      reason: `chargesRemaining (${input.chargesRemaining}) cannot exceed capacity (${input.capacity})`,
    };
  }
  if (!Number.isInteger(input.cost) || input.cost <= 0) {
    return { ok: false, reason: `Charge cost must be a positive integer, got ${String(input.cost)}` };
  }
  if (input.cost > input.chargesRemaining) {
    return {
      ok: false,
      reason: `Insufficient charges: need ${input.cost}, have ${input.chargesRemaining}`,
    };
  }
  if (input.glitchRoll !== undefined) {
    if (!Number.isInteger(input.glitchRoll) || input.glitchRoll < 1 || input.glitchRoll > 20) {
      return {
        ok: false,
        reason: `glitchRoll must be a d20 integer between 1 and 20, got ${String(input.glitchRoll)}`,
      };
    }
  }

  let glitchTriggered = false;
  let glitchDetails: TimewornGlitchResult | null = null;
  if (input.isTimeworn && input.glitchRoll === 1) {
    glitchTriggered = true;
    const outcomeRoll = input.glitchOutcomeRoll ?? 1;
    const resolved = resolveTimewornGlitch(outcomeRoll);
    if ("ok" in resolved) {
      return resolved;
    }
    glitchDetails = resolved;
  }

  const afterBase = input.chargesRemaining - input.cost;
  const requestedExtra = glitchDetails?.extraChargesDrained ?? 0;
  const actualExtra = Math.min(afterBase, requestedExtra);
  const remaining = glitchDetails?.outcome === "explode" ? 0 : afterBase - actualExtra;
  const totalSpent = input.chargesRemaining - remaining;

  return {
    ok: true,
    capacity: input.capacity,
    previousCharges: input.chargesRemaining,
    baseCost: input.cost,
    extraChargesDrained: actualExtra,
    totalChargesSpent: totalSpent,
    chargesRemaining: remaining,
    isTimeworn: input.isTimeworn,
    canRecharge: !input.isTimeworn,
    glitchTriggered,
    glitchOutcome: glitchDetails?.outcome ?? null,
    glitchDetails,
    jammed: Boolean(glitchDetails?.jammed),
    destroyed: Boolean(glitchDetails?.destroyed),
    activatesItem: glitchDetails ? glitchDetails.activatesItem : true,
    original_book_verified: ORIGINAL_BOOK_VERIFIED,
  };
}

export interface CybertechImplantInput {
  readonly id?: string;
  readonly name: string;
  readonly implantPoints: number;
  readonly slot?: string | null;
}

export interface CybertechImplantationResult {
  readonly ok: boolean;
  readonly intScore: number;
  readonly conScore: number | null;
  readonly maxImplantationPoints: number;
  readonly usedImplantationPoints: number;
  readonly remainingImplantationPoints: number;
  readonly overCapacity: boolean;
  readonly slotConflicts: readonly string[];
  readonly implantCount: number;
  readonly reason: string | null;
  readonly original_book_verified: false;
}

function normalizeCybertechSlot(slot: string | null | undefined): string | null {
  if (typeof slot !== "string") return null;
  const cleaned = slot.trim().toLowerCase();
  if (!cleaned || cleaned === "none" || cleaned === "slotless") return null;
  return cleaned;
}

/**
 * Enforce Technology Guide p. 36 cybertech implantation limit:
 * total implantation points MUST be `<= max(Con score, Int score)` (falls back to `intScore`
 * when `conScore` is omitted) and no two implants may occupy the same body slot.
 */
export function computeCybertechImplantationLoad(
  intScore: number,
  implants: readonly CybertechImplantInput[],
  conScore?: number,
): CybertechImplantationResult {
  if (!Number.isInteger(intScore) || intScore < 0) {
    return {
      ok: false,
      intScore,
      conScore: conScore ?? null,
      maxImplantationPoints: 0,
      usedImplantationPoints: 0,
      remainingImplantationPoints: 0,
      overCapacity: true,
      slotConflicts: [],
      implantCount: implants.length,
      reason: `Intelligence score must be a non-negative integer, got ${String(intScore)}`,
      original_book_verified: ORIGINAL_BOOK_VERIFIED,
    };
  }
  if (conScore !== undefined && (!Number.isInteger(conScore) || conScore < 0)) {
    return {
      ok: false,
      intScore,
      conScore,
      maxImplantationPoints: 0,
      usedImplantationPoints: 0,
      remainingImplantationPoints: 0,
      overCapacity: true,
      slotConflicts: [],
      implantCount: implants.length,
      reason: `Constitution score must be a non-negative integer, got ${String(conScore)}`,
      original_book_verified: ORIGINAL_BOOK_VERIFIED,
    };
  }

  const maxCap = conScore !== undefined ? Math.max(intScore, conScore) : intScore;
  const seenSlots = new Map<string, string>();
  const conflictSet = new Set<string>();
  let used = 0;

  for (const imp of implants) {
    if (!Number.isInteger(imp.implantPoints) || imp.implantPoints < 0) {
      return {
        ok: false,
        intScore,
        conScore: conScore ?? null,
        maxImplantationPoints: maxCap,
        usedImplantationPoints: used,
        remainingImplantationPoints: maxCap - used,
        overCapacity: true,
        slotConflicts: Array.from(conflictSet),
        implantCount: implants.length,
        reason: `Implant "${imp.name}" has invalid implantPoints: ${String(imp.implantPoints)}`,
        original_book_verified: ORIGINAL_BOOK_VERIFIED,
      };
    }
    used += imp.implantPoints;
    const slotKey = normalizeCybertechSlot(imp.slot);
    if (slotKey) {
      if (seenSlots.has(slotKey)) {
        conflictSet.add(slotKey);
      } else {
        seenSlots.set(slotKey, imp.name);
      }
    }
  }

  const slotConflicts = Array.from(conflictSet);
  const remaining = maxCap - used;
  const overCapacity = used > maxCap;
  const reasons: string[] = [];
  if (overCapacity) {
    reasons.push(
      conScore !== undefined
        ? `Cybertech implantation load (${used}) exceeds max(Con ${conScore}, Int ${intScore}) capacity (${maxCap})`
        : `Cybertech implantation load (${used}) exceeds Intelligence capacity (${maxCap})`,
    );
  }
  if (slotConflicts.length > 0) {
    reasons.push(`Duplicate cybertech body slot conflict: ${slotConflicts.join(", ")}`);
  }

  return {
    ok: !overCapacity && slotConflicts.length === 0,
    intScore,
    conScore: conScore ?? null,
    maxImplantationPoints: maxCap,
    usedImplantationPoints: used,
    remainingImplantationPoints: remaining,
    overCapacity,
    slotConflicts,
    implantCount: implants.length,
    reason: reasons.length > 0 ? reasons.join("; ") : null,
    original_book_verified: ORIGINAL_BOOK_VERIFIED,
  };
}

// ---------------------------------------------------------------------------
// 3. Racial HD Progression Helper (Bestiary, PZO1112)
// ---------------------------------------------------------------------------

export const RACIAL_HD_CREATURE_TYPES = [
  "aberration",
  "animal",
  "construct",
  "dragon",
  "fey",
  "humanoid",
  "magical_beast",
  "monstrous_humanoid",
  "ooze",
  "outsider",
  "plant",
  "undead",
  "vermin",
] as const;

export type RacialHdCreatureType = (typeof RACIAL_HD_CREATURE_TYPES)[number];
export type BabProgression = "high" | "med" | "low";
export type SaveProgression = "high" | "low";

export interface RacialHdDefinition {
  readonly creatureType: RacialHdCreatureType;
  readonly name: string;
  readonly hd: 6 | 8 | 10 | 12;
  readonly bab: BabProgression;
  readonly saves: {
    readonly fort: SaveProgression;
    readonly ref: SaveProgression;
    readonly will: SaveProgression;
  };
  readonly skillRanksPerHd: number;
}

export const RACIAL_HD_TABLE: Readonly<Record<RacialHdCreatureType, RacialHdDefinition>> = {
  aberration: {
    creatureType: "aberration",
    name: "Aberration",
    hd: 8,
    bab: "med",
    saves: { fort: "low", ref: "low", will: "high" },
    skillRanksPerHd: 4,
  },
  animal: {
    creatureType: "animal",
    name: "Animal",
    hd: 8,
    bab: "med",
    saves: { fort: "high", ref: "high", will: "low" },
    skillRanksPerHd: 2,
  },
  construct: {
    creatureType: "construct",
    name: "Construct",
    hd: 10,
    bab: "high",
    saves: { fort: "low", ref: "low", will: "low" },
    skillRanksPerHd: 2,
  },
  dragon: {
    creatureType: "dragon",
    name: "Dragon",
    hd: 12,
    bab: "high",
    saves: { fort: "high", ref: "high", will: "high" },
    skillRanksPerHd: 6,
  },
  fey: {
    creatureType: "fey",
    name: "Fey",
    hd: 6,
    bab: "low",
    saves: { fort: "low", ref: "high", will: "high" },
    skillRanksPerHd: 6,
  },
  humanoid: {
    creatureType: "humanoid",
    name: "Humanoid",
    hd: 8,
    bab: "med",
    saves: { fort: "low", ref: "high", will: "low" },
    skillRanksPerHd: 2,
  },
  magical_beast: {
    creatureType: "magical_beast",
    name: "Magical Beast",
    hd: 10,
    bab: "high",
    saves: { fort: "high", ref: "high", will: "low" },
    skillRanksPerHd: 2,
  },
  monstrous_humanoid: {
    creatureType: "monstrous_humanoid",
    name: "Monstrous Humanoid",
    hd: 10,
    bab: "high",
    saves: { fort: "low", ref: "high", will: "high" },
    skillRanksPerHd: 4,
  },
  ooze: {
    creatureType: "ooze",
    name: "Ooze",
    hd: 8,
    bab: "med",
    saves: { fort: "low", ref: "low", will: "low" },
    skillRanksPerHd: 2,
  },
  outsider: {
    creatureType: "outsider",
    name: "Outsider",
    hd: 10,
    bab: "high",
    saves: { fort: "low", ref: "high", will: "high" },
    skillRanksPerHd: 6,
  },
  plant: {
    creatureType: "plant",
    name: "Plant",
    hd: 8,
    bab: "med",
    saves: { fort: "high", ref: "low", will: "low" },
    skillRanksPerHd: 2,
  },
  undead: {
    creatureType: "undead",
    name: "Undead",
    hd: 8,
    bab: "med",
    saves: { fort: "low", ref: "low", will: "high" },
    skillRanksPerHd: 4,
  },
  vermin: {
    creatureType: "vermin",
    name: "Vermin",
    hd: 8,
    bab: "med",
    saves: { fort: "high", ref: "low", will: "low" },
    skillRanksPerHd: 2,
  },
};

export const CONSTRUCT_BONUS_HP_BY_SIZE: Readonly<Record<SizeKey, number>> = {
  fine: 0,
  dim: 0,
  tiny: 0,
  sm: 10,
  med: 20,
  lg: 30,
  huge: 40,
  grg: 60,
  col: 80,
};

/**
 * Normalize a creature type string across spaces, hyphens, underscores, and camelCase.
 * Returns `null` on unknown strings.
 */
export function normalizeCreatureType(raw: unknown): RacialHdCreatureType | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (cleaned in RACIAL_HD_TABLE) {
    return cleaned as RacialHdCreatureType;
  }
  return null;
}

export interface RacialHdTotals {
  readonly ok: true;
  readonly creatureType: RacialHdCreatureType;
  readonly name: string;
  readonly hdCount: number;
  readonly hd: 6 | 8 | 10 | 12;
  readonly hdDie: "d6" | "d8" | "d10" | "d12";
  readonly sizeKey: SizeKey;
  readonly bab: number;
  readonly saves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly skillRanksPerHd: number;
  readonly baseSkillRanksTotal: number;
  readonly constructBonusHp: number;
  readonly original_book_verified: false;
}

function computeBab(progression: BabProgression, hd: number): number {
  if (hd === 0) return 0;
  if (progression === "high") return hd;
  if (progression === "med") return Math.floor((hd * 3) / 4);
  return Math.floor(hd / 2);
}

function computeSave(progression: SaveProgression, hd: number): number {
  if (hd === 0) return 0;
  if (progression === "high") return 2 + Math.floor(hd / 2);
  return Math.floor(hd / 3);
}

/**
 * Compute exact PF1e Racial HD totals (BAB, Fort/Ref/Will, skill ranks, Construct bonus HP).
 * Fails closed on unknown creature type, invalid `hdCount`, or unknown `sizeKey`.
 */
export function computeRacialHdTotals(
  creatureType: string,
  hdCount: number,
  sizeKey: SizeKey = "med",
): RacialHdTotals | EngineError {
  const normalized = normalizeCreatureType(creatureType);
  if (!normalized) {
    return { ok: false, reason: `Unknown creature type: ${String(creatureType)}` };
  }
  if (!Number.isInteger(hdCount) || hdCount < 0) {
    return { ok: false, reason: `hdCount must be a non-negative integer, got ${String(hdCount)}` };
  }
  if (!(sizeKey in CONSTRUCT_BONUS_HP_BY_SIZE)) {
    return { ok: false, reason: `Unknown sizeKey: ${String(sizeKey)}` };
  }
  const def = RACIAL_HD_TABLE[normalized];
  const constructBonusHp = normalized === "construct" ? CONSTRUCT_BONUS_HP_BY_SIZE[sizeKey] : 0;
  return {
    ok: true,
    creatureType: normalized,
    name: def.name,
    hdCount,
    hd: def.hd,
    hdDie: `d${def.hd}`,
    sizeKey,
    bab: computeBab(def.bab, hdCount),
    saves: {
      fort: computeSave(def.saves.fort, hdCount),
      ref: computeSave(def.saves.ref, hdCount),
      will: computeSave(def.saves.will, hdCount),
    },
    skillRanksPerHd: def.skillRanksPerHd,
    baseSkillRanksTotal: def.skillRanksPerHd * hdCount,
    constructBonusHp,
    original_book_verified: ORIGINAL_BOOK_VERIFIED,
  };
}

// ---------------------------------------------------------------------------
// 4. Deterministic Ultimate Equipment Loot Table Roller
// ---------------------------------------------------------------------------

export interface RollTableResultEntry {
  readonly id: string;
  readonly range: readonly [number, number];
  readonly weight: number;
  readonly type: string;
  readonly name: string | null;
  readonly text: string | null;
  readonly documentCollection: string | null;
  readonly documentId: string | null;
  readonly documentUuid: string | null;
}

export interface RollTableEntry {
  readonly id: string;
  readonly uuid?: string;
  readonly name: string;
  readonly formula: string;
  readonly replacement: boolean;
  readonly results: readonly RollTableResultEntry[];
}

export interface ParsedDiceFormula {
  readonly count: number;
  readonly sides: number;
  readonly modifier: number;
}

/**
 * Parse simple `NdM`, `NdM+K`, or `NdM-K` table formulas.
 * Returns `null` on unsupported expressions.
 */
export function parseRollFormula(formula: string): ParsedDiceFormula | null {
  const match = /^\s*(\d+)[dD](\d+)(?:\s*([+-])\s*(\d+))?\s*$/.exec(formula);
  if (!match) return null;
  const count = Number(match[1]);
  const sides = Number(match[2]);
  const sign = match[3] === "-" ? -1 : 1;
  const modifier = match[4] ? sign * Number(match[4]) : 0;
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(sides) || sides < 1) {
    return null;
  }
  return { count, sides, modifier };
}

/**
 * Pure deterministic Mulberry32 PRNG returning values in `[0, 1)`.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rollFormulaDeterministic(formula: string, rng: () => number): number | null {
  const parsed = parseRollFormula(formula);
  if (!parsed) return null;
  let total = parsed.modifier;
  for (let i = 0; i < parsed.count; i += 1) {
    total += 1 + Math.floor(rng() * parsed.sides);
  }
  return total;
}

export interface RollTableOptions {
  /** Lookup callback for nested sub-table resolution by table id or UUID. */
  readonly tableLookup?: (idOrUuid: string) => RollTableEntry | null | undefined;
  /** Optional deterministic RNG used for nested sub-table rolls. */
  readonly rng?: () => number;
  /** Optional explicit sequence of roll values for nested sub-tables. */
  readonly subTableRolls?: readonly number[];
  /** Internal recursion guard — maximum nesting depth. */
  readonly maxDepth?: number;
}

export interface RolledLootOutcome {
  readonly ok: true;
  readonly tableId: string;
  readonly tableName: string;
  readonly rolledValue: number;
  readonly result: RollTableResultEntry;
  readonly matchedResults: readonly RollTableResultEntry[];
  readonly companionResults: readonly RollTableResultEntry[];
  readonly subTableOutcome: RolledLootOutcome | null;
  readonly companionOutcomes: readonly RolledLootOutcome[];
  readonly chain: readonly string[];
  readonly original_book_verified: false;
}

const DEFAULT_MAX_TABLE_DEPTH = 16;

function hashStringToUint32(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function isRollTableResultRef(entry: RollTableResultEntry): boolean {
  return Boolean(entry.documentUuid && entry.documentUuid.includes(".RollTable."));
}

/**
 * Generates a live random 31-bit positive integer seed for GM loot rolls,
 * avoiding sequential `1, 2, 3...` repetition and avoiding colliding with `previousSeed`.
 */
export function createLiveLootSeed(
  previousSeed?: number | null,
  rng: () => number = Math.random,
): number {
  const sample = () => {
    const u = Math.max(0, Math.min(0.999999999999, rng()));
    return 1 + Math.floor(u * 0x7ffffffe);
  };
  let next = sample();
  if (previousSeed !== null && previousSeed !== undefined && next === previousSeed) {
    next = (next % 0x7ffffffe) + 1;
  }
  return next;
}

interface NormalizedTableInfo {
  readonly table: RollTableEntry;
  readonly rangeShiftOffset: number;
  readonly originalMinRange: number;
  readonly originalMaxRange: number;
}

function normalizeTableWithMeta(table: RollTableEntry): NormalizedTableInfo {
  if (table.results.length === 0) {
    return {
      table,
      rangeShiftOffset: 0,
      originalMinRange: 0,
      originalMaxRange: 0,
    };
  }

  let minR = Infinity;
  let maxR = -Infinity;
  for (const r of table.results) {
    if (r.range[0] < minR) minR = r.range[0];
    if (r.range[1] > maxR) maxR = r.range[1];
  }

  const parsed = parseRollFormula(table.formula);
  const rollMin = parsed ? parsed.count + parsed.modifier : 1;
  const rollMax = parsed ? parsed.count * parsed.sides + parsed.modifier : maxR;

  // Case 1: Collapsed [1,1] rows on a multi-outcome die formula (e.g. Cursed Intermittent Functioning 1d3).
  if (minR === 1 && maxR === 1 && parsed && parsed.count === 1 && parsed.sides > 1 && table.results.length > 1) {
    const normalizedResults: RollTableResultEntry[] = [];
    let bucket = 0;
    for (let i = 0; i < table.results.length; i += 1) {
      const row = table.results[i]!;
      const label = (row.name ?? "").trim();
      const isChooseHeader = /^choose\s+one\s*:?$/i.test(label) && !row.text && !row.documentUuid;
      if (isChooseHeader) continue;

      bucket += 1;
      const currentBucket = bucket;
      normalizedResults.push({ ...row, range: [currentBucket, currentBucket] });
      // Pair a "Dependent on:" style prompt row with its immediately following RollTable companion.
      const nextRow = table.results[i + 1];
      if (label.endsWith(":") && nextRow && isRollTableResultRef(nextRow)) {
        normalizedResults.push({ ...nextRow, range: [currentBucket, currentBucket] });
        i += 1;
      }
    }
    const finalSides = Math.max(1, bucket);
    return {
      table: {
        ...table,
        formula: `1d${finalSides}`,
        results: normalizedResults,
      },
      rangeShiftOffset: 0,
      originalMinRange: minR,
      originalMaxRange: maxR,
    };
  }

  // Case 2: Shifted range tables (e.g. Uncommon Potions [102, 201] with 1d201 -> [1, 100] with 1d100).
  if (minR > 1 && parsed && rollMin < minR) {
    const offset = minR - 1;
    const shiftedMax = maxR - offset;
    const shiftedResults = table.results.map((r) => ({
      ...r,
      range: [r.range[0] - offset, r.range[1] - offset] as readonly [number, number],
    }));
    return {
      table: {
        ...table,
        formula: `1d${shiftedMax}`,
        results: shiftedResults,
      },
      rangeShiftOffset: offset,
      originalMinRange: minR,
      originalMaxRange: maxR,
    };
  }

  // Case 3: Oversized die formula on [1, N] tables (e.g. Common Potions/Scrolls [1, 100] with 1d201/1d203 -> 1d100).
  if (minR === 1 && parsed && rollMax > maxR) {
    return {
      table: {
        ...table,
        formula: `1d${maxR}`,
      },
      rangeShiftOffset: 0,
      originalMinRange: minR,
      originalMaxRange: maxR,
    };
  }

  return {
    table,
    rangeShiftOffset: 0,
    originalMinRange: minR,
    originalMaxRange: maxR,
  };
}

/**
 * Normalize broken/shifted Ultimate Equipment RollTable dice formulas and ranges
 * (e.g. split Common/Uncommon `1d201`/`1d203` tables and collapsed `1d3` rows)
 * so every roll in `1..sides` maps cleanly without `Unmatched Roll` gaps.
 */
export function normalizeUltimateEquipmentTable(table: RollTableEntry): RollTableEntry {
  return normalizeTableWithMeta(table).table;
}

function selectPrimaryAndCompanions(
  matches: readonly RollTableResultEntry[],
): {
  readonly primary: RollTableResultEntry;
  readonly companions: readonly RollTableResultEntry[];
} {
  if (matches.length === 1) {
    return { primary: matches[0]!, companions: [] };
  }
  const indexed = matches.map((entry, index) => ({
    entry,
    index,
    span: entry.range[1] - entry.range[0],
    isRollTable: isRollTableResultRef(entry) ? 1 : 0,
  }));
  indexed.sort((a, b) => {
    if (a.span !== b.span) return a.span - b.span;
    if (a.isRollTable !== b.isRollTable) return a.isRollTable - b.isRollTable;
    return a.index - b.index;
  });
  const primary = indexed[0]!.entry;
  const companions = matches.filter((entry) => entry !== primary);
  return { primary, companions };
}

function resolveNestedRollTable(
  entry: RollTableResultEntry,
  parentTableId: string,
  parentRoll: number,
  options: RollTableOptions,
  nextVisited: Set<string>,
  subRollCursor: { index: number },
  depth: number,
  branchIndex: number,
): RolledLootOutcome | EngineError | null {
  if (!options.tableLookup || !isRollTableResultRef(entry)) {
    return null;
  }
  const subTableRaw =
    options.tableLookup(entry.documentUuid!) ??
    (entry.documentId ? options.tableLookup(entry.documentId) : undefined);
  if (!subTableRaw) {
    return null;
  }
  if (nextVisited.has(subTableRaw.id)) {
    return {
      ok: false,
      reason: `RollTable cycle detected resolving sub-table "${subTableRaw.name}" (${subTableRaw.id})`,
    };
  }
  const subTable = normalizeUltimateEquipmentTable(subTableRaw);
  let nextRoll: number | null = null;
  if (options.subTableRolls && subRollCursor.index < options.subTableRolls.length) {
    nextRoll = options.subTableRolls[subRollCursor.index] ?? null;
    subRollCursor.index += 1;
  } else {
    // Use caller RNG when supplied; otherwise derive a deterministic fallback RNG so
    // explicit `rolledValue` calls without `rng` still resolve nested sub-tables cleanly.
    const effectiveRng =
      options.rng ??
      createSeededRng(
        hashStringToUint32(`${parentTableId}:${subTable.id}:${parentRoll}:${depth}:${branchIndex}`),
      );
    nextRoll = rollFormulaDeterministic(subTable.formula, effectiveRng);
  }
  if (nextRoll === null) {
    return null;
  }
  return rollTableInternal(
    subTable,
    nextRoll,
    options,
    nextVisited,
    subRollCursor,
    depth + 1,
  );
}

function rollTableInternal(
  rawTable: RollTableEntry,
  rolledValue: number,
  options: RollTableOptions,
  visited: Set<string>,
  subRollCursor: { index: number },
  depth: number,
): RolledLootOutcome | EngineError {
  const meta = normalizeTableWithMeta(rawTable);
  const table = meta.table;

  if (!Number.isInteger(rolledValue)) {
    return {
      ok: false,
      reason: `Roll value must be an integer for table "${table.name}", got ${String(rolledValue)}`,
    };
  }
  if (depth > (options.maxDepth ?? DEFAULT_MAX_TABLE_DEPTH)) {
    return {
      ok: false,
      reason: `RollTable nesting exceeded maxDepth (${options.maxDepth ?? DEFAULT_MAX_TABLE_DEPTH}) at "${table.name}"`,
    };
  }
  if (visited.has(table.id)) {
    return {
      ok: false,
      reason: `RollTable cycle detected at table "${table.name}" (${table.id})`,
    };
  }

  let effectiveRoll = rolledValue;
  if (
    meta.rangeShiftOffset > 0 &&
    rolledValue >= meta.originalMinRange &&
    rolledValue <= meta.originalMaxRange
  ) {
    effectiveRoll = rolledValue - meta.rangeShiftOffset;
  }

  const matchedResults = table.results.filter(
    (entry) => effectiveRoll >= entry.range[0] && effectiveRoll <= entry.range[1],
  );
  if (matchedResults.length === 0) {
    return {
      ok: false,
      reason: `No matching result for roll ${rolledValue} in table "${table.name}" (${table.id})`,
    };
  }

  const { primary, companions } = selectPrimaryAndCompanions(matchedResults);
  const nextVisited = new Set(visited);
  nextVisited.add(table.id);

  let subTableOutcome: RolledLootOutcome | null = null;
  const primaryNested = resolveNestedRollTable(
    primary,
    table.id,
    effectiveRoll,
    options,
    nextVisited,
    subRollCursor,
    depth,
    0,
  );
  if (primaryNested !== null) {
    if (!primaryNested.ok) return primaryNested;
    subTableOutcome = primaryNested;
  }

  const companionOutcomes: RolledLootOutcome[] = [];
  for (let i = 0; i < companions.length; i += 1) {
    const comp = companions[i]!;
    const compNested = resolveNestedRollTable(
      comp,
      table.id,
      effectiveRoll,
      options,
      nextVisited,
      subRollCursor,
      depth,
      i + 1,
    );
    if (compNested !== null) {
      if (!compNested.ok) return compNested;
      companionOutcomes.push(compNested);
    }
  }

  const chain: string[] = [table.id];
  if (subTableOutcome) {
    for (const id of subTableOutcome.chain) chain.push(id);
  }
  for (const compOut of companionOutcomes) {
    for (const id of compOut.chain) {
      if (!chain.includes(id)) chain.push(id);
    }
  }

  return {
    ok: true,
    tableId: table.id,
    tableName: table.name,
    rolledValue: effectiveRoll,
    result: primary,
    matchedResults,
    companionResults: companions,
    subTableOutcome,
    companionOutcomes,
    chain,
    original_book_verified: ORIGINAL_BOOK_VERIFIED,
  };
}

/**
 * Resolve an Ultimate Equipment RollTable deterministically for an exact `rolledValue`.
 * Supports multi-match companion rows (`.filter()`) and nested sub-table resolution with
 * strict cycle protection.
 */
export function rollUltimateEquipmentTable(
  table: RollTableEntry,
  rolledValue: number,
  options: RollTableOptions = {},
): RolledLootOutcome | EngineError {
  return rollTableInternal(table, rolledValue, options, new Set<string>(), { index: 0 }, 0);
}

/**
 * Roll an Ultimate Equipment RollTable using a deterministic numeric seed.
 */
export function rollUltimateEquipmentTableSeeded(
  table: RollTableEntry,
  seed: number,
  options: Omit<RollTableOptions, "rng"> = {},
): RolledLootOutcome | EngineError {
  const normalized = normalizeUltimateEquipmentTable(table);
  const rng = createSeededRng(seed);
  const rolledValue = rollFormulaDeterministic(normalized.formula, rng);
  if (rolledValue === null) {
    return { ok: false, reason: `Unsupported table roll formula: ${normalized.formula}` };
  }
  return rollUltimateEquipmentTable(normalized, rolledValue, { ...options, rng });
}
