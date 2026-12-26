/**
 * Pure-TypeScript PF1e-Next Damage Pipeline (Phase 1-3).
 *
 * Zero Foundry VTT globals — executes strictly in the domain layer and invokes
 * `ResistanceDRResolver` server-side on every resolution so UI shortcuts (Shift-click,
 * `skipApplyDamageDialogs`) can never bypass DR, ER, Immunity, Vulnerability, or Hardness.
 *
 * Fixes audited pf1-core defects:
 * - RE-001: +50% Energy Vulnerability applied directly to final HP damage.
 * - RE-002: Domain-layer defense resolution (never skipped by UI dialogs).
 * - RE-008: Exact `DR/X and Y` conjunction vs `OR` disjunction & `+1/+3/+4/+5` bypass.
 * - RE-010: Selective Precision/Crit immunity & Incorporeal 50% vs Force/Ghost Touch.
 * - RE-019: Hardness applies to untyped damage; bypassed only by actual Adamantine < 20.
 *
 * Provenance: original_book_verified = false.
 */

import {
  resolveBonusLedger,
  type BonusLedgerEntry,
  type ResolvedModifier,
} from "../engine/bonus-ledger";
import { evaluatePredicate } from "../engine/predicate-evaluator";
import {
  ENERGY_DAMAGE_TYPES,
  PHYSICAL_DAMAGE_TYPES,
  ResistanceDRResolver,
  computeEffectiveBypassTraits,
  normalizeDamageTrait,
  type DamagePart,
  type DamageResolutionResult,
  type IncomingDamageAttack,
  type PoolUpdate,
  type SaveResolutionContext,
  type TargetDefenseProfile,
} from "../engine/resistance-dr";
import type {
  PredicateStatement,
  RollContext,
  ShadowedModifierDiagnostic,
} from "../engine/types";
import type { DamageResolutionBreakdown } from "./index";

/* -------------------------------------------------------------------------- */
/*  Deterministic Injectable RNG & Dice Rolling                               */
/* -------------------------------------------------------------------------- */

/**
 * Deterministic injectable RNG contract for 100% reproducible combat tests.
 */
export interface CombatRng {
  /** Returns an integer in `[1, sides]` inclusive. */
  rollDie(sides: number, label?: string): number;
}

/**
 * Creates a deterministic RNG backed by an explicit sequence of die results.
 * Throws if the sequence runs out unless a `fallback` generator is supplied.
 */
export function createSequenceRng(
  rolls: readonly number[],
  fallback?: (sides: number, label?: string) => number,
): CombatRng {
  let cursor = 0;
  return {
    rollDie(sides: number, label?: string): number {
      const normalizedSides = Math.max(1, Math.floor(sides));
      if (cursor < rolls.length) {
        const raw = rolls[cursor]!;
        cursor += 1;
        return Math.max(1, Math.min(normalizedSides, Math.floor(raw)));
      }
      if (fallback) {
        const raw = fallback(normalizedSides, label);
        return Math.max(1, Math.min(normalizedSides, Math.floor(raw)));
      }
      throw new Error(
        `Deterministic CombatRng sequence exhausted at index ${cursor} (requested d${normalizedSides}${label ? ` for ${label}` : ""}).`,
      );
    },
  };
}

/**
 * Creates a reproducible Mulberry32 PRNG-backed `CombatRng`.
 */
export function createSeededRng(seed: number): CombatRng {
  let state = seed >>> 0;
  return {
    rollDie(sides: number): number {
      const normalizedSides = Math.max(1, Math.floor(sides));
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      const unit = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      return Math.floor(unit * normalizedSides) + 1;
    },
  };
}

/**
 * Default non-deterministic runtime RNG using `Math.random()`.
 */
export function createDefaultRng(): CombatRng {
  return {
    rollDie(sides: number): number {
      const normalizedSides = Math.max(1, Math.floor(sides));
      return Math.floor(Math.random() * normalizedSides) + 1;
    },
  };
}

export interface ParsedDiceTerm {
  readonly sign: 1 | -1;
  readonly kind: "dice" | "flat";
  readonly count: number;
  readonly sides: number;
  readonly value: number;
}

export interface EvaluatedDiceRoll {
  readonly formula: string;
  readonly total: number;
  readonly diceRolls: readonly number[];
  readonly flatTotal: number;
  readonly hasDice: boolean;
}

const TERM_TOKEN_RE = /([+-]?)\s*(?:(\d*)d(\d+)|(\d+))/gi;

/**
 * Parses a simple PF1e dice expression (e.g., `"1d8"`, `"2d6+4"`, `"1d8 + 1d6 - 2"`).
 */
export function parseDiceFormula(formula: string): readonly ParsedDiceTerm[] {
  const trimmed = formula.trim();
  if (!trimmed) {
    return [];
  }

  const terms: ParsedDiceTerm[] = [];
  TERM_TOKEN_RE.lastIndex = 0;
  let consumed = 0;

  for (let match = TERM_TOKEN_RE.exec(trimmed); match !== null; match = TERM_TOKEN_RE.exec(trimmed)) {
    const gap = trimmed.slice(consumed, match.index).trim();
    if (gap.length > 0) {
      throw new Error(`Invalid token "${gap}" in dice formula "${formula}".`);
    }
    consumed = match.index + match[0].length;

    const sign: 1 | -1 = match[1] === "-" ? -1 : 1;
    const dieSidesRaw = match[3];
    if (dieSidesRaw !== undefined) {
      const countRaw = match[2];
      const count = countRaw && countRaw.length > 0 ? Number.parseInt(countRaw, 10) : 1;
      const sides = Number.parseInt(dieSidesRaw, 10);
      if (!Number.isFinite(count) || !Number.isFinite(sides) || count < 0 || sides <= 0) {
        throw new Error(`Invalid dice term "${match[0]}" in formula "${formula}".`);
      }
      terms.push({ sign, kind: "dice", count, sides, value: 0 });
    } else {
      const flat = Number.parseInt(match[4] ?? "0", 10);
      terms.push({ sign, kind: "flat", count: 0, sides: 0, value: flat });
    }
  }

  const trailing = trimmed.slice(consumed).trim();
  if (trailing.length > 0) {
    throw new Error(`Invalid trailing token "${trailing}" in dice formula "${formula}".`);
  }

  return terms;
}

/**
 * Evaluates a dice expression deterministically using `rng`.
 */
export function rollDiceFormula(
  formula: string,
  rng: CombatRng,
  label?: string,
): EvaluatedDiceRoll {
  const terms = parseDiceFormula(formula);
  const diceRolls: number[] = [];
  let total = 0;
  let flatTotal = 0;
  let hasDice = false;

  for (const term of terms) {
    if (term.kind === "dice") {
      hasDice = true;
      for (let i = 0; i < term.count; i += 1) {
        const roll = rng.rollDie(term.sides, label);
        diceRolls.push(term.sign === -1 ? -roll : roll);
        total += term.sign * roll;
      }
    } else {
      flatTotal += term.sign * term.value;
      total += term.sign * term.value;
    }
  }

  return {
    formula: formula.trim(),
    total,
    diceRolls,
    flatTotal,
    hasDice,
  };
}

/* -------------------------------------------------------------------------- */
/*  Damage Pipeline Types                                                     */
/* -------------------------------------------------------------------------- */

export type DamageInstanceCategory =
  | "weapon-base"
  | "weapon-extra"
  | "bonus-flat"
  | "precision"
  | "elemental"
  | "energy"
  | "crit-burst"
  | "bleed"
  | "vital-strike"
  | "untyped";

/**
 * A single damage component before rolling and target defense mitigation.
 */
export interface DamageInstanceSpec {
  readonly id?: string;
  readonly label?: string;
  readonly damageType: string;
  readonly secondaryDamageTypes?: readonly string[];
  readonly category: DamageInstanceCategory;
  /** Dice formula such as `"1d8"`, `"2d6"`, `"4d6"`. Ignored when `fixedAmount` is provided. */
  readonly formula?: string;
  /** Additional flat bonus (e.g., Str mod, enhancement, Power Attack). */
  readonly flatBonus?: number;
  /** Pre-rolled exact damage amount (overrides `formula` + `flatBonus`). */
  readonly fixedAmount?: number;
  /**
   * Explicit crit multiplication override.
   * Per PF1e RAW (CRB p. 184):
   * - `weapon-base` and `bonus-flat` default to `true`.
   * - `precision`, `elemental`, `energy`, `vital-strike`, `bleed` are NEVER multiplied (`false`).
   */
  readonly multiplyOnCrit?: boolean;
  /** For `crit-burst` (e.g., Flaming Burst): scales dice `(critMultiplier - 1)` times capped at 3 (default `true`). */
  readonly scaleWithCritMultiplier?: boolean;
  /** True when this damage component deals nonlethal damage (e.g., Merciful weapon or unarmed). */
  readonly nonlethal?: boolean;
  /** Overrides object halving when true (e.g., acid/sonic vs objects). */
  readonly fullDamageToObjects?: boolean;
  /** Optional Stage-5 predicate gating this damage component. */
  readonly predicate?: readonly PredicateStatement[];
}

/**
 * Predicated `BonusLedgerEntry` for flat damage bonuses (e.g. Power Attack, Weapon Specialization).
 */
export interface PredicatedDamageModifier extends BonusLedgerEntry {
  readonly predicate?: readonly PredicateStatement[];
  /** Default `true` per PF1e RAW for flat damage bonuses; set `false` for precision flat bonuses. */
  readonly multiplyOnCrit?: boolean;
  readonly isPrecision?: boolean;
}

export interface DamagePipelineInput {
  readonly instances: readonly DamageInstanceSpec[];
  readonly targetDefense?: TargetDefenseProfile;
  readonly isCritical?: boolean;
  readonly critMultiplier?: number;
  /**
   * Non-critical additive damage multiplier (e.g., Mounted Lance ×2, Spirited Charge ×3).
   * Multiplies weapon-base and crit-multiplied flat modifiers WITHOUT tagging them `isCritBonus: true`,
   * so `immuneCritical` never strips Spirited Charge damage (CRB p. 12, Bestiary p. 305).
   */
  readonly nonCritMultiplier?: number;
  readonly enhancementBonus?: number;
  readonly traits?: readonly string[];
  readonly isActualAdamantine?: boolean;
  readonly isNaturalAttack?: boolean;
  readonly attackerDrTraits?: readonly string[];
  readonly attackerAlignmentSubtypes?: readonly string[];
  readonly isMagical?: boolean;
  readonly isSpell?: boolean;
  readonly isSpellOrSupernatural?: boolean;
  readonly isChannelEnergy?: boolean;
  readonly isRanged?: boolean;
  readonly ignoresDR?: boolean;
  readonly ignoresHardness?: boolean;
  readonly isAreaEffect?: boolean;
  readonly isWeaponAttack?: boolean;
  readonly save?: SaveResolutionContext;
  /** Suppresses precision damage (e.g., concealment without Shadow Strike or Fortification). */
  readonly suppressPrecision?: boolean;
  /** Reason shown in audit breakdown when precision was suppressed before defenses. */
  readonly precisionSuppressionReason?: string;
  /** Optional Stage-5 `BonusLedger` flat damage modifiers. */
  readonly damageModifiers?: readonly PredicatedDamageModifier[];
  /** Selector target for `BonusLedger` resolution (default `"damage"`). */
  readonly damageLedgerTarget?: string;
  /** Stage-5 RollContext for evaluating predicates on instances and modifiers. */
  readonly rollContext?: RollContext;
  /** Primary weapon damage type used for `BonusLedger` flat bonuses. */
  readonly primaryDamageType?: string;
  /** When `true`, player-facing view redacts exact NPC DR, ER, Hardness, and Vulnerability math. */
  readonly gmPrivacyMode?: boolean;
  /** Injectable deterministic RNG (defaults to `Math.random()`). */
  readonly rng?: CombatRng;
  /** Optional per-instance replay dice keyed by `<instIdx>:base`, `<instIdx>:crit`, or `<instIdx>:crit-burst`. */
  readonly replayDiceByKey?: Readonly<Record<string, readonly number[]>>;
  /** Optional sink populated with per-instance rolled dice keyed by `<instIdx>:base` / `:crit` / `:crit-burst`. */
  readonly recordedDiceByKey?: Record<string, number[]>;
}

