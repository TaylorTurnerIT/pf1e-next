/**
 * Pure-TypeScript PF1e-Next Spell Defense, Concealment, Mirror Image,
 * Spell Turning & Persistent Hazard AoE Mechanics Engine (Wave C4, Part 1).
 *
 * Zero Foundry VTT globals — executes strictly in the domain layer with
 * deterministic injectable `CombatRng` support for reproducible headless tests.
 *
 * Enforced PF1e RAW rules (original_book_verified: false):
 * - Concealment & miss chance non-stacking (`max` wins, never sums) with exact
 *   bypass matrix (CRB p. 197, p. 249, p. 363, p. 471), melee `Blind-Fight`
 *   single reroll, and `attackerBlinded` 50% miss chance.
 * - `Mirror Image` figment cap (`[1, 8]`), hit selection `1d(images + 1)`,
 *   near-miss pop (`1..5`), and AoE / Magic Missile / True Seeing / Blindsight /
 *   closed-eyes bypasses (CRB p. 314).
 * - Protective buff immunities & non-stacking bonuses: `Freedom of Movement`,
 *   `Death Ward`, `Mind Blank`, `True Seeing`, and `Protection from Alignment`.
 * - `Spell Turning` (`1d4 + 6` levels), area/touch rejection, partial turning
 *   proportion, and CRB p. 346 resonance field table.
 * - Persistent terrain & hazard AoE evaluators: `black-tentacles`, `grease`,
 *   `web`, `entangle`, `cloudkill`, `wall-of-fire`, `wall-of-force`, and
 *   `wall-of-thorns`.
 */

import {
  createDefaultRng,
  rollDiceFormula,
  type CombatRng,
} from "./damage-pipeline";

export const SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED = false as const;

/* -------------------------------------------------------------------------- */
/*  Shared Fail-Closed Key Normalizers                                        */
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

function finiteOptionalInt(value: number | undefined): number | null {
  if (value === undefined || !Number.isFinite(value)) return null;
  return Math.floor(value);
}

/* -------------------------------------------------------------------------- */
/*  1. Concealment & Miss Chance (CRB p. 197)                                 */
/* -------------------------------------------------------------------------- */

export const CONCEALMENT_SOURCE_KINDS = [
  "blur",
  "displacement",
  "invisibility",
  "blink",
  "entropicShield",
  "dimLight",
  "darkness",
  "magicalDarkness",
  "customPercent",
] as const;

export type ConcealmentSourceKind = (typeof CONCEALMENT_SOURCE_KINDS)[number];

export const CONCEALMENT_ATTACK_MODES = [
  "melee",
  "ranged",
  "force",
  "area",
] as const;

export type ConcealmentAttackMode = (typeof CONCEALMENT_ATTACK_MODES)[number];

const CONCEALMENT_SOURCE_MAP: Readonly<Record<string, ConcealmentSourceKind>> = {
  blur: "blur",
  displacement: "displacement",
  invisibility: "invisibility",
  invisible: "invisibility",
  blink: "blink",
  entropicshield: "entropicShield",
  dimlight: "dimLight",
  darkness: "darkness",
  magicaldarkness: "magicalDarkness",
  deeperdarkness: "magicalDarkness",
  custompercent: "customPercent",
  custom: "customPercent",
};

const ATTACK_MODE_MAP: Readonly<Record<string, ConcealmentAttackMode>> = {
  melee: "melee",
  ranged: "ranged",
  force: "force",
  area: "area",
};

export function normalizeConcealmentSourceKind(raw: string): ConcealmentSourceKind | null {
  return CONCEALMENT_SOURCE_MAP[collapseToken(raw)] ?? null;
}

export function normalizeAttackMode(raw: string): ConcealmentAttackMode | null {
  return ATTACK_MODE_MAP[collapseToken(raw)] ?? null;
}

export interface ConcealmentSourceSpec {
  readonly kind: ConcealmentSourceKind;
  /** Used for `customPercent`; optional override (clamped `0..100`) for other sources. */
  readonly percent?: number;
  readonly label?: string;
}

export interface ConcealmentAttackerCounters {
  readonly trueSeeing?: boolean;
  readonly seeInvisibility?: boolean;
  readonly seeEthereal?: boolean;
  readonly blindsight?: boolean;
  readonly seeInDarkness?: boolean;
  readonly darkvision?: boolean;
  readonly lowLightVision?: boolean;
  readonly targetGlitterdustedOrFaerieFired?: boolean;
  readonly seekingWeapon?: boolean;
  readonly ghostTouch?: boolean;
  readonly blindFight?: boolean;
  readonly attackerBlinded?: boolean;
}

export interface ConcealmentEvaluationInput {
  readonly sources: readonly ConcealmentSourceSpec[];
  readonly attackMode: ConcealmentAttackMode;
  /** True when a force/ranged spell requires an attack roll (e.g. force ray vs Entropic Shield, CRB p. 278). */
  readonly requiresAttackRoll?: boolean;
  readonly counters?: ConcealmentAttackerCounters;
  readonly rng?: CombatRng;
}

export interface EvaluatedConcealmentSource {
  readonly kind: ConcealmentSourceKind | "attackerBlinded";
  readonly label: string;
  readonly basePercent: number;
  readonly effectivePercent: number;
  readonly bypassedBy: readonly string[];
  readonly applicable: boolean;
}

export interface ConcealmentEvaluationResult {
  readonly attackMode: ConcealmentAttackMode;
  /** Strict `max` across all remaining un-bypassed concealment sources (never summed). */
  readonly effectiveMissChance: number;
  readonly dominantSource: ConcealmentSourceKind | "attackerBlinded" | null;
  readonly evaluatedSources: readonly EvaluatedConcealmentSource[];
  readonly blindFightEligible: boolean;
  /** Final miss probability in `[0, 1]` after accounting for melee `Blind-Fight` reroll. */
  readonly effectiveProbabilityAfterBlindFight: number;
  readonly roll: number | null;
  readonly blindFightReroll: number | null;
  /** `true` if missed, `false` if overcome or 0% miss chance, `null` if >0% and no `rng` provided. */
  readonly missed: boolean | null;
  readonly original_book_verified: false;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.floor(value)));
}

function defaultConcealmentPercent(kind: ConcealmentSourceKind): number {
  switch (kind) {
    case "blur":
    case "entropicShield":
    case "dimLight":
      return 20;
    case "displacement":
    case "invisibility":
    case "blink":
    case "darkness":
    case "magicalDarkness":
      return 50;
    case "customPercent":
      return 0;
  }
}

/**
 * Evaluates PF1e concealment & miss chance (CRB p. 197) with strict `max`-wins
 * non-stacking, exact visual/magical/ethereal bypass matrix, melee `Blind-Fight`
 * reroll, and optional deterministic rolling via `CombatRng`.
 */
