/**
 * Pure algebraic PF1e modifier stacking engine for Stage 3 and Stage 5.
 *
 * Enforces all laws from formal/PF1e/BonusAlgebra.lean and docs/audit/pf1e_next_architecture.md:
 * 1. Commutativity & associativity (order-independent totals and deterministic diagnostics).
 * 2. Exact 23-type separation + explicit penalties.
 * 3. Same-source deduplication (max(+) for bonuses, min(-) for penalties).
 * 4. Paizo FAQ #v5748eaic9sgk double-ability-modifier guard for untypedAbilityMod.
 * 5. Inherent +5 cap on ability score targets (str..cha).
 * 6. Hierarchical target projection (all-saves -> fort/ref/will; ac -> ac-normal/ac-touch/ac-ff/cmd/cmd-ff;
 *    attack -> melee-attack/ranged-attack; damage -> melee-damage/ranged-damage).
 * 7. Shadowed-bonus diagnostics and non-mutating clone() for Stage 5 roll-time evaluation.
 *
 * Designed with a narrow StackingLedgerLike interface so `module/engine/bonus-ledger.ts`
 * plugs directly into ActorPreparationPipeline upon Wave 0B-1 merge.
 */

import {
  ABILITY_KEYS,
  PF1_STACKING_BONUS_TYPES,
  type AbilityDerivation,
  type AbilityKey,
  type PF1BonusType,
  type ShadowedModifierDiagnostic,
} from "../engine/types";

export interface LedgerModifierEntry {
  readonly target: string;
  readonly value: number;
  readonly bonusType: PF1BonusType;
  readonly sourceTag: string;
  readonly sourceLabel: string;
  readonly abilitySource?: AbilityKey | null;
  readonly abilityDerivation?: AbilityDerivation;
}

export interface LedgerResolutionResult {
  readonly totals: ReadonlyMap<string, number>;
  readonly shadowed: readonly ShadowedModifierDiagnostic[];
}

export interface StackingLedgerLike {
  add(entry: LedgerModifierEntry): void;
  addAll(entries: readonly LedgerModifierEntry[]): void;
  resolve(): LedgerResolutionResult;
  clone(): StackingLedgerLike;
  getEntries?(): readonly LedgerModifierEntry[];
}

export interface StackingLedgerOptions {
  readonly denyDexToAC?: boolean;
  readonly knownSkills?: readonly string[];
}

const STACKING_TYPES = new Set<PF1BonusType>(PF1_STACKING_BONUS_TYPES);
const ABILITY_TARGET_SET = new Set<string>(ABILITY_KEYS);

const TOUCH_EXCLUDED_AC_TYPES = new Set<PF1BonusType>([
  "armor",
  "armorEnhancement",
  "shield",
  "shieldEnhancement",
  "naturalArmor",
  "naturalArmorEnhancement",
]);

/**
 * Per PF1e CRB p. 199:
 * "A creature can also add any circumstance, deflection, dodge, insight, luck, morale,
 * profane, and sacred bonuses to AC to its CMD. Any penalties to a creature's AC also apply to its CMD."
 */
const CMD_POSITIVE_AC_TYPES = new Set<PF1BonusType>([
  "circumstance",
  "deflection",
  "dodge",
  "insight",
  "luck",
  "morale",
  "profane",
  "sacred",
]);

const CMD_FF_POSITIVE_AC_TYPES = new Set<PF1BonusType>([
  "circumstance",
  "deflection",
  "insight",
  "luck",
  "morale",
  "profane",
  "sacred",
]);

function compareEntriesDeterministically(a: LedgerModifierEntry, b: LedgerModifierEntry): number {
  const tagCmp = a.sourceTag.localeCompare(b.sourceTag);
  if (tagCmp !== 0) return tagCmp;
  const labelCmp = a.sourceLabel.localeCompare(b.sourceLabel);
  if (labelCmp !== 0) return labelCmp;
  return a.bonusType.localeCompare(b.bonusType);
}

