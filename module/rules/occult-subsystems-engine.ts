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
  readonly fortificationChancePct: number;
  readonly statBonuses: readonly number[];
}

/**
 * OA p. 12: Elemental Overflow bonuses.
 * - L3+: Attack bonus = `min(totalBurn, floor(level / 3))`, damage bonus = `2 * attackBonus`,
 *   fortification chance (crit/sneak negation) = `min(100, 5 * totalBurn)`.
 * - Physical stat size bonuses:
 *   - L6+ & burn >= 3: `[2, 2]` (+2 to two physical stats)
 *   - L11+ & burn >= 5: `[4, 2, 2]` (+4/+2/+2 to three physical stats)
 *   - L16+ & burn >= 7: `[6, 4, 2]` (+6/+4/+2 to three physical stats)
 */
export function kineticistElementalOverflow(
  kineticistLevel: number,
  totalBurn: number,
): ElementalOverflowResult {
  const lvl = toFiniteInt(kineticistLevel, 0);
  const burn = toFiniteInt(totalBurn, 0);
  if (lvl < 3 || burn <= 0) {
    return {
      active: false,
      attackBonus: 0,
      damageBonus: 0,
      fortificationChancePct: 0,
      statBonuses: [],
    };
  }
  const attackBonus = Math.min(burn, Math.floor(lvl / 3));
  const damageBonus = 2 * attackBonus;
  const fortificationChancePct = Math.min(100, 5 * burn);
  let statBonuses: readonly number[] = [];
  if (lvl >= 16 && burn >= 7) {
    statBonuses = [6, 4, 2];
  } else if (lvl >= 11 && burn >= 5) {
    statBonuses = [4, 2, 2];
  } else if (lvl >= 6 && burn >= 3) {
    statBonuses = [2, 2];
  }
  return { active: true, attackBonus, damageBonus, fortificationChancePct, statBonuses };
}

export interface KineticistBlastInput {
  readonly kineticistLevel: number;
  /** Total character level for nonlethal burn damage (defaults to `kineticistLevel`). */
  readonly characterLevel?: number;
  readonly conMod: number;
  readonly currentHp: number;
  readonly currentBurn: number;
  /** Existing nonlethal damage already on the kineticist (including prior burn or combat nonlethal; CRB p. 190). */
  readonly existingNonlethal?: number;
  /** Active temporary HP on the kineticist (increases nonlethal KO threshold per CRB p. 190: `nl > currentHp + tempHp`). */
  readonly tempHp?: number;
  readonly rawInfusionBurn?: number;
  readonly rawMetakinesisBurn?: number;
  readonly isComposite?: boolean;
  readonly rawCompositeBurn?: number;
  readonly gatherMode?: string;
  readonly bothHandsFree?: boolean;
  readonly usedMoveActionThisTurn?: boolean;
  readonly internalBufferSpent?: number;
  /** OA p. 11: Creatures immune to nonlethal damage cannot accept burn (0-burn blasts remain legal). */
  readonly immuneNonlethal?: boolean;
  /** Active state lockouts: Kineticist wild talents are Spell-Like Abilities requiring concentration. */
  readonly inRage?: boolean;
  readonly inBloodrage?: boolean;
  readonly inInspiredRage?: boolean;
  readonly inAntimagicField?: boolean;
  readonly polymorphBlocksConcentration?: boolean;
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
  readonly overflowFortificationChancePct: number;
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
  } else if (input.inAntimagicField) {
    blockedReason = "antimagic_field_blocks_kinetic_blast";
  } else if (input.inRage) {
    blockedReason = "rage_blocks_kinetic_blast";
  } else if (input.inBloodrage) {
    blockedReason = "bloodrage_blocks_kinetic_blast";
  } else if (input.inInspiredRage) {
    blockedReason = "inspired_rage_blocks_kinetic_blast";
  } else if (input.polymorphBlocksConcentration) {
    blockedReason = "polymorph_blocks_kinetic_blast";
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
  } else if (bufSpent > 1) {
    // OA p. 11: Internal Buffer can spend at most 1 point per wild talent.
    if (blockedReason === null) {
      blockedReason = `internal_buffer_exceeds_per_talent_limit:${bufSpent}>1`;
    }
  } else {
    effectiveBuffer = bufSpent;
  }

  const netBurn = Math.max(0, infAfterSpec + rawMeta + compAfterSpec - gatherRed - effectiveBuffer);
  const prospectiveTotalBurn = currentBurn + netBurn;

  if (blockedReason === null) {
    if (input.immuneNonlethal && netBurn > 0) {
      blockedReason = "immune_nonlethal_cannot_accept_burn";
    } else if (netBurn > maxRound) {
      blockedReason = `exceeds_max_burn_per_round:${netBurn}>${maxRound}`;
    } else if (prospectiveTotalBurn > maxDay) {
      blockedReason = `exceeds_daily_burn_cap:${prospectiveTotalBurn}>${maxDay}`;
    }
  }

  const existingBurnNonlethal = charLvl > 0 ? currentBurn * charLvl : 0;
  const existingTotalNonlethal = Math.max(
    existingBurnNonlethal,
    toFiniteInt(input.existingNonlethal ?? existingBurnNonlethal, existingBurnNonlethal),
  );
  const preExistingNonBurnNonlethal = Math.max(0, existingTotalNonlethal - existingBurnNonlethal);
  const tempHp = Math.max(0, toFiniteInt(input.tempHp ?? 0, 0));
  const effectiveHpForKo = currentHp + tempHp;

  const prospectiveBurnNonlethal = charLvl > 0 ? prospectiveTotalBurn * charLvl : 0;
  const prospectiveTotalNonlethal = preExistingNonBurnNonlethal + prospectiveBurnNonlethal;
  // CRB p. 190-191 & Tier5Unified.lean:99: strictly `nl_total > currentHp + tempHp` knocks unconscious;
  // `nl_total === currentHp + tempHp` is staggered & legal!
  const prospectiveUnconscious = prospectiveTotalNonlethal > effectiveHpForKo;
  if (blockedReason === null && prospectiveUnconscious) {
    blockedReason = `burn_nonlethal_ko:${prospectiveTotalNonlethal}>${effectiveHpForKo}`;
  }

  const canUseBlast = blockedReason === null;
  const totalBurnAfter = canUseBlast ? prospectiveTotalBurn : currentBurn;
  const nonlethalDamage = charLvl > 0 ? totalBurnAfter * charLvl : 0;
  const totalNonlethalAfter = preExistingNonBurnNonlethal + nonlethalDamage;
  const isUnconscious = canUseBlast ? totalNonlethalAfter > effectiveHpForKo : prospectiveUnconscious;
  const isStaggered = !isUnconscious && totalNonlethalAfter === effectiveHpForKo && effectiveHpForKo > 0;
  const elementalOverflow = kineticistElementalOverflow(kinLvl, totalBurnAfter);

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
    overflowFortificationChancePct: elementalOverflow.fortificationChancePct,
    elementalOverflow,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  2. Psychic Spellcasting, Phrenic Pool & Phrenic Amplifications (OA 62-146)*/