export function evaluateConcealmentMissChance(
  input: ConcealmentEvaluationInput,
): ConcealmentEvaluationResult {
  const counters = input.counters ?? {};
  const attackMode = input.attackMode;
  const isArea = attackMode === "area";
  const isRangedSeeking = Boolean(
    counters.seekingWeapon && (attackMode === "ranged" || (attackMode === "force" && input.requiresAttackRoll === true)),
  );

  const evaluatedSources: EvaluatedConcealmentSource[] = [];
  let maxBlinkVisualPercent = 0;
  let maxBlinkEtherealPercent = 0;

  for (const src of input.sources) {
    const basePercent = clampPercent(src.percent ?? defaultConcealmentPercent(src.kind));
    const label = src.label ?? src.kind;
    const bypassedBy: string[] = [];

    if (isArea) {
      evaluatedSources.push({
        kind: src.kind,
        label,
        basePercent,
        effectivePercent: 0,
        bypassedBy: ["area-attack"],
        applicable: false,
      });
      continue;
    }

    let effectivePercent = basePercent;
    let applicable = basePercent > 0;

    switch (src.kind) {
      case "blur":
      case "displacement": {
        if (counters.blindsight) bypassedBy.push("blindsight");
        if (counters.trueSeeing) bypassedBy.push("trueSeeing");
        if (isRangedSeeking) bypassedBy.push("seekingWeapon");
        if (bypassedBy.length > 0) effectivePercent = 0;
        break;
      }

      case "invisibility": {
        if (counters.blindsight) bypassedBy.push("blindsight");
        if (counters.trueSeeing) bypassedBy.push("trueSeeing");
        if (counters.seeInvisibility) bypassedBy.push("seeInvisibility");
        if (counters.targetGlitterdustedOrFaerieFired) {
          bypassedBy.push("targetGlitterdustedOrFaerieFired");
        }
        if (isRangedSeeking) bypassedBy.push("seekingWeapon");
        if (bypassedBy.length > 0) effectivePercent = 0;
        break;
      }

      case "blink": {
        const canSeeEtherealOrInvis = Boolean(
          counters.trueSeeing || counters.seeInvisibility || counters.seeEthereal,
        );
        const canStrikeEthereal = attackMode === "force" || Boolean(counters.ghostTouch);
        let blinkVisual = 0;
        let blinkEthereal = 0;

        if (canSeeEtherealOrInvis && canStrikeEthereal) {
          effectivePercent = 0;
          bypassedBy.push(
            counters.ghostTouch
              ? "ghostTouch+seeInvisibleOrEthereal"
              : "force+seeInvisibleOrEthereal",
          );
        } else if (canSeeEtherealOrInvis) {
          // Visual/invisibility component pierced; 20% ethereal Blink miss chance remains (CRB p. 249).
          blinkEthereal = Math.min(basePercent, 20);
          effectivePercent = blinkEthereal;
          if (counters.trueSeeing) bypassedBy.push("trueSeeing(visual-only)");
          if (counters.seeInvisibility) bypassedBy.push("seeInvisibility(visual-only)");
          if (counters.seeEthereal) bypassedBy.push("seeEthereal(visual-only)");
        } else if (canStrikeEthereal) {
          // Force / Ghost Touch strikes ethereal creatures; 20% visual miss chance still remains (CRB pp. 249, 469).
          blinkVisual = Math.min(basePercent, 20);
          effectivePercent = blinkVisual;
          if (attackMode === "force") bypassedBy.push("force(ethereal-only)");
          if (counters.ghostTouch) bypassedBy.push("ghostTouch(ethereal-only)");
        } else if (isRangedSeeking) {
          // Seeking negates concealment component; ethereal 20% still remains unless Force/Ghost Touch + see invis/ethereal.
          blinkEthereal = Math.min(basePercent, 20);
          effectivePercent = blinkEthereal;
          bypassedBy.push("seekingWeapon(concealment-only)");
        } else {
          // CRB p. 249 & Bestiary 1 p. 298: Blindsight cannot perceive ethereal creatures and does NOT reduce Blink's 50% miss chance.
          // Split Blink's visual concealment component from its independent 20% ethereal phase miss chance so
          // Blink + Displacement (50% visual) yields 1 - (1 - 0.50) * (1 - 0.20) = 60% (NOT 75%!).
          blinkEthereal = Math.min(basePercent, 20);
          if (basePercent > blinkEthereal && blinkEthereal < 100) {
            blinkVisual = ((basePercent / 100 - blinkEthereal / 100) / (1 - blinkEthereal / 100)) * 100;
          }
          effectivePercent = basePercent;
        }

        if (blinkVisual > maxBlinkVisualPercent) maxBlinkVisualPercent = blinkVisual;
        if (blinkEthereal > maxBlinkEtherealPercent) maxBlinkEtherealPercent = blinkEthereal;
        break;
      }

      case "entropicShield": {
        const appliesToAttack = attackMode === "ranged" || (attackMode === "force" && input.requiresAttackRoll === true);
        if (!appliesToAttack) {
          applicable = false;
          effectivePercent = 0;
          bypassedBy.push(`not-ranged(${attackMode})`);
        } else if (isRangedSeeking) {
          // Entropic Shield is a chaotic deflection field (CRB p. 278), not visual concealment; blindsight does NOT pierce it.
          bypassedBy.push("seekingWeapon");
          effectivePercent = 0;
        }
        break;
      }

      case "dimLight": {
        if (counters.blindsight) bypassedBy.push("blindsight");
        if (counters.lowLightVision) bypassedBy.push("lowLightVision");
        if (counters.darkvision) bypassedBy.push("darkvision");
        if (counters.seeInDarkness) bypassedBy.push("seeInDarkness");
        if (counters.trueSeeing) bypassedBy.push("trueSeeing");
        if (isRangedSeeking) bypassedBy.push("seekingWeapon");
        if (bypassedBy.length > 0) effectivePercent = 0;
        break;
      }

      case "darkness": {
        if (counters.blindsight) bypassedBy.push("blindsight");
        if (counters.darkvision) bypassedBy.push("darkvision");
        if (counters.seeInDarkness) bypassedBy.push("seeInDarkness");
        if (counters.trueSeeing) bypassedBy.push("trueSeeing");
        if (isRangedSeeking) bypassedBy.push("seekingWeapon");
        if (bypassedBy.length > 0) effectivePercent = 0;
        break;
      }

      case "magicalDarkness": {
        if (counters.blindsight) bypassedBy.push("blindsight");
        if (counters.seeInDarkness) bypassedBy.push("seeInDarkness");
        if (counters.trueSeeing) bypassedBy.push("trueSeeing");
        if (isRangedSeeking) bypassedBy.push("seekingWeapon");
        if (bypassedBy.length > 0) effectivePercent = 0;
        break;
      }

      case "customPercent": {
        if (counters.blindsight) bypassedBy.push("blindsight");
        if (isRangedSeeking) bypassedBy.push("seekingWeapon");
        if (bypassedBy.length > 0) effectivePercent = 0;
        break;
      }
    }

    evaluatedSources.push({
      kind: src.kind,
      label,
      basePercent,
      effectivePercent,
      bypassedBy,
      applicable,
    });
  }

  // Attacker blinded imposes 50% miss chance unless blindsight (or area attack, or ranged seeking weapon).
  if (counters.attackerBlinded) {
    const bypassedBy: string[] = [];
    if (isArea) bypassedBy.push("area-attack");
    if (counters.blindsight) bypassedBy.push("blindsight");
    if (isRangedSeeking) bypassedBy.push("seekingWeapon");
    evaluatedSources.push({
      kind: "attackerBlinded",
      label: "Attacker Blinded",
      basePercent: 50,
      effectivePercent: bypassedBy.length > 0 ? 0 : 50,
      bypassedBy,
      applicable: !isArea,
    });
  }

  // Strict max-wins non-stacking across visual concealment sources (CRB p. 197), while Blink's
  // ethereal phase miss chance (CRB p. 249) combines independently with visual concealment:
  // 1 - (1 - max(visual_concealment, blink_visual)) * (1 - blink_ethereal).
  let maxConcealmentPercent = 0;
  let dominantConcealmentSource: ConcealmentSourceKind | "attackerBlinded" | null = null;
  let maxBlinkEffectivePercent = 0;

  for (const src of evaluatedSources) {
    if (src.kind === "blink") {
      if (src.effectivePercent > maxBlinkEffectivePercent) {
        maxBlinkEffectivePercent = src.effectivePercent;
      }
    } else if (src.effectivePercent > maxConcealmentPercent) {
      maxConcealmentPercent = src.effectivePercent;
      dominantConcealmentSource = src.kind;
    }
  }

  const combinedVisualPercent = Math.max(maxConcealmentPercent, maxBlinkVisualPercent);
  let effectiveMissChance = 0;
  let dominantSource: ConcealmentSourceKind | "attackerBlinded" | null = null;
  if (combinedVisualPercent > 0 || maxBlinkEtherealPercent > 0) {
    effectiveMissChance = Math.round(
      (1 - (1 - combinedVisualPercent / 100) * (1 - maxBlinkEtherealPercent / 100)) * 100,
    );
    if (maxBlinkEffectivePercent > 0 && maxConcealmentPercent > 0) {
      dominantSource = maxBlinkEffectivePercent >= maxConcealmentPercent ? "blink" : dominantConcealmentSource;
    } else if (maxBlinkEffectivePercent > 0) {
      dominantSource = "blink";
    } else {
      dominantSource = dominantConcealmentSource;
    }
  }

  // CRB p. 249: Blind-Fight does NOT reroll Blink's ethereal miss chance, but STILL works in melee
  // against non-Blink visual concealment even when Blink is simultaneously active!
  const blindFightEligible = Boolean(
    counters.blindFight &&
      attackMode === "melee" &&
      maxConcealmentPercent > 0,
  );
  const rawProb = effectiveMissChance / 100;
  let effectiveProbabilityAfterBlindFight = rawProb;
  if (blindFightEligible) {
    const pNonBlinkAfterBf = (maxConcealmentPercent / 100) * (maxConcealmentPercent / 100);
    if (maxBlinkEtherealPercent > 0) {
      // Visual concealment rerolled by Blind-Fight (if non-blink concealment dominates),
      // combined independently with Blink's non-rerollable ethereal phase miss chance.
      const pVisualAfterBf = maxConcealmentPercent >= maxBlinkVisualPercent
        ? pNonBlinkAfterBf
        : Math.max(pNonBlinkAfterBf, maxBlinkVisualPercent / 100);
      effectiveProbabilityAfterBlindFight = 1 - (1 - pVisualAfterBf) * (1 - maxBlinkEtherealPercent / 100);
    } else {
      effectiveProbabilityAfterBlindFight = pNonBlinkAfterBf;
    }
  }

  let roll: number | null = null;
  let blindFightReroll: number | null = null;
  let missed: boolean | null = effectiveMissChance === 0 ? false : null;

  if (effectiveMissChance > 0 && input.rng) {
    if (blindFightEligible && maxBlinkEtherealPercent > 0) {
      // Roll visual concealment (with Blind-Fight reroll), then independent ethereal phase roll
      const visualThreshold = Math.round(combinedVisualPercent);
      roll = Math.max(1, Math.min(100, Math.floor(input.rng.rollDie(100, "concealment"))));
      let visualMiss = roll <= visualThreshold;
      if (visualMiss) {
        blindFightReroll = Math.max(
          1,
          Math.min(100, Math.floor(input.rng.rollDie(100, "concealment-blind-fight"))),
        );
        visualMiss = blindFightReroll <= visualThreshold;
      }
      if (visualMiss) {
        missed = true;
      } else {
        const etherealRoll = Math.max(1, Math.min(100, Math.floor(input.rng.rollDie(100, "blink-ethereal"))));
        missed = etherealRoll <= maxBlinkEtherealPercent;
      }
    } else {
      roll = Math.max(1, Math.min(100, Math.floor(input.rng.rollDie(100, "concealment"))));
      let didMiss = roll <= effectiveMissChance;
      if (didMiss && blindFightEligible) {
        blindFightReroll = Math.max(
          1,
          Math.min(100, Math.floor(input.rng.rollDie(100, "concealment-blind-fight"))),
        );
        didMiss = blindFightReroll <= effectiveMissChance;
      }
      missed = didMiss;
    }
  }

  return {
    attackMode,
    effectiveMissChance,
    dominantSource,
    evaluatedSources,
    blindFightEligible,
    effectiveProbabilityAfterBlindFight,
    roll,
    blindFightReroll,
    missed,
    original_book_verified: SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED,
  };
}

