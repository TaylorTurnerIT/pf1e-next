/**
 * Pure-TypeScript PF1e-Next Demoralize, Area Demoralize & Placed Area-Effect Engine.
 *
 * Zero Foundry VTT globals. Implements exact PF1e RAW rules:
 * - Basic Action — Intimidate: Demoralize (CRB p. 99):
 *   - DC = `10 + target Hit Dice + target Wisdom modifier`
 *   - Size modifier: `+4` if intimidator is larger than target, `-4` if smaller
 *   - 30-ft PF1e 1-2-1-2 range, Line of Effect, target must see and hear intimidator
 *   - Duration = `1 + floor((checkTotal - DC) / 5)` rounds of non-escalating `shaken`
 *   - Blocked by `mind-affecting` immunity and `fear` immunity (unless fear immunity is
 *     stripped by Antipaladin Aura of Cowardice)
 * - Area Demoralize — Dazzling Display (CRB p. 120), Dreadful Carnage, Blistering Invective,
 *   or any placed canvas area effect (self-origin or target-point origin) evaluated against
 *   every candidate token in the area with 1-2-1-2 distance, v14 level isolation, and wall LoE.
 * - Placed Canvas Area Effect `RegionDocument` payloads for both instantaneous burst capture
 *   and persistent toggleable / duration-tracked canvas aura zones (`flags["pf1-next"].placedAura`).
 *
 * Provenance: original_book_verified: false.
 */

import {
  createRuleCitation,
  type AuraRule,
  type PF1RuleElementSource,
  type RuleCitation,
} from "../engine/types";
import {
  findLineOfEffectBlocker,
  isTargetInsideAuraCone,
  measurePF1eDistanceFt,
  type AuraPowerType,
  type LineOfEffectBlocker,
  type SpatialToken,
  type TokenDisposition,
} from "./aura-manager";
import type { PF1ConditionId } from "./conditions-next";

/* -------------------------------------------------------------------------- */
/*  PF1e Size Scale & Constants                                               */
/* -------------------------------------------------------------------------- */

export type PF1SizeCategory =
  | "fine"
  | "dim"
  | "tiny"
  | "sm"
  | "med"
  | "lg"
  | "huge"
  | "grg"
  | "col";

