/**
 * Pure algebraic PF1e modifier stacking adapter for Stage 3 and Stage 5.
 *
 * Delegates all algebraic reduction to the single canonical `resolveBonusLedger()`
 * implementation in `module/engine/bonus-ledger.ts` (mirroring `formal/PF1e/BonusAlgebra.lean:110-202`),
 * eliminating duplicate stacking engines permanently (Master Spec v2.5 L1.1).
 *
 * Provenance: original_book_verified: false.
 */

import {
  isAbilityTarget,
  resolveBonusLedger,
  type BonusLedgerEntry,
} from "../engine/bonus-ledger";
import type { DenyDexCause } from "../engine/deny-dex";
import {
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
  readonly denyDexCauses?: ReadonlySet<DenyDexCause>;
  readonly hasUncannyDodge?: boolean;
  readonly knownSkills?: readonly string[];
}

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

/**
 * Project a broad PF1e selector into canonical leaf targets before canonical `resolveBonusLedger` reduction.
 */
export function projectTargetSelectors(
  entry: LedgerModifierEntry,
  options: StackingLedgerOptions = {},
): LedgerModifierEntry[] {
  const { target, value, bonusType } = entry;
  const isPenalty = value < 0 || bonusType === "penalty";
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

    // ac-ff (never gets positive dodge unless Uncanny Dodge cutover applies in Wave 1B; penalties and all other AC bonuses apply)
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
 * Thin adapter over `resolveBonusLedger()` (`module/engine/bonus-ledger.ts`).
 * Preserves exact pipeline leaf target keys while guaranteeing single-engine
 * Lean BonusAlgebra semantics (no cross-type dedup on non-stacking types,
 * cross-stacking same-source merge, inherent +5 strictly on ability targets,
 * order-independent totals and deterministic diagnostics).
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
      const canonicalTarget = isAbilityTarget(target) ? target : `__leaf__:${target}`;
      const ledgerEntries: BonusLedgerEntry[] = targetEntries.map((entry) => ({
        target: canonicalTarget,
        value: entry.value,
        bonusType: entry.bonusType,
        sourceTag: entry.sourceTag,
        sourceLabel: entry.sourceLabel,
        ...(entry.abilitySource !== undefined ? { abilitySource: entry.abilitySource } : {}),
        ...(entry.abilityDerivation !== undefined ? { abilityDerivation: entry.abilityDerivation } : {}),
      }));

      const res = resolveBonusLedger(canonicalTarget, ledgerEntries);
      totals.set(target, res.total);
      for (let s = 0; s < res.shadowedModifiers.length; s += 1) {
        const diag = res.shadowedModifiers[s]!;
        shadowed.push({
          ...diag,
          target,
        });
      }
    }

    return { totals, shadowed };
  }
}