/* -------------------------------------------------------------------------- */
/*  2. Mirror Image (CRB p. 314)                                              */
/* -------------------------------------------------------------------------- */

export type MirrorImageOutcome =
  | "bypassed-hits-real"
  | "hits-real"
  | "hits-image"
  | "near-miss-pops-image"
  | "miss-all";

export type MirrorImageBypassReason =
  | "no-images"
  | "area-effect"
  | "magic-missile"
  | "true-seeing"
  | "blindsight"
  | "attacker-eyes-closed-or-blinded"
  | "target-invisible"
  | null;

export interface MirrorImageHitInput {
  readonly currentImages: number;
  readonly attackHitsTargetAc: boolean;
  /** Margin by which the attack missed the target AC (e.g., `ac - totalAttack`). */
  readonly missMargin?: number;
  readonly isAreaEffect?: boolean;
  readonly isMagicMissile?: boolean;
  readonly attackerHasTrueSeeing?: boolean;
  readonly attackerHasBlindsight?: boolean;
  readonly attackerEyesClosedOrBlinded?: boolean;
  /** True when the target is invisible (CRB p. 314: Mirror Image has no effect if attacker cannot see target). */
  readonly targetInvisible?: boolean;
  /** True when the target is hidden / unseen by the attacker (CRB p. 314). */
  readonly targetHidden?: boolean;
  /** True when the attacker has See Invisibility or another effect revealing an invisible target. */
  readonly attackerSeesInvisible?: boolean;
  readonly rng?: CombatRng;
}

export interface MirrorImageHitResult {
  readonly outcome: MirrorImageOutcome;
  readonly imagesBefore: number;
  readonly imagesRemaining: number;
  readonly imagesDestroyed: number;
  readonly popped: boolean;
  readonly roll: number | null;
  readonly dieSides: number | null;
  readonly bypassReason: MirrorImageBypassReason;
  /** True when closed eyes / blinded skipped Mirror Image and must hand off to 50% concealment. */
  readonly requiresConcealmentHandoff: boolean;
  readonly original_book_verified: false;
}

/**
 * Computes initial `Mirror Image` figment count per CRB p. 314:
 * `min(8, clamp(d4Roll, 1..4) + floor(max(1, casterLevel) / 3))`.
 */
export function computeMirrorImageCount(casterLevel: number, d4Roll: number): number {
  const clampedRoll = Math.max(1, Math.min(4, finiteInt(d4Roll, 1, 1)));
  const cl = finiteInt(casterLevel, 1, 1);
  return Math.min(8, clampedRoll + Math.floor(cl / 3));
}

/**
 * Resolves an attack against `Mirror Image` (CRB p. 314).
 *
 * - Caps `images` to `[0, 8]`.
 * - Bypassed (`"bypassed-hits-real"` on hit/auto-hit, `"miss-all"` on miss) by
 *   `images === 0`, area effects, `Magic Missile`, `True Seeing`, `Blindsight`,
 *   or closed eyes / blinded attacker (which flags `requiresConcealmentHandoff: true`
 *   only when not already overridden by blindsight, area effect, or Magic Missile).
 * - Hit: rolls `1..(images + 1)`; `1` strikes the real target, `2..N` pops 1 image.
 * - Miss by `1..5`: near-miss destroys 1 image. Miss by `> 5`: misses everything.
 */
export function evaluateMirrorImageHit(
  input: MirrorImageHitInput,
): MirrorImageHitResult {
  const images = Math.min(8, finiteInt(input.currentImages, 0, 0));
  // CRB p. 314: See Invisibility pierces invisibility ONLY — never mundane Stealth (`targetHidden`)!
  const invisibleUnseen = Boolean(input.targetInvisible && !input.attackerSeesInvisible);
  const hiddenUnseen = Boolean(input.targetHidden);
  const targetUnseen = invisibleUnseen || hiddenUnseen;
  const requiresConcealmentHandoff = Boolean(
    (input.attackerEyesClosedOrBlinded || targetUnseen) &&
      !input.attackerHasTrueSeeing &&
      !input.attackerHasBlindsight &&
      !input.isAreaEffect &&
      !input.isMagicMissile,
  );

  let bypassReason: MirrorImageBypassReason = null;
  if (images === 0) {
    bypassReason = "no-images";
  } else if (input.isAreaEffect) {
    bypassReason = "area-effect";
  } else if (input.isMagicMissile) {
    bypassReason = "magic-missile";
  } else if (input.attackerHasTrueSeeing) {
    bypassReason = "true-seeing";
  } else if (input.attackerHasBlindsight) {
    bypassReason = "blindsight";
  } else if (input.attackerEyesClosedOrBlinded) {
    bypassReason = "attacker-eyes-closed-or-blinded";
  } else if (targetUnseen) {
    bypassReason = "target-invisible";
  }

  if (bypassReason !== null) {
    const bypassOutcome: MirrorImageOutcome =
      !input.attackHitsTargetAc && !input.isAreaEffect && !input.isMagicMissile
        ? "miss-all"
        : "bypassed-hits-real";
    return {
      outcome: bypassOutcome,
      imagesBefore: images,
      imagesRemaining: images,
      imagesDestroyed: 0,
      popped: false,
      roll: null,
      dieSides: null,
      bypassReason,
      requiresConcealmentHandoff,
      original_book_verified: SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED,
    };
  }

  if (input.attackHitsTargetAc) {
    const rng = input.rng ?? createDefaultRng();
    const dieSides = images + 1;
    const rawRoll = rng.rollDie(dieSides, "mirror-image");
    const roll = Math.max(1, Math.min(dieSides, finiteInt(rawRoll, 1, 1)));
    if (roll === 1) {
      return {
        outcome: "hits-real",
        imagesBefore: images,
        imagesRemaining: images,
        imagesDestroyed: 0,
        popped: false,
        roll,
        dieSides,
        bypassReason: null,
        requiresConcealmentHandoff: false,
        original_book_verified: SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED,
      };
    }
    return {
      outcome: "hits-image",
      imagesBefore: images,
      imagesRemaining: images - 1,
      imagesDestroyed: 1,
      popped: true,
      roll,
      dieSides,
      bypassReason: null,
      requiresConcealmentHandoff: false,
      original_book_verified: SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED,
    };
  }

  const margin = finiteOptionalInt(input.missMargin);
  if (margin !== null && margin >= 1 && margin <= 5) {
    return {
      outcome: "near-miss-pops-image",
      imagesBefore: images,
      imagesRemaining: images - 1,
      imagesDestroyed: 1,
      popped: true,
      roll: null,
      dieSides: null,
      bypassReason: null,
      requiresConcealmentHandoff: false,
      original_book_verified: SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED,
    };
  }

  return {
    outcome: "miss-all",
    imagesBefore: images,
    imagesRemaining: images,
    imagesDestroyed: 0,
    popped: false,
    roll: null,
    dieSides: null,
    bypassReason: null,
    requiresConcealmentHandoff: false,
    original_book_verified: SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED,
  };
}

