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
import { mergeBleedAmounts } from "./conditions-next";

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
}

export interface RegenerationTickResult {
  readonly suppressed: boolean;
  readonly suppressedRoundsAfter: number;
  readonly triggeredBy: readonly string[];
  readonly amountHealed: number;
  readonly hpAfter: number;
  readonly canDieFromHpDamage: boolean;
  readonly isDead: boolean;
  readonly isUnconscious: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluates a creature's turn-start Regeneration tick (Bestiary p. 303).
 *
 * - Normalizes `suppressedBy` and incoming damage/trait tags with `normalizeDamageTrait`.
 * - Only hits dealing `> 0` damage suppress regeneration for 1 round.
 * - While active (`!suppressed`), creature heals up to `maxHp` and cannot die from HP damage.
 * - While suppressed, heals `0` and dies when `currentHp <= -conScore`.
 */
export function evaluateRegenerationTick(
  input: RegenerationTickInput,
): RegenerationTickResult {
  const currentHp = finiteSignedInt(input.currentHp, 0);
  const maxHp = finiteInt(input.maxHp, 0, 0);
  const conScore = finiteInt(input.conScore, 10, 0);
  const regenAmount = finiteInt(input.regenerationAmount, 0, 0);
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
  const suppressedRoundsAfter = newlySuppressed
    ? Math.max(1, priorSuppressedRounds - 1)
    : Math.max(0, priorSuppressedRounds - 1);

  if (suppressed || regenAmount <= 0) {
    return Object.freeze({
      suppressed,
      suppressedRoundsAfter,
      triggeredBy: Object.freeze(triggeredBy),
      amountHealed: 0,
      hpAfter: currentHp,
      canDieFromHpDamage: true,
      isDead: currentHp <= -conScore,
      isUnconscious: currentHp < 0,
      original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const amountHealed = Math.min(regenAmount, Math.max(0, maxHp - currentHp));
  const hpAfter = currentHp + amountHealed;

  return Object.freeze({
    suppressed: false,
    suppressedRoundsAfter: 0,
    triggeredBy: Object.freeze([]),
    amountHealed,
    hpAfter,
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
}

export interface FastHealingTickResult {
  readonly amountHealed: number;
  readonly hpAfter: number;
  readonly isDead: boolean;
  readonly stoppedBecauseDead: boolean;
  readonly original_book_verified: false;
}

/**
 * Evaluates a creature's turn-start Fast Healing tick (Bestiary p. 300).
 *
 * Fast healing stops immediately when dead (`isDead || currentHp <= -conScore`)
 * and never resurrects a dead creature.
 */
export function evaluateFastHealingTick(
  input: FastHealingTickInput,
): FastHealingTickResult {
  const currentHp = finiteSignedInt(input.currentHp, 0);
  const maxHp = finiteInt(input.maxHp, 0, 0);
  const conScore = finiteInt(input.conScore, 10, 0);
  const fastHealingAmount = finiteInt(input.fastHealingAmount, 0, 0);
  const isDead = Boolean(input.isDead) || currentHp <= -conScore;

  if (isDead) {
    return Object.freeze({
      amountHealed: 0,
      hpAfter: currentHp,
      isDead: true,
      stoppedBecauseDead: true,
      original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
    });
  }

  const amountHealed = Math.min(fastHealingAmount, Math.max(0, maxHp - currentHp));
  const hpAfter = currentHp + amountHealed;

  return Object.freeze({
    amountHealed,
    hpAfter,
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
  readonly weaponDamageMultiplier: 0 | 0.5;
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
  const mindAffectingSingleTargetApplies = Boolean(input.isHiveMindOrIntelligent);

  return Object.freeze({
    constituentSize,
    weaponDamageMultiplier,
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
}

export interface SwarmAttackResult {
  readonly autoHitsOccupiedSquares: true;
  readonly swarmDamageFormula: string;
  readonly distractionDc: number;
  readonly distractionSaveRoll: number | null;
  readonly distractionSaved: boolean | null;
  readonly conditionApplied: "nauseated" | null;
  readonly conditionDurationRounds: number;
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

  return Object.freeze({
    autoHitsOccupiedSquares: true,
    swarmDamageFormula: formula,
    distractionDc,
    distractionSaveRoll: roll,
    distractionSaved: saved,
    conditionApplied: nauseated ? "nauseated" : null,
    conditionDurationRounds: nauseated ? 1 : 0,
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
  readonly allAroundVision?: boolean;
}

export interface TargetSenseStateInput {
  readonly isInvisible?: boolean;
  readonly inMundaneDarkness?: boolean;
  readonly inMagicalDarkness?: boolean;
  readonly inDimLight?: boolean;
  readonly isTouchingGround?: boolean;
  readonly isLivingOrUndead?: boolean;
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
  const isTouchingGround = Boolean(target.isTouchingGround);
  const isLivingOrUndead = Boolean(target.isLivingOrUndead);
  const windDirection = normalizeWindDirection(target.windDirection);
  const cannotBeFlanked = Boolean(senses.allAroundVision);
  const effectiveScentRangeFt = computeEffectiveScentRangeFt(senses, windDirection);

  const baselineConcealment: 0 | 20 | 50 =
    isInvisible || inMagicalDarkness || inMundaneDarkness
      ? 50
      : inDimLight
        ? 20
        : 0;

  if (!isFiniteNumber(input.distanceFt) || input.distanceFt < 0) {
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

  const distanceFt = input.distanceFt;
  const blindsightFt = finiteInt(senses.blindsightFt, 0, 0);
  const blindsenseFt = finiteInt(senses.blindsenseFt, 0, 0);
  const tremorsenseFt = finiteInt(senses.tremorsenseFt, 0, 0);
  const lifesenseFt = finiteInt(senses.lifesenseFt, 0, 0);
  const darkvisionFt = finiteInt(senses.darkvisionFt, 0, 0);
  const seeInDarkness = Boolean(senses.seeInDarkness);
  const lowLightVision = Boolean(senses.lowLightVision);

  const sensesTriggered: string[] = [];
  const pinpointedBy: string[] = [];
  let detected = false;
  let pinpointed = false;
  let visualConcealmentNegated = false;

  // 1. Blindsight: pinpoints AND negates visual concealment within range.
  if (blindsightFt > 0 && distanceFt <= blindsightFt) {
    detected = true;
    pinpointed = true;
    visualConcealmentNegated = true;
    sensesTriggered.push("blindsight");
    pinpointedBy.push("blindsight");
  }

  // 2. Lifesense: pinpoints living/undead ONLY and negates visual darkness/invisibility.
  if (lifesenseFt > 0 && distanceFt <= lifesenseFt && isLivingOrUndead) {
    detected = true;
    pinpointed = true;
    visualConcealmentNegated = true;
    sensesTriggered.push("lifesense");
    pinpointedBy.push("lifesense");
  }

  // 3. Blindsense: pinpoints square, target STILL retains visual concealment.
  if (blindsenseFt > 0 && distanceFt <= blindsenseFt) {
    detected = true;
    pinpointed = true;
    sensesTriggered.push("blindsense");
    pinpointedBy.push("blindsense");
  }

  // 4. Tremorsense: pinpoints ONLY targets touching the ground; retains visual concealment.
  if (tremorsenseFt > 0 && distanceFt <= tremorsenseFt && isTouchingGround) {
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

  // 6. Visual senses (cannot defeat invisibility on their own).
  // Per CRB p. 195, dim light grants 20% concealment, NOT undetected status.
  const inDarkvisionRange = darkvisionFt > 0 && distanceFt <= darkvisionFt;
  const darknessPierced = !inMagicalDarkness
    ? (!inMundaneDarkness || seeInDarkness || inDarkvisionRange)
    : seeInDarkness;
  const dimLightPierced = !inDimLight || seeInDarkness || lowLightVision || inDarkvisionRange;
  const visualDetected = !isInvisible && darknessPierced;
  const visualClear = visualDetected && dimLightPierced;

  if (visualDetected) {
    detected = true;
    pinpointed = true;
    if (inMagicalDarkness && seeInDarkness) {
      sensesTriggered.push("see-in-darkness");
      pinpointedBy.push("see-in-darkness");
    } else if (inMundaneDarkness) {
      const label = seeInDarkness ? "see-in-darkness" : "darkvision";
      sensesTriggered.push(label);
      pinpointedBy.push(label);
    } else if (inDimLight && dimLightPierced) {
      const label = seeInDarkness
        ? "see-in-darkness"
        : lowLightVision
          ? "low-light-vision"
          : "darkvision";
      sensesTriggered.push(label);
      pinpointedBy.push(label);
    } else {
      sensesTriggered.push("normal-vision");
      pinpointedBy.push("normal-vision");
    }
  }

  const effectiveConcealmentPercent: 0 | 20 | 50 =
    visualConcealmentNegated || visualClear ? 0 : baselineConcealment;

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
  }
  | {
    readonly kind: "rake";
    readonly startedTurnGrappling?: boolean;
    readonly executingPounce?: boolean;
    readonly clawCount?: number;
  }
  | {
    readonly kind: "rend";
    readonly qualifyingHitsThisTurn: number;
    readonly alreadyTriggeredThisRound?: boolean;
    readonly damageFormula?: string;
  }
  | {
    readonly kind: "trample";
    readonly hitDice: number;
    readonly strMod: number;
    readonly attackerSizeRank: number;
    readonly targetSizeRank: number;
    readonly defenderTakesAoo?: boolean;
    readonly targetReflexSaveRoll?: number;
  }
  | {
    readonly kind: "swallow-whole";
    readonly targetIsGrappledOrPinned: boolean;
    readonly attackerSizeRank: number;
    readonly targetSizeRank: number;
    readonly naturalArmor: number;
    readonly monsterMaxHp: number;
    readonly weaponIsLightSlashingOrPiercing?: boolean;
    readonly damageDealtToStomach?: number;
  }
  | {
    readonly kind: "breath-weapon";
    readonly hitDice: number;
    readonly conMod: number;
    readonly rechargeRoundsRemaining?: number;
    readonly rechargeDurationRounds?: number;
    readonly targetReflexSaveRoll?: number;
  }
  | {
    readonly kind: "frightful-presence";
    readonly monsterHd: number;
    readonly targetHd: number;
    readonly chaMod: number;
    readonly targetImmuneFor24Hours?: boolean;
    readonly targetWillSaveRoll?: number;
  }
  | {
    readonly kind: "gaze";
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
  };

export type MonsterSpecialAttackResult =
  | {
    readonly kind: "grab";
    readonly eligible: boolean;
    readonly grappleCmbBonus: 0 | 4;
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
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "trample";
    readonly eligible: boolean;
    readonly reflexDc: number;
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
    readonly canCutOut: boolean;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "breath-weapon";
    readonly ready: boolean;
    readonly reflexDc: number;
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
    readonly willDc: number;
    readonly saved: boolean | null;
    readonly grants24HourImmunity: boolean;
    readonly conditionApplied: "shaken" | "panicked" | null;
    readonly original_book_verified: false;
  }
  | {
    readonly kind: "gaze";
    readonly stance: "normal" | "averting-eyes" | "closing-eyes";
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
    readonly cmdPenalty: number;
    readonly casterLevelPenalty: number;
    readonly maxHpPenalty: number;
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
      const effectiveGrappleCmb = isFiniteNumber(data.baseGrappleCmb)
        ? Math.floor(data.baseGrappleCmb) + grappleCmbBonus
        : null;
      return Object.freeze({
        kind: "grab",
        eligible,
        grappleCmbBonus,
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
      return Object.freeze({
        kind: "pounce",
        fullAttackOnCharge: true,
        triggered: Boolean(data.isCharging) && data.canFullAttack !== false,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "rake": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "rake" }>;
      const triggered = Boolean(data.startedTurnGrappling) || Boolean(data.executingPounce);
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
      const already = Boolean(data.alreadyTriggeredThisRound);
      const triggered = hits >= 2 && !already;
      const formula = typeof data.damageFormula === "string"
        ? data.damageFormula.trim()
        : "";
      return Object.freeze({
        kind: "rend",
        triggered,
        alreadyTriggeredAfter: already || triggered,
        damageFormula: triggered && formula.length > 0 ? formula : null,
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
      const eligible = Math.floor(data.targetSizeRank) < Math.floor(data.attackerSizeRank);
      const forfeitsSave = eligible && Boolean(data.defenderTakesAoo);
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
      const eligible =
        Boolean(data.targetIsGrappledOrPinned) &&
        Math.floor(data.targetSizeRank) < Math.floor(data.attackerSizeRank);
      const stomachAc = 10 + Math.floor(Math.max(0, Math.floor(data.naturalArmor)) / 2);
      const cutOutDamageThreshold = Math.max(1, Math.floor(Math.max(0, Math.floor(data.monsterMaxHp)) / 10));
      const canCutOut =
        Boolean(data.weaponIsLightSlashingOrPiercing) &&
        isFiniteNumber(data.damageDealtToStomach) &&
        Math.floor(data.damageDealtToStomach) >= cutOutDamageThreshold;

      return Object.freeze({
        kind: "swallow-whole",
        eligible,
        stomachAc,
        cutOutDamageThreshold,
        canCutOut,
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
      const rechargeRoundsBefore = finiteInt(data.rechargeRoundsRemaining, 0, 0);
      const rechargeDurationRounds = finiteInt(data.rechargeDurationRounds, 1, 0);
      const ready = rechargeRoundsBefore === 0;
      const rechargeRoundsAfterUse = ready ? rechargeDurationRounds : rechargeRoundsBefore;
      const rechargeRoundsAfterTick = ready ? 0 : Math.max(0, rechargeRoundsBefore - 1);

      let damageMultiplier: 0 | 0.5 | 1 | null;
      if (!ready) {
        damageMultiplier = 0;
      } else if (isFiniteNumber(data.targetReflexSaveRoll)) {
        damageMultiplier = Math.floor(data.targetReflexSaveRoll) >= reflexDc ? 0.5 : 1;
      } else {
        damageMultiplier = null;
      }

      return Object.freeze({
        kind: "breath-weapon",
        ready,
        reflexDc,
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
      const hdEligible = targetHd <= monsterHd;
      const eligible = hdEligible && !data.targetImmuneFor24Hours;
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
        willDc,
        saved,
        grants24HourImmunity: saved === true,
        conditionApplied,
        original_book_verified: UMR_ORIGINAL_BOOK_VERIFIED,
      });
    }

    case "gaze": {
      const data = input as Extract<MonsterSpecialAttackInput, { readonly kind: "gaze" }>;
      if (data.closingEyes) {
        return Object.freeze({
          kind: "gaze",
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
        cmdPenalty: -totalNegativeLevels,
        casterLevelPenalty: -totalNegativeLevels,
        maxHpPenalty: -5 * totalNegativeLevels,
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
  }
}