/* -------------------------------------------------------------------------- */

/**
 * OA p. 144 & CRB p. 566: Non-harmless fear and negative emotion conditions
 * that block Psychic emotion components. Excludes `"confused"` (compulsion)
 * and non-spell Barbarian `"rage"`.
 */
export const EMOTION_BLOCKING_CONDITIONS: ReadonlySet<string> = new Set([
  "shaken",
  "frightened",
  "panicked",
  "cowering",
  "fear",
  "crushing_despair",
  "emotion_negative",
  "morale_negative",
]);

export interface PhrenicAmplificationSpec {
  readonly id: string;
  readonly name: string;
  readonly minPoints: number;
  readonly maxPoints: number;
  readonly major: boolean;
  readonly citation: string;
}

export const PHRENIC_AMPLIFICATIONS: Readonly<Record<string, PhrenicAmplificationSpec>> =
  Object.freeze({
    defensive_prognostication: Object.freeze({
      id: "defensive_prognostication",
      name: "Defensive Prognostication",
      minPoints: 1,
      maxPoints: 2,
      major: false,
      citation: "OA p. 62",
    }),
    focused_force: Object.freeze({
      id: "focused_force",
      name: "Focused Force",
      minPoints: 1,
      maxPoints: 1,
      major: false,
      citation: "OA p. 62",
    }),
    intense_focus: Object.freeze({
      id: "intense_focus",
      name: "Intense Focus",
      minPoints: 1,
      maxPoints: 2,
      major: false,
      citation: "OA p. 62",
    }),
    mind_over_matter: Object.freeze({
      id: "mind_over_matter",
      name: "Mind over Matter",
      minPoints: 1,
      maxPoints: 1,
      major: false,
      citation: "OA p. 63",
    }),
    ongoing_defense: Object.freeze({
      id: "ongoing_defense",
      name: "Ongoing Defense",
      minPoints: 1,
      maxPoints: 1,
      major: false,
      citation: "OA p. 63",
    }),
    overpowering_mind: Object.freeze({
      id: "overpowering_mind",
      name: "Overpowering Mind",
      minPoints: 2,
      maxPoints: 2,
      major: false,
      citation: "OA p. 63",
    }),
    relentless_casting: Object.freeze({
      id: "relentless_casting",
      name: "Relentless Casting",
      minPoints: 1,
      maxPoints: 1,
      major: false,
      citation: "OA p. 63",
    }),
    underhanded_casting: Object.freeze({
      id: "underhanded_casting",
      name: "Underhanded Casting",
      minPoints: 1,
      maxPoints: 1,
      major: false,
      citation: "OA p. 63",
    }),
    will_of_the_dead: Object.freeze({
      id: "will_of_the_dead",
      name: "Will of the Dead",
      minPoints: 2,
      maxPoints: 2,
      major: false,
      citation: "OA p. 63",
    }),
    dispelling_pulse: Object.freeze({
      id: "dispelling_pulse",
      name: "Dispelling Pulse",
      minPoints: 2,
      maxPoints: 2,
      major: true,
      citation: "OA p. 64",
    }),
    mimic_metamagic: Object.freeze({
      id: "mimic_metamagic",
      name: "Mimic Metamagic",
      minPoints: 1,
      maxPoints: 6,
      major: true,
      citation: "OA p. 64",
    }),
    space_rending_spell: Object.freeze({
      id: "space_rending_spell",
      name: "Space-Rending Spell",
      minPoints: 2,
      maxPoints: 2,
      major: true,
      citation: "OA p. 64",
    }),
    synaptic_shock: Object.freeze({
      id: "synaptic_shock",
      name: "Synaptic Shock",
      minPoints: 2,
      maxPoints: 2,
      major: true,
      citation: "OA p. 65",
    }),
    turning_shield: Object.freeze({
      id: "turning_shield",
      name: "Turning Shield",
      minPoints: 2,
      maxPoints: 2,
      major: true,
      citation: "OA p. 65",
    }),
  });