/* -------------------------------------------------------------------------- */
/*  3. Protective Buff Immunities & Non-Stacking Bonuses                      */
/* -------------------------------------------------------------------------- */

export const PROTECTION_ALIGNMENT_KEYS = [
  "evil",
  "good",
  "law",
  "chaos",
] as const;

export type ProtectionAlignmentKey = (typeof PROTECTION_ALIGNMENT_KEYS)[number];

const ALIGNMENT_KEY_MAP: Readonly<Record<string, ProtectionAlignmentKey>> = {
  evil: "evil",
  good: "good",
  law: "law",
  lawful: "law",
  chaos: "chaos",
  chaotic: "chaos",
};

export function normalizeAlignmentKey(raw: string): ProtectionAlignmentKey | null {
  return ALIGNMENT_KEY_MAP[collapseToken(raw)] ?? null;
}

/**
 * Extracts canonical alignment axes (`evil`, `good`, `law`, `chaos`) from codes
 * like `"CE"`, `"LG"`, `"chaotic evil"`, or arrays of alignment strings.
 * Unknown tokens are ignored (fail-closed).
 */
export function parseAlignmentAxes(
  raw: string | readonly string[] | null | undefined,
): readonly ProtectionAlignmentKey[] {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const axes = new Set<ProtectionAlignmentKey>();

  for (const entry of items) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim().toLowerCase();
    if (!trimmed) continue;

    // Two-letter PF1e shorthand codes (LG, NG, CG, LN, TN, CN, LE, NE, CE).
    if (/^[lnc][gne]$/.test(trimmed)) {
      if (trimmed[0] === "l") axes.add("law");
      if (trimmed[0] === "c") axes.add("chaos");
      if (trimmed[1] === "g") axes.add("good");
      if (trimmed[1] === "e") axes.add("evil");
      continue;
    }

    const parts = trimmed.split(/[\s,/_-]+/).filter(Boolean);
    for (const part of parts) {
      const normalized = normalizeAlignmentKey(part);
      if (normalized) axes.add(normalized);
    }
  }

  return Array.from(axes);
}

export interface SpellDefenseProtectionInput {
  readonly freedomOfMovement?: boolean;
  readonly deathWard?: boolean;
  readonly mindBlank?: boolean;
  readonly trueSeeing?: boolean;
  /** Active `Protection from <Alignment>` spell(s). */
  readonly protectionFromAlignment?: readonly ProtectionAlignmentKey[] | ProtectionAlignmentKey | null;
  /** Optional attacker/effect alignment to evaluate conditional `Protection from Alignment` clauses. */
  readonly sourceAlignment?: string | readonly string[] | null;
  /** Existing deflection AC bonus for non-stacking resolution against `Protection from Alignment` (`+2`). */
  readonly existingDeflectionAcBonus?: number;
  /** Existing resistance save bonus for non-stacking resolution against `Protection` (`+2`) / `Mind Blank` (`+8`). */
  readonly existingResistanceSaveBonus?: number;
}

export interface ProtectionFromAlignmentResult {
  readonly active: boolean;
  readonly protectedAlignments: readonly ProtectionAlignmentKey[];
  readonly sourceAlignmentAxes: readonly ProtectionAlignmentKey[];
  /** `true` if `sourceAlignment` matched a protected axis, `false` if non-matching, `null` if no source alignment supplied. */
  readonly matchesSourceAlignment: boolean | null;
  readonly deflectionAcBonus: number;
  readonly effectiveDeflectionAcBonus: number;
  readonly deflectionAcBonusAdded: number;
  readonly resistanceSaveBonus: number;
  readonly effectiveResistanceSaveBonus: number;
  readonly resistanceSaveBonusAdded: number;
  readonly blocksMentalControl: boolean;
  readonly blocksSummonedNaturalAttacks: boolean;
}

export interface SpellDefenseProtectionsResult {
  readonly freedomOfMovement: {
    readonly active: boolean;
    readonly blocksGrapple: boolean;
    readonly blocksParalysis: boolean;
    readonly blocksEntangleWeb: boolean;
    readonly ignoresDifficultTerrain: boolean;
  };
  readonly deathWard: {
    readonly active: boolean;
    /** PF1e CRB p. 264: Death Ward grants +4 morale on saves vs death effects (NOT immunity). */
    readonly blocksDeathEffects: boolean;
    readonly blocksEnergyDrain: boolean;
    readonly blocksNegativeEnergy: boolean;
    readonly moraleBonusVsDeathEffects: number;
    readonly moraleBonusVsNegativeEnergy: number;
  };
  readonly mindBlank: {
    readonly active: boolean;
    /** PF1e CRB p. 314: Mind Blank grants +8 resistance on saves vs mind-affecting (NOT immunity). */
    readonly blocksMindAffecting: boolean;
    readonly blocksInfoDivination: boolean;
    readonly resistanceBonusVsMindAffecting: number;
    readonly effectiveResistanceBonusVsMindAffecting: number;
    readonly resistanceBonusAddedVsMindAffecting: number;
  };
  readonly trueSeeing: {
    readonly active: boolean;
    readonly piercesIllusions: boolean;
    readonly piercesPolymorph: boolean;
    readonly piercesMagicalDarkness: boolean;
  };
  readonly protectionFromAlignment: ProtectionFromAlignmentResult;
  readonly original_book_verified: false;
}

/**
 * Evaluates active PF1e protective spell immunities and enforces typed
 * non-stacking for deflection AC (`Protection from Alignment`) and resistance
 * save bonuses (`Protection from Alignment` `+2`, `Mind Blank` `+8`).
 */
