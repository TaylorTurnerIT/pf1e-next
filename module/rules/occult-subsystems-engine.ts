/**
 * PF1e-Next Pure-TypeScript Occult Subsystems Engine
 * (`module/rules/occult-subsystems-engine.ts`).
 *
 * Covers:
 * 1. Kineticist Burn, Gather Power & Supercharge (OA pp. 10-15; exact Lean Tier 4/5 parity).
 * 2. Psychic Spellcasting & Phrenic Pool (OA pp. 144-146).
 * 3. Occultist Mental Focus Conservation & Resonant Powers (OA pp. 166-174).
 * 4. Mesmerist Hypnotic Stare & Painful Stare (OA pp. 39-40).
 * 5. Medium Spirit Influence & NPC Takeover Lock (OA pp. 30-31).
 *
 * Track B parity references: `engine/occult_kineticist.py`,
 * `formal/PF1e/Tier4Systems.lean`, `formal/PF1e/Tier5Unified.lean`.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies,
 * zero Node-only imports.
 *
 * Provenance: `original_book_verified: false`.
 */

/* -------------------------------------------------------------------------- */
/*  Shared Helpers & Canonical Normalizers                                    */
/* -------------------------------------------------------------------------- */

function toSnakeToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const snake = trimmed
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return snake.length > 0 ? snake : null;
}

function toFiniteInt(value: number, fallback = 0): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.trunc(value);
}

function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

function concentrationPassProb(concBonus: number, dc: number): number {
  // Exact PF1e d20 concentration check probability (no nat 1 / nat 20 auto rule).
  return Math.round(clamp((21 + concBonus - dc) / 20, 0, 1) * 1_000_000) / 1_000_000;
}

/* -------------------------------------------------------------------------- */
/*  1. Kineticist Burn & Gather Power (OA pp. 10-15; Tier 4/5 Lean Parity)    */
/* -------------------------------------------------------------------------- */

export type GatherPowerMode = "none" | "move" | "full_round" | "full_plus_move";

const GATHER_MODE_ALIASES: Readonly<Record<string, GatherPowerMode>> = Object.freeze({
  none: "none",
  move: "move",
  move_action: "move",
  full_round: "full_round",
  full_round_action: "full_round",
  full_plus_move: "full_plus_move",
  full_round_plus_move: "full_plus_move",
  two_rounds: "full_plus_move",
});

/** Fail-closed normalizer for Gather Power action modes. Returns `null` on unknown strings. */
export function normalizeGatherPowerMode(raw: unknown): GatherPowerMode | null {
  const token = toSnakeToken(raw);
  if (!token) return null;
  return Object.prototype.hasOwnProperty.call(GATHER_MODE_ALIASES, token)
    ? (GATHER_MODE_ALIASES[token] ?? null)
    : null;
}

/**
 * OA p. 11 Table 1-1: Max burn accepted per round by Kineticist level.
 * Exact parity with `Tier4Systems.lean` (`maxBurnPerRound`) and `engine/occult_kineticist.py`:
 * L1-5: 1, L6-8: 2, L9-11: 3, L12-14: 4, L15-17: 5, L18-19: 6, L20: 7.
 */
export function kineticistMaxBurnPerRound(kineticistLevel: number): number {
  const lvl = toFiniteInt(kineticistLevel, 0);
  if (lvl < 1) return 0;
  if (lvl <= 5) return 1;
  if (lvl >= 20) return 7;
  return Math.min(6, 2 + Math.floor((lvl - 6) / 3));
}

/**
 * OA p. 11: Daily burn limit `max(0, 3 + conMod)`.
 * Exact parity with `Tier4Systems.lean` (`dailyBurnCapInt`) and `engine/occult_kineticist.py`.
 */
export function kineticistDailyBurnCap(conMod: number): number {
  return Math.max(0, 3 + toFiniteInt(conMod, 0));
}

/** OA p. 12: Infusion Specialization burn reduction (infusion burn only; 0 below L5, cap 6). */
export function kineticistInfusionSpecialization(kineticistLevel: number): number {
  const lvl = toFiniteInt(kineticistLevel, 0);
  if (lvl < 5) return 0;
  return Math.min(6, 1 + Math.floor((lvl - 5) / 3));
}

