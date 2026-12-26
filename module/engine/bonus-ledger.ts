/**
 * Pure-TypeScript Join-Semilattice BonusLedger porting formal/PF1e/BonusAlgebra.lean.
 *
 * Zero Foundry VTT globals. Strictly commutative and associative across arbitrary
 * input permutations for totals AND itemized WotR-style modifier breakdowns.
 *
 * Enforced PF1e RAW invariants (original_book_verified: false):
 * - All 23 canonical PF1e bonus types plus explicit "penalty" (fixing RE-003).
 * - Non-stacking typed bonuses take max(+) per bucket.
 * - Stacking bonus types (dodge, untyped, circumstance, racial) sum across distinct
 *   sources with two strict deduplication guards:
 *     1. Same-source guard (CRB p. 208; Trap_135): entries sharing a canonical sourceTag
 *        collapse via max(+) before bucketing, preventing duplicate items/spells or
 *        split `.untypedAbilityMod`/`.none` entries from double-stacking.
 *     2. Double-ability-mod guard (Paizo June 2013 FAQ #v5748eaic9sgk; Trap_118):
 *        untyped ability-derived bonuses from the same ability collapse via max(+);
 *        typed bonuses equal to an ability (`typedFromAbility`, e.g., Smite Evil
 *        deflection) stay in their typed bucket and stack legally.
 * - Penalties (value < 0 or bonusType === "penalty") stack additively across distinct
 *   sources while same-source penalties take min(-), never clamping or losing entries
 *   based on insertion order (RE-003).
 * - Stat replacement (`Trap_130`): suppresses the replaced base ability modifier
 *   (or takes higher in `"replace-if-higher"` mode) cleanly and order-independently.
 * - Inherent +5 clamp on ability score targets (`str`..`cha`; CRB p. 15, p. 537).
 * - Hierarchical target projection (`allsaves -> fort/ref/will`,
 *   `allattacks/attack -> melee/ranged`, `ac -> touch/flatFooted`) applied BEFORE
 *   reduction (`Trap_119`).
 */

import {
  effectiveDenyDex,
  flatFootedDeniesDex,
  type DenyDexCause,
} from "./deny-dex";
import {
  ABILITY_KEYS,
  PF1_BONUS_TYPE_RANK,
  PF1_STACKING_BONUS_TYPES,
  type AbilityDerivation,
  type AbilityKey,
  type PF1BonusType,
  type ShadowedModifierDiagnostic,
} from "./types";

const ABILITY_TARGET_SET: ReadonlySet<string> = new Set<string>(ABILITY_KEYS);
const STACKING_TYPE_SET: ReadonlySet<PF1BonusType> = new Set<PF1BonusType>(PF1_STACKING_BONUS_TYPES);

/** Bonus types excluded from Touch AC per CRB p. 179. */
const TOUCH_AC_EXCLUDED_TYPES: ReadonlySet<PF1BonusType> = new Set<PF1BonusType>([
  "armor",
  "armorEnhancement",
  "shield",
  "shieldEnhancement",
  "naturalArmor",
  "naturalArmorEnhancement",
]);

/**
 * Strict CRB p. 199 positive AC bonus types that project to CMD:
 * circumstance, deflection, dodge, insight, luck, morale, profane, and sacred.
 */
const CMD_APPLICABLE_AC_TYPES: ReadonlySet<PF1BonusType> = new Set<PF1BonusType>([
  "circumstance",
  "deflection",
  "dodge",
  "insight",
  "luck",
  "morale",
  "profane",
  "sacred",
]);

const BONUS_TYPE_ALIASES: Readonly<Record<string, PF1BonusType>> = Object.freeze({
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

const TARGET_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  allsaves: "allsaves",
  "all-saves": "allsaves",
  all_saves: "allsaves",
  allsavingthrows: "allsaves",
  saves: "allsaves",
  fortitude: "fort",
  fort: "fort",
  "save:fort": "fort",
  reflex: "ref",
  ref: "ref",
  "save:ref": "ref",
  will: "will",
  "save:will": "will",
  allattacks: "allattacks",
  "all-attacks": "allattacks",
  all_attacks: "allattacks",
  attack: "attack",
  melee: "melee",
  "melee-attack": "melee",
  melee_attack: "melee",
  "attack:melee": "melee",
  ranged: "ranged",
  "ranged-attack": "ranged",
  ranged_attack: "ranged",
  "attack:ranged": "ranged",
  damage: "damage",
  "damage:melee": "melee-damage",
  "melee-damage": "melee-damage",
  melee_damage: "melee-damage",
  "damage:ranged": "ranged-damage",
  "ranged-damage": "ranged-damage",
  ranged_damage: "ranged-damage",
  ac: "ac",
  "ac:dex": "ac",
  "ac-normal": "ac",
  ac_normal: "ac",
  touch: "touch",
  "ac-touch": "touch",
  ac_touch: "touch",
  touchac: "touch",
  touch_ac: "touch",
  "ac:touch": "touch",
  flatfooted: "flatFooted",
  "flat-footed": "flatFooted",
  flat_footed: "flatFooted",
  flatfootedac: "flatFooted",
  flat_footed_ac: "flatFooted",
  "ac-flat-footed": "flatFooted",
  "ac-ff": "flatFooted",
  ac_ff: "flatFooted",
  "ac:ff": "flatFooted",
  "ac:flat-footed": "flatFooted",
  init: "init",
  initiative: "init",
  cmb: "cmb",
  cmd: "cmd",
  "cmd:dex": "cmd",
  "cmd-ff": "cmd-ff",
  cmd_ff: "cmd-ff",
  cmdff: "cmd-ff",
  "cmd-flat-footed": "cmd-ff",
  "cmd:ff": "cmd-ff",
  "cmd:flat-footed": "cmd-ff",
  flatfootedcmd: "cmd-ff",
  flat_footed_cmd: "cmd-ff",
  hp: "hp",
  "hp:con": "hp",
  "hp:max": "hp-max",
  cl: "cl",
  "caster-level": "cl",
  caster_level: "cl",
});