export function evaluateSpellDefenseProtections(
  input: SpellDefenseProtectionInput,
): SpellDefenseProtectionsResult {
  const fom = Boolean(input.freedomOfMovement);
  const dw = Boolean(input.deathWard);
  const mb = Boolean(input.mindBlank);
  const ts = Boolean(input.trueSeeing);

  const rawProts = input.protectionFromAlignment;
  const protList: ProtectionAlignmentKey[] = [];
  if (rawProts) {
    const arr = Array.isArray(rawProts) ? rawProts : [rawProts];
    const seen = new Set<ProtectionAlignmentKey>();
    for (const p of arr) {
      const norm = normalizeAlignmentKey(p);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        protList.push(norm);
      }
    }
  }

  const existingDeflection = finiteInt(input.existingDeflectionAcBonus, 0, 0);
  const existingResistance = finiteInt(input.existingResistanceSaveBonus, 0, 0);

  const protActive = protList.length > 0;
  const hasSourceAlignment = input.sourceAlignment !== undefined && input.sourceAlignment !== null;
  const sourceAxes = hasSourceAlignment ? parseAlignmentAxes(input.sourceAlignment) : [];
  const matchesSourceAlignment: boolean | null = !protActive
    ? false
    : hasSourceAlignment
      ? sourceAxes.some((axis) => protList.includes(axis))
      : null;

  const protApplies = protActive && matchesSourceAlignment === true;
  const protDeflection = protApplies ? 2 : 0;
  const protResistance = protApplies ? 2 : 0;
  const effectiveDeflection = Math.max(existingDeflection, protDeflection);
  const effectiveProtResistance = Math.max(existingResistance, protResistance);

  const mbResistance = mb ? 8 : 0;
  const mbBaselineResistance = Math.max(existingResistance, protResistance);
  const effectiveMbResistance = mb
    ? Math.max(mbBaselineResistance, mbResistance)
    : existingResistance;
  const mbResistanceAdded = mb
    ? Math.max(0, effectiveMbResistance - mbBaselineResistance)
    : 0;

  return {
    freedomOfMovement: {
      active: fom,
      blocksGrapple: fom,
      blocksParalysis: fom,
      blocksEntangleWeb: fom,
      ignoresDifficultTerrain: fom,
    },
    deathWard: {
      active: dw,
      // PF1e CRB p. 264: +4 morale bonus on saves vs death effects (NOT immunity); immune to energy drain & negative energy.
      blocksDeathEffects: false,
      blocksEnergyDrain: dw,
      blocksNegativeEnergy: dw,
      moraleBonusVsDeathEffects: dw ? 4 : 0,
      moraleBonusVsNegativeEnergy: 0,
    },
    mindBlank: {
      active: mb,
      // PF1e CRB p. 314: +8 resistance bonus on saves vs mind-affecting (NOT 3.5e immunity); blocks info divination.
      blocksMindAffecting: false,
      blocksInfoDivination: mb,
      resistanceBonusVsMindAffecting: mbResistance,
      effectiveResistanceBonusVsMindAffecting: effectiveMbResistance,
      resistanceBonusAddedVsMindAffecting: mbResistanceAdded,
    },
    trueSeeing: {
      active: ts,
      piercesIllusions: ts,
      piercesPolymorph: ts,
      piercesMagicalDarkness: ts,
    },
    protectionFromAlignment: {
      active: protActive,
      protectedAlignments: protList,
      sourceAlignmentAxes: sourceAxes,
      matchesSourceAlignment,
      deflectionAcBonus: protDeflection,
      effectiveDeflectionAcBonus: effectiveDeflection,
      deflectionAcBonusAdded: Math.max(0, effectiveDeflection - existingDeflection),
      resistanceSaveBonus: protResistance,
      effectiveResistanceSaveBonus: effectiveProtResistance,
      resistanceSaveBonusAdded: Math.max(0, effectiveProtResistance - existingResistance),
      blocksMentalControl: protApplies,
      blocksSummonedNaturalAttacks: protApplies,
    },
    original_book_verified: SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED,
  };
}

/* -------------------------------------------------------------------------- */
/*  4. Spell Turning (CRB p. 346)                                             */
/* -------------------------------------------------------------------------- */

export type SpellTurningOutcome =
  | "fully-turned"
  | "partially-turned"
  | "not-turnable"
  | "not-turned"
  | "resonance-field";

export type SpellTurningResonanceEffect =
  | "spell-drained"
  | "both-affected-full"
  | "both-lose-turning"
  | "rift-plane-shift";

export interface SpellTurningInput {
  readonly remainingLevels: number;
  readonly incomingSpellLevel: number;
  readonly isAreaSpell?: boolean;
  readonly isTouchSpell?: boolean;
  /** True for Effect spells (such as rays / conjuration creations), which cannot be turned (CRB p. 346). */
  readonly isEffectSpell?: boolean;
  /** True for damaging spells so partial turning applies proportional damage split (CRB p. 346). */
  readonly isDamagingSpell?: boolean;
  /** Optional rolled spell damage to split proportionally on partial turn. */
  readonly incomingDamage?: number;
  readonly casterAlsoHasSpellTurning?: boolean;
  /** Optional `d100` roll (`1..100`) for resonance field table (and optional partial-turn roll for nondamaging spells). */
  readonly d100Roll?: number;
  /** Optional deterministic RNG used if `d100Roll` is omitted. */
  readonly rng?: CombatRng;
}

export interface SpellTurningResult {
  readonly outcome: SpellTurningOutcome;
  readonly notTurnableReason: "area-spell" | "touch-spell" | "effect-spell" | null;
  readonly remainingLevelsBefore: number;
  readonly levelsRemaining: number;
  readonly levelsConsumed: number;
  readonly incomingSpellLevel: number;
  /** Percentage chance the spell is turned (`100` full, `floor(rem/sl * 100)` partial, `0` otherwise). */
  readonly partialTurnChancePercent: number;
  readonly turnedBackAtCaster: boolean;
  readonly targetAffected: boolean | null;
  readonly casterAffected: boolean | null;
  readonly partialTurnRoll: number | null;
  readonly casterDamageSharePercent?: number | null;
  readonly targetDamageSharePercent?: number | null;
  readonly casterDamageAmount?: number | null;
  readonly targetDamageAmount?: number | null;
  readonly resonanceRoll: number | null;
  readonly resonanceEffect: SpellTurningResonanceEffect | null;
  readonly bothLoseTurning: boolean;
  readonly riftTriggered: boolean;
  readonly original_book_verified: false;
}

/**
 * Computes initial `Spell Turning` levels per CRB p. 346: `clamp(d4Roll, 1..4) + 6` (`7..10`).
 */
export function computeSpellTurningLevels(d4Roll: number): number {
  const clamped = Math.max(1, Math.min(4, finiteInt(d4Roll, 1, 1)));
  return clamped + 6;
}

function resolveResonanceEffect(roll: number): SpellTurningResonanceEffect {
  if (roll <= 70) return "spell-drained";
  if (roll <= 80) return "both-affected-full";
  if (roll <= 97) return "both-lose-turning";
  return "rift-plane-shift";
}

/**
 * Resolves an incoming spell against `Spell Turning` (CRB p. 346).
 */