export interface RolledDamageAuditLine {
  readonly label: string;
  readonly damageType: string;
  /** Additional physical/combo damage types on this part (e.g., morningstar bludgeoning + piercing). */
  readonly secondaryDamageTypes?: readonly string[];
  readonly category: DamageInstanceCategory;
  readonly formula: string | null;
  readonly rolls: readonly number[];
  readonly flatBonus: number;
  readonly rawAmount: number;
  readonly finalAmount: number;
  readonly isPrecision: boolean;
  readonly isCritBonus: boolean;
  /** True when this rolled line deals nonlethal damage (e.g., Merciful weapon or unarmed). */
  readonly nonlethal?: boolean;
  /** Optional per-part Ghost Touch flag for mixed Clustered Shots parity on Apply. */
  readonly partGhostTouch?: boolean;
  /** Optional per-part magical flag for mixed Clustered Shots parity on Apply. */
  readonly partMagical?: boolean;
  /** Optional per-hit bypass traits for clustered energy parts (Apply parity). */
  readonly hitTraits?: readonly string[];
  /** Optional per-hit enhancement bonus for clustered energy parts (Apply parity). */
  readonly hitEnhancementBonus?: number;
  /** Optional per-hit actual Adamantine flag for clustered energy parts (Apply parity). */
  readonly hitIsActualAdamantine?: boolean;
  /** Optional per-hit magical flag for clustered energy parts (Apply parity). */
  readonly hitIsMagical?: boolean;
  /** Optional per-hit group index for clustered energy parts (ER applies per arrow per PF1e RAW). */
  readonly hitGroup?: number;
  readonly adjustments: readonly string[];
}

export interface DamageDefenseAudit {
  readonly drApplied: number;
  readonly drSourceLabel: string | null;
  readonly drBypassed: boolean;
  readonly effectiveBypassTraits: readonly string[];
  readonly hardnessApplied: number;
  readonly hardnessBypassedByAdamantine: boolean;
  readonly energyResistedTotal: number;
  readonly vulnerabilityBonusTotal: number;
  readonly incorporealReducedTotal: number;
  readonly precisionStripped: number;
  readonly criticalStripped: number;
  readonly swarmAdjustedTotal?: number;
  readonly regenerationSuppressed?: boolean;
  readonly regenerationSuppressedBy?: readonly string[];
  readonly saveMultiplier: number;
  readonly saveFeatureTriggered: DamageResolutionResult["saveFeatureTriggered"];
  readonly poolUpdates: readonly PoolUpdate[];
}

export interface DamageCompactSummary {
  readonly finalDamage: number;
  readonly rawDamage: number;
  readonly displayTypes: readonly string[];
  readonly headline: string;
  readonly defensesModifiedDamage: boolean;
}

export interface DamageCardView {
  readonly redacted: boolean;
  readonly showDefenseMath: boolean;
  readonly displayedDamage: number;
  readonly rawRolledDamage: number;
  readonly displayTypes: readonly string[];
  readonly headline: string;
  readonly qualitativeNotes: readonly string[];
  readonly auditLines: readonly {
    readonly label: string;
    readonly damageType: string;
    readonly formula: string | null;
    readonly rolls: readonly number[];
    readonly rawAmount: number;
    readonly finalAmount: number | null;
    readonly isPrecision: boolean;
    readonly isCritBonus: boolean;
    readonly adjustments: readonly string[];
  }[];
  readonly defenseAudit: DamageDefenseAudit | null;
}

export interface DamageApplicationResult {
  readonly totalRawDamage: number;
  readonly finalHpDamage: number;
  /** Total post-defense nonlethal damage included in `finalHpDamage` (0 when none). */
  readonly nonlethalDamage?: number;
  readonly isCritical: boolean;
  readonly critMultiplier: number;
  readonly clustered: boolean;
  readonly resolution: DamageResolutionResult;
  readonly breakdown: DamageResolutionBreakdown;
  readonly summary: DamageCompactSummary;
  readonly auditLines: readonly RolledDamageAuditLine[];
  readonly defenseAudit: DamageDefenseAudit;
  readonly poolUpdates: readonly PoolUpdate[];
  readonly updatedDefenseProfile: TargetDefenseProfile;
  readonly shadowedModifiers: readonly ShadowedModifierDiagnostic[];
  readonly gmPrivacyMode: boolean;
  readonly gmView: DamageCardView;
  readonly playerView: DamageCardView;
}

export interface ClusteredHitDamageInput {
  readonly hitLabel?: string;
  readonly instances: readonly DamageInstanceSpec[];
  readonly isCritical?: boolean;
  readonly critMultiplier?: number;
  /** Non-critical additive multiplier (e.g., Spirited Charge) never tagged `isCritBonus: true`. */
  readonly nonCritMultiplier?: number;
  readonly suppressPrecision?: boolean;
  readonly precisionSuppressionReason?: string;
  readonly damageModifiers?: readonly PredicatedDamageModifier[];
  /** Optional per-hit DR/incorporeal bypass traits (used for mixed ammo in Clustered Shots). */
  readonly traits?: readonly string[];
  readonly enhancementBonus?: number;
  readonly isActualAdamantine?: boolean;
  readonly isMagical?: boolean;
  /** Optional per-hit RNG so replay dice remain isolated per attack in Clustered Shots. */
  readonly rng?: CombatRng;
  /** Optional per-instance replay dice keyed by `<instIdx>:base`, `<instIdx>:crit`, or `<instIdx>:crit-burst`. */
  readonly replayDiceByKey?: Readonly<Record<string, readonly number[]>>;
  /** Optional sink populated with per-instance rolled dice keyed by `<instIdx>:base` / `:crit` / `:crit-burst`. */
  readonly recordedDiceByKey?: Record<string, number[]>;
}

export interface ClusteredDamagePipelineInput {
  readonly hits: readonly ClusteredHitDamageInput[];
  readonly targetDefense?: TargetDefenseProfile;
  readonly enhancementBonus?: number;
  readonly traits?: readonly string[];
  readonly isActualAdamantine?: boolean;
  readonly isNaturalAttack?: boolean;
  readonly attackerDrTraits?: readonly string[];
  readonly attackerAlignmentSubtypes?: readonly string[];
  readonly isMagical?: boolean;
  readonly isSpell?: boolean;
  readonly isSpellOrSupernatural?: boolean;
  readonly isChannelEnergy?: boolean;
  readonly isRanged?: boolean;
  readonly ignoresDR?: boolean;
  readonly ignoresHardness?: boolean;
  readonly isAreaEffect?: boolean;
  readonly isWeaponAttack?: boolean;
  readonly save?: SaveResolutionContext;
  readonly damageLedgerTarget?: string;
  readonly rollContext?: RollContext;
  readonly primaryDamageType?: string;
  readonly gmPrivacyMode?: boolean;
  readonly rng?: CombatRng;
}

/* -------------------------------------------------------------------------- */
/*  Internal Helpers                                                          */
/* -------------------------------------------------------------------------- */

const NON_MULTIPLIED_CATEGORIES = new Set<DamageInstanceCategory>([
  "precision",
  "elemental",
  "crit-burst",
  "bleed",
  "vital-strike",
]);

function shouldMultiplyOnCrit(spec: DamageInstanceSpec): boolean {
  // PF1e RAW (CRB pp. 184, 214): precision (Sneak Attack), elemental weapon dice (Flaming),
  // Vital Strike, bleed, and crit-burst dice are NEVER multiplied by crit multiplier.
  // Weaponlike energy spells (Scorching Ray, Shocking Grasp) and Bomb base 1d6+Int honor
  // explicit `spec.multiplyOnCrit === true`, while omitted `"energy"` still defaults to `false`.
  if (NON_MULTIPLIED_CATEGORIES.has(spec.category)) {
    return false;
  }
  if (spec.multiplyOnCrit !== undefined) {
    return spec.multiplyOnCrit;
  }
  return spec.category === "weapon-base" || spec.category === "bonus-flat";
}

function isPhysicalDrBucketPart(part: DamagePart): boolean {
  const normType = normalizeDamageTrait(part.damageType);
  if (PHYSICAL_DAMAGE_TYPES.has(normType)) {
    return true;
  }
  if ((part.secondaryDamageTypes ?? []).some((s) => PHYSICAL_DAMAGE_TYPES.has(normalizeDamageTrait(s)))) {
    return true;
  }
  return Boolean(part.isPrecision) && !ENERGY_DAMAGE_TYPES.has(normType) && normType !== "force";
}

function formatDamageTypeList(types: readonly string[]): string {
  const unique: string[] = [];
  for (const t of types) {
    const norm = t.trim().toLowerCase();
    if (norm && !unique.includes(norm)) {
      unique.push(norm);
    }
  }
  if (unique.length === 0) {
    return "untyped";
  }
  return unique.join(" + ");
}

/**
 * Formats the calm PF2e-style default damage headline, e.g. `"34 slashing damage"`.
 */
export function formatDamageHeadline(amount: number, types: readonly string[]): string {
  const clamped = Math.max(0, Math.floor(amount));
  const typeText = formatDamageTypeList(types);
  return `${clamped} ${typeText} damage`;
}

/**
 * Immutably applies `PoolUpdate` records (e.g., Stoneskin DR pool or Protection from Energy)
 * to a `TargetDefenseProfile`, returning a new defense profile for subsequent hits.
 */
export function applyPoolUpdatesToDefense(
  defense: TargetDefenseProfile,
  poolUpdates: readonly PoolUpdate[],
): TargetDefenseProfile {
  if (poolUpdates.length === 0) {
    return defense;
  }

  const drUpdates = new Map<string, number>();
  const erUpdates = new Map<string, number>();
  for (const update of poolUpdates) {
    if (update.kind === "dr") {
      drUpdates.set(update.id, update.remainingAfter);
    } else {
      erUpdates.set(update.id, update.remainingAfter);
    }
  }

  const updatedDr = defense.dr?.map((spec, idx) => {
    const id = spec.id ?? `dr-${idx}`;
    const nextRem = drUpdates.get(id);
    if (nextRem === undefined) {
      return spec;
    }
    return {
      ...spec,
      poolRemaining: nextRem,
    };
  });

  const updatedEr = defense.energyResistance?.map((spec, idx) => {
    const id = spec.id ?? `er-${idx}-${normalizeDamageTrait(spec.energyType)}`;
    const nextRem = erUpdates.get(id);
    if (nextRem === undefined) {
      return spec;
    }
    return {
      ...spec,
      poolRemaining: nextRem,
    };
  });

  return {
    ...defense,
    ...(updatedDr !== undefined ? { dr: updatedDr } : {}),
    ...(updatedEr !== undefined ? { energyResistance: updatedEr } : {}),
  };
}