const DEFAULT_REPLACED_ABILITY_BY_TARGET: Readonly<Record<string, AbilityKey>> = Object.freeze({
  ac: "dex",
  touch: "dex",
  flatFooted: "dex",
  cmd: "dex",
  "cmd-ff": "dex",
  init: "dex",
  ref: "dex",
  ranged: "dex",
  attack: "str",
  melee: "str",
  damage: "str",
  "melee-damage": "str",
  cmb: "str",
  fort: "con",
  hp: "con",
  will: "wis",
});

export type RejectionReason =
  | "disabled"
  | "zero-value"
  | "non-finite"
  | "ineligible-for-touch-ac"
  | "ineligible-for-flat-footed-ac"
  | "inherent-non-ability-target"
  | "stat-replaced";

export interface BonusLedgerEntry {
  readonly id?: string;
  readonly target: string;
  readonly bonusType: PF1BonusType | string;
  readonly value: number;
  readonly sourceTag: string;
  readonly sourceLabel?: string;
  readonly abilitySource?: AbilityKey | null;
  readonly abilityDerivation?: AbilityDerivation;
  readonly isStatReplacement?: boolean;
  readonly replacesAbility?: AbilityKey | null;
  readonly replacementMode?: "replace" | "replace-if-higher";
  /**
   * When true, positive bonuses from this entry are stripped when flat-footed / denied Dex.
   * Defaults to `true` when `isStatReplacement` replaces `"dex"` (e.g., Sidestep Secret),
   * unless explicitly set to `false` (e.g., Nature's Whispers).
   */
  readonly denyWhenFlatFooted?: boolean;
  readonly maxCap?: number | null;
  readonly minFloor?: number | null;
  readonly enabled?: boolean;
}

export interface ResolvedModifier {
  readonly id: string | undefined;
  readonly target: string;
  readonly originalTarget: string;
  readonly bonusType: PF1BonusType;
  readonly rawValue: number;
  readonly effectiveValue: number;
  readonly sourceTag: string;
  readonly canonicalSourceTag: string;
  readonly sourceLabel: string;
  readonly abilitySource: AbilityKey | null;
  readonly abilityDerivation: AbilityDerivation;
  readonly isStatReplacement: boolean;
  readonly replacesAbility: AbilityKey | null;
}

export interface RejectedModifierDiagnostic {
  readonly target: string;
  readonly bonusType: PF1BonusType;
  readonly rawValue: number;
  readonly sourceLabel: string;
  readonly sourceTag: string;
  readonly reason: RejectionReason;
  readonly replacedByTag?: string;
  readonly replacedByLabel?: string;
}

export interface BonusResolveOptions {
  /** Active Dex-denial causes on the actor/target (Master Spec v2.5 L1.2). */
  readonly denyDexCauses?: ReadonlySet<DenyDexCause>;
  /** True when the actor has Uncanny Dodge (retains Dex & Dodge bonuses while Flat-Footed / vs invisible attacker). */
  readonly hasUncannyDodge?: boolean;
  /**
   * When true (the default, matching CRB pp. 15, 537, `BonusAlgebra.lean:105-113`
   * `clampEntryValue`, and Z3 `A_ABILITY_CAP_01`), positive inherent bonuses targeting
   * non-ability statistics are rejected. Pass `false` only to opt out explicitly.
   */
  readonly rejectInherentOnNonAbility?: boolean;
  /**
   * When true and resolving `"cmd"`, also projects applicable AC modifiers and all AC
   * penalties onto CMD (fixing RE-006).
   */
  readonly projectAcToCmd?: boolean;
}

export interface BonusResolution {
  readonly target: string;
  readonly total: number;
  readonly positiveTotal: number;
  readonly penaltyTotal: number;
  readonly winningModifiers: readonly ResolvedModifier[];
  readonly shadowedModifiers: readonly ShadowedModifierDiagnostic[];
  readonly rejectedModifiers: readonly RejectedModifierDiagnostic[];
  readonly byType: Readonly<Partial<Record<PF1BonusType, number>>>;
}

interface NormalizedEntry {
  readonly id: string | undefined;
  readonly originalTarget: string;
  readonly bonusType: PF1BonusType;
  readonly rawValue: number;
  readonly effectiveValue: number;
  readonly sourceTag: string;
  readonly canonicalSourceTag: string;
  readonly sourceLabel: string;
  readonly abilitySource: AbilityKey | null;
  readonly abilityDerivation: AbilityDerivation;
  readonly isStatReplacement: boolean;
  readonly replacesAbility: AbilityKey | null;
  readonly replacementMode: "replace" | "replace-if-higher";
  readonly denyWhenFlatFooted: boolean;
  readonly maxCap: number | null;
  readonly minFloor: number | null;
  readonly enabled: boolean;
}

/**
 * Normalizes any PF1e bonus type alias to its canonical 24-member PF1BonusType.
 */
export function normalizeBonusType(raw: string): PF1BonusType {
  const key = raw.trim().toLowerCase();
  const mapped = BONUS_TYPE_ALIASES[key];
  if (mapped !== undefined) {
    return mapped;
  }
  const compact = key.replace(/[\s_-]+/g, "");
  return BONUS_TYPE_ALIASES[compact] ?? "untyped";
}

/**
 * Normalizes a target selector alias while preserving unknown custom targets (e.g. "skill:per").
 */
export function normalizeTarget(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  return TARGET_ALIASES[lower] ?? lower;
}