export function evaluateSpellTurning(input: SpellTurningInput): SpellTurningResult {
  const remaining = finiteInt(input.remainingLevels, 0, 0);
  const spellLevel = finiteInt(input.incomingSpellLevel, 0, 0);
  const validD100Roll = finiteOptionalInt(input.d100Roll);

  const base = {
    remainingLevelsBefore: remaining,
    incomingSpellLevel: spellLevel,
    notTurnableReason: null as "area-spell" | "touch-spell" | "effect-spell" | null,
    partialTurnChancePercent: 0,
    turnedBackAtCaster: false,
    targetAffected: null as boolean | null,
    casterAffected: null as boolean | null,
    partialTurnRoll: null as number | null,
    casterDamageSharePercent: null as number | null,
    targetDamageSharePercent: null as number | null,
    casterDamageAmount: null as number | null,
    targetDamageAmount: null as number | null,
    resonanceRoll: null as number | null,
    resonanceEffect: null as SpellTurningResonanceEffect | null,
    bothLoseTurning: false,
    riftTriggered: false,
    original_book_verified: SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED,
  };

  if (remaining <= 0) {
    return {
      ...base,
      outcome: "not-turned",
      levelsRemaining: 0,
      levelsConsumed: 0,
      targetAffected: true,
      casterAffected: false,
    };
  }

  if (input.isAreaSpell) {
    return {
      ...base,
      outcome: "not-turnable",
      notTurnableReason: "area-spell",
      levelsRemaining: remaining,
      levelsConsumed: 0,
      targetAffected: true,
      casterAffected: false,
    };
  }

  if (input.isTouchSpell) {
    return {
      ...base,
      outcome: "not-turnable",
      notTurnableReason: "touch-spell",
      levelsRemaining: remaining,
      levelsConsumed: 0,
      targetAffected: true,
      casterAffected: false,
    };
  }

  if (input.isEffectSpell) {
    return {
      ...base,
      outcome: "not-turnable",
      notTurnableReason: "effect-spell",
      levelsRemaining: remaining,
      levelsConsumed: 0,
      targetAffected: true,
      casterAffected: false,
    };
  }

  if (input.casterAlsoHasSpellTurning) {
    const rawRoll =
      validD100Roll !== null
        ? validD100Roll
        : input.rng
          ? finiteOptionalInt(input.rng.rollDie(100, "spell-turning-resonance"))
          : null;
    if (rawRoll === null) {
      return {
        ...base,
        outcome: "resonance-field",
        levelsRemaining: remaining,
        levelsConsumed: 0,
      };
    }

    const roll = Math.max(1, Math.min(100, rawRoll));
    const resonanceEffect = resolveResonanceEffect(roll);

    if (resonanceEffect === "spell-drained") {
      const consumed = Math.min(remaining, spellLevel);
      return {
        ...base,
        outcome: "resonance-field",
        levelsRemaining: remaining - consumed,
        levelsConsumed: consumed,
        targetAffected: false,
        casterAffected: false,
        resonanceRoll: roll,
        resonanceEffect,
      };
    }
    if (resonanceEffect === "both-affected-full") {
      const consumed = Math.min(remaining, spellLevel);
      return {
        ...base,
        outcome: "resonance-field",
        levelsRemaining: remaining - consumed,
        levelsConsumed: consumed,
        targetAffected: true,
        casterAffected: true,
        resonanceRoll: roll,
        resonanceEffect,
      };
    }
    if (resonanceEffect === "both-lose-turning") {
      return {
        ...base,
        outcome: "resonance-field",
        levelsRemaining: 0,
        levelsConsumed: remaining,
        targetAffected: false,
        casterAffected: false,
        resonanceRoll: roll,
        resonanceEffect,
        bothLoseTurning: true,
      };
    }
    return {
      ...base,
      outcome: "resonance-field",
      levelsRemaining: 0,
      levelsConsumed: remaining,
      targetAffected: false,
      casterAffected: false,
      resonanceRoll: roll,
      resonanceEffect: "rift-plane-shift",
      riftTriggered: true,
    };
  }

  if (remaining >= spellLevel) {
    return {
      ...base,
      outcome: "fully-turned",
      levelsRemaining: remaining - spellLevel,
      levelsConsumed: spellLevel,
      partialTurnChancePercent: 100,
      turnedBackAtCaster: true,
      targetAffected: false,
      casterAffected: true,
    };
  }

  const partialTurnChancePercent = spellLevel > 0
    ? Math.floor((remaining / spellLevel) * 100)
    : 0;

  // CRB p. 346: For partially-turned damaging spells, both caster and target suffer proportional damage
  // (caster takes remaining/spellLevel share, target takes (spellLevel - remaining)/spellLevel share).
  const incomingDamage = finiteOptionalInt(input.incomingDamage);
  if (input.isDamagingSpell === true || incomingDamage !== null) {
    const casterSharePct = partialTurnChancePercent;
    const targetSharePct = Math.max(0, 100 - casterSharePct);
    const clampedDmg = incomingDamage !== null ? Math.max(0, incomingDamage) : null;
    const casterDmg = clampedDmg !== null && spellLevel > 0
      ? Math.floor((clampedDmg * remaining) / spellLevel)
      : null;
    const targetDmg = clampedDmg !== null && casterDmg !== null
      ? clampedDmg - casterDmg
      : null;
    return {
      ...base,
      outcome: "partially-turned",
      levelsRemaining: 0,
      levelsConsumed: remaining,
      partialTurnChancePercent,
      turnedBackAtCaster: true,
      targetAffected: true,
      casterAffected: true,
      partialTurnRoll: null,
      casterDamageSharePercent: casterSharePct,
      targetDamageSharePercent: targetSharePct,
      casterDamageAmount: casterDmg,
      targetDamageAmount: targetDmg,
      resonanceRoll: null,
    };
  }

  const rawPartialRoll =
    validD100Roll !== null
      ? validD100Roll
      : input.rng
        ? finiteOptionalInt(input.rng.rollDie(100, "spell-turning-partial"))
        : null;
  const clampedPartialRoll =
    rawPartialRoll === null ? null : Math.max(1, Math.min(100, rawPartialRoll));
  const partialSuccess =
    clampedPartialRoll === null ? null : clampedPartialRoll <= partialTurnChancePercent;

  return {
    ...base,
    outcome: "partially-turned",
    levelsRemaining: 0,
    levelsConsumed: remaining,
    partialTurnChancePercent,
    turnedBackAtCaster: partialSuccess === true,
    targetAffected: partialSuccess === null ? null : !partialSuccess,
    casterAffected: partialSuccess === null ? null : partialSuccess,
    partialTurnRoll: clampedPartialRoll,
    resonanceRoll: null,
  };
}

/* -------------------------------------------------------------------------- */
/*  5. Persistent Terrain & Hazard AoEs                                       */
/* -------------------------------------------------------------------------- */

export const SPELL_HAZARD_ZONE_KINDS = [
  "black-tentacles",
  "grease",
  "web",
  "entangle",
  "cloudkill",
  "wall-of-fire",
  "wall-of-force",
  "wall-of-thorns",
] as const;

export type SpellHazardZoneKind = (typeof SPELL_HAZARD_ZONE_KINDS)[number];

export const WALL_OF_FORCE_COUNTERS = [
  "disintegrate",
  "rod-of-cancellation",
  "sphere-of-annihilation",
  "mage-disjunction",
] as const;

export type WallOfForceCounter = (typeof WALL_OF_FORCE_COUNTERS)[number];

const HAZARD_ZONE_MAP: Readonly<Record<string, SpellHazardZoneKind>> = {
  blacktentacles: "black-tentacles",
  evardsblacktentacles: "black-tentacles",
  grease: "grease",
  web: "web",
  entangle: "entangle",
  cloudkill: "cloudkill",
  walloffire: "wall-of-fire",
  wallofforce: "wall-of-force",
  wallofthorns: "wall-of-thorns",
};

const WALL_OF_FORCE_COUNTER_MAP: Readonly<Record<string, WallOfForceCounter>> = {
  disintegrate: "disintegrate",
  rodofcancellation: "rod-of-cancellation",
  sphereofannihilation: "sphere-of-annihilation",
  magedisjunction: "mage-disjunction",
  magesdisjunction: "mage-disjunction",
};

export function normalizeHazardZoneKind(raw: string): SpellHazardZoneKind | null {
  return HAZARD_ZONE_MAP[collapseToken(raw)] ?? null;
}

export function normalizeWallOfForceCounter(raw: string): WallOfForceCounter | null {
  return WALL_OF_FORCE_COUNTER_MAP[collapseToken(raw)] ?? null;
}

export type WallOfFireZonePosition =
  | "within-10ft"
  | "within-20ft"
  | "passing-through"
  | "outside";

export interface SpellHazardZoneInput {
  readonly kind: SpellHazardZoneKind;
  readonly casterLevel?: number;
  readonly saveDc?: number;
  /** Target's total saving throw roll result (if already rolled). */
  readonly saveRollTotal?: number;
  readonly targetCmd?: number;
  /** Optional `d20` roll for `Black Tentacles` grapple check. */
  readonly cmbD20Roll?: number;
  /** True when the target is already grappled by `Black Tentacles` (+5 maintain grapple bonus, CRB p. 248). */
  readonly alreadyGrappled?: boolean;
  readonly targetHd?: number;
  readonly targetAc?: number;
  /** Positive Dexterity bonus included in `targetAc` (excluded by `Wall of Thorns`, CRB p. 368). */
  readonly targetDexAcBonus?: number;
  /** Positive dodge bonus included in `targetAc` (excluded by `Wall of Thorns`, CRB p. 368). */
  readonly targetDodgeAcBonus?: number;
  readonly targetFreedomOfMovement?: boolean;
  readonly targetFlying?: boolean;
  readonly targetWoodlandStride?: boolean;
  readonly targetPoisonImmune?: boolean;
  readonly targetDeathWard?: boolean;
  readonly targetIsUndead?: boolean;
  readonly targetIsConstruct?: boolean;
  readonly targetIsNonLiving?: boolean;
  /** For `web`: whether open fire is applied to clear the 5-ft square. */
  readonly fireApplied?: boolean;
  /** For `wall-of-fire`: target proximity to the flaming wall. */
  readonly wallOfFirePosition?: WallOfFireZonePosition;
  /** For `wall-of-force`: attempted counter/spell/item destruction method. */
  readonly wallOfForceCounter?: string;
  /** For `wall-of-force`: incoming physical/energy damage (reduced by Hardness 30, CRB p. 367). */
  readonly incomingDamage?: number;
  readonly rng?: CombatRng;
}