interface RolledPartEntry {
  readonly part: DamagePart;
  readonly category: DamageInstanceCategory;
  readonly formula: string | null;
  readonly rolls: readonly number[];
  readonly flatBonus: number;
  readonly nonlethal?: boolean;
  readonly originalRawAmount?: number;
  readonly preDefenseNotes: readonly string[];
}

function applyNonlethalImmunity(
  entries: readonly RolledPartEntry[],
  targetDefense: TargetDefenseProfile,
): RolledPartEntry[] {
  const immuneToNonlethal = (targetDefense.energyImmunity ?? []).some(
    (trait) => normalizeDamageTrait(trait) === "nonlethal",
  );
  if (!immuneToNonlethal) {
    return [...entries];
  }
  return entries.map((entry) => {
    if (!entry.nonlethal || normalizeDamageTrait(entry.part.damageType) === "nonlethal") {
      return entry;
    }
    if (entry.part.amount <= 0) {
      return entry;
    }
    return {
      ...entry,
      originalRawAmount: entry.originalRawAmount ?? entry.part.amount,
      part: {
        ...entry.part,
        amount: 0,
      },
      preDefenseNotes: [...entry.preDefenseNotes, "immune to nonlethal"],
    };
  });
}

function buildRolledPartsForHit(
  instances: readonly DamageInstanceSpec[],
  options: {
    readonly isCritical: boolean;
    readonly critMultiplier: number;
    readonly nonCritMultiplier?: number;
    readonly suppressPrecision: boolean;
    readonly precisionSuppressionReason?: string;
    readonly damageModifiers?: readonly PredicatedDamageModifier[];
    readonly damageLedgerTarget: string;
    readonly rollContext?: RollContext;
    readonly primaryDamageType?: string;
    readonly rng: CombatRng;
    readonly replayDiceByKey?: Readonly<Record<string, readonly number[]>>;
    readonly recordedDiceByKey?: Record<string, number[]>;
    readonly hitPrefix?: string;
  },
): {
  readonly rolledEntries: RolledPartEntry[];
  readonly shadowedModifiers: ShadowedModifierDiagnostic[];
} {
  const rolledEntries: RolledPartEntry[] = [];
  const shadowedModifiers: ShadowedModifierDiagnostic[] = [];
  const { isCritical, critMultiplier, suppressPrecision, rng, replayDiceByKey, recordedDiceByKey } = options;
  const effectiveMultiplier = isCritical ? Math.max(2, Math.floor(critMultiplier)) : 1;
  const extraCritTimes = Math.max(0, effectiveMultiplier - 1);
  const effectiveNonCritMultiplier = Math.max(1, Math.floor(options.nonCritMultiplier ?? 1));
  const extraNonCritTimes = Math.max(0, effectiveNonCritMultiplier - 1);

  const makeKeyedRng = (key: string): CombatRng => {
    const seq = replayDiceByKey?.[key];
    let cursor = 0;
    return {
      rollDie(sides: number, label?: string): number {
        const s = Math.max(1, Math.floor(sides));
        let val: number;
        if (seq && cursor < seq.length) {
          val = Math.max(1, Math.min(s, Math.floor(seq[cursor]!)));
          cursor += 1;
        } else {
          val = rng.rollDie(s, label);
        }
        if (recordedDiceByKey) {
          const bucket = recordedDiceByKey[key] ?? (recordedDiceByKey[key] = []);
          bucket.push(val);
        }
        return val;
      },
    };
  };

  const prefixLabel = (base: string): string => (options.hitPrefix ? `${options.hitPrefix}: ${base}` : base);

  let inferredPrimaryType = options.primaryDamageType;
  let inferredSecondaryTypes: readonly string[] | undefined;
  let weaponBaseNonlethal = false;
  let weaponBaseUnclamped: number | null = null;
  let weaponBaseRolledDice = false;
  let weaponBaseCritUnclamped: number[] | null = null;
  let weaponBaseNonCritUnclamped: number[] | null = null;
  let weaponBaseNonCritEntryIdx: number | null = null;

  for (let instIdx = 0; instIdx < instances.length; instIdx += 1) {
    const spec = instances[instIdx]!;
    if (spec.predicate && spec.predicate.length > 0 && options.rollContext) {
      if (!evaluatePredicate(spec.predicate, options.rollContext)) {
        continue;
      }
    }

    const normType = normalizeDamageTrait(spec.damageType);
    if (spec.category === "weapon-base") {
      if (!inferredPrimaryType) {
        inferredPrimaryType = normType;
      }
      if (!inferredSecondaryTypes && spec.secondaryDamageTypes && spec.secondaryDamageTypes.length > 0) {
        inferredSecondaryTypes = [...spec.secondaryDamageTypes];
      }
      if (Boolean(spec.nonlethal) || normType === "nonlethal") {
        weaponBaseNonlethal = true;
      }
    }

    const isPrecision = spec.category === "precision";
    const isNonlethal = Boolean(spec.nonlethal) || normType === "nonlethal";
    const baseLabel = spec.label ?? (isPrecision ? "Precision" : normType);

    // Crit-burst dice (e.g., Flaming Burst) apply ONLY on confirmed critical hits.
    if (spec.category === "crit-burst") {
      if (!isCritical || extraCritTimes <= 0) {
        continue;
      }
      const burstRng = makeKeyedRng(`${instIdx}:crit-burst`);
      // CRB p. 469: burst bonus dice scale as ×2 -> 1d10, ×3 -> 2d10, ×4+ -> 3d10 max.
      const repeatCount = spec.scaleWithCritMultiplier === false
        ? 1
        : Math.min(3, Math.max(1, extraCritTimes));
      const rolls: number[] = [];
      let total = 0;
      let flatTotal = 0;
      const formulaStr = spec.fixedAmount !== undefined ? null : (spec.formula?.trim() ?? null);

      if (spec.fixedAmount !== undefined) {
        total = Math.max(0, Math.floor(spec.fixedAmount)) * repeatCount;
        flatTotal = total;
      } else {
        for (let r = 0; r < repeatCount; r += 1) {
          if (formulaStr) {
            const evalRoll = rollDiceFormula(formulaStr, burstRng, `${baseLabel} (crit burst)`);
            rolls.push(...evalRoll.diceRolls);
            total += evalRoll.total;
            flatTotal += evalRoll.flatTotal;
          }
          if (spec.flatBonus) {
            total += spec.flatBonus;
            flatTotal += spec.flatBonus;
          }
        }
      }

      const amount = Math.max(0, Math.floor(total));
      rolledEntries.push({
        part: {
          amount,
          damageType: normType,
          secondaryDamageTypes: spec.secondaryDamageTypes,
          isPrecision: false,
          isCritBonus: true,
          fullDamageToObjects: spec.fullDamageToObjects,
          label: prefixLabel(`${baseLabel} (crit)`),
        },
        category: spec.category,
        formula: repeatCount > 1 && formulaStr ? `${repeatCount}×(${formulaStr})` : formulaStr,
        rolls,
        flatBonus: flatTotal,
        ...(isNonlethal ? { nonlethal: true } : {}),
        preDefenseNotes: [],
      });
      continue;
    }

    // Suppressed precision damage (e.g., target has concealment or Fortification negated it).
    if (isPrecision && suppressPrecision) {
      rolledEntries.push({
        part: {
          amount: 0,
          damageType: normType,
          secondaryDamageTypes: spec.secondaryDamageTypes,
          isPrecision: true,
          isCritBonus: false,
          fullDamageToObjects: spec.fullDamageToObjects,
          label: prefixLabel(baseLabel),
        },
        category: spec.category,
        formula: spec.formula?.trim() ?? null,
        rolls: [],
        flatBonus: 0,
        ...(isNonlethal ? { nonlethal: true } : {}),
        preDefenseNotes: [options.precisionSuppressionReason ?? "precision suppressed"],
      });
      continue;
    }

    // Roll base instance once (deferring CRB p. 179 min-1 nonlethal clamping for weapon-base
    // until after flat `damageModifiers` are combined!).
    const rollSingle = (rollLabel: string, instRng: CombatRng): {
      readonly amount: number;
      readonly unclampedTotal: number;
      readonly rolledDice: boolean;
      readonly rolls: readonly number[];
      readonly flat: number;
      readonly formula: string | null;
    } => {
      if (spec.fixedAmount !== undefined) {
        const amt = Math.max(0, Math.floor(spec.fixedAmount));
        return { amount: amt, unclampedTotal: amt, rolledDice: false, rolls: [], flat: amt, formula: null };
      }

      const formulaStr = spec.formula?.trim() ?? null;
      const flatBonus = spec.flatBonus ?? 0;
      let total = flatBonus;
      let flatTotal = flatBonus;
      const rolls: number[] = [];
      let rolledDice = false;

      if (formulaStr) {
        const evalRoll = rollDiceFormula(formulaStr, instRng, rollLabel);
        rolls.push(...evalRoll.diceRolls);
        total += evalRoll.total;
        flatTotal += evalRoll.flatTotal;
        rolledDice = evalRoll.hasDice;
      }

      const unclampedTotal = Math.floor(total);
      const amount = Math.max(0, unclampedTotal);

      return {
        amount,
        unclampedTotal,
        rolledDice,
        rolls,
        flat: flatTotal,
        formula: formulaStr,
      };
    };

    const baseRoll = rollSingle(baseLabel, makeKeyedRng(`${instIdx}:base`));
    if (spec.category === "weapon-base" && weaponBaseUnclamped === null) {
      weaponBaseUnclamped = baseRoll.unclampedTotal;
      weaponBaseRolledDice = baseRoll.rolledDice;
    }
    rolledEntries.push({
      part: {
        amount: baseRoll.amount,
        damageType: normType,
        secondaryDamageTypes: spec.secondaryDamageTypes,
        isPrecision,
        isCritBonus: false,
        fullDamageToObjects: spec.fullDamageToObjects,
        label: prefixLabel(baseLabel),
      },
      category: spec.category,
      formula: baseRoll.formula,
      rolls: baseRoll.rolls,
      flatBonus: baseRoll.flat,
      ...(isNonlethal ? { nonlethal: true } : {}),
      preDefenseNotes: [],
    });

    // Roll extra non-critical multiplier damage (e.g., Mounted Lance / Spirited Charge) with `isCritBonus: false`
    // so critical-hit immunity NEVER strips non-crit charge damage (CRB p. 12).
    if (extraNonCritTimes > 0 && shouldMultiplyOnCrit(spec)) {
      const chargeRng = makeKeyedRng(`${instIdx}:charge`);
      const chargeRolls: number[] = [];
      const perChargeTotals: number[] = [];
      let chargeTotal = 0;
      let chargeFlat = 0;
      for (let i = 0; i < extraNonCritTimes; i += 1) {
        const extra = rollSingle(`${baseLabel} (charge ${i + 1})`, chargeRng);
        perChargeTotals.push(extra.unclampedTotal);
        chargeTotal += extra.amount;
        chargeRolls.push(...extra.rolls);
        chargeFlat += extra.flat;
      }
      if (spec.category === "weapon-base" && weaponBaseNonCritUnclamped === null) {
        weaponBaseNonCritUnclamped = perChargeTotals;
      }
      if (chargeTotal > 0 || (spec.category === "weapon-base" && perChargeTotals.length > 0)) {
        if (spec.category === "weapon-base" && weaponBaseNonCritEntryIdx === null) {
          weaponBaseNonCritEntryIdx = rolledEntries.length;
        }
        rolledEntries.push({
          part: {
            amount: chargeTotal,
            damageType: normType,
            secondaryDamageTypes: spec.secondaryDamageTypes,
            isPrecision: false,
            isCritBonus: false,
            fullDamageToObjects: spec.fullDamageToObjects,
            label: prefixLabel(`${baseLabel} (×${effectiveNonCritMultiplier})`),
          },
          category: spec.category,
          formula: baseRoll.formula
            ? extraNonCritTimes > 1
              ? `${extraNonCritTimes}×(${baseRoll.formula})`
              : baseRoll.formula
            : null,
          rolls: chargeRolls,
          flatBonus: chargeFlat,
          ...(isNonlethal ? { nonlethal: true } : {}),
          preDefenseNotes: [],
        });
      }
    }

    // Roll extra crit damage ONLY for multiplied categories (NEVER precision or elemental!).
    if (isCritical && extraCritTimes > 0 && shouldMultiplyOnCrit(spec)) {
      const critRng = makeKeyedRng(`${instIdx}:crit`);
      const critRolls: number[] = [];
      const perCritTotals: number[] = [];
      let critTotal = 0;
      let critFlat = 0;
      for (let i = 0; i < extraCritTimes; i += 1) {
        const extra = rollSingle(`${baseLabel} (crit ${i + 1})`, critRng);
        perCritTotals.push(extra.unclampedTotal);
        critTotal += extra.amount;
        critRolls.push(...extra.rolls);
        critFlat += extra.flat;
      }
      if (spec.category === "weapon-base" && weaponBaseCritUnclamped === null) {
        weaponBaseCritUnclamped = perCritTotals;
      }
      if (critTotal > 0 || (spec.category === "weapon-base" && perCritTotals.length > 0)) {
        rolledEntries.push({
          part: {
            amount: critTotal,
            damageType: normType,
            secondaryDamageTypes: spec.secondaryDamageTypes,
            isPrecision: false,
            isCritBonus: true,
            fullDamageToObjects: spec.fullDamageToObjects,
            label: prefixLabel(`${baseLabel} (crit ×${effectiveMultiplier})`),
          },
          category: spec.category,
          formula: baseRoll.formula
            ? extraCritTimes > 1
              ? `${extraCritTimes}×(${baseRoll.formula})`
              : baseRoll.formula
            : null,
          rolls: critRolls,
          flatBonus: critFlat,
          ...(isNonlethal ? { nonlethal: true } : {}),
          preDefenseNotes: [],
        });
      }
    }
  }

  // Optional Stage-5 BonusLedger flat damage modifiers (e.g., Power Attack, Weapon Spec, Inspire Courage).
  // Resolve ALL eligible flat modifiers through ONE unified BonusLedger BEFORE bucketing into
  // crit-multiplied / non-multiplied / precision so same-type and same-source bonuses never
  // cross-stack across buckets, and negative multiplied modifiers cleanly offset positive non-multiplied modifiers.
  let multipliedModTotal = 0;
  let multipliedModNotes: string[] = [];
  let effectiveNonMultipliedTotal = 0;
  if (options.damageModifiers && options.damageModifiers.length > 0) {
    type ModBucket = "multiplied" | "non-multiplied" | "precision";
    const unifiedEntries: BonusLedgerEntry[] = [];
    const bucketById = new Map<string, ModBucket>();
    let hasEligiblePrecisionMod = false;

    for (let idx = 0; idx < options.damageModifiers.length; idx += 1) {
      const mod = options.damageModifiers[idx]!;
      if (mod.predicate && mod.predicate.length > 0 && options.rollContext) {
        if (!evaluatePredicate(mod.predicate, options.rollContext)) {
          continue;
        }
      }
      if (mod.isPrecision) {
        hasEligiblePrecisionMod = true;
        if (suppressPrecision) {
          // Suppressed precision bonuses deal 0 damage and should not shadow active non-precision bonuses.
          continue;
        }
      }
      const bucket: ModBucket = mod.isPrecision
        ? "precision"
        : (mod.multiplyOnCrit === false ? "non-multiplied" : "multiplied");
      const syntheticId = `__dmg_mod_${idx}:${mod.id ?? ""}`;
      bucketById.set(syntheticId, bucket);
      unifiedEntries.push({
        ...mod,
        id: syntheticId,
      });
    }

    const damageType = normalizeDamageTrait(inferredPrimaryType ?? "untyped");
    const secondaryOpt = inferredSecondaryTypes && inferredSecondaryTypes.length > 0
      ? { secondaryDamageTypes: [...inferredSecondaryTypes] }
      : {};

    const unifiedResolved = unifiedEntries.length > 0
      ? resolveBonusLedger(options.damageLedgerTarget, unifiedEntries)
      : null;
    if (unifiedResolved) {
      shadowedModifiers.push(...unifiedResolved.shadowedModifiers);
    }

    const multipliedWinning: ResolvedModifier[] = [];
    const nonMultipliedWinning: ResolvedModifier[] = [];
    const precisionWinning: ResolvedModifier[] = [];
    for (const win of unifiedResolved?.winningModifiers ?? []) {
      const bucket = (win.id ? bucketById.get(win.id) : undefined) ?? "multiplied";
      if (bucket === "precision") {
        precisionWinning.push(win);
      } else if (bucket === "non-multiplied") {
        nonMultipliedWinning.push(win);
      } else {
        multipliedWinning.push(win);
      }
    }

    const rawMultipliedSum = multipliedWinning.reduce((sum, m) => sum + m.effectiveValue, 0);
    const rawNonMultipliedSum = nonMultipliedWinning.reduce((sum, m) => sum + m.effectiveValue, 0);
    const rawPrecisionSum = precisionWinning.reduce((sum, m) => sum + m.effectiveValue, 0);

    multipliedModTotal = rawMultipliedSum >= 0
      ? Math.floor(rawMultipliedSum)
      : Math.ceil(rawMultipliedSum);
    const nonMultipliedTotal = rawNonMultipliedSum >= 0
      ? Math.floor(rawNonMultipliedSum)
      : Math.ceil(rawNonMultipliedSum);
    const precisionTotal = rawPrecisionSum >= 0
      ? Math.floor(rawPrecisionSum)
      : Math.ceil(rawPrecisionSum);

    multipliedModNotes = multipliedWinning.map(
      (m) => `${m.sourceLabel} ${m.effectiveValue >= 0 ? "+" : ""}${m.effectiveValue}`,
    );

    const nonMultNegOffset = nonMultipliedTotal < 0 ? nonMultipliedTotal : 0;
    if (multipliedModTotal > 0) {
      const baseDeficit = weaponBaseUnclamped !== null && weaponBaseUnclamped < 0 ? -weaponBaseUnclamped : 0;
      const effectiveModBase = Math.max(0, multipliedModTotal - baseDeficit + nonMultNegOffset);
      if (effectiveModBase > 0) {
        rolledEntries.push({
          part: {
            amount: effectiveModBase,
            damageType,
            ...secondaryOpt,
            isPrecision: false,
            isCritBonus: false,
            label: prefixLabel("Damage Modifiers"),
          },
          category: "bonus-flat",
          formula: null,
          rolls: [],
          flatBonus: effectiveModBase,
          ...(weaponBaseNonlethal ? { nonlethal: true } : {}),
          preDefenseNotes: multipliedModNotes,
        });
      }
      if (extraNonCritTimes > 0) {
        let effectiveModCharge = 0;
        if (weaponBaseNonCritUnclamped && weaponBaseNonCritUnclamped.length > 0) {
          for (const cTotal of weaponBaseNonCritUnclamped) {
            const cDeficit = cTotal < 0 ? -cTotal : 0;
            effectiveModCharge += Math.max(0, multipliedModTotal - cDeficit);
          }
        } else {
          effectiveModCharge = multipliedModTotal * extraNonCritTimes;
        }
        if (effectiveModCharge > 0) {
          rolledEntries.push({
            part: {
              amount: effectiveModCharge,
              damageType,
              ...secondaryOpt,
              isPrecision: false,
              isCritBonus: false,
              label: prefixLabel(`Damage Modifiers (×${effectiveNonCritMultiplier})`),
            },
            category: "bonus-flat",
            formula: null,
            rolls: [],
            flatBonus: effectiveModCharge,
            ...(weaponBaseNonlethal ? { nonlethal: true } : {}),
            preDefenseNotes: [],
          });
        }
      }
      if (isCritical && extraCritTimes > 0) {
        let effectiveModCrit = 0;
        if (weaponBaseCritUnclamped && weaponBaseCritUnclamped.length > 0) {
          for (const cTotal of weaponBaseCritUnclamped) {
            const cDeficit = cTotal < 0 ? -cTotal : 0;
            effectiveModCrit += Math.max(0, multipliedModTotal - cDeficit);
          }
        } else {
          effectiveModCrit = multipliedModTotal * extraCritTimes;
        }
        if (effectiveModCrit > 0) {
          rolledEntries.push({
            part: {
              amount: effectiveModCrit,
              damageType,
              ...secondaryOpt,
              isPrecision: false,
              isCritBonus: true,
              label: prefixLabel(`Damage Modifiers (crit ×${effectiveMultiplier})`),
            },
            category: "bonus-flat",
            formula: null,
            rolls: [],
            flatBonus: effectiveModCrit,
            ...(weaponBaseNonlethal ? { nonlethal: true } : {}),
            preDefenseNotes: [],
          });
        }
      }
    }

    if (nonMultipliedTotal > 0) {
      const unabsorbedNegDeficit = multipliedModTotal < 0
        ? (weaponBaseUnclamped !== null
            ? Math.max(0, -(weaponBaseUnclamped + multipliedModTotal))
            : -multipliedModTotal)
        : (weaponBaseUnclamped !== null && weaponBaseUnclamped < 0 ? -weaponBaseUnclamped : 0);
      const amt = Math.max(0, nonMultipliedTotal - unabsorbedNegDeficit);
      effectiveNonMultipliedTotal = amt;
      if (amt > 0) {
        rolledEntries.push({
          part: {
            amount: amt,
            damageType,
            ...secondaryOpt,
            isPrecision: false,
            isCritBonus: false,
            label: prefixLabel("Bonus Damage (Non-Multiplied)"),
          },
          category: "untyped",
          formula: null,
          rolls: [],
          flatBonus: amt,
          ...(weaponBaseNonlethal ? { nonlethal: true } : {}),
          preDefenseNotes: nonMultipliedWinning.map(
            (m) => `${m.sourceLabel} ${m.effectiveValue >= 0 ? "+" : ""}${m.effectiveValue}`,
          ),
        });
      }
    }

    if (hasEligiblePrecisionMod) {
      if (suppressPrecision) {
        rolledEntries.push({
          part: {
            amount: 0,
            damageType,
            ...secondaryOpt,
            isPrecision: true,
            isCritBonus: false,
            label: prefixLabel("Precision Modifiers"),
          },
          category: "precision",
          formula: null,
          rolls: [],
          flatBonus: 0,
          ...(weaponBaseNonlethal ? { nonlethal: true } : {}),
          preDefenseNotes: [options.precisionSuppressionReason ?? "precision suppressed"],
        });
      } else {
        const amt = Math.max(0, precisionTotal);
        if (amt > 0) {
          rolledEntries.push({
            part: {
              amount: amt,
              damageType,
              ...secondaryOpt,
              isPrecision: true,
              isCritBonus: false,
              label: prefixLabel("Precision Modifiers"),
            },
            category: "precision",
            formula: null,
            rolls: [],
            flatBonus: amt,
            ...(weaponBaseNonlethal ? { nonlethal: true } : {}),
            preDefenseNotes: precisionWinning.map(
              (m) => `${m.sourceLabel} ${m.effectiveValue >= 0 ? "+" : ""}${m.effectiveValue}`,
            ),
          });
        }
      }
    }
  }

  // CRB p. 179: Apply minimum-1 nonlethal clamping AFTER combining weapon-base + flat damageModifiers.
  if (weaponBaseUnclamped !== null) {
    const baseIdx = rolledEntries.findIndex(
      (e, idx) => e.category === "weapon-base" && !e.part.isCritBonus && idx !== weaponBaseNonCritEntryIdx,
    );
    if (baseIdx !== -1) {
      const baseEntry = rolledEntries[baseIdx]!;
      const combinedBase = weaponBaseUnclamped + multipliedModTotal;
      if (multipliedModTotal < 0) {
        if (effectiveNonMultipliedTotal > 0 && combinedBase < 1) {
          rolledEntries[baseIdx] = {
            ...baseEntry,
            part: { ...baseEntry.part, amount: 0 },
            flatBonus: baseEntry.flatBonus + multipliedModTotal,
            preDefenseNotes: [...baseEntry.preDefenseNotes, ...multipliedModNotes],
          };
        } else if (weaponBaseRolledDice && combinedBase < 1) {
          rolledEntries[baseIdx] = {
            ...baseEntry,
            part: { ...baseEntry.part, amount: 1 },
            flatBonus: baseEntry.flatBonus + multipliedModTotal,
            nonlethal: true,
            preDefenseNotes: [...baseEntry.preDefenseNotes, ...multipliedModNotes, "minimum 1 nonlethal damage (CRB p. 179)"],
          };
        } else {
          rolledEntries[baseIdx] = {
            ...baseEntry,
            part: { ...baseEntry.part, amount: Math.max(0, combinedBase) },
            flatBonus: baseEntry.flatBonus + multipliedModTotal,
            preDefenseNotes: [...baseEntry.preDefenseNotes, ...multipliedModNotes],
          };
        }
      } else if (weaponBaseRolledDice && combinedBase < 1 && effectiveNonMultipliedTotal <= 0) {
        rolledEntries[baseIdx] = {
          ...baseEntry,
          part: { ...baseEntry.part, amount: 1 },
          nonlethal: true,
          preDefenseNotes: [
            ...baseEntry.preDefenseNotes,
            ...(multipliedModTotal > 0 ? multipliedModNotes : []),
            "minimum 1 nonlethal damage (CRB p. 179)",
          ],
        };
      }
    }

    if (extraNonCritTimes > 0 && weaponBaseNonCritUnclamped !== null && weaponBaseNonCritEntryIdx !== null && multipliedModTotal < 0) {
      const chargeEntry = rolledEntries[weaponBaseNonCritEntryIdx];
      if (chargeEntry) {
        let adjustedCharge = 0;
        for (const cVal of weaponBaseNonCritUnclamped) {
          adjustedCharge += Math.max(0, cVal + multipliedModTotal);
        }
        rolledEntries[weaponBaseNonCritEntryIdx] = {
          ...chargeEntry,
          part: { ...chargeEntry.part, amount: adjustedCharge },
          flatBonus: chargeEntry.flatBonus + multipliedModTotal * extraNonCritTimes,
        };
      }
    }

    if (isCritical && extraCritTimes > 0 && weaponBaseCritUnclamped !== null) {
      const critIdx = rolledEntries.findIndex((e) => e.category === "weapon-base" && Boolean(e.part.isCritBonus));
      if (critIdx !== -1) {
        const critEntry = rolledEntries[critIdx]!;
        let adjustedCrit = 0;
        if (multipliedModTotal < 0) {
          for (const cVal of weaponBaseCritUnclamped) {
            adjustedCrit += Math.max(0, cVal + multipliedModTotal);
          }
          rolledEntries[critIdx] = {
            ...critEntry,
            part: { ...critEntry.part, amount: adjustedCrit },
            flatBonus: critEntry.flatBonus + multipliedModTotal * extraCritTimes,
          };
        } else {
          adjustedCrit = critEntry.part.amount;
        }
        if (adjustedCrit <= 0) {
          rolledEntries.splice(critIdx, 1);
        }
      }
    }
  }

  return { rolledEntries, shadowedModifiers };
}

