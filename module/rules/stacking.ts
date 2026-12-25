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
  normalizeBonusType,
  resolveBonusLedger,
  type BonusLedgerEntry,
} from "../engine/bonus-ledger";
import {
  effectiveDenyDex,
  flatFootedDeniesDex,
  type DenyDexCause,
} from "../engine/deny-dex";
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
  getProjectedEntriesFor?(target: string): readonly LedgerModifierEntry[];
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
  const { target, value } = entry;
  // Normalize bonusType aliases (e.g. "naturalarmorenhancement", "natural_armor") BEFORE
  // Touch AC exclusion and CMD AC projection checks (CRB pp. 179, 199).
  const bonusType = normalizeBonusType(entry.bonusType);
  const normalizedEntry = bonusType === entry.bonusType ? entry : { ...entry, bonusType };
  const isPenalty = value < 0 || bonusType === "penalty";
  // PF1e CRB p. 199: CMD applies its own Special Size Modifier (opposite sign of AC size mod),
  // so negative `size` AC modifiers must never project into CMD or FF-CMD.
  const isAcPenaltyForCmd = isPenalty && bonusType !== "size";
  const hasUD = Boolean(options.hasUncannyDodge);
  const denyDex = options.denyDexCauses !== undefined
    ? effectiveDenyDex(options.denyDexCauses, hasUD)
    : options.denyDexToAC === true;
  const ffDenyDex = options.denyDexCauses !== undefined
    ? flatFootedDeniesDex(options.denyDexCauses, hasUD)
    : !hasUD;

  if (target === "all-saves") {
    return [
      { ...normalizedEntry, target: "fort" },
      { ...normalizedEntry, target: "ref" },
      { ...normalizedEntry, target: "will" },
    ];
  }

  if (target === "ac") {
    const projected: LedgerModifierEntry[] = [];
    const isPositiveDodge = !isPenalty && bonusType === "dodge";
    const isPositiveDexOrDodge = isPositiveDodge || (!isPenalty && normalizedEntry.abilitySource === "dex");

    // ac-normal (positive dodge & Dex stripped iff effectiveDenyDex)
    if (!(denyDex && isPositiveDexOrDodge)) {
      projected.push({ ...normalizedEntry, target: "ac-normal" });
    }

    // ac-touch (excludes armor/shield/natural armor bonuses; penalties still apply; positive dodge & Dex stripped iff effectiveDenyDex)
    if ((isPenalty || !TOUCH_EXCLUDED_AC_TYPES.has(bonusType)) && !(denyDex && isPositiveDexOrDodge)) {
      projected.push({ ...normalizedEntry, target: "ac-touch" });
    }

    // ac-ff (positive dodge & Dex stripped iff flatFootedDeniesDex; Uncanny Dodge retains unless non-exempt cause active)
    if (!(ffDenyDex && isPositiveDexOrDodge)) {
      projected.push({ ...normalizedEntry, target: "ac-ff" });
    }

    // cmd (RE-006 + RE-015: non-size AC penalties apply; listed CRB p. 199 AC bonus types apply; positive dodge & Dex stripped iff effectiveDenyDex)
    if (isAcPenaltyForCmd || (!isPenalty && CMD_POSITIVE_AC_TYPES.has(bonusType) && !(denyDex && isPositiveDexOrDodge))) {
      projected.push({ ...normalizedEntry, target: "cmd" });
    }

    // cmd-ff (RE-006: non-size AC penalties apply; non-dodge CMD AC bonus types apply; positive dodge & Dex retained iff !ffDenyDex)
    if (isAcPenaltyForCmd || (!isPenalty && (CMD_FF_POSITIVE_AC_TYPES.has(bonusType) || isPositiveDodge) && !(ffDenyDex && isPositiveDexOrDodge))) {
      projected.push({ ...normalizedEntry, target: "cmd-ff" });
    }

    return projected;
  }

  if (target === "cmd") {
    const isPositiveDexOrDodge = !isPenalty && (bonusType === "dodge" || normalizedEntry.abilitySource === "dex");
    const projected: LedgerModifierEntry[] = [];
    if (!(denyDex && isPositiveDexOrDodge)) {
      projected.push({ ...normalizedEntry, target: "cmd" });
    }
    if (!(ffDenyDex && isPositiveDexOrDodge)) {
      projected.push({ ...normalizedEntry, target: "cmd-ff" });
    }
    return projected;
  }

  if (target === "attack") {
    return [
      { ...normalizedEntry, target: "attack" },
      { ...normalizedEntry, target: "melee-attack" },
      { ...normalizedEntry, target: "ranged-attack" },
    ];
  }

  if (target === "damage") {
    return [
      { ...normalizedEntry, target: "damage" },
      { ...normalizedEntry, target: "melee-damage" },
      { ...normalizedEntry, target: "ranged-damage" },
    ];
  }

  if (target === "all-skills" && options.knownSkills && options.knownSkills.length > 0) {
    const projected: LedgerModifierEntry[] = [{ ...normalizedEntry, target: "all-skills" }];
    for (let i = 0; i < options.knownSkills.length; i += 1) {
      projected.push({ ...normalizedEntry, target: `skill:${options.knownSkills[i]!}` });
    }
    return projected;
  }

  return [normalizedEntry];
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
    const bonusType = normalizeBonusType(entry.bonusType);
    this.entries.push(bonusType === entry.bonusType ? entry : { ...entry, bonusType });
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

  getProjectedEntriesFor(target: string): readonly LedgerModifierEntry[] {
    const out: LedgerModifierEntry[] = [];
    for (let i = 0; i < this.entries.length; i += 1) {
      const projected = projectTargetSelectors(this.entries[i]!, this.options);
      for (let j = 0; j < projected.length; j += 1) {
        const item = projected[j]!;
        if (item.target === target) out.push(item);
      }
    }
    return out;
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