/**
 * Project a broad PF1e selector into canonical leaf targets before max/min reduction.
 */
export function projectTargetSelectors(
  entry: LedgerModifierEntry,
  options: StackingLedgerOptions = {},
): LedgerModifierEntry[] {
  const { target, value, bonusType } = entry;
  const isPenalty = value < 0;
  const denyDex = options.denyDexToAC === true;

  if (target === "all-saves") {
    return [
      { ...entry, target: "fort" },
      { ...entry, target: "ref" },
      { ...entry, target: "will" },
    ];
  }

  if (target === "ac") {
    const projected: LedgerModifierEntry[] = [];
    const isPositiveDodge = !isPenalty && bonusType === "dodge";

    // ac-normal (positive dodge stripped when loseDexToAC)
    if (!(denyDex && isPositiveDodge)) {
      projected.push({ ...entry, target: "ac-normal" });
    }

    // ac-touch (excludes armor/shield/natural armor bonuses; penalties still apply; positive dodge stripped if loseDexToAC)
    if ((isPenalty || !TOUCH_EXCLUDED_AC_TYPES.has(bonusType)) && !(denyDex && isPositiveDodge)) {
      projected.push({ ...entry, target: "ac-touch" });
    }

    // ac-ff (never gets positive dodge; penalties and all other AC bonuses apply)
    if (!isPositiveDodge) {
      projected.push({ ...entry, target: "ac-ff" });
    }

    // cmd (RE-006 + RE-015: ALL AC penalties apply; listed AC bonus types apply; positive dodge stripped when loseDexToAC)
    if (isPenalty || (CMD_POSITIVE_AC_TYPES.has(bonusType) && !(denyDex && isPositiveDodge))) {
      projected.push({ ...entry, target: "cmd" });
    }

    // cmd-ff (RE-006: ALL AC penalties apply; non-dodge CMD AC bonus types apply)
    if (isPenalty || CMD_FF_POSITIVE_AC_TYPES.has(bonusType)) {
      projected.push({ ...entry, target: "cmd-ff" });
    }

    return projected;
  }

  if (target === "cmd") {
    const isPositiveDodge = !isPenalty && bonusType === "dodge";
    const projected: LedgerModifierEntry[] = [];
    if (!(denyDex && isPositiveDodge)) {
      projected.push({ ...entry, target: "cmd" });
    }
    if (!isPositiveDodge) {
      projected.push({ ...entry, target: "cmd-ff" });
    }
    return projected;
  }

  if (target === "attack") {
    return [
      { ...entry, target: "attack" },
      { ...entry, target: "melee-attack" },
      { ...entry, target: "ranged-attack" },
    ];
  }

  if (target === "damage") {
    return [
      { ...entry, target: "damage" },
      { ...entry, target: "melee-damage" },
      { ...entry, target: "ranged-damage" },
    ];
  }

  if (target === "all-skills" && options.knownSkills && options.knownSkills.length > 0) {
    const projected: LedgerModifierEntry[] = [{ ...entry, target: "all-skills" }];
    for (let i = 0; i < options.knownSkills.length; i += 1) {
      projected.push({ ...entry, target: `skill:${options.knownSkills[i]!}` });
    }
    return projected;
  }

  return [entry];
}

/**
 * Default pure algebraic BonusLedger implementation for the rules pipeline.
 */
export class RulesBonusLedger implements StackingLedgerLike {
  private readonly entries: LedgerModifierEntry[] = [];
  private readonly options: StackingLedgerOptions;

  constructor(options: StackingLedgerOptions = {}, initialEntries?: readonly LedgerModifierEntry[]) {
    this.options = options;
    if (initialEntries && initialEntries.length > 0) {
      for (let i = 0; i < initialEntries.length; i += 1) {
        this.entries.push(initialEntries[i]!);
      }
    }
  }

  add(entry: LedgerModifierEntry): void {
    if (!Number.isFinite(entry.value) || entry.value === 0) return;
    this.entries.push(entry);
  }