export function normalizePhrenicAmplification(raw: unknown): PhrenicAmplificationSpec | null {
  const token = toSnakeToken(raw);
  if (!token) return null;
  return Object.prototype.hasOwnProperty.call(PHRENIC_AMPLIFICATIONS, token)
    ? (PHRENIC_AMPLIFICATIONS[token] ?? null)
    : null;
}

export type PsychicConditionEntry =
  | string
  | {
    readonly name: string;
    readonly descriptors?: readonly string[];
    readonly harmless?: boolean;
  };

export interface PhrenicAmplificationRequest {
  readonly id: string;
  readonly points?: number;
}

export type PsychicDisciplineAbility = "wis" | "cha";

export interface PsychicCastInput {
  readonly psychicLevel?: number;
  readonly spellLevel: number;
  readonly casterLevel: number;
  readonly castingStatMod: number;
  readonly centered?: boolean;
  /** OA p. 144: Centering requires an available move action (defaults to `true`). */
  readonly moveActionAvailable?: boolean;
  readonly hasThoughtComponent?: boolean;
  readonly hasEmotionComponent?: boolean;
  /** OA p. 128: Logical Spell removes **emotion** components (does NOT waive Thought +10 DC). */
  readonly hasLogicalSpell?: boolean;
  /** OA p. 128: Intuitive Spell removes **thought** components (waives Thought +10 DC). */
  readonly hasIntuitiveSpell?: boolean;
  readonly hasEmotionImmunity?: boolean;
  /** OA p. 144: Harmless emotion effects do not block psychic emotion components. */
  readonly emotionEffectHarmless?: boolean;
  readonly harmlessConditions?: readonly string[];
  readonly activeConditions?: readonly PsychicConditionEntry[];
  readonly castDefensively?: boolean;
  readonly grappled?: boolean;
  readonly grapplerCmd?: number;
  readonly disruptionDcOverride?: number;
  readonly extraConcentrationBonus?: number;
  readonly inSilence?: boolean;
  readonly armorAsfPct?: number;
  /** Optional Phrenic Pool & Amplification checks (OA pp. 62-65). */
  readonly disciplineAbility?: PsychicDisciplineAbility;
  readonly wisMod?: number;
  readonly chaMod?: number;
  readonly priorPhrenicSpent?: number;
  readonly phrenicPointsToSpend?: number;
  /** OA p. 62: Phrenic Amplifications apply to psychic spells only (defaults to `true`). */
  readonly isPsychicSpell?: boolean;
  readonly phrenicAmplifications?: readonly PhrenicAmplificationRequest[];
  /** OA p. 64: Dual Amplification (Psychic L11+) permits up to 2 amplifications per spell. */
  readonly hasDualAmplification?: boolean;
  /** Active state lockouts: Rage / Bloodrage (without Bloodcasting) / Inspired Rage / AMF / Polymorph. */
  readonly inRage?: boolean;
  readonly inBloodrage?: boolean;
  readonly hasBloodcasting?: boolean;
  readonly inInspiredRage?: boolean;
  readonly inAntimagicField?: boolean;
  readonly polymorphBlocksCasting?: boolean;
}

export interface PsychicCastResult {
  readonly canCast: boolean;
  readonly blockedReason: string | null;
  readonly ignoresAsf: true;
  readonly ignoresSilence: true;
  readonly effectiveAsfPct: 0;
  readonly hasLogicalSpell: boolean;
  readonly hasIntuitiveSpell: boolean;
  readonly thoughtDcPenalty: number;
  readonly concentrationCheckNeeded: boolean;
  readonly concentrationDc: number;
  readonly concentrationBonus: number;
  readonly concentrationPassProb: number;
  readonly moveActionConsumed: boolean;
  readonly centeringBlockedNoMoveAction: boolean;
  readonly maxPhrenicPool: number | null;
  readonly phrenicRemainingAfter: number | null;
  readonly appliedAmplifications: readonly string[];
  readonly amplificationCostTotal: number;
  readonly blockingEmotionConditions: readonly string[];
  readonly original_book_verified: false;
}

/**
 * Evaluate Psychic spellcasting (OA pp. 62-65, 128, 144-146):
 * - Always ignores Arcane Spell Failure and `Silence`.
 * - `Logical Spell` removes **emotion** components (permits casting while frightened/shaken/cowering).
 * - `Intuitive Spell` removes **thought** components (waives `+10` Thought Concentration DC).
 * - Centering requires an available move action (`moveActionAvailable !== false`).
 * - Emotion component blocked strictly by non-harmless fear/negative emotion effects
 *   (including `cowering`, excluding `confused` and non-spell Barbarian `rage`).
 * - Phrenic Pool = `max(0, floor(level / 2) + disciplineMod)` (OA p. 62: no min-1 floor).
 * - Phrenic Amplifications enforce psychic-spell-only, max 1/spell (2 with Dual Amplification at L11+),
 *   major amplification L11+ gate, and exact pool conservation.
 */