/** OA p. 13: Composite Specialization reduces composite blast burn cost by 1 at L16+. */
export function kineticistCompositeSpecialization(
  kineticistLevel: number,
  isComposite: boolean,
): number {
  return isComposite && toFiniteInt(kineticistLevel, 0) >= 16 ? 1 : 0;
}

/** OA p. 13: Internal Buffer max points (0 <L6, 1 L6-10, 2 L11-15, 3 L16+). */
export function kineticistInternalBufferCap(kineticistLevel: number): number {
  const lvl = toFiniteInt(kineticistLevel, 0);
  if (lvl < 6) return 0;
  if (lvl < 11) return 1;
  if (lvl < 16) return 2;
  return 3;
}

/**
 * OA pp. 10-11 & `Tier4Systems.lean:182` (`gatherPowerReductionWithSupercharge`):
 * - L1-10: `none: 0`, `move: 1`, `full_round: 2`, `full_plus_move: 3`.
 * - L11+ (Supercharge): `none: 0`, `move: 2`, `full_round: 3`, `full_plus_move: 5`.
 * - Returns `0` if both hands are not free.
 */
export function kineticistGatherPowerReduction(
  mode: GatherPowerMode,
  kineticistLevel: number,
  bothHandsFree: boolean,
): number {
  if (!bothHandsFree || mode === "none") return 0;
  const supercharge = toFiniteInt(kineticistLevel, 0) >= 11;
  if (supercharge) {
    switch (mode) {
      case "move":
        return 2;
      case "full_round":
        return 3;
      case "full_plus_move":
        return 5;
      default:
        return 0;
    }
  }
  switch (mode) {
    case "move":
      return 1;
    case "full_round":
      return 2;
    case "full_plus_move":
      return 3;
    default:
      return 0;
  }
}

export interface ElementalOverflowResult {
  readonly active: boolean;
  readonly attackBonus: number;
  readonly damageBonus: number;
  readonly statBonuses: readonly number[];
}

/**
 * OA p. 12: Elemental Overflow bonuses.
 * Attack bonus = `min(totalBurn, floor(level / 3))`, damage bonus = `2 * attackBonus`.
 */
export function kineticistElementalOverflow(
  kineticistLevel: number,
  totalBurn: number,
): ElementalOverflowResult {
  const lvl = toFiniteInt(kineticistLevel, 0);
  const burn = toFiniteInt(totalBurn, 0);
  if (lvl < 3 || burn <= 0) {
    return { active: false, attackBonus: 0, damageBonus: 0, statBonuses: [] };
  }
  const attackBonus = Math.min(burn, Math.floor(lvl / 3));
  const damageBonus = 2 * attackBonus;
  let statBonuses: readonly number[] = [];
  if (lvl >= 16 && burn >= 7) {
    statBonuses = [6, 4, 2];
  } else if (lvl >= 11 && burn >= 5) {
    statBonuses = [4, 2];
  } else if (lvl >= 6 && burn >= 3) {
    statBonuses = [2];
  }
  return { active: true, attackBonus, damageBonus, statBonuses };
}

export interface KineticistBlastInput {
  readonly kineticistLevel: number;
  /** Total character level for nonlethal burn damage (defaults to `kineticistLevel`). */
  readonly characterLevel?: number;
  readonly conMod: number;
  readonly currentHp: number;
  readonly currentBurn: number;
  readonly rawInfusionBurn?: number;
  readonly rawMetakinesisBurn?: number;
  readonly isComposite?: boolean;
  readonly rawCompositeBurn?: number;
  readonly gatherMode?: string;
  readonly bothHandsFree?: boolean;
  readonly usedMoveActionThisTurn?: boolean;
  readonly internalBufferSpent?: number;
}

export interface KineticistBlastResult {
  readonly canUseBlast: boolean;
  readonly blockedReason: string | null;
  readonly superchargeActive: boolean;
  readonly gatherMode: GatherPowerMode | null;
  readonly infusionSpecializationReduction: number;
  readonly infusionBurnAfterSpec: number;
  readonly compositeSpecializationReduction: number;
  readonly gatherPowerReduction: number;
  readonly internalBufferCap: number;
  readonly internalBufferSpent: number;
  readonly netBurn: number;
  readonly totalBurnAfter: number;
  readonly maxBurnPerRound: number;
  readonly dailyBurnCap: number;
  readonly nonlethalDamage: number;
  readonly burnNonlethalHealable: false;
  readonly isStaggered: boolean;
  readonly isUnconscious: boolean;
  readonly elementalOverflow: ElementalOverflowResult;
  readonly original_book_verified: false;
}