export interface SpellHazardZoneResult {
  readonly kind: SpellHazardZoneKind;
  readonly immune: boolean;
  readonly difficultTerrain: boolean;
  readonly halfSpeedMovement?: boolean;
  readonly saveType: "fort" | "ref" | null;
  readonly saveDc: number | null;
  readonly requiresSave: boolean;
  readonly saved: boolean | null;
  readonly appliesConditions: readonly string[];
  readonly acrobaticsDc: number | null;
  readonly cmb: number | null;
  readonly maintainCmb?: number | null;
  readonly escapeCmd?: number | null;
  readonly damageFormula: string | null;
  readonly damageType: string | null;
  readonly damageTotal: number | null;
  readonly conDamageFormula: string | null;
  readonly conDamageTotal: number | null;
  readonly undeadMultiplier: number;
  readonly autoSlay: boolean;
  readonly slain: boolean | null;
  readonly deathEffectBlockedByDeathWard: boolean;
  readonly hardness?: number | null;
  readonly wallHp: number | null;
  readonly wallHpRemaining: number | null;
  readonly wallDestroyed: boolean;
  readonly blocksLineOfEffect: boolean;
  readonly blocksSpells: boolean;
  readonly immuneToPhysicalAndEnergy: boolean;
  readonly validCounters: readonly WallOfForceCounter[];
  readonly fireClearsSquare: boolean;
  readonly notes: readonly string[];
  readonly original_book_verified: false;
}

function emptyHazardResult(kind: SpellHazardZoneKind): SpellHazardZoneResult {
  return {
    kind,
    immune: false,
    difficultTerrain: false,
    saveType: null,
    saveDc: null,
    requiresSave: false,
    saved: null,
    appliesConditions: [],
    acrobaticsDc: null,
    cmb: null,
    damageFormula: null,
    damageType: null,
    damageTotal: null,
    conDamageFormula: null,
    conDamageTotal: null,
    undeadMultiplier: 1,
    autoSlay: false,
    slain: null,
    deathEffectBlockedByDeathWard: false,
    wallHp: null,
    wallHpRemaining: null,
    wallDestroyed: false,
    blocksLineOfEffect: false,
    blocksSpells: false,
    immuneToPhysicalAndEnergy: false,
    validCounters: [],
    fireClearsSquare: false,
    notes: [],
    original_book_verified: SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED,
  };
}

/**
 * Evaluates iconic PF1e persistent terrain & hazard AoE zones.
 */