const SIZE_RANK: Readonly<Record<PF1SizeCategory, number>> = Object.freeze({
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

const SIZE_ALIASES: Readonly<Record<string, PF1SizeCategory>> = Object.freeze({
  fine: "fine",
  dim: "dim",
  diminutive: "dim",
  tiny: "tiny",
  sm: "sm",
  small: "sm",
  med: "med",
  medium: "med",
  lg: "lg",
  large: "lg",
  huge: "huge",
  grg: "grg",
  gargantuan: "grg",
  col: "col",
  colossal: "col",
});

export function normalizePF1Size(raw: string | undefined | null): PF1SizeCategory {
  if (!raw) return "med";
  const key = String(raw).trim().toLowerCase();
  return SIZE_ALIASES[key] ?? "med";
}

/**
 * CRB p. 99: You gain a +4 bonus on Intimidate checks if you are larger than your target,
 * and a -4 penalty on Intimidate checks if you are smaller than your target.
 */
export function computeIntimidateSizeModifier(
  actorSize: string | undefined | null,
  targetSize: string | undefined | null,
): -4 | 0 | 4 {
  const aRank = SIZE_RANK[normalizePF1Size(actorSize)];
  const tRank = SIZE_RANK[normalizePF1Size(targetSize)];
  if (aRank > tRank) return 4;
  if (aRank < tRank) return -4;
  return 0;
}

const CRB = (page: number): RuleCitation =>
  createRuleCitation("Core Rulebook", { page });

/* -------------------------------------------------------------------------- */
/*  Demoralize & Area Demoralize Types                                        */
/* -------------------------------------------------------------------------- */

export type DemoralizeActionMode =
  | "demoralize"
  | "dazzling-display"
  | "dreadful-carnage"
  | "gory-finish"
  | "violent-display"
  | "blistering-invective"
  | "cornugon-smash"
  | "enforcer"
  | "menacing-swordplay"
  | "intimidating-glare"
  | "frightening-appearance"
  | "area-demoralize";

export interface DemoralizeActionSpec {
  readonly mode: DemoralizeActionMode;
  readonly label: string;
  readonly actionCost: "standard" | "full-round" | "move" | "swift" | "immediate" | "free";
  readonly area: boolean;
  readonly radiusFt: number;
  readonly triggerSummary: string;
  readonly matchPattern: RegExp | null;
  readonly bonusFireDamageFormula?: string;
  readonly catchFireReflexDc?: number;
}

/**
 * Data-driven catalog of PF1e Demoralize and Area-Demoralize action shapes identified by
 * keyword audit across feats, class abilities, and spells.
 */
export const DEMORALIZE_ACTION_SPECS: Readonly<Record<DemoralizeActionMode, DemoralizeActionSpec>> = Object.freeze({
  demoralize: Object.freeze({
    mode: "demoralize",
    label: "Demoralize (Intimidate)",
    actionCost: "standard",
    area: false,
    radiusFt: 30,
    triggerSummary: "Standard action against one foe within 30 ft who can see and hear you (CRB p. 99).",
    matchPattern: null,
  }),
  "dazzling-display": Object.freeze({
    mode: "dazzling-display",
    label: "Dazzling Display (Area Demoralize)",
    actionCost: "full-round",
    area: true,
    radiusFt: 30,
    triggerSummary: "Full-round action while wielding a Weapon Focus weapon to demoralize all foes within 30 ft (CRB p. 120).",
    matchPattern: /\bdazzling\s+display\b/i,
  }),
  "dreadful-carnage": Object.freeze({
    mode: "dreadful-carnage",
    label: "Dreadful Carnage (Area Demoralize)",
    actionCost: "free",
    area: true,
    radiusFt: 30,
    triggerSummary: "Free action when dropping an enemy to 0 or fewer HP to demoralize all foes within 30 ft (APG p. 158).",
    matchPattern: /\bdreadful\s+carnage\b/i,
  }),
  "gory-finish": Object.freeze({
    mode: "gory-finish",
    label: "Gory Finish (Area Demoralize)",
    actionCost: "swift",
    area: true,
    radiusFt: 30,
    triggerSummary: "Swift action after reducing an opponent to negative HP with a weapon attack to demoralize all foes within 30 ft (UC p. 103).",
    matchPattern: /\bgory\s+finish\b/i,
  }),
  "violent-display": Object.freeze({
    mode: "violent-display",
    label: "Violent Display (Area Demoralize)",
    actionCost: "immediate",
    area: true,
    radiusFt: 30,
    triggerSummary: "Immediate action on a critical hit or sneak attack to trigger Dazzling Display within 30 ft (ARG p. 206).",
    matchPattern: /\bviolent\s+display\b/i,
  }),
  "blistering-invective": Object.freeze({
    mode: "blistering-invective",
    label: "Blistering Invective (Area Demoralize + Fire)",
    actionCost: "standard",
    area: true,
    radiusFt: 30,
    triggerSummary: "Standard spell: demoralize all enemies within 30 ft; demoralized foes take 1d10 fire damage and risk catching fire (UC p. 224).",
    matchPattern: /\bblistering\s+invective\b/i,
    bonusFireDamageFormula: "1d10",
    catchFireReflexDc: 15,
  }),
  "cornugon-smash": Object.freeze({
    mode: "cornugon-smash",
    label: "Cornugon Smash (Free Demoralize)",
    actionCost: "free",
    area: false,
    radiusFt: 30,
    triggerSummary: "Free action to demoralize an opponent damaged by a Power Attack melee hit.",
    matchPattern: /\bcornugon\s+smash\b/i,
  }),
  enforcer: Object.freeze({
    mode: "enforcer",
    label: "Enforcer (Nonlethal Demoralize)",
    actionCost: "free",
    area: false,
    radiusFt: 30,
    triggerSummary: "Free action on a nonlethal melee hit: target is shaken for rounds equal to damage dealt (frightened 1 rd on crit, APG p. 159).",
    matchPattern: /\benforcer\b/i,
  }),
  "menacing-swordplay": Object.freeze({
    mode: "menacing-swordplay",
    label: "Menacing Swordplay (Swift Demoralize)",
    actionCost: "swift",
    area: false,
    radiusFt: 30,
    triggerSummary: "Swift action to demoralize a foe hit with a light or one-handed piercing melee weapon (ACG p. 56).",
    matchPattern: /\bmenacing\s+swordplay\b/i,
  }),
  "intimidating-glare": Object.freeze({
    mode: "intimidating-glare",
    label: "Intimidating Glare (Move Demoralize)",
    actionCost: "move",
    area: false,
    radiusFt: 30,
    triggerSummary: "Move action while raging to demoralize an adjacent foe (CRB p. 33).",
    matchPattern: /\bintimidating\s+glare\b/i,
  }),
  "frightening-appearance": Object.freeze({
    mode: "frightening-appearance",
    label: "Frightening Appearance (Area Demoralize)",
    actionCost: "free",
    area: true,
    radiusFt: 30,
    triggerSummary: "Vigilante (UI p. 11): when attacking an unaware foe, foes within 30 ft must save or become frightened/shaken.",
    matchPattern: /\bfrightening\s+appearance\b/i,
  }),
  "area-demoralize": Object.freeze({
    mode: "area-demoralize",
    label: "Area Demoralize",
    actionCost: "full-round",
    area: true,
    radiusFt: 30,
    triggerSummary: "Demoralize all eligible targets within a 30-ft emanation or placed canvas area.",
    matchPattern: null,
  }),
});

export interface ActorDemoralizeModifiers {
  readonly allowFearEscalation: boolean;
  readonly bonusDurationRounds: number;
  readonly frightenThresholdRounds: number | null;
  readonly hasShatterDefenses: boolean;
  readonly hasDraconicMalice: boolean;
  readonly hasBannerOfDoom: boolean;
  readonly hasCoweringFear: boolean;
}

/**
 * Inspects an actor's owned feats, class features, and spells to detect PF1e Demoralize
 * modifiers (Soulless Gaze fear escalation, Thug Frightening +1 rd / 4+ rd frighten,
 * Shatter Defenses, Draconic Malice, Banner of Doom, Ravener Cowering Fear).
 */
export function detectActorDemoralizeModifiers(
  items: Iterable<{ readonly name?: string; readonly type?: string; readonly system?: { readonly disabled?: boolean; readonly active?: boolean } } | null | undefined>,
  flags?: Record<string, unknown> | null,
): ActorDemoralizeModifiers {
  const names: string[] = [];
  const distinctDamnationFeats = new Set<string>();
  let hasSoullessGaze = false;
  let hasThugFrightening = false;
  let hasShatterDefenses = false;
  let hasDraconicMalice = false;
  let hasBannerOfDoom = false;
  let hasCoweringFear = false;

  for (const item of items) {
    if (!item || item.system?.disabled) continue;
    const name = String(item.name ?? "").trim();
    if (!name) continue;
    names.push(name);
    if (/\bsoulless\s+gaze\b/i.test(name)) {
      hasSoullessGaze = true;
      distinctDamnationFeats.add("soulless-gaze");
    } else if (/\bfiend\s+skin\b/i.test(name)) {
      distinctDamnationFeats.add("fiend-skin");
    } else if (/\bmaleficium\b/i.test(name)) {
      distinctDamnationFeats.add("maleficium");
    } else if (/\bmask\s+of\s+virtue\b/i.test(name)) {
      distinctDamnationFeats.add("mask-of-virtue");
    }
    if (/\bfrightening\b.*\bthug\b|\bthug\b.*\bfrightening\b|^frightening$/i.test(name)) {
      hasThugFrightening = true;
    }
    if (/\bshatter\s+defenses\b/i.test(name)) hasShatterDefenses = true;
    if (/\bdraconic\s+malice\b/i.test(name) && ((item.type !== "buff" && item.type !== "spell") || item.system?.active)) {
      hasDraconicMalice = true;
    }
    if (/\bbanner\s+of\s+doom\b/i.test(name)) hasBannerOfDoom = true;
    if (/\bcowering\s+fear\b/i.test(name)) hasCoweringFear = true;
  }

  const nextFlags = (flags?.["pf1-next"] as Record<string, unknown> | undefined) ?? {};
  const allowFearEscalation = Boolean(
    nextFlags.soullessGazeEscalates
    || (hasSoullessGaze && distinctDamnationFeats.size >= 2),
  );

  return Object.freeze({
    allowFearEscalation,
    bonusDurationRounds: hasThugFrightening ? 1 : 0,
    frightenThresholdRounds: hasThugFrightening ? 4 : null,
    hasShatterDefenses,
    hasDraconicMalice,
    hasBannerOfDoom,
    hasCoweringFear,
  });
}

/**
 * Returns all Demoralize & Area-Demoralize action specs unlocked by an actor's owned items
 * (always includes universal basic `demoralize`, plus any matched feat/spell/deed actions).
 */
export function getDemoralizeActionsForActorItems(
  items: Iterable<{ readonly name?: string; readonly type?: string; readonly system?: { readonly disabled?: boolean } } | null | undefined>,
): readonly DemoralizeActionSpec[] {
  const activeNames: string[] = [];
  for (const item of items) {
    if (!item || item.system?.disabled) continue;
    const n = String(item.name ?? "").trim();
    if (n) activeNames.push(n);
  }
  const out: DemoralizeActionSpec[] = [DEMORALIZE_ACTION_SPECS.demoralize];
  const orderedModes: readonly DemoralizeActionMode[] = [
    "dazzling-display",
    "dreadful-carnage",
    "gory-finish",
    "violent-display",
    "blistering-invective",
    "cornugon-smash",
    "enforcer",
    "menacing-swordplay",
    "intimidating-glare",
    "frightening-appearance",
  ];
  for (const mode of orderedModes) {
    const spec = DEMORALIZE_ACTION_SPECS[mode];
    if (spec.matchPattern && activeNames.some((n) => spec.matchPattern!.test(n))) {
      out.push(spec);
    }
  }
  return Object.freeze(out);
}

export type DemoralizeTargetSkipReason =
  | "out-of-range"
  | "different-level"
  | "outside-cone"
  | "blocked-line-of-effect"
  | "disposition-excluded"
  | "cannot-see"
  | "cannot-hear"
  | "immune-mind-affecting"
  | "immune-fear";

export interface DemoralizeTargetInput {
  readonly token: SpatialToken;
  /** Target Hit Dice (defaults to `token.hitDice ?? 1`). */
  readonly hitDice?: number;
  /** Target Wisdom modifier (defaults to `0`). */
  readonly wisMod?: number;
  /** Target PF1e size category (defaults to `"med"`). */
  readonly size?: string;
  /** Additional immunities on top of `token.baseImmunities` (e.g. from active aura state). */
  readonly effectiveImmunities?: readonly string[];
  /** True when Antipaladin Aura of Cowardice suppresses target's fear immunity (mind-affecting immunity still applies). */
  readonly fearImmunitySuppressed?: boolean;
  /** Optional bonus to Demoralize DC from special abilities/traits (defaults to `0`). */
  readonly extraDcBonus?: number;
}

export interface DemoralizeActorInput {
  readonly token: SpatialToken;
  /** Actor PF1e size category (defaults to `"med"`). */
  readonly size?: string;
  /** Actor's Intimidate check total (d20 + skill bonus). */
  readonly checkTotal: number;
  /** Set true if `checkTotal` already includes the CRB p. 99 `±4` size modifier. */
  readonly sizeModifierAlreadyApplied?: boolean;
  /** Extra rounds added on success (e.g. Thug Rogue +1 round, defaults to `0`). */
  readonly bonusDurationRounds?: number;
  /** When false (PF1e RAW default), Demoralize never escalates `shaken` into `frightened`. */
  readonly allowFearEscalation?: boolean;
  /** Enforcer feat (APG p. 159): nonlethal melee damage dealt sets shaken duration in rounds. */
  readonly nonlethalDamageDealt?: number;
  /** Enforcer feat (APG p. 159): critical nonlethal hit applies `frightened` for 1 round. */
  readonly isCriticalHit?: boolean;
  /** Thug Rogue Frightening: if computed duration >= threshold (e.g. 4 rd), can frighten for 1 round. */
  readonly frightenThresholdRounds?: number | null;
  /** Condition applied on success (defaults to `"shaken"`). */
  readonly conditionId?: PF1ConditionId;
  /** Action label override. */
  readonly label?: string;
  /** Action mode (`"demoralize"`, `"dazzling-display"`, `"dreadful-carnage"`, `"area-demoralize"`). */
  readonly mode?: DemoralizeActionMode;
}

export interface DemoralizeTargetOutcome {
  readonly targetTokenId: string;
  readonly targetName: string;
  readonly hidden: boolean;
  readonly disposition: TokenDisposition;
  readonly distanceFt: number;
  readonly dc: number;
  readonly baseCheckTotal: number;
  readonly sizeModifier: -4 | 0 | 4;
  readonly effectiveCheckTotal: number;
  readonly margin: number;
  readonly applied: boolean;
  readonly resisted: boolean;
  readonly skippedReason: DemoralizeTargetSkipReason | null;
  readonly conditionId: PF1ConditionId | null;
  readonly durationRounds: number;
  readonly allowFearEscalation: boolean;
  readonly fearImmunityBypassedByCowardice: boolean;
}

export interface EvaluateDemoralizeOptions {
  readonly maxRangeFt?: number;
  readonly gridFeetPerSquare?: number;
  readonly requiresVisual?: boolean;
  readonly requiresAudible?: boolean;
  readonly requiresLineOfEffect?: boolean;
  readonly blockers?: readonly LineOfEffectBlocker[];
  readonly checkLineOfEffect?: (emitter: SpatialToken, target: SpatialToken) => boolean;
}

export interface EvaluateAreaDemoralizeOptions extends EvaluateDemoralizeOptions {
  /** Area radius in feet (defaults to `30` ft per Dazzling Display / Demoralize). */
  readonly radiusFt?: number;
  /** Area shape (`"emanation"` or `"cone"`, defaults to `"emanation"`). */
  readonly shape?: "emanation" | "cone";
  /** Cone opening angle in degrees when `shape === "cone"` (defaults to `90`). */
  readonly coneAngleDeg?: number;
  /** Which targets are affected (`"enemies"` default, `"all"`, `"allies"`, `"self-and-allies"`). */
  readonly affects?: "enemies" | "all" | "allies" | "self-and-allies";
  /**
   * Optional stationary placed origin on the canvas (e.g. from a placed Region or target square).
   * When omitted, the area centers on `actor.token`.
   */
  readonly placedOrigin?: {
    readonly x: number;
    readonly y: number;
    readonly elevationFt?: number;
    readonly levelId?: string | null;
    readonly facingDeg?: number;
    readonly footprintSquares?: number;
    readonly footprintHeightSquares?: number;
  };
}

export interface AreaDemoralizeResult {
  readonly mode: DemoralizeActionMode;
  readonly label: string;
  readonly sourceId: string;
  readonly emitterTokenId: string;
  readonly radiusFt: number;
  readonly shape: "emanation" | "cone";
  readonly affects: "enemies" | "all" | "allies" | "self-and-allies";
  readonly baseCheckTotal: number;
  readonly isPlacedOrigin: boolean;
  readonly targets: readonly DemoralizeTargetOutcome[];
  readonly affectedTargets: readonly DemoralizeTargetOutcome[];
  readonly resistedTargets: readonly DemoralizeTargetOutcome[];
  readonly skippedTargets: readonly DemoralizeTargetOutcome[];
  readonly citation: RuleCitation;
}

/* -------------------------------------------------------------------------- */
/*  Immunity & Disposition Helpers                                            */
/* -------------------------------------------------------------------------- */

function collectNormalizedImmunities(target: DemoralizeTargetInput): ReadonlySet<string> {
  const out = new Set<string>();
  for (const raw of target.token.baseImmunities ?? []) {
    const s = String(raw ?? "").trim().toLowerCase();
    if (s) out.add(s);
  }
  for (const raw of target.effectiveImmunities ?? []) {
    const s = String(raw ?? "").trim().toLowerCase();
    if (s) out.add(s);
  }
  return out;
}

function hasMindAffectingImmunity(immunities: ReadonlySet<string>): boolean {
  return (
    immunities.has("mind-affecting")
    || immunities.has("mindaffecting")
    || immunities.has("mind affecting")
  );
}

function areFriendlyTokens(a: SpatialToken, b: SpatialToken): boolean {
  if (a.id === b.id) return true;
  if (a.faction && b.faction) return a.faction === b.faction;
  if (a.disposition === "secret" || b.disposition === "secret") return false;
  if (a.disposition === "neutral" || b.disposition === "neutral") return false;
  return a.disposition === b.disposition;
}

function areHostileTokens(a: SpatialToken, b: SpatialToken): boolean {
  if (a.id === b.id) return false;
  if (a.faction && b.faction) return a.faction !== b.faction;
  if (a.disposition === "neutral" || b.disposition === "neutral") return false;
  if (a.disposition === "secret") {
    return a.secretHostile !== false && b.disposition === "friendly";
  }
  if (b.disposition === "secret") {
    return b.secretHostile !== false && a.disposition === "friendly";
  }
  return a.disposition !== b.disposition;
}

function matchesAreaAffects(
  affects: "enemies" | "all" | "allies" | "self-and-allies",
  emitter: SpatialToken,
  target: SpatialToken,
): boolean {
  switch (affects) {
    case "all":
      return target.id !== emitter.id;
    case "enemies":
      return areHostileTokens(emitter, target);
    case "allies":
      return target.id !== emitter.id && areFriendlyTokens(emitter, target);
    case "self-and-allies":
      return areFriendlyTokens(emitter, target);
  }
}

/* -------------------------------------------------------------------------- */
/*  Core Single-Target Demoralize Evaluator (CRB p. 99)                       */
/* -------------------------------------------------------------------------- */

/**
 * Evaluates a single-target PF1e RAW Intimidate: Demoralize check (CRB p. 99).
 */
export function evaluateDemoralizeTarget(
  actor: DemoralizeActorInput,
  target: DemoralizeTargetInput,
  options: EvaluateDemoralizeOptions = {},
): DemoralizeTargetOutcome {
  const maxRangeFt = options.maxRangeFt ?? 30;
  const gridFeetPerSquare = options.gridFeetPerSquare ?? 5;
  const requiresVisual = options.requiresVisual ?? true;
  const requiresAudible = options.requiresAudible ?? true;
  const requiresLineOfEffect = options.requiresLineOfEffect ?? true;
  const allowFearEscalation = actor.allowFearEscalation === true;
  const conditionId: PF1ConditionId = actor.conditionId ?? "shaken";
  const bonusDurationRounds = Math.max(0, Math.floor(Number(actor.bonusDurationRounds ?? 0) || 0));

  const targetHd = Math.max(0, Math.floor(Number(target.hitDice ?? target.token.hitDice ?? 1) || 0));
  const targetWisMod = Math.trunc(Number(target.wisMod ?? 0) || 0);
  const extraDc = Math.trunc(Number(target.extraDcBonus ?? 0) || 0);
  const dc = 10 + targetHd + targetWisMod + extraDc;

  const baseCheckTotal = Math.trunc(Number(actor.checkTotal) || 0);
  const sizeModifier: -4 | 0 | 4 = actor.sizeModifierAlreadyApplied
    ? 0
    : computeIntimidateSizeModifier(actor.size, target.size);
  const effectiveCheckTotal = baseCheckTotal + sizeModifier;
  const margin = effectiveCheckTotal - dc;

  const distanceFt = measurePF1eDistanceFt(actor.token, target.token, gridFeetPerSquare);
  const hidden = Boolean(target.token.hidden || target.token.disposition === "secret");

  const buildSkipped = (
    skippedReason: DemoralizeTargetSkipReason,
    fearImmunityBypassedByCowardice = false,
  ): DemoralizeTargetOutcome =>
    Object.freeze({
      targetTokenId: target.token.id,
      targetName: target.token.name,
      hidden,
      disposition: target.token.disposition,
      distanceFt,
      dc,
      baseCheckTotal,
      sizeModifier,
      effectiveCheckTotal,
      margin,
      applied: false,
      resisted: false,
      skippedReason,
      conditionId: null,
      durationRounds: 0,
      allowFearEscalation,
      fearImmunityBypassedByCowardice,
    });

  // v14 scene level isolation
  if ((actor.token.levelId ?? null) !== (target.token.levelId ?? null)) {
    return buildSkipped("different-level");
  }

  // Range check (30 ft RAW)
  if (distanceFt > maxRangeFt) {
    return buildSkipped("out-of-range");
  }

  // Line of Effect check
  if (requiresLineOfEffect && actor.token.id !== target.token.id) {
    if (options.checkLineOfEffect && !options.checkLineOfEffect(actor.token, target.token)) {
      return buildSkipped("blocked-line-of-effect");
    }
    if (options.blockers && options.blockers.length > 0) {
      const wall = findLineOfEffectBlocker(actor.token, target.token, options.blockers);
      if (wall) {
        return buildSkipped("blocked-line-of-effect");
      }
    }
  }

  // Sensory gates (CRB p. 99: target must be able to see and hear you)
  if (requiresVisual && target.token.isBlinded) {
    return buildSkipped("cannot-see");
  }
  if (requiresAudible && target.token.isDeafened) {
    return buildSkipped("cannot-hear");
  }

  // Immunity gates (Mind-affecting always blocks; Fear blocks unless stripped by Aura of Cowardice)
  const immunities = collectNormalizedImmunities(target);
  if (hasMindAffectingImmunity(immunities)) {
    return buildSkipped("immune-mind-affecting");
  }
  const hasFearImmunity = immunities.has("fear");
  const fearImmunityBypassedByCowardice = hasFearImmunity && target.fearImmunitySuppressed === true;
  if (hasFearImmunity && !fearImmunityBypassedByCowardice) {
    return buildSkipped("immune-fear");
  }

  // Check resolution: DC = 10 + HD + Wis; Duration = 1 + floor((check - DC) / 5) rounds
  if (margin < 0) {
    return Object.freeze({
      targetTokenId: target.token.id,
      targetName: target.token.name,
      hidden,
      disposition: target.token.disposition,
      distanceFt,
      dc,
      baseCheckTotal,
      sizeModifier,
      effectiveCheckTotal,
      margin,
      applied: false,
      resisted: true,
      skippedReason: null,
      conditionId: null,
      durationRounds: 0,
      allowFearEscalation,
      fearImmunityBypassedByCowardice,
    });
  }

  // Enforcer feat (APG p. 159): shaken for rounds equal to nonlethal damage dealt (frightened 1 rd on crit)
  let durationRounds = 1 + Math.floor(margin / 5) + bonusDurationRounds;
  let effectiveCondition: PF1ConditionId = conditionId;
  if (actor.mode === "enforcer" && typeof actor.nonlethalDamageDealt === "number" && Number.isFinite(actor.nonlethalDamageDealt) && actor.nonlethalDamageDealt > 0) {
    if (actor.isCriticalHit) {
      effectiveCondition = "frightened";
      durationRounds = 1;
    } else {
      durationRounds = Math.max(1, Math.floor(actor.nonlethalDamageDealt)) + bonusDurationRounds;
    }
  } else if (
    typeof actor.frightenThresholdRounds === "number"
    && Number.isFinite(actor.frightenThresholdRounds)
    && durationRounds >= actor.frightenThresholdRounds
  ) {
    effectiveCondition = "frightened";
    durationRounds = 1;
  }

  return Object.freeze({
    targetTokenId: target.token.id,
    targetName: target.token.name,
    hidden,
    disposition: target.token.disposition,
    distanceFt,
    dc,
    baseCheckTotal,
    sizeModifier,
    effectiveCheckTotal,
    margin,
    applied: true,
    resisted: false,
    skippedReason: null,
    conditionId: effectiveCondition,
    durationRounds,
    allowFearEscalation,
    fearImmunityBypassedByCowardice,
  });
}

/* -------------------------------------------------------------------------- */
/*  Area Demoralize Evaluator (Dazzling Display / Placed Area Effect)         */
/* -------------------------------------------------------------------------- */

/**
 * Evaluates an Area Demoralize check (Dazzling Display, Dreadful Carnage, Blistering Invective,
 * or a placed area demoralize zone) across all candidate tokens in the scene.
 */
export function evaluateAreaDemoralize(
  actor: DemoralizeActorInput,
  candidates: readonly DemoralizeTargetInput[],
  options: EvaluateAreaDemoralizeOptions = {},
): AreaDemoralizeResult {
  const mode: DemoralizeActionMode = actor.mode ?? "area-demoralize";
  const radiusFt = Math.max(5, Math.floor(Number(options.radiusFt ?? options.maxRangeFt ?? 30) || 30));
  const shape: "emanation" | "cone" = options.shape === "cone" ? "cone" : "emanation";
  const affects = options.affects ?? "enemies";
  const gridFeetPerSquare = options.gridFeetPerSquare ?? 5;
  const coneAngleDeg = options.coneAngleDeg ?? 90;

  const isPlacedOrigin = Boolean(options.placedOrigin);
  const originToken: SpatialToken = options.placedOrigin
    ? {
        ...actor.token,
        id: `${actor.token.id}:placed-origin`,
        x: options.placedOrigin.x,
        y: options.placedOrigin.y,
        elevationFt: options.placedOrigin.elevationFt ?? actor.token.elevationFt ?? 0,
        levelId: options.placedOrigin.levelId !== undefined
          ? options.placedOrigin.levelId
          : (actor.token.levelId ?? null),
        facingDeg: options.placedOrigin.facingDeg ?? actor.token.facingDeg ?? 90,
        footprintSquares: options.placedOrigin.footprintSquares ?? 1,
        footprintHeightSquares:
          options.placedOrigin.footprintHeightSquares
          ?? options.placedOrigin.footprintSquares
          ?? 1,
      }
    : actor.token;

  const evalActor: DemoralizeActorInput = {
    ...actor,
    token: originToken,
    mode,
  };

  const outcomes: DemoralizeTargetOutcome[] = [];
  for (const candidate of candidates) {
    if (candidate.token.id === actor.token.id && affects !== "self-and-allies") {
      continue;
    }
    if (!matchesAreaAffects(affects, actor.token, candidate.token)) {
      continue;
    }

    const distanceFt = measurePF1eDistanceFt(originToken, candidate.token, gridFeetPerSquare);
    if ((originToken.levelId ?? null) !== (candidate.token.levelId ?? null)) {
      continue;
    }
    if (distanceFt > radiusFt) {
      continue;
    }
    if (shape === "cone" && !isTargetInsideAuraCone(originToken, candidate.token, coneAngleDeg)) {
      continue;
    }

    const outcome = evaluateDemoralizeTarget(evalActor, candidate, {
      ...options,
      maxRangeFt: radiusFt,
      gridFeetPerSquare,
    });
    outcomes.push(outcome);
  }

  const label = actor.label ?? DEMORALIZE_ACTION_SPECS[mode]?.label ?? "Area Demoralize";

  const citation = mode === "dazzling-display" ? CRB(120) : CRB(99);

  return Object.freeze({
    mode,
    label,
    sourceId: `action:${mode}:${actor.token.id}`,
    emitterTokenId: actor.token.id,
    radiusFt,
    shape,
    affects,
    baseCheckTotal: Math.trunc(Number(actor.checkTotal) || 0),
    isPlacedOrigin,
    targets: Object.freeze(outcomes),
    affectedTargets: Object.freeze(outcomes.filter((t) => t.applied)),
    resistedTargets: Object.freeze(outcomes.filter((t) => t.resisted)),
    skippedTargets: Object.freeze(outcomes.filter((t) => t.skippedReason !== null)),
    citation,
  });
}

/* -------------------------------------------------------------------------- */
/*  Privacy-Safe Chat Card View Model                                         */
/* -------------------------------------------------------------------------- */

export interface DemoralizeChatTargetRow {
  readonly targetTokenId: string;
  readonly targetName: string;
  readonly status: "applied" | "resisted" | "skipped";
  readonly badgeText: string;
  readonly conditionId: PF1ConditionId | null;
  readonly durationRounds: number;
  readonly allowFearEscalation: boolean;
  /** GM-only numeric breakdown (strictly `null` for player viewers). */
  readonly gmDetail: string | null;
}

export interface DemoralizeChatCardViewModel {
  readonly mode: DemoralizeActionMode;
  readonly label: string;
  readonly viewer: "gm" | "player";
  readonly baseCheckTotal: number;
  readonly radiusFt: number;
  readonly appliedCount: number;
  readonly resistedCount: number;
  readonly rows: readonly DemoralizeChatTargetRow[];
  readonly gmApplyActions: readonly {
    readonly targetTokenId: string;
    readonly conditionId: PF1ConditionId;
    readonly durationRounds: number;
    readonly allowFearEscalation: boolean;
    readonly sourceId: string;
  }[];
}

function formatSkipBadge(reason: DemoralizeTargetSkipReason, isGm: boolean): string {
  switch (reason) {
    case "immune-mind-affecting":
      return isGm ? "Immune (Mind-Affecting)" : "No Effect";
    case "immune-fear":
      return isGm ? "Immune (Fear)" : "No Effect";
    case "cannot-see":
      return "Cannot See";
    case "cannot-hear":
      return "Cannot Hear";
    case "blocked-line-of-effect":
      return "Blocked (Line of Effect)";
    case "out-of-range":
      return "Out of Range";
    case "different-level":
      return "Different Level";
    case "outside-cone":
      return "Outside Area";
    case "disposition-excluded":
      return "Excluded";
  }
}

function isHiddenOrSecretDemoralizeTarget(t: DemoralizeTargetOutcome): boolean {
  return Boolean(t.hidden || t.disposition === "secret" || (t.disposition as unknown) === -2);
}

/**
 * Builds a privacy-safe Demoralize / Area Demoralize chat card view model.
 * Hidden / `SECRET` targets and enemy HD/DC details are strictly stripped for player viewers.
 */
export function buildDemoralizeChatCardViewModel(
  result: AreaDemoralizeResult,
  options: { readonly viewer: "gm" | "player" },
): DemoralizeChatCardViewModel {
  const isGm = options.viewer === "gm";
  const visibleTargets = isGm
    ? result.targets
    : result.targets.filter((t) => !isHiddenOrSecretDemoralizeTarget(t));

  const rows: DemoralizeChatTargetRow[] = visibleTargets.map((t) => {
    const status: DemoralizeChatTargetRow["status"] = t.applied
      ? "applied"
      : t.resisted
        ? "resisted"
        : "skipped";
    const condLabel = t.conditionId
      ? t.conditionId.charAt(0).toUpperCase() + t.conditionId.slice(1)
      : "Shaken";
    const badgeText = t.applied
      ? `${condLabel} (${t.durationRounds} rd)`
      : t.resisted
        ? "Resisted"
        : formatSkipBadge(t.skippedReason ?? "out-of-range", isGm);

    const sizeNote = t.sizeModifier === 0 ? "" : `, size ${t.sizeModifier > 0 ? "+4" : "-4"}`;
    const cowardiceNote = t.fearImmunityBypassedByCowardice ? ", Cowardice bypassed fear immunity" : "";
    const gmDetail = isGm
      ? `Check ${t.effectiveCheckTotal}${sizeNote} vs DC ${t.dc} (${t.margin >= 0 ? "+" : ""}${t.margin})${cowardiceNote}`
      : null;

    return Object.freeze({
      targetTokenId: t.targetTokenId,
      targetName: t.targetName,
      status,
      badgeText,
      conditionId: t.conditionId,
      durationRounds: t.durationRounds,
      allowFearEscalation: t.allowFearEscalation,
      gmDetail,
    });
  });

  const gmApplyActions = isGm
    ? result.affectedTargets
        .filter((t): t is DemoralizeTargetOutcome & { readonly conditionId: PF1ConditionId } => t.conditionId !== null)
        .map((t) =>
          Object.freeze({
            targetTokenId: t.targetTokenId,
            conditionId: t.conditionId,
            durationRounds: t.durationRounds,
            allowFearEscalation: t.allowFearEscalation,
            sourceId: result.sourceId,
          }),
        )
    : [];

  return Object.freeze({
    mode: result.mode,
    label: result.label,
    viewer: options.viewer,
    baseCheckTotal: result.baseCheckTotal,
    radiusFt: result.radiusFt,
    appliedCount: rows.filter((r) => r.status === "applied").length,
    resistedCount: rows.filter((r) => r.status === "resisted").length,
    rows: Object.freeze(rows),
    gmApplyActions: Object.freeze(gmApplyActions),
  });
}

/* -------------------------------------------------------------------------- */
/*  Placed Area-Effect Foundry v14 RegionDocument Payload Builder             */
/* -------------------------------------------------------------------------- */

export interface PlacedAreaEffectRegionInput {
  readonly name: string;
  readonly slug: string;
  readonly kind: "instant-demoralize" | "persistent-aura";
  /** Center point in canvas pixels. */
  readonly originPx: { readonly x: number; readonly y: number };
  readonly radiusFt: number;
  readonly shape?: "emanation" | "cone";
  readonly coneAngleDeg?: number;
  readonly facingDeg?: number;
  readonly gridSizePx?: number;
  readonly gridFeetPerSquare?: number;
  readonly elevationFt?: number;
  readonly levelId?: string | null;
  readonly disposition?: TokenDisposition;
  readonly faction?: string;
  readonly affects?: AuraRule["affects"];
  readonly requiresLineOfEffect?: boolean;
  readonly suppressesMagic?: boolean;
  readonly powerType?: AuraPowerType;
  readonly appliedConditions?: readonly PF1ConditionId[];
  readonly inlineRules?: readonly PF1RuleElementSource[];
  readonly allowFearEscalation?: boolean;
  readonly mindAffecting?: boolean;
  readonly requiresAudible?: boolean;
  readonly requiresVisual?: boolean;
  readonly active?: boolean;
  readonly hidden?: boolean;
  readonly color?: string;
  readonly opacity?: number;
  /** Optional duration in rounds for `foundry-clock-bridge.mjs` automatic Region expiry. */
  readonly durationRounds?: number;
  readonly currentRound?: number;
  readonly worldTimeSeconds?: number;
  readonly casterActorUuid?: string | null;
  readonly casterTokenId?: string | null;
}

export interface PlacedAreaEffectRegionPayload {
  readonly name: string;
  readonly color: string;
  readonly visibility: number;
  readonly elevation: { readonly bottom: number | null; readonly top: number | null };
  readonly levels: readonly string[];
  readonly shapes: readonly Record<string, unknown>[];
  readonly flags: {
    readonly "pf1-next": {
      readonly placedAura?: Record<string, unknown>;
      readonly areaEffectKind: "instant-demoralize" | "persistent-aura";
      readonly spellClock?: Record<string, unknown>;
    };
  };
}

/**
 * Builds a Foundry v14 `RegionDocument` creation payload for a placed canvas area effect:
 * - `"instant-demoralize"`: placed burst/emanation used to capture targets and immediately apply
 *   non-escalating `shaken` via `evaluateAreaDemoralize`.
 * - `"persistent-aura"`: stationary toggleable canvas aura zone (`flags["pf1-next"].placedAura`)
 *   automatically synced by `syncCanvasAuras()` and auto-expired when `durationRounds` is provided.
 */
export function createPlacedAreaEffectRegionData(
  input: PlacedAreaEffectRegionInput,
): PlacedAreaEffectRegionPayload {
  const gridSizePx = Number.isFinite(input.gridSizePx) && (input.gridSizePx ?? 0) > 0
    ? Number(input.gridSizePx)
    : 100;
  const gridFeetPerSquare = Number.isFinite(input.gridFeetPerSquare) && (input.gridFeetPerSquare ?? 0) > 0
    ? Number(input.gridFeetPerSquare)
    : 5;
  const radiusFt = Math.max(5, Math.floor(Number(input.radiusFt) || 30));
  const radiusPx = (radiusFt / gridFeetPerSquare) * gridSizePx;
  const shapeType = input.shape === "cone" ? "cone" : "emanation";
  const elevationFt = Number.isFinite(input.elevationFt) ? Number(input.elevationFt) : 0;
  const color = input.color ?? (input.affects === "enemies" ? "#b85c6a" : "#5c8ab5");
  const hidden = Boolean(input.hidden || input.disposition === "secret");

  const shape = shapeType === "cone"
    ? {
        type: "cone",
        x: input.originPx.x,
        y: input.originPx.y,
        radius: radiusPx,
        angle: input.coneAngleDeg ?? 90,
        rotation: input.facingDeg ?? 90,
      }
    : {
        type: "circle",
        x: input.originPx.x,
        y: input.originPx.y,
        radius: radiusPx,
      };

  const durationRounds = typeof input.durationRounds === "number" && Number.isFinite(input.durationRounds) && input.durationRounds > 0
    ? Math.floor(input.durationRounds)
    : null;
  const currentRound = Math.max(0, Math.floor(Number(input.currentRound ?? 0) || 0));
  const worldTime = Math.max(0, Number(input.worldTimeSeconds ?? 0) || 0);

  const spellClock = durationRounds !== null
    ? {
        durationRounds,
        startRound: currentRound,
        expiresAtRound: currentRound + durationRounds,
        startTimeSeconds: worldTime,
        expiresAtWorldTime: worldTime + durationRounds * 6,
        casterActorUuid: input.casterActorUuid ?? null,
        casterTokenId: input.casterTokenId ?? null,
        expiresOnCasterTurnStart: true,
      }
    : undefined;

  const placedAura = input.kind === "persistent-aura"
    ? {
        active: input.active !== false,
        slug: input.slug.trim().toLowerCase(),
        label: input.name,
        originPx: { x: input.originPx.x, y: input.originPx.y },
        gridX: Math.floor(input.originPx.x / gridSizePx),
        gridY: Math.floor(input.originPx.y / gridSizePx),
        elevationFt,
        ...(input.levelId ? { levelId: input.levelId } : {}),
        radiusFt,
        shape: shapeType,
        ...(shapeType === "cone" ? { coneAngleDeg: input.coneAngleDeg ?? 90, facingDeg: input.facingDeg ?? 90 } : {}),
        disposition: input.disposition ?? "friendly",
        ...(input.faction ? { faction: input.faction } : {}),
        affects: input.affects ?? "enemies",
        requiresLineOfEffect: input.requiresLineOfEffect !== false,
        suppressesMagic: Boolean(input.suppressesMagic),
        powerType: input.powerType ?? (input.suppressesMagic ? "spell" : "Ex"),
        ...(input.appliedConditions ? { appliedConditions: [...input.appliedConditions] } : {}),
        ...(input.inlineRules ? { inlineRules: [...input.inlineRules] } : {}),
        ...(input.allowFearEscalation !== undefined ? { allowFearEscalation: input.allowFearEscalation } : {}),
        ...(input.mindAffecting !== undefined ? { mindAffecting: input.mindAffecting } : {}),
        ...(input.requiresAudible !== undefined ? { requiresAudible: input.requiresAudible } : {}),
        ...(input.requiresVisual !== undefined ? { requiresVisual: input.requiresVisual } : {}),
        hidden,
        visual: {
          color,
          opacity: input.opacity ?? 0.16,
          showToPlayers: !hidden,
        },
      }
    : undefined;

  return {
    name: input.name,
    color,
    visibility: hidden ? 0 : 2,
    elevation: { bottom: elevationFt, top: elevationFt + radiusFt },
    levels: input.levelId ? [input.levelId] : [],
    shapes: [shape],
    flags: {
      "pf1-next": {
        areaEffectKind: input.kind,
        ...(placedAura ? { placedAura } : {}),
        ...(spellClock ? { spellClock } : {}),
      },
    },
  };
}