/**
 * Evaluate a Kineticist blast with exact burn accounting, Supercharge at L11+,
 * multiclass character-level nonlethal damage, and CRB p. 191 staggered vs KO check
 * (`nonlethal === currentHp` is staggered & LEGAL; `nonlethal > currentHp` is KO & BLOCKED).
 */
export function evaluateKineticistBlast(input: KineticistBlastInput): KineticistBlastResult {
  const kinLvl = toFiniteInt(input.kineticistLevel, 0);
  const charLvl = input.characterLevel !== undefined ? toFiniteInt(input.characterLevel, 0) : kinLvl;
  const conMod = toFiniteInt(input.conMod, 0);
  const currentHp = Math.max(0, toFiniteInt(input.currentHp, 0));
  const currentBurn = Math.max(0, toFiniteInt(input.currentBurn, 0));

  const maxRound = kineticistMaxBurnPerRound(kinLvl);
  const maxDay = kineticistDailyBurnCap(conMod);
  const infSpec = kineticistInfusionSpecialization(kinLvl);
  const isComposite = Boolean(input.isComposite);
  const rawInf = Math.max(0, toFiniteInt(input.rawInfusionBurn ?? 0, 0));
  const rawMeta = Math.max(0, toFiniteInt(input.rawMetakinesisBurn ?? 0, 0));
  const rawComp =
    input.rawCompositeBurn !== undefined
      ? Math.max(0, toFiniteInt(input.rawCompositeBurn, 0))
      : isComposite
        ? 2
        : 0;
  const compSpec = kineticistCompositeSpecialization(kinLvl, isComposite);
  const infAfterSpec = Math.max(0, rawInf - infSpec);
  const compAfterSpec = Math.max(0, rawComp - compSpec);
  const bufCap = kineticistInternalBufferCap(kinLvl);
  const bufSpent = toFiniteInt(input.internalBufferSpent ?? 0, 0);
  const bothHandsFree = input.bothHandsFree ?? true;
  const usedMove = Boolean(input.usedMoveActionThisTurn);
  const superchargeActive = kinLvl >= 11;

  const gatherMode = normalizeGatherPowerMode(input.gatherMode ?? "none");
  let blockedReason: string | null = null;

  if (kinLvl < 1 || kinLvl > 20) {
    blockedReason = `invalid_kineticist_level:${kinLvl}`;
  } else if (charLvl < kinLvl) {
    blockedReason = `character_level_below_kineticist_level:${charLvl}<${kinLvl}`;
  } else if (gatherMode === null) {
    blockedReason = `unknown_gather_power_mode:${input.gatherMode}`;
  }

  let gatherRed = 0;
  if (gatherMode !== null && gatherMode !== "none") {
    if (!bothHandsFree) {
      if (blockedReason === null) blockedReason = "gather_power_requires_both_hands_free";
    } else if (usedMove) {
      if (blockedReason === null) {
        blockedReason = `gather_power_${gatherMode}_conflicts_with_move_action`;
      }
    } else {
      gatherRed = kineticistGatherPowerReduction(gatherMode, kinLvl, bothHandsFree);
    }
  }

  let effectiveBuffer = 0;
  if (bufSpent < 0 || bufSpent > bufCap) {
    if (blockedReason === null) {
      blockedReason = `internal_buffer_exceeds_cap:${bufSpent}>${bufCap}`;
    }
  } else {
    effectiveBuffer = bufSpent;
  }

  const netBurn = Math.max(0, infAfterSpec + rawMeta + compAfterSpec - gatherRed - effectiveBuffer);
  const prospectiveTotalBurn = currentBurn + netBurn;

  if (blockedReason === null) {
    if (netBurn > maxRound) {
      blockedReason = `exceeds_max_burn_per_round:${netBurn}>${maxRound}`;
    } else if (prospectiveTotalBurn > maxDay) {
      blockedReason = `exceeds_daily_burn_cap:${prospectiveTotalBurn}>${maxDay}`;
    }
  }

  const prospectiveNonlethal = charLvl > 0 ? prospectiveTotalBurn * charLvl : 0;
  // CRB p. 191 & Tier5Unified.lean:99: strictly `>` knocks unconscious; `===` is staggered & legal!
  const prospectiveUnconscious = prospectiveNonlethal > currentHp;
  if (blockedReason === null && prospectiveUnconscious) {
    blockedReason = `burn_nonlethal_ko:${prospectiveNonlethal}>${currentHp}`;
  }

  const canUseBlast = blockedReason === null;
  const totalBurnAfter = canUseBlast ? prospectiveTotalBurn : currentBurn;
  const nonlethalDamage = charLvl > 0 ? totalBurnAfter * charLvl : 0;
  const isUnconscious = canUseBlast ? nonlethalDamage > currentHp : prospectiveUnconscious;
  const isStaggered = !isUnconscious && nonlethalDamage === currentHp && currentHp > 0;

  return {
    canUseBlast,
    blockedReason,
    superchargeActive,
    gatherMode,
    infusionSpecializationReduction: infSpec,
    infusionBurnAfterSpec: infAfterSpec,
    compositeSpecializationReduction: compSpec,
    gatherPowerReduction: gatherRed,
    internalBufferCap: bufCap,
    internalBufferSpent: effectiveBuffer,
    netBurn,
    totalBurnAfter,
    maxBurnPerRound: maxRound,
    dailyBurnCap: maxDay,
    nonlethalDamage,
    burnNonlethalHealable: false,
    isStaggered,
    isUnconscious,
    elementalOverflow: kineticistElementalOverflow(kinLvl, totalBurnAfter),
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  2. Psychic Spellcasting & Phrenic Pool (OA pp. 144-146)                   */
/* -------------------------------------------------------------------------- */

const EMOTION_BLOCKING_CONDITIONS: ReadonlySet<string> = new Set([
  "shaken",
  "frightened",
  "panicked",
  "fear",
  "confused",
  "enraged",
  "rage",
  "crushing_despair",
  "emotion_negative",
  "morale_negative",
]);

export type PsychicDisciplineAbility = "wis" | "cha";

export interface PsychicCastInput {
  readonly psychicLevel?: number;
  readonly spellLevel: number;
  readonly casterLevel: number;
  readonly castingStatMod: number;
  readonly centered?: boolean;
  readonly hasThoughtComponent?: boolean;
  readonly hasEmotionComponent?: boolean;
  readonly hasLogicalSpell?: boolean;
  readonly hasEmotionImmunity?: boolean;
  readonly activeConditions?: readonly string[];
  readonly castDefensively?: boolean;
  readonly grappled?: boolean;
  readonly grapplerCmd?: number;
  readonly disruptionDcOverride?: number;
  readonly extraConcentrationBonus?: number;
  readonly inSilence?: boolean;
  readonly armorAsfPct?: number;
  /** Optional Phrenic Pool check. */
  readonly disciplineAbility?: PsychicDisciplineAbility;
  readonly wisMod?: number;
  readonly chaMod?: number;
  readonly priorPhrenicSpent?: number;
  readonly phrenicPointsToSpend?: number;
}

export interface PsychicCastResult {
  readonly canCast: boolean;
  readonly blockedReason: string | null;
  readonly ignoresAsf: true;
  readonly ignoresSilence: true;
  readonly effectiveAsfPct: 0;
  readonly thoughtDcPenalty: number;
  readonly concentrationCheckNeeded: boolean;
  readonly concentrationDc: number;
  readonly concentrationBonus: number;
  readonly concentrationPassProb: number;
  readonly moveActionConsumed: boolean;
  readonly maxPhrenicPool: number | null;
  readonly phrenicRemainingAfter: number | null;
  readonly blockingEmotionConditions: readonly string[];
  readonly original_book_verified: false;
}

/**
 * Evaluate Psychic spellcasting (OA p. 144) and optional Phrenic Pool conservation (OA p. 145).
 * - Always ignores Arcane Spell Failure and `Silence`.
 * - Thought component adds `+10` to concentration DC unless centered (move action) or Logical Spell.
 * - Emotion component blocked by fear / negative emotion / confused / enraged unless immune.
 * - Phrenic Pool = `max(1, floor(level / 2) + disciplineMod)` when `disciplineAbility` is supplied.
 */
export function evaluatePsychicCast(input: PsychicCastInput): PsychicCastResult {
  const spellLvl = Math.max(0, toFiniteInt(input.spellLevel, 0));
  const cl = Math.max(0, toFiniteInt(input.casterLevel, 0));
  const statMod = toFiniteInt(input.castingStatMod, 0);
  const extraConc = toFiniteInt(input.extraConcentrationBonus ?? 0, 0);
  const hasThought = input.hasThoughtComponent ?? true;
  const hasEmotion = input.hasEmotionComponent ?? true;
  const centered = Boolean(input.centered);
  const hasLogicalSpell = Boolean(input.hasLogicalSpell);
  const hasEmotionImmunity = Boolean(input.hasEmotionImmunity);

  const blockingEmotionConditions: string[] = [];
  for (const cond of input.activeConditions ?? []) {
    const token = toSnakeToken(cond);
    if (token && EMOTION_BLOCKING_CONDITIONS.has(token) && !blockingEmotionConditions.includes(token)) {
      blockingEmotionConditions.push(token);
    }
  }
  blockingEmotionConditions.sort();

  const thoughtDcPenalty = hasThought && !centered && !hasLogicalSpell ? 10 : 0;
  const concBonus = cl + statMod + extraConc;

  let baseDc = 0;
  let concNeeded = false;
  if (input.disruptionDcOverride !== undefined) {
    concNeeded = true;
    baseDc = Math.max(0, toFiniteInt(input.disruptionDcOverride, 0));
  } else {
    if (input.castDefensively) {
      concNeeded = true;
      baseDc = Math.max(baseDc, 15 + 2 * spellLvl);
    }
    if (input.grappled) {
      concNeeded = true;
      baseDc = Math.max(baseDc, 10 + toFiniteInt(input.grapplerCmd ?? 10, 10) + spellLvl);
    }
  }

  let blockedReason: string | null = null;
  if (hasEmotion && blockingEmotionConditions.length > 0 && !hasEmotionImmunity) {
    blockedReason = `emotion_component_blocked:${blockingEmotionConditions.join(",")}`;
  }

  let maxPhrenicPool: number | null = null;
  let phrenicRemainingAfter: number | null = null;
  if (input.disciplineAbility !== undefined) {
    const psyLvl = Math.max(0, toFiniteInt(input.psychicLevel ?? cl, cl));
    const discMod =
      input.disciplineAbility === "wis"
        ? toFiniteInt(input.wisMod ?? statMod, 0)
        : input.disciplineAbility === "cha"
          ? toFiniteInt(input.chaMod ?? statMod, 0)
          : NaN;
    if (!Number.isFinite(discMod)) {
      if (blockedReason === null) blockedReason = "invalid_psychic_discipline_ability";
    } else {
      maxPhrenicPool = psyLvl < 1 ? 0 : Math.max(1, Math.floor(psyLvl / 2) + discMod);
      const prior = toFiniteInt(input.priorPhrenicSpent ?? 0, 0);
      const spend = toFiniteInt(input.phrenicPointsToSpend ?? 0, 0);
      if (prior < 0 || spend < 0) {
        if (blockedReason === null) blockedReason = "negative_phrenic_points";
        phrenicRemainingAfter = Math.max(0, maxPhrenicPool - Math.max(0, prior));
      } else if (prior + spend > maxPhrenicPool) {
        if (blockedReason === null) {
          blockedReason = `phrenic_pool_exceeded:${prior + spend}>${maxPhrenicPool}`;
        }
        phrenicRemainingAfter = Math.max(0, maxPhrenicPool - prior);
      } else {
        phrenicRemainingAfter = maxPhrenicPool - prior - spend;
      }
    }
  }

  const canCast = blockedReason === null;
  const concDc = canCast && concNeeded ? baseDc + thoughtDcPenalty : 0;
  const passProb = !canCast ? 0 : concNeeded ? concentrationPassProb(concBonus, concDc) : 1;

  return {
    canCast,
    blockedReason,
    ignoresAsf: true,
    ignoresSilence: true,
    effectiveAsfPct: 0,
    thoughtDcPenalty,
    concentrationCheckNeeded: canCast && concNeeded,
    concentrationDc: concDc,
    concentrationBonus: concBonus,
    concentrationPassProb: passProb,
    moveActionConsumed: centered,
    maxPhrenicPool,
    phrenicRemainingAfter,
    blockingEmotionConditions,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  3. Occultist Mental Focus (OA pp. 166-174)                                */
/* -------------------------------------------------------------------------- */

export const OCCULTIST_IMPLEMENT_SCHOOLS = [
  "abjuration",
  "conjuration",
  "divination",
  "enchantment",
  "evocation",
  "illusion",
  "necromancy",
  "transmutation",
] as const;

export type OccultistImplementSchool = (typeof OCCULTIST_IMPLEMENT_SCHOOLS)[number];

export function normalizeImplementSchool(raw: unknown): OccultistImplementSchool | null {
  const token = toSnakeToken(raw);
  if (!token) return null;
  return (OCCULTIST_IMPLEMENT_SCHOOLS as readonly string[]).includes(token)
    ? (token as OccultistImplementSchool)
    : null;
}

export interface OccultistSchoolAllocation {
  readonly school: string;
  readonly points: number;
}

export interface OccultistFocusInput {
  readonly occultistLevel: number;
  readonly intMod: number;
  readonly bonusFocus?: number;
  readonly allocations: readonly OccultistSchoolAllocation[];
}

export interface OccultistResonantSummary {
  readonly school: OccultistImplementSchool;
  readonly allocatedPoints: number;
  readonly resonantPowerName: string;
  readonly resonantBonus: number;
  readonly nextThresholdPoints: number | null;
}

export interface OccultistFocusResult {
  readonly legal: boolean;
  readonly violations: readonly string[];
  readonly totalFocusPool: number;
  readonly allocatedTotal: number;
  readonly remainingGenericFocus: number;
  readonly resonantPowers: readonly OccultistResonantSummary[];
  readonly original_book_verified: false;
}

function computeResonantPower(
  school: OccultistImplementSchool,
  points: number,
  occultistLevel: number,
): OccultistResonantSummary {
  const pts = Math.max(0, points);
  const lvl = Math.max(1, occultistLevel);

  switch (school) {
    case "abjuration": {
      // Warding Talisman (PZO1132 p. 50): +1 resistance to saves per 2 pts (max 1 + floor(level / 4)).
      const cap = 1 + Math.floor(lvl / 4);
      const bonus = Math.min(cap, Math.floor(pts / 2));
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Warding Talisman",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? (Math.floor(pts / 2) + 1) * 2 : null,
      };
    }
    case "conjuration": {
      // Casting Focus (PZO1132 p. 51): +1 to conjuration casting check/duration tier per 2 pts (max level).
      const cap = lvl;
      const bonus = Math.min(cap, Math.floor(pts / 2));
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Casting Focus",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? (Math.floor(pts / 2) + 1) * 2 : null,
      };
    }
    case "divination": {
      // Third Eye (PZO1132 p. 52): +1 insight bonus to Perception per 2 pts (max level).
      const cap = lvl;
      const bonus = Math.min(cap, Math.floor(pts / 2));
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Third Eye",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? (Math.floor(pts / 2) + 1) * 2 : null,
      };
    }
    case "enchantment": {
      // Glorious Presence (PZO1132 p. 53): +1 competence bonus to Cha checks/skills per 2 pts (max 1 + floor(level / 4)).
      const cap = 1 + Math.floor(lvl / 4);
      const bonus = Math.min(cap, Math.floor(pts / 2));
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Glorious Presence",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? (Math.floor(pts / 2) + 1) * 2 : null,
      };
    }
    case "evocation": {
      // Intense Focus (PZO1132 p. 54): +1 spell damage per 2 pts (max 1 + floor(level / 2)).
      const cap = 1 + Math.floor(lvl / 2);
      const bonus = Math.min(cap, Math.floor(pts / 2));
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Intense Focus",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? (Math.floor(pts / 2) + 1) * 2 : null,
      };
    }
    case "illusion": {
      // Distortion (PZO1132 p. 55): 5% concealment per pt, capped at min(50%, 5% + 5% * floor(level / 2)).
      const cap = Math.min(50, 5 + 5 * Math.floor(lvl / 2));
      const bonus = Math.min(cap, pts * 5);
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Distortion",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? pts + 1 : null,
      };
    }
    case "necromancy": {
      // Necromantic Focus (PZO1132 p. 56): +2 extra controlled undead HD per pt (max 4 * level).
      const cap = 4 * lvl;
      const bonus = Math.min(cap, 2 * pts);
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Necromantic Focus",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? pts + 1 : null,
      };
    }
    case "transmutation": {
      // Physical Enhancement (PZO1132 p. 57): +2 enhancement bonus per 3 pts (max 2 + 2 * floor(level / 6)).
      const cap = 2 + 2 * Math.floor(lvl / 6);
      const bonus = Math.min(cap, 2 * Math.floor(pts / 3));
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Physical Enhancement",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? (Math.floor(pts / 3) + 1) * 3 : null,
      };
    }
  }
}

