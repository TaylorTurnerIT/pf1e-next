/**
 * Canonical Legacy Change Reducer & Ordered Unclamped Save Replay Engine
 * (Master Spec v2.5 L1.3 & L1.4; grounded in formal/PF1e/BonusAlgebra.lean).
 *
 * Pure TypeScript — zero Foundry VTT globals.
 * Provides:
 * 1. `getCanonicalChangeSourceKey(change, index)` — exact provenance key
 *    `change.document?.uuid ?? change.uniqueId ?? change.id ?? \`anon:${index}\``.
 * 2. `reduceLegacyChanges(changes, options)` — canonical Lean BonusAlgebra reduction
 *    preserving original `Change` / `MetaChange` instances while exposing effective
 *    totals & per-change effective values (e.g., +7 inherent clamped to +5 effective
 *    strictly on ability targets; penalties separated from positive maxima so
 *    `[+3 morale, -2 morale]` is order-independent).
 * 3. `replayOrderedSaveOperations(segment, contextualEntries)` — ordered unclamped
 *    save replay from the last `set` reset with per-operation `constraints: { min, max }`.
 *
 * Provenance: original_book_verified: false.
 */

import {
  isAbilityTarget,
  isStackingBonusType,
  normalizeBonusType,
} from "./bonus-ledger";
import {
  PF1_BONUS_TYPE_RANK,
  type AbilityDerivation,
  type AbilityKey,
  type PF1BonusType,
} from "./types";

const KNOWN_LEGACY_TYPE_MAP: Readonly<Record<string, PF1BonusType>> = Object.freeze({
  dodge: "dodge",
  untyped: "untyped",
  untypedperm: "untyped",
  "": "untyped",
  circumstance: "circumstance",
  racial: "racial",
  enhancement: "enhancement",
  enh: "enhancement",
  armorenhancement: "armorEnhancement",
  armor_enhancement: "armorEnhancement",
  "armor-enhancement": "armorEnhancement",
  "armor enhancement": "armorEnhancement",
  shieldenhancement: "shieldEnhancement",
  shield_enhancement: "shieldEnhancement",
  "shield-enhancement": "shieldEnhancement",
  "shield enhancement": "shieldEnhancement",
  naturalarmorenhancement: "naturalArmorEnhancement",
  natural_armor_enhancement: "naturalArmorEnhancement",
  "natural-armor-enhancement": "naturalArmorEnhancement",
  "natural armor enhancement": "naturalArmorEnhancement",
  deflection: "deflection",
  deflect: "deflection",
  naturalarmor: "naturalArmor",
  natural_armor: "naturalArmor",
  "natural-armor": "naturalArmor",
  "natural armor": "naturalArmor",
  natural: "naturalArmor",
  nac: "naturalArmor",
  armor: "armor",
  shield: "shield",
  resistance: "resistance",
  resist: "resistance",
  morale: "morale",
  luck: "luck",
  sacred: "sacred",
  profane: "profane",
  insight: "insight",
  competence: "competence",
  alchemical: "alchemical",
  size: "size",
  trait: "trait",
  inherent: "inherent",
  penalty: "penalty",
});

/**
 * Normalizes a legacy PF1 bonus type string while keeping PF1 core non-stacking types
 * such as `"base"` and `"haste"` as distinct non-stacking buckets (instead of collapsing
 * them into stacking `"untyped"`).
 */
export function normalizeLegacyBucketKey(rawType: string | null | undefined): string {
  if (!rawType) return "untyped";
  const lower = String(rawType).trim().toLowerCase();
  if (!lower) return "untyped";
  if (lower in KNOWN_LEGACY_TYPE_MAP) {
    return KNOWN_LEGACY_TYPE_MAP[lower]!;
  }
  const compact = lower.replace(/[\s_-]+/g, "");
  if (compact in KNOWN_LEGACY_TYPE_MAP) {
    return KNOWN_LEGACY_TYPE_MAP[compact]!;
  }
  return lower;
}

export interface LegacyChangeConstraints {
  readonly min?: number | null;
  readonly max?: number | null;
}