export function evaluatePsychicCast(input: PsychicCastInput): PsychicCastResult {
  const spellLvl = Math.max(0, toFiniteInt(input.spellLevel, 0));
  const cl = Math.max(0, toFiniteInt(input.casterLevel, 0));
  const psyLvl = Math.max(0, toFiniteInt(input.psychicLevel ?? cl, cl));
  const statMod = toFiniteInt(input.castingStatMod, 0);
  const extraConc = toFiniteInt(input.extraConcentrationBonus ?? 0, 0);
  const hasThought = input.hasThoughtComponent ?? true;
  const hasEmotion = input.hasEmotionComponent ?? true;
  const centeredRequested = Boolean(input.centered);
  const moveActionAvailable = input.moveActionAvailable ?? true;
  const centeredEffective = centeredRequested && moveActionAvailable;
  const centeringBlockedNoMoveAction = centeredRequested && !moveActionAvailable;
  const hasLogicalSpell = Boolean(input.hasLogicalSpell);
  const hasIntuitiveSpell = Boolean(input.hasIntuitiveSpell);
  const hasEmotionImmunity = Boolean(input.hasEmotionImmunity);
  const emotionEffectHarmless = Boolean(input.emotionEffectHarmless);

  const harmlessSet = new Set<string>();
  for (const h of input.harmlessConditions ?? []) {
    const tok = toSnakeToken(h);
    if (tok) harmlessSet.add(tok);
  }

  const blockingEmotionConditions: string[] = [];
  for (const cond of input.activeConditions ?? []) {
    if (typeof cond === "string") {
      if (cond.toLowerCase().includes("harmless")) continue;
      const token = toSnakeToken(cond);
      if (!token || harmlessSet.has(token)) continue;
      if (EMOTION_BLOCKING_CONDITIONS.has(token) && !blockingEmotionConditions.includes(token)) {
        blockingEmotionConditions.push(token);
      }
    } else if (cond && typeof cond === "object") {
      if (cond.harmless === true) continue;
      const rawName = String(cond.name ?? "");
      if (rawName.toLowerCase().includes("harmless")) continue;
      const token = toSnakeToken(rawName);
      if (token && harmlessSet.has(token)) continue;
      const descriptors = (cond.descriptors ?? []).map((d) => String(d).trim().toLowerCase());
      const hasEmotionOrFearDescriptor =
        descriptors.includes("emotion") || descriptors.includes("fear");
      const matchesCondition = Boolean(token && EMOTION_BLOCKING_CONDITIONS.has(token));
      if (hasEmotionOrFearDescriptor || matchesCondition) {
        const label = token ?? "emotion_effect";
        if (!blockingEmotionConditions.includes(label)) {
          blockingEmotionConditions.push(label);
        }
      }
    }
  }
  blockingEmotionConditions.sort();

  // OA p. 128: Intuitive Spell removes thought components (+10 DC waived); Logical Spell removes emotion components.
  const effectiveHasThought = hasThought && !hasIntuitiveSpell;
  const effectiveHasEmotion = hasEmotion && !hasLogicalSpell;
  const thoughtDcPenalty = effectiveHasThought && !centeredEffective ? 10 : 0;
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
  if (input.inAntimagicField) {
    blockedReason = "antimagic_field_blocks_spellcasting";
  } else if (input.inRage) {
    blockedReason = "rage_blocks_spellcasting";
  } else if (input.inBloodrage && !input.hasBloodcasting) {
    blockedReason = "bloodrage_blocks_spellcasting";
  } else if (input.inInspiredRage) {
    blockedReason = "inspired_rage_blocks_spellcasting";
  } else if (input.polymorphBlocksCasting) {
    blockedReason = "polymorph_blocks_spellcasting";
  } else if (
    effectiveHasEmotion
    && blockingEmotionConditions.length > 0
    && !hasEmotionImmunity
    && !emotionEffectHarmless
  ) {
    blockedReason = `emotion_component_blocked:${blockingEmotionConditions.join(",")}`;
  }

  // Validate Phrenic Amplifications (OA pp. 62-65)
  const requestedAmps = input.phrenicAmplifications ?? [];
  const appliedAmplifications: string[] = [];
  let amplificationCostTotal = 0;
  if (requestedAmps.length > 0) {
    if (input.isPsychicSpell === false) {
      if (blockedReason === null) blockedReason = "phrenic_amplification_requires_psychic_spell";
    }
    const maxAmps = input.hasDualAmplification && psyLvl >= 11 ? 2 : 1;
    if (requestedAmps.length > maxAmps) {
      if (blockedReason === null) {
        blockedReason = `phrenic_amplification_limit_exceeded:${requestedAmps.length}>${maxAmps}`;
      }
    }
    const seenAmpIds = new Set<string>();
    for (const req of requestedAmps) {
      const spec = normalizePhrenicAmplification(req.id);
      if (!spec) {
        if (blockedReason === null) blockedReason = `unknown_phrenic_amplification:${String(req.id)}`;
        continue;
      }
      if (seenAmpIds.has(spec.id)) {
        if (blockedReason === null) blockedReason = `duplicate_phrenic_amplification:${spec.id}`;
        continue;
      }
      seenAmpIds.add(spec.id);
      if (spec.major && psyLvl < 11) {
        if (blockedReason === null) {
          blockedReason = `major_phrenic_amplification_requires_level_11:${spec.id}`;
        }
        continue;
      }
      const pts = req.points !== undefined ? toFiniteInt(req.points, spec.minPoints) : spec.minPoints;
      if (pts < spec.minPoints || pts > spec.maxPoints) {
        if (blockedReason === null) {
          blockedReason = `invalid_phrenic_amplification_cost:${spec.id}:${pts}`;
        }
        continue;
      }
      appliedAmplifications.push(spec.id);
      amplificationCostTotal += pts;
    }
  }

  let maxPhrenicPool: number | null = null;
  let phrenicRemainingAfter: number | null = null;
  if (input.disciplineAbility !== undefined) {
    const discMod =
      input.disciplineAbility === "wis"
        ? toFiniteInt(input.wisMod ?? statMod, 0)
        : input.disciplineAbility === "cha"
          ? toFiniteInt(input.chaMod ?? statMod, 0)
          : NaN;
    if (!Number.isFinite(discMod)) {
      if (blockedReason === null) blockedReason = "invalid_psychic_discipline_ability";
    } else {
      // OA p. 62: Phrenic Pool = floor(psychicLevel / 2) + Wis/Cha mod, minimum 0 (no min-1 floor).
      maxPhrenicPool = psyLvl < 1 ? 0 : Math.max(0, Math.floor(psyLvl / 2) + discMod);
      const prior = toFiniteInt(input.priorPhrenicSpent ?? 0, 0);
      const rawSpend =
        input.phrenicPointsToSpend !== undefined
          ? toFiniteInt(input.phrenicPointsToSpend, 0)
          : amplificationCostTotal;
      if (prior < 0 || rawSpend < 0) {
        if (blockedReason === null) blockedReason = "negative_phrenic_points";
        phrenicRemainingAfter = Math.max(0, maxPhrenicPool - Math.max(0, prior));
      } else if (amplificationCostTotal > 0 && rawSpend < amplificationCostTotal) {
        if (blockedReason === null) {
          blockedReason = `phrenic_amplification_insufficient_points:${rawSpend}<${amplificationCostTotal}`;
        }
        phrenicRemainingAfter = Math.max(0, maxPhrenicPool - prior);
      } else if (prior + rawSpend > maxPhrenicPool) {
        if (blockedReason === null) {
          blockedReason = `phrenic_pool_exceeded:${prior + rawSpend}>${maxPhrenicPool}`;
        }
        phrenicRemainingAfter = Math.max(0, maxPhrenicPool - prior);
      } else {
        phrenicRemainingAfter = maxPhrenicPool - prior - rawSpend;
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
    hasLogicalSpell,
    hasIntuitiveSpell,
    thoughtDcPenalty,
    concentrationCheckNeeded: canCast && concNeeded,
    concentrationDc: concDc,
    concentrationBonus: concBonus,
    concentrationPassProb: passProb,
    moveActionConsumed: centeredEffective,
    centeringBlockedNoMoveAction,
    maxPhrenicPool,
    phrenicRemainingAfter,
    appliedAmplifications: canCast ? appliedAmplifications : [],
    amplificationCostTotal: canCast ? amplificationCostTotal : 0,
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

/**
 * OA p. 47 Table 1-8: Maximum implement schools known by Occultist level.
 * L0: 0, L1: 2, L2-5: 3, L6-9: 4, L10-13: 5, L14-17: 6, L18-20: 7.
 */
export function occultistMaxImplementSchools(occultistLevel: number): number {
  const lvl = toFiniteInt(occultistLevel, 0);
  if (lvl < 1) return 0;
  if (lvl === 1) return 2;
  return Math.min(7, 3 + Math.floor((lvl - 2) / 4));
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
  /** Optional explicit list of implement schools learned by this Occultist. */
  readonly knownSchools?: readonly string[];
  /** Optional generic focus power cost requested (OA p. 47: costs 2x generic mental focus). */
  readonly genericFocusSpendRequested?: number;
}

export interface OccultistResonantSummary {
  readonly school: OccultistImplementSchool;
  readonly allocatedPoints: number;
  readonly resonantPowerName: string;
  readonly resonantBonus: number;
  readonly nextThresholdPoints: number | null;
  readonly effectScope: string;
  readonly activationAction: "passive" | "standard";
  readonly endsOnAttack: boolean;
  readonly sensoryUnlocks: readonly string[];
  readonly undeadSavePenalty: number;
}

export interface OccultistFocusResult {
  readonly legal: boolean;
  readonly violations: readonly string[];
  readonly totalFocusPool: number;
  readonly allocatedTotal: number;
  readonly remainingGenericFocus: number;
  readonly maxImplementSchools: number;
  readonly investedSchoolCount: number;
  readonly genericFocusCostMultiplier: 2;
  readonly genericFocusActualCost: number;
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
        effectScope: "resistance_bonus_all_saves",
        activationAction: "passive",
        endsOnAttack: false,
        sensoryUnlocks: [],
        undeadSavePenalty: 0,
      };
    }
    case "conjuration": {
      // Casting Focus (PZO1132 p. 51): +1 CL for conjuration rounds/level duration only per 2 pts (max level).
      const cap = lvl;
      const bonus = Math.min(cap, Math.floor(pts / 2));
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Casting Focus",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? (Math.floor(pts / 2) + 1) * 2 : null,
        effectScope: "conjuration_duration_cl_rounds_per_level_only",
        activationAction: "passive",
        endsOnAttack: false,
        sensoryUnlocks: [],
        undeadSavePenalty: 0,
      };
    }
    case "divination": {
      // Third Eye (PZO1132 p. 52): +1 insight Perception per 2 pts (max level) + sensory unlocks by level & focus.
      const cap = lvl;
      const bonus = Math.min(cap, Math.floor(pts / 2));
      const sensoryUnlocks: string[] = [];
      if (lvl >= 3 && pts >= 3) sensoryUnlocks.push("low_light_vision");
      if (lvl >= 5 && pts >= 6) sensoryUnlocks.push("darkvision_60ft");
      if (lvl >= 7 && pts >= 9) sensoryUnlocks.push("see_invisibility");
      if (lvl >= 13 && pts >= 12) sensoryUnlocks.push("blindsense_60ft");
      if (lvl >= 19 && pts >= 15) sensoryUnlocks.push("blindsight_30ft");
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Third Eye",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? (Math.floor(pts / 2) + 1) * 2 : null,
        effectScope: "insight_perception_and_senses",
        activationAction: "passive",
        endsOnAttack: false,
        sensoryUnlocks,
        undeadSavePenalty: 0,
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
        effectScope: "competence_bonus_cha_skills_and_checks",
        activationAction: "passive",
        endsOnAttack: false,
        sensoryUnlocks: [],
        undeadSavePenalty: 0,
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
        effectScope: "evocation_spell_damage",
        activationAction: "passive",
        endsOnAttack: false,
        sensoryUnlocks: [],
        undeadSavePenalty: 0,
      };
    }
    case "illusion": {
      // Distortion (PZO1132 p. 55): Standard action to gain 5% concealment/pt (max min(50%, 5% + 5%*floor(L/2))) until attack.
      const cap = Math.min(50, 5 + 5 * Math.floor(lvl / 2));
      const bonus = Math.min(cap, pts * 5);
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Distortion",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? pts + 1 : null,
        effectScope: bonus >= 50 ? "concealment_and_invisibility_until_attack" : "concealment_until_attack",
        activationAction: "standard",
        endsOnAttack: true,
        sensoryUnlocks: [],
        undeadSavePenalty: 0,
      };
    }
    case "necromancy": {
      // Necromantic Focus (PZO1132 p. 56): +2 controlled undead HD/pt (max 4*L) + -1 save penalty vs bearer's spells per 4 pts.
      const cap = 4 * lvl;
      const bonus = Math.min(cap, 2 * pts);
      const undeadSavePenalty = -Math.floor(pts / 4);
      return {
        school,
        allocatedPoints: pts,
        resonantPowerName: "Necromantic Focus",
        resonantBonus: bonus,
        nextThresholdPoints: bonus < cap ? pts + 1 : null,
        effectScope: "undead_hd_and_save_penalty",
        activationAction: "passive",
        endsOnAttack: false,
        sensoryUnlocks: [],
        undeadSavePenalty,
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
        effectScope: "enhancement_bonus_physical_ability",
        activationAction: "passive",
        endsOnAttack: false,
        sensoryUnlocks: [],
        undeadSavePenalty: 0,
      };
    }
  }
}