function buildQualitativeNotes(
  rawDamage: number,
  finalDamage: number,
  defenseAudit: DamageDefenseAudit,
): readonly string[] {
  const notes: string[] = [];
  if (rawDamage > 0 && finalDamage === 0) {
    notes.push("Target appears unaffected");
    return notes;
  }
  if (defenseAudit.vulnerabilityBonusTotal > 0 || (defenseAudit.swarmAdjustedTotal ?? 0) > 0) {
    notes.push("Target appears vulnerable");
  }
  if (
    defenseAudit.drApplied > 0 ||
    defenseAudit.energyResistedTotal > 0 ||
    defenseAudit.hardnessApplied > 0 ||
    defenseAudit.incorporealReducedTotal > 0 ||
    defenseAudit.precisionStripped > 0 ||
    defenseAudit.criticalStripped > 0 ||
    (defenseAudit.swarmAdjustedTotal ?? 0) < 0
  ) {
    notes.push("Damage partially reduced");
  }
  return notes;
}

function buildViews(
  totalRawDamage: number,
  finalHpDamage: number,
  displayTypes: readonly string[],
  auditLines: readonly RolledDamageAuditLine[],
  defenseAudit: DamageDefenseAudit,
  gmPrivacyMode: boolean,
): { readonly gmView: DamageCardView; readonly playerView: DamageCardView } {
  const gmHeadline = formatDamageHeadline(finalHpDamage, displayTypes);
  const gmView: DamageCardView = {
    redacted: false,
    showDefenseMath: true,
    displayedDamage: finalHpDamage,
    rawRolledDamage: totalRawDamage,
    displayTypes,
    headline: gmHeadline,
    qualitativeNotes: [],
    auditLines: auditLines.map((line) => ({
      label: line.label,
      damageType: line.damageType,
      formula: line.formula,
      rolls: line.rolls,
      rawAmount: line.rawAmount,
      finalAmount: line.finalAmount,
      isPrecision: line.isPrecision,
      isCritBonus: line.isCritBonus,
      adjustments: line.adjustments,
    })),
    defenseAudit,
  };

  if (!gmPrivacyMode) {
    return { gmView, playerView: gmView };
  }

  // GM Privacy Mode: NEVER expose exact NPC DR, ER, Hardness, Vulnerability numbers,
  // or post-defense final damage that lets players subtract `raw - final` to discover DR!
  const playerHeadline = formatDamageHeadline(totalRawDamage, displayTypes);
  const qualitativeNotes = buildQualitativeNotes(totalRawDamage, finalHpDamage, defenseAudit);
  const playerView: DamageCardView = {
    redacted: true,
    showDefenseMath: false,
    displayedDamage: totalRawDamage,
    rawRolledDamage: totalRawDamage,
    displayTypes,
    headline: playerHeadline,
    qualitativeNotes,
    auditLines: auditLines.map((line) => ({
      label: line.label,
      damageType: line.damageType,
      formula: line.formula,
      rolls: line.rolls,
      rawAmount: line.rawAmount,
      finalAmount: null,
      isPrecision: line.isPrecision,
      isCritBonus: line.isCritBonus,
      adjustments: [],
    })),
    defenseAudit: null,
  };

  return { gmView, playerView };
}