export interface LegacyChangeLike {
  readonly id?: string | null;
  readonly _id?: string | null;
  readonly uniqueId?: string | null;
  readonly target?: string | null;
  readonly type?: string | null;
  readonly operator?: string | null;
  readonly value?: number | string | null;
  readonly isActive?: boolean;
  readonly document?: { readonly uuid?: string | null } | null;
  readonly parent?: { readonly uuid?: string | null } | null;
  readonly constraints?: LegacyChangeConstraints | null;
  readonly abilitySource?: AbilityKey | null;
  readonly abilityDerivation?: AbilityDerivation;
}

export interface LegacyChangeReduceOptions {
  readonly includeZeroValues?: boolean;
  readonly targetPath?: string;
}

export interface LegacyChangeReduceResult<T extends LegacyChangeLike = LegacyChangeLike> {
  /** Fresh mutable array of winning original Change/MetaChange instances (order-preserving for display/metadata). */
  readonly selected: T[];
  /** Effective numeric total after Lean BonusAlgebra reduction and ability-only inherent +5 clamp. */
  readonly total: number;
  /** Map from each winning Change instance to its effective numeric contribution (may differ from raw `c.value` when clamped). */
  readonly effectiveValues: ReadonlyMap<T, number>;
  /** Effective totals grouped by normalized bucket key. */
  readonly byType: Readonly<Record<string, number>>;
}

/**
 * Canonical source key for PF1 legacy `Change` / `MetaChange` instances (Master Spec v2.5 L1.3 & L1.4).
 */
export function getCanonicalChangeSourceKey(change: LegacyChangeLike, index: number): string {
  const docUuid = change.document?.uuid;
  if (typeof docUuid === "string" && docUuid.trim().length > 0) return docUuid.trim();
  const uniqueId = change.uniqueId;
  if (typeof uniqueId === "string" && uniqueId.trim().length > 0) return uniqueId.trim();
  const id = change.id ?? change._id;
  if (typeof id === "string" && id.trim().length > 0) return id.trim();
  return `anon:${index}`;
}

const ABILITY_SCORE_PATH_RE = /^system\.abilities\.(?:str|dex|con|int|wis|cha)\.(?:total|base|value)$/i;

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Returns true iff a PF1 target path or short key refers to one of the 6 ability scores
 * (str, dex, con, int, wis, cha) where CRB p. 15 / BonusAlgebra.lean applies the +5 inherent cap.
 * Restricts `system.abilities.*` strictly to score paths (`total|base|value`), excluding
 * derived subpaths such as `.checkMod`, `.damage`, or `.mod`.
 */