/**
 * Allocate Occultist Mental Focus across implement schools with strict pool conservation,
 * OA p. 47 implement-school caps, occultistLevel >= 1 gating, and generic-focus 2x cost.
 */
export function allocateOccultistFocus(input: OccultistFocusInput): OccultistFocusResult {
  const violations: string[] = [];
  const lvl = Math.max(0, toFiniteInt(input.occultistLevel, 0));
  const intMod = toFiniteInt(input.intMod, 0);
  const bonusFocus = Math.max(0, toFiniteInt(input.bonusFocus ?? 0, 0));
  // OA p. 47: Requires Occultist level >= 1 for any mental focus pool.
  const totalFocusPool = lvl < 1 ? 0 : Math.max(0, lvl + intMod + bonusFocus);
  const maxImplementSchools = occultistMaxImplementSchools(lvl);

  let knownSet: Set<OccultistImplementSchool> | null = null;
  if (input.knownSchools !== undefined) {
    knownSet = new Set<OccultistImplementSchool>();
    for (const raw of input.knownSchools) {
      const s = normalizeImplementSchool(raw);
      if (!s) {
        violations.push(`unknown_implement_school:${raw}`);
        continue;
      }
      if (knownSet.has(s)) {
        violations.push(`duplicate_known_implement_school:${s}`);
        continue;
      }
      knownSet.add(s);
    }
    if (knownSet.size > maxImplementSchools) {
      violations.push(`implement_schools_exceed_cap:${knownSet.size}>${maxImplementSchools}`);
    }
  }

  const seenSchools = new Set<OccultistImplementSchool>();
  const resonantPowers: OccultistResonantSummary[] = [];
  let allocatedTotal = 0;
  let investedSchoolCount = 0;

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
    if (pts > 0) {
      investedSchoolCount += 1;
      if (knownSet !== null && !knownSet.has(school)) {
        violations.push(`unowned_implement_school:${school}`);
      }
    }
    allocatedTotal += pts;
    resonantPowers.push(computeResonantPower(school, lvl < 1 ? 0 : pts, lvl));
  }

  if (lvl < 1 && allocatedTotal > 0) {
    violations.push(`invalid_occultist_level:${lvl}`);
  }
  if (investedSchoolCount > maxImplementSchools) {
    violations.push(`implement_schools_exceed_cap:${investedSchoolCount}>${maxImplementSchools}`);
  }
  if (allocatedTotal > totalFocusPool) {
    violations.push(`mental_focus_exceeds_pool:${allocatedTotal}>${totalFocusPool}`);
  }

  const remainingGenericFocus = Math.max(0, totalFocusPool - allocatedTotal);
  const genericReq = Math.max(0, toFiniteInt(input.genericFocusSpendRequested ?? 0, 0));
  const genericFocusActualCost = genericReq * 2;
  if (genericReq > 0 && genericFocusActualCost > remainingGenericFocus) {
    violations.push(
      `generic_focus_insufficient:${genericFocusActualCost}>${remainingGenericFocus}`,
    );
  }

  return {
    legal: violations.length === 0,
    violations,
    totalFocusPool,
    allocatedTotal,
    remainingGenericFocus: Math.max(0, remainingGenericFocus - (genericFocusActualCost <= remainingGenericFocus ? genericFocusActualCost : 0)),
    maxImplementSchools,
    investedSchoolCount,
    genericFocusCostMultiplier: 2,
    genericFocusActualCost,
    resonantPowers,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  4. Mesmerist Hypnotic Stare & Painful Stare (OA pp. 39-43)                */
/* -------------------------------------------------------------------------- */

export const MESMERIST_STARE_MAX_RANGE_FT = 30 as const;

export interface MesmeristStareInput {
  readonly mesmeristLevel: number;
  readonly targetStaredAt: boolean;
  readonly triggerSource: "ally" | "mesmerist";
  readonly alreadyTriggeredThisRound?: boolean;
  /** OA p. 39: Hypnotic Stare requires target within 30 feet. */
  readonly rangeFt?: number;
  /** OA p. 42: Painful Stare is precision damage (blocked by precision immunity). */
  readonly targetImmunePrecision?: boolean;
  /** OA p. 39: Hypnotic Stare is mind-affecting (blocked unless Psychic Inception). */
  readonly targetImmuneMindAffecting?: boolean;
  /** OA p. 43: Psychic Inception Bold Stare bypasses mind-affecting/mindless immunity. */
  readonly hasPsychicInception?: boolean;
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
  readonly isPrecision: true;
  readonly multiplyOnCrit: false;
  readonly isMindAffecting: true;
  readonly maxRangeFt: 30;
  readonly psychicInceptionActive: boolean;
  readonly mindAffectingEffectChancePct: number;
  readonly original_book_verified: false;
}

/**
 * Evaluate Mesmerist Hypnotic Stare & Painful Stare (OA pp. 39-43).
 * - Hypnotic Stare applies `-2` Will (`-3` at Mesmerist L8+), 30-ft range, mind-affecting
 *   (requires `Psychic Inception` against mindless or mind-affecting-immune targets).
 * - Painful Stare triggers at most ONCE per round, is precision damage (`isPrecision: true`,
 *   `multiplyOnCrit: false`, blocked by `targetImmunePrecision`):
 *   - Base flat bonus (any trigger): `max(1, floor(mesmeristLevel / 2))`.
 *   - Additional precision dice when triggered by the **Mesmerist**: `+1d6` per 3 levels (0d6 at L1-2).
 */
export function evaluateMesmeristStare(input: MesmeristStareInput): MesmeristStareResult {
  const lvl = Math.max(0, toFiniteInt(input.mesmeristLevel, 0));
  const hasPsychicInception = Boolean(input.hasPsychicInception);
  const immuneMindAffecting = Boolean(input.targetImmuneMindAffecting);
  const psychicInceptionActive = immuneMindAffecting && hasPsychicInception;
  const mindAffectingEffectChancePct = immuneMindAffecting
    ? (hasPsychicInception ? 50 : 0)
    : 100;

  const baseMeta = {
    isPrecision: true as const,
    multiplyOnCrit: false as const,
    isMindAffecting: true as const,
    maxRangeFt: MESMERIST_STARE_MAX_RANGE_FT,
    psychicInceptionActive,
    mindAffectingEffectChancePct,
    original_book_verified: false as const,
  };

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
      ...baseMeta,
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
      ...baseMeta,
    };
  }

  if (input.rangeFt !== undefined && Number.isFinite(input.rangeFt) && input.rangeFt > MESMERIST_STARE_MAX_RANGE_FT) {
    return {
      hypnoticStareActive: false,
      willSavePenalty: 0,
      painfulStareAllowed: false,
      blockedReason: `target_out_of_hypnotic_stare_range:${Math.trunc(input.rangeFt)}>${MESMERIST_STARE_MAX_RANGE_FT}`,
      flatBonusDamage: 0,
      bonusDamageDiceCount: 0,
      bonusDamageDieSides: 6,
      expectedPainfulStareDamage: 0,
      ...baseMeta,
    };
  }

  if (immuneMindAffecting && !hasPsychicInception) {
    return {
      hypnoticStareActive: false,
      willSavePenalty: 0,
      painfulStareAllowed: false,
      blockedReason: "target_immune_mind_affecting",
      flatBonusDamage: 0,
      bonusDamageDiceCount: 0,
      bonusDamageDieSides: 6,
      expectedPainfulStareDamage: 0,
      ...baseMeta,
    };
  }

  if (input.targetImmunePrecision) {
    return {
      hypnoticStareActive: true,
      willSavePenalty,
      painfulStareAllowed: false,
      blockedReason: "target_immune_precision",
      flatBonusDamage: 0,
      bonusDamageDiceCount: 0,
      bonusDamageDieSides: 6,
      expectedPainfulStareDamage: 0,
      ...baseMeta,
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
      ...baseMeta,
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
    ...baseMeta,
  };
}

