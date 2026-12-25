/**
 * Pure-TypeScript PF1e-Next Universal Monster Rules (UMRs) & Special Senses Engine
 * (Content Wave C5, Part 1).
 *
 * Zero Foundry VTT globals — executes strictly in the domain layer with
 * fail-closed normalizers and exact PF1e Bestiary formulas.
 *
 * Enforced PF1e RAW rules (original_book_verified: false):
 * - Regeneration & Fast Healing (Bestiary pp. 300, 303):
 *   - Suppression via `normalizeDamageTrait` only on hits dealing `> 0` damage.
 *   - Active regeneration heals on turn start and prevents HP death (`currentHp <= -conScore`).
 *   - Fast healing never resurrects dead creatures (`isDead || currentHp <= -conScore`).
 * - Swarm Traits (Bestiary p. 315):
 *   - Fine/Diminutive immune to weapon damage (`0x`); Tiny halves weapon damage (`0.5x`).
 *   - `+50%` damage from area effects and splash weapons (`1.5x`).
 *   - Single-target spell immunity (except mind-affecting against hive-mind/intelligent swarms),
 *     critical/flanking immunity, combat maneuver immunities, and Distraction Fort DC.
 * - Special Senses & Concealment/Flanking Bypass (Bestiary pp. 298–304):
 *   - Blindsight, Blindsense, Tremorsense (ground only), Lifesense (living/undead only),
 *     Scent (wind-adjusted range, 5-ft pinpoint), Darkvision, See in Darkness,
 *     Low-Light Vision, and All-Around Vision.
 * - Core Bestiary Combat UMRs (Bestiary pp. 298–306):
 *   - Grab, Constrict, Pounce, Rake, Rend, Trample, Swallow Whole, Breath Weapon,
 *     Frightful Presence, Gaze, Energy Drain, and Bleed (reusing `mergeBleedAmounts`).
 */

import { normalizeDamageTrait } from "../engine/resistance-dr";
import type { SizeKey } from "../engine/types";
import {
  getCreatureTypeImmunities,
  isConditionOrTraitImmune,
  mergeBleedAmounts,
  type PF1ConditionId,
} from "./conditions-next";

export const UMR_ORIGINAL_BOOK_VERIFIED = false as const;

/* -------------------------------------------------------------------------- */
/*  Shared Fail-Closed Helpers & Size Normalization                           */
/* -------------------------------------------------------------------------- */