export function isAbilityTargetPath(targetPath: string | null | undefined): boolean {
  if (!targetPath) return false;
  const trimmed = targetPath.trim();
  if (!trimmed) return false;
  if (ABILITY_SCORE_PATH_RE.test(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("ability:")) return isAbilityTarget(lower.slice("ability:".length));
  return isAbilityTarget(lower);
}

/**
 * Normalizes a legacy PF1 bonus type string (`untypedPerm` -> `untyped`, `enh` -> `enhancement`, etc.).
 */
export function normalizeLegacyChangeType(rawType: string | null | undefined): PF1BonusType {
  if (!rawType) return "untyped";
  return normalizeBonusType(String(rawType));
}

/**
 * Canonical Lean BonusAlgebra reducer for legacy PF1 `Change` / `MetaChange` arrays.
 *
 * - Preserves `c.isActive && c.operator !== "set"` filtering verbatim.
 * - Preserves deferred non-numeric string formulas in `selected` untouched.
 * - Separates positive non-stacking maxima (`value > 0`) from penalties (`value < 0`:
 *   worst penalty per `sourceKey`, sum across distinct sources), fixing `[+3 morale, -2 morale]`
 *   vs `[-2 morale, +3 morale]` order dependence.
 * - Deduplicates positive stacking types (`{dodge, untyped, circumstance, racial}`) across all
 *   four types by `sourceKey` (`max` value per source; `untypedPerm` -> `untyped`), while
 *   keeping PF1 core non-stacking types (`base`, `haste`) as independent non-stacking buckets.
 * - Applies Inherent `+5` clamp strictly on ability targets while keeping the original
 *   `Change` instance intact and exposing its clamped effective contribution in `effectiveValues` / `total`.
 */
export function reduceLegacyChanges<T extends LegacyChangeLike>(
  changes: readonly T[],
  options: LegacyChangeReduceOptions = {},
): LegacyChangeReduceResult<T> {
  const includeZeroValues = Boolean(options.includeZeroValues);
  const active = changes.filter((c) => Boolean(c && c.isActive && c.operator !== "set"));
  if (active.length === 0) {
    return { selected: [], total: 0, effectiveValues: new Map(), byType: {} };
  }

  const defaultTargetIsAbility = isAbilityTargetPath(options.targetPath);

  interface IndexedItem {
    readonly change: T;
    readonly index: number;
    readonly sourceKey: string;
    readonly bucketKey: string;
    readonly value: number;
    readonly abMod: AbilityKey | null;
    readonly isAbilityTarget: boolean;
  }

  const nonNumeric = new Set<T>();
  const zeroKept = new Set<T>();

  const nonStackPosByType = new Map<string, IndexedItem>();
  const stackPosBySource = new Map<string, IndexedItem>();
  const penaltyBySource = new Map<string, IndexedItem>();

  const bucketRank = (key: string): number =>
    key in PF1_BONUS_TYPE_RANK ? PF1_BONUS_TYPE_RANK[key as PF1BonusType] : 999;

  const isBetterPositive = (candidate: IndexedItem, prev: IndexedItem): boolean => {
    if (candidate.value !== prev.value) return candidate.value > prev.value;
    const rankDiff = bucketRank(candidate.bucketKey) - bucketRank(prev.bucketKey);
    if (rankDiff !== 0) return rankDiff < 0;
    const srcDiff = compareCodeUnits(candidate.sourceKey, prev.sourceKey);
    if (srcDiff !== 0) return srcDiff < 0;
    return compareCodeUnits(
      String(candidate.change.uniqueId ?? candidate.change.id ?? candidate.change._id ?? ""),
      String(prev.change.uniqueId ?? prev.change.id ?? prev.change._id ?? ""),
    ) < 0;
  };

  const isWorsePenalty = (candidate: IndexedItem, prev: IndexedItem): boolean => {
    if (candidate.value !== prev.value) return candidate.value < prev.value;
    const rankDiff = bucketRank(candidate.bucketKey) - bucketRank(prev.bucketKey);
    if (rankDiff !== 0) return rankDiff < 0;
    const srcDiff = compareCodeUnits(candidate.sourceKey, prev.sourceKey);
    if (srcDiff !== 0) return srcDiff < 0;
    return compareCodeUnits(
      String(candidate.change.uniqueId ?? candidate.change.id ?? candidate.change._id ?? ""),
      String(prev.change.uniqueId ?? prev.change.id ?? prev.change._id ?? ""),
    ) < 0;
  };

  const mergeOptAbility = (a: AbilityKey | null, b: AbilityKey | null): AbilityKey | null => {
    if (a && b) return a <= b ? a : b;
    return a ?? b ?? null;
  };

  for (let i = 0; i < active.length; i += 1) {
    const ch = active[i]!;
    if (typeof ch.value !== "number" || !Number.isFinite(ch.value)) {
      if (includeZeroValues || ch.value) {
        nonNumeric.add(ch);
      }
      continue;
    }

    if (ch.value === 0) {
      if (includeZeroValues) {
        zeroKept.add(ch);
      }
      continue;
    }

    const bucketKey = normalizeLegacyBucketKey(ch.type);
    const sourceKey = getCanonicalChangeSourceKey(ch, i);
    const signedVal = bucketKey === "penalty" && ch.value > 0 ? -ch.value : ch.value;
    const changeHasExplicitTarget = typeof ch.target === "string" && ch.target.trim().length > 0;
    const changeIsAbility = changeHasExplicitTarget
      ? isAbilityTargetPath(ch.target)
      : defaultTargetIsAbility;

    // CRB pp. 15, 537; BonusAlgebra.lean:105-113; Z3 A_ABILITY_CAP_01:
    // Positive inherent bonuses on non-ability targets are rejected/zeroed per-change
    // so mixed batches never contaminate non-ability targets.
    if (bucketKey === "inherent" && signedVal > 0 && !changeIsAbility) {
      continue;
    }

    const isStack = bucketKey in PF1_BONUS_TYPE_RANK && isStackingBonusType(bucketKey as PF1BonusType);
    // Paizo June 2013 FAQ #v5748eaic9sgk & BonusAlgebra.lean:321:
    // Default omitted abilityDerivation to "untypedAbilityMod" ONLY when bucketKey === "untyped".
    const resolvedAbilityDerivation: AbilityDerivation =
      ch.abilityDerivation ??
      (ch.abilitySource
        ? bucketKey === "untyped"
          ? "untypedAbilityMod"
          : "typedFromAbility"
        : "none");
    const abMod: AbilityKey | null =
      isStack && ch.abilitySource && resolvedAbilityDerivation === "untypedAbilityMod"
        ? ch.abilitySource
        : null;

    const item: IndexedItem = {
      change: ch,
      index: i,
      sourceKey,
      bucketKey,
      value: signedVal,
      abMod,
      isAbilityTarget: changeIsAbility,
    };

    if (signedVal < 0) {
      const prev = penaltyBySource.get(sourceKey);
      if (!prev || isWorsePenalty(item, prev)) {
        penaltyBySource.set(sourceKey, item);
      }
    } else if (isStack) {
      // Lean CRACK-07: merge across all 4 stacking types by canonical sourceKey (`max` value per source)
      const prev = stackPosBySource.get(sourceKey);
      if (!prev) {
        stackPosBySource.set(sourceKey, item);
      } else {
        const mergedAb = mergeOptAbility(prev.abMod, abMod);
        const winner = isBetterPositive(item, prev) ? item : prev;
        stackPosBySource.set(sourceKey, {
          ...winner,
          abMod: mergedAb,
        });
      }
    } else {
      // Non-stacking positive typed bonus: max(+) per bucketKey (no cross-type same-source dedup)
      const prev = nonStackPosByType.get(bucketKey);
      if (!prev || isBetterPositive(item, prev)) {
        nonStackPosByType.set(bucketKey, item);
      }
    }
  }

  // Collapse merged stack sources: if abMod != null, take max per ability key (BonusAlgebra.lean:169-175)
  const stackWinners: IndexedItem[] = [];
  const stackByAbility = new Map<AbilityKey, IndexedItem>();
  for (const item of stackPosBySource.values()) {
    if (item.abMod) {
      const prev = stackByAbility.get(item.abMod);
      if (!prev || isBetterPositive(item, prev)) {
        stackByAbility.set(item.abMod, item);
      }
    } else {
      stackWinners.push(item);
    }
  }
  for (const item of stackByAbility.values()) {
    stackWinners.push(item);
  }

  const winningSet = new Set<T>();
  const effectiveValues = new Map<T, number>();
  const byType: Record<string, number> = {};
  let total = 0;

  const commitWinner = (item: IndexedItem): void => {
    let eff = item.value;
    if (item.bucketKey === "inherent" && item.isAbilityTarget && eff > 5) {
      eff = 5;
    }
    winningSet.add(item.change);
    effectiveValues.set(item.change, eff);
    total += eff;
    byType[item.bucketKey] = (byType[item.bucketKey] ?? 0) + eff;
  };

  for (const item of nonStackPosByType.values()) commitWinner(item);
  for (const item of stackWinners) commitWinner(item);
  for (const item of penaltyBySource.values()) commitWinner(item);

  // Preserve original input order for returned instances in a fresh mutable array
  const selected: T[] = [];
  for (const ch of active) {
    if (winningSet.has(ch) || nonNumeric.has(ch) || zeroKept.has(ch)) {
      selected.push(ch);
      if (zeroKept.has(ch) && !effectiveValues.has(ch)) {
        effectiveValues.set(ch, 0);
      }
    }
  }

  return { selected, total, effectiveValues, byType };
}

/* -------------------------------------------------------------------------- */
/*  Ordered Unclamped Save Replay (Master Spec v2.5 L1.3)                     */
/* -------------------------------------------------------------------------- */

export interface SaveReplayOperation {
  readonly value: number;
  readonly sourceKey: string;
  /** Canonical bonus type or PF1 core non-stacking bucket key (e.g. `"base"`, `"haste"`). */
  readonly bonusType: string;
  readonly sourceLabel?: string;
  readonly abilitySource?: AbilityKey | null;
  readonly abilityDerivation?: AbilityDerivation;
  readonly constraints?: LegacyChangeConstraints | null;
}

export interface SaveReplaySegment {
  readonly targetPath: string;
  /** Value immediately after the last clamped `set`, or before the first native `add` if no `set` occurred. */
  readonly baseValue: number;
  /** Post-`set` native `add` operations in exact application order. */
  readonly orderedOperations: readonly SaveReplayOperation[];
  /** Final prepared native save total after applying all `orderedOperations`. */
  readonly preparedTotal: number;
}

function clampWithConstraints(value: number, constraints?: LegacyChangeConstraints | null): number {
  if (!constraints) return value;
  let out = value;
  if (typeof constraints.min === "number" && Number.isFinite(constraints.min) && out < constraints.min) {
    out = constraints.min;
  }
  if (typeof constraints.max === "number" && Number.isFinite(constraints.max) && out > constraints.max) {
    out = constraints.max;
  }
  return out;
}

/**
 * Evaluates the canonical Lean BonusAlgebra numeric total for a set of legacy operations
 * on `targetPath`, preserving PF1 core non-stacking keys (`base`, `haste`) and enforcing
 * the +5 inherent cap strictly on ability targets.
 */
export function computeLegacyBucketTotal(
  targetPath: string,
  ops: readonly SaveReplayOperation[],
): number {
  if (ops.length === 0) return 0;
  const pseudoChanges: LegacyChangeLike[] = ops.map((op) => ({
    id: op.sourceKey,
    uniqueId: op.sourceKey,
    target: targetPath,
    type: op.bonusType,
    operator: "add",
    value: op.value,
    isActive: true,
    abilitySource: op.abilitySource,
    abilityDerivation: op.abilityDerivation,
  }));
  return reduceLegacyChanges(pseudoChanges, { targetPath }).total;
}

/**
 * Replays a recorded native save segment (`baseValue` + post-`set` `orderedOperations`)
 * with `contextualEntries` present from the start of the segment, applying each native
 * operation's canonical ledger delta and `constraints: { min, max }` in exact order.
 *
 * Returns `replayedFinalTotal - segment.preparedTotal`.
 */
export function replayOrderedSaveOperations(
  segment: SaveReplaySegment,
  contextualEntries: readonly SaveReplayOperation[],
): number {
  const acc: SaveReplayOperation[] = [...contextualEntries];

  let running = segment.baseValue + computeLegacyBucketTotal(segment.targetPath, acc);

  for (let i = 0; i < segment.orderedOperations.length; i += 1) {
    const op = segment.orderedOperations[i]!;
    const beforeTotal = computeLegacyBucketTotal(segment.targetPath, acc);
    acc.push(op);
    const afterTotal = computeLegacyBucketTotal(segment.targetPath, acc);
    running += afterTotal - beforeTotal;
    running = clampWithConstraints(running, op.constraints);
  }

  return running - segment.preparedTotal;
}

/**
 * Computes the incremental delta of applying a single native `add` operation on top of
 * already-applied operations on the same target path since the last `set` reset, using
 * canonical Lean BonusAlgebra semantics (used by `Change#applyChange`).
 */
export function computeIncrementalLegacyChangeDelta(
  targetPath: string,
  priorOps: readonly SaveReplayOperation[],
  nextOp: SaveReplayOperation,
): number {
  const beforeTotal = computeLegacyBucketTotal(targetPath, priorOps);
  const afterTotal = computeLegacyBucketTotal(targetPath, [...priorOps, nextOp]);
  return afterTotal - beforeTotal;
}