  addAll(entries: readonly LedgerModifierEntry[]): void {
    for (let i = 0; i < entries.length; i += 1) {
      this.add(entries[i]!);
    }
  }

  clone(overrideOptions?: StackingLedgerOptions): RulesBonusLedger {
    return new RulesBonusLedger(overrideOptions ?? this.options, this.entries);
  }

  getEntries(): readonly LedgerModifierEntry[] {
    return this.entries;
  }

  resolve(): LedgerResolutionResult {
    const byTarget = new Map<string, LedgerModifierEntry[]>();

    for (let i = 0; i < this.entries.length; i += 1) {
      const projected = projectTargetSelectors(this.entries[i]!, this.options);
      for (let j = 0; j < projected.length; j += 1) {
        const item = projected[j]!;
        let list = byTarget.get(item.target);
        if (!list) {
          list = [];
          byTarget.set(item.target, list);
        }
        list.push(item);
      }
    }

    const totals = new Map<string, number>();
    const shadowed: ShadowedModifierDiagnostic[] = [];

    const sortedTargets = [...byTarget.keys()].sort();
    for (let t = 0; t < sortedTargets.length; t += 1) {
      const target = sortedTargets[t]!;
      const targetEntries = byTarget.get(target)!;
      const total = resolveTargetEntries(target, targetEntries, shadowed);
      totals.set(target, total);
    }

    return { totals, shadowed };
  }
}