/* -------------------------------------------------------------------------- */
/*  5. Medium Spirit Influence & NPC Takeover Lock (OA pp. 30-35)             */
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

export interface MediumSpiritPenaltyMeta {
  readonly numericPenaltyTargets: readonly string[];
  readonly nonNumericPenalty: string | null;
  readonly citation: string;
}

export const MEDIUM_SPIRIT_PENALTIES: Readonly<Record<MediumSpiritLegend, MediumSpiritPenaltyMeta>> =
  Object.freeze({
    archmage: Object.freeze({
      numericPenaltyTargets: Object.freeze([
        "strength_checks",
        "strength_skills",
        "non_spell_attack_rolls",
        "non_spell_damage_rolls",
      ]),
      nonNumericPenalty: null,
      citation: "OA p. 32",
    }),
    champion: Object.freeze({
      numericPenaltyTargets: Object.freeze([
        "intelligence_checks",
        "intelligence_skills",
        "concentration_checks",
      ]),
      nonNumericPenalty: null,
      citation: "OA p. 32",
    }),
    guardian: Object.freeze({
      numericPenaltyTargets: Object.freeze(["initiative", "reflex_saves"]),
      nonNumericPenalty: "Compelled to defend allies and avoid reckless offense.",
      citation: "OA p. 33",
    }),
    hierophant: Object.freeze({
      numericPenaltyTargets: Object.freeze(["bluff", "disguise", "sleight_of_hand", "stealth"]),
      nonNumericPenalty: "Compelled to uphold the spirit's divine/ethical strictures.",
      citation: "OA p. 34",
    }),
    marshal: Object.freeze({
      numericPenaltyTargets: Object.freeze(["initiative", "perception", "stealth"]),
      nonNumericPenalty: null,
      citation: "OA p. 34",
    }),
    trickster: Object.freeze({
      numericPenaltyTargets: Object.freeze(["will_saves", "sense_motive"]),
      nonNumericPenalty: "Compelled toward deceit, subtlety, and self-interest.",
      citation: "OA p. 35",
    }),
  });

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
  /** Starting/current influence (defaults to `1` when channeled, `2` after taboo banishment, `0` when unchanneled). */
  readonly currentInfluence?: number;
  readonly influenceDelta?: number;
  /** True when a spirit is currently channeled (defaults to `true`, enforcing `1..5` influence range). */
  readonly isChanneled?: boolean;
  /** OA p. 31: Re-channeling after taboo banishment starts at `2` influence instead of `1`. */
  readonly afterTabooBanishment?: boolean;
}