function extractDisplayTypes(
  auditLines: readonly RolledDamageAuditLine[],
  useFinal: boolean,
): readonly string[] {
  const types: string[] = [];
  for (const line of auditLines) {
    const relevant = useFinal ? line.finalAmount > 0 : line.rawAmount > 0;
    if (relevant && !types.includes(line.damageType)) {
      types.push(line.damageType);
    }
  }
  if (types.length === 0) {
    for (const line of auditLines) {
      if (!types.includes(line.damageType)) {
        types.push(line.damageType);
      }
    }
  }
  return types.length > 0 ? types : ["untyped"];
}

/* -------------------------------------------------------------------------- */
/*  Public Pipeline Entrypoints                                               */
/* -------------------------------------------------------------------------- */

const DEFAULT_RESOLVER = new ResistanceDRResolver();

/**
 * Resolves multi-instance weapon + bonus dice damage for a single hit and invokes
 * `ResistanceDRResolver` in the pure domain layer (server-side / non-bypassable).
 */
export function resolveDamagePipeline(input: DamagePipelineInput): DamageApplicationResult {
  const rng = input.rng ?? createDefaultRng();
  const isCritical = Boolean(input.isCritical);
  const critMultiplier = isCritical ? Math.max(2, Math.floor(input.critMultiplier ?? 2)) : 1;
  const targetDefense: TargetDefenseProfile = input.targetDefense ?? {};
  const gmPrivacyMode = Boolean(input.gmPrivacyMode);

  const { rolledEntries, shadowedModifiers } = buildRolledPartsForHit(input.instances, {
    isCritical,
    critMultiplier,
    nonCritMultiplier: input.nonCritMultiplier,
    suppressPrecision: Boolean(input.suppressPrecision),
    precisionSuppressionReason: input.precisionSuppressionReason,
    damageModifiers: input.damageModifiers,
    damageLedgerTarget: input.damageLedgerTarget ?? "damage",
    rollContext: input.rollContext,
    primaryDamageType: input.primaryDamageType,
    rng,
    replayDiceByKey: input.replayDiceByKey,
    recordedDiceByKey: input.recordedDiceByKey,
  });

  const filteredEntries = applyNonlethalImmunity(rolledEntries, targetDefense);
  const rawRestoredDelta = filteredEntries.reduce(
    (sum, entry) => sum + ((entry.originalRawAmount ?? entry.part.amount) - entry.part.amount),
    0,
  );

  const attackPayload: IncomingDamageAttack = {
    parts: filteredEntries.map((entry) => entry.part),
    enhancementBonus: input.enhancementBonus,
    traits: input.traits,
    isActualAdamantine: input.isActualAdamantine,
    isNaturalAttack: input.isNaturalAttack,
    attackerDrTraits: input.attackerDrTraits,
    attackerAlignmentSubtypes: input.attackerAlignmentSubtypes,
    isMagical: input.isMagical,
    isSpell: input.isSpell,
    isSpellOrSupernatural: input.isSpellOrSupernatural,
    isChannelEnergy: input.isChannelEnergy,
    isRanged: input.isRanged,
    ignoresDR: input.ignoresDR,
    ignoresHardness: input.ignoresHardness,
    isAreaEffect: input.isAreaEffect,
    isWeaponAttack: input.isWeaponAttack,
    save: input.save,
  };

  const resolution = DEFAULT_RESOLVER.resolve(attackPayload, targetDefense);
  const totalRawDamage = resolution.totalRawDamage + rawRestoredDelta;
  const effectiveResolution: DamageResolutionResult = rawRestoredDelta > 0
    ? { ...resolution, totalRawDamage }
    : resolution;
  const updatedDefenseProfile = applyPoolUpdatesToDefense(targetDefense, resolution.poolUpdates);

  const auditLines: RolledDamageAuditLine[] = filteredEntries.map((entry, idx) => {
    const resolvedPart = resolution.partBreakdowns[idx];
    const adjustments = [
      ...entry.preDefenseNotes,
      ...(resolvedPart?.notes ?? []),
    ];
    return {
      label: entry.part.label ?? entry.part.damageType,
      damageType: resolvedPart?.damageType ?? normalizeDamageTrait(entry.part.damageType),
      ...(entry.part.secondaryDamageTypes?.length ? { secondaryDamageTypes: [...entry.part.secondaryDamageTypes] } : {}),
      category: entry.category,
      formula: entry.formula,
      rolls: entry.rolls,
      flatBonus: entry.flatBonus,
      rawAmount: entry.originalRawAmount ?? resolvedPart?.rawAmount ?? entry.part.amount,
      finalAmount: resolvedPart?.finalDamage ?? 0,
      isPrecision: Boolean(entry.part.isPrecision),
      isCritBonus: Boolean(entry.part.isCritBonus),
      ...(entry.nonlethal ? { nonlethal: true } : {}),
      adjustments,
    };
  });

  const nonlethalDamage = auditLines.reduce(
    (sum, line) => sum + ((line.nonlethal || line.damageType === "nonlethal") ? line.finalAmount : 0),
    0,
  );

  const defenseAudit: DamageDefenseAudit = {
    drApplied: resolution.drApplied,
    drSourceLabel: resolution.drSourceLabel,
    drBypassed: resolution.drBypassed,
    effectiveBypassTraits: resolution.effectiveBypassTraits,
    hardnessApplied: resolution.hardnessApplied,
    hardnessBypassedByAdamantine: resolution.hardnessBypassedByAdamantine,
    energyResistedTotal: resolution.energyResistedTotal,
    vulnerabilityBonusTotal: resolution.vulnerabilityBonusTotal,
    incorporealReducedTotal: resolution.incorporealReducedTotal,
    precisionStripped: resolution.precisionStripped,
    criticalStripped: resolution.criticalStripped,
    swarmAdjustedTotal: resolution.swarmAdjustedTotal ?? 0,
    regenerationSuppressed: Boolean(resolution.regenerationSuppressed),
    regenerationSuppressedBy: resolution.regenerationSuppressedBy ?? [],
    saveMultiplier: resolution.saveMultiplier,
    saveFeatureTriggered: resolution.saveFeatureTriggered,
    poolUpdates: resolution.poolUpdates,
  };

  const displayTypes = extractDisplayTypes(auditLines, !gmPrivacyMode);
  const finalDisplayTypes = extractDisplayTypes(auditLines, true);
  const summary: DamageCompactSummary = {
    finalDamage: resolution.finalHpDamage,
    rawDamage: totalRawDamage,
    displayTypes: finalDisplayTypes,
    headline: formatDamageHeadline(resolution.finalHpDamage, finalDisplayTypes),
    defensesModifiedDamage: resolution.finalHpDamage !== totalRawDamage,
  };

  const { gmView, playerView } = buildViews(
    totalRawDamage,
    resolution.finalHpDamage,
    displayTypes,
    auditLines,
    defenseAudit,
    gmPrivacyMode,
  );

  const breakdown: DamageResolutionBreakdown = {
    rawTotal: totalRawDamage,
    finalTotal: resolution.finalHpDamage,
    drBlocked: resolution.drApplied,
    energyResistBlocked: resolution.energyResistedTotal,
    hardnessBlocked: resolution.hardnessApplied,
    vulnerabilityMultiplier: resolution.vulnerabilityBonusTotal > 0 ? 1.5 : 1,
  };

  return {
    totalRawDamage,
    finalHpDamage: resolution.finalHpDamage,
    nonlethalDamage,
    isCritical,
    critMultiplier,
    clustered: false,
    resolution: effectiveResolution,
    breakdown,
    summary,
    auditLines,
    defenseAudit,
    poolUpdates: resolution.poolUpdates,
    updatedDefenseProfile,
    shadowedModifiers,
    gmPrivacyMode,
    gmView,
    playerView,
  };
}