/**
 * Allocate Occultist Mental Focus across implement schools with strict pool conservation.
 * Total focus pool = `max(0, occultistLevel + intMod + bonusFocus)`.
 */
export function allocateOccultistFocus(input: OccultistFocusInput): OccultistFocusResult {
  const violations: string[] = [];
  const lvl = Math.max(0, toFiniteInt(input.occultistLevel, 0));
  const intMod = toFiniteInt(input.intMod, 0);
  const bonusFocus = Math.max(0, toFiniteInt(input.bonusFocus ?? 0, 0));
  const totalFocusPool = Math.max(0, lvl + intMod + bonusFocus);

  const seenSchools = new Set<OccultistImplementSchool>();
  const resonantPowers: OccultistResonantSummary[] = [];
  let allocatedTotal = 0;

  for (const alloc of input.allocations) {
    const school = normalizeImplementSchool(alloc.school);
    if (!school) {
      violations.push(`unknown_implement_school:${alloc.school}`);
      continue;
    }
    if (seenSchools.has(school)) {
      violations.push(`duplicate_implement_school:${school}`);
      continue;
    }
    seenSchools.add(school);

    const pts = toFiniteInt(alloc.points, 0);
    if (pts < 0) {
      violations.push(`negative_focus_allocation:${school}:${pts}`);
      continue;
    }
    allocatedTotal += pts;
    resonantPowers.push(computeResonantPower(school, pts, lvl));
  }

  if (allocatedTotal > totalFocusPool) {
    violations.push(`mental_focus_exceeds_pool:${allocatedTotal}>${totalFocusPool}`);
  }

  return {
    legal: violations.length === 0,
    violations,
    totalFocusPool,
    allocatedTotal,
    remainingGenericFocus: totalFocusPool - allocatedTotal,
    resonantPowers,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  4. Mesmerist Hypnotic Stare & Painful Stare (OA pp. 39-40)                */
/* -------------------------------------------------------------------------- */

export interface MesmeristStareInput {
  readonly mesmeristLevel: number;
  readonly targetStaredAt: boolean;
  readonly triggerSource: "ally" | "mesmerist";
  readonly alreadyTriggeredThisRound?: boolean;
}

export interface MesmeristStareResult {
  readonly hypnoticStareActive: boolean;
  readonly willSavePenalty: number;
  readonly painfulStareAllowed: boolean;
  readonly blockedReason: string | null;
  readonly flatBonusDamage: number;
  readonly bonusDamageDiceCount: number;
  readonly bonusDamageDieSides: 6;
  readonly expectedPainfulStareDamage: number;
  readonly original_book_verified: false;
}

/**
 * Evaluate Mesmerist Hypnotic Stare & Painful Stare (OA p. 39).
 * - Hypnotic Stare applies `-2` Will (`-3` at Mesmerist L8+).
 * - Painful Stare triggers at most ONCE per round:
 *   - Base flat bonus (any trigger): `max(1, floor(mesmeristLevel / 2))`.
 *   - Additional precision dice when triggered by the **Mesmerist**: `+1d6` per 3 levels (no min 1d6; 0d6 at L1-2).
 */
export function evaluateMesmeristStare(input: MesmeristStareInput): MesmeristStareResult {
  const lvl = Math.max(0, toFiniteInt(input.mesmeristLevel, 0));
  if (lvl < 1) {
    return {
      hypnoticStareActive: false,
      willSavePenalty: 0,
      painfulStareAllowed: false,
      blockedReason: "invalid_mesmerist_level",
      flatBonusDamage: 0,
      bonusDamageDiceCount: 0,
      bonusDamageDieSides: 6,
      expectedPainfulStareDamage: 0,
      original_book_verified: false,
    };
  }

  const willSavePenalty = lvl >= 8 ? -3 : -2;

  if (!input.targetStaredAt) {
    return {
      hypnoticStareActive: false,
      willSavePenalty: 0,
      painfulStareAllowed: false,
      blockedReason: "target_not_under_hypnotic_stare",
      flatBonusDamage: 0,
      bonusDamageDiceCount: 0,
      bonusDamageDieSides: 6,
      expectedPainfulStareDamage: 0,
      original_book_verified: false,
    };
  }

  if (input.alreadyTriggeredThisRound) {
    return {
      hypnoticStareActive: true,
      willSavePenalty,
      painfulStareAllowed: false,
      blockedReason: "painful_stare_once_per_round_cap",
      flatBonusDamage: 0,
      bonusDamageDiceCount: 0,
      bonusDamageDieSides: 6,
      expectedPainfulStareDamage: 0,
      original_book_verified: false,
    };
  }

  const flatBonusDamage = Math.max(1, Math.floor(lvl / 2));
  const bonusDamageDiceCount = input.triggerSource === "mesmerist" ? Math.floor(lvl / 3) : 0;
  const expectedPainfulStareDamage = flatBonusDamage + bonusDamageDiceCount * 3.5;

  return {
    hypnoticStareActive: true,
    willSavePenalty,
    painfulStareAllowed: true,
    blockedReason: null,
    flatBonusDamage,
    bonusDamageDiceCount,
    bonusDamageDieSides: 6,
    expectedPainfulStareDamage,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  5. Medium Spirit Influence & NPC Takeover Lock (OA pp. 30-31)             */
/* -------------------------------------------------------------------------- */

export const MEDIUM_SPIRITS = [
  "archmage",
  "champion",
  "guardian",
  "hierophant",
  "marshal",
  "trickster",
] as const;

export type MediumSpiritLegend = (typeof MEDIUM_SPIRITS)[number];

export function normalizeMediumSpirit(raw: unknown): MediumSpiritLegend | null {
  const token = toSnakeToken(raw);
  if (!token) return null;
  return (MEDIUM_SPIRITS as readonly string[]).includes(token)
    ? (token as MediumSpiritLegend)
    : null;
}

export interface MediumSpiritInput {
  readonly mediumLevel: number;
  readonly spirit: string;
  readonly currentInfluence: number;
  readonly influenceDelta?: number;
}

export interface MediumSpiritResult {
  readonly legal: boolean;
  readonly violations: readonly string[];
  readonly spirit: MediumSpiritLegend | null;
  readonly influenceBefore: number;
  readonly influenceAfter: number;
  readonly spiritBonus: number;
  readonly spiritPenaltyActive: boolean;
  readonly spiritPenalty: number;
  readonly npcTakeoverLocked: boolean;
  readonly playerHasControl: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluate Medium spirit influence tracker, Spirit Bonus scaling, and NPC takeover lock.
 * - Spirit Bonus: `+1` (L1-3), `+2` (L4-7), `+3` (L8-11), `+4` (L12-15), `+5` (L16-19), `+6` (L20).
 * - Spirit Penalty (`-2`) activates at influence `>= 3`.
 * - NPC takeover lock engages strictly at influence `>= 6` (OA p. 31).
 */
export function evaluateMediumSpirit(input: MediumSpiritInput): MediumSpiritResult {
  const violations: string[] = [];
  const lvl = toFiniteInt(input.mediumLevel, 0);
  const spirit = normalizeMediumSpirit(input.spirit);

  if (lvl < 1 || lvl > 20) {
    violations.push(`invalid_medium_level:${lvl}`);
  }
  if (!spirit) {
    violations.push(`unknown_medium_spirit:${input.spirit}`);
  }

  const rawBefore = toFiniteInt(input.currentInfluence, 0);
  const delta = toFiniteInt(input.influenceDelta ?? 0, 0);
  if (rawBefore < 0) {
    violations.push(`negative_spirit_influence:${rawBefore}`);
  }
  const influenceBefore = Math.max(0, rawBefore);
  const rawAfter = influenceBefore + delta;
  if (rawAfter < 0) {
    violations.push(`influence_delta_below_zero:${rawAfter}`);
  }
  const influenceAfter = clamp(rawAfter, 0, 6);

  const spiritBonus = lvl >= 1 ? 1 + Math.floor(Math.min(20, lvl) / 4) : 0;
  const spiritPenaltyActive = influenceAfter >= 3;
  const spiritPenalty = spiritPenaltyActive ? -2 : 0;
  const npcTakeoverLocked = influenceAfter >= 6;

  return {
    legal: violations.length === 0,
    violations,
    spirit,
    influenceBefore,
    influenceAfter,
    spiritBonus,
    spiritPenaltyActive,
    spiritPenalty,
    npcTakeoverLocked,
    playerHasControl: !npcTakeoverLocked,
    original_book_verified: false,
  };
}