export interface MediumSpiritResult {
  readonly legal: boolean;
  readonly violations: readonly string[];
  readonly spirit: MediumSpiritLegend | null;
  readonly influenceBefore: number;
  readonly influenceAfter: number;
  readonly minInfluence: number;
  readonly maxInfluence: 5;
  readonly spiritBonus: number;
  readonly spiritPenaltyActive: boolean;
  readonly spiritPenalty: number;
  readonly spiritPenaltyTargets: readonly string[];
  readonly spiritPenaltyNotes: string | null;
  readonly npcTakeoverLocked: boolean;
  readonly playerHasControl: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluate Medium spirit influence tracker, Spirit Bonus scaling, and NPC takeover lock (OA pp. 30-35).
 * - Seance starts at `1` influence (`2` after taboo banishment); clamped to `1..5` while channeled.
 * - Spirit Bonus: `+1` (L1-3), `+2` (L4-7), `+3` (L8-11), `+4` (L12-15), `+5` (L16-19), `+6` (L20).
 * - Influence Penalty activates at influence `>= 3` and equals `-spiritBonus` (with per-spirit targets/notes).
 * - NPC takeover lock engages strictly at influence `>= 5` (OA p. 31).
 */
export function evaluateMediumSpirit(input: MediumSpiritInput): MediumSpiritResult {
  const violations: string[] = [];
  const lvl = toFiniteInt(input.mediumLevel, 0);
  const spirit = normalizeMediumSpirit(input.spirit);
  const isChanneled = input.isChanneled ?? true;
  const afterTabooBanishment = Boolean(input.afterTabooBanishment);
  const minInfluence = isChanneled ? (afterTabooBanishment ? 2 : 1) : 0;

  if (lvl < 1 || lvl > 20) {
    violations.push(`invalid_medium_level:${lvl}`);
  }
  if (!spirit) {
    violations.push(`unknown_medium_spirit:${input.spirit}`);
  }

  const rawBefore =
    input.currentInfluence !== undefined
      ? toFiniteInt(input.currentInfluence, minInfluence)
      : minInfluence;
  const delta = toFiniteInt(input.influenceDelta ?? 0, 0);
  if (rawBefore < 0) {
    violations.push(`negative_spirit_influence:${rawBefore}`);
  }
  const influenceBefore = clamp(Math.max(0, rawBefore), minInfluence, 5);
  const rawAfter = influenceBefore + delta;
  if (rawAfter < 0) {
    violations.push(`influence_delta_below_zero:${rawAfter}`);
  }
  const influenceAfter = clamp(rawAfter, minInfluence, 5);

  const spiritBonus = lvl >= 1 ? 1 + Math.floor(Math.min(20, lvl) / 4) : 0;
  const spiritPenaltyActive = influenceAfter >= 3;
  const spiritPenalty = spiritPenaltyActive ? -spiritBonus : 0;
  const penaltyMeta = spirit ? MEDIUM_SPIRIT_PENALTIES[spirit] : null;
  const npcTakeoverLocked = influenceAfter >= 5;

  return {
    legal: violations.length === 0,
    violations,
    spirit,
    influenceBefore,
    influenceAfter,
    minInfluence,
    maxInfluence: 5,
    spiritBonus,
    spiritPenaltyActive,
    spiritPenalty,
    spiritPenaltyTargets: spiritPenaltyActive && penaltyMeta ? penaltyMeta.numericPenaltyTargets : [],
    spiritPenaltyNotes: spiritPenaltyActive && penaltyMeta ? penaltyMeta.nonNumericPenalty : null,
    npcTakeoverLocked,
    playerHasControl: !npcTakeoverLocked,
    original_book_verified: false,
  };
}