/**
 * Resolves `Clustered Shots` (UC p. 91) full-attack damage aggregation:
 * - Sums all physical (+ precision) parts across every hitting attack into ONE `ResistanceDRResolver`
 *   call so Damage Reduction (and finite DR pools like `Stoneskin`) applies strictly ONCE.
 * - Resolves non-physical energy parts (e.g., Flaming `+1d6 fire`) individually per hit per PF1e RAW
 *   so Energy Resistance applies per arrow while tracking finite energy absorption pools sequentially.
 */
export function resolveClusteredDamagePipeline(
  input: ClusteredDamagePipelineInput,
): DamageApplicationResult {
  const rng = input.rng ?? createDefaultRng();
  const gmPrivacyMode = Boolean(input.gmPrivacyMode);
  let currentDefense: TargetDefenseProfile = input.targetDefense ?? {};

  const physicalEntries: Array<{
    readonly entry: RolledPartEntry;
    readonly hitIndex: number;
    readonly hitIsActualAdamantine: boolean;
    readonly hitTraits?: readonly string[];
    readonly hitEnhancementBonus?: number;
    readonly hitIsMagical?: boolean;
  }> = [];
  const energyHits: Array<{
    readonly hitIndex: number;
    readonly entries: RolledPartEntry[];
    readonly traits?: readonly string[];
    readonly enhancementBonus?: number;
    readonly isActualAdamantine?: boolean;
    readonly isMagical?: boolean;
  }> = [];
  const shadowedModifiers: ShadowedModifierDiagnostic[] = [];
  let anyCrit = false;
  let maxCritMultiplier = 1;

  for (let i = 0; i < input.hits.length; i += 1) {
    const hit = input.hits[i]!;
    const hitIsCrit = Boolean(hit.isCritical);
    const hitMult = hitIsCrit ? Math.max(2, Math.floor(hit.critMultiplier ?? 2)) : 1;
    if (hitIsCrit) {
      anyCrit = true;
      maxCritMultiplier = Math.max(maxCritMultiplier, hitMult);
    }

    const { rolledEntries, shadowedModifiers: hitShadowed } = buildRolledPartsForHit(hit.instances, {
      isCritical: hitIsCrit,
      critMultiplier: hitMult,
      nonCritMultiplier: hit.nonCritMultiplier,
      suppressPrecision: Boolean(hit.suppressPrecision),
      precisionSuppressionReason: hit.precisionSuppressionReason,
      damageModifiers: hit.damageModifiers,
      damageLedgerTarget: input.damageLedgerTarget ?? "damage",
      rollContext: input.rollContext,
      primaryDamageType: input.primaryDamageType,
      rng: hit.rng ?? rng,
      replayDiceByKey: hit.replayDiceByKey,
      recordedDiceByKey: hit.recordedDiceByKey,
      hitPrefix: hit.hitLabel ?? `Hit ${i + 1}`,
    });
    shadowedModifiers.push(...hitShadowed);

    const hasAnyHitOverride = input.hits.some(
      (h) =>
        h.traits !== undefined
        || typeof h.isMagical === "boolean"
        || typeof h.enhancementBonus === "number"
        || typeof h.isActualAdamantine === "boolean",
    );
    const hasPerHitBypass =
      hasAnyHitOverride
      || hit.traits !== undefined
      || typeof hit.isMagical === "boolean"
      || typeof hit.enhancementBonus === "number"
      || typeof hit.isActualAdamantine === "boolean";
    let hitGhostTouch: boolean | undefined;
    let hitMagical: boolean | undefined;
    let hitResolvedBypassTraits: string[] | undefined;
    if (hasPerHitBypass) {
      const hitEnh = hit.enhancementBonus ?? input.enhancementBonus;
      const hitActualAdam = hit.isActualAdamantine ?? input.isActualAdamantine;
      const hitTraits = computeEffectiveBypassTraits({
        parts: rolledEntries.map((e) => e.part),
        enhancementBonus: hitEnh,
        traits: hit.traits ?? input.traits,
        isActualAdamantine: hitActualAdam,
        isNaturalAttack: input.isNaturalAttack,
        attackerDrTraits: input.attackerDrTraits,
        attackerAlignmentSubtypes: input.attackerAlignmentSubtypes,
        isMagical: hit.isMagical ?? input.isMagical,
        isSpell: input.isSpell,
        isSpellOrSupernatural: input.isSpellOrSupernatural,
      });
      hitGhostTouch = hitTraits.has("ghostTouch");
      hitMagical =
        hit.isMagical === true
        || hitTraits.has("magic")
        || (typeof hitEnh === "number" && hitEnh >= 1)
        || Boolean(input.isSpell)
        || Boolean(input.isSpellOrSupernatural);
      // Preserve EVERY hit's exact enhancement (+1/+3/+4/+5), adamantine, alignment, and material
      // bypass traits on `partTraits` so mixed-arrow Clustered Shots never collapses enhanced/adamantine
      // hits down to a mundane hit's `Math.min` or `every` floor!
      hitResolvedBypassTraits = [...hitTraits];
    }

    const hitActualAdamantine = Boolean(
      hit.isActualAdamantine === true
      || (hit.isActualAdamantine !== false && (
        input.isActualAdamantine === true
        || (hit.traits ?? input.traits ?? []).some((t) => normalizeDamageTrait(t) === "adamantine")
      )),
    );

    const hitEnergy: RolledPartEntry[] = [];
    for (const entry of rolledEntries) {
      const annotatedEntry: RolledPartEntry = hasPerHitBypass
        ? {
          ...entry,
          part: {
            ...entry.part,
            ...(typeof hitGhostTouch === "boolean" ? { partGhostTouch: hitGhostTouch } : {}),
            ...(typeof hitMagical === "boolean" ? { partMagical: hitMagical } : {}),
            ...(hitResolvedBypassTraits !== undefined ? { partTraits: [...hitResolvedBypassTraits] } : {}),
          },
        }
        : entry;
      if (isPhysicalDrBucketPart(annotatedEntry.part)) {
        physicalEntries.push({
          entry: annotatedEntry,
          hitIndex: i,
          hitIsActualAdamantine: hitActualAdamantine,
          ...(hit.traits !== undefined ? { hitTraits: [...hit.traits] } : {}),
          ...(typeof hit.enhancementBonus === "number" ? { hitEnhancementBonus: hit.enhancementBonus } : {}),
          ...(typeof hit.isMagical === "boolean" ? { hitIsMagical: hit.isMagical } : {}),
        });
      } else {
        hitEnergy.push(annotatedEntry);
      }
    }
    if (hitEnergy.length > 0) {
      energyHits.push({
        hitIndex: i,
        entries: hitEnergy,
        ...(hit.traits !== undefined ? { traits: hit.traits } : {}),
        ...(typeof hit.enhancementBonus === "number" ? { enhancementBonus: hit.enhancementBonus } : {}),
        ...(typeof hit.isActualAdamantine === "boolean" ? { isActualAdamantine: hit.isActualAdamantine } : {}),
        ...(typeof hit.isMagical === "boolean" ? { isMagical: hit.isMagical } : {}),
      });
    }
  }

  // UC p. 91: Clustered Shots pools DR across hits, NEVER Hardness!
  // When target has Hardness > 0 (and not ignored), defer Hardness to a clean per-hit pass
  // combining each hit's post-DR physical parts and post-ER/Vuln/Incorporeal energy parts.
  const rawHardnessValue = typeof currentDefense.hardness === "number" && Number.isFinite(currentDefense.hardness)
    ? Math.max(0, Math.floor(currentDefense.hardness))
    : 0;
  const deferHardnessPerHit = rawHardnessValue > 0 && !input.ignoresHardness;

  // 1. Resolve all pooled physical (+ precision) parts ONCE against DR!
  const filteredPhysicalEntries = applyNonlethalImmunity(
    physicalEntries.map((p) => p.entry),
    currentDefense,
  );
  const physicalRawDelta = filteredPhysicalEntries.reduce(
    (sum, entry) => sum + ((entry.originalRawAmount ?? entry.part.amount) - entry.part.amount),
    0,
  );
  // When hits carry mixed per-hit enhancement / adamantine / material bypasses, each physical part
  // already carries its exact resolved bypass set in `part.partTraits` + `part.partMagical`.
  // Pass only the common floor on the shared `physicalAttack` envelope so a mundane arrow never
  // inherits an enhanced/adamantine arrow's DR bypass while enhanced/adamantine arrows retain theirs!
  const anyHitHasBypassMeta = physicalEntries.some(
    (p) =>
      p.entry.part.partTraits !== undefined
      || typeof p.hitEnhancementBonus === "number"
      || typeof p.hitIsMagical === "boolean",
  );
  const sharedPhysicalEnh = anyHitHasBypassMeta
    ? (physicalEntries.length > 0
      ? Math.min(...physicalEntries.map((p) => p.hitEnhancementBonus ?? input.enhancementBonus ?? 0))
      : 0)
    : input.enhancementBonus;
  const sharedPhysicalAdamantine = anyHitHasBypassMeta
    ? (physicalEntries.length > 0 && physicalEntries.every((p) => p.hitIsActualAdamantine))
    : input.isActualAdamantine;
  const sharedPhysicalMagical = anyHitHasBypassMeta
    ? (physicalEntries.length > 0 && physicalEntries.every((p) => p.entry.part.partMagical === true))
    : input.isMagical;

  const physicalAttack: IncomingDamageAttack = {
    parts: filteredPhysicalEntries.map((e) => e.part),
    enhancementBonus: sharedPhysicalEnh,
    traits: anyHitHasBypassMeta ? undefined : input.traits,
    isActualAdamantine: sharedPhysicalAdamantine,
    isNaturalAttack: input.isNaturalAttack,
    attackerDrTraits: input.attackerDrTraits,
    attackerAlignmentSubtypes: input.attackerAlignmentSubtypes,
    isMagical: sharedPhysicalMagical,
    isSpell: input.isSpell,
    isSpellOrSupernatural: input.isSpellOrSupernatural,
    isChannelEnergy: input.isChannelEnergy,
    isRanged: input.isRanged ?? true,
    ignoresDR: input.ignoresDR,
    ignoresHardness: deferHardnessPerHit ? true : input.ignoresHardness,
    isAreaEffect: input.isAreaEffect,
    isWeaponAttack: input.isWeaponAttack,
    save: input.save,
  };
  const physicalResolution = DEFAULT_RESOLVER.resolve(physicalAttack, currentDefense);
  currentDefense = applyPoolUpdatesToDefense(currentDefense, physicalResolution.poolUpdates);

  interface ClusteredLineMeta {
    readonly hitIndex: number;
    readonly isPhysicalBucket: boolean;
    readonly hitIsActualAdamantine: boolean;
    readonly part: DamagePart;
    readonly traitsForRegen: readonly string[];
    readonly breakdownIdx: number;
    readonly auditIdx: number;
  }

  const allAuditLines: RolledDamageAuditLine[] = [];
  const allPartBreakdowns = [...physicalResolution.partBreakdowns];
  const allPoolUpdates: PoolUpdate[] = [...physicalResolution.poolUpdates];
  const lineMetas: ClusteredLineMeta[] = [];

  for (let i = 0; i < filteredPhysicalEntries.length; i += 1) {
    const entry = filteredPhysicalEntries[i]!;
    const physMeta = physicalEntries[i]!;
    const resolvedPart = physicalResolution.partBreakdowns[i];
    const auditIdx = allAuditLines.length;
    allAuditLines.push({
      label: entry.part.label ?? entry.part.damageType,
      damageType: resolvedPart?.damageType ?? normalizeDamageTrait(entry.part.damageType),
      ...(entry.part.secondaryDamageTypes?.length ? { secondaryDamageTypes: [...entry.part.secondaryDamageTypes] } : {}),
      category: entry.category,
      formula: entry.formula,
      rolls: entry.rolls,
      flatBonus: entry.flatBonus,
      rawAmount: entry.originalRawAmount ?? resolvedPart?.rawAmount ?? entry.part.amount,
      finalAmount: resolvedPart?.finalDamage ?? 0,
      isPrecision: Boolean(entry.part.isPrecision),
      isCritBonus: Boolean(entry.part.isCritBonus),
      ...(entry.nonlethal ? { nonlethal: true } : {}),
      ...(typeof entry.part.partGhostTouch === "boolean" ? { partGhostTouch: entry.part.partGhostTouch } : {}),
      ...(typeof entry.part.partMagical === "boolean" ? { partMagical: entry.part.partMagical } : {}),
      ...(physMeta.hitTraits !== undefined ? { hitTraits: [...physMeta.hitTraits] } : {}),
      ...(typeof physMeta.hitEnhancementBonus === "number" ? { hitEnhancementBonus: physMeta.hitEnhancementBonus } : {}),
      ...(typeof physMeta.hitIsMagical === "boolean" ? { hitIsMagical: physMeta.hitIsMagical } : {}),
      adjustments: [...entry.preDefenseNotes, ...(resolvedPart?.notes ?? [])],
    });
    lineMetas.push({
      hitIndex: physMeta.hitIndex,
      isPhysicalBucket: true,
      hitIsActualAdamantine: physMeta.hitIsActualAdamantine,
      part: entry.part,
      traitsForRegen: [
        ...(entry.part.partTraits ?? input.traits ?? []),
        ...(entry.part.traits ?? []),
        ...(physMeta.hitIsActualAdamantine ? ["adamantine"] : []),
      ],
      breakdownIdx: i,
      auditIdx,
    });
  }

  // 2. Resolve non-physical / energy parts individually per hit (ER applies per arrow per RAW).
  let totalRawDamage = physicalResolution.totalRawDamage + physicalRawDelta;
  let finalHpDamage = physicalResolution.finalHpDamage;
  let energyResistedTotal = physicalResolution.energyResistedTotal;
  let vulnerabilityBonusTotal = physicalResolution.vulnerabilityBonusTotal;
  let incorporealReducedTotal = physicalResolution.incorporealReducedTotal;
  let hardnessApplied = physicalResolution.hardnessApplied;
  let hardnessBypassedByAdamantine = physicalResolution.hardnessBypassedByAdamantine;
  let precisionStripped = physicalResolution.precisionStripped;
  let criticalStripped = physicalResolution.criticalStripped;
  let healedAmount = physicalResolution.healedAmount ?? 0;
  let healedUndead = Boolean(physicalResolution.healedUndead);
  let swarmAdjustedTotal = physicalResolution.swarmAdjustedTotal ?? 0;
  let regenerationSuppressed = Boolean(physicalResolution.regenerationSuppressed);
  const regenSuppressedBySet = new Set<string>(physicalResolution.regenerationSuppressedBy ?? []);

  let energyHitGroup = 0;
  for (const energyHit of energyHits) {
    energyHitGroup += 1;
    const filteredEnergyEntries = applyNonlethalImmunity(energyHit.entries, currentDefense);
    const energyRawDelta = filteredEnergyEntries.reduce(
      (sum, entry) => sum + ((entry.originalRawAmount ?? entry.part.amount) - entry.part.amount),
      0,
    );
    const energyAttack: IncomingDamageAttack = {
      parts: filteredEnergyEntries.map((e) => e.part),
      enhancementBonus: energyHit.enhancementBonus ?? input.enhancementBonus,
      // Always forward `input.traits` (e.g., Ghost Touch / magic on bow); resistance-dr.ts
      // already isolates weapon energy riders from material/alignment regeneration leaks.
      traits: energyHit.traits ?? input.traits,
      isActualAdamantine: energyHit.isActualAdamantine ?? input.isActualAdamantine,
      isNaturalAttack: input.isNaturalAttack,
      attackerDrTraits: input.attackerDrTraits,
      attackerAlignmentSubtypes: input.attackerAlignmentSubtypes,
      isMagical: energyHit.isMagical ?? input.isMagical,
      isSpell: input.isSpell,
      isSpellOrSupernatural: input.isSpellOrSupernatural,
      isChannelEnergy: input.isChannelEnergy,
      isRanged: input.isRanged ?? true,
      ignoresDR: true,
      ignoresHardness: deferHardnessPerHit ? true : input.ignoresHardness,
      isAreaEffect: input.isAreaEffect,
      isWeaponAttack: input.isWeaponAttack ?? (!input.isSpell && !input.isSpellOrSupernatural),
      save: input.save,
    };
    const energyRes = DEFAULT_RESOLVER.resolve(energyAttack, currentDefense);
    currentDefense = applyPoolUpdatesToDefense(currentDefense, energyRes.poolUpdates);

    totalRawDamage += energyRes.totalRawDamage + energyRawDelta;
    finalHpDamage += energyRes.finalHpDamage;
    energyResistedTotal += energyRes.energyResistedTotal;
    vulnerabilityBonusTotal += energyRes.vulnerabilityBonusTotal;
    incorporealReducedTotal += energyRes.incorporealReducedTotal;
    hardnessApplied += energyRes.hardnessApplied;
    precisionStripped += energyRes.precisionStripped;
    criticalStripped += energyRes.criticalStripped;
    healedAmount += energyRes.healedAmount ?? 0;
    if (energyRes.healedUndead) healedUndead = true;
    swarmAdjustedTotal += energyRes.swarmAdjustedTotal ?? 0;
    if (energyRes.regenerationSuppressed) {
      regenerationSuppressed = true;
      for (const trait of energyRes.regenerationSuppressedBy ?? []) {
        regenSuppressedBySet.add(trait);
      }
    }

    const breakdownOffset = allPartBreakdowns.length;
    allPartBreakdowns.push(...energyRes.partBreakdowns);
    allPoolUpdates.push(...energyRes.poolUpdates);

    for (let i = 0; i < filteredEnergyEntries.length; i += 1) {
      const entry = filteredEnergyEntries[i]!;
      const resolvedPart = energyRes.partBreakdowns[i];
      const auditIdx = allAuditLines.length;
      allAuditLines.push({
        label: entry.part.label ?? entry.part.damageType,
        damageType: resolvedPart?.damageType ?? normalizeDamageTrait(entry.part.damageType),
        ...(entry.part.secondaryDamageTypes?.length ? { secondaryDamageTypes: [...entry.part.secondaryDamageTypes] } : {}),
        category: entry.category,
        formula: entry.formula,
        rolls: entry.rolls,
        flatBonus: entry.flatBonus,
        rawAmount: entry.originalRawAmount ?? resolvedPart?.rawAmount ?? entry.part.amount,
        finalAmount: resolvedPart?.finalDamage ?? 0,
        isPrecision: Boolean(entry.part.isPrecision),
        isCritBonus: Boolean(entry.part.isCritBonus),
        ...(entry.nonlethal ? { nonlethal: true } : {}),
        ...(typeof entry.part.partGhostTouch === "boolean" ? { partGhostTouch: entry.part.partGhostTouch } : {}),
        ...(typeof entry.part.partMagical === "boolean" ? { partMagical: entry.part.partMagical } : {}),
        ...(energyHit.traits !== undefined ? { hitTraits: [...energyHit.traits] } : {}),
        ...(typeof energyHit.enhancementBonus === "number" ? { hitEnhancementBonus: energyHit.enhancementBonus } : {}),
        ...(typeof energyHit.isActualAdamantine === "boolean" ? { hitIsActualAdamantine: energyHit.isActualAdamantine } : {}),
        ...(typeof energyHit.isMagical === "boolean" ? { hitIsMagical: energyHit.isMagical } : {}),
        hitGroup: energyHitGroup,
        adjustments: [...entry.preDefenseNotes, ...(resolvedPart?.notes ?? [])],
      });
      lineMetas.push({
        hitIndex: energyHit.hitIndex,
        isPhysicalBucket: false,
        hitIsActualAdamantine: false,
        part: entry.part,
        traitsForRegen: [...(entry.part.traits ?? [])],
        breakdownIdx: breakdownOffset + i,
        auditIdx,
      });
    }
  }

  // 3. Per-hit Hardness pass (UC p. 91: Hardness is NEVER pooled across Clustered Shots hits,
  // and applies once per hit across that hit's physical + energy parts without double-deduction).
  if (deferHardnessPerHit) {
    hardnessApplied = 0;
    hardnessBypassedByAdamantine = false;
    const hitIndices = new Set<number>(lineMetas.map((m) => m.hitIndex));
    for (const hIdx of [...hitIndices].sort((a, b) => a - b)) {
      let remainingHardness = rawHardnessValue;
      const hitLines = lineMetas.filter((m) => m.hitIndex === hIdx);
      for (const meta of hitLines) {
        const bd = allPartBreakdowns[meta.breakdownIdx];
        const al = allAuditLines[meta.auditIdx];
        if (!bd || !al || bd.finalDamage <= 0) continue;

        if (meta.isPhysicalBucket && meta.hitIsActualAdamantine && rawHardnessValue < 20) {
          hardnessBypassedByAdamantine = true;
          const note = `adamantine bypasses Hardness ${rawHardnessValue} (< 20)`;
          allPartBreakdowns[meta.breakdownIdx] = {
            ...bd,
            notes: [...bd.notes, note],
          };
          allAuditLines[meta.auditIdx] = {
            ...al,
            adjustments: [...al.adjustments, note],
          };
          continue;
        }
        if (remainingHardness <= 0) continue;
        const deduct = Math.min(bd.finalDamage, remainingHardness);
        remainingHardness -= deduct;
        hardnessApplied += deduct;
        const nextFinal = bd.finalDamage - deduct;
        const note = `reduced ${deduct} by Hardness ${rawHardnessValue}`;
        allPartBreakdowns[meta.breakdownIdx] = {
          ...bd,
          afterHardness: nextFinal,
          finalDamage: nextFinal,
          notes: deduct > 0 ? [...bd.notes, note] : bd.notes,
        };
        allAuditLines[meta.auditIdx] = {
          ...al,
          finalAmount: nextFinal,
          adjustments: deduct > 0 ? [...al.adjustments, note] : al.adjustments,
        };
      }
    }
    finalHpDamage = allPartBreakdowns.reduce((sum, p) => sum + p.finalDamage, 0);

    // Re-evaluate regeneration suppression after per-hit Hardness so parts blocked to 0 cannot suppress regen!
    const regen = currentDefense.regeneration;
    regenerationSuppressed = false;
    regenSuppressedBySet.clear();
    if (regen && regen.amount > 0) {
      const regenTriggers = new Set(regen.suppressedBy.map(normalizeDamageTrait).filter(Boolean));
      const regenGroups =
        regen.suppressedByGroups && regen.suppressedByGroups.length > 0
          ? regen.suppressedByGroups.map((g) => g.map(normalizeDamageTrait).filter(Boolean)).filter((g) => g.length > 0)
          : null;
      const materialTraits = new Set(["alchemicalSilver", "coldIron", "adamantine"]);
      const alignmentTraits = new Set(["good", "evil", "lawful", "chaotic"]);
      for (const meta of lineMetas) {
        const bd = allPartBreakdowns[meta.breakdownIdx];
        if (!bd || bd.finalDamage <= 0) continue;
        const normType = normalizeDamageTrait(bd.damageType);
        const partTraits = new Set<string>([normType]);
        for (const sec of meta.part.secondaryDamageTypes ?? []) {
          const ns = normalizeDamageTrait(sec);
          if (ns) partTraits.add(ns);
        }
        const isEnergy = ENERGY_DAMAGE_TYPES.has(normType);
        for (const rawT of meta.traitsForRegen) {
          const t = normalizeDamageTrait(rawT);
          if (!t) continue;
          if (isEnergy && (materialTraits.has(t) || (!input.isSpell && !input.isSpellOrSupernatural && alignmentTraits.has(t)))) {
            continue;
          }
          partTraits.add(t);
        }
        if (regenGroups && regenGroups.length > 0) {
          for (const grp of regenGroups) {
            if (grp.every((req) => partTraits.has(req))) {
              regenerationSuppressed = true;
              for (const req of grp) regenSuppressedBySet.add(req);
            }
          }
        } else {
          for (const t of partTraits) {
            if (regenTriggers.has(t)) {
              regenerationSuppressed = true;
              regenSuppressedBySet.add(t);
            }
          }
        }
      }
    }
  }

  const regenerationSuppressedBy = [...regenSuppressedBySet].sort();
  const combinedResolution: DamageResolutionResult = {
    totalRawDamage,
    finalHpDamage,
    saveMultiplier: physicalResolution.saveMultiplier,
    saveFeatureTriggered: physicalResolution.saveFeatureTriggered,
    effectiveBypassTraits: physicalResolution.effectiveBypassTraits,
    drApplied: physicalResolution.drApplied,
    drSourceLabel: physicalResolution.drSourceLabel,
    drBypassed: physicalResolution.drBypassed,
    hardnessApplied,
    hardnessBypassedByAdamantine,
    energyResistedTotal,
    vulnerabilityBonusTotal,
    incorporealReducedTotal,
    precisionStripped,
    criticalStripped,
    healedAmount,
    healedUndead,
    swarmAdjustedTotal,
    regenerationSuppressed,
    regenerationSuppressedBy,
    partBreakdowns: allPartBreakdowns,
    poolUpdates: allPoolUpdates,
  };

  const defenseAudit: DamageDefenseAudit = {
    drApplied: combinedResolution.drApplied,
    drSourceLabel: combinedResolution.drSourceLabel,
    drBypassed: combinedResolution.drBypassed,
    effectiveBypassTraits: combinedResolution.effectiveBypassTraits,
    hardnessApplied: combinedResolution.hardnessApplied,
    hardnessBypassedByAdamantine: combinedResolution.hardnessBypassedByAdamantine,
    energyResistedTotal: combinedResolution.energyResistedTotal,
    vulnerabilityBonusTotal: combinedResolution.vulnerabilityBonusTotal,
    incorporealReducedTotal: combinedResolution.incorporealReducedTotal,
    precisionStripped: combinedResolution.precisionStripped,
    criticalStripped: combinedResolution.criticalStripped,
    swarmAdjustedTotal,
    regenerationSuppressed,
    regenerationSuppressedBy,
    saveMultiplier: combinedResolution.saveMultiplier,
    saveFeatureTriggered: combinedResolution.saveFeatureTriggered,
    poolUpdates: allPoolUpdates,
  };

  const displayTypes = extractDisplayTypes(allAuditLines, !gmPrivacyMode);
  const finalDisplayTypes = extractDisplayTypes(allAuditLines, true);
  const summary: DamageCompactSummary = {
    finalDamage: finalHpDamage,
    rawDamage: totalRawDamage,
    displayTypes: finalDisplayTypes,
    headline: formatDamageHeadline(finalHpDamage, finalDisplayTypes),
    defensesModifiedDamage: finalHpDamage !== totalRawDamage,
  };

  const { gmView, playerView } = buildViews(
    totalRawDamage,
    finalHpDamage,
    displayTypes,
    allAuditLines,
    defenseAudit,
    gmPrivacyMode,
  );

  const breakdown: DamageResolutionBreakdown = {
    rawTotal: totalRawDamage,
    finalTotal: finalHpDamage,
    drBlocked: combinedResolution.drApplied,
    energyResistBlocked: combinedResolution.energyResistedTotal,
    hardnessBlocked: combinedResolution.hardnessApplied,
    vulnerabilityMultiplier: combinedResolution.vulnerabilityBonusTotal > 0 ? 1.5 : 1,
  };

  const clusteredNonlethalDamage = allAuditLines.reduce(
    (sum, line) => sum + ((line.nonlethal || line.damageType === "nonlethal") ? line.finalAmount : 0),
    0,
  );

  return {
    totalRawDamage,
    finalHpDamage,
    nonlethalDamage: clusteredNonlethalDamage,
    isCritical: anyCrit,
    critMultiplier: maxCritMultiplier,
    clustered: true,
    resolution: combinedResolution,
    breakdown,
    summary,
    auditLines: allAuditLines,
    defenseAudit,
    poolUpdates: allPoolUpdates,
    updatedDefenseProfile: currentDefense,
    shadowedModifiers,
    gmPrivacyMode,
    gmView,
    playerView,
  };
}

/**
 * OO facade for `DamagePipeline` consumers.
 */
export class DamagePipeline {
  static resolve = resolveDamagePipeline;
  static resolveClustered = resolveClusteredDamagePipeline;
  static applyPoolUpdates = applyPoolUpdatesToDefense;
  static formatHeadline = formatDamageHeadline;

  resolve(input: DamagePipelineInput): DamageApplicationResult {
    return resolveDamagePipeline(input);
  }

  resolveClustered(input: ClusteredDamagePipelineInput): DamageApplicationResult {
    return resolveClusteredDamagePipeline(input);
  }
}