function collapseToken(raw: string): string {
  return raw
    .trim()
    .replace(/['’]/g, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

function finiteInt(value: number | undefined, fallback: number, min = 0): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.floor(value));
}

function finiteSignedInt(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.floor(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export const SIZE_RANK_ORDER: Readonly<Record<SizeKey, number>> = Object.freeze({
  fine: 0,
  dim: 1,
  tiny: 2,
  sm: 3,
  med: 4,
  lg: 5,
  huge: 6,
  grg: 7,
  col: 8,
});

const SIZE_KEY_ALIASES: Readonly<Record<string, SizeKey>> = Object.freeze({
  fine: "fine",
  f: "fine",
  dim: "dim",
  diminutive: "dim",
  d: "dim",
  tiny: "tiny",
  t: "tiny",
  sm: "sm",
  small: "sm",
  s: "sm",
  med: "med",
  medium: "med",
  m: "med",
  lg: "lg",
  large: "lg",
  l: "lg",
  huge: "huge",
  h: "huge",
  grg: "grg",
  gargantuan: "grg",
  g: "grg",
  col: "col",
  colossal: "col",
  c: "col",
});

export function normalizeSizeKey(raw: string): SizeKey | null {
  if (typeof raw !== "string") return null;
  return SIZE_KEY_ALIASES[collapseToken(raw)] ?? null;
}

export function getSizeRank(size: string): number | null {
  const key = normalizeSizeKey(size);
  return key === null ? null : SIZE_RANK_ORDER[key];
}

/* -------------------------------------------------------------------------- */
/*  1. Regeneration & Fast Healing (Bestiary pp. 300, 303)                    */
/* -------------------------------------------------------------------------- */

export interface RegenerationDamagePart {
  readonly damageType: string;
  readonly amount: number;
  readonly traits?: readonly string[];
}

export interface RegenerationTickInput {
  readonly currentHp: number;
  readonly maxHp: number;
  readonly conScore: number;
  readonly regenerationAmount: number;
  readonly suppressedBy: readonly string[];
  readonly incomingDamageParts?: readonly RegenerationDamagePart[];
  readonly suppressedRoundsRemaining?: number;
  /** Optional current nonlethal damage (CRB p. 191, Bestiary p. 303: regeneration heals equal nonlethal). */
  readonly nonlethal?: number;
  /** Optional Kineticist Burn points (`burnPoints * characterLevel` nonlethal is unhealable until 8h rest, OA p. 10). */
  readonly burnPoints?: number;
  /** Character level used with `burnPoints` to derive unhealable Burn nonlethal floor. */
  readonly characterLevel?: number;
  /** Explicit unhealable nonlethal floor (e.g. Kineticist Burn). */
  readonly burnNonlethalFloor?: number;
  /**
   * When `true` (used by turn-start clock ticks such as `evaluateTurnStartUmrTicks`), newly
   * triggered suppression is consumed on THIS turn's tick so `suppressedRoundsAfter` is `0`
   * (strict 1-round suppression, Bestiary p. 303). When omitted/false (hit-time oracle check),
   * returns `1` round remaining for the upcoming turn.
   */
  readonly consumeCurrentTurnSuppression?: boolean;
}

export interface RegenerationTickResult {
  readonly suppressed: boolean;
  readonly suppressedRoundsAfter: number;
  readonly triggeredBy: readonly string[];
  readonly amountHealed: number;
  readonly hpAfter: number;
  readonly nonlethalHealed: number;
  readonly nonlethalAfter: number;
  readonly burnNonlethalFloor: number;
  /** Regeneration is an Extraordinary (Ex) ability — NEVER clears bleed (Bestiary p. 303, CRB p. 565). */
  readonly mundaneHealing: true;
  readonly clearsBleed: false;
  readonly canDieFromHpDamage: boolean;
  readonly isDead: boolean;
  readonly isUnconscious: boolean;
  readonly original_book_verified: false;
}

function resolveBurnNonlethalFloor(input: {
  readonly burnPoints?: number;
  readonly characterLevel?: number;
  readonly burnNonlethalFloor?: number;
}): number {
  const explicit = finiteInt(input.burnNonlethalFloor, 0, 0);
  const computed = input.burnPoints !== undefined && Number.isFinite(input.burnPoints) && input.burnPoints > 0
    ? finiteInt(input.burnPoints, 0, 0) * Math.max(1, finiteInt(input.characterLevel, 1, 1))
    : 0;
  return Math.max(explicit, computed);
}

/**
 * Evaluates a creature's turn-start Regeneration tick (Bestiary p. 303).
 *
 * - Normalizes `suppressedBy` and incoming damage/trait tags with `normalizeDamageTrait`.
 * - Only hits dealing `> 0` damage suppress regeneration for 1 round.
 * - While active (`!suppressed`), creature heals lethal HP up to `maxHp` AND equal nonlethal
 *   damage (strictly respecting any unhealable Kineticist Burn floor, OA p. 10), cannot die
 *   from HP damage, and flags `mundaneHealing: true` (`Ex`) so bleed is never cleared.
 * - While suppressed, heals `0` and dies when `currentHp <= -conScore`.
 */
export function evaluateRegenerationTick(
  input: RegenerationTickInput,
): RegenerationTickResult {
  const currentHp = finiteSignedInt(input.currentHp, 0);
  const maxHp = finiteInt(input.maxHp, 0, 0);
  const conScore = finiteInt(input.conScore, 10, 0);
  const regenAmount = finiteInt(input.regenerationAmount, 0, 0);
  const currentNonlethal = finiteInt(input.nonlethal, 0, 0);
  const burnNonlethalFloor = resolveBurnNonlethalFloor(input);
  const priorSuppressedRounds = finiteInt(input.suppressedRoundsRemaining, 0, 0);

  const suppressSet = new Set<string>();
  for (const raw of input.suppressedBy) {
    if (typeof raw !== "string") continue;
    const norm = normalizeDamageTrait(raw);
    if (norm.length > 0) {
      suppressSet.add(norm);
    }
  }

  const triggeredSet = new Set<string>();
  const triggeredBy: string[] = [];

  for (const part of input.incomingDamageParts ?? []) {
    if (!part || !isFiniteNumber(part.amount) || part.amount <= 0) {
      continue;
    }
    const candidates: string[] = [];
    if (typeof part.damageType === "string") {
      candidates.push(part.damageType);
    }
    for (const rawTrait of part.traits ?? []) {
      if (typeof rawTrait === "string") {
        candidates.push(rawTrait);
      }
    }
    for (const rawCandidate of candidates) {
      const norm = normalizeDamageTrait(rawCandidate);
      if (norm.length > 0 && suppressSet.has(norm) && !triggeredSet.has(norm)) {
        triggeredSet.add(norm);
        triggeredBy.push(norm);
      }
    }
  }

  const newlySuppressed = triggeredBy.length > 0;
  const suppressed = newlySuppressed || priorSuppressedRounds > 0;
  // Bestiary p. 303: Suppressing damage disables regeneration for 1 round only:
  // - At turn-start tick (`consumeCurrentTurnSuppression: true`), this tick consumes that 1 round (`0` remaining).
  // - At hit-time evaluation (default), queues `1` round for the creature's upcoming turn.
  const suppressedRoundsAfter = newlySuppressed
    ? (input.consumeCurrentTurnSuppression ? Math.max(0, priorSuppressedRounds - 1) : Math.max(1, priorSuppressedRounds - 1))
    : Math.max(0, priorSuppressedRounds - 1);

  if (suppressed || regenAmount <= 0) {
    return Object.freeze({
      suppressed,
      suppressedRoundsAfter,
      triggeredBy: Object.freeze(triggeredBy),
      amountHealed: 0,
      hpAfter: currentHp,
      nonlethalHealed: 0,
      nonlethalAfter: currentNonlethal,
      burnNonlethalFloor,
      mundaneHealing: true,
      clearsBleed: false,
      canDieFromHpDamage: true,
      isDead: currentHp <= -conScore,
      isUnconscious: currentHp < 0,
      original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const amountHealed = Math.min(regenAmount, Math.max(0, maxHp - currentHp));
  const hpAfter = currentHp + amountHealed;
  const effectiveFloor = Math.min(currentNonlethal, burnNonlethalFloor);
  const healableNonlethal = Math.max(0, currentNonlethal - effectiveFloor);
  const nonlethalHealed = Math.min(regenAmount, healableNonlethal);
  const nonlethalAfter = currentNonlethal - nonlethalHealed;

  return Object.freeze({
    suppressed: false,
    suppressedRoundsAfter: 0,
    triggeredBy: Object.freeze([]),
    amountHealed,
    hpAfter,
    nonlethalHealed,
    nonlethalAfter,
    burnNonlethalFloor,
    mundaneHealing: true,
    clearsBleed: false,
    canDieFromHpDamage: false,
    isDead: false,
    isUnconscious: hpAfter < 0,
    original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
  });
}

export interface FastHealingTickInput {
  readonly currentHp: number;
  readonly maxHp: number;
  readonly conScore: number;
  readonly fastHealingAmount: number;
  readonly isDead?: boolean;
  /** Optional current nonlethal damage (CRB p. 191: fast healing also heals equal nonlethal even at full HP). */
  readonly nonlethal?: number;
  /** Optional Kineticist Burn points (`burnPoints * characterLevel` nonlethal is unhealable until 8h rest, OA p. 10). */
  readonly burnPoints?: number;
  /** Character level used with `burnPoints` to derive unhealable Burn nonlethal floor. */
  readonly characterLevel?: number;
  /** Explicit unhealable nonlethal floor (e.g. Kineticist Burn). */
  readonly burnNonlethalFloor?: number;
}

export interface FastHealingTickResult {
  readonly amountHealed: number;
  readonly hpAfter: number;
  readonly nonlethalHealed: number;
  readonly nonlethalAfter: number;
  readonly burnNonlethalFloor: number;
  /** Fast Healing is an Extraordinary (Ex) ability — NEVER clears bleed (Bestiary p. 300, CRB p. 565). */
  readonly mundaneHealing: true;
  readonly clearsBleed: false;
  readonly isDead: boolean;
  readonly stoppedBecauseDead: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluates a creature's turn-start Fast Healing tick (Bestiary p. 300, CRB p. 191).
 *
 * Fast healing stops immediately when dead (`isDead || currentHp <= -conScore`)
 * and never resurrects a dead creature. While alive, heals lethal HP up to `maxHp`
 * AND removes an equal amount of nonlethal damage (even when `currentHp === maxHp`,
 * strictly respecting any unhealable Kineticist Burn floor, OA p. 10), and flags
 * `mundaneHealing: true` (`Ex`) so bleed is never cleared.
 */
export function evaluateFastHealingTick(
  input: FastHealingTickInput,
): FastHealingTickResult {
  const currentHp = finiteSignedInt(input.currentHp, 0);
  const maxHp = finiteInt(input.maxHp, 0, 0);
  const conScore = finiteInt(input.conScore, 10, 0);
  const fastHealingAmount = finiteInt(input.fastHealingAmount, 0, 0);
  const currentNonlethal = finiteInt(input.nonlethal, 0, 0);
  const burnNonlethalFloor = resolveBurnNonlethalFloor(input);
  const isDead = Boolean(input.isDead) || currentHp <= -conScore;

  if (isDead) {
    return Object.freeze({
      amountHealed: 0,
      hpAfter: currentHp,
      nonlethalHealed: 0,
      nonlethalAfter: currentNonlethal,
      burnNonlethalFloor,
      mundaneHealing: true,
      clearsBleed: false,
      isDead: true,
      stoppedBecauseDead: true,
      original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const amountHealed = Math.min(fastHealingAmount, Math.max(0, maxHp - currentHp));
  const hpAfter = currentHp + amountHealed;
  const effectiveFloor = Math.min(currentNonlethal, burnNonlethalFloor);
  const healableNonlethal = Math.max(0, currentNonlethal - effectiveFloor);
  const nonlethalHealed = Math.min(fastHealingAmount, healableNonlethal);
  const nonlethalAfter = currentNonlethal - nonlethalHealed;

  return Object.freeze({
    amountHealed,
    hpAfter,
    nonlethalHealed,
    nonlethalAfter,
    burnNonlethalFloor,
    mundaneHealing: true,
    clearsBleed: false,
    isDead: false,
    stoppedBecauseDead: false,
    original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  2. Swarm Traits (Bestiary p. 315)                                         */
/* -------------------------------------------------------------------------- */

export const SWARM_CONSTITUENT_SIZES = ["fine", "diminutive", "tiny"] as const;
export type SwarmConstituentSize = (typeof SWARM_CONSTITUENT_SIZES)[number];

export const SWARM_IMMUNE_COMBAT_MANEUVERS = Object.freeze([
  "trip",
  "bull-rush",
  "grapple",
  "disarm",
  "sunder",
  "overrun",
  "reposition",
  "drag",
] as const);

export type SwarmImmuneCombatManeuver = (typeof SWARM_IMMUNE_COMBAT_MANEUVERS)[number];

const SWARM_SIZE_ALIASES: Readonly<Record<string, SwarmConstituentSize>> = Object.freeze({
  fine: "fine",
  diminutive: "diminutive",
  dim: "diminutive",
  tiny: "tiny",
});

export function normalizeSwarmConstituentSize(raw: string): SwarmConstituentSize | null {
  if (typeof raw !== "string") return null;
  return SWARM_SIZE_ALIASES[collapseToken(raw)] ?? null;
}

export interface SwarmDefensesInput {
  readonly constituentSize: string;
  readonly isHiveMindOrIntelligent?: boolean;
}

export interface SwarmDefensesResult {
  readonly constituentSize: SwarmConstituentSize;
  /** Slashing/piercing weapon damage multiplier (`0` for Fine/Dim, `0.5` for Tiny). */
  readonly weaponDamageMultiplier: 0 | 0.5;
  /** Bludgeoning weapon damage multiplier (`0` for Fine/Dim, `1` for Tiny per Bestiary p. 315). */
  readonly bludgeoningWeaponDamageMultiplier: 0 | 1;
  readonly aoeDamageMultiplier: 1.5;
  readonly immuneToWeaponDamage: boolean;
  readonly immuneToSingleTargetSpells: true;
  readonly mindAffectingSingleTargetApplies: boolean;
  readonly immuneToCriticalAndFlanking: true;
  readonly immuneToCombatManeuvers: readonly SwarmImmuneCombatManeuver[];
  readonly original_book_verified: false;
}

/**
 * Evaluates Swarm defensive traits from constituent creature size (Bestiary p. 315).
 * Returns `null` on unknown constituent size (fail closed).
 */
export function evaluateSwarmDefenses(
  input: SwarmDefensesInput,
): SwarmDefensesResult | null {
  const constituentSize = normalizeSwarmConstituentSize(input.constituentSize);
  if (constituentSize === null) {
    return null;
  }

  const weaponDamageMultiplier: 0 | 0.5 = constituentSize === "tiny" ? 0.5 : 0;
  const bludgeoningWeaponDamageMultiplier: 0 | 1 = constituentSize === "tiny" ? 1 : 0;
  const mindAffectingSingleTargetApplies = Boolean(input.isHiveMindOrIntelligent);

  return Object.freeze({
    constituentSize,
    weaponDamageMultiplier,
    bludgeoningWeaponDamageMultiplier,
    aoeDamageMultiplier: 1.5,
    immuneToWeaponDamage: weaponDamageMultiplier === 0,
    immuneToSingleTargetSpells: true,
    mindAffectingSingleTargetApplies,
    immuneToCriticalAndFlanking: true,
    immuneToCombatManeuvers: SWARM_IMMUNE_COMBAT_MANEUVERS,
    original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
  });
}

/**
 * Returns the exact physical weapon damage multiplier against a swarm for a given physical type
 * (Bestiary p. 315: Tiny swarms take 100% bludgeoning, 50% slashing/piercing; Fine/Diminutive take 0%).
 */
export function getSwarmWeaponDamageMultiplier(
  defenses: SwarmDefensesResult,
  damageTypes: readonly string[] | string,
): 0 | 0.5 | 1 {
  if (defenses.constituentSize !== "tiny") return 0;
  const list = Array.isArray(damageTypes) ? damageTypes : [damageTypes];
  for (const raw of list) {
    const norm = normalizeDamageTrait(raw);
    if (norm === "bludgeoning" || norm === "b") return 1;
  }
  return 0.5;
}

/**
 * Checks whether a single-target spell is blocked by swarm immunity (Bestiary p. 315).
 * Hive-mind or intelligent swarms remain vulnerable to single-target mind-affecting spells.
 */
export function isSwarmImmuneToSingleTargetSpell(
  defenses: SwarmDefensesResult,
  options: { readonly isMindAffecting?: boolean },
): boolean {
  if (options.isMindAffecting && defenses.mindAffectingSingleTargetApplies) {
    return false;
  }
  return defenses.immuneToSingleTargetSpells;
}

export interface SwarmAttackInput {
  readonly hitDice: number;
  readonly conMod: number;
  readonly swarmDamageFormula: string;
  readonly targetDistractionSaveRoll?: number;
  readonly targetImmuneToNausea?: boolean;
  /** Optional spell level if casting inside swarm squares (Bestiary p. 315: Concentration DC 20 + SL). */
  readonly spellLevel?: number;
}

export interface SwarmAttackResult {
  readonly autoHitsOccupiedSquares: true;
  readonly swarmDamageFormula: string;
  readonly distractionDc: number;
  readonly distractionSaveRoll: number | null;
  readonly distractionSaved: boolean | null;
  readonly conditionApplied: "nauseated" | null;
  readonly conditionDurationRounds: number;
  /** Concentration DC for spellcasting inside a swarm (`20 + spellLevel`, Bestiary p. 315). */
  readonly concentrationDc: number | null;
  readonly original_book_verified: false;
}

/**
 * Evaluates a Swarm automatic attack and Distraction Fortitude DC (Bestiary p. 315).
 * Distraction DC = `10 + floor(max(1, HD) / 2) + Con mod`.
 */
export function evaluateSwarmAttack(input: SwarmAttackInput): SwarmAttackResult {
  const hd = Math.max(1, finiteInt(input.hitDice, 1, 1));
  const conMod = finiteSignedInt(input.conMod, 0);
  const distractionDc = 10 + Math.floor(hd / 2) + conMod;
  const formula = typeof input.swarmDamageFormula === "string"
    ? input.swarmDamageFormula.trim()
    : "";

  const hasRoll = isFiniteNumber(input.targetDistractionSaveRoll);
  const roll = hasRoll ? Math.floor(input.targetDistractionSaveRoll) : null;
  const saved = roll === null ? null : roll >= distractionDc;
  const nauseated = saved === false && !input.targetImmuneToNausea;
  const concentrationDc = isFiniteNumber(input.spellLevel)
    ? 20 + Math.max(0, Math.floor(input.spellLevel))
    : null;

  return Object.freeze({
    autoHitsOccupiedSquares: true,
    swarmDamageFormula: formula,
    distractionDc,
    distractionSaveRoll: roll,
    distractionSaved: saved,
    conditionApplied: nauseated ? "nauseated" : null,
    conditionDurationRounds: nauseated ? 1 : 0,
    concentrationDc,
    original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  3. Special Senses & Concealment/Flanking Bypass (Bestiary pp. 298–304)    */
/* -------------------------------------------------------------------------- */

export type ScentWindDirection = "none" | "downwind" | "upwind";

export interface ObserverSensesInput {
  readonly darkvisionFt?: number;
  readonly lowLightVision?: boolean;
  readonly blindsenseFt?: number;
  readonly blindsightFt?: number;
  readonly tremorsenseFt?: number;
  readonly lifesenseFt?: number;
  readonly scentFt?: number;
  readonly hasScent?: boolean;
  readonly seeInDarkness?: boolean;
  readonly seeInvisibility?: boolean;
  readonly trueSeeingFt?: number;
  readonly smokeVision?: boolean;
  readonly fogVision?: boolean;
  readonly allAroundVision?: boolean;
  /** True when the observer is blinded (disables visual senses; Blindsight/Tremorsense/Lifesense/Scent still work). */
  readonly observerIsBlinded?: boolean;
  /** False when the observer is airborne/not touching the ground (disables Tremorsense). Defaults to `true`. */
  readonly observerIsTouchingGround?: boolean;
}

export interface TargetSenseStateInput {
  readonly isInvisible?: boolean;
  readonly inMundaneDarkness?: boolean;
  readonly inMagicalDarkness?: boolean;
  readonly inDimLight?: boolean;
  readonly inSmoke?: boolean;
  readonly inFog?: boolean;
  readonly isTouchingGround?: boolean;
  /** Target elevation in feet (`> 0` without explicit `isTouchingGround: true` blocks Tremorsense). */
  readonly elevationFt?: number;
  /** True for living non-dead creatures (Bestiary p. 301 Lifesense detects living creatures ONLY). */
  readonly isLiving?: boolean;
  /** True for undead creatures (NOT detected by Lifesense per Bestiary p. 301). */
  readonly isUndead?: boolean;
  /** True for dead creatures/corpses (NOT detected by Lifesense). */
  readonly isDead?: boolean;
  /** @deprecated Prefer `isLiving` + `isUndead` + `isDead`. Retained for compatibility when `isLiving` is omitted. */
  readonly isLivingOrUndead?: boolean;
  /** Line of Effect between observer and target (defaults to `true`; `false` blocks Blindsight/Blindsense/visual). */
  readonly hasLineOfEffect?: boolean;
  readonly windDirection?: ScentWindDirection;
}

export interface SpecialSensesDetectionInput {
  readonly senses: ObserverSensesInput;
  readonly distanceFt: number;
  readonly target: TargetSenseStateInput;
}

export interface SpecialSensesDetectionResult {
  readonly detected: boolean;
  readonly pinpointed: boolean;
  readonly effectiveConcealmentPercent: 0 | 20 | 50;
  readonly cannotBeFlanked: boolean;
  readonly effectiveScentRangeFt: number;
  readonly visualConcealmentNegated: boolean;
  readonly sensesTriggered: readonly string[];
  readonly pinpointedBy: readonly string[];
  readonly original_book_verified: false;
}

function normalizeWindDirection(raw: string | undefined): ScentWindDirection {
  if (typeof raw !== "string") return "none";
  const token = collapseToken(raw);
  if (token === "downwind") return "downwind";
  if (token === "upwind") return "upwind";
  return "none";
}

function computeEffectiveScentRangeFt(
  senses: ObserverSensesInput,
  windDirection: ScentWindDirection,
): number {
  const baseScentFt = senses.scentFt !== undefined
    ? finiteInt(senses.scentFt, 0, 0)
    : senses.hasScent
      ? 30
      : 0;
  if (baseScentFt <= 0) return 0;
  if (windDirection === "downwind") return baseScentFt * 2;
  if (windDirection === "upwind") return Math.floor(baseScentFt / 2);
  return baseScentFt;
}

/**
 * Resolves detection, pinpointing, visual concealment, and flanking immunity
 * across PF1e Bestiary special senses (Bestiary pp. 298–304).
 */
export function evaluateSpecialSensesDetection(
  input: SpecialSensesDetectionInput,
): SpecialSensesDetectionResult {
  const { senses, target } = input;
  const isInvisible = Boolean(target.isInvisible);
  const inMundaneDarkness = Boolean(target.inMundaneDarkness);
  const inMagicalDarkness = Boolean(target.inMagicalDarkness);
  const inDimLight = Boolean(target.inDimLight);
  const inSmoke = Boolean(target.inSmoke);
  const inFog = Boolean(target.inFog);
  const hasLineOfEffect = target.hasLineOfEffect !== false;
  const observerIsBlinded = Boolean(senses.observerIsBlinded);
  const observerIsTouchingGround = senses.observerIsTouchingGround !== false;
  const targetElevation = isFiniteNumber(target.elevationFt) ? target.elevationFt : 0;
  const isTouchingGround =
    target.isTouchingGround !== undefined
      ? Boolean(target.isTouchingGround)
      : targetElevation <= 0;

  // Bestiary p. 301: Lifesense detects LIVING non-dead creatures ONLY (never undead, constructs, or corpses!).
  const isLivingTarget =
    target.isUndead === true || target.isDead === true
      ? false
      : target.isLiving !== undefined
        ? Boolean(target.isLiving)
        : Boolean(target.isLivingOrUndead);

  const windDirection = normalizeWindDirection(target.windDirection);
  const cannotBeFlanked = Boolean(senses.allAroundVision);
  const effectiveScentRangeFt = computeEffectiveScentRangeFt(senses, windDirection);

  const distanceValid = isFiniteNumber(input.distanceFt) && input.distanceFt >= 0;
  const distanceFt = distanceValid ? input.distanceFt : -1;

  // Smoke/fog concealment (CRB p. 285 Fog Cloud / Obscuring Mist): 20% at <= 5 ft, 50% beyond 5 ft.
  const smokeFogConcealment: 0 | 20 | 50 =
    inSmoke || inFog ? (distanceValid && distanceFt <= 5 ? 20 : 50) : 0;

  const baselineConcealment: 0 | 20 | 50 =
    observerIsBlinded || isInvisible || inMagicalDarkness || inMundaneDarkness || smokeFogConcealment === 50
      ? 50
      : inDimLight || smokeFogConcealment === 20
        ? 20
        : 0;

  if (!distanceValid) {
    return Object.freeze({
      detected: false,
      pinpointed: false,
      effectiveConcealmentPercent: baselineConcealment,
      cannotBeFlanked,
      effectiveScentRangeFt,
      visualConcealmentNegated: false,
      sensesTriggered: Object.freeze([]),
      pinpointedBy: Object.freeze([]),
      original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const blindsightFt = finiteInt(senses.blindsightFt, 0, 0);
  const blindsenseFt = finiteInt(senses.blindsenseFt, 0, 0);
  const tremorsenseFt = finiteInt(senses.tremorsenseFt, 0, 0);
  const lifesenseFt = finiteInt(senses.lifesenseFt, 0, 0);
  const darkvisionFt = finiteInt(senses.darkvisionFt, 0, 0);
  const trueSeeingFt = finiteInt(senses.trueSeeingFt, 0, 0);
  const seeInDarkness = Boolean(senses.seeInDarkness);
  const seeInvisibility = Boolean(senses.seeInvisibility);
  const lowLightVision = Boolean(senses.lowLightVision);
  const smokeVision = Boolean(senses.smokeVision);
  const fogVision = Boolean(senses.fogVision);

  const sensesTriggered: string[] = [];
  const pinpointedBy: string[] = [];
  let detected = false;
  let pinpointed = false;
  let visualConcealmentNegated = false;

  // 1. Blindsight: pinpoints AND negates visual concealment within range (requires Line of Effect).
  if (blindsightFt > 0 && distanceFt <= blindsightFt && hasLineOfEffect) {
    detected = true;
    pinpointed = true;
    visualConcealmentNegated = true;
    sensesTriggered.push("blindsight");
    pinpointedBy.push("blindsight");
  }

  // 2. Lifesense: pinpoints LIVING non-dead creatures ONLY and negates visual darkness/invisibility (requires Line of Effect, Bestiary p. 301).
  if (lifesenseFt > 0 && distanceFt <= lifesenseFt && isLivingTarget && hasLineOfEffect) {
    detected = true;
    pinpointed = true;
    visualConcealmentNegated = true;
    sensesTriggered.push("lifesense");
    pinpointedBy.push("lifesense");
  }

  // 3. Blindsense: pinpoints square (requires LoE), target STILL retains visual concealment.
  if (blindsenseFt > 0 && distanceFt <= blindsenseFt && hasLineOfEffect) {
    detected = true;
    pinpointed = true;
    sensesTriggered.push("blindsense");
    pinpointedBy.push("blindsense");
  }

  // 4. Tremorsense: pinpoints ONLY when BOTH observer and target touch the ground; retains visual concealment.
  if (tremorsenseFt > 0 && distanceFt <= tremorsenseFt && isTouchingGround && observerIsTouchingGround) {
    detected = true;
    pinpointed = true;
    sensesTriggered.push("tremorsense");
    pinpointedBy.push("tremorsense");
  }

  // 5. Scent: detects within wind-adjusted range, pinpoints ONLY within 5 ft.
  if (effectiveScentRangeFt > 0 && distanceFt <= effectiveScentRangeFt) {
    detected = true;
    sensesTriggered.push("scent");
    if (distanceFt <= 5) {
      pinpointed = true;
      pinpointedBy.push("scent");
    }
  }

  // 6. Visual senses (disabled when observer is blinded or lacks Line of Effect).
  // CRB p. 363: True Seeing pierces both normal and magical darkness (Deeper Darkness) within range,
  // but does NOT pierce non-magical concealment such as fog or smoke.
  const inTrueSeeingRange = trueSeeingFt > 0 && distanceFt <= trueSeeingFt;
  const invisibilityPierced = !isInvisible || seeInvisibility || inTrueSeeingRange;
  const inDarkvisionRange = darkvisionFt > 0 && distanceFt <= darkvisionFt;
  const darknessPierced = !inMagicalDarkness
    ? (!inMundaneDarkness || seeInDarkness || inDarkvisionRange || inTrueSeeingRange)
    : (seeInDarkness || inTrueSeeingRange);
  const dimLightPierced = !inDimLight || seeInDarkness || lowLightVision || inDarkvisionRange || inTrueSeeingRange;
  const smokePierced = !inSmoke || smokeVision || fogVision;
  const fogPierced = !inFog || fogVision || smokeVision;
  const visualDetected = !observerIsBlinded && hasLineOfEffect && invisibilityPierced && darknessPierced && (smokePierced || smokeFogConcealment < 50) && (fogPierced || smokeFogConcealment < 50);
  const visualClear = !observerIsBlinded && hasLineOfEffect && invisibilityPierced && darknessPierced && dimLightPierced && smokePierced && fogPierced;

  if (visualDetected) {
    detected = true;
    pinpointed = true;
    if (isInvisible && (inTrueSeeingRange || seeInvisibility)) {
      const label = inTrueSeeingRange ? "true-seeing" : "see-invisibility";
      sensesTriggered.push(label);
      pinpointedBy.push(label);
    }
    if ((inSmoke && smokeVision) || (inFog && (fogVision || smokeVision))) {
      sensesTriggered.push("smoke-vision");
      pinpointedBy.push("smoke-vision");
    }
    if (inMagicalDarkness && (seeInDarkness || inTrueSeeingRange)) {
      const label = seeInDarkness ? "see-in-darkness" : "true-seeing";
      if (!sensesTriggered.includes(label)) sensesTriggered.push(label);
      if (!pinpointedBy.includes(label)) pinpointedBy.push(label);
    } else if (inMundaneDarkness) {
      const label = seeInDarkness ? "see-in-darkness" : (inDarkvisionRange ? "darkvision" : "true-seeing");
      if (!sensesTriggered.includes(label)) sensesTriggered.push(label);
      if (!pinpointedBy.includes(label)) pinpointedBy.push(label);
    } else if (inDimLight && dimLightPierced) {
      const label = seeInDarkness
        ? "see-in-darkness"
        : lowLightVision
          ? "low-light-vision"
          : (inDarkvisionRange ? "darkvision" : "true-seeing");
      if (!sensesTriggered.includes(label)) sensesTriggered.push(label);
      if (!pinpointedBy.includes(label)) pinpointedBy.push(label);
    } else if (sensesTriggered.length === 0) {
      sensesTriggered.push("normal-vision");
      pinpointedBy.push("normal-vision");
    }
  }

  let effectiveConcealmentPercent: 0 | 20 | 50 = baselineConcealment;
  if (visualConcealmentNegated || visualClear) {
    effectiveConcealmentPercent = 0;
  } else if (visualDetected) {
    // Recompute remaining visual concealment from unpierced conditions
    const remSmokeFog: 0 | 20 | 50 = (!smokePierced || !fogPierced) ? smokeFogConcealment : 0;
    const remDim: 0 | 20 = !dimLightPierced ? 20 : 0;
    effectiveConcealmentPercent = Math.max(remSmokeFog, remDim) as 0 | 20 | 50;
  }

  return Object.freeze({
    detected,
    pinpointed,
    effectiveConcealmentPercent,
    cannotBeFlanked,
    effectiveScentRangeFt,
    visualConcealmentNegated,
    sensesTriggered: Object.freeze(sensesTriggered),
    pinpointedBy: Object.freeze(pinpointedBy),
    original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  4. Core Bestiary Combat UMRs (Bestiary pp. 298–306)                       */
/* -------------------------------------------------------------------------- */

export const MONSTER_SPECIAL_ATTACK_KINDS = [
  "grab",
  "constrict",
  "pounce",
  "rake",
  "rend",
  "trample",
  "swallow-whole",
  "breath-weapon",
  "frightful-presence",
  "gaze",
  "energy-drain",
  "bleed",
  "crush",
  "trip-on-hit",
  "rock-catching",
  "channel-resistance",
] as const;

export type MonsterSpecialAttackKind = (typeof MONSTER_SPECIAL_ATTACK_KINDS)[number];

const SPECIAL_ATTACK_KIND_ALIASES: Readonly<Record<string, MonsterSpecialAttackKind>> = Object.freeze({
  grab: "grab",
  constrict: "constrict",
  pounce: "pounce",
  rake: "rake",
  rend: "rend",
  trample: "trample",
  swallowwhole: "swallow-whole",
  breathweapon: "breath-weapon",
  frightfulpresence: "frightful-presence",
  gaze: "gaze",
  energydrain: "energy-drain",
  bleed: "bleed",
  crush: "crush",
  triponhit: "trip-on-hit",
  trip: "trip-on-hit",
  rockcatching: "rock-catching",
  channelresistance: "channel-resistance",
});

export function normalizeSpecialAttackKind(raw: string): MonsterSpecialAttackKind | null {
  if (typeof raw !== "string") return null;
  return SPECIAL_ATTACK_KIND_ALIASES[collapseToken(raw)] ?? null;
}

export type MonsterSpecialAttackInput =
  | {
    readonly kind: "grab";
    readonly attackerSizeRank: number;
    readonly targetSizeRank: number;
    readonly grabAnySize?: boolean;
    readonly baseGrappleCmb?: number;
    /** Bestiary p. 301: Hold with only the grabbing limb (-20 CMB, attacker avoids `grappled` condition). */
    readonly useLimbOnly?: boolean;
  }
  | {
    readonly kind: "constrict";
    readonly grappleSucceeded: boolean;
    readonly damageFormula: string;
  }
  | {
    readonly kind: "pounce";
    readonly isCharging: boolean;
    readonly canFullAttack?: boolean;
    /** Staggered creatures cannot perform a full attack, so Pounce is blocked (CRB p. 568). */
    readonly isStaggered?: boolean;
  }
  | {
    readonly kind: "rake";
    readonly startedTurnGrappling?: boolean;
    readonly executingPounce?: boolean;
    /** Must target the grappled foe (defaults to `true` when omitted for backward compat). */
    readonly targetIsGrappledFoe?: boolean;
    readonly maintainedGrapple?: boolean;
    readonly clawCount?: number;
  }
  | {
    readonly kind: "rend";
    readonly qualifyingHitsThisTurn: number;
    /** Guard: Rend requires 2+ qualifying hits against the SAME target (defaults to `true` when omitted). */
    readonly sameTarget?: boolean;
    readonly alreadyTriggeredThisRound?: boolean;
    readonly damageFormula?: string;
    readonly strMod?: number;
  }
  | {
    readonly kind: "trample";
    readonly hitDice: number;
    readonly strMod: number;
    readonly attackerSizeRank: number;
    readonly targetSizeRank: number;
    readonly defenderTakesAoo?: boolean;
    readonly defenderCanTakeAoo?: boolean;
    readonly alreadyTrampledTargetThisRound?: boolean;
    readonly targetReflexSaveRoll?: number;
  }
  | {
    readonly kind: "swallow-whole";
    readonly targetIsGrappledOrPinned: boolean;
    readonly attackerSizeRank: number;
    readonly targetSizeRank: number;
    readonly naturalArmor: number;
    readonly monsterMaxHp: number;
    readonly startedTurnGrappling?: boolean;
    readonly hasFastSwallow?: boolean;
    readonly grappleCheckSucceeded?: boolean;
    readonly weaponIsLightSlashingOrPiercing?: boolean;
    readonly damageDealtToStomach?: number;
    readonly priorCumulativeStomachDamage?: number;
  }
  | {
    readonly kind: "breath-weapon";
    readonly hitDice: number;
    readonly conMod: number;
    readonly shape?: "cone" | "line";
    readonly lengthFt?: number;
    readonly saveType?: "ref" | "fort" | "will";
    readonly saveEffect?: "half" | "negates";
    readonly rechargeRoundsRemaining?: number;
    readonly rechargeDurationRounds?: number;
    readonly rechargeRoll1d4?: number;
    readonly targetReflexSaveRoll?: number;
  }
  | {
    readonly kind: "frightful-presence";
    readonly monsterHd: number;
    readonly targetHd: number;
    readonly chaMod: number;
    readonly rangeFt?: number;
    readonly distanceFt?: number;
    readonly hasLineOfSight?: boolean;
    readonly targetImmuneFor24Hours?: boolean;
    readonly targetImmuneToFear?: boolean;
    readonly targetImmuneToMindAffecting?: boolean;
    readonly targetWillSaveRoll?: number;
  }
  | {
    readonly kind: "gaze";
    readonly rangeFt?: number;
    readonly distanceFt?: number;
    readonly isActiveGazeAction?: boolean;
    readonly targetIsBlindedOrSightless?: boolean;
    readonly avertingEyes?: boolean;
    readonly closingEyes?: boolean;
    readonly avertRollPercent?: number;
  }
  | {
    readonly kind: "energy-drain";
    readonly monsterHd: number;
    readonly chaMod: number;
    readonly targetHd: number;
    readonly existingNegativeLevels?: number;
    readonly incomingNegativeLevels?: number;
    readonly fortSaveRoll24h?: number;
  }
  | {
    readonly kind: "bleed";
    readonly existingBleed: number;
    readonly incomingBleed: number;
    readonly healCheckRoll?: number;
    readonly magicalHealingApplied?: boolean;
  }
  | {
    readonly kind: "crush";
    readonly hitDice: number;
    readonly conMod: number;
    readonly strMod?: number;
    readonly attackerSizeRank: number;
    readonly targetSizeRank: number;
    readonly isAirborneOrJumping?: boolean;
    readonly targetReflexSaveRoll?: number;
  }
  | {
    readonly kind: "trip-on-hit";
    readonly hitSucceeded: boolean;
    readonly baseTripCmb?: number;
    readonly targetCmd?: number;
    readonly targetIsLegless?: boolean;
    readonly tripRoll?: number;
  }
  | {
    readonly kind: "rock-catching";
    readonly rockSize: "small" | "medium" | "large";
    readonly isMagicalRock?: boolean;
    readonly rockLargerThanCreature?: boolean;
    readonly alreadyUsedThisRound?: boolean;
    readonly hasFreeHandOrReady?: boolean;
    readonly reflexSaveRoll?: number;
  }
  | {
    readonly kind: "channel-resistance";
    readonly resistanceBonus: number;
    readonly baseWillSave?: number;
    readonly baseHitDice?: number;
    readonly isChannelOrCommandUndeadEffect?: boolean;
  };

export type MonsterSpecialAttackResult =
  | {
    readonly kind: "grab";
    readonly eligible: boolean;
    readonly provokesAoo: false;
    readonly actionCost: "free";
    readonly grappleCmbBonus: 0 | 4;
    readonly maintainGrappleBonus: 0 | 4;
    readonly limbOnlyPenalty: 0 | -20;
    readonly attackerGainsGrappledCondition: boolean;
    readonly effectiveGrappleCmb: number | null;
    readonly reason: string | null;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "constrict";
    readonly triggered: boolean;
    readonly appliesAutomaticallyOnGrapple: true;
    readonly damageFormula: string | null;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "pounce";
    readonly fullAttackOnCharge: true;
    readonly triggered: boolean;
    readonly blockedByStaggered: boolean;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "rake";
    readonly triggered: boolean;
    readonly extraClawAttacks: number;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "rend";
    readonly triggered: boolean;
    readonly alreadyTriggeredAfter: boolean;
    readonly damageFormula: string | null;
    readonly defaultStrMultiplier: 1.5;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "trample";
    readonly eligible: boolean;
    readonly reflexDc: number;
    readonly actionCost: "full-round";
    readonly movementMultiplier: 2;
    readonly aooAttackPenalty: 0 | -4;
    readonly forfeitsSave: boolean;
    readonly damageMultiplier: 0 | 0.5 | 1 | null;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "swallow-whole";
    readonly eligible: boolean;
    readonly stomachAc: number;
    readonly cutOutDamageThreshold: number;
    readonly cumulativeStomachDamage: number;
    readonly canCutOut: boolean;
    readonly swallowedTargetCondition: "grappled";
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "breath-weapon";
    readonly ready: boolean;
    readonly shape: "cone" | "line";
    readonly lengthFt: number;
    readonly saveType: "ref" | "fort" | "will";
    readonly saveEffect: "half" | "negates";
    readonly reflexDc: number;
    readonly rechargeFormula: "1d4";
    readonly rechargeRoundsBefore: number;
    readonly rechargeRoundsAfterUse: number;
    readonly rechargeRoundsAfterTick: number;
    readonly damageMultiplier: 0 | 0.5 | 1 | null;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "frightful-presence";
    readonly eligible: boolean;
    readonly hdEligible: boolean;
    readonly inRange: boolean;
    readonly powerType: "Ex";
    readonly durationFormula: "5d6";
    readonly willDc: number;
    readonly saved: boolean | null;
    readonly grants24HourImmunity: boolean;
    readonly conditionApplied: "shaken" | "panicked" | null;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "gaze";
    readonly inRange: boolean;
    readonly rangeFt: number;
    readonly isActiveGazeAction: boolean;
    readonly stance: "normal" | "averting-eyes" | "closing-eyes" | "blinded-immune";
    readonly avoidSaveChancePercent: 0 | 50 | 100;
    readonly immuneToGaze: boolean;
    readonly targetConcealmentPercent: 0 | 20 | 50;
    readonly mustAttemptSave: boolean | null;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "energy-drain";
    readonly totalNegativeLevels: number;
    readonly attackPenalty: number;
    readonly savePenalty: number;
    readonly skillPenalty: number;
    readonly abilityCheckPenalty: number;
    readonly cmbPenalty: number;
    readonly cmdPenalty: number;
    readonly casterLevelPenalty: number;
    readonly maxHpPenalty: number;
    readonly attackerTempHpGained: number;
    readonly instantDeath: boolean;
    readonly fortDc24h: number;
    readonly recovery24hSaved: boolean | null;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "bleed";
    readonly activeBleed: number;
    readonly damageOnTurnStart: number;
    readonly healCheckDc: 15;
    readonly stoppedByHealCheck: boolean;
    readonly stoppedByMagicalHealing: boolean;
    readonly stopped: boolean;
    readonly bleedAfterStopCheck: number;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "crush";
    readonly eligible: boolean;
    readonly reflexDc: number;
    readonly saved: boolean | null;
    readonly conditionApplied: "pinned" | null;
    readonly defaultStrMultiplier: 1.5;
    readonly reason: string | null;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "trip-on-hit";
    readonly triggered: boolean;
    readonly provokesAoo: false;
    readonly noCounterTripOnFailBy10: true;
    readonly actionCost: "free";
    readonly succeeded: boolean | null;
    readonly conditionApplied: "prone" | null;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "rock-catching";
    readonly eligible: boolean;
    readonly reflexDc: number;
    readonly caught: boolean | null;
    readonly reason: string | null;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "channel-resistance";
    readonly resistanceBonus: number;
    readonly willSaveBonus: number;
    readonly effectiveWillSave: number | null;
    readonly effectiveHdVsUndeadControl: number | null;
    readonly original_book_verified: false;
  };

/**
 * Evaluates core PF1e Bestiary Universal Monster Rule special attacks (pp. 298–306).
 * Validates finite numeric inputs and returns `null` on unknown kind or invalid numbers.
 */
export function evaluateMonsterSpecialAttack(
  input: MonsterSpecialAttackInput,
): MonsterSpecialAttackResult | null {
  if (!input || typeof input !== "object") {
    return null;
  }
  const normalizedKind = normalizeSpecialAttackKind((input as { readonly kind?: string }).kind ?? "");
  if (normalizedKind === null) {
    return null;
  }

  switch (normalizedKind) {
    case "grab": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "grab" }>;
      if (!isFiniteNumber(data.attackerSizeRank) || !isFiniteNumber(data.targetSizeRank)) {
        return null;
      }
      const eligible =
        Boolean(data.grabAnySize) ||
        Math.floor(data.targetSizeRank) <= Math.floor(data.attackerSizeRank);
      const grappleCmbBonus: 0 | 4 = eligible ? 4 : 0;
      const limbOnlyPenalty: 0 | -20 = eligible && data.useLimbOnly ? -20 : 0;
      const effectiveGrappleCmb = isFiniteNumber(data.baseGrappleCmb)
        ? Math.floor(data.baseGrappleCmb) + grappleCmbBonus + limbOnlyPenalty
        : null;
      return Object.freeze({
        kind: "grab",
        eligible,
        provokesAoo: false,
        actionCost: "free",
        grappleCmbBonus,
        maintainGrappleBonus: eligible ? 4 : 0,
        limbOnlyPenalty,
        attackerGainsGrappledCondition: eligible && !data.useLimbOnly,
        effectiveGrappleCmb,
        reason: eligible
          ? null
          : "Target exceeds attacker size without grab-any-size ability.",
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "constrict": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "constrict" }>;
      const triggered = Boolean(data.grappleSucceeded);
      const formula = typeof data.damageFormula === "string"
        ? data.damageFormula.trim()
        : "";
      return Object.freeze({
        kind: "constrict",
        triggered,
        appliesAutomaticallyOnGrapple: true,
        damageFormula: triggered && formula.length > 0 ? formula : null,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "pounce": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "pounce" }>;
      const blockedByStaggered = Boolean(data.isStaggered);
      return Object.freeze({
        kind: "pounce",
        fullAttackOnCharge: true,
        triggered: Boolean(data.isCharging) && data.canFullAttack !== false && !blockedByStaggered,
        blockedByStaggered,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "rake": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "rake" }>;
      const targetValid = data.targetIsGrappledFoe !== false;
      const grappleValid = data.maintainedGrapple !== false;
      const triggered =
        targetValid
        && (Boolean(data.executingPounce) || (Boolean(data.startedTurnGrappling) && grappleValid));
      const clawCount = data.clawCount !== undefined ? finiteInt(data.clawCount, 2, 0) : 2;
      return Object.freeze({
        kind: "rake",
        triggered,
        extraClawAttacks: triggered ? clawCount : 0,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "rend": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "rend" }>;
      if (!isFiniteNumber(data.qualifyingHitsThisTurn)) {
        return null;
      }
      const hits = Math.max(0, Math.floor(data.qualifyingHitsThisTurn));
      const sameTarget = data.sameTarget !== false;
      const already = Boolean(data.alreadyTriggeredThisRound);
      const triggered = sameTarget && hits >= 2 && !already;
      const rawFormula = typeof data.damageFormula === "string" ? data.damageFormula.trim() : "";
      const fallbackFormula = rawFormula.length === 0 && isFiniteNumber(data.strMod)
        ? `1d6+${Math.floor(data.strMod * 1.5)}`
        : rawFormula;
      return Object.freeze({
        kind: "rend",
        triggered,
        alreadyTriggeredAfter: already || triggered,
        damageFormula: triggered && fallbackFormula.length > 0 ? fallbackFormula : null,
        defaultStrMultiplier: 1.5,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "trample": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "trample" }>;
      if (
        !isFiniteNumber(data.hitDice) ||
        !isFiniteNumber(data.strMod) ||
        !isFiniteNumber(data.attackerSizeRank) ||
        !isFiniteNumber(data.targetSizeRank)
      ) {
        return null;
      }
      const hd = Math.max(1, Math.floor(data.hitDice));
      const reflexDc = 10 + Math.floor(hd / 2) + Math.floor(data.strMod);
      const eligible =
        !data.alreadyTrampledTargetThisRound &&
        Math.floor(data.targetSizeRank) < Math.floor(data.attackerSizeRank);
      const canTakeAoo = data.defenderCanTakeAoo !== false;
      const forfeitsSave = eligible && canTakeAoo && Boolean(data.defenderTakesAoo);
      const aooAttackPenalty: 0 | -4 = forfeitsSave ? -4 : 0;

      let damageMultiplier: 0 | 0.5 | 1 | null;
      if (!eligible) {
        damageMultiplier = 0;
      } else if (forfeitsSave) {
        damageMultiplier = 1;
      } else if (isFiniteNumber(data.targetReflexSaveRoll)) {
        damageMultiplier = Math.floor(data.targetReflexSaveRoll) >= reflexDc ? 0.5 : 1;
      } else {
        damageMultiplier = null;
      }

      return Object.freeze({
        kind: "trample",
        eligible,
        reflexDc,
        actionCost: "full-round",
        movementMultiplier: 2,
        aooAttackPenalty,
        forfeitsSave,
        damageMultiplier,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "swallow-whole": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "swallow-whole" }>;
      if (
        !isFiniteNumber(data.attackerSizeRank) ||
        !isFiniteNumber(data.targetSizeRank) ||
        !isFiniteNumber(data.naturalArmor) ||
        !isFiniteNumber(data.monsterMaxHp)
      ) {
        return null;
      }
      const timingEligible = data.startedTurnGrappling !== false || Boolean(data.hasFastSwallow);
      const checkEligible = data.grappleCheckSucceeded !== false;
      const eligible =
        Boolean(data.targetIsGrappledOrPinned) &&
        timingEligible &&
        checkEligible &&
        Math.floor(data.targetSizeRank) < Math.floor(data.attackerSizeRank);
      const stomachAc = 10 + Math.floor(Math.max(0, Math.floor(data.naturalArmor)) / 2);
      const cutOutDamageThreshold = Math.max(1, Math.floor(Math.max(0, Math.floor(data.monsterMaxHp)) / 10));
      const priorDmg = finiteInt(data.priorCumulativeStomachDamage, 0, 0);
      const currentDmg = isFiniteNumber(data.damageDealtToStomach) ? Math.max(0, Math.floor(data.damageDealtToStomach)) : 0;
      const cumulativeStomachDamage = priorDmg + currentDmg;
      const canCutOut =
        Boolean(data.weaponIsLightSlashingOrPiercing) &&
        cumulativeStomachDamage >= cutOutDamageThreshold;

      return Object.freeze({
        kind: "swallow-whole",
        eligible,
        stomachAc,
        cutOutDamageThreshold,
        cumulativeStomachDamage,
        canCutOut,
        swallowedTargetCondition: "grappled",
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "breath-weapon": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "breath-weapon" }>;
      if (!isFiniteNumber(data.hitDice) || !isFiniteNumber(data.conMod)) {
        return null;
      }
      const hd = Math.max(1, Math.floor(data.hitDice));
      const reflexDc = 10 + Math.floor(hd / 2) + Math.floor(data.conMod);
      const shape: "cone" | "line" = data.shape === "line" ? "line" : "cone";
      const lengthFt = finiteInt(data.lengthFt, shape === "line" ? 60 : 30, 5);
      const saveType: "ref" | "fort" | "will" = data.saveType ?? "ref";
      const saveEffect: "half" | "negates" = data.saveEffect ?? "half";
      const rechargeRoundsBefore = finiteInt(data.rechargeRoundsRemaining, 0, 0);
      const rechargeDurationRounds = data.rechargeRoll1d4 !== undefined && isFiniteNumber(data.rechargeRoll1d4)
        ? Math.min(4, Math.max(1, Math.floor(data.rechargeRoll1d4)))
        : finiteInt(data.rechargeDurationRounds, 1, 0);
      const ready = rechargeRoundsBefore === 0;
      const rechargeRoundsAfterUse = ready ? rechargeDurationRounds : rechargeRoundsBefore;
      const rechargeRoundsAfterTick = ready ? 0 : Math.max(0, rechargeRoundsBefore - 1);

      let damageMultiplier: 0 | 0.5 | 1 | null;
      if (!ready) {
        damageMultiplier = 0;
      } else if (isFiniteNumber(data.targetReflexSaveRoll)) {
        const saved = Math.floor(data.targetReflexSaveRoll) >= reflexDc;
        damageMultiplier = saved ? (saveEffect === "negates" ? 0 : 0.5) : 1;
      } else {
        damageMultiplier = null;
      }

      return Object.freeze({
        kind: "breath-weapon",
        ready,
        shape,
        lengthFt,
        saveType,
        saveEffect,
        reflexDc,
        rechargeFormula: "1d4",
        rechargeRoundsBefore,
        rechargeRoundsAfterUse,
        rechargeRoundsAfterTick,
        damageMultiplier,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "frightful-presence": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "frightful-presence" }>;
      if (
        !isFiniteNumber(data.monsterHd) ||
        !isFiniteNumber(data.targetHd) ||
        !isFiniteNumber(data.chaMod)
      ) {
        return null;
      }
      const monsterHd = Math.max(1, Math.floor(data.monsterHd));
      const targetHd = Math.max(0, Math.floor(data.targetHd));
      const willDc = 10 + Math.floor(monsterHd / 2) + Math.floor(data.chaMod);
      // Bestiary pp. 91, 300: STRICT `<` ("fewer Hit Dice than the creature") — equal HD is immune!
      const hdEligible = targetHd < monsterHd;
      const rangeFt = finiteInt(data.rangeFt, 30, 5);
      const inRange = !isFiniteNumber(data.distanceFt) || data.distanceFt <= rangeFt;
      const witnessOk = data.hasLineOfSight !== false;
      const immune = Boolean(
        data.targetImmuneFor24Hours || data.targetImmuneToFear || data.targetImmuneToMindAffecting,
      );
      const eligible = hdEligible && inRange && witnessOk && !immune;
      const saved =
        eligible && isFiniteNumber(data.targetWillSaveRoll)
          ? Math.floor(data.targetWillSaveRoll) >= willDc
          : null;
      const conditionApplied: "shaken" | "panicked" | null =
        saved === false ? (targetHd <= 4 ? "panicked" : "shaken") : null;

      return Object.freeze({
        kind: "frightful-presence",
        eligible,
        hdEligible,
        inRange,
        powerType: "Ex",
        durationFormula: "5d6",
        willDc,
        saved,
        grants24HourImmunity: saved === true,
        conditionApplied,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "gaze": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "gaze" }>;
      const rangeFt = finiteInt(data.rangeFt, 30, 5);
      const inRange = !isFiniteNumber(data.distanceFt) || data.distanceFt <= rangeFt;
      const isActiveGazeAction = Boolean(data.isActiveGazeAction);
      if (!inRange) {
        return Object.freeze({
          kind: "gaze",
          inRange: false,
          rangeFt,
          isActiveGazeAction,
          stance: "normal",
          avoidSaveChancePercent: 100,
          immuneToGaze: true,
          targetConcealmentPercent: 0,
          mustAttemptSave: false,
          original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
        });
      }
      if (data.targetIsBlindedOrSightless) {
        return Object.freeze({
          kind: "gaze",
          inRange: true,
          rangeFt,
          isActiveGazeAction,
          stance: "blinded-immune",
          avoidSaveChancePercent: 100,
          immuneToGaze: true,
          targetConcealmentPercent: 50,
          mustAttemptSave: false,
          original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
        });
      }
      if (data.closingEyes) {
        return Object.freeze({
          kind: "gaze",
          inRange: true,
          rangeFt,
          isActiveGazeAction,
          stance: "closing-eyes",
          avoidSaveChancePercent: 100,
          immuneToGaze: true,
          targetConcealmentPercent: 50,
          mustAttemptSave: false,
          original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
        });
      }
      if (data.avertingEyes) {
        const mustAttemptSave = isFiniteNumber(data.avertRollPercent)
          ? data.avertRollPercent > 50
          : null;
        return Object.freeze({
          kind: "gaze",
          inRange: true,
          rangeFt,
          isActiveGazeAction,
          stance: "averting-eyes",
          avoidSaveChancePercent: 50,
          immuneToGaze: false,
          targetConcealmentPercent: 20,
          mustAttemptSave,
          original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
        });
      }
      return Object.freeze({
        kind: "gaze",
        inRange: true,
        rangeFt,
        isActiveGazeAction,
        stance: "normal",
        avoidSaveChancePercent: 0,
        immuneToGaze: false,
        targetConcealmentPercent: 0,
        mustAttemptSave: true,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "energy-drain": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "energy-drain" }>;
      if (
        !isFiniteNumber(data.monsterHd) ||
        !isFiniteNumber(data.chaMod) ||
        !isFiniteNumber(data.targetHd)
      ) {
        return null;
      }
      const monsterHd = Math.max(1, Math.floor(data.monsterHd));
      const targetHd = Math.max(1, Math.floor(data.targetHd));
      const existing = finiteInt(data.existingNegativeLevels, 0, 0);
      const incoming = data.incomingNegativeLevels !== undefined
        ? finiteInt(data.incomingNegativeLevels, 1, 0)
        : 1;
      const totalNegativeLevels = existing + incoming;
      const fortDc24h = 10 + Math.floor(monsterHd / 2) + Math.floor(data.chaMod);
      const recovery24hSaved = isFiniteNumber(data.fortSaveRoll24h)
        ? Math.floor(data.fortSaveRoll24h) >= fortDc24h
        : null;

      return Object.freeze({
        kind: "energy-drain",
        totalNegativeLevels,
        attackPenalty: -totalNegativeLevels,
        savePenalty: -totalNegativeLevels,
        skillPenalty: -totalNegativeLevels,
        abilityCheckPenalty: -totalNegativeLevels,
        cmbPenalty: -totalNegativeLevels,
        cmdPenalty: -totalNegativeLevels,
        casterLevelPenalty: -totalNegativeLevels,
        maxHpPenalty: -5 * totalNegativeLevels,
        attackerTempHpGained: 5 * incoming,
        instantDeath: totalNegativeLevels >= targetHd,
        fortDc24h,
        recovery24hSaved,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "bleed": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "bleed" }>;
      if (!isFiniteNumber(data.existingBleed) || !isFiniteNumber(data.incomingBleed)) {
        return null;
      }
      const activeBleed = mergeBleedAmounts(data.existingBleed, data.incomingBleed);
      const stoppedByHealCheck =
        isFiniteNumber(data.healCheckRoll) && Math.floor(data.healCheckRoll) >= 15;
      const stoppedByMagicalHealing = Boolean(data.magicalHealingApplied);
      const stopped = activeBleed === 0 || stoppedByHealCheck || stoppedByMagicalHealing;
      const bleedAfterStopCheck = stopped ? 0 : activeBleed;

      return Object.freeze({
        kind: "bleed",
        activeBleed,
        damageOnTurnStart: bleedAfterStopCheck,
        healCheckDc: 15,
        stoppedByHealCheck,
        stoppedByMagicalHealing,
        stopped,
        bleedAfterStopCheck,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "crush": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "crush" }>;
      if (
        !isFiniteNumber(data.hitDice)
        || !isFiniteNumber(data.conMod)
        || !isFiniteNumber(data.attackerSizeRank)
        || !isFiniteNumber(data.targetSizeRank)
      ) {
        return null;
      }
      const hd = Math.max(1, Math.floor(data.hitDice));
      const reflexDc = 10 + Math.floor(hd / 2) + Math.floor(data.conMod);
      const attackerSize = Math.floor(data.attackerSizeRank);
      const targetSize = Math.floor(data.targetSizeRank);
      const airborneOk = data.isAirborneOrJumping !== false;
      // Bestiary p. 299: Huge or larger flying/jumping creature; affects targets at least 3 size categories smaller.
      const eligible = airborneOk && attackerSize >= SIZE_RANK_ORDER.huge && targetSize <= attackerSize - 3;
      const saved =
        eligible && isFiniteNumber(data.targetReflexSaveRoll)
          ? Math.floor(data.targetReflexSaveRoll) >= reflexDc
          : null;
      const reason = !airborneOk
        ? "Attacker must be airborne or jumping to Crush."
        : attackerSize < SIZE_RANK_ORDER.huge
          ? "Crush requires attacker size Huge or larger."
          : targetSize > attackerSize - 3
            ? "Target must be at least 3 size categories smaller than attacker."
            : null;
      return Object.freeze({
        kind: "crush",
        eligible,
        reflexDc,
        saved,
        conditionApplied: eligible && saved === false ? "pinned" : null,
        defaultStrMultiplier: 1.5,
        reason,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "trip-on-hit": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "trip-on-hit" }>;
      const triggered = Boolean(data.hitSucceeded) && !data.targetIsLegless;
      let succeeded: boolean | null = null;
      if (triggered && isFiniteNumber(data.tripRoll) && isFiniteNumber(data.targetCmd)) {
        const total = Math.floor(data.tripRoll) + (isFiniteNumber(data.baseTripCmb) ? Math.floor(data.baseTripCmb) : 0);
        succeeded = total >= Math.floor(data.targetCmd);
      }
      return Object.freeze({
        kind: "trip-on-hit",
        triggered,
        provokesAoo: false,
        noCounterTripOnFailBy10: true,
        actionCost: "free",
        succeeded,
        conditionApplied: succeeded === true ? "prone" : null,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "rock-catching": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "rock-catching" }>;
      const baseDc = data.rockSize === "small" ? 15 : data.rockSize === "medium" ? 20 : 25;
      const reflexDc = baseDc + (data.isMagicalRock ? 2 : 0) + (data.rockLargerThanCreature ? 2 : 0);
      const eligible = !data.alreadyUsedThisRound && data.hasFreeHandOrReady !== false;
      const caught = eligible && isFiniteNumber(data.reflexSaveRoll)
        ? Math.floor(data.reflexSaveRoll) >= reflexDc
        : null;
      const reason = data.alreadyUsedThisRound
        ? "Rock Catching can only be used once per round."
        : data.hasFreeHandOrReady === false
          ? "Requires a free hand or readied action."
          : null;
      return Object.freeze({
        kind: "rock-catching",
        eligible,
        reflexDc,
        caught,
        reason,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "channel-resistance": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "channel-resistance" }>;
      if (!isFiniteNumber(data.resistanceBonus)) return null;
      const resistanceBonus = Math.max(0, Math.floor(data.resistanceBonus));
      const applies = data.isChannelOrCommandUndeadEffect !== false;
      const willSaveBonus = applies ? resistanceBonus : 0;
      const effectiveWillSave = isFiniteNumber(data.baseWillSave)
        ? Math.floor(data.baseWillSave) + willSaveBonus
        : null;
      const effectiveHdVsUndeadControl = isFiniteNumber(data.baseHitDice)
        ? Math.max(1, Math.floor(data.baseHitDice)) + willSaveBonus
        : null;
      return Object.freeze({
        kind: "channel-resistance",
        resistanceBonus,
        willSaveBonus,
        effectiveWillSave,
        effectiveHdVsUndeadControl,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  5. Generalized Pure-TS AfflictionEngine (CRB pp. 557-558)                 */
/* -------------------------------------------------------------------------- */

export type AfflictionKind = "poison" | "disease" | "curse";
export type AfflictionAbilityKey = "str" | "dex" | "con" | "int" | "wis" | "cha";

export interface AfflictionEffectPayload {
  readonly abilityDamage?: Partial<Record<AfflictionAbilityKey, number>>;
  readonly abilityDrain?: Partial<Record<AfflictionAbilityKey, number>>;
  readonly hpDamage?: number;
  readonly conditions?: readonly PF1ConditionId[];
}

export interface AfflictionSpec {
  readonly id: string;
  readonly name: string;
  readonly kind: AfflictionKind;
  readonly saveType?: "fort" | "will" | "ref";
  readonly baseDc: number;
  /** Onset delay in rounds (`0` = immediate; first save triggers immediately when onset reaches `0`). */
  readonly onsetRounds?: number;
  /** Save cadence in rounds (`1` = 1/round for most poisons). */
  readonly frequencyRounds: number;
  /** Maximum duration in rounds (`null` for unbounded diseases/curses). */
  readonly maxDurationRounds?: number | null;
  /** Consecutive successful saves required to cure (`1` or `2`). */
  readonly consecutiveCuresRequired?: number;
  /** Primary/recurring effect applied on failed saves. */
  readonly effect: AfflictionEffectPayload;
  /** Optional initial effect (if distinct from secondary effect). */
  readonly initialEffect?: AfflictionEffectPayload;
  /** Poison stacking (CRB p. 558): defaults to `true` for poisons. */
  readonly isPoisonStackable?: boolean;
}

export interface AfflictionState {
  readonly spec: AfflictionSpec;
  readonly active: boolean;
  readonly cured: boolean;
  readonly expired: boolean;
  readonly doses: number;
  readonly currentDc: number;
  readonly onsetRemainingRounds: number;
  readonly nextSaveInRounds: number;
  readonly remainingDurationRounds: number | null;
  readonly consecutiveSaves: number;
  readonly failedSaveCount: number;
  readonly original_book_verified: false;
}

export interface AfflictionTickResult {
  readonly state: AfflictionState;
  readonly saveRequired: boolean;
  readonly saveDc: number;
  readonly saved: boolean | null;
  readonly blockedByImmunity: boolean;
  readonly curedThisTick: boolean;
  readonly expiredThisTick: boolean;
  readonly appliedEffect: AfflictionEffectPayload | null;
  readonly original_book_verified: false;
}

export function createAfflictionState(spec: AfflictionSpec): AfflictionState {
  const baseDc = finiteInt(spec.baseDc, 10, 1);
  const onset = finiteInt(spec.onsetRounds, 0, 0);
  const freq = Math.max(1, finiteInt(spec.frequencyRounds, 1, 1));
  const maxDur = spec.maxDurationRounds === null || spec.maxDurationRounds === undefined
    ? null
    : Math.max(1, finiteInt(spec.maxDurationRounds, 1, 1));
  return Object.freeze({
    spec: Object.freeze({
      ...spec,
      saveType: spec.saveType ?? "fort",
      onsetRounds: onset,
      frequencyRounds: freq,
      maxDurationRounds: maxDur,
      consecutiveCuresRequired: Math.max(1, finiteInt(spec.consecutiveCuresRequired, 1, 1)),
      isPoisonStackable: spec.isPoisonStackable ?? spec.kind === "poison",
    }),
    active: true,
    cured: false,
    expired: false,
    doses: 1,
    currentDc: baseDc,
    onsetRemainingRounds: onset,
    // When onset === 0, save triggers on the very first tick (nextSaveInRounds = 0).
    nextSaveInRounds: onset === 0 ? 0 : onset,
    remainingDurationRounds: maxDur,
    consecutiveSaves: 0,
    failedSaveCount: 0,
    original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
  });
}

/**
 * CRB p. 558 Poison Dose Stacking:
 * Each additional dose increases the save DC by `+2` and extends the remaining duration by
 * `+50%` of the poison's base duration (without spawning duplicate parallel affliction timers!).
 */
export function applyAdditionalPoisonDose(
  state: AfflictionState,
  additionalDoses = 1,
): AfflictionState {
  const extra = Math.max(1, finiteInt(additionalDoses, 1, 1));
  if (!state.active || state.spec.isPoisonStackable === false) {
    return state;
  }
  const baseDur = state.spec.maxDurationRounds;
  const addedDuration = baseDur !== null && baseDur !== undefined
    ? Math.floor(baseDur * 0.5) * extra
    : 0;
  const nextRemaining = state.remainingDurationRounds !== null
    ? state.remainingDurationRounds + addedDuration
    : null;

  return Object.freeze({
    ...state,
    doses: state.doses + extra,
    currentDc: state.currentDc + 2 * extra,
    remainingDurationRounds: nextRemaining,
  });
}

/**
 * Advances an affliction by 1 round:
 * - Onset expiry triggers the FIRST save immediately upon reaching `0` (no off-by-one wait!).
 * - Respects creature-type & explicit immunities (`poison`/`disease`/`curse`).
 * - Tracks consecutive successful saves toward `consecutiveCuresRequired`.
 * - Emits full `abilityDamage`, `abilityDrain`, `hpDamage`, and `conditions` payloads on failed saves.
 */
export function advanceAfflictionRound(
  state: AfflictionState,
  saveRoll?: number | null,
  options: {
    readonly creatureTypes?: Iterable<string>;
    readonly immunities?: Iterable<string>;
  } = {},
): AfflictionTickResult {
  if (!state.active) {
    return Object.freeze({
      state,
      saveRequired: false,
      saveDc: state.currentDc,
      saved: null,
      blockedByImmunity: false,
      curedThisTick: false,
      expiredThisTick: false,
      appliedEffect: null,
      original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const combinedImmunities = [
    ...(options.immunities ? Array.from(options.immunities) : []),
    ...(options.creatureTypes ? getCreatureTypeImmunities(options.creatureTypes) : []),
  ];
  if (isConditionOrTraitImmune(state.spec.kind, combinedImmunities)) {
    const immuneState: AfflictionState = Object.freeze({
      ...state,
      active: false,
      cured: true,
    });
    return Object.freeze({
      state: immuneState,
      saveRequired: false,
      saveDc: state.currentDc,
      saved: null,
      blockedByImmunity: true,
      curedThisTick: true,
      expiredThisTick: false,
      appliedEffect: null,
      original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
    });
  }

  // Handle onset countdown: when onset reaches 0 on THIS round, trigger the first save immediately!
  let nextOnset = state.onsetRemainingRounds;
  let saveDueNow = false;
  let nextSaveCountdown = state.nextSaveInRounds;

  if (nextOnset > 0) {
    nextOnset = Math.max(0, nextOnset - 1);
    if (nextOnset === 0) {
      saveDueNow = true;
      nextSaveCountdown = 0;
    } else {
      nextSaveCountdown = nextOnset;
    }
  } else {
    if (nextSaveCountdown <= 0) {
      saveDueNow = true;
    } else {
      nextSaveCountdown -= 1;
      if (nextSaveCountdown === 0) {
        saveDueNow = true;
      }
    }
  }

  if (!saveDueNow) {
    const nextRemaining = state.remainingDurationRounds !== null
      ? Math.max(0, state.remainingDurationRounds - 1)
      : null;
    const expired = nextRemaining === 0;
    const nextState: AfflictionState = Object.freeze({
      ...state,
      active: !expired,
      expired,
      onsetRemainingRounds: nextOnset,
      nextSaveInRounds: nextSaveCountdown,
      remainingDurationRounds: nextRemaining,
    });
    return Object.freeze({
      state: nextState,
      saveRequired: false,
      saveDc: state.currentDc,
      saved: null,
      blockedByImmunity: false,
      curedThisTick: false,
      expiredThisTick: expired,
      appliedEffect: null,
      original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
    });
  }

  // Save is due now
  if (!isFiniteNumber(saveRoll)) {
    return Object.freeze({
      state: Object.freeze({
        ...state,
        onsetRemainingRounds: 0,
        nextSaveInRounds: 0,
      }),
      saveRequired: true,
      saveDc: state.currentDc,
      saved: null,
      blockedByImmunity: false,
      curedThisTick: false,
      expiredThisTick: false,
      appliedEffect: null,
      original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const saved = Math.floor(saveRoll) >= state.currentDc;
  const curesNeeded = Math.max(1, state.spec.consecutiveCuresRequired ?? 1);
  const nextConsecutiveSaves = saved ? state.consecutiveSaves + 1 : 0;
  const cured = nextConsecutiveSaves >= curesNeeded;
  const nextFailedCount = saved ? state.failedSaveCount : state.failedSaveCount + 1;
  const nextRemaining = state.remainingDurationRounds !== null
    ? Math.max(0, state.remainingDurationRounds - 1)
    : null;
  const expired = !cured && nextRemaining === 0;
  const appliedEffect = !saved
    ? (state.failedSaveCount === 0 && state.spec.initialEffect ? state.spec.initialEffect : state.spec.effect)
    : null;

  const nextState: AfflictionState = Object.freeze({
    ...state,
    active: !cured && !expired,
    cured,
    expired,
    onsetRemainingRounds: 0,
    nextSaveInRounds: state.spec.frequencyRounds,
    remainingDurationRounds: nextRemaining,
    consecutiveSaves: nextConsecutiveSaves,
    failedSaveCount: nextFailedCount,
  });

  return Object.freeze({
    state: nextState,
    saveRequired: true,
    saveDc: state.currentDc,
    saved,
    blockedByImmunity: false,
    curedThisTick: cured,
    expiredThisTick: expired,
    appliedEffect,
    original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
  });
}

/* -------------------------------------------------------------------------- */
/*  6. Turn-Start UMR Tick Aggregator (Pure-TS Bridge for Clock Hooks)        */
/* -------------------------------------------------------------------------- */

export interface TurnStartUmrTicksInput {
  readonly regeneration?: RegenerationTickInput | null;
  readonly fastHealing?: FastHealingTickInput | null;
  readonly swarmAttack?: SwarmAttackInput | null;
  readonly breathWeapon?: Extract<MonsterSpecialAttackInput, { readonly kind: "breath-weapon" }> | null;
  readonly afflictions?: readonly {
    readonly state: AfflictionState;
    readonly saveRoll?: number | null;
    readonly creatureTypes?: Iterable<string>;
    readonly immunities?: Iterable<string>;
  }[];
}

export interface TurnStartUmrTicksResult {
  readonly regeneration: RegenerationTickResult | null;
  readonly fastHealing: FastHealingTickResult | null;
  readonly swarmAttack: SwarmAttackResult | null;
  readonly breathWeapon: Extract<MonsterSpecialAttackResult, { readonly kind: "breath-weapon" }> | null;
  readonly afflictions: readonly AfflictionTickResult[];
  readonly original_book_verified: false;
}

/**
 * Pure-TS turn-start UMR coordinator aggregating Regeneration, Fast Healing (with nonlethal & dead
 * guards), Swarm Distraction, Breath Weapon recharge decay, and AfflictionEngine round ticks.
 */
export function evaluateTurnStartUmrTicks(
  input: TurnStartUmrTicksInput,
): TurnStartUmrTicksResult {
  const regeneration = input.regeneration
    ? evaluateRegenerationTick({
      consumeCurrentTurnSuppression: true,
      ...input.regeneration,
    })
    : null;
  const fastHealing = input.fastHealing ? evaluateFastHealingTick(input.fastHealing) : null;
  const swarmAttack = input.swarmAttack ? evaluateSwarmAttack(input.swarmAttack) : null;
  const rawBreath = input.breathWeapon ? evaluateMonsterSpecialAttack(input.breathWeapon) : null;
  const breathWeapon = rawBreath?.kind === "breath-weapon" ? rawBreath : null;
  const afflictions = (input.afflictions ?? []).map((entry) =>
    advanceAfflictionRound(entry.state, entry.saveRoll, {
      creatureTypes: entry.creatureTypes,
      immunities: entry.immunities,
    }),
  );

  return Object.freeze({
    regeneration,
    fastHealing,
    swarmAttack,
    breathWeapon,
    afflictions: Object.freeze(afflictions),
    original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
  });
}