/**
 * Canonicalizes a sourceTag for CRB p. 208 same-source deduplication (Trap_135).
 * Strips duplicate instance suffixes such as "#1", "#2", "(1)", "(2)" while keeping
 * distinct numbered identifiers like "src_1" vs "src_2" separate.
 */
export function canonicalizeSourceTag(raw: string): string {
  const collapsed = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!collapsed) {
    return "_anonymous";
  }
  const stripped = collapsed.replace(/(?:\s*#\d+|\s*\(\d+\))$/, "").trim();
  return stripped || "_anonymous";
}

/**
 * Returns true iff `target` is one of the 6 ability score targets (`str`..`cha`).
 */
export function isAbilityTarget(target: string): boolean {
  return ABILITY_TARGET_SET.has(normalizeTarget(target));
}

/**
 * Returns true iff `bonusType` is one of the 4 PF1e positive stacking bonus types.
 */
export function isStackingBonusType(bonusType: PF1BonusType): boolean {
  return STACKING_TYPE_SET.has(bonusType);
}

/**
 * Expands a normalized target into all leaf targets that receive its entries before reduction.
 *   - `allsaves` -> `["allsaves", "fort", "ref", "will"]`
 *   - `allattacks` -> `["allattacks", "attack", "melee", "ranged"]`
 *   - `attack` -> `["attack", "melee", "ranged"]`
 *   - `ac` -> `["ac", "touch", "flatFooted"]`
 */
export function expandProjectedTargets(target: string): readonly string[] {
  const norm = normalizeTarget(target);
  switch (norm) {
    case "allsaves":
      return ["allsaves", "fort", "ref", "will"];
    case "allattacks":
      return ["allattacks", "attack", "melee", "ranged"];
    case "attack":
      return ["attack", "melee", "ranged"];
    case "damage":
      return ["damage", "melee-damage", "ranged-damage"];
    case "ac":
      return ["ac", "touch", "flatFooted"];
    case "cmd":
      return ["cmd", "cmd-ff"];
    default:
      return [norm];
  }
}

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function comparePositiveWinners(a: NormalizedEntry, b: NormalizedEntry): number {
  if (a.effectiveValue !== b.effectiveValue) {
    return b.effectiveValue - a.effectiveValue;
  }
  const rankDiff = PF1_BONUS_TYPE_RANK[a.bonusType] - PF1_BONUS_TYPE_RANK[b.bonusType];
  if (rankDiff !== 0) {
    return rankDiff;
  }
  const srcDiff = compareCodeUnits(a.canonicalSourceTag, b.canonicalSourceTag);
  if (srcDiff !== 0) {
    return srcDiff;
  }
  const abDiff = compareCodeUnits(a.abilitySource ?? "", b.abilitySource ?? "");
  if (abDiff !== 0) {
    return abDiff;
  }
  const derivDiff = compareCodeUnits(a.abilityDerivation, b.abilityDerivation);
  if (derivDiff !== 0) {
    return derivDiff;
  }
  const origTgtDiff = compareCodeUnits(a.originalTarget, b.originalTarget);
  if (origTgtDiff !== 0) {
    return origTgtDiff;
  }
  if (a.rawValue !== b.rawValue) {
    return b.rawValue - a.rawValue;
  }
  const lblDiff = compareCodeUnits(a.sourceLabel, b.sourceLabel);
  if (lblDiff !== 0) {
    return lblDiff;
  }
  const origDiff = compareCodeUnits(a.sourceTag, b.sourceTag);
  if (origDiff !== 0) {
    return origDiff;
  }
  if (a.isStatReplacement !== b.isStatReplacement) {
    return a.isStatReplacement ? -1 : 1;
  }
  const replDiff = compareCodeUnits(a.replacesAbility ?? "", b.replacesAbility ?? "");
  if (replDiff !== 0) {
    return replDiff;
  }
  return compareCodeUnits(a.id ?? "", b.id ?? "");
}

function comparePenaltyWinners(a: NormalizedEntry, b: NormalizedEntry): number {
  // Most negative (smallest numerical value) wins for same-source penalties.
  if (a.effectiveValue !== b.effectiveValue) {
    return a.effectiveValue - b.effectiveValue;
  }
  const rankDiff = PF1_BONUS_TYPE_RANK[a.bonusType] - PF1_BONUS_TYPE_RANK[b.bonusType];
  if (rankDiff !== 0) {
    return rankDiff;
  }
  const srcDiff = compareCodeUnits(a.canonicalSourceTag, b.canonicalSourceTag);
  if (srcDiff !== 0) {
    return srcDiff;
  }
  const abDiff = compareCodeUnits(a.abilitySource ?? "", b.abilitySource ?? "");
  if (abDiff !== 0) {
    return abDiff;
  }
  const derivDiff = compareCodeUnits(a.abilityDerivation, b.abilityDerivation);
  if (derivDiff !== 0) {
    return derivDiff;
  }
  const origTgtDiff = compareCodeUnits(a.originalTarget, b.originalTarget);
  if (origTgtDiff !== 0) {
    return origTgtDiff;
  }
  if (a.rawValue !== b.rawValue) {
    return a.rawValue - b.rawValue;
  }
  const lblDiff = compareCodeUnits(a.sourceLabel, b.sourceLabel);
  if (lblDiff !== 0) {
    return lblDiff;
  }
  const origDiff = compareCodeUnits(a.sourceTag, b.sourceTag);
  if (origDiff !== 0) {
    return origDiff;
  }
  if (a.isStatReplacement !== b.isStatReplacement) {
    return a.isStatReplacement ? -1 : 1;
  }
  const replDiff = compareCodeUnits(a.replacesAbility ?? "", b.replacesAbility ?? "");
  if (replDiff !== 0) {
    return replDiff;
  }
  return compareCodeUnits(a.id ?? "", b.id ?? "");
}

function compareResolvedOutput(a: ResolvedModifier, b: ResolvedModifier): number {
  const rankDiff = PF1_BONUS_TYPE_RANK[a.bonusType] - PF1_BONUS_TYPE_RANK[b.bonusType];
  if (rankDiff !== 0) {
    return rankDiff;
  }
  if (a.effectiveValue !== b.effectiveValue) {
    return b.effectiveValue - a.effectiveValue;
  }
  const srcDiff = compareCodeUnits(a.canonicalSourceTag, b.canonicalSourceTag);
  if (srcDiff !== 0) {
    return srcDiff;
  }
  const origSrcDiff = compareCodeUnits(a.sourceTag, b.sourceTag);
  if (origSrcDiff !== 0) {
    return origSrcDiff;
  }
  const abDiff = compareCodeUnits(a.abilitySource ?? "", b.abilitySource ?? "");
  if (abDiff !== 0) {
    return abDiff;
  }
  const derivDiff = compareCodeUnits(a.abilityDerivation, b.abilityDerivation);
  if (derivDiff !== 0) {
    return derivDiff;
  }
  const origTgtDiff = compareCodeUnits(a.originalTarget, b.originalTarget);
  if (origTgtDiff !== 0) {
    return origTgtDiff;
  }
  if (a.rawValue !== b.rawValue) {
    return b.rawValue - a.rawValue;
  }
  const lblDiff = compareCodeUnits(a.sourceLabel, b.sourceLabel);
  if (lblDiff !== 0) {
    return lblDiff;
  }
  if (a.isStatReplacement !== b.isStatReplacement) {
    return a.isStatReplacement ? -1 : 1;
  }
  const replDiff = compareCodeUnits(a.replacesAbility ?? "", b.replacesAbility ?? "");
  if (replDiff !== 0) {
    return replDiff;
  }
  return compareCodeUnits(a.id ?? "", b.id ?? "");
}

function compareShadowedOutput(a: ShadowedModifierDiagnostic, b: ShadowedModifierDiagnostic): number {
  const tgtDiff = compareCodeUnits(a.target, b.target);
  if (tgtDiff !== 0) return tgtDiff;
  const rankDiff = PF1_BONUS_TYPE_RANK[a.bonusType] - PF1_BONUS_TYPE_RANK[b.bonusType];
  if (rankDiff !== 0) return rankDiff;
  const srcDiff = compareCodeUnits(a.sourceTag, b.sourceTag);
  if (srcDiff !== 0) return srcDiff;
  const byDiff = compareCodeUnits(a.shadowedByTag, b.shadowedByTag);
  if (byDiff !== 0) return byDiff;
  if (a.lostValue !== b.lostValue) return b.lostValue - a.lostValue;
  if (a.winningValue !== b.winningValue) return b.winningValue - a.winningValue;
  const lblDiff = compareCodeUnits(a.sourceLabel, b.sourceLabel);
  if (lblDiff !== 0) return lblDiff;
  const byLblDiff = compareCodeUnits(a.shadowedByLabel, b.shadowedByLabel);
  if (byLblDiff !== 0) return byLblDiff;
  return compareCodeUnits(a.reason, b.reason);
}

function compareRejectedOutput(a: RejectedModifierDiagnostic, b: RejectedModifierDiagnostic): number {
  const tgtDiff = compareCodeUnits(a.target, b.target);
  if (tgtDiff !== 0) return tgtDiff;
  const reasonDiff = compareCodeUnits(a.reason, b.reason);
  if (reasonDiff !== 0) return reasonDiff;
  const rankDiff = PF1_BONUS_TYPE_RANK[a.bonusType] - PF1_BONUS_TYPE_RANK[b.bonusType];
  if (rankDiff !== 0) return rankDiff;
  const srcDiff = compareCodeUnits(a.sourceTag, b.sourceTag);
  if (srcDiff !== 0) return srcDiff;
  const lblDiff = compareCodeUnits(a.sourceLabel, b.sourceLabel);
  if (lblDiff !== 0) return lblDiff;
  if (a.rawValue !== b.rawValue) return b.rawValue - a.rawValue;
  const repTagDiff = compareCodeUnits(a.replacedByTag ?? "", b.replacedByTag ?? "");
  if (repTagDiff !== 0) return repTagDiff;
  return compareCodeUnits(a.replacedByLabel ?? "", b.replacedByLabel ?? "");
}

function getUntypedAbilityMod(entry: NormalizedEntry): AbilityKey | null {
  if (entry.abilitySource === null) {
    return null;
  }
  if (entry.abilityDerivation !== "untypedAbilityMod") {
    return null;
  }
  return entry.abilitySource;
}

function toResolvedModifier(target: string, entry: NormalizedEntry): ResolvedModifier {
  return {
    id: entry.id,
    target,
    originalTarget: entry.originalTarget,
    bonusType: entry.bonusType,
    rawValue: entry.rawValue,
    effectiveValue: entry.effectiveValue,
    sourceTag: entry.sourceTag,
    canonicalSourceTag: entry.canonicalSourceTag,
    sourceLabel: entry.sourceLabel,
    abilitySource: entry.abilitySource,
    abilityDerivation: entry.abilityDerivation,
    isStatReplacement: entry.isStatReplacement,
    replacesAbility: entry.replacesAbility,
  };
}

function normalizeEntry(entry: BonusLedgerEntry): NormalizedEntry {
  const originalTarget = normalizeTarget(entry.target);
  const bonusType = normalizeBonusType(entry.bonusType);
  const sourceTag = entry.sourceTag.trim() || "_anonymous";
  const canonicalSourceTag = canonicalizeSourceTag(sourceTag);
  const sourceLabel = (entry.sourceLabel ?? entry.sourceTag).trim() || sourceTag;
  const abilitySource = entry.abilitySource ?? null;
  // Paizo June 2013 FAQ #v5748eaic9sgk & BonusAlgebra.lean:321:
  // Only untyped ability additions deduplicate in the `untypedAbilityMod` bucket;
  // typed bonuses derived from an ability (including dodge, circumstance, racial, deflection,
  // sacred, etc.) default to `"typedFromAbility"`.
  const abilityDerivation: AbilityDerivation =
    entry.abilityDerivation ??
    (abilitySource !== null
      ? bonusType === "untyped"
        ? "untypedAbilityMod"
        : "typedFromAbility"
      : "none");

  let effectiveValue = entry.value;
  if (Number.isFinite(effectiveValue)) {
    if (bonusType === "penalty" && effectiveValue > 0) {
      effectiveValue = -effectiveValue;
    }
    if (entry.maxCap !== undefined && entry.maxCap !== null && effectiveValue > entry.maxCap) {
      effectiveValue = entry.maxCap;
    }
    if (entry.minFloor !== undefined && entry.minFloor !== null && effectiveValue < entry.minFloor) {
      effectiveValue = entry.minFloor;
    }
  }

  const isStatReplacement = Boolean(entry.isStatReplacement);
  const replacesAbility =
    entry.replacesAbility ??
    (isStatReplacement ? DEFAULT_REPLACED_ABILITY_BY_TARGET[originalTarget] ?? null : null);
  const denyWhenFlatFooted =
    entry.denyWhenFlatFooted !== undefined
      ? Boolean(entry.denyWhenFlatFooted)
      : Boolean(isStatReplacement && replacesAbility === "dex");

  return {
    id: entry.id,
    originalTarget,
    bonusType,
    rawValue: entry.value,
    effectiveValue,
    sourceTag,
    canonicalSourceTag,
    sourceLabel,
    abilitySource,
    abilityDerivation,
    isStatReplacement,
    replacesAbility,
    replacementMode: entry.replacementMode ?? "replace",
    denyWhenFlatFooted,
    maxCap: entry.maxCap ?? null,
    minFloor: entry.minFloor ?? null,
    enabled: entry.enabled !== false,
  };
}

function entryAppliesToTarget(
  entry: NormalizedEntry,
  resolvedTarget: string,
  options: BonusResolveOptions,
): boolean {
  const projected = expandProjectedTargets(entry.originalTarget);
  if (projected.includes(resolvedTarget)) {
    return true;
  }
  if (
    options.projectAcToCmd &&
    (resolvedTarget === "cmd" || resolvedTarget === "cmd-ff") &&
    entry.originalTarget === "ac"
  ) {
    // PF1e CRB p. 199: CMD uses its own Special Size Modifier (opposite sign of AC size mod),
    // never AC size bonuses or AC size penalties.
    if (entry.bonusType === "size") {
      return false;
    }
    if (entry.effectiveValue < 0 || entry.bonusType === "penalty") {
      return true;
    }
    if (CMD_APPLICABLE_AC_TYPES.has(entry.bonusType)) {
      return true;
    }
    // Untyped AC bonuses project to CMD strictly for base Dex-to-AC, Dex-to-AC StatReplacements
    // (e.g. Oracle Nature's Whispers), and explicit Monk/Scaled Fist/Shifter AC Bonus features
    // (CRB pp. 57, 199; Paizo FAQ). Generic untyped AC bonuses remain excluded from CMD.
    if (entry.isStatReplacement && entry.replacesAbility === "dex") {
      return true;
    }
    if (entry.bonusType === "untyped") {
      if (entry.abilitySource === "dex") {
        return true;
      }
      const srcProbe = `${entry.sourceTag} ${entry.sourceLabel}`;
      return /\b(monk|scaled[-_\s]?fist|shifter|defensive[-_\s]?instinct|ac[-_\s]?bonus)\b/i.test(srcProbe);
    }
    return false;
  }
  return false;
}

/**
 * Pure standalone resolution function mirroring formal/PF1e/BonusAlgebra.lean.
 */
export function resolveBonusLedger(
  target: string,
  entries: readonly BonusLedgerEntry[],
  options: BonusResolveOptions = {},
): BonusResolution {
  const normTarget = normalizeTarget(target);
  const targetIsAbility = isAbilityTarget(normTarget);
  const actorHasUncannyDodge = Boolean(options.hasUncannyDodge);
  const denyDexCauses = options.denyDexCauses;
  const denyOnNormalAc = denyDexCauses !== undefined && effectiveDenyDex(denyDexCauses, actorHasUncannyDodge);
  const denyOnFlatFootedAc = denyDexCauses !== undefined
    ? flatFootedDeniesDex(denyDexCauses, actorHasUncannyDodge)
    : !actorHasUncannyDodge;
  const rejectInherentOnNonAbility = options.rejectInherentOnNonAbility ?? true;

  const shadowedModifiers: ShadowedModifierDiagnostic[] = [];
  const rejectedModifiers: RejectedModifierDiagnostic[] = [];
  const preReplacement: NormalizedEntry[] = [];

  // Pass 1: Target applicability + enabled/finite validation only.
  // Keep zero-value and Dex/flat-footed entries intact so StatReplacement resolves
  // against the true unstripped base modifier (CRB pp. 136, 179; APG p. 48; Trap_130).
  for (const raw of entries) {
    const entry = normalizeEntry(raw);
    if (!entryAppliesToTarget(entry, normTarget, options)) {
      continue;
    }

    if (!entry.enabled) {
      rejectedModifiers.push({
        target: normTarget,
        bonusType: entry.bonusType,
        rawValue: entry.rawValue,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        reason: "disabled",
      });
      continue;
    }

    if (!Number.isFinite(entry.rawValue) || !Number.isFinite(entry.effectiveValue)) {
      rejectedModifiers.push({
        target: normTarget,
        bonusType: entry.bonusType,
        rawValue: entry.rawValue,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        reason: "non-finite",
      });
      continue;
    }

    preReplacement.push(entry);
  }

  // Pass 2: Stat Replacement resolution (Trap_130) BEFORE zero-value and flat-footed filtering.
  const replacementEntries = preReplacement.filter((e) => e.isStatReplacement);
  const suppressedByReplacement = new Map<NormalizedEntry, NormalizedEntry>();

  if (replacementEntries.length > 0) {
    const replacementsByAbility = new Map<AbilityKey, NormalizedEntry[]>();
    for (const repl of replacementEntries) {
      const replacedAb =
        repl.replacesAbility ?? DEFAULT_REPLACED_ABILITY_BY_TARGET[normTarget] ?? null;
      if (replacedAb === null) {
        continue;
      }
      const bucket = replacementsByAbility.get(replacedAb);
      if (bucket) {
        bucket.push(repl);
      } else {
        replacementsByAbility.set(replacedAb, [repl]);
      }
    }

    for (const [replacedAb, replGroup] of replacementsByAbility.entries()) {
      replGroup.sort(comparePositiveWinners);
      const bestRepl = replGroup[0];
      if (!bestRepl) {
        continue;
      }
      for (const losingRepl of replGroup.slice(1)) {
        suppressedByReplacement.set(losingRepl, bestRepl);
      }

      // Base non-replacement entries for the replaced ability.
      const baseEntries = preReplacement.filter(
        (e) =>
          !e.isStatReplacement &&
          e.abilitySource === replacedAb &&
          getUntypedAbilityMod(e) === replacedAb,
      );

      if (bestRepl.replacementMode === "replace-if-higher") {
        const sortedBase = [...baseEntries].sort(comparePositiveWinners);
        const bestBase = sortedBase[0];
        if (bestBase && bestBase.effectiveValue >= bestRepl.effectiveValue) {
          suppressedByReplacement.set(bestRepl, bestBase);
          continue;
        }
      }

      for (const baseEntry of baseEntries) {
        suppressedByReplacement.set(baseEntry, bestRepl);
      }
    }
  }

  const postReplacement: NormalizedEntry[] = [];
  for (const entry of preReplacement) {
    const replacer = suppressedByReplacement.get(entry);
    if (replacer) {
      rejectedModifiers.push({
        target: normTarget,
        bonusType: entry.bonusType,
        rawValue: entry.rawValue,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        reason: "stat-replaced",
        replacedByTag: replacer.sourceTag,
        replacedByLabel: replacer.sourceLabel,
      });
    } else {
      postReplacement.push(entry);
    }
  }

  // Pass 3: Zero-value rejection, Touch AC, Deny-Dex / Flat-Footed, and Inherent cap/guard.
  const activeEntries: NormalizedEntry[] = [];
  for (const entry of postReplacement) {
    if (entry.effectiveValue === 0) {
      rejectedModifiers.push({
        target: normTarget,
        bonusType: entry.bonusType,
        rawValue: entry.rawValue,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        reason: "zero-value",
      });
      continue;
    }

    // Touch AC excludes armor, shield, and natural armor positive bonuses (CRB p. 179).
    if (normTarget === "touch" && entry.effectiveValue > 0 && TOUCH_AC_EXCLUDED_TYPES.has(entry.bonusType)) {
      rejectedModifiers.push({
        target: normTarget,
        bonusType: entry.bonusType,
        rawValue: entry.rawValue,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        reason: "ineligible-for-touch-ac",
      });
      continue;
    }

    const isDexOrReplacedDexDenied = entry.isStatReplacement
      ? entry.denyWhenFlatFooted || (entry.abilitySource === "dex" && entry.replacesAbility === null)
      : entry.abilitySource === "dex";
    const isFlatFootedExcluded = entry.bonusType === "dodge" || isDexOrReplacedDexDenied;

    // AC / Touch / CMD exclude positive dodge & Dexterity (or Dex-replacing) bonuses when effectiveDenyDex is true (Master Spec v2.5 L1.2).
    if (
      (normTarget === "ac" || normTarget === "ac-normal" || normTarget === "touch" || normTarget === "ac-touch" || normTarget === "cmd") &&
      denyOnNormalAc &&
      entry.effectiveValue > 0 &&
      isFlatFootedExcluded
    ) {
      rejectedModifiers.push({
        target: normTarget,
        bonusType: entry.bonusType,
        rawValue: entry.rawValue,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        reason: "ineligible-for-flat-footed-ac",
      });
      continue;
    }

    // Flat-Footed AC / FF CMD exclude positive dodge & Dexterity (or Dex-replacing) bonuses iff flatFootedDeniesDex (CRB p. 179; Master Spec v2.5 L1.2).
    if (
      (normTarget === "flatFooted" || normTarget === "ac-ff" || normTarget === "cmd-ff") &&
      denyOnFlatFootedAc &&
      entry.effectiveValue > 0 &&
      isFlatFootedExcluded
    ) {
      rejectedModifiers.push({
        target: normTarget,
        bonusType: entry.bonusType,
        rawValue: entry.rawValue,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        reason: "ineligible-for-flat-footed-ac",
      });
      continue;
    }

    // Strict CRB pp. 15, 537 / BonusAlgebra.lean:105-113 / Z3 A_ABILITY_CAP_01 guard for non-ability inherent bonuses.
    if (
      rejectInherentOnNonAbility &&
      entry.bonusType === "inherent" &&
      entry.effectiveValue > 0 &&
      !targetIsAbility
    ) {
      rejectedModifiers.push({
        target: normTarget,
        bonusType: entry.bonusType,
        rawValue: entry.rawValue,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        reason: "inherent-non-ability-target",
      });
      continue;
    }

    // Inherent +5 clamp on ability targets (CRB p. 15, p. 537; BonusAlgebra.lean clampEntryValue).
    if (entry.bonusType === "inherent" && targetIsAbility && entry.effectiveValue > 5) {
      const clampedEntry: NormalizedEntry = {
        ...entry,
        effectiveValue: 5,
      };
      shadowedModifiers.push({
        target: normTarget,
        bonusType: "inherent",
        lostValue: entry.effectiveValue - 5,
        sourceLabel: entry.sourceLabel,
        sourceTag: entry.sourceTag,
        shadowedByLabel: "Inherent +5 Ability Cap (CRB p. 15)",
        shadowedByTag: "rule:inherent-cap-5",
        winningValue: 5,
        reason: "inherent-cap",
      });
      activeEntries.push(clampedEntry);
      continue;
    }

    activeEntries.push(entry);
  }

  const winningModifiers: ResolvedModifier[] = [];

  // 1. Positive Non-Stacking Types (nonStackBucketsFor in BonusAlgebra.lean)
  const nonStackByType = new Map<PF1BonusType, NormalizedEntry[]>();
  // 2. Positive Stacking Types (stackSourceBucketsFor + collapseStackSources in BonusAlgebra.lean)
  const stackBySource = new Map<string, NormalizedEntry[]>();
  // 3. Penalties (negativeBucketsFor in BonusAlgebra.lean; fixes RE-003)
  const penaltyBySource = new Map<string, NormalizedEntry[]>();

  for (const entry of activeEntries) {
    if (entry.effectiveValue < 0) {
      const group = penaltyBySource.get(entry.canonicalSourceTag);
      if (group) {
        group.push(entry);
      } else {
        penaltyBySource.set(entry.canonicalSourceTag, [entry]);
      }
    } else if (isStackingBonusType(entry.bonusType)) {
      const group = stackBySource.get(entry.canonicalSourceTag);
      if (group) {
        group.push(entry);
      } else {
        stackBySource.set(entry.canonicalSourceTag, [entry]);
      }
    } else {
      const group = nonStackByType.get(entry.bonusType);
      if (group) {
        group.push(entry);
      } else {
        nonStackByType.set(entry.bonusType, [entry]);
      }
    }
  }

  // Reduce non-stacking positive buckets: max(+) per bonusType.
  for (const group of nonStackByType.values()) {
    group.sort(comparePositiveWinners);
    const winner = group[0];
    if (!winner) continue;
    winningModifiers.push(toResolvedModifier(normTarget, winner));

    for (const loser of group.slice(1)) {
      shadowedModifiers.push({
        target: normTarget,
        bonusType: loser.bonusType,
        lostValue: loser.effectiveValue,
        sourceLabel: loser.sourceLabel,
        sourceTag: loser.sourceTag,
        shadowedByLabel: winner.sourceLabel,
        shadowedByTag: winner.sourceTag,
        winningValue: winner.effectiveValue,
        reason:
          loser.canonicalSourceTag === winner.canonicalSourceTag
            ? "same-source"
            : "non-stacking-type",
      });
    }
  }

  // Reduce stacking positive buckets:
  // Phase A (CRACK-07): Per-source merge (max value, min bonusTypeRank, min untypedAbility).
  interface MergedStackSource {
    readonly canonicalSourceTag: string;
    readonly mergedBonusType: PF1BonusType;
    readonly mergedAbility: AbilityKey | null;
    readonly winner: NormalizedEntry;
  }

  const mergedSources: MergedStackSource[] = [];
  for (const [canonSrc, group] of stackBySource.entries()) {
    group.sort(comparePositiveWinners);
    const winner = group[0];
    if (!winner) continue;

    let mergedBonusType: PF1BonusType = winner.bonusType;
    let mergedAbility: AbilityKey | null = null;

    for (const item of group) {
      if (PF1_BONUS_TYPE_RANK[item.bonusType] < PF1_BONUS_TYPE_RANK[mergedBonusType]) {
        mergedBonusType = item.bonusType;
      }
      const ab = getUntypedAbilityMod(item);
      if (ab !== null && (mergedAbility === null || compareCodeUnits(ab, mergedAbility) < 0)) {
        mergedAbility = ab;
      }
    }

    for (const loser of group.slice(1)) {
      shadowedModifiers.push({
        target: normTarget,
        bonusType: loser.bonusType,
        lostValue: loser.effectiveValue,
        sourceLabel: loser.sourceLabel,
        sourceTag: loser.sourceTag,
        shadowedByLabel: winner.sourceLabel,
        shadowedByTag: winner.sourceTag,
        winningValue: winner.effectiveValue,
        reason: "same-source",
      });
    }

    mergedSources.push({
      canonicalSourceTag: canonSrc,
      mergedBonusType,
      mergedAbility,
      winner,
    });
  }

  // Phase B: Collapse merged sources by bucket (untypedAbility(ab) vs stackingSource(bt, src)).
  const collapsedBuckets = new Map<string, MergedStackSource[]>();
  for (const ms of mergedSources) {
    const bucketKey =
      ms.mergedAbility !== null
        ? `untypedAbility:${ms.mergedAbility}`
        : `stackingSource:${ms.mergedBonusType}:${ms.canonicalSourceTag}`;
    const list = collapsedBuckets.get(bucketKey);
    if (list) {
      list.push(ms);
    } else {
      collapsedBuckets.set(bucketKey, [ms]);
    }
  }

  for (const bucket of collapsedBuckets.values()) {
    bucket.sort((a, b) => comparePositiveWinners(a.winner, b.winner));
    const winningRep = bucket[0];
    if (!winningRep) continue;
    winningModifiers.push(toResolvedModifier(normTarget, winningRep.winner));

    for (const losingRep of bucket.slice(1)) {
      shadowedModifiers.push({
        target: normTarget,
        bonusType: losingRep.winner.bonusType,
        lostValue: losingRep.winner.effectiveValue,
        sourceLabel: losingRep.winner.sourceLabel,
        sourceTag: losingRep.winner.sourceTag,
        shadowedByLabel: winningRep.winner.sourceLabel,
        shadowedByTag: winningRep.winner.sourceTag,
        winningValue: winningRep.winner.effectiveValue,
        reason: "same-ability-untyped",
      });
    }
  }

  // Reduce penalty buckets: same-source takes min(-); distinct sources sum additively.
  for (const group of penaltyBySource.values()) {
    group.sort(comparePenaltyWinners);
    const worst = group[0];
    if (!worst) continue;
    winningModifiers.push(toResolvedModifier(normTarget, worst));

    for (const milder of group.slice(1)) {
      shadowedModifiers.push({
        target: normTarget,
        bonusType: milder.bonusType,
        lostValue: milder.effectiveValue,
        sourceLabel: milder.sourceLabel,
        sourceTag: milder.sourceTag,
        shadowedByLabel: worst.sourceLabel,
        shadowedByTag: worst.sourceTag,
        winningValue: worst.effectiveValue,
        reason: "same-source",
      });
    }
  }

  winningModifiers.sort(compareResolvedOutput);
  shadowedModifiers.sort(compareShadowedOutput);
  rejectedModifiers.sort(compareRejectedOutput);

  let positiveTotal = 0;
  let penaltyTotal = 0;
  const byType: Partial<Record<PF1BonusType, number>> = {};

  for (const mod of winningModifiers) {
    if (mod.effectiveValue > 0) {
      positiveTotal += mod.effectiveValue;
    } else {
      penaltyTotal += mod.effectiveValue;
    }
    byType[mod.bonusType] = (byType[mod.bonusType] ?? 0) + mod.effectiveValue;
  }

  return {
    target: normTarget,
    total: positiveTotal + penaltyTotal,
    positiveTotal,
    penaltyTotal,
    winningModifiers,
    shadowedModifiers,
    rejectedModifiers,
    byType,
  };
}

/**
 * Stateful, cloneable PF1e Join-Semilattice BonusLedger for actor preparation stages 2-5.
 */
export class BonusLedger {
  private readonly _entries: BonusLedgerEntry[];
  private readonly _defaultOptions: BonusResolveOptions;

  constructor(
    initialEntries: readonly BonusLedgerEntry[] = [],
    defaultOptions: BonusResolveOptions = {},
  ) {
    this._entries = [...initialEntries];
    this._defaultOptions = { ...defaultOptions };
  }

  get entries(): readonly BonusLedgerEntry[] {
    return this._entries;
  }

  add(entry: BonusLedgerEntry): this {
    this._entries.push(entry);
    return this;
  }

  addAll(entries: readonly BonusLedgerEntry[]): this {
    for (const entry of entries) {
      this._entries.push(entry);
    }
    return this;
  }

  clone(): BonusLedger {
    return new BonusLedger(this._entries, this._defaultOptions);
  }

  resolve(target: string, options: BonusResolveOptions = {}): BonusResolution {
    return resolveBonusLedger(target, this._entries, {
      ...this._defaultOptions,
      ...options,
    });
  }

  total(target: string, options: BonusResolveOptions = {}): number {
    return this.resolve(target, options).total;
  }

  resolveAllSaves(options: BonusResolveOptions = {}): {
    readonly fort: BonusResolution;
    readonly ref: BonusResolution;
    readonly will: BonusResolution;
  } {
    return {
      fort: this.resolve("fort", options),
      ref: this.resolve("ref", options),
      will: this.resolve("will", options),
    };
  }

  resolveACFamily(options: BonusResolveOptions = {}): {
    readonly ac: BonusResolution;
    readonly touch: BonusResolution;
    readonly flatFooted: BonusResolution;
  } {
    return {
      ac: this.resolve("ac", options),
      touch: this.resolve("touch", options),
      flatFooted: this.resolve("flatFooted", options),
    };
  }

  resolveAttacks(options: BonusResolveOptions = {}): {
    readonly attack: BonusResolution;
    readonly melee: BonusResolution;
    readonly ranged: BonusResolution;
  } {
    return {
      attack: this.resolve("attack", options),
      melee: this.resolve("melee", options),
      ranged: this.resolve("ranged", options),
    };
  }

  getKnownTargets(): string[] {
    const targets = new Set<string>();
    for (const entry of this._entries) {
      for (const t of expandProjectedTargets(entry.target)) {
        targets.add(t);
      }
    }
    return [...targets].sort(compareCodeUnits);
  }

  resolveAll(options: BonusResolveOptions = {}): ReadonlyMap<string, BonusResolution> {
    const out = new Map<string, BonusResolution>();
    for (const tgt of this.getKnownTargets()) {
      out.set(tgt, this.resolve(tgt, options));
    }
    return out;
  }

  getShadowedDiagnostics(options: BonusResolveOptions = {}): ShadowedModifierDiagnostic[] {
    const all: ShadowedModifierDiagnostic[] = [];
    const seen = new Set<string>();
    const leafTargets = this.getKnownTargets().filter(
      (t) => t !== "allsaves" && t !== "allattacks",
    );
    for (const tgt of leafTargets) {
      const res = this.resolve(tgt, options);
      for (const diag of res.shadowedModifiers) {
        const key = `${diag.target}|${diag.bonusType}|${diag.sourceTag}|${diag.shadowedByTag}|${diag.lostValue}|${diag.reason}`;
        if (!seen.has(key)) {
          seen.add(key);
          all.push(diag);
        }
      }
    }
    all.sort(compareShadowedOutput);
    return all;
  }
}