export function evaluateSpellHazardZone(
  input: SpellHazardZoneInput,
): SpellHazardZoneResult {
  const cl = finiteInt(input.casterLevel, 1, 1);
  const saveDc = finiteOptionalInt(input.saveDc);
  const saveRollTotal = finiteOptionalInt(input.saveRollTotal);
  const saved =
    saveRollTotal !== null && saveDc !== null ? saveRollTotal >= saveDc : null;

  switch (input.kind) {
    case "black-tentacles": {
      const baseCmb = cl + 4 + 1; // casterLevel + Str (+4) + Large (+1)
      const maintainCmb = baseCmb + 5; // CRB p. 248: +5 bonus on grapple checks against already-grappled targets
      const escapeCmd = 10 + baseCmb; // CRB p. 248: CMD to escape = 10 + CMB
      const activeCmb = input.alreadyGrappled ? maintainCmb : baseCmb;
      if (input.targetFreedomOfMovement) {
        return {
          ...emptyHazardResult(input.kind),
          immune: true,
          difficultTerrain: false,
          cmb: activeCmb,
          maintainCmb,
          escapeCmd,
          damageFormula: "1d6+4",
          damageType: "bludgeoning",
          damageTotal: 0,
          notes: ["Freedom of Movement ignores Black Tentacles grapple and difficult terrain."],
        };
      }

      const targetCmd = finiteOptionalInt(input.targetCmd);
      const explicitD20 = finiteOptionalInt(input.cmbD20Roll);
      let grappled: boolean | null = null;
      if (targetCmd !== null) {
        const d20 =
          explicitD20 !== null
            ? Math.max(1, Math.min(20, explicitD20))
            : input.rng
              ? Math.max(1, Math.min(20, finiteInt(input.rng.rollDie(20, "black-tentacles-cmb"), 1, 1)))
              : null;
        if (d20 !== null) {
          grappled = d20 === 1 ? false : d20 === 20 ? true : d20 + activeCmb >= targetCmd;
        }
      }
      const damageTotal =
        grappled === true && input.rng
          ? rollDiceFormula("1d6+4", input.rng, "black-tentacles").total
          : null;

      return {
        ...emptyHazardResult(input.kind),
        difficultTerrain: true,
        cmb: activeCmb,
        maintainCmb,
        escapeCmd,
        appliesConditions: grappled === true ? ["grappled"] : [],
        damageFormula: "1d6+4",
        damageType: "bludgeoning",
        damageTotal,
        notes: [
          input.alreadyGrappled
            ? `Black Tentacles maintain CMB ${maintainCmb} (base ${baseCmb} + 5 maintain; escape CMD ${escapeCmd}).`
            : `Black Tentacles CMB ${baseCmb} (CL ${cl} + 4 Str + 1 Large; maintain ${maintainCmb}; escape CMD ${escapeCmd}).`,
          ...(grappled === true ? ["Target is grappled and takes 1d6+4 bludgeoning damage."] : []),
        ],
      };
    }

    case "grease": {
      if (input.targetFreedomOfMovement || input.targetFlying) {
        const reason = input.targetFreedomOfMovement ? "Freedom of Movement" : "Flying";
        return {
          ...emptyHazardResult(input.kind),
          immune: true,
          difficultTerrain: false,
          halfSpeedMovement: false,
          saveType: "ref",
          saveDc,
          acrobaticsDc: 10,
          notes: [`${reason} ignores Grease prone effect and movement penalty.`],
        };
      }

      const appliesProne = saved === false;
      // CRB p. 291: Grease is NOT difficult terrain; moving through it requires DC 10 Acrobatics at half speed.
      return {
        ...emptyHazardResult(input.kind),
        difficultTerrain: false,
        halfSpeedMovement: true,
        saveType: "ref",
        saveDc,
        requiresSave: true,
        saved,
        appliesConditions: appliesProne ? ["prone"] : [],
        acrobaticsDc: 10,
        notes: ["Acrobatics DC 10 required to move through Grease at half speed (CRB p. 291)."],
      };
    }

    case "web": {
      const fireApplied = Boolean(input.fireApplied);
      const fireDamageTotal =
        fireApplied && input.rng
          ? rollDiceFormula("2d4", input.rng, "web-fire").total
          : null;
      const fireNotes = fireApplied
        ? ["Fire clears the 5-ft square of Web and deals 2d4 fire damage."]
        : [];

      if (input.targetFreedomOfMovement) {
        return {
          ...emptyHazardResult(input.kind),
          immune: true,
          difficultTerrain: false,
          saveType: "ref",
          saveDc,
          fireClearsSquare: fireApplied,
          damageFormula: fireApplied ? "2d4" : null,
          damageType: fireApplied ? "fire" : null,
          damageTotal: fireDamageTotal,
          notes: [
            "Freedom of Movement ignores Web grapple and difficult terrain.",
            ...fireNotes,
          ],
        };
      }

      const trapped = saved === false;
      // CRB p. 368: Failing the Reflex save causes the creature to become grappled by the webs.
      return {
        ...emptyHazardResult(input.kind),
        difficultTerrain: true,
        saveType: "ref",
        saveDc,
        requiresSave: true,
        saved,
        appliesConditions: trapped ? ["grappled"] : [],
        fireClearsSquare: fireApplied,
        damageFormula: fireApplied ? "2d4" : null,
        damageType: fireApplied ? "fire" : null,
        damageTotal: fireDamageTotal,
        notes: fireNotes,
      };
    }

    case "entangle": {
      if (input.targetFreedomOfMovement) {
        return {
          ...emptyHazardResult(input.kind),
          immune: true,
          difficultTerrain: false,
          saveType: "ref",
          saveDc,
          notes: ["Freedom of Movement ignores Entangle condition and difficult terrain."],
        };
      }

      const entangled = saved === false;
      return {
        ...emptyHazardResult(input.kind),
        difficultTerrain: true,
        saveType: "ref",
        saveDc,
        requiresSave: true,
        saved,
        appliesConditions: entangled ? ["entangled"] : [],
      };
    }

    case "cloudkill": {
      // CRB p. 256: Cloudkill is a [poison] effect targeting living creatures ONLY (NOT a [death] effect — Death Ward does NOT block it!).
      if (input.targetPoisonImmune || input.targetIsUndead || input.targetIsConstruct || input.targetIsNonLiving) {
        const reason = input.targetPoisonImmune
          ? "Poison immunity blocks Cloudkill completely (CRB p. 256)."
          : "Non-living creature is immune to Cloudkill (CRB p. 256: affects living creatures only).";
        return {
          ...emptyHazardResult(input.kind),
          immune: true,
          saveType: "fort",
          saveDc,
          conDamageFormula: "1d4",
          conDamageTotal: 0,
          slain: false,
          deathEffectBlockedByDeathWard: false,
          notes: [reason],
        };
      }

      const rawHd = finiteOptionalInt(input.targetHd);
      if (rawHd === null || rawHd < 0) {
        return {
          ...emptyHazardResult(input.kind),
          saveType: "fort",
          saveDc,
          requiresSave: false,
          autoSlay: false,
          slain: null,
          conDamageFormula: "1d4",
          conDamageTotal: null,
          notes: ["Missing or invalid targetHd; Cloudkill HD tier cannot be resolved."],
        };
      }
      const hd = rawHd;

      if (hd <= 3) {
        return {
          ...emptyHazardResult(input.kind),
          saveType: "fort",
          saveDc,
          requiresSave: false,
          autoSlay: true,
          slain: true,
          deathEffectBlockedByDeathWard: false,
          conDamageFormula: null,
          conDamageTotal: 0,
          notes: [
            "<= 3 HD living creatures are automatically slain with no saving throw (poison effect, CRB p. 256).",
          ],
        };
      }

      if (hd <= 6) {
        let slain: boolean | null = null;
        let conDamageTotal: number | null = null;

        if (saved === false) {
          slain = true;
          conDamageTotal = 0;
        } else if (saved === true) {
          slain = false;
          conDamageTotal = input.rng
            ? rollDiceFormula("1d4", input.rng, "cloudkill-con").total
            : null;
        }

        return {
          ...emptyHazardResult(input.kind),
          saveType: "fort",
          saveDc,
          requiresSave: true,
          saved,
          autoSlay: false,
          slain,
          deathEffectBlockedByDeathWard: false,
          conDamageFormula: "1d4",
          conDamageTotal,
          notes: [
            "4-6 HD living creatures must make a Fortitude save or be slain (1d4 Con on success; poison effect, CRB p. 256).",
          ],
        };
      }

      // > 6 HD: 1d4 Con damage (half on successful Fortitude save).
      let conDamageTotal: number | null = null;
      if (input.rng && saved !== null) {
        const raw = rollDiceFormula("1d4", input.rng, "cloudkill-con").total;
        conDamageTotal = saved ? Math.floor(raw / 2) : raw;
      }

      return {
        ...emptyHazardResult(input.kind),
        saveType: "fort",
        saveDc,
        requiresSave: true,
        saved,
        autoSlay: false,
        slain: false,
        deathEffectBlockedByDeathWard: false,
        conDamageFormula: "1d4",
        conDamageTotal,
        notes: [
          "> 6 HD living creatures take 1d4 Con damage (half on successful Fortitude save).",
        ],
      };
    }

    case "wall-of-fire": {
      const position = input.wallOfFirePosition ?? "passing-through";
      const undeadMultiplier = input.targetIsUndead ? 2 : 1;
      const clBonus = Math.min(20, cl);
      let formula: string | null = null;

      if (position === "within-10ft") {
        formula = "2d4";
      } else if (position === "within-20ft") {
        formula = "1d4";
      } else if (position === "passing-through") {
        formula = `2d6+${clBonus}`;
      }

      const damageTotal =
        formula !== null && input.rng
          ? rollDiceFormula(formula, input.rng, "wall-of-fire").total * undeadMultiplier
          : formula === null
            ? 0
            : null;

      return {
        ...emptyHazardResult(input.kind),
        damageFormula: formula,
        damageType: "fire",
        damageTotal,
        undeadMultiplier,
        notes: [
          `Wall of Fire (${position}): ${formula ?? "0"} fire${undeadMultiplier === 2 ? " (x2 vs undead)" : ""}.`,
        ],
      };
    }

    case "wall-of-force": {
      // PF1e CRB p. 367: Wall of Force has Hardness 30 and 20 HP per caster level (damageable normally, unlike 3.5e!).
      const hardness = 30;
      const wallHp = 20 * cl;
      const normalizedCounter = input.wallOfForceCounter
        ? normalizeWallOfForceCounter(input.wallOfForceCounter)
        : null;
      const destroyedByCounter = normalizedCounter !== null;
      const incomingDamage = finiteOptionalInt(input.incomingDamage);
      const damageApplied =
        incomingDamage !== null && !destroyedByCounter
          ? Math.max(0, Math.max(0, incomingDamage) - hardness)
          : null;
      const wallHpRemaining = destroyedByCounter
        ? 0
        : (damageApplied !== null ? Math.max(0, wallHp - damageApplied) : wallHp);
      const wallDestroyed = destroyedByCounter || wallHpRemaining <= 0;

      return {
        ...emptyHazardResult(input.kind),
        hardness,
        wallHp,
        wallHpRemaining,
        wallDestroyed,
        damageTotal: damageApplied,
        blocksLineOfEffect: !wallDestroyed,
        blocksSpells: !wallDestroyed,
        immuneToPhysicalAndEnergy: false,
        validCounters: WALL_OF_FORCE_COUNTERS,
        notes: destroyedByCounter
          ? [`Wall of Force destroyed by ${normalizedCounter}.`]
          : wallDestroyed
            ? [`Wall of Force reduced to 0 HP after Hardness ${hardness} (${damageApplied} damage applied).`]
            : damageApplied !== null
              ? [`Wall of Force (Hardness ${hardness}) took ${damageApplied} damage (${wallHpRemaining}/${wallHp} HP remaining).`]
              : [`Wall of Force has Hardness ${hardness}, ${wallHp} HP, and blocks LoE/spells (CRB p. 367).`],
      };
    }

    case "wall-of-thorns": {
      if (input.targetFreedomOfMovement || input.targetWoodlandStride) {
        const reason = input.targetFreedomOfMovement ? "Freedom of Movement" : "Woodland Stride";
        return {
          ...emptyHazardResult(input.kind),
          immune: true,
          difficultTerrain: false,
          damageFormula: "max(0, 25 - targetAcWithoutDexOrDodge)",
          damageType: "piercing",
          damageTotal: 0,
          notes: [`${reason} passes through Wall of Thorns unharmed.`],
        };
      }

      const targetAc = finiteOptionalInt(input.targetAc);
      const dexAcBonus = Math.max(0, finiteInt(input.targetDexAcBonus, 0, 0));
      const dodgeAcBonus = Math.max(0, finiteInt(input.targetDodgeAcBonus, 0, 0));
      // CRB p. 368: subtract AC not counting Dexterity or dodge bonuses.
      const effectiveAc = targetAc !== null ? targetAc - dexAcBonus - dodgeAcBonus : null;
      const damageTotal =
        effectiveAc !== null ? Math.max(0, 25 - effectiveAc) : null;

      return {
        ...emptyHazardResult(input.kind),
        difficultTerrain: true,
        damageFormula: "max(0, 25 - targetAcWithoutDexOrDodge)",
        damageType: "piercing",
        damageTotal,
        notes: ["Moving through Wall of Thorns deals max(0, 25 - AC excluding Dex and dodge bonuses) damage (CRB p. 368)."],
      };
    }
  }
}