function resolveTargetEntries(
  target: string,
  entries: readonly LedgerModifierEntry[],
  shadowed: ShadowedModifierDiagnostic[],
): number {
  const positives: LedgerModifierEntry[] = [];
  const negatives: LedgerModifierEntry[] = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (entry.value > 0) {
      positives.push(entry);
    } else if (entry.value < 0) {
      negatives.push(entry);
    }
  }

  // Sort deterministically so tie-breaking is 100% order-independent
  positives.sort(compareEntriesDeterministically);
  negatives.sort(compareEntriesDeterministically);

  // 1. Penalties: same-source dedupe via min(-), then sum across distinct sources (CRB p. 208, RE-003)
  const penaltyBySource = new Map<string, LedgerModifierEntry>();
  for (let i = 0; i < negatives.length; i += 1) {
    const entry = negatives[i]!;
    const existing = penaltyBySource.get(entry.sourceTag);
    if (!existing) {
      penaltyBySource.set(entry.sourceTag, entry);
    } else if (entry.value < existing.value) {
      shadowed.push({
        target,
        bonusType: existing.bonusType,
        lostValue: existing.value,
        sourceLabel: existing.sourceLabel,
        sourceTag: existing.sourceTag,
        shadowedByLabel: entry.sourceLabel,
        shadowedByTag: entry.sourceTag,
        winningValue: entry.value,
        reason: "same-source",
      });
      penaltyBySource.set(entry.sourceTag, entry);
    } else {
      shadowed.push({
        target,
        bonusType: entry.bonusType,
        lostValue: entry.value,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        shadowedByLabel: existing.sourceLabel,
        shadowedByTag: existing.sourceTag,
        winningValue: existing.value,
        reason: "same-source",
      });
    }
  }

  let penaltyTotal = 0;
  for (const pen of penaltyBySource.values()) {
    penaltyTotal += pen.value;
  }

  // 2. Positive bonuses: same-source guard via max(+) before type bucketing (Trap_135)
  const positiveBySource = new Map<string, LedgerModifierEntry>();
  for (let i = 0; i < positives.length; i += 1) {
    const entry = positives[i]!;
    const existing = positiveBySource.get(entry.sourceTag);
    if (!existing) {
      positiveBySource.set(entry.sourceTag, entry);
    } else if (entry.value > existing.value) {
      shadowed.push({
        target,
        bonusType: existing.bonusType,
        lostValue: existing.value,
        sourceLabel: existing.sourceLabel,
        sourceTag: existing.sourceTag,
        shadowedByLabel: entry.sourceLabel,
        shadowedByTag: entry.sourceTag,
        winningValue: entry.value,
        reason: "same-source",
      });
      positiveBySource.set(entry.sourceTag, entry);
    } else {
      shadowed.push({
        target,
        bonusType: entry.bonusType,
        lostValue: entry.value,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        shadowedByLabel: existing.sourceLabel,
        shadowedByTag: existing.sourceTag,
        winningValue: existing.value,
        reason: "same-source",
      });
    }
  }

  // 3. Bucket surviving positive bonuses
  const nonStackingBuckets = new Map<PF1BonusType, LedgerModifierEntry>();
  const untypedAbilityBuckets = new Map<AbilityKey, LedgerModifierEntry>();
  let stackingBonusTotal = 0;

  for (const entry of positiveBySource.values()) {
    if (entry.bonusType === "penalty") continue;

    // Paizo FAQ #v5748eaic9sgk (Trap_118): untyped bonuses derived from the same ability never stack
    if (
      STACKING_TYPES.has(entry.bonusType)
      && entry.abilityDerivation === "untypedAbilityMod"
      && entry.abilitySource
    ) {
      const existing = untypedAbilityBuckets.get(entry.abilitySource);
      if (!existing) {
        untypedAbilityBuckets.set(entry.abilitySource, entry);
      } else if (entry.value > existing.value) {
        shadowed.push({
          target,
          bonusType: existing.bonusType,
          lostValue: existing.value,
          sourceLabel: existing.sourceLabel,
          sourceTag: existing.sourceTag,
          shadowedByLabel: entry.sourceLabel,
          shadowedByTag: entry.sourceTag,
          winningValue: entry.value,
          reason: "same-ability-untyped",
        });
        untypedAbilityBuckets.set(entry.abilitySource, entry);
      } else {
        shadowed.push({
          target,
          bonusType: entry.bonusType,
          lostValue: entry.value,
          sourceLabel: entry.sourceLabel,
          sourceTag: entry.sourceTag,
          shadowedByLabel: existing.sourceLabel,
          shadowedByTag: existing.sourceTag,
          winningValue: existing.value,
          reason: "same-ability-untyped",
        });
      }
      continue;
    }

    if (STACKING_TYPES.has(entry.bonusType)) {
      stackingBonusTotal += entry.value;
      continue;
    }

    // Non-stacking bonusType: max(+)
    const existing = nonStackingBuckets.get(entry.bonusType);
    if (!existing) {
      nonStackingBuckets.set(entry.bonusType, entry);
    } else if (entry.value > existing.value) {
      shadowed.push({
        target,
        bonusType: existing.bonusType,
        lostValue: existing.value,
        sourceLabel: existing.sourceLabel,
        sourceTag: existing.sourceTag,
        shadowedByLabel: entry.sourceLabel,
        shadowedByTag: entry.sourceTag,
        winningValue: entry.value,
        reason: "non-stacking-type",
      });
      nonStackingBuckets.set(entry.bonusType, entry);
    } else {
      shadowed.push({
        target,
        bonusType: entry.bonusType,
        lostValue: entry.value,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        shadowedByLabel: existing.sourceLabel,
        shadowedByTag: existing.sourceTag,
        winningValue: existing.value,
        reason: "non-stacking-type",
      });
    }
  }

  let positiveTotal = stackingBonusTotal;
  for (const entry of untypedAbilityBuckets.values()) {
    positiveTotal += entry.value;
  }

  for (const [bonusType, entry] of nonStackingBuckets) {
    let val = entry.value;
    // Inherent +5 clamp on ability scores (CRB p. 15, p. 537)
    if (bonusType === "inherent" && ABILITY_TARGET_SET.has(target) && val > 5) {
      shadowed.push({
        target,
        bonusType: "inherent",
        lostValue: val - 5,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        shadowedByLabel: "PF1e Inherent Bonus Cap (+5)",
        shadowedByTag: "pf1:inherent-cap",
        winningValue: 5,
        reason: "inherent-cap",
      });
      val = 5;
    }
    positiveTotal += val;
  }

  return positiveTotal + penaltyTotal;
}
