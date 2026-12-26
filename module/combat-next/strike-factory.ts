/**
 * Pure-TypeScript PF1e Unified Strike Factory (`module/combat-next/strike-factory.ts`).
 *
 * Synthesizes live `UnifiedStrikeViewModel` entries directly from equipped `weapon`
 * items, active natural attacks (item or active `PolymorphFormRule`), Unarmed Strike,
 * and enabled Combat Maneuvers — eliminating `pf1-core`'s Weapon-vs-Attack duplication
 * and `0/507` `showInCombat: false` bug.
 *
 * Zero Foundry VTT globals — executes headlessly in Vitest and integrates directly with
 * `BonusLedger`, `ResistanceDRResolver`, `CriticalSpec`, `DamageDice`, and the 5-stage
 * `ActorPreparationPipeline`.
 *
 * Provenance: original_book_verified: false.
 */

import {
  resolveBonusLedger,
  type BonusLedgerEntry,
  type ResolvedModifier,
} from "../engine/bonus-ledger";
import { normalizeClassTag } from "../engine/class-tags";
import {
  resolveCombatManeuver,
  type ResolveCombatManeuverResult,
} from "./maneuver-inheritance";
import {
  computeEffectiveBypassTraits,
  normalizeDamageTrait,
} from "../engine/resistance-dr";
import type {
  AbilityKey,
  CriticalSpecRule,
  DamageDiceRule,
  FlatModifierRule,
  PF1RuleElementSource,
  PolymorphFormRule,
  PredicateStatement,
  RollContext,
  RulesetVariant,
  ShadowedModifierDiagnostic,
  SizeKey,
  StatReplacementRule,
} from "../engine/types";
import {
  computeWeaponSpecialAbilityEquivalent,
  evaluateCriticalSpec,
  evaluateDamageDice,
  evaluateFlatModifier,
  evaluateStatReplacements,
  getEitrGtwfOffhandAttacks,
  normalizeWeaponEnchantmentId,
  resolveWeaponAttunementForItem,
  scaleDamageDieBySize,
  type AbpPipelineSummary,
  type AbpWeaponAttunementItemInput,
  type AbpWeaponAttunementResolution,
  type FormulaRollData,
  type PipelineStage4State,
  type PreparedActorState,
} from "../rules/index";
import {
  OCCULTIST_IMPLEMENT_SCHOOLS,
  allocateOccultistFocus,
  evaluateMediumSpirit,
  evaluateMesmeristStare,
} from "../rules/occult-subsystems-engine";
import type { StrikeViewModel, WeaponGrip } from "./index";

/* -------------------------------------------------------------------------- */
/*  Canonical PF1e Tables & Constants                                         */
/* -------------------------------------------------------------------------- */

const SIZE_ATTACK_MOD: Readonly<Record<SizeKey, number>> = Object.freeze({
  fine: 8,
  dim: 4,
  tiny: 2,
  sm: 1,
  med: 0,
  lg: -1,
  huge: -2,
  grg: -4,
  col: -8,
});

const SIZE_SPECIAL_MOD: Readonly<Record<SizeKey, number>> = Object.freeze({
  fine: -8,
  dim: -4,
  tiny: -2,
  sm: -1,
  med: 0,
  lg: 1,
  huge: 2,
  grg: 4,
  col: 8,
});

const UNARMED_BASE_DIE_BY_SIZE: Readonly<Record<SizeKey, string>> = Object.freeze({
  fine: "1",
  dim: "1",
  tiny: "1d2",
  sm: "1d2",
  med: "1d3",
  lg: "1d4",
  huge: "1d6",
  grg: "1d8",
  col: "2d6",
});

export const DEFAULT_UNARMED_STRIKE_IMG = "systems/pf1-next/icons/items/weapons/unarmed.PNG" as const;

export const COMBAT_MANEUVER_IDS = [
  "trip",
  "disarm",
  "sunder",
  "grapple",
  "bull-rush",
  "overrun",
  "dirty-trick",
  "drag",
  "steal",
  "reposition",
  "feint",
  "aid-another",
  "hamstring",
] as const;

export type CombatManeuverId = (typeof COMBAT_MANEUVER_IDS)[number];

const MANEUVER_LABELS: Readonly<Record<CombatManeuverId, string>> = Object.freeze({
  trip: "Trip",
  disarm: "Disarm",
  sunder: "Sunder",
  grapple: "Grapple",
  "bull-rush": "Bull Rush",
  overrun: "Overrun",
  "dirty-trick": "Dirty Trick",
  drag: "Drag",
  steal: "Steal",
  reposition: "Reposition",
  feint: "Feint",
  "aid-another": "Aid Another",
  hamstring: "Hamstring",
});

/** Maneuvers that are made with a melee weapon and inherit weapon attack bonuses (CRB p. 198). */
const WEAPON_BASED_MANEUVERS = new Set<CombatManeuverId>(["trip", "disarm", "sunder"]);

const DAMAGE_TYPE_SHORT: Readonly<Record<string, string>> = Object.freeze({
  bludgeoning: "B",
  piercing: "P",
  slashing: "S",
  fire: "Fire",
  cold: "Cold",
  electricity: "Elec",
  acid: "Acid",
  sonic: "Sonic",
  force: "Force",
  positive: "Pos",
  negative: "Neg",
  bleed: "Bleed",
  precision: "Precision",
  nonlethal: "NL",
  untyped: "Untyped",
});

/**
 * Normalizes a weapon special quality or material string to lowercase words
 * separated by single spaces (handles camelCase, kebab-case, snake_case, and spaces).
 */
function normalizeQualityKey(raw: string): string {
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

const ELEMENTAL_QUALITY_DICE: Readonly<
  Record<string, { readonly formula: string; readonly damageType: string; readonly label: string }>
> = Object.freeze({
  flaming: { formula: "1d6", damageType: "fire", label: "Flaming" },
  frost: { formula: "1d6", damageType: "cold", label: "Frost" },
  shock: { formula: "1d6", damageType: "electricity", label: "Shock" },
  corrosive: { formula: "1d6", damageType: "acid", label: "Corrosive" },
});

/**
 * PF1e CRB p. 469 alignment-gated weapon special qualities (+2d6 vs opposing alignment only).
 */
const ALIGNMENT_QUALITY_DICE: Readonly<
  Record<
    string,
    {
      readonly formula: string;
      readonly damageType: string;
      readonly label: string;
      readonly requiredTargetAlignment: "evil" | "good" | "chaotic" | "lawful";
    }
  >
> = Object.freeze({
  holy: { formula: "2d6", damageType: "good", label: "Holy", requiredTargetAlignment: "evil" },
  unholy: { formula: "2d6", damageType: "evil", label: "Unholy", requiredTargetAlignment: "good" },
  axiomatic: { formula: "2d6", damageType: "lawful", label: "Axiomatic", requiredTargetAlignment: "chaotic" },
  anarchic: { formula: "2d6", damageType: "chaotic", label: "Anarchic", requiredTargetAlignment: "lawful" },
});

/**
 * PF1e Bestiary 1 p. 302 Natural Attacks table: canonical primary vs secondary classification
 * when an item/action does not specify an explicit `naturalAttack.primary` boolean.
 */
export const DEFAULT_NATURAL_PRIMARY: Readonly<Record<string, boolean>> = Object.freeze({
  bite: true,
  claw: true,
  claws: true,
  gore: true,
  slam: true,
  slams: true,
  sting: true,
  stinger: true,
  talon: true,
  talons: true,
  beak: true,
  horn: true,
  horns: true,
  wing: false,
  wings: false,
  hoof: false,
  hooves: false,
  tentacle: false,
  tentacles: false,
  tail: false,
  "tail slap": false,
  pincer: false,
  pincers: false,
  stamp: false,
  stamps: false,
  "wing buffet": false,
});

export function inferDefaultNaturalPrimary(name: string): boolean {
  const norm = name
    .trim()
    .toLowerCase()
    .replace(/^\d+\s+/, "")
    .replace(/\s*\([^)]*\)\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (norm in DEFAULT_NATURAL_PRIMARY) {
    return DEFAULT_NATURAL_PRIMARY[norm]!;
  }
  if (/\b(?:wing|hoof|hooves|tentacle|tail|pincer|stamp)\b/i.test(norm)) {
    return false;
  }
  if (/\b(?:bite|claw|gore|slam|sting|talon|beak)\b/i.test(norm)) {
    return true;
  }
  return true;
}

const ALIGNMENT_SUBTYPE_SET = new Set<string>(["good", "evil", "lawful", "chaotic"]);
const NATURAL_DR_INHERIT_SET = new Set<string>(["magic", "epic"]);

/**
 * Canonical limb ID normalization (`right-hand` -> `hand-main`, `left-hand` -> `hand-off`,
 * `both-hands` -> `hands-both`).
 */
export function normalizeLimbId(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const norm = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!norm) return null;
  if (norm === "right-hand" || norm === "main-hand" || norm === "hand-main" || norm === "hand-right") {
    return "hand-main";
  }
  if (norm === "left-hand" || norm === "off-hand" || norm === "hand-off" || norm === "hand-left") {
    return "hand-off";
  }
  if (norm === "both-hands" || norm === "hands-both" || norm === "hands" || norm === "two-hands") {
    return "hands-both";
  }
  return norm;
}

function inferNaturalLimbCategory(name: string, limbId: string | null): "hand" | "other" {
  const normLimb = normalizeLimbId(limbId);
  if (normLimb === "hand-main" || normLimb === "hand-off" || normLimb === "hands-both" || normLimb === "hand") {
    return "hand";
  }
  if (normLimb !== null) {
    return "other";
  }
  if (/\b(?:bite|gore|wings?|tail|hoof|hooves|sting|stinger|tentacles?|horns?|beak)\b/i.test(name)) {
    return "other";
  }
  if (/\b(?:claws?|slams?|pincers?|talons?)\b/i.test(name)) {
    return "hand";
  }
  return "other";
}

const BURST_QUALITY_DICE: Readonly<
  Record<
    string,
    {
      readonly baseFormula: string;
      readonly burstFormula: string;
      readonly damageType: string;
      readonly baseLabel: string;
      readonly burstLabel: string;
    }
  >
> = Object.freeze({
  "flaming burst": {
    baseFormula: "1d6",
    burstFormula: "1d10",
    damageType: "fire",
    baseLabel: "Flaming",
    burstLabel: "Flaming Burst",
  },
  "icy burst": {
    baseFormula: "1d6",
    burstFormula: "1d10",
    damageType: "cold",
    baseLabel: "Frost",
    burstLabel: "Icy Burst",
  },
  "shocking burst": {
    baseFormula: "1d6",
    burstFormula: "1d10",
    damageType: "electricity",
    baseLabel: "Shock",
    burstLabel: "Shocking Burst",
  },
  "corrosive burst": {
    baseFormula: "1d6",
    burstFormula: "1d10",
    damageType: "acid",
    baseLabel: "Corrosive",
    burstLabel: "Corrosive Burst",
  },
});

function extractBaneType(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^bane\s*:/i.test(trimmed)) {
    const inner = trimmed.replace(/^bane\s*:\s*/i, "").trim();
    return inner.length > 0 ? inner : null;
  }
  const parenMatch = /^bane\s*\(([\s\S]*)\)$/i.exec(trimmed);
  if (parenMatch && parenMatch[1]) {
    const inner = parenMatch[1].trim();
    return inner.length > 0 ? inner : null;
  }
  return null;
}

function normalizeCreatureTag(raw: string): string {
  return normalizeQualityKey(raw).replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim();
}

const QUALITY_TRAIT_MAP: Readonly<Record<string, readonly string[]>> = Object.freeze({
  holy: ["good"],
  unholy: ["evil"],
  axiomatic: ["lawful"],
  anarchic: ["chaotic"],
  ghosttouch: ["ghostTouch"],
  "ghost-touch": ["ghostTouch"],
  "ghost touch": ["ghostTouch"],
  mithral: ["alchemicalSilver"],
  silver: ["alchemicalSilver"],
  alchemicalsilver: ["alchemicalSilver"],
  "alchemical-silver": ["alchemicalSilver"],
  "alchemical silver": ["alchemicalSilver"],
  coldiron: ["coldIron"],
  "cold-iron": ["coldIron"],
  "cold iron": ["coldIron"],
  adamantine: ["adamantine"],
  magic: ["magic"],
  epic: ["epic"],
});

const BOW_NAME_REGEX = /\b(?:longbow|shortbow|bow)\b/i;
const CROSSBOW_NAME_REGEX = /\bcrossbow\b/i;
const FIREARM_NAME_REGEX = /\b(?:pistol|musket|rifle|blunderbuss|pepperbox|revolver|shotgun|firearm)\b/i;

/* -------------------------------------------------------------------------- */
/*  Public Input & ViewModel Types                                            */
/* -------------------------------------------------------------------------- */

export type StrikeCategory = "melee" | "ranged" | "natural" | "unarmed" | "maneuver";

export type StrikeAttackChipKind =
  | "primary"
  | "iterative"
  | "haste"
  | "rapid-shot"
  | "manyshot"
  | "offhand"
  | "natural-primary"
  | "natural-secondary"
  | "maneuver";

export interface StrikeAttackChip {
  readonly index: number;
  readonly bonus: number;
  readonly formattedBonus: string;
  readonly kind: StrikeAttackChipKind;
  readonly tag?: string;
  readonly manyshot?: boolean;
  readonly projectiles: number;
  /** Optional per-chip flat damage delta (e.g., off-hand thrown 0.5x STR delta). */
  readonly damageDelta?: number;
}

export interface StrikeDamagePart {
  readonly formula: string;
  readonly dice: string;
  readonly flat: number;
  readonly damageTypes: readonly string[];
  readonly category: "weapon-base" | "weapon-extra" | "precision" | "elemental" | "energy" | "crit-burst" | "bleed" | "vital-strike";
  readonly multiplyOnCrit: boolean;
  readonly scaleWithCritMultiplier?: boolean;
  readonly nonlethal?: boolean;
  readonly predicate?: readonly PredicateStatement[];
  readonly label: string;
}

export interface SplashWeaponSpec {
  readonly splashDamage: number;
  readonly splashDamageType: string;
  readonly saveDcFormula?: string;
  readonly saveDc?: number;
  readonly radiusFt: number;
}

export interface FirearmStrikeSpec {
  readonly era: "early" | "advanced";
  readonly baseMisfire: number;
  readonly effectiveMisfire: number;
  readonly broken: boolean;
  readonly alchemicalCartridge: boolean;
  readonly isScatter: boolean;
  readonly scatterConeFt: number | null;
  readonly capacity: number | null;
  readonly effectiveReloadAction: "free" | "swift" | "move" | "standard" | "full-round";
}

export interface CombinedRoutineSlot {
  readonly slotIndex: number;
  readonly sourceStrikeId: string;
  readonly sourceItemId: string;
  readonly label: string;
  readonly attackBonus: number;
  readonly formattedBonus: string;
  readonly kind: StrikeAttackChipKind;
  readonly tag?: string;
  readonly isManyshot?: boolean;
  readonly damageParts: readonly StrikeDamagePart[];
  readonly damageSummary: string;
  readonly critThreatMin: number;
  readonly critMultiplier: number;
  readonly critConfirmBonus: number;
  readonly drBypassTraits: readonly string[];
  readonly isNaturalAttack: boolean;
  readonly isActualAdamantine: boolean;
  readonly isMagical: boolean;
  readonly enhancementBonus: number;
  readonly attackerDrTraits: readonly string[];
  readonly attackerAlignmentSubtypes: readonly string[];
  readonly onHitConditions: readonly {
    readonly conditionId: string;
    readonly label?: string;
    readonly duration?: string;
    readonly save?: { readonly type: "fort" | "ref" | "will"; readonly dc: number };
  }[];
  readonly onCritConditions: readonly {
    readonly conditionId: string;
    readonly label?: string;
    readonly duration?: string;
    readonly save?: { readonly type: "fort" | "ref" | "will"; readonly dc: number };
  }[];
  readonly selfBacklashFormula?: string;
  readonly ignoresArmorAndShieldAC?: boolean;
  readonly cannotHarmConstructsOrUndead?: boolean;
}

export interface CombinedAttackRoutineViewModel {
  readonly id: "routine:natural" | "routine:mixed";
  readonly mode: "natural" | "mixed";
  readonly label: string;
  readonly previewSummary: string;
  readonly routineSlots: readonly CombinedRoutineSlot[];
  readonly primaryStrike: UnifiedStrikeViewModel;
  readonly occupiedHands: number;
}

export interface StrikeAmmoState {
  readonly itemId?: string;
  readonly name: string;
  readonly remaining: number;
  readonly capacity: number | null;
  readonly perShot: number;
  readonly abundant?: boolean;
  readonly reloadAction?: string;
}

export interface StrikeModifierBreakdown {
  readonly attackTotal: number;
  readonly attackModifiers: readonly ResolvedModifier[];
  readonly damageTotal: number;
  readonly damageModifiers: readonly ResolvedModifier[];
  readonly shadowed: readonly ShadowedModifierDiagnostic[];
  readonly shadowedThreatExpansions: readonly { readonly source: string; readonly shadowedBy: string }[];
}

export interface StrikeWeaponBypassSpec {
  readonly damageTypes: readonly string[];
  /** Launcher-only enhancement bonus (excludes first-stack ammo enhancement so per-shot ammo cannot leak). */
  readonly enh: number;
  /** Total enhancement/masterwork attack bonus baked into the strike's preview attack ledger. */
  readonly bakedAttackEnh?: number;
  /** Total enhancement damage bonus baked into the strike's preview damage ledger. */
  readonly bakedDamageEnh?: number;
  /** Highest external enhancement attack bonus (e.g., Greater Magic Weapon) active on the ledger. */
  readonly externalEnhAttack?: number;
  /** Highest external enhancement damage bonus (e.g., Greater Magic Weapon) active on the ledger. */
  readonly externalEnhDamage?: number;
  readonly masterwork?: boolean;
  readonly materials: readonly string[];
  readonly alignments: readonly string[];
  readonly specialQualities: readonly string[];
  readonly isNaturalAttack: boolean;
  readonly attackerDrTraits: readonly string[];
  readonly attackerAlignmentSubtypes?: readonly string[];
  readonly isMagical?: boolean;
  /** True when the weapon is a projectile launcher (bow/crossbow/firearm) whose material never confers adamantine. */
  readonly isProjectileLauncher?: boolean;
  /** Hardness ignore threshold surfaced for actual adamantine weapons or loaded adamantine ammo (`20`). */
  readonly ignoresHardnessBelow?: number;
  /** True when the weapon has the `brilliantEnergy` quality (ignores armor and shield bonuses to AC). */
  readonly ignoresArmorAndShieldAC?: boolean;
  /** True when the weapon has the `brilliantEnergy` quality (cannot harm constructs, undead, or nonliving matter). */
  readonly cannotHarmConstructsOrUndead?: boolean;
}

export interface UnifiedStrikeViewModel extends StrikeViewModel {
  readonly category: StrikeCategory;
  readonly sourceType: "weapon" | "natural" | "polymorph-natural" | "unarmed" | "legacy-attack" | "maneuver";
  readonly img?: string;
  readonly attacks: readonly StrikeAttackChip[];
  readonly damageSummary: string;
  readonly damageParts: readonly StrikeDamagePart[];
  readonly critSummary: string;
  readonly critThreatMin: number;
  readonly critConfirmBonus: number;
  readonly availableGrips: readonly WeaponGrip[];
  readonly ammo: StrikeAmmoState | null;
  readonly drBypassTraits: readonly string[];
  /** True when an active rule such as Smite Evil (`attack-bypass-dr-all`) bypasses ALL Damage Reduction. */
  readonly ignoresDR?: boolean;
  /** True ONLY when the striking weapon (or fired ammunition for projectile weapons) is physically Adamantine. */
  readonly isActualAdamantine?: boolean;
  /** Hardness ignore threshold (`20` for actual adamantine melee weapons or loaded adamantine ammo). */
  readonly ignoresHardnessBelow?: number;
  /** Self-inflicted backlash dice formula for `vicious` weapons (e.g. `"1d6"`). */
  readonly selfBacklashFormula?: string;
  /** True when the strike deals nonlethal damage (e.g. active `merciful` enchantment). */
  readonly nonlethal?: boolean;
  /** True when the weapon has the `speed` quality. */
  readonly hasSpeedWeapon?: boolean;
  /** True when the weapon has the `brilliantEnergy` quality. */
  readonly ignoresArmorAndShieldAC?: boolean;
  /** True when the weapon has the `brilliantEnergy` quality. */
  readonly cannotHarmConstructsOrUndead?: boolean;
  /** Canonical weapon-side bypass spec for per-shot ammunition resolution via `collectDrBypassTraits`. */
  readonly weaponBypassSpec?: StrikeWeaponBypassSpec;
  readonly proficient: boolean;
  readonly broken: boolean;
  /** True when the strike targets Touch AC (firearm within touch range, ray, or touch spell/attack; Master Spec v2.5 L3.1). */
  readonly isTouch: boolean;
  /** True when the weapon is a PF1e firearm. */
  readonly isFirearm: boolean;
  /** Firearm era (`"early"` = 1st inc touch / 5x max; `"advanced"` = 5 inc touch / 10x max; `null` for non-firearms). */
  readonly firearmEra: "early" | "advanced" | null;
  /** True when the strike is a ray or spell touch attack (blocks Deadly Aim & ranged Risky Strike). */
  readonly isRayOrSpellTouch: boolean;
  readonly isNaturalPrimary?: boolean;
  readonly manyshotFirstStrike: boolean;
  readonly clusteredShots: boolean;
  readonly isSplash?: boolean;
  readonly splashSpec?: SplashWeaponSpec | null;
  readonly firearmSpec?: FirearmStrikeSpec | null;
  readonly cleaveMode?: "cleave" | "great-cleave" | null;
  readonly attackerAlignmentSubtypes?: readonly string[];
  readonly rangeIncrementFt: number | null;
  readonly reachFt: number | null;
  readonly minReachFt?: number | null;
  readonly onHitConditions?: readonly {
    readonly conditionId: string;
    readonly label?: string;
    readonly duration?: string;
    readonly save?: { readonly type: "fort" | "ref" | "will"; readonly dc: number };
  }[];
  readonly onCritConditions?: readonly {
    readonly conditionId: string;
    readonly label?: string;
    readonly duration?: string;
    readonly save?: { readonly type: "fort" | "ref" | "will"; readonly dc: number };
  }[];
  readonly maneuverId?: CombatManeuverId;
  /** Unified 12-maneuver metadata (AoO provocation, action type, defense kind, Fury's Fall, Aid Another bonus). */
  readonly maneuverMeta?: {
    readonly provokesAoo: boolean;
    readonly targetProvokesAooOnSuccess: boolean;
    readonly actionType: ResolveCombatManeuverResult["actionType"];
    readonly defenseKind: ResolveCombatManeuverResult["defenseKind"];
    readonly aidAnotherBonus: number;
    readonly furysFallApplied: boolean;
    readonly furysFallBlockedByFaq: boolean;
  };
  readonly breakdown: StrikeModifierBreakdown;
}

export interface WeaponExtraDamagePart {
  readonly formula: string;
  readonly damageType: string;
  readonly secondaryDamageTypes?: readonly string[];
  readonly label?: string;
  readonly category?: StrikeDamagePart["category"];
  readonly multiplyOnCrit?: boolean;
}

export interface StrikeAmmoInput {
  readonly itemId?: string;
  readonly name?: string;
  readonly type?: string;
  readonly remaining: number;
  readonly capacity?: number | null;
  readonly perShot?: number;
  readonly abundant?: boolean;
  readonly reloadAction?: string;
  readonly material?: string;
  readonly enh?: number | null;
  readonly masterwork?: boolean;
  readonly traits?: readonly string[];
}

export interface StrikeItemSystemFallback {
  readonly equipped?: boolean;
  readonly carried?: boolean;
  readonly subType?: string;
  readonly weaponSubtype?: string;
  readonly held?: string | null;
  readonly hands?: number;
  readonly enh?: number | null;
  readonly masterwork?: boolean;
  readonly proficient?: boolean;
  readonly broken?: boolean;
  readonly isBroken?: boolean;
  readonly size?: SizeKey;
  readonly baseTypes?: readonly string[] | ReadonlySet<string>;
  readonly weaponGroups?: readonly string[] | ReadonlySet<string>;
  readonly properties?: readonly string[] | ReadonlySet<string> | Readonly<Record<string, boolean>>;
  readonly material?:
    | string
    | {
      readonly normal?: string | { readonly value?: string };
      readonly addon?: readonly string[];
    };
  readonly alignments?: readonly string[] | Readonly<Record<string, boolean>>;
  readonly specialQualities?: readonly string[];
  /** Optional explicit bonus equivalent of weapon special abilities (derived from enchantment IDs when omitted). */
  readonly specialAbilityEquiv?: number;
  readonly baneMatched?: boolean;
  readonly baneType?: string;
  readonly mercifulActive?: boolean;
  readonly ammo?: StrikeAmmoInput | { readonly type?: string; readonly quantity?: number; readonly capacity?: number };
  readonly rules?: readonly PF1RuleElementSource[];
  readonly description?: { readonly value?: string };
  readonly links?: {
    readonly children?: readonly { readonly id?: string; readonly uuid?: string }[];
    readonly parent?: string;
  };
  readonly actions?: readonly {
    readonly damage?: {
      readonly parts?: readonly { readonly formula?: string; readonly types?: readonly string[] }[];
    };
    readonly ability?: {
      readonly critRange?: number;
      readonly critMult?: number;
    };
    readonly range?: {
      readonly value?: number | string;
    };
    readonly naturalAttack?: {
      readonly primary?: boolean;
    };
  }[];
  readonly showInCombat?: boolean;
}

export interface StrikeItemInput {
  readonly id: string;
  readonly name: string;
  readonly type: "weapon" | "attack" | "feat" | "equipment" | "buff" | "loot" | string;
  readonly img?: string;
  readonly equipped?: boolean;
  readonly carried?: boolean;
  readonly enabled?: boolean;
  readonly active?: boolean;
  readonly melded?: boolean;
  readonly subType?: string;
  readonly weaponSubtype?: "light" | "1h" | "2h" | "ranged" | string;
  readonly held?: WeaponGrip | "normal" | "oh" | string | null;
  readonly availableGrips?: readonly WeaponGrip[];
  readonly hands?: number;
  readonly enh?: number | null;
  readonly masterwork?: boolean;
  readonly proficient?: boolean;
  readonly broken?: boolean;
  readonly size?: SizeKey;
  readonly damageDice?: string;
  readonly damageTypes?: readonly string[];
  readonly extraDamageParts?: readonly WeaponExtraDamagePart[];
  readonly critRange?: number;
  readonly critMultiplier?: number;
  readonly keen?: boolean;
  readonly baseTypes?: readonly string[] | ReadonlySet<string>;
  readonly weaponGroups?: readonly string[] | ReadonlySet<string>;
  readonly properties?: readonly string[] | ReadonlySet<string> | Readonly<Record<string, boolean>>;
  readonly material?:
    | string
    | {
      readonly normal?: string | { readonly value?: string };
      readonly addon?: readonly string[];
    };
  readonly alignments?: readonly string[] | Readonly<Record<string, boolean>>;
  readonly specialQualities?: readonly string[];
  /** Optional explicit bonus equivalent of weapon special abilities (derived from enchantment IDs when omitted). */
  readonly specialAbilityEquiv?: number;
  readonly isComposite?: boolean;
  readonly compositeStrCap?: number | null;
  readonly isCrossbow?: boolean;
  readonly isFirearm?: boolean;
  readonly firearmEra?: "early" | "advanced" | null;
  readonly misfireRange?: number | null;
  readonly alchemicalCartridge?: boolean;
  readonly isScatter?: boolean;
  readonly scatterConeFt?: number | null;
  readonly reloadAction?: string | null;
  readonly capacity?: number | null;
  readonly isTouch?: boolean;
  readonly isRayOrSpellTouch?: boolean;
  readonly isSplash?: boolean;
  readonly isBomb?: boolean;
  readonly splashSpec?: SplashWeaponSpec | null;
  readonly isReachWeapon?: boolean;
  readonly actionBonus?: number;
  readonly attackAbilityOverride?: AbilityKey | null;
  readonly damageAbilityOverride?: AbilityKey | null;
  readonly damageAbilityMult?: number | null;
  readonly formulaIncludesEnh?: boolean;
  readonly onHitConditions?: readonly {
    readonly conditionId: string;
    readonly label?: string;
    readonly duration?: string;
    readonly save?: { readonly type: "fort" | "ref" | "will"; readonly dc: number };
  }[];
  readonly isSpeedWeapon?: boolean;
  readonly baneMatched?: boolean;
  readonly baneType?: string;
  readonly mercifulActive?: boolean;
  readonly limbId?: string | null;
  readonly rangeIncrementFt?: number | null;
  readonly ammo?: StrikeAmmoInput | null;
  readonly naturalPrimary?: boolean;
  readonly naturalCount?: number;
  readonly sourceWeaponId?: string;
  readonly childIds?: readonly string[];
  readonly description?: string;
  readonly rules?: readonly PF1RuleElementSource[];
  /** Optional Foundry `ItemPF#system` nested data fallback. */
  readonly system?: StrikeItemSystemFallback;
}

export interface StrikeActorState {
  readonly actorId?: string;
  readonly bab: number;
  readonly level?: number;
  readonly size?: SizeKey;
  readonly abilityMods: Readonly<Record<AbilityKey, number>>;
  readonly rulesetVariant?: RulesetVariant;
  readonly reachFt?: number;
  readonly reachWeaponFt?: number;
  readonly cmbBonus?: number;
  readonly meleeAttackBonus?: number;
  readonly rangedAttackBonus?: number;
  readonly meleeDamageBonus?: number;
  readonly rangedDamageBonus?: number;
  readonly bonusEntries?: readonly BonusLedgerEntry[];
  readonly statReplacements?: Readonly<
    Partial<Record<"attack:melee" | "attack:ranged" | "damage:melee" | "damage:ranged" | "cmb", AbilityKey>>
  >;
  readonly activePolymorph?: PolymorphFormRule | null;
  readonly meldedItemIds?: ReadonlySet<string> | readonly string[];
  readonly attackerDrTraits?: readonly string[];
  readonly attackerAlignmentSubtypes?: readonly string[];
  readonly classes?: Readonly<Record<string, number>>;
  readonly wearingArmorOrShield?: boolean;
  readonly wearingMediumOrHeavyArmorOrShield?: boolean;
  readonly activeOptions?: ReadonlySet<string> | readonly string[];
  readonly weaponChoices?: Readonly<Record<string, readonly string[]>>;
  /** Optional Bluff total for Feint maneuver synthesis. */
  readonly bluffTotal?: number;
  /** Optional free-hand count for Grapple (-4 penalty when < 2 free hands, CRB p. 199). */
  readonly freeHands?: number;
  readonly enabledManeuvers?: readonly CombatManeuverId[];
  readonly unarmedDamageDie?: string;
  readonly improvedUnarmedStrike?: boolean;
  /** Optional remaining Ki Pool points for Monk / Unchained Monk Ki Strike DR bypass (PU p. 16 / CRB p. 59). */
  readonly kiPoolRemaining?: number;
  /** Optional Foundry-style actor flags (`flags["pf1-next"].subsystemsHub`) for Occult/Companion strike synthesis. */
  readonly flags?: Readonly<Record<string, unknown>>;
  /** Optional direct Subsystems Hub state snapshot (alternative to `flags["pf1-next"].subsystemsHub`). */
  readonly subsystemsHub?: Readonly<{
    readonly occult?: Readonly<{
      readonly kineticistCurrentBurn?: number;
      readonly psychicCentered?: boolean;
      readonly psychicHasLogicalSpell?: boolean;
      readonly psychicHasIntuitiveSpell?: boolean;
      readonly occultistBonusFocus?: number;
      readonly occultistAllocations?: Readonly<Record<string, number>>;
      readonly mesmeristTargetStaredAt?: boolean;
      readonly mesmeristTriggerSource?: "ally" | "mesmerist";
      readonly mesmeristAlreadyTriggeredThisRound?: boolean;
      readonly mediumSpirit?: string;
      readonly mediumCurrentInfluence?: number;
      readonly mediumAfterTabooBanishment?: boolean;
    }>;
  }> | null;
  readonly shadowed?: readonly ShadowedModifierDiagnostic[];
  readonly preparedState?: PreparedActorState | PipelineStage4State;
  /** Optional explicit ABP summary override (auto-read from `preparedState.stage4.abpSummary` when omitted). */
  readonly abpSummary?: AbpPipelineSummary | null;
}

export interface StrikeRollOptions {
  readonly options?: ReadonlySet<string> | readonly string[];
  readonly powerAttack?: boolean;
  readonly riskyStrike?: boolean;
  readonly deadlyAim?: boolean;
  readonly piranhaStrike?: boolean;
  readonly haste?: boolean;
  readonly rapidShot?: boolean;
  readonly manyshot?: boolean;
  readonly clusteredShots?: boolean;
  readonly twoWeaponFighting?: boolean;
  readonly improvedTwoWeaponFighting?: boolean;
  readonly greaterTwoWeaponFighting?: boolean;
  readonly doubleSlice?: boolean;
  readonly offhandLight?: boolean;
  readonly flanking?: boolean;
  readonly charge?: boolean;
  readonly highGround?: boolean;
  readonly pointBlankShot?: boolean;
  readonly fightingDefensively?: boolean;
  readonly combatExpertise?: boolean | number;
  readonly raging?: boolean;
  readonly weaponFinesse?: boolean;
  readonly fencingGrace?: boolean;
  readonly slashingGrace?: boolean;
  readonly dervishDance?: boolean;
  readonly furiousFocus?: boolean;
  readonly vitalStrike?: boolean;
  readonly improvedVitalStrike?: boolean;
  readonly greaterVitalStrike?: boolean;
  readonly agileManeuvers?: boolean;
  readonly multiattack?: boolean;
  readonly mixedNaturalRoutine?: boolean;
  readonly flurryOfBlows?: boolean;
  readonly spellCombat?: boolean;
  readonly defensiveStance?: boolean;
  readonly cleave?: boolean;
  readonly greatCleave?: boolean;
  readonly occupiedLimbIds?: readonly string[];
  readonly hasteAttackItemId?: string | null;
  readonly gripOverrides?: Readonly<Record<string, WeaponGrip>>;
  readonly hideRedundantLegacyAttacks?: boolean;
  readonly includeUnarmed?: boolean;
  readonly includeManeuvers?: boolean;
}

export type StrikeRollOptionsInput =
  | StrikeRollOptions
  | RollContext
  | ReadonlySet<string>
  | readonly string[]
  | undefined;

export interface RedundantLegacyAttackMatch {
  readonly legacyAttackId: string;
  readonly legacyAttackName: string;
  readonly matchedWeaponId: string;
  readonly matchedWeaponName: string;
  readonly matchReason: "linked-child" | "exact-name" | "base-weapon-match";
  readonly hasDrift: boolean;
  readonly driftFields: readonly ("name" | "enh" | "damageDice" | "material" | "broken" | "qualities")[];
}

/* -------------------------------------------------------------------------- */
/*  Internal Normalization Helpers                                            */
/* -------------------------------------------------------------------------- */

interface NormalizedActorContext {
  readonly actorId: string;
  readonly bab: number;
  readonly level: number;
  readonly size: SizeKey;
  readonly abilityMods: Readonly<Record<AbilityKey, number>>;
  readonly rulesetVariant: RulesetVariant;
  readonly reachFt: number;
  readonly reachWeaponFt: number;
  readonly cmbBonus: number;
  readonly meleeAttackBonus: number;
  readonly rangedAttackBonus: number;
  readonly meleeDamageBonus: number;
  readonly rangedDamageBonus: number;
  readonly bonusEntries: readonly BonusLedgerEntry[];
  readonly statReplacements: Readonly<
    Partial<Record<"attack:melee" | "attack:ranged" | "damage:melee" | "damage:ranged" | "cmb", AbilityKey>>
  >;
  readonly activePolymorph: PolymorphFormRule | null;
  readonly meldedItemIds: ReadonlySet<string>;
  readonly attackerDrTraits: readonly string[];
  readonly attackerAlignmentSubtypes: readonly string[];
  readonly classes: Readonly<Record<string, number>>;
  readonly wearingArmorOrShield: boolean;
  readonly wearingMediumOrHeavyArmorOrShield: boolean;
  readonly activeOptions: ReadonlySet<string>;
  readonly weaponChoices: Readonly<Record<string, readonly string[]>>;
  readonly bluffTotal: number;
  readonly freeHands: number | undefined;
  readonly enabledManeuvers: readonly CombatManeuverId[];
  readonly unarmedDamageDie: string | null;
  readonly improvedUnarmedStrike: boolean;
  readonly kiPoolRemaining: number | undefined;
  readonly occultHub: Readonly<{
    readonly kineticistCurrentBurn?: number;
    readonly psychicCentered?: boolean;
    readonly psychicHasLogicalSpell?: boolean;
    readonly psychicHasIntuitiveSpell?: boolean;
    readonly occultistBonusFocus?: number;
    readonly occultistAllocations?: Readonly<Record<string, number>>;
    readonly mesmeristTargetStaredAt?: boolean;
    readonly mesmeristTriggerSource?: "ally" | "mesmerist";
    readonly mesmeristAlreadyTriggeredThisRound?: boolean;
    readonly mediumSpirit?: string;
    readonly mediumCurrentInfluence?: number;
    readonly mediumAfterTabooBanishment?: boolean;
  }> | null;
  readonly baseShadowed: readonly ShadowedModifierDiagnostic[];
  readonly stage4: PipelineStage4State | null;
  readonly abpSummary: AbpPipelineSummary | null;
}

interface NormalizedStrikeItem {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly img?: string;
  readonly equipped: boolean;
  readonly carried: boolean;
  readonly enabled: boolean;
  readonly melded: boolean;
  readonly subType: string;
  readonly weaponSubtype: "light" | "1h" | "2h" | "ranged";
  readonly size: SizeKey | null;
  readonly held: string | null;
  readonly availableGrips?: readonly WeaponGrip[];
  readonly enh: number;
  readonly masterwork: boolean;
  readonly proficient: boolean;
  readonly broken: boolean;
  readonly damageDice: string;
  readonly damageTypes: readonly string[];
  readonly extraDamageParts: readonly WeaponExtraDamagePart[];
  readonly critRange: number;
  readonly critMultiplier: number;
  readonly keen: boolean;
  readonly baseTypes: readonly string[];
  readonly weaponGroups: readonly string[];
  readonly properties: ReadonlySet<string>;
  readonly materials: readonly string[];
  readonly alignments: readonly string[];
  readonly specialQualities: readonly string[];
  readonly specialAbilityEquiv: number;
  readonly isComposite: boolean;
  readonly compositeStrCap: number | null;
  readonly isCrossbow: boolean;
  readonly isFirearm: boolean;
  readonly firearmEra: "early" | "advanced" | null;
  readonly misfireRange: number | null;
  readonly alchemicalCartridge: boolean;
  readonly isScatter: boolean;
  readonly scatterConeFt: number | null;
  readonly reloadAction: string | null;
  readonly capacity: number | null;
  readonly isTouch: boolean;
  readonly isRayOrSpellTouch: boolean;
  readonly isSplash: boolean;
  readonly isBomb: boolean;
  readonly splashSpec: SplashWeaponSpec | null;
  readonly isReachWeapon: boolean;
  readonly actionBonus: number;
  readonly attackAbilityOverride?: AbilityKey | null;
  readonly damageAbilityOverride?: AbilityKey | null;
  readonly damageAbilityMult?: number | null;
  readonly formulaIncludesEnh: boolean;
  readonly onHitConditions: readonly {
    readonly conditionId: string;
    readonly label?: string;
    readonly duration?: string;
    readonly save?: { readonly type: "fort" | "ref" | "will"; readonly dc: number };
  }[];
  readonly isSpeedWeapon: boolean;
  readonly hasBane: boolean;
  readonly baneMatched?: boolean;
  readonly baneTypes: readonly string[];
  readonly isFurious: boolean;
  readonly isVicious: boolean;
  readonly isMerciful: boolean;
  readonly mercifulActive?: boolean;
  readonly isMenacing: boolean;
  readonly isBrilliantEnergy: boolean;
  readonly limbId: string | null;
  readonly rangeIncrementFt: number | null;
  readonly ammo: StrikeAmmoInput | null;
  readonly naturalPrimary: boolean;
  readonly naturalCount: number;
  readonly sourceWeaponId: string | null;
  readonly childIds: ReadonlySet<string>;
  readonly description: string;
  readonly rules: readonly PF1RuleElementSource[];
}

interface ResolvedRollFlags {
  readonly optionSet: ReadonlySet<string>;
  readonly powerAttack: boolean;
  readonly riskyStrike: boolean;
  readonly deadlyAim: boolean;
  readonly piranhaStrike: boolean;
  readonly haste: boolean;
  readonly rapidShot: boolean;
  readonly manyshot: boolean;
  readonly clusteredShots: boolean;
  readonly twfActive: boolean;
  readonly flurryOfBlows: boolean;
  readonly spellCombat: boolean;
  readonly hasTwfFeat: boolean;
  readonly hasItwfFeat: boolean;
  readonly hasGtwfFeat: boolean;
  readonly hasDoubleSlice: boolean;
  readonly offhandLightOverride: boolean | undefined;
  readonly flanking: boolean;
  readonly charge: boolean;
  readonly highGround: boolean;
  readonly pointBlankShot: boolean;
  readonly fightingDefensively: boolean;
  readonly combatExpertisePenalty: number;
  readonly defensiveStancePenalty: number;
  readonly cleaveMode: "cleave" | "great-cleave" | null;
  readonly raging: boolean;
  readonly weaponFinesse: boolean;
  readonly fencingGrace: boolean;
  readonly slashingGrace: boolean;
  readonly dervishDance: boolean;
  readonly furiousFocus: boolean;
  readonly vitalStrikeTier: 0 | 1 | 2 | 3;
  readonly agileManeuvers: boolean;
  readonly multiattack: boolean;
  readonly mixedNaturalRoutine: boolean;
  readonly occupiedLimbIds: ReadonlySet<string>;
  readonly hasteAttackItemId: string | null;
  readonly gripOverrides: Readonly<Record<string, WeaponGrip>>;
  readonly hideRedundantLegacyAttacks: boolean;
  readonly includeUnarmed: boolean;
  readonly includeManeuvers: boolean;
}

function isPreparedActorState(value: unknown): value is PreparedActorState {
  return Boolean(
    value
    && typeof value === "object"
    && "stage1" in value
    && "stage2" in value
    && "stage3" in value
    && "stage4" in value,
  );
}

function isPipelineStage4State(value: unknown): value is PipelineStage4State {
  return Boolean(
    value
    && typeof value === "object"
    && "stage" in value
    && (value as { stage?: unknown }).stage === 4
    && "derived" in value
    && "_stage1" in value,
  );
}

function isRollContext(value: unknown): value is RollContext {
  return Boolean(
    value
    && typeof value === "object"
    && "options" in value
    && "values" in value
    && (value as { options?: unknown }).options instanceof Set
    && (value as { values?: unknown }).values instanceof Map,
  );
}

function toStringArray(
  input: readonly string[] | ReadonlySet<string> | Readonly<Record<string, boolean>> | undefined,
): string[] {
  if (!input) return [];
  if (Array.isArray(input)) return input.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  if (input instanceof Set) return [...input].filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  const out: string[] = [];
  for (const [k, v] of Object.entries(input)) {
    if (v) out.push(k);
  }
  return out;
}

function normalizeMaterialList(
  material: StrikeItemInput["material"] | StrikeItemSystemFallback["material"],
): string[] {
  if (!material) return [];
  if (typeof material === "string") {
    const t = material.trim();
    return t ? [normalizeDamageTrait(t)] : [];
  }
  const out: string[] = [];
  if (typeof material.normal === "string" && material.normal.trim()) {
    out.push(normalizeDamageTrait(material.normal.trim()));
  } else if (material.normal && typeof material.normal === "object" && typeof material.normal.value === "string") {
    if (material.normal.value.trim()) out.push(normalizeDamageTrait(material.normal.value.trim()));
  }
  const rawAddon = (material as { addon?: Iterable<unknown> }).addon;
  if (rawAddon instanceof Set || Array.isArray(rawAddon)) {
    for (const addon of rawAddon) {
      if (typeof addon === "string" && addon.trim()) out.push(normalizeDamageTrait(addon.trim()));
    }
  }
  return out;
}

function normalizeWeaponSubtype(
  raw: string | undefined,
  held: string | null,
  name: string,
): "light" | "1h" | "2h" | "ranged" {
  const lower = (raw ?? "").trim().toLowerCase();
  if (lower === "light") return "light";
  if (lower === "1h" || lower === "one-handed" || lower === "onehanded") return "1h";
  if (lower === "2h" || lower === "two-handed" || lower === "twohanded") return "2h";
  if (lower === "ranged" || lower === "splash") return "ranged";
  if (held === "2h") return "2h";
  if (held === "ranged") return "ranged";
  if (BOW_NAME_REGEX.test(name) || CROSSBOW_NAME_REGEX.test(name) || FIREARM_NAME_REGEX.test(name)) {
    return "ranged";
  }
  return "1h";
}

function normalizeGripValue(raw: string | null | undefined, fallback: WeaponGrip): WeaponGrip {
  if (!raw) return fallback;
  const lower = raw.trim().toLowerCase();
  switch (lower) {
    case "1h":
    case "normal":
      return "1h";
    case "2h":
      return "2h";
    case "oh":
    case "offhand":
    case "off-hand":
      return "offhand";
    case "thrown":
      return "thrown";
    case "natural":
      return "natural";
    case "ranged":
      return "ranged";
    default:
      return fallback;
  }
}

function resolveFirstAction(
  actions: readonly Record<string, unknown>[] | Readonly<Record<string, Record<string, unknown>>> | undefined,
): Record<string, unknown> | undefined {
  if (!actions) return undefined;
  if (Array.isArray(actions)) return actions[0];
  if (typeof actions === "object") {
    const vals = Object.values(actions);
    return vals.length > 0 ? vals[0] : undefined;
  }
  return undefined;
}

function normalizeStrikeItem(item: StrikeItemInput): NormalizedStrikeItem {
  const sys = item.system;
  const firstAction = resolveFirstAction(
    sys?.actions as readonly Record<string, unknown>[] | Readonly<Record<string, Record<string, unknown>>> | undefined,
  ) as (NonNullable<NonNullable<StrikeItemInput["system"]>["actions"]>[number]) | undefined;
  const firstDamagePart = firstAction?.damage?.parts?.[0];

  const propertiesArr = [
    ...toStringArray(item.properties),
    ...toStringArray(sys?.properties),
  ].map((p) => p.trim().toLowerCase());
  const properties = new Set<string>(propertiesArr);

  const baseTypes = [
    ...new Set([
      ...toStringArray(item.baseTypes),
      ...toStringArray(sys?.baseTypes),
    ].map((t) => t.trim().toLowerCase())),
  ];
  const weaponGroups = [
    ...new Set([
      ...toStringArray(item.weaponGroups),
      ...toStringArray(sys?.weaponGroups),
    ].map((g) => g.trim())),
  ];

  const materials = [
    ...new Set([
      ...normalizeMaterialList(item.material),
      ...normalizeMaterialList(sys?.material),
    ]),
  ];
  const alignments = [
    ...new Set([
      ...toStringArray(item.alignments),
      ...toStringArray(sys?.alignments),
    ].map((a) => a.trim().toLowerCase())),
  ];
  const specialQualities = [
    ...new Set([
      ...(item.specialQualities ?? []),
      ...(sys?.specialQualities ?? []),
    ].map((q) => q.trim())),
  ];

  const held = item.held ?? sys?.held ?? null;
  const rawSubtypeLower = String(item.weaponSubtype ?? sys?.weaponSubtype ?? "").trim().toLowerCase();
  const isSplash = Boolean(item.isSplash || rawSubtypeLower === "splash");
  const weaponSubtype = normalizeWeaponSubtype(item.weaponSubtype ?? sys?.weaponSubtype, held, item.name);
  const subType = (item.subType ?? sys?.subType ?? (item.type === "attack" ? "weapon" : "martial")).trim().toLowerCase();

  const rawEnh = item.enh ?? sys?.enh ?? 0;
  const enh = typeof rawEnh === "number" && Number.isFinite(rawEnh) ? Math.max(0, Math.floor(rawEnh)) : 0;
  const masterwork = Boolean(item.masterwork ?? sys?.masterwork ?? enh > 0);
  const broken = Boolean(item.broken ?? sys?.broken ?? sys?.isBroken ?? false);
  const sysProf = sys as { isProficient?: boolean; proficient?: boolean } | undefined;
  const proficient =
    typeof item.proficient === "boolean"
      ? item.proficient
      : (typeof sysProf?.isProficient === "boolean"
          ? sysProf.isProficient
          : (typeof sysProf?.proficient === "boolean" ? sysProf.proficient : true));

  const equipped = item.type === "weapon"
    ? (item.equipped ?? sys?.equipped ?? false)
    : (item.equipped ?? sys?.equipped ?? true);
  const carried = item.carried ?? sys?.carried ?? true;
  const enabled = (item.enabled ?? true) && (item.active ?? true);

  const damageDice = (item.damageDice ?? firstDamagePart?.formula ?? "1d6").trim();
  const rawDamageTypes = item.damageTypes ?? firstDamagePart?.types ?? ["bludgeoning"];
  const damageTypes = rawDamageTypes.length > 0
    ? rawDamageTypes.map((dt) => normalizeDamageTrait(dt))
    : ["bludgeoning"];

  const critRange = item.critRange ?? firstAction?.ability?.critRange ?? 20;
  const critMultiplier = item.critMultiplier ?? firstAction?.ability?.critMult ?? 2;
  const keen = Boolean(item.keen || specialQualities.some((q) => q.toLowerCase() === "keen"));

  const isCrossbow = Boolean(
    item.isCrossbow
    || baseTypes.some((bt) => CROSSBOW_NAME_REGEX.test(bt))
    || CROSSBOW_NAME_REGEX.test(item.name),
  );
  const isFirearm = Boolean(
    item.isFirearm
    || properties.has("fir")
    || weaponGroups.some((g) => g.toLowerCase().includes("firearm"))
    || baseTypes.some((bt) => FIREARM_NAME_REGEX.test(bt))
    || FIREARM_NAME_REGEX.test(item.name),
  );
  const isDoubleBarreledShotgun = /\bdouble[- ]?barreled\s+shotgun\b/i.test(item.name)
    || baseTypes.some((bt) => /\bdouble[- ]?barreled\s+shotgun\b/i.test(bt));
  const advancedFirearmPattern = /\b(?:revolver|rifle|shotgun|pepperbox\s+rifle|advanced)\b/i;
  const sysFirearmEra = (sys as { firearmEra?: unknown } | undefined)?.firearmEra;
  const explicitEra = item.firearmEra ?? (sysFirearmEra === "early" || sysFirearmEra === "advanced" ? sysFirearmEra : null);
  const firearmEra: "early" | "advanced" | null = !isFirearm
    ? null
    : (explicitEra
      ?? (!isDoubleBarreledShotgun && (
        advancedFirearmPattern.test(item.name)
        || baseTypes.some((bt) => advancedFirearmPattern.test(bt))
      )
        ? "advanced"
        : "early"));
  const firstActionAny = firstAction as Record<string, unknown> | undefined;
  const sysAny = sys as Record<string, unknown> | undefined;
  const rawMisfire = item.misfireRange
    ?? (typeof firstActionAny?.misfire === "number" ? firstActionAny.misfire : null)
    ?? (typeof (sysAny?.ammo as Record<string, unknown> | undefined)?.misfire === "number"
      ? ((sysAny?.ammo as Record<string, unknown>).misfire as number)
      : null);
  const misfireRange: number | null = !isFirearm
    ? null
    : (typeof rawMisfire === "number" && Number.isFinite(rawMisfire) && rawMisfire >= 0
      ? Math.floor(rawMisfire)
      : (/\b(?:blunderbuss|culverin|dragon\s+pistol|double[- ]?barreled\s+shotgun)\b/i.test(item.name)
        ? 2
        : (firearmEra === "early" && weaponSubtype === "2h" ? 2 : 1)));
  const alchemicalCartridge = Boolean(
    item.alchemicalCartridge
    || properties.has("alchemical-cartridge")
    || /alchemical\s+cartridge|paper\s+cartridge/i.test(String(item.ammo?.name ?? "")),
  );
  const isScatter = Boolean(
    item.isScatter
    || properties.has("sct")
    || properties.has("scatter")
    || /\b(?:blunderbuss|dragon\s+pistol|shotgun|scatter)\b/i.test(item.name),
  );
  const scatterConeFt: number | null = !isScatter
    ? null
    : (typeof item.scatterConeFt === "number" && item.scatterConeFt > 0
      ? Math.floor(item.scatterConeFt)
      : (/\bshotgun\b/i.test(item.name) ? 20 : 15));
  const reloadAction = typeof item.reloadAction === "string" && item.reloadAction.trim()
    ? item.reloadAction.trim().toLowerCase()
    : (typeof item.ammo?.reloadAction === "string" && item.ammo.reloadAction.trim()
      ? item.ammo.reloadAction.trim().toLowerCase()
      : null);
  const rawCapacity = item.capacity ?? item.ammo?.capacity ?? (typeof (sysAny?.ammo as Record<string, unknown> | undefined)?.capacity === "number"
    ? ((sysAny?.ammo as Record<string, unknown>).capacity as number)
    : null);
  const capacity = typeof rawCapacity === "number" && Number.isFinite(rawCapacity) && rawCapacity > 0
    ? Math.floor(rawCapacity)
    : null;
  const isBomb = Boolean(
    item.isBomb
    || (isSplash && /\bbomb\b/i.test(item.name))
    || /\balchemist(?:'s)?\s+bomb\b/i.test(item.name),
  );
  const isTouch = Boolean(item.isTouch || isFirearm || isSplash || isBomb || item.isRayOrSpellTouch);
  const isRayOrSpellTouch = Boolean(
    item.isRayOrSpellTouch
    || (Boolean(item.isTouch) && !isFirearm && !isSplash && !isBomb && (weaponSubtype === "ranged" || /\b(?:ray|touch\s+spell)\b/i.test(item.name))),
  );
  const isReachWeapon = Boolean(
    item.isReachWeapon || properties.has("rch") || properties.has("reach"),
  );
  const actionBonus = typeof item.actionBonus === "number" && Number.isFinite(item.actionBonus)
    ? Math.trunc(item.actionBonus)
    : 0;
  const isSpeedWeapon = Boolean(
    item.isSpeedWeapon
    || properties.has("spd")
    || properties.has("speed")
    || specialQualities.some((q) => normalizeQualityKey(q) === "speed")
    || /\bspeed\b/i.test(item.name),
  );
  const baneTypesSet = new Set<string>();
  const explicitBaneType = item.baneType ?? sys?.baneType;
  if (typeof explicitBaneType === "string" && explicitBaneType.trim().length > 0) {
    baneTypesSet.add(normalizeCreatureTag(explicitBaneType));
  }
  const hasQualityMatch = (targetKey: string): boolean =>
    specialQualities.some((q) => normalizeQualityKey(q) === targetKey)
    || [...properties].some((p) => normalizeQualityKey(p) === targetKey);
  let hasBane = (item.baneMatched ?? sys?.baneMatched) !== undefined
    || baneTypesSet.size > 0
    || hasQualityMatch("bane");
  for (const rawEntry of [...specialQualities, ...properties]) {
    const extracted = extractBaneType(rawEntry);
    if (extracted) {
      hasBane = true;
      const normType = normalizeCreatureTag(extracted);
      if (normType) baneTypesSet.add(normType);
    }
  }
  const baneMatched = item.baneMatched ?? sys?.baneMatched;
  const isFurious = hasQualityMatch("furious");
  const isVicious = hasQualityMatch("vicious");
  const isMerciful = hasQualityMatch("merciful");
  const mercifulActive = item.mercifulActive ?? sys?.mercifulActive;
  const isMenacing = hasQualityMatch("menacing");
  const isBrilliantEnergy = hasQualityMatch("brilliant energy");
  const rawExplicitSpecialEquiv = item.specialAbilityEquiv ?? sys?.specialAbilityEquiv;
  const specialAbilityEquiv =
    typeof rawExplicitSpecialEquiv === "number" && Number.isFinite(rawExplicitSpecialEquiv)
      ? Math.max(0, Math.floor(rawExplicitSpecialEquiv))
      : computeWeaponSpecialAbilityEquivalent([
          ...specialQualities,
          ...properties,
          ...(keen ? ["keen"] : []),
          ...(isSpeedWeapon ? ["speed"] : []),
          ...(hasBane ? ["bane"] : []),
          ...(isFurious ? ["furious"] : []),
          ...(isVicious ? ["vicious"] : []),
          ...(isMerciful ? ["merciful"] : []),
          ...(isMenacing ? ["menacing"] : []),
          ...(isBrilliantEnergy ? ["brilliantEnergy"] : []),
        ]);
  const limbId = normalizeLimbId(item.limbId ?? (sysAny?.limbId as string | undefined) ?? null);
  const isComposite = Boolean(
    item.isComposite
    || properties.has("cmp")
    || properties.has("composite")
    || /\bcomposite\b/i.test(item.name)
    || item.compositeStrCap !== undefined && item.compositeStrCap !== null,
  );

  let ammo: StrikeAmmoInput | null = item.ammo ?? null;
  if (!ammo && sys?.ammo && "remaining" in sys.ammo) {
    ammo = sys.ammo;
  } else if (!ammo && sys?.ammo && "quantity" in sys.ammo && typeof sys.ammo.quantity === "number") {
    ammo = {
      name: sys.ammo.type ?? "Ammo",
      remaining: sys.ammo.quantity,
      capacity: sys.ammo.capacity ?? null,
    };
  }

  const childIds = new Set<string>(item.childIds ?? []);
  if (sys?.links?.children) {
    for (const child of sys.links.children) {
      if (child.id) childIds.add(child.id);
    }
  }

  const description = item.description ?? sys?.description?.value ?? "";
  const sourceWeaponId = item.sourceWeaponId ?? sys?.links?.parent ?? null;
  const naturalPrimary = item.naturalPrimary
    ?? firstAction?.naturalAttack?.primary
    ?? inferDefaultNaturalPrimary(item.name);
  const naturalCount = Math.max(1, Math.floor(item.naturalCount ?? 1));

  let rangeIncrementFt: number | null = item.rangeIncrementFt ?? null;
  if (rangeIncrementFt === null && firstAction?.range?.value !== undefined) {
    const parsedRange = Number(firstAction.range.value);
    if (Number.isFinite(parsedRange) && parsedRange > 0) {
      rangeIncrementFt = parsedRange;
    }
  }
  if (rangeIncrementFt === null && isSplash) {
    rangeIncrementFt = 10;
  }

  return {
    id: item.id,
    name: item.name,
    type: item.type,
    ...(item.img !== undefined ? { img: item.img } : {}),
    equipped,
    carried,
    enabled,
    melded: Boolean(item.melded),
    subType,
    weaponSubtype,
    size: (item.size ?? sys?.size ?? null) as SizeKey | null,
    held,
    ...(item.availableGrips ? { availableGrips: item.availableGrips } : {}),
    enh,
    masterwork,
    proficient,
    broken,
    damageDice,
    damageTypes,
    extraDamageParts: item.extraDamageParts ?? [],
    critRange,
    critMultiplier,
    keen,
    baseTypes,
    weaponGroups,
    properties,
    materials,
    alignments,
    specialQualities,
    specialAbilityEquiv,
    isComposite,
    compositeStrCap: item.compositeStrCap ?? null,
    isCrossbow,
    isFirearm,
    firearmEra,
    misfireRange,
    alchemicalCartridge,
    isScatter,
    scatterConeFt,
    reloadAction,
    capacity,
    isTouch,
    isRayOrSpellTouch,
    isSplash: isSplash || isBomb,
    isBomb,
    splashSpec: item.splashSpec ?? null,
    isReachWeapon,
    actionBonus,
    ...(item.attackAbilityOverride !== undefined ? { attackAbilityOverride: item.attackAbilityOverride } : {}),
    ...(item.damageAbilityOverride !== undefined ? { damageAbilityOverride: item.damageAbilityOverride } : {}),
    ...(item.damageAbilityMult !== undefined ? { damageAbilityMult: item.damageAbilityMult } : {}),
    formulaIncludesEnh: Boolean(item.formulaIncludesEnh),
    onHitConditions: item.onHitConditions ?? [],
    isSpeedWeapon,
    hasBane,
    ...(baneMatched !== undefined ? { baneMatched } : {}),
    baneTypes: [...baneTypesSet],
    isFurious,
    isVicious,
    isMerciful,
    ...(mercifulActive !== undefined ? { mercifulActive } : {}),
    isMenacing,
    isBrilliantEnergy,
    limbId,
    rangeIncrementFt,
    ammo,
    naturalPrimary,
    naturalCount,
    sourceWeaponId,
    childIds,
    description,
    rules: item.rules ?? sys?.rules ?? [],
  };
}

function normalizeClassMap(
  rawClasses: Readonly<Record<string, number>> | undefined,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (!rawClasses) return out;
  for (const [rawKey, rawVal] of Object.entries(rawClasses)) {
    const lvl = typeof rawVal === "number" && Number.isFinite(rawVal) ? Math.max(0, Math.floor(rawVal)) : 0;
    if (lvl <= 0) continue;
    const canon = normalizeClassTag(rawKey);
    if (!canon) continue;
    out[canon] = Math.max(out[canon] ?? 0, lvl);
  }
  return out;
}

function getNormalizedClassLevel(
  classes: Readonly<Record<string, number>>,
  canonicalTag: string,
): number {
  const norm = normalizeClassTag(canonicalTag);
  const direct = classes[norm];
  if (typeof direct === "number" && Number.isFinite(direct)) {
    return Math.max(0, Math.floor(direct));
  }
  let best = 0;
  for (const [k, v] of Object.entries(classes)) {
    if (normalizeClassTag(k) === norm && typeof v === "number" && Number.isFinite(v)) {
      best = Math.max(best, Math.floor(v));
    }
  }
  return best;
}

function extractOccultHubState(
  direct: StrikeActorState | null,
  stage4: PipelineStage4State | null,
): NormalizedActorContext["occultHub"] {
  if (direct?.subsystemsHub?.occult) {
    return direct.subsystemsHub.occult;
  }
  const directFlags = direct?.flags as Record<string, unknown> | undefined;
  const directPf1Next = directFlags?.["pf1-next"] as Record<string, unknown> | undefined;
  const directHub = directPf1Next?.subsystemsHub as { occult?: NormalizedActorContext["occultHub"] } | undefined;
  if (directHub?.occult) {
    return directHub.occult;
  }
  const snapAny = stage4?._stage1?._inputSnapshot as unknown as Record<string, unknown> | undefined;
  const snapFlags = snapAny?.flags as Record<string, unknown> | undefined;
  const snapPf1Next = snapFlags?.["pf1-next"] as Record<string, unknown> | undefined;
  const snapHub = (snapAny?.subsystemsHub ?? snapPf1Next?.subsystemsHub) as
    | { occult?: NormalizedActorContext["occultHub"] }
    | undefined;
  if (snapHub?.occult) {
    return snapHub.occult;
  }
  return null;
}

function normalizeActorState(
  input: StrikeActorState | PreparedActorState | PipelineStage4State,
): NormalizedActorContext {
  let stage4: PipelineStage4State | null = null;
  let direct: StrikeActorState | null = null;

  if (isPreparedActorState(input)) {
    stage4 = input.stage4;
  } else if (isPipelineStage4State(input)) {
    stage4 = input;
  } else {
    direct = input;
    if (input.preparedState) {
      stage4 = isPreparedActorState(input.preparedState)
        ? input.preparedState.stage4
        : input.preparedState;
    }
  }

  if (stage4) {
    const s1 = stage4._stage1;
    const s2 = stage4._stage2;
    const s3 = stage4._stage3;

    const activeOptions = new Set<string>(stage4.rollContext.options);
    if (direct?.activeOptions) {
      for (const opt of direct.activeOptions) activeOptions.add(opt);
    }

    const melded = new Set<string>(s2.meldedItemIds);
    if (direct?.meldedItemIds) {
      for (const id of direct.meldedItemIds) melded.add(id);
    }

    // Bestiary p. 299: ONLY DR/magic and DR/epic grant natural-attack DR bypass via attacker's own DR.
    // Alignment bypass comes strictly from creature alignment subtypes (Bestiary pp. 307-309) and applies
    // to BOTH natural attacks AND wielded weapons.
    const attackerDrTraits = new Set<string>();
    for (const raw of direct?.attackerDrTraits ?? []) {
      const norm = normalizeDamageTrait(raw);
      if (NATURAL_DR_INHERIT_SET.has(norm)) attackerDrTraits.add(norm);
    }
    for (const dr of s3.defenses.dr) {
      for (const trait of dr.bypassTraits) {
        const norm = normalizeDamageTrait(trait);
        if (NATURAL_DR_INHERIT_SET.has(norm)) {
          attackerDrTraits.add(norm);
        }
      }
    }

    const attackerAlignmentSubtypes = new Set<string>();
    for (const raw of direct?.attackerAlignmentSubtypes ?? []) {
      const norm = normalizeDamageTrait(raw);
      if (ALIGNMENT_SUBTYPE_SET.has(norm)) attackerAlignmentSubtypes.add(norm);
    }
    for (const opt of activeOptions) {
      const lower = opt.toLowerCase();
      if (lower.startsWith("self:subtype:") || lower.startsWith("actor:subtype:")) {
        const sub = normalizeDamageTrait(lower.split(":").pop() ?? "");
        if (ALIGNMENT_SUBTYPE_SET.has(sub)) attackerAlignmentSubtypes.add(sub);
      }
    }

    const classes: Record<string, number> = normalizeClassMap({
      ...(s1._inputSnapshot.classes ?? {}),
      ...(direct?.classes ?? {}),
    });
    const equippedArmors = s1._inputSnapshot.equippedArmors ?? [];
    const wearingArmorOrShield = direct?.wearingArmorOrShield
      ?? equippedArmors.some((a) => a.equipped !== false);
    const wearingMediumOrHeavyArmorOrShield = direct?.wearingMediumOrHeavyArmorOrShield
      ?? equippedArmors.some((a) => a.equipped !== false && (a.kind === "shield" || (a.baseAC >= 5)));

    const statReps: Partial<Record<"attack:melee" | "attack:ranged" | "damage:melee" | "damage:ranged" | "cmb", AbilityKey>> = {
      ...(direct?.statReplacements ?? {}),
    };
    for (const key of ["attack:melee", "attack:ranged", "damage:melee", "damage:ranged", "cmb"] as const) {
      const rep = s3.statReplacements.get(key);
      if (rep && statReps[key] === undefined) {
        statReps[key] = rep.effectiveAbility;
      }
    }

    const stage4KiVal = stage4.rollContext.values.get("pool:ki:remaining");
    const kiPoolRemaining =
      typeof direct?.kiPoolRemaining === "number" && Number.isFinite(direct.kiPoolRemaining)
        ? Math.max(0, Math.floor(direct.kiPoolRemaining))
        : (typeof stage4KiVal === "number" && Number.isFinite(stage4KiVal)
          ? Math.max(0, Math.floor(stage4KiVal))
          : undefined);
    const occultHub = extractOccultHubState(direct, stage4);

    return {
      actorId: direct?.actorId ?? s1.actorId,
      bab: direct?.bab ?? s1._inputSnapshot.bab,
      level: direct?.level ?? s1._inputSnapshot.level,
      size: direct?.size ?? s2.size,
      abilityMods: direct?.abilityMods ?? s2.abilityMods,
      rulesetVariant: direct?.rulesetVariant ?? s1.rulesetVariant,
      reachFt: direct?.reachFt ?? stage4.derived.reach.melee,
      reachWeaponFt: direct?.reachWeaponFt ?? stage4.derived.reach.reachWeapon,
      cmbBonus: direct?.cmbBonus ?? 0,
      meleeAttackBonus: direct?.meleeAttackBonus ?? 0,
      rangedAttackBonus: direct?.rangedAttackBonus ?? 0,
      meleeDamageBonus: direct?.meleeDamageBonus ?? 0,
      rangedDamageBonus: direct?.rangedDamageBonus ?? 0,
      bonusEntries: direct?.bonusEntries ?? [],
      statReplacements: statReps,
      activePolymorph: direct?.activePolymorph !== undefined ? direct.activePolymorph : s2.activePolymorph,
      meldedItemIds: melded,
      attackerDrTraits: [...attackerDrTraits],
      attackerAlignmentSubtypes: [...attackerAlignmentSubtypes],
      classes,
      wearingArmorOrShield,
      wearingMediumOrHeavyArmorOrShield,
      activeOptions,
      weaponChoices: direct?.weaponChoices ?? {},
      bluffTotal: typeof direct?.bluffTotal === "number" && Number.isFinite(direct.bluffTotal)
        ? Math.floor(direct.bluffTotal)
        : ((direct?.abilityMods ?? s2.abilityMods).cha ?? 0),
      freeHands: typeof direct?.freeHands === "number" && Number.isFinite(direct.freeHands)
        ? Math.max(0, Math.floor(direct.freeHands))
        : undefined,
      enabledManeuvers: direct?.enabledManeuvers ?? [],
      unarmedDamageDie: direct?.unarmedDamageDie ?? null,
      improvedUnarmedStrike: Boolean(
        direct?.improvedUnarmedStrike
        || activeOptions.has("feat:improved-unarmed-strike")
        || activeOptions.has("self:feat:improved-unarmed-strike"),
      ),
      kiPoolRemaining,
      occultHub,
      baseShadowed: direct?.shadowed ?? s3.shadowed,
      stage4,
      abpSummary: direct?.abpSummary !== undefined ? (direct.abpSummary ?? null) : (stage4.abpSummary ?? null),
    };
  }

  const actor = direct!;
  const activeOptions = new Set<string>(actor.activeOptions ?? []);
  const melded = new Set<string>(actor.meldedItemIds ?? []);

  return {
    actorId: actor.actorId ?? "actor",
    bab: actor.bab,
    level: actor.level ?? Math.max(1, actor.bab),
    size: actor.size ?? "med",
    abilityMods: actor.abilityMods,
    rulesetVariant: actor.rulesetVariant ?? "paizo_1pp",
    reachFt: actor.reachFt ?? 5,
    reachWeaponFt: actor.reachWeaponFt ?? 10,
    cmbBonus: actor.cmbBonus ?? 0,
    meleeAttackBonus: actor.meleeAttackBonus ?? 0,
    rangedAttackBonus: actor.rangedAttackBonus ?? 0,
    meleeDamageBonus: actor.meleeDamageBonus ?? 0,
    rangedDamageBonus: actor.rangedDamageBonus ?? 0,
    bonusEntries: actor.bonusEntries ?? [],
    statReplacements: actor.statReplacements ?? {},
    activePolymorph: actor.activePolymorph ?? null,
    meldedItemIds: melded,
    attackerDrTraits: (actor.attackerDrTraits ?? [])
      .map(normalizeDamageTrait)
      .filter((t) => NATURAL_DR_INHERIT_SET.has(t)),
    attackerAlignmentSubtypes: (actor.attackerAlignmentSubtypes ?? [])
      .map(normalizeDamageTrait)
      .filter((t) => ALIGNMENT_SUBTYPE_SET.has(t)),
    classes: normalizeClassMap(actor.classes),
    wearingArmorOrShield: Boolean(actor.wearingArmorOrShield),
    wearingMediumOrHeavyArmorOrShield: Boolean(actor.wearingMediumOrHeavyArmorOrShield),
    activeOptions,
    weaponChoices: actor.weaponChoices ?? {},
    bluffTotal: typeof actor.bluffTotal === "number" && Number.isFinite(actor.bluffTotal)
      ? Math.floor(actor.bluffTotal)
      : (actor.abilityMods?.cha ?? 0),
    freeHands: typeof actor.freeHands === "number" && Number.isFinite(actor.freeHands)
      ? Math.max(0, Math.floor(actor.freeHands))
      : undefined,
    enabledManeuvers: actor.enabledManeuvers ?? [],
    unarmedDamageDie: actor.unarmedDamageDie ?? null,
    improvedUnarmedStrike: Boolean(
      actor.improvedUnarmedStrike
      || activeOptions.has("feat:improved-unarmed-strike")
      || activeOptions.has("self:feat:improved-unarmed-strike"),
    ),
    kiPoolRemaining: typeof actor.kiPoolRemaining === "number" && Number.isFinite(actor.kiPoolRemaining)
      ? Math.max(0, Math.floor(actor.kiPoolRemaining))
      : undefined,
    occultHub: extractOccultHubState(actor, null),
    baseShadowed: actor.shadowed ?? [],
    stage4: null,
    abpSummary: actor.abpSummary ?? null,
  };
}

function hasAnyOption(set: ReadonlySet<string>, candidates: readonly string[]): boolean {
  for (let i = 0; i < candidates.length; i += 1) {
    if (set.has(candidates[i]!)) return true;
  }
  return false;
}

function resolveRollFlags(
  actor: NormalizedActorContext,
  rollOptions: StrikeRollOptionsInput,
  hasOffhandWeapon: boolean,
): ResolvedRollFlags {
  const optionSet = new Set<string>(actor.activeOptions);
  let structured: StrikeRollOptions = {};

  if (isRollContext(rollOptions)) {
    for (const opt of rollOptions.options) optionSet.add(opt);
  } else if (rollOptions instanceof Set || Array.isArray(rollOptions)) {
    for (const opt of rollOptions) optionSet.add(opt);
  } else if (rollOptions && typeof rollOptions === "object") {
    structured = rollOptions as StrikeRollOptions;
    if (structured.options) {
      for (const opt of structured.options) optionSet.add(opt);
    }
  }

  const powerAttack = structured.powerAttack
    ?? hasAnyOption(optionSet, ["self:mode:power-attack", "attack:power-attack", "power-attack", "powerAttack"]);
  // Master Spec v2.5 L3.3: Risky Strike requires BAB >= 1
  const rawRiskyStrike = structured.riskyStrike
    ?? hasAnyOption(optionSet, ["self:mode:risky-strike", "attack:risky-strike", "risky-strike", "riskyStrike"]);
  const riskyStrike = Boolean(rawRiskyStrike && actor.bab >= 1);
  const deadlyAim = structured.deadlyAim
    ?? hasAnyOption(optionSet, ["self:mode:deadly-aim", "attack:deadly-aim", "deadly-aim", "deadlyAim"]);
  const piranhaStrike = structured.piranhaStrike
    ?? hasAnyOption(optionSet, ["self:mode:piranha-strike", "attack:piranha-strike", "piranha-strike", "piranhaStrike"]);
  const haste = structured.haste
    ?? hasAnyOption(optionSet, ["self:buff:haste", "self:mode:haste", "attack:haste", "haste"]);
  const rapidShot = structured.rapidShot
    ?? hasAnyOption(optionSet, ["self:mode:rapid-shot", "attack:rapid-shot", "rapid-shot", "rapidShot"]);
  const manyshot = structured.manyshot
    ?? hasAnyOption(optionSet, ["self:mode:manyshot", "attack:manyshot", "manyshot"]);
  const clusteredShots = structured.clusteredShots
    ?? hasAnyOption(optionSet, ["self:feat:clustered-shots", "feat:clustered-shots", "clustered-shots", "clusteredShots"]);

  const flurryOfBlows = structured.flurryOfBlows
    ?? hasAnyOption(optionSet, [
      "self:mode:flurry-of-blows",
      "self:ability:brawler-s-flurry",
      "self:mode:brawler-s-flurry",
      "attack:flurry-of-blows",
      "flurry-of-blows",
    ]);
  const spellCombat = structured.spellCombat
    ?? hasAnyOption(optionSet, ["self:mode:spell-combat", "attack:spell-combat", "spell-combat"]);

  const explicitTwfOpt = structured.twoWeaponFighting;
  const hasTwfFeatOption = hasAnyOption(optionSet, [
    "self:feat:two-weapon-fighting",
    "feat:two-weapon-fighting",
    "two-weapon-fighting",
    "twf",
  ]);
  // Master Spec v2.5 L3.3: canonical `self:mode:twf` with backwards-compatible `self:mode:two-weapon-fighting` alias;
  // feat ownership remains distinct from activation, and Flurry of Blows is mutually exclusive with TWF.
  const hasTwfModeOption = hasAnyOption(optionSet, [
    "self:mode:twf",
    "self:mode:two-weapon-fighting",
    "attack:two-weapon-fighting",
    "attack:twf",
  ]);
  const hasUntrainedTwfOption = hasAnyOption(optionSet, ["attack:twf-untrained", "self:no-twf-feat"]);

  const hasTwfFeat = !hasUntrainedTwfOption && (explicitTwfOpt === true || hasTwfFeatOption);
  const rawTwfActive = explicitTwfOpt === false
    ? false
    : Boolean(explicitTwfOpt === true || hasTwfModeOption || hasOffhandWeapon || hasUntrainedTwfOption);
  const twfActive = flurryOfBlows ? false : rawTwfActive;

  const hasItwfFeat = structured.improvedTwoWeaponFighting
    ?? hasAnyOption(optionSet, [
      "self:feat:improved-two-weapon-fighting",
      "feat:improved-two-weapon-fighting",
      "improved-two-weapon-fighting",
      "itwf",
    ]);
  const hasGtwfFeat = structured.greaterTwoWeaponFighting
    ?? hasAnyOption(optionSet, [
      "self:feat:greater-two-weapon-fighting",
      "feat:greater-two-weapon-fighting",
      "greater-two-weapon-fighting",
      "gtwf",
    ]);
  const hasDoubleSlice = structured.doubleSlice
    ?? hasAnyOption(optionSet, ["self:feat:double-slice", "feat:double-slice", "double-slice", "doubleSlice"]);

  const flanking = structured.flanking ?? hasAnyOption(optionSet, ["attack:flanking", "flanking"]);
  const charge = structured.charge ?? hasAnyOption(optionSet, ["attack:charge", "charge"]);
  const highGround = structured.highGround ?? hasAnyOption(optionSet, ["attack:high-ground", "high-ground", "highGround"]);
  const pointBlankShot = structured.pointBlankShot
    ?? hasAnyOption(optionSet, [
      "self:mode:point-blank-shot",
      "attack:point-blank-shot",
      "attack:distance-lte-30",
      "point-blank-shot",
      "pointBlankShot",
    ]);
  const fightingDefensively = structured.fightingDefensively
    ?? hasAnyOption(optionSet, ["self:mode:fighting-defensively", "fighting-defensively", "fightingDefensively"]);

  let combatExpertisePenalty = 0;
  if (typeof structured.combatExpertise === "number") {
    combatExpertisePenalty = Math.max(0, Math.floor(structured.combatExpertise));
  } else if (
    structured.combatExpertise === true
    || hasAnyOption(optionSet, ["self:mode:combat-expertise", "combat-expertise", "combatExpertise"])
  ) {
    combatExpertisePenalty = 1 + Math.floor(Math.max(0, actor.bab) / 4);
  }
  const defensiveStanceActive = actor.bab >= 1 && (
    structured.defensiveStance === true
    || hasAnyOption(optionSet, ["self:mode:defensive-stance", "defensive-stance"])
  );
  const defensiveStancePenalty = defensiveStanceActive && combatExpertisePenalty === 0
    ? 1 + Math.floor(Math.max(0, actor.bab) / 4)
    : 0;
  const greatCleaveActive = Boolean(
    structured.greatCleave
    || hasAnyOption(optionSet, ["self:mode:great-cleave", "attack:great-cleave"]),
  );
  const cleaveActive = Boolean(
    structured.cleave
    || hasAnyOption(optionSet, ["self:mode:cleave", "attack:cleave"]),
  );
  const cleaveMode: "cleave" | "great-cleave" | null = greatCleaveActive
    ? "great-cleave"
    : (cleaveActive ? "cleave" : null);
  const standardRaging = structured.raging
    ?? hasAnyOption(optionSet, [
      "self:mode:rage",
      "self:condition:raging",
      "self:condition:rage",
      "self:rage",
      "mode:rage",
      "raging",
    ]);
  const bloodraging = hasAnyOption(optionSet, ["self:mode:bloodrage"]);
  const raging = Boolean(standardRaging || bloodraging);
  const occupiedLimbIds = new Set<string>(structured.occupiedLimbIds ?? []);
  const hasteAttackItemId = structured.hasteAttackItemId ?? null;

  const weaponFinesse = structured.weaponFinesse
    ?? (actor.rulesetVariant === "eitr_2021"
      || hasAnyOption(optionSet, ["self:feat:weapon-finesse", "feat:weapon-finesse", "weapon-finesse", "weaponFinesse"]));
  const fencingGrace = structured.fencingGrace
    ?? hasAnyOption(optionSet, ["self:feat:fencing-grace", "feat:fencing-grace", "fencing-grace", "fencingGrace"]);
  const slashingGrace = structured.slashingGrace
    ?? hasAnyOption(optionSet, ["self:feat:slashing-grace", "feat:slashing-grace", "slashing-grace", "slashingGrace"]);
  const dervishDance = structured.dervishDance
    ?? hasAnyOption(optionSet, ["self:feat:dervish-dance", "feat:dervish-dance", "dervish-dance", "dervishDance"]);
  const furiousFocus = structured.furiousFocus
    ?? hasAnyOption(optionSet, ["self:feat:furious-focus", "feat:furious-focus", "furious-focus", "furiousFocus"]);
  const vitalStrikeActive = Boolean(
    structured.vitalStrike
    || structured.improvedVitalStrike
    || structured.greaterVitalStrike
    || hasAnyOption(optionSet, [
      "self:mode:vital-strike",
      "self:mode:improved-vital-strike",
      "self:mode:greater-vital-strike",
      "vital-strike",
    ]),
  );
  const vitalStrikeTier: 0 | 1 | 2 | 3 = !vitalStrikeActive
    ? 0
    : (structured.greaterVitalStrike || hasAnyOption(optionSet, ["self:mode:greater-vital-strike", "self:feat:greater-vital-strike"])
        ? 3
        : (structured.improvedVitalStrike || hasAnyOption(optionSet, ["self:mode:improved-vital-strike", "self:feat:improved-vital-strike"])
            ? 2
            : 1));
  const agileManeuvers = structured.agileManeuvers
    ?? hasAnyOption(optionSet, ["self:feat:agile-maneuvers", "feat:agile-maneuvers", "agile-maneuvers", "agileManeuvers"]);
  const multiattack = structured.multiattack
    ?? hasAnyOption(optionSet, ["self:feat:multiattack", "feat:multiattack", "multiattack"]);
  const mixedNaturalRoutine = structured.mixedNaturalRoutine
    ?? hasAnyOption(optionSet, ["attack:mixed-natural-routine", "mixed-natural-routine"]);

  // Inject boolean flags back into optionSet so Stage 5 predicates see them consistently
  if (powerAttack) optionSet.add("self:mode:power-attack");
  if (riskyStrike) optionSet.add("self:mode:risky-strike");
  if (deadlyAim) optionSet.add("self:mode:deadly-aim");
  if (piranhaStrike) optionSet.add("self:mode:piranha-strike");
  if (haste) optionSet.add("self:buff:haste");
  if (rapidShot) optionSet.add("self:mode:rapid-shot");
  if (manyshot) optionSet.add("self:mode:manyshot");
  if (clusteredShots) optionSet.add("self:feat:clustered-shots");
  if (flanking) optionSet.add("attack:flanking");
  if (charge) optionSet.add("attack:charge").add("action:charge");
  if (highGround) optionSet.add("attack:high-ground");
  if (pointBlankShot) optionSet.add("attack:point-blank-shot");
  if (twfActive) optionSet.add("self:mode:twf").add("self:mode:two-weapon-fighting");
  if (flurryOfBlows) optionSet.add("self:mode:flurry-of-blows");
  if (spellCombat) optionSet.add("self:mode:spell-combat");
  if (defensiveStanceActive) optionSet.add("self:mode:defensive-stance");
  if (cleaveMode === "great-cleave") optionSet.add("self:mode:great-cleave");
  else if (cleaveMode === "cleave") optionSet.add("self:mode:cleave");
  if (standardRaging) optionSet.add("self:mode:rage");
  if (!optionSet.has("action:full-attack") && !optionSet.has("action:charge") && !optionSet.has("action:spring-attack")) {
    optionSet.add("action:standard-attack");
  }

  return {
    optionSet,
    powerAttack,
    riskyStrike,
    deadlyAim,
    piranhaStrike,
    haste,
    rapidShot,
    manyshot,
    clusteredShots,
    twfActive,
    flurryOfBlows,
    spellCombat,
    hasTwfFeat,
    hasItwfFeat,
    hasGtwfFeat,
    hasDoubleSlice,
    offhandLightOverride: structured.offhandLight,
    flanking,
    charge,
    highGround,
    pointBlankShot,
    fightingDefensively,
    combatExpertisePenalty,
    defensiveStancePenalty,
    cleaveMode,
    raging,
    weaponFinesse,
    fencingGrace,
    slashingGrace,
    dervishDance,
    furiousFocus,
    vitalStrikeTier,
    agileManeuvers,
    multiattack,
    mixedNaturalRoutine,
    occupiedLimbIds,
    hasteAttackItemId,
    gripOverrides: structured.gripOverrides ?? {},
    hideRedundantLegacyAttacks: structured.hideRedundantLegacyAttacks ?? true,
    includeUnarmed: structured.includeUnarmed ?? true,
    includeManeuvers: structured.includeManeuvers ?? true,
  };
}

/* -------------------------------------------------------------------------- */
/*  Formatting & Utility Helpers                                              */
/* -------------------------------------------------------------------------- */

export function formatSignedBonus(value: number): string {
  return value >= 0 ? `+${value}` : `${value}`;
}

function formatDamageTypeShort(damageTypes: readonly string[]): string {
  const shortParts: string[] = [];
  for (let i = 0; i < damageTypes.length; i += 1) {
    const norm = normalizeDamageTrait(damageTypes[i]!);
    const short = DAMAGE_TYPE_SHORT[norm] ?? (norm.charAt(0).toUpperCase() + norm.slice(1));
    if (!shortParts.includes(short)) {
      shortParts.push(short);
    }
  }
  return shortParts.join("/");
}

function formatDamagePartFormula(dice: string, flat: number): string {
  const cleanDice = dice.trim();
  if (!cleanDice && flat === 0) return "0";
  if (!cleanDice) return String(flat);
  if (flat === 0) return cleanDice;
  // Fold trailing signed integer constant in `dice` (e.g. `1d10+4` + `11` -> `1d10+15`)
  const trailingConst = /^(.+?)([+-]\d+)$/.exec(cleanDice);
  if (trailingConst && trailingConst[1] && trailingConst[2]) {
    const baseExpr = trailingConst[1];
    const combinedFlat = Number.parseInt(trailingConst[2], 10) + flat;
    if (combinedFlat === 0) return baseExpr;
    return combinedFlat > 0 ? `${baseExpr}+${combinedFlat}` : `${baseExpr}${combinedFlat}`;
  }
  return flat > 0 ? `${cleanDice}+${flat}` : `${cleanDice}${flat}`;
}

function formatCritRange(threatMin: number): string {
  return threatMin >= 20 ? "20" : `${threatMin}-20`;
}

function formatCritSummary(threatMin: number, multiplier: number): string {
  return `${formatCritRange(threatMin)}/×${multiplier}`;
}

function normalizeWeaponNameForDedup(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^masterwork\s+/i, "")
    .replace(/^mwk\s+/i, "")
    .replace(/^\+\d+\s+/, "")
    .replace(/\b(?:flaming|frost|shock|corrosive|keen|agile|holy|unholy|axiomatic|anarchic|ghost\s+touch|cold\s+iron|alchemical\s+silver|silver|adamantine|mithral)\b/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function computeBabIteratives(bab: number): number[] {
  const clamped = Math.max(0, Math.floor(bab));
  const count = clamped <= 0 ? 1 : Math.min(4, Math.ceil(clamped / 5));
  const offsets: number[] = [];
  for (let i = 0; i < count; i += 1) {
    offsets.push(-5 * i);
  }
  return offsets;
}

function deriveAvailableGrips(item: NormalizedStrikeItem): WeaponGrip[] {
  if (item.availableGrips && item.availableGrips.length > 0) {
    return [...item.availableGrips];
  }
  if (item.isSplash) {
    return ["thrown"];
  }
  const hasThrown = item.properties.has("thr") || item.properties.has("thrown");
  if (item.weaponSubtype === "ranged") {
    if (hasThrown && !BOW_NAME_REGEX.test(item.name) && !item.isCrossbow && !item.isFirearm) {
      return ["thrown"];
    }
    return ["ranged"];
  }
  const isDoubleWeapon = item.properties.has("dbl") || item.properties.has("double");
  if (isDoubleWeapon) {
    return hasThrown ? ["2h", "1h", "thrown"] : ["2h", "1h"];
  }
  if (item.weaponSubtype === "2h") {
    return hasThrown ? ["2h", "thrown"] : ["2h"];
  }
  if (item.weaponSubtype === "light") {
    return hasThrown ? ["1h", "offhand", "thrown"] : ["1h", "offhand"];
  }
  // 1H weapon can be wielded 1H, 2H (for 1.5x Str / 1.5x PA), or Off-hand
  return hasThrown ? ["1h", "2h", "offhand", "thrown"] : ["1h", "2h", "offhand"];
}

function resolveEffectiveGrip(
  item: NormalizedStrikeItem,
  gripOverrides: Readonly<Record<string, WeaponGrip>>,
): WeaponGrip {
  const override = gripOverrides[item.id];
  if (override) return override;
  if (item.isSplash) return "thrown";

  const hasThrown = item.properties.has("thr") || item.properties.has("thrown");
  const isPureThrown = item.weaponSubtype === "ranged"
    && hasThrown
    && !BOW_NAME_REGEX.test(item.name)
    && !item.isCrossbow
    && !item.isFirearm;

  // PF1 WeaponModel stores `held: "2h"` / `"1h"` on bows and crossbows; ranged weapons stay ranged/thrown!
  if (item.weaponSubtype === "ranged") {
    return isPureThrown ? "thrown" : "ranged";
  }

  const defaultGrip: WeaponGrip = item.weaponSubtype === "2h" ? "2h" : "1h";
  return normalizeGripValue(item.held, defaultGrip);
}

function isWeaponBow(item: NormalizedStrikeItem): boolean {
  if (item.isCrossbow || item.isFirearm) return false;
  if (item.weaponGroups.some((g) => g.toLowerCase() === "bows")) return true;
  if (item.baseTypes.some((bt) => BOW_NAME_REGEX.test(bt) && !CROSSBOW_NAME_REGEX.test(bt))) return true;
  return BOW_NAME_REGEX.test(item.name) && !CROSSBOW_NAME_REGEX.test(item.name);
}

function isWeaponFinessable(item: NormalizedStrikeItem): boolean {
  return item.weaponSubtype === "light"
    || item.properties.has("fin")
    || item.properties.has("finesse")
    || item.baseTypes.some((bt) => bt === "rapier" || bt === "whip" || bt === "spiked chain" || bt === "elven curve blade");
}

function isWeaponAgile(item: NormalizedStrikeItem): boolean {
  return item.properties.has("agile")
    || item.specialQualities.some((q) => normalizeQualityKey(q) === "agile");
}

function isWeaponSpecialAbilityQuality(raw: string): boolean {
  return normalizeWeaponEnchantmentId(raw) !== null || /^bane\s*(?::|\()/i.test(raw.trim());
}

function normalizeAbpToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
}

function resolveNaturalAttackTypeForAbp(
  item: NormalizedStrikeItem,
  isUnarmed: boolean,
  attunedNaturalTypes: readonly string[],
): string | null {
  if (isUnarmed) {
    const normAttuned = attunedNaturalTypes.map(normalizeAbpToken);
    for (const candidate of ["unarmed", "unarmed-strike"]) {
      if (normAttuned.includes(candidate)) return candidate;
    }
    return "unarmed";
  }
  const cleaned = item.name
    .trim()
    .toLowerCase()
    .replace(/^\d+\s+/, "")
    .replace(/\s*\([^)]*\)\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const singular = cleaned.endsWith("ves")
    ? `${cleaned.slice(0, -3)}f`
    : (cleaned.endsWith("s") && !cleaned.endsWith("ss") ? cleaned.slice(0, -1) : cleaned);
  const candidates = [cleaned, singular, ...item.baseTypes.map((bt) => bt.trim().toLowerCase())].filter(Boolean);
  const normAttuned = new Set(attunedNaturalTypes.map(normalizeAbpToken));
  for (const c of candidates) {
    const tok = normalizeAbpToken(c);
    if (normAttuned.has(tok)) return tok;
  }
  return cleaned || null;
}

function resolveStrikeAbpWeaponAttunement(
  actor: NormalizedActorContext,
  item: NormalizedStrikeItem,
  grip: WeaponGrip,
  isNatural: boolean,
  isUnarmed: boolean,
): AbpWeaponAttunementResolution | null {
  const abpSummary = actor.abpSummary;
  if (!abpSummary || !abpSummary.enabled) return null;
  const profile = abpSummary.profile;
  if (!profile.enabled || !profile.weaponAttunement.enabled) return null;

  const isUnarmedStrike = isUnarmed || item.baseTypes.includes("unarmed") || item.id === "unarmed-strike";
  const selGroupNorm = profile.weaponAttunement.weaponTypeGroup
    ? normalizeAbpToken(profile.weaponAttunement.weaponTypeGroup)
    : "";
  const baseNameForType = normalizeWeaponNameForDedup(
    item.name.replace(/\s*\(off-hand\)\s*$/i, ""),
  );
  const candidateWeaponTypes = [...item.baseTypes, baseNameForType].filter(Boolean);
  const candidateWeaponGroups = [
    ...item.weaponGroups,
    ...(item.properties.has("thr") || item.properties.has("thrown") ? ["thrown"] : []),
    ...(item.properties.has("dbl") || item.properties.has("double") ? ["double"] : []),
    ...(
      /\bshield\b/i.test(item.name)
      || item.baseTypes.some((bt) => /\bshield\b/i.test(bt))
        ? ["close", "shield", "shield-bash"]
        : []
    ),
  ].filter(Boolean);

  const matchedWeaponType = selGroupNorm
    ? (candidateWeaponTypes.find((t) => normalizeAbpToken(t) === selGroupNorm) ?? candidateWeaponTypes[0] ?? null)
    : (candidateWeaponTypes[0] ?? null);
  const matchedWeaponGroup = selGroupNorm
    ? (candidateWeaponGroups.find((g) => normalizeAbpToken(g) === selGroupNorm) ?? candidateWeaponGroups[0] ?? null)
    : (candidateWeaponGroups[0] ?? null);

  const hand: AbpWeaponAttunementItemInput["hand"] =
    isNatural ? "natural"
    : grip === "offhand" ? "offhand"
    : grip === "2h" ? "two-handed"
    : "primary";

  return resolveWeaponAttunementForItem(profile, {
    itemId: item.id,
    name: item.name,
    isNaturalAttack: isNatural,
    naturalAttackType: isNatural || isUnarmedStrike
      ? resolveNaturalAttackTypeForAbp(item, isUnarmedStrike, profile.weaponAttunement.naturalTypes)
      : null,
    isUnarmedStrike,
    weaponType: matchedWeaponType,
    weaponGroup: matchedWeaponGroup,
    itemEnhancement: item.enh,
    specialAbilityEquiv: item.specialAbilityEquiv,
    hand,
    equipped: item.equipped,
  });
}

function isBaneMatched(item: NormalizedStrikeItem, optionSet: ReadonlySet<string>): boolean {
  if (!item.hasBane) return false;
  if (item.baneMatched === true) return true;
  if (item.baneMatched === false) return false;

  if (hasAnyOption(optionSet, ["target:bane-matched", "attack:bane-matched", "bane-matched", "baneMatched"])) {
    return true;
  }

  if (item.baneTypes.length === 0) {
    return false;
  }

  const targetTags = new Set<string>();
  const targetSortedKeys = new Set<string>();
  const atomicTypeTags: string[] = [];
  const atomicSubtypeTags: string[] = [];
  const sortWordsKey = (tag: string): string =>
    tag.split(" ").filter((w) => w.length > 0).sort().join(" ");

  for (const rawOpt of optionSet) {
    const trimmedOpt = rawOpt.trim();
    const lower = trimmedOpt.toLowerCase();
    let matchedPrefix: string | null = null;
    let isSubtype = false;
    if (lower.startsWith("target:subtype:")) {
      matchedPrefix = "target:subtype:";
      isSubtype = true;
    } else if (lower.startsWith("target:type:")) {
      matchedPrefix = "target:type:";
    } else if (lower.startsWith("target:creature-type:")) {
      matchedPrefix = "target:creature-type:";
    }
    if (!matchedPrefix) continue;
    const val = normalizeCreatureTag(trimmedOpt.slice(matchedPrefix.length));
    if (!val) continue;
    targetTags.add(val);
    targetSortedKeys.add(sortWordsKey(val));
    if (isSubtype) {
      atomicSubtypeTags.push(val);
    } else {
      atomicTypeTags.push(val);
    }
  }
  if (targetTags.size === 0) {
    return false;
  }

  const removeSubsequence = (pool: string[], phrase: string): string[] | null => {
    const phraseWords = phrase.split(" ").filter((w) => w.length > 0);
    if (phraseWords.length === 0) return null;
    const next = [...pool];
    for (const word of phraseWords) {
      const idx = next.indexOf(word);
      if (idx === -1) return null;
      next.splice(idx, 1);
    }
    return next;
  };

  for (const baneType of item.baneTypes) {
    // 1. Exact atomic match (never splits "monstrous humanoid" -> "humanoid" or "magical beast" -> "beast")
    if (targetTags.has(baneType) || targetSortedKeys.has(sortWordsKey(baneType))) {
      return true;
    }
    // 2. Exact type + subtype combination (e.g. "humanoid goblinoid" or "outsider evil" vs type + subtype tags)
    const baneWords = baneType.split(" ").filter((w) => w.length > 0);
    for (const typeTag of atomicTypeTags) {
      const afterType = removeSubsequence(baneWords, typeTag);
      if (!afterType || afterType.length === 0) continue;
      let remaining = afterType;
      let matchedAnySubtype = false;
      for (const subTag of atomicSubtypeTags) {
        const afterSub = removeSubsequence(remaining, subTag);
        if (afterSub) {
          remaining = afterSub;
          matchedAnySubtype = true;
          if (remaining.length === 0) break;
        }
      }
      if (matchedAnySubtype && remaining.length === 0) {
        return true;
      }
    }
  }

  return false;
}

function isWeaponLightForOffhand(item: NormalizedStrikeItem): boolean {
  return item.weaponSubtype === "light" || item.properties.has("dbl") || item.properties.has("double");
}

function choiceMatchesWeapon(
  choices: readonly string[] | undefined,
  item: NormalizedStrikeItem,
): boolean {
  if (!choices || choices.length === 0) return false;
  const normChoices = new Set(choices.map((c) => c.trim().toLowerCase()));
  if (normChoices.has(item.id.toLowerCase())) return true;
  if (normChoices.has(normalizeWeaponNameForDedup(item.name))) return true;
  for (const bt of item.baseTypes) {
    if (normChoices.has(bt.toLowerCase())) return true;
  }
  for (const grp of item.weaponGroups) {
    if (normChoices.has(grp.toLowerCase())) return true;
  }
  return false;
}

export function collectDrBypassTraits(input: {
  readonly damageTypes: readonly string[];
  readonly enh: number;
  readonly materials: readonly string[];
  readonly alignments: readonly string[];
  readonly specialQualities: readonly string[];
  readonly ammo: StrikeAmmoInput | null;
  readonly isNaturalAttack: boolean;
  readonly attackerDrTraits: readonly string[];
  readonly attackerAlignmentSubtypes?: readonly string[];
  readonly isMagical?: boolean;
  readonly isProjectileLauncher?: boolean;
}): { readonly drBypassTraits: string[]; readonly isActualAdamantine: boolean } {
  const explicitTraits: string[] = [];

  // Per CRB p. 468, projectile launchers (bows/crossbows/firearms, even when unloaded) take actual
  // Adamantine strictly from their ammunition rather than the launcher; non-adamantine weapon
  // addons/blanches still flow into DR bypass traits when ammo carries no explicit material.
  const suppressWeaponAdamantine = Boolean(input.ammo || input.isProjectileLauncher);
  const weaponExplicitTraits: string[] = [];
  for (const mat of input.materials) {
    const key = normalizeQualityKey(mat);
    const mapped = QUALITY_TRAIT_MAP[key] ?? QUALITY_TRAIT_MAP[mat.trim().toLowerCase()];
    if (mapped) weaponExplicitTraits.push(...mapped);
    else weaponExplicitTraits.push(mat);
  }
  if (!suppressWeaponAdamantine) {
    explicitTraits.push(...weaponExplicitTraits);
  } else {
    for (const t of weaponExplicitTraits) {
      if (normalizeDamageTrait(t) !== "adamantine") {
        explicitTraits.push(t);
      }
    }
  }
  for (const align of input.alignments) {
    explicitTraits.push(align);
  }
  for (const qual of input.specialQualities) {
    const key = normalizeQualityKey(qual);
    const mapped = QUALITY_TRAIT_MAP[key] ?? QUALITY_TRAIT_MAP[qual.trim().toLowerCase()];
    if (mapped) {
      for (const t of mapped) {
        if (!suppressWeaponAdamantine || normalizeDamageTrait(t) !== "adamantine") {
          explicitTraits.push(t);
        }
      }
    }
  }

  // Ammunition contributes material/alignment/enhancement traits (CRB p. 468)
  let effectiveEnh = input.enh;
  if (input.ammo) {
    if (typeof input.ammo.enh === "number" && input.ammo.enh > effectiveEnh) {
      effectiveEnh = input.ammo.enh;
    }
    if (input.ammo.material) {
      const ammoMatKey = normalizeQualityKey(input.ammo.material);
      const mapped = QUALITY_TRAIT_MAP[ammoMatKey] ?? QUALITY_TRAIT_MAP[input.ammo.material.trim().toLowerCase()];
      if (mapped) explicitTraits.push(...mapped);
      else explicitTraits.push(input.ammo.material);
    }
    if (input.ammo.traits) {
      for (const t of input.ammo.traits) {
        const traitKey = normalizeQualityKey(t);
        const mapped = QUALITY_TRAIT_MAP[traitKey] ?? QUALITY_TRAIT_MAP[t.trim().toLowerCase()];
        if (mapped) explicitTraits.push(...mapped);
        else explicitTraits.push(t);
      }
    }
  }

  const parts = input.damageTypes.map((dt) => ({ amount: 1, damageType: dt }));
  const isActualAdamantine = explicitTraits.some((t) => normalizeDamageTrait(t) === "adamantine");

  const traitSet = computeEffectiveBypassTraits({
    parts,
    enhancementBonus: effectiveEnh,
    traits: explicitTraits,
    isActualAdamantine,
    isNaturalAttack: input.isNaturalAttack,
    isWeaponAttack: !input.isNaturalAttack,
    attackerDrTraits: input.attackerDrTraits,
    attackerAlignmentSubtypes: input.attackerAlignmentSubtypes,
    isMagical: input.isMagical,
  });

  return { drBypassTraits: [...traitSet].sort(), isActualAdamantine };
}

function buildStrikeRollData(actor: NormalizedActorContext): FormulaRollData {
  if (actor.stage4) {
    return actor.stage4._stage3._rollData;
  }
  const abilities: Record<string, { mod: number; total: number }> = {};
  for (const [k, mod] of Object.entries(actor.abilityMods)) {
    abilities[k] = { mod, total: 10 + mod * 2 };
  }
  return {
    abilities,
    attributes: { bab: { total: actor.bab } },
    details: { level: { value: actor.level } },
    level: actor.level,
    bab: actor.bab,
    size: actor.size,
  };
}

function buildStrikeRollContext(
  actor: NormalizedActorContext,
  flags: ResolvedRollFlags,
  extraTags: readonly string[],
): RollContext {
  const options = new Set<string>(flags.optionSet);
  for (const tag of extraTags) options.add(tag);

  const values = new Map<string, number | string>(actor.stage4?.rollContext.values ?? []);
  values.set("actor:bab", actor.bab);
  values.set("actor:level", actor.level);
  for (const [clsTag, clsLvl] of Object.entries(actor.classes)) {
    values.set(`class:${clsTag}:level`, clsLvl);
  }
  if (actor.kiPoolRemaining !== undefined && !values.has("pool:ki:remaining")) {
    values.set("pool:ki:remaining", actor.kiPoolRemaining);
  }
  if (actor.occultHub) {
    if (typeof actor.occultHub.kineticistCurrentBurn === "number") {
      values.set("pool:burn:current", Math.max(0, Math.floor(actor.occultHub.kineticistCurrentBurn)));
    }
    if (actor.occultHub.psychicCentered) options.add("self:psychic:centered");
    if (actor.occultHub.psychicHasLogicalSpell) options.add("self:psychic:logical-spell");
    if (actor.occultHub.psychicHasIntuitiveSpell) options.add("self:psychic:intuitive-spell");
    if (actor.occultHub.mesmeristTargetStaredAt) options.add("target:hypnotic-stare");
    if (actor.occultHub.mediumSpirit) {
      options.add(`self:medium:spirit:${String(actor.occultHub.mediumSpirit).trim().toLowerCase()}`);
    }
  }
  for (const [k, mod] of Object.entries(actor.abilityMods)) {
    values.set(`ability:${k}:mod`, mod);
  }
  return { options, values };
}

/**
 * Extract relevant `FlatModifierRule`, `StatReplacementRule`, `DamageDiceRule`, and
 * `CriticalSpecRule` entries from `preparedState` (Stage 5) and item-local `rules`.
 */
function collectPipelineAndItemRules(
  actor: NormalizedActorContext,
  itemRules: readonly PF1RuleElementSource[],
): {
  readonly flatEnvelopes: readonly { rule: FlatModifierRule; sourceTag: string; sourceLabel: string }[];
  readonly statRepRules: readonly StatReplacementRule[];
  readonly damageDiceRules: readonly DamageDiceRule[];
  readonly critSpecRules: readonly CriticalSpecRule[];
} {
  const flatEnvelopes: { rule: FlatModifierRule; sourceTag: string; sourceLabel: string }[] = [];
  const statRepRules: StatReplacementRule[] = [];
  const damageDiceRules: DamageDiceRule[] = [];
  const critSpecRules: CriticalSpecRule[] = [];

  const pushRule = (rule: PF1RuleElementSource, defaultTag: string, defaultLabel: string): void => {
    if (rule.ignored) return;
    switch (rule.key) {
      case "FlatModifier":
        flatEnvelopes.push({
          rule,
          sourceTag: rule.sourceTag ?? defaultTag,
          sourceLabel: rule.label ?? defaultLabel,
        });
        break;
      case "StatReplacement":
        statRepRules.push(rule);
        break;
      case "DamageDice":
        damageDiceRules.push(rule);
        break;
      case "CriticalSpec":
        critSpecRules.push(rule);
        break;
      default:
        break;
    }
  };

  if (actor.stage4) {
    const surviving = actor.stage4._stage3._survivingEnvelopes;
    for (let i = 0; i < surviving.length; i += 1) {
      const env = surviving[i]!;
      pushRule(env.rule, env.itemTag ?? `rule-${i}`, env.itemName ?? env.itemTag ?? `Rule ${i}`);
    }
  }

  for (let i = 0; i < itemRules.length; i += 1) {
    const r = itemRules[i]!;
    pushRule(r, r.sourceTag ?? `item-rule-${i}`, r.label ?? `Item Rule ${i}`);
  }

  return { flatEnvelopes, statRepRules, damageDiceRules, critSpecRules };
}

function projectRuleTargetForStrike(
  rawTarget: string,
  domain: "melee" | "ranged" | "cmb",
  maneuverId?: CombatManeuverId,
  isKineticBlast = false,
): "attack" | "damage" | null {
  const norm = rawTarget.trim().toLowerCase();
  if (domain === "cmb") {
    if (
      norm === "cmb"
      || norm === "maneuver"
      || norm === "attack"
      || norm === "allattacks"
      || norm === "all-attacks"
      || norm === "melee-attack"
      || norm === "melee"
      || (maneuverId && (norm === `cmb:${maneuverId}` || norm === `maneuver:${maneuverId}`))
    ) {
      return "attack";
    }
    return null;
  }

  const atkMatch = norm === "attack"
    || norm === "allattacks"
    || norm === "all-attacks"
    || norm === "weapon-attack"
    || (isKineticBlast && (norm === "kinetic-blast-attack" || norm === "attack:kinetic-blast"))
    || (domain === "melee" && (norm === "melee" || norm === "melee-attack" || norm === "attack:melee"))
    || (domain === "ranged" && (norm === "ranged" || norm === "ranged-attack" || norm === "attack:ranged"));
  if (atkMatch) return "attack";

  const dmgMatch = norm === "damage"
    || norm === "weapon-damage"
    || (isKineticBlast && (norm === "kinetic-blast-damage" || norm === "damage:kinetic-blast"))
    || (domain === "melee" && (norm === "melee-damage" || norm === "damage:melee"))
    || (domain === "ranged" && (norm === "ranged-damage" || norm === "damage:ranged"));
  if (dmgMatch) return "damage";

  return null;
}

/* -------------------------------------------------------------------------- */
/*  Legacy Cloned-Attack Deduplication Helper                                 */
/* -------------------------------------------------------------------------- */

/**
 * Detects legacy cloned `attack` items (`subType: "weapon"`, created via `AttackModel.fromItem`)
 * that duplicate an equipped `weapon` item — including upgraded weapons whose stats drifted.
 */
export function detectRedundantLegacyAttacks(
  items: readonly StrikeItemInput[],
): readonly RedundantLegacyAttackMatch[] {
  const normalized = items.map(normalizeStrikeItem);
  const equippedWeapons = normalized.filter(
    (item) => item.type === "weapon" && item.equipped && item.carried && item.enabled,
  );
  if (equippedWeapons.length === 0) return [];

  const legacyWeaponAttacks = normalized.filter(
    (item) => item.type === "attack" && item.subType === "weapon" && item.enabled,
  );
  if (legacyWeaponAttacks.length === 0) return [];

  const matches: RedundantLegacyAttackMatch[] = [];

  for (let i = 0; i < legacyWeaponAttacks.length; i += 1) {
    const atk = legacyWeaponAttacks[i]!;
    let matchedWeapon: NormalizedStrikeItem | null = null;
    let matchReason: RedundantLegacyAttackMatch["matchReason"] = "exact-name";

    // Tier 1: Explicit child/parent link or @Embed[...<weaponId>] reference
    for (let w = 0; w < equippedWeapons.length; w += 1) {
      const wep = equippedWeapons[w]!;
      const embeddedRef = atk.description.includes(wep.id);
      if (wep.childIds.has(atk.id) || atk.sourceWeaponId === wep.id || embeddedRef) {
        matchedWeapon = wep;
        matchReason = "linked-child";
        break;
      }
    }

    // Tier 2: Exact case-insensitive name match
    if (!matchedWeapon) {
      const atkLower = atk.name.trim().toLowerCase();
      for (let w = 0; w < equippedWeapons.length; w += 1) {
        const wep = equippedWeapons[w]!;
        if (wep.name.trim().toLowerCase() === atkLower) {
          matchedWeapon = wep;
          matchReason = "exact-name";
          break;
        }
      }
    }

    // Tier 3: Shared base weapon type or stripped enhancement/quality name match (catches drifted clones!)
    if (!matchedWeapon) {
      const atkNorm = normalizeWeaponNameForDedup(atk.name);
      const candidates = equippedWeapons.filter((wep) => {
        if (atk.baseTypes.length > 0 && wep.baseTypes.length > 0) {
          if (atk.baseTypes.some((bt) => wep.baseTypes.includes(bt))) {
            return true;
          }
        }
        return atkNorm.length > 0 && normalizeWeaponNameForDedup(wep.name) === atkNorm;
      });
      if (candidates.length === 1) {
        matchedWeapon = candidates[0]!;
        matchReason = "base-weapon-match";
      }
    }

    if (!matchedWeapon) continue;

    const driftFields: ("name" | "enh" | "damageDice" | "material" | "broken" | "qualities")[] = [];
    if (atk.name.trim() !== matchedWeapon.name.trim()) driftFields.push("name");
    if (atk.enh !== matchedWeapon.enh) driftFields.push("enh");
    if (atk.damageDice !== matchedWeapon.damageDice) driftFields.push("damageDice");
    const atkMats = [...atk.materials].map(normalizeDamageTrait).sort().join(",");
    const wepMats = [...matchedWeapon.materials].map(normalizeDamageTrait).sort().join(",");
    if (atkMats !== wepMats) driftFields.push("material");
    if (atk.broken !== matchedWeapon.broken) driftFields.push("broken");
    const atkQuals = [...atk.specialQualities].map((q) => q.toLowerCase()).sort().join(",");
    const wepQuals = [...matchedWeapon.specialQualities].map((q) => q.toLowerCase()).sort().join(",");
    if (atkQuals !== wepQuals) driftFields.push("qualities");

    matches.push({
      legacyAttackId: atk.id,
      legacyAttackName: atk.name,
      matchedWeaponId: matchedWeapon.id,
      matchedWeaponName: matchedWeapon.name,
      matchReason,
      hasDrift: driftFields.length > 0,
      driftFields,
    });
  }

  return matches;
}

/* -------------------------------------------------------------------------- */
/*  Core Unified Strike Synthesis                                             */
/* -------------------------------------------------------------------------- */

function synthesizeWeaponLikeStrike(params: {
  readonly item: NormalizedStrikeItem;
  readonly sourceType: UnifiedStrikeViewModel["sourceType"];
  readonly category: StrikeCategory;
  readonly grip: WeaponGrip;
  readonly availableGrips: readonly WeaponGrip[];
  readonly actor: NormalizedActorContext;
  readonly flags: ResolvedRollFlags;
  readonly offhandIsLight: boolean;
  readonly hasPrimaryWeapon: boolean;
  readonly hasOffhandWeapon?: boolean;
  readonly primaryHasSpeed?: boolean;
  readonly soleNaturalAttack: boolean;
  readonly singleNaturalType?: boolean;
  readonly grantHasteExtraAttack?: boolean;
}): UnifiedStrikeViewModel {
  const { item, sourceType, category, grip, availableGrips, actor, flags } = params;
  const isRangedLike = grip === "ranged" || grip === "thrown";
  const isNatural = category === "natural";
  const isUnarmed = category === "unarmed";
  const isBow = isRangedLike && grip === "ranged" && isWeaponBow(item);
  const isEffectiveSecondaryNatural = isNatural
    && (flags.mixedNaturalRoutine || (!item.naturalPrimary && !params.soleNaturalAttack && !params.singleNaturalType));
  const isTouchStrike = item.isTouch;
  const isRayOrSpellTouch = item.isRayOrSpellTouch;

  const isKineticBlast =
    item.subType === "kinetic-blast"
    || item.properties.has("kinetic-blast")
    || item.baseTypes.some((bt) => bt === "kinetic-blast" || bt === "kinetic blast")
    || item.weaponGroups.some((g) => g.toLowerCase() === "kinetic-blast" || g.toLowerCase() === "kinetic blast")
    || /\bkinetic\s+blast\b/i.test(item.name);

  const strikeTags: string[] = [
    isRangedLike ? "attack:ranged" : "attack:melee",
    `attack:grip:${grip}`,
    `attack:category:${category}`,
    `item:id:${item.id}`,
    `weapon:id:${item.id}`,
    `item:subtype:${item.weaponSubtype}`,
    `weapon:subtype:${item.weaponSubtype}`,
  ];
  // Canonical weapon & target predicates consumed by Swashbuckler, Slayer, Ranger, Investigator, Kineticist curated rules
  if (!isRangedLike) {
    strikeTags.push("item:melee");
  }
  const hasPiercingType = item.damageTypes.includes("piercing");
  if (hasPiercingType) {
    strikeTags.push("item:piercing");
  }
  if (!isRangedLike && !isNatural && hasPiercingType && (item.weaponSubtype === "light" || item.weaponSubtype === "1h")) {
    strikeTags.push("item:light-or-1h-piercing");
  }
  if (
    hasAnyOption(flags.optionSet, [
      "target:studied-by-self",
      "self:mode:studied-target",
      "self:mode:studied-combat",
      "studied-target",
      "studiedTarget",
    ])
  ) {
    strikeTags.push("target:studied-by-self");
  }
  if (
    hasAnyOption(flags.optionSet, [
      "target:quarry-by-self",
      "self:mode:quarry",
      "self:mode:improved-quarry",
      "quarry",
    ])
  ) {
    strikeTags.push("target:quarry-by-self");
  }
  if (isKineticBlast) {
    strikeTags.push("item:kinetic-blast", "weapon:kinetic-blast", "attack:kinetic-blast");
  }
  if (item.isFirearm) {
    strikeTags.push("attack:firearm-touch", "weapon:firearm");
    if (item.firearmEra) strikeTags.push(`weapon:firearm:${item.firearmEra}`);
  } else if (isTouchStrike) {
    strikeTags.push("attack:touch");
  }
  if (item.isSplash) {
    strikeTags.push("item:splash");
  }
  if (item.weaponSubtype === "light") {
    strikeTags.push("item:light");
  }
  if (grip === "2h") {
    strikeTags.push("item:held:2h");
  } else if (grip === "offhand") {
    strikeTags.push("item:offhand");
  }
  if (isRayOrSpellTouch) {
    strikeTags.push("attack:ray", "attack:touch");
  }
  if (isNatural) {
    strikeTags.push("attack:natural");
    strikeTags.push(isEffectiveSecondaryNatural ? "item:natural:secondary" : "item:natural:primary");
    if (params.soleNaturalAttack && !flags.mixedNaturalRoutine) {
      strikeTags.push("item:natural:primary-1.5x");
    }
  }
  if (isUnarmed) strikeTags.push("attack:unarmed");
  for (const bt of item.baseTypes) {
    strikeTags.push(`item:base:${bt}`, `weapon:base:${bt}`);
  }
  for (const grp of item.weaponGroups) {
    strikeTags.push(`item:group:${grp}`, `weapon:group:${grp}`);
  }
  for (const prop of item.properties) {
    strikeTags.push(`item:property:${prop}`, `weapon:property:${prop}`);
  }

  const strikeContext = buildStrikeRollContext(actor, flags, strikeTags);
  const rollData = buildStrikeRollData(actor);
  const { flatEnvelopes, statRepRules, damageDiceRules, critSpecRules } = collectPipelineAndItemRules(
    actor,
    item.rules,
  );

  // Evaluate StatReplacements under this strike's exact roll context
  const statRepRes = evaluateStatReplacements(
    statRepRules,
    actor.abilityMods,
    strikeContext,
    actor.rulesetVariant,
  );

  const atkDomainTarget = isRangedLike ? "ranged" : "melee";
  const atkLedgerTarget = isRangedLike ? "ranged" : "melee";
  const dmgLedgerTarget = "damage";

  const abpWeaponResolution = resolveStrikeAbpWeaponAttunement(actor, item, grip, isNatural, isUnarmed);
  const abpSpecialSuppressed = abpWeaponResolution?.specialAbilitiesSuppressed === true;
  const speedWeaponActive = !abpSpecialSuppressed && item.isSpeedWeapon;
  const menacingActive = !abpSpecialSuppressed && item.isMenacing;
  const viciousActive = !abpSpecialSuppressed && item.isVicious;
  const keenActive = !abpSpecialSuppressed && item.keen;
  const brilliantEnergyActive = !abpSpecialSuppressed && item.isBrilliantEnergy;

  const attackEntries: BonusLedgerEntry[] = [];
  const damageEntries: BonusLedgerEntry[] = [];

  // Resolve Flurry of Blows profile across Monk / Unchained Monk / Brawler (L2+) / Sacred Fist Warpriest.
  // Always select the BEST legal Flurry profile across multiclass combinations (never let Monk 1 shadow Brawler 15!),
  // strictly unlock Brawler Flurry at L2 (ACG p. 24), scale extra attacks strictly on class level (not actor:level),
  // and support Feral Combat Training natural weapons in Flurry (UC p. 100).
  const unchainedMonkLvl = getNormalizedClassLevel(actor.classes, "unchained_monk");
  const chainedMonkLvl = getNormalizedClassLevel(actor.classes, "monk");
  const brawlerLvl = getNormalizedClassLevel(actor.classes, "brawler");
  const warpriestLvl = getNormalizedClassLevel(actor.classes, "warpriest");
  const hasSacredFistArchetype =
    getNormalizedClassLevel(actor.classes, "sacred_fist") > 0
    || getNormalizedClassLevel(actor.classes, "warpriest_sacred_fist") > 0
    || hasAnyOption(flags.optionSet, [
      "self:archetype:sacred-fist",
      "archetype:sacred-fist",
      "sacred-fist",
      "class:warpriest:sacred-fist",
    ]);
  const sacredFistLvl = hasSacredFistArchetype
    ? Math.max(
        getNormalizedClassLevel(actor.classes, "sacred_fist"),
        getNormalizedClassLevel(actor.classes, "warpriest_sacred_fist"),
        warpriestLvl,
      )
    : 0;

  const isMonkWeapon = isUnarmed
    || item.properties.has("mnk")
    || item.properties.has("monk")
    || item.weaponGroups.some((g) => g.toLowerCase() === "monk");
  const isCloseWeapon = item.weaponGroups.some((g) => g.toLowerCase() === "close");
  const hasFeralCombatOption = hasAnyOption(flags.optionSet, [
    "self:feat:feral-combat-training",
    "feat:feral-combat-training",
    "feral-combat-training",
  ]);
  const feralCombatEligible = isNatural && (
    (actor.weaponChoices.feralCombatTraining && actor.weaponChoices.feralCombatTraining.length > 0)
      ? choiceMatchesWeapon(actor.weaponChoices.feralCombatTraining, item)
      : hasFeralCombatOption
  );

  interface FlurryCandidate {
    readonly style: "unchained-monk" | "chained-monk" | "brawler" | "sacred-fist" | "generic";
    readonly classLevel: number;
    readonly penalty: number;
    readonly babDelta: number;
    readonly capStrAndPaTo1x: boolean;
    readonly extraAttacks: readonly { readonly offset: number; readonly tag: string }[];
  }

  let flurryStyle: FlurryCandidate["style"] | null = null;
  let flurryAttackPenalty = 0;
  let flurryBabBonusDelta = 0;
  let flurryCapStrAndPaTo1x = false;
  const flurryExtraAttacks: { readonly offset: number; readonly tag: string }[] = [];

  if (flags.flurryOfBlows && !isRangedLike && (!isNatural || feralCombatEligible) && grip !== "offhand") {
    const candidates: FlurryCandidate[] = [];
    const monkWeaponEligible = isMonkWeapon || feralCombatEligible;
    const brawlerWeaponEligible = isMonkWeapon || isCloseWeapon || feralCombatEligible;

    if (unchainedMonkLvl >= 1 && monkWeaponEligible && !actor.wearingArmorOrShield) {
      const extras: { offset: number; tag: string }[] = [{ offset: 0, tag: "Flurry" }];
      if (unchainedMonkLvl >= 11) extras.push({ offset: 0, tag: "Flurry" });
      candidates.push({
        style: "unchained-monk",
        classLevel: unchainedMonkLvl,
        penalty: 0,
        babDelta: 0,
        capStrAndPaTo1x: false,
        extraAttacks: extras,
      });
    }
    if (chainedMonkLvl >= 1 && monkWeaponEligible && !actor.wearingArmorOrShield) {
      const extras: { offset: number; tag: string }[] = [{ offset: 0, tag: "Flurry" }];
      if (chainedMonkLvl >= 8) extras.push({ offset: -5, tag: "Flurry" });
      if (chainedMonkLvl >= 15) extras.push({ offset: -10, tag: "Flurry" });
      candidates.push({
        style: "chained-monk",
        classLevel: chainedMonkLvl,
        penalty: -2,
        babDelta: Math.max(0, chainedMonkLvl - Math.floor(chainedMonkLvl * 0.75)),
        capStrAndPaTo1x: true,
        extraAttacks: extras,
      });
    }
    // ACG p. 24: Brawler's Flurry unlocks strictly at Brawler level 2 (NEVER level 1!).
    if (brawlerLvl >= 2 && brawlerWeaponEligible && !actor.wearingMediumOrHeavyArmorOrShield) {
      const extras: { offset: number; tag: string }[] = [{ offset: 0, tag: "Flurry" }];
      if (brawlerLvl >= 8) extras.push({ offset: -5, tag: "Flurry" });
      if (brawlerLvl >= 15) extras.push({ offset: -10, tag: "Flurry" });
      candidates.push({
        style: "brawler",
        classLevel: brawlerLvl,
        penalty: -2,
        babDelta: 0,
        capStrAndPaTo1x: true,
        extraAttacks: extras,
      });
    }
    // ACG p. 130: Sacred Fist Warpriest gains Flurry of Blows as a Chained Monk using Warpriest level.
    if (sacredFistLvl >= 1 && monkWeaponEligible && !actor.wearingArmorOrShield) {
      const extras: { offset: number; tag: string }[] = [{ offset: 0, tag: "Flurry" }];
      if (sacredFistLvl >= 8) extras.push({ offset: -5, tag: "Flurry" });
      if (sacredFistLvl >= 15) extras.push({ offset: -10, tag: "Flurry" });
      candidates.push({
        style: "sacred-fist",
        classLevel: sacredFistLvl,
        penalty: -2,
        babDelta: Math.max(0, sacredFistLvl - Math.floor(sacredFistLvl * 0.75)),
        capStrAndPaTo1x: true,
        extraAttacks: extras,
      });
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        const aTotalAtks = computeBabIteratives(actor.bab + a.babDelta).length + a.extraAttacks.length;
        const bTotalAtks = computeBabIteratives(actor.bab + b.babDelta).length + b.extraAttacks.length;
        if (bTotalAtks !== aTotalAtks) return bTotalAtks - aTotalAtks;
        const aTopBonus = a.babDelta + a.penalty;
        const bTopBonus = b.babDelta + b.penalty;
        if (bTopBonus !== aTopBonus) return bTopBonus - aTopBonus;
        return b.classLevel - a.classLevel;
      });
      const best = candidates[0]!;
      flurryStyle = best.style;
      flurryAttackPenalty = best.penalty;
      flurryBabBonusDelta = best.babDelta;
      flurryCapStrAndPaTo1x = best.capStrAndPaTo1x;
      flurryExtraAttacks.push(...best.extraAttacks);
    } else if (
      unchainedMonkLvl === 0
      && chainedMonkLvl === 0
      && brawlerLvl === 0
      && sacredFistLvl === 0
      && monkWeaponEligible
      && !actor.wearingArmorOrShield
    ) {
      flurryStyle = "generic";
      flurryExtraAttacks.push({ offset: 0, tag: "Flurry" });
    }
  }
  const effectiveFlurryActive = flurryStyle !== null;
  const effectiveBabForIteratives = actor.bab + flurryBabBonusDelta;

  // 1. Base Attack Bonus
  if (effectiveBabForIteratives !== 0) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: effectiveBabForIteratives,
      bonusType: "untyped",
      sourceTag: "actor:bab",
      sourceLabel: flurryBabBonusDelta > 0 ? "Base Attack Bonus (Flurry)" : "Base Attack Bonus",
    });
  }
  if (flurryAttackPenalty !== 0) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: flurryAttackPenalty,
      bonusType: "penalty",
      sourceTag: "stance:flurry-of-blows:atk",
      sourceLabel: "Flurry of Blows",
    });
  }

  // 2. Size modifier to attack (CRB p. 178)
  const sizeMod = SIZE_ATTACK_MOD[actor.size] ?? 0;
  if (sizeMod !== 0) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: sizeMod,
      bonusType: "size",
      sourceTag: "actor:size",
      sourceLabel: `Size (${actor.size})`,
    });
  }

  // 3. Ability modifier for Attack
  const isScimitarWeapon = item.baseTypes.includes("scimitar") || /\bscimitar\b/i.test(item.name);
  const dervishDanceEligible = flags.dervishDance
    && !isRangedLike
    && grip === "1h"
    && !flags.twfActive
    && !params.hasOffhandWeapon
    && isScimitarWeapon;

  let attackAbility: AbilityKey | null = isRangedLike ? "dex" : "str";
  const atkRepKey = isRangedLike ? "attack:ranged" : "attack:melee";
  const contextAtkRep = statRepRes.byTarget.get(atkRepKey);
  if (item.attackAbilityOverride !== undefined) {
    attackAbility = item.attackAbilityOverride;
  } else if (contextAtkRep) {
    attackAbility = contextAtkRep.effectiveAbility;
  } else if (actor.statReplacements[atkRepKey]) {
    attackAbility = actor.statReplacements[atkRepKey]!;
  } else if (dervishDanceEligible && actor.abilityMods.dex > actor.abilityMods.str) {
    attackAbility = "dex";
  } else if (!isRangedLike && flags.weaponFinesse && (isWeaponFinessable(item) || isNatural || isUnarmed)) {
    if (actor.abilityMods.dex > actor.abilityMods.str) {
      attackAbility = "dex";
    }
  }
  const atkAbilityMod = attackAbility ? (actor.abilityMods[attackAbility] ?? 0) : 0;
  if (attackAbility && atkAbilityMod !== 0) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: atkAbilityMod,
      bonusType: "untyped",
      sourceTag: `ability:${attackAbility}`,
      sourceLabel: attackAbility.toUpperCase(),
      abilitySource: attackAbility,
      abilityDerivation: "untypedAbilityMod",
    });
  }
  if (item.actionBonus !== 0) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: item.actionBonus,
      bonusType: "untyped",
      sourceTag: `action:bonus:${item.id}`,
      sourceLabel: "Action Bonus",
    });
  }

  // 4. Ability modifier for Damage (with exact 1H/2H/Off-hand/Natural/Bow/Fencing Grace/Slashing Grace/Dervish Dance/Agile rules)
  const strMod = actor.abilityMods.str;
  const dexMod = actor.abilityMods.dex;
  let dmgAbility: AbilityKey | null = "str";
  let dmgAbilityValue = 0;
  let dmgAbilityLabel = "STR";

  const dmgRepKey = isRangedLike ? "damage:ranged" : "damage:melee";
  const contextDmgRep = statRepRes.byTarget.get(dmgRepKey);

  if (item.damageAbilityOverride !== undefined) {
    dmgAbility = item.damageAbilityOverride;
    if (dmgAbility) {
      const rawMod = actor.abilityMods[dmgAbility] ?? 0;
      const mult = typeof item.damageAbilityMult === "number" && Number.isFinite(item.damageAbilityMult)
        ? item.damageAbilityMult
        : 1;
      dmgAbilityValue = mult === 0 ? 0 : (rawMod > 0 ? Math.floor(rawMod * mult) : rawMod);
      dmgAbilityLabel = mult === 1 ? dmgAbility.toUpperCase() : `${dmgAbility.toUpperCase()} (${mult}×)`;
    } else {
      dmgAbilityValue = 0;
    }
  } else if (item.isBomb) {
    // APG p. 27: Alchemist Bomb adds INT modifier to base 1d6 damage (multiplied on critical hit).
    dmgAbility = "int";
    dmgAbilityValue = actor.abilityMods.int;
    dmgAbilityLabel = "INT";
  } else if (item.isSplash) {
    // PF1e CRB p. 158: Splash weapons (Acid, Alchemist's Fire) do not add STR to damage.
    dmgAbility = null;
    dmgAbilityValue = 0;
  } else if (contextDmgRep || actor.statReplacements[dmgRepKey]) {
    // PU p. 20 (Finesse Training) & Guided: melee damage StatReplacement applies 1.5x 2H
    // (non-light, non-unarmed, non-1x-capped Flurry) and 0.5x off-hand (unless Double Slice)!
    dmgAbility = contextDmgRep ? contextDmgRep.effectiveAbility : actor.statReplacements[dmgRepKey]!;
    const rawRepMod = contextDmgRep ? contextDmgRep.effectiveMod : (actor.abilityMods[dmgAbility] ?? 0);
    if (!isRangedLike && !isNatural) {
      if (grip === "2h" && item.weaponSubtype !== "light" && !isUnarmed && !flurryCapStrAndPaTo1x) {
        dmgAbilityValue = rawRepMod > 0 ? Math.floor(rawRepMod * 1.5) : rawRepMod;
        dmgAbilityLabel = `${dmgAbility.toUpperCase()} (1.5× 2H)`;
      } else if (grip === "offhand" && !flags.hasDoubleSlice) {
        dmgAbilityValue = rawRepMod > 0 ? Math.floor(rawRepMod * 0.5) : rawRepMod;
        dmgAbilityLabel = `${dmgAbility.toUpperCase()} (0.5× Off-Hand)`;
      } else {
        dmgAbilityValue = rawRepMod;
        dmgAbilityLabel = dmgAbility.toUpperCase();
      }
    } else if (isNatural) {
      if (isEffectiveSecondaryNatural) {
        dmgAbilityValue = rawRepMod > 0 ? Math.floor(rawRepMod * 0.5) : rawRepMod;
        dmgAbilityLabel = `${dmgAbility.toUpperCase()} (0.5× Secondary)`;
      } else if (params.soleNaturalAttack && !flags.mixedNaturalRoutine) {
        dmgAbilityValue = rawRepMod > 0 ? Math.floor(rawRepMod * 1.5) : rawRepMod;
        dmgAbilityLabel = `${dmgAbility.toUpperCase()} (1.5× Sole Natural)`;
      } else {
        dmgAbilityValue = rawRepMod;
        dmgAbilityLabel = dmgAbility.toUpperCase();
      }
    } else {
      dmgAbilityValue = rawRepMod;
      dmgAbilityLabel = dmgAbility.toUpperCase();
    }
  } else if (grip === "ranged") {
    if (item.isCrossbow || item.isFirearm) {
      dmgAbility = null;
      dmgAbilityValue = 0;
    } else if (item.isComposite) {
      dmgAbility = "str";
      dmgAbilityValue = strMod < 0
        ? strMod
        : (item.compositeStrCap !== null ? Math.min(strMod, item.compositeStrCap) : strMod);
      dmgAbilityLabel = item.compositeStrCap !== null ? `STR (Composite +${item.compositeStrCap})` : "STR";
    } else if (isBow) {
      // Non-composite bows apply only Str penalty (CRB p. 143)
      dmgAbility = "str";
      dmgAbilityValue = Math.min(0, strMod);
      dmgAbilityLabel = "STR";
    } else {
      dmgAbility = "str";
      dmgAbilityValue = strMod;
      dmgAbilityLabel = "STR";
    }
  } else if (grip === "thrown") {
    dmgAbility = "str";
    dmgAbilityValue = strMod;
    dmgAbilityLabel = "STR";
  } else if (isNatural) {
    dmgAbility = "str";
    if (isEffectiveSecondaryNatural) {
      dmgAbilityValue = strMod > 0 ? Math.floor(strMod * 0.5) : strMod;
      dmgAbilityLabel = "STR (0.5× Secondary)";
    } else if (params.soleNaturalAttack && !flags.mixedNaturalRoutine) {
      dmgAbilityValue = strMod > 0 ? Math.floor(strMod * 1.5) : strMod;
      dmgAbilityLabel = "STR (1.5× Sole Natural)";
    } else {
      dmgAbilityValue = strMod;
      dmgAbilityLabel = "STR";
    }
  } else {
    // Melee / Unarmed: check Dervish Dance (ISWG p. 286 — legal with Spell Combat!), Fencing Grace, Slashing Grace, and Agile
    // Master Spec v2.5 L3.3: Fencing Grace & Slashing Grace are blocked under TWF OR Spell Combat
    const isPiercing = item.damageTypes.includes("piercing");
    const isSlashing = item.damageTypes.includes("slashing");
    const graceHandsFree = !flags.twfActive && !flags.spellCombat;
    const fencingGraceEligible = flags.fencingGrace
      && grip === "1h"
      && graceHandsFree
      && isPiercing
      && (item.baseTypes.includes("rapier")
        || /\brapier\b/i.test(item.name)
        || choiceMatchesWeapon(actor.weaponChoices.fencingGrace, item));
    const slashingGraceEligible = flags.slashingGrace
      && grip === "1h"
      && graceHandsFree
      && isSlashing
      && (item.weaponSubtype === "light" || item.weaponSubtype === "1h")
      && (!actor.weaponChoices.slashingGrace || choiceMatchesWeapon(actor.weaponChoices.slashingGrace, item));
    const agileEligible = !abpSpecialSuppressed && isWeaponAgile(item) && (isWeaponFinessable(item) || isUnarmed);

    if (dervishDanceEligible || fencingGraceEligible || slashingGraceEligible) {
      dmgAbility = "dex";
      dmgAbilityValue = dexMod;
      dmgAbilityLabel = dervishDanceEligible
        ? "DEX (Dervish Dance)"
        : (fencingGraceEligible ? "DEX (Fencing Grace)" : "DEX (Slashing Grace)");
    } else if (agileEligible && dexMod > strMod) {
      dmgAbility = "dex";
      if (grip === "offhand" && !flags.hasDoubleSlice) {
        dmgAbilityValue = dexMod > 0 ? Math.floor(dexMod * 0.5) : dexMod;
        dmgAbilityLabel = "DEX (0.5× Off-Hand Agile)";
      } else {
        dmgAbilityValue = dexMod;
        dmgAbilityLabel = "DEX (Agile)";
      }
    } else {
      dmgAbility = "str";
      // Light weapons cannot gain 1.5x Str when held two-handed (CRB p. 141);
      // Chained Monk & Brawler Flurry cap Str to 1.0x even on 2H monk weapons (CRB p. 57 / ACG p. 24).
      if (grip === "2h" && item.weaponSubtype !== "light" && !isUnarmed && !flurryCapStrAndPaTo1x) {
        dmgAbilityValue = strMod > 0 ? Math.floor(strMod * 1.5) : strMod;
        dmgAbilityLabel = "STR (1.5× 2H)";
      } else if (grip === "offhand" && !flags.hasDoubleSlice) {
        dmgAbilityValue = strMod > 0 ? Math.floor(strMod * 0.5) : strMod;
        dmgAbilityLabel = "STR (0.5× Off-Hand)";
      } else {
        dmgAbilityValue = strMod;
        dmgAbilityLabel = "STR";
      }
    }
  }

  if (dmgAbility && dmgAbilityValue !== 0) {
    damageEntries.push({
      target: dmgLedgerTarget,
      value: dmgAbilityValue,
      bonusType: "untyped",
      sourceTag: `ability:${dmgAbility}`,
      sourceLabel: dmgAbilityLabel,
      abilitySource: dmgAbility,
      abilityDerivation: "untypedAbilityMod",
    });
  }

  // 5. Weapon Enhancement & Masterwork (enhancement stacks with neither masterwork nor Greater Magic Weapon)
  // Bane (+2 vs matching target) and Furious (+2 while raging) increase effective weapon enhancement (CRB p. 469 / UE p. 141).
  const baneActive = !abpSpecialSuppressed && isBaneMatched(item, flags.optionSet);
  const furiousActive = !abpSpecialSuppressed && item.isFurious && flags.raging;
  const situationalEnhBonus = (baneActive ? 2 : 0) + (furiousActive ? 2 : 0);
  const mercifulActive = !abpSpecialSuppressed
    && item.isMerciful
    && item.mercifulActive !== false
    && !hasAnyOption(flags.optionSet, ["weapon:merciful:off", "attack:merciful:off", "merciful:off"]);
  const baseWeaponEnh = abpWeaponResolution
    ? abpWeaponResolution.effectiveEnhancement
    : item.enh;
  const abpDrivesEnh = Boolean(
    abpWeaponResolution
    && abpWeaponResolution.applies
    && abpWeaponResolution.abpFlatEnhancement > 0
    && abpWeaponResolution.abpFlatEnhancement >= (abpWeaponResolution.itemEnhancementSuppressed ? 0 : item.enh),
  );
  const weaponOwnEffectiveEnh = baseWeaponEnh + situationalEnhBonus;
  const ammoEnh = item.ammo?.enh ?? 0;
  const effectiveEnh = Math.max(weaponOwnEffectiveEnh, ammoEnh);
  const enhLabelParts: string[] = [];
  if (weaponOwnEffectiveEnh >= ammoEnh) {
    if (baseWeaponEnh > 0) enhLabelParts.push(abpDrivesEnh ? `ABP +${baseWeaponEnh}` : `+${baseWeaponEnh}`);
    if (baneActive) enhLabelParts.push("Bane +2");
    if (furiousActive) enhLabelParts.push("Furious +2");
  }
  const enhSourceLabel = weaponOwnEffectiveEnh >= ammoEnh && abpDrivesEnh
    ? (situationalEnhBonus > 0
        ? `ABP Weapon Attunement (+${effectiveEnh}, ${enhLabelParts.join(" + ")})`
        : `ABP Weapon Attunement (+${effectiveEnh})`)
    : (situationalEnhBonus > 0 && weaponOwnEffectiveEnh >= ammoEnh
        ? `Enhancement (+${effectiveEnh}, ${enhLabelParts.join(" + ")})`
        : `Enhancement (+${effectiveEnh})`);

  if (effectiveEnh > 0) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: effectiveEnh,
      bonusType: "enhancement",
      sourceTag: `weapon:enh:${item.id}`,
      sourceLabel: enhSourceLabel,
    });
    if (!item.formulaIncludesEnh) {
      damageEntries.push({
        target: dmgLedgerTarget,
        value: effectiveEnh,
        bonusType: "enhancement",
        sourceTag: `weapon:enh:${item.id}`,
        sourceLabel: enhSourceLabel,
      });
    }
  } else if ((item.masterwork || item.ammo?.masterwork) && !isNatural && !isUnarmed) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: 1,
      bonusType: "enhancement",
      sourceTag: `weapon:masterwork:${item.id}`,
      sourceLabel: "Masterwork",
    });
  }

  // 5b. Alchemical Silver -1 damage penalty (CRB p. 155): piercing/slashing ONLY; never Mithral, bludgeoning, or unloaded projectile launcher.
  const hasSlashingOrPiercing = item.damageTypes.includes("slashing") || item.damageTypes.includes("piercing");
  const activeMaterials = grip === "ranged" || item.ammo
    ? (item.ammo?.material ? [normalizeDamageTrait(item.ammo.material)] : [])
    : item.materials;
  const isMithralWeapon = activeMaterials.includes("mithral");
  const isAlchemicalSilverWeapon = !isMithralWeapon && activeMaterials.includes("alchemicalSilver");
  if (isAlchemicalSilverWeapon && hasSlashingOrPiercing) {
    damageEntries.push({
      target: dmgLedgerTarget,
      value: -1,
      bonusType: "penalty",
      sourceTag: "material:alchemical-silver",
      sourceLabel: "Alchemical Silver",
    });
  }

  // 6. Non-Proficiency & Broken Condition
  if (!item.proficient) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: -4,
      bonusType: "penalty",
      sourceTag: "weapon:non-proficient",
      sourceLabel: "Non-Proficient",
    });
  }
  if (item.broken) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: -2,
      bonusType: "penalty",
      sourceTag: "condition:broken",
      sourceLabel: "Broken Weapon",
    });
    damageEntries.push({
      target: dmgLedgerTarget,
      value: -2,
      bonusType: "penalty",
      sourceTag: "condition:broken",
      sourceLabel: "Broken Weapon",
    });
  }

  // 7. Weapon Choice Feats (lightweight convenience for direct StrikeActorState)
  if (choiceMatchesWeapon(actor.weaponChoices.weaponFocus, item)) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: 1,
      bonusType: "untyped",
      sourceTag: "feat:weapon-focus",
      sourceLabel: "Weapon Focus",
    });
  }
  if (choiceMatchesWeapon(actor.weaponChoices.greaterWeaponFocus, item)) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: 1,
      bonusType: "untyped",
      sourceTag: "feat:greater-weapon-focus",
      sourceLabel: "Greater Weapon Focus",
    });
  }
  if (choiceMatchesWeapon(actor.weaponChoices.weaponSpecialization, item)) {
    damageEntries.push({
      target: dmgLedgerTarget,
      value: 2,
      bonusType: "untyped",
      sourceTag: "feat:weapon-specialization",
      sourceLabel: "Weapon Specialization",
    });
  }
  if (choiceMatchesWeapon(actor.weaponChoices.greaterWeaponSpecialization, item)) {
    damageEntries.push({
      target: dmgLedgerTarget,
      value: 2,
      bonusType: "untyped",
      sourceTag: "feat:greater-weapon-specialization",
      sourceLabel: "Greater Weapon Specialization",
    });
  }

  // 8. Actor-wide flat bonuses & explicit BonusLedger entries
  const actorFlatAtk = isRangedLike ? actor.rangedAttackBonus : actor.meleeAttackBonus;
  const actorFlatDmg = isRangedLike ? actor.rangedDamageBonus : actor.meleeDamageBonus;
  if (actorFlatAtk !== 0) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: actorFlatAtk,
      bonusType: "untyped",
      sourceTag: "actor:attack-bonus",
      sourceLabel: "Combat Modifiers",
    });
  }
  if (actorFlatDmg !== 0) {
    damageEntries.push({
      target: dmgLedgerTarget,
      value: actorFlatDmg,
      bonusType: "untyped",
      sourceTag: "actor:damage-bonus",
      sourceLabel: "Combat Modifiers",
    });
  }

  for (let i = 0; i < actor.bonusEntries.length; i += 1) {
    const entry = actor.bonusEntries[i]!;
    const proj = projectRuleTargetForStrike(entry.target, atkDomainTarget, undefined, isKineticBlast);
    if (proj === "attack") {
      attackEntries.push({ ...entry, target: atkLedgerTarget });
    } else if (proj === "damage") {
      damageEntries.push({ ...entry, target: dmgLedgerTarget });
    }
  }

  // 8b. Subsystems Hub (`flags["pf1-next"].subsystemsHub`) Occult strike synthesis:
  // Kineticist Elemental Overflow (OA p. 11), Occultist Intense Focus (OA p. 54),
  // Medium Spirit Bonus / Penalty (OA pp. 30-35), and Mesmerist Painful Stare (OA p. 42).
  const occultPainfulStareParts: StrikeDamagePart[] = [];
  if (actor.occultHub) {
    const occ = actor.occultHub;
    // Kineticist Elemental Overflow: +min(burn, floor(L/3)) attack, +2*atk damage on kinetic blasts
    const kinLvl = getNormalizedClassLevel(actor.classes, "kineticist");
    const kinBurn = Math.max(0, Math.floor(Number(occ.kineticistCurrentBurn ?? 0)));
    if (kinLvl >= 3 && kinBurn > 0 && isKineticBlast) {
      const overflowAtk = Math.min(kinBurn, Math.floor(kinLvl / 3));
      if (overflowAtk > 0) {
        attackEntries.push({
          target: atkLedgerTarget,
          value: overflowAtk,
          bonusType: "untyped",
          sourceTag: "class:kineticist:elemental-overflow:atk",
          sourceLabel: "Elemental Overflow",
        });
        damageEntries.push({
          target: dmgLedgerTarget,
          value: overflowAtk * 2,
          bonusType: "untyped",
          sourceTag: "class:kineticist:elemental-overflow:dmg",
          sourceLabel: "Elemental Overflow",
        });
      }
    }

    // Occultist Resonant Powers (OA p. 47 / p. 54 Intense Focus on spell/kinetic damage)
    const occLvl = getNormalizedClassLevel(actor.classes, "occultist");
    if (occLvl >= 1 && occ.occultistAllocations) {
      const allocations = OCCULTIST_IMPLEMENT_SCHOOLS
        .map((school) => ({
          school,
          points: Math.max(0, Math.floor(Number(occ.occultistAllocations?.[school] ?? 0))),
        }))
        .filter((a) => a.points > 0);
      if (allocations.length > 0) {
        const focusRes = allocateOccultistFocus({
          occultistLevel: occLvl,
          intMod: actor.abilityMods.int,
          bonusFocus: occ.occultistBonusFocus ?? 0,
          allocations,
        });
        if (focusRes.legal) {
          const evoPower = focusRes.resonantPowers.find((p) => p.school === "evocation");
          if (evoPower && evoPower.resonantBonus > 0 && (isRayOrSpellTouch || isKineticBlast)) {
            damageEntries.push({
              target: dmgLedgerTarget,
              value: evoPower.resonantBonus,
              bonusType: "untyped",
              sourceTag: "class:occultist:intense-focus",
              sourceLabel: "Intense Focus",
            });
          }
        }
      }
    }

    // Medium Spirit Bonus / Penalty (OA pp. 30-35)
    const medLvl = getNormalizedClassLevel(actor.classes, "medium");
    if (medLvl >= 1 && occ.mediumSpirit) {
      const medRes = evaluateMediumSpirit({
        mediumLevel: medLvl,
        spirit: occ.mediumSpirit,
        currentInfluence: occ.mediumCurrentInfluence,
        afterTabooBanishment: occ.mediumAfterTabooBanishment,
      });
      if (medRes.legal && medRes.spirit) {
        if (medRes.spirit === "champion" && !isRayOrSpellTouch) {
          if (medRes.spiritBonus > 0) {
            attackEntries.push({
              target: atkLedgerTarget,
              value: medRes.spiritBonus,
              bonusType: "untyped",
              sourceTag: "class:medium:champion:spirit-bonus:atk",
              sourceLabel: "Champion Spirit Bonus",
            });
            damageEntries.push({
              target: dmgLedgerTarget,
              value: medRes.spiritBonus,
              bonusType: "untyped",
              sourceTag: "class:medium:champion:spirit-bonus:dmg",
              sourceLabel: "Champion Spirit Bonus",
            });
          }
          // OA p. 32: Champion Seance Boon grants +2 to non-spell damage rolls.
          damageEntries.push({
            target: dmgLedgerTarget,
            value: 2,
            bonusType: "untyped",
            sourceTag: "class:medium:champion:seance-boon",
            sourceLabel: "Champion Seance Boon",
          });
        }
        if (medRes.spiritPenaltyActive && medRes.spiritPenalty < 0 && !isRayOrSpellTouch) {
          if (medRes.spiritPenaltyTargets.includes("non_spell_attack_rolls")) {
            attackEntries.push({
              target: atkLedgerTarget,
              value: medRes.spiritPenalty,
              bonusType: "penalty",
              sourceTag: "class:medium:spirit-penalty:atk",
              sourceLabel: "Medium Spirit Penalty",
            });
          }
          if (medRes.spiritPenaltyTargets.includes("non_spell_damage_rolls")) {
            damageEntries.push({
              target: dmgLedgerTarget,
              value: medRes.spiritPenalty,
              bonusType: "penalty",
              sourceTag: "class:medium:spirit-penalty:dmg",
              sourceLabel: "Medium Spirit Penalty",
            });
          }
        }
      }
    }

    // Mesmerist Painful Stare precision rider (OA p. 42)
    const mesLvl = getNormalizedClassLevel(actor.classes, "mesmerist");
    if (mesLvl >= 1 && occ.mesmeristTargetStaredAt && !occ.mesmeristAlreadyTriggeredThisRound) {
      const stareRes = evaluateMesmeristStare({
        mesmeristLevel: mesLvl,
        targetStaredAt: true,
        triggerSource: occ.mesmeristTriggerSource ?? "mesmerist",
        alreadyTriggeredThisRound: false,
      });
      if (stareRes.painfulStareAllowed && (stareRes.flatBonusDamage > 0 || stareRes.bonusDamageDiceCount > 0)) {
        const diceStr = stareRes.bonusDamageDiceCount > 0 ? `${stareRes.bonusDamageDiceCount}d${stareRes.bonusDamageDieSides}` : "";
        const formula = diceStr && stareRes.flatBonusDamage > 0
          ? `${diceStr}+${stareRes.flatBonusDamage}`
          : (diceStr || String(stareRes.flatBonusDamage));
        occultPainfulStareParts.push({
          formula,
          dice: diceStr,
          flat: stareRes.flatBonusDamage,
          damageTypes: ["precision"],
          category: "precision",
          multiplyOnCrit: false,
          label: "Painful Stare",
        });
      }
    }
  }

  // 9. Stage 5 Pipeline & Item FlatModifier Rules
  let bypassAllDrFromRules = false;
  let smitingDrBypassFromRules = false;
  let inquisitorBaneEnhFromRules = 0;
  for (let i = 0; i < flatEnvelopes.length; i += 1) {
    const env = flatEnvelopes[i]!;
    const evaluated = evaluateFlatModifier(env.rule, strikeContext, rollData, {
      rulesetVariant: actor.rulesetVariant,
      defaultSourceTag: env.sourceTag,
      defaultSourceLabel: env.sourceLabel,
    });
    for (let j = 0; j < evaluated.length; j += 1) {
      const ev = evaluated[j]!;
      const normTarget = ev.target.trim().toLowerCase();
      if (normTarget === "attack-bypass-dr-all" && ev.value > 0) {
        bypassAllDrFromRules = true;
        continue;
      }
      if (normTarget === "attack-dr-bypass-smiting" && ev.value > 0) {
        smitingDrBypassFromRules = true;
        continue;
      }
      if (normTarget === "weapon-effective-enh-bane" && ev.value > 0) {
        inquisitorBaneEnhFromRules = Math.max(inquisitorBaneEnhFromRules, Math.floor(ev.value));
        continue;
      }
      const proj = projectRuleTargetForStrike(ev.target, atkDomainTarget, undefined, isKineticBlast);
      if (proj === "attack") {
        attackEntries.push({
          target: atkLedgerTarget,
          value: ev.value,
          bonusType: ev.bonusType,
          sourceTag: ev.sourceTag,
          sourceLabel: ev.sourceLabel,
          abilitySource: ev.abilitySource ?? null,
          abilityDerivation: ev.abilityDerivation,
        });
      } else if (proj === "damage") {
        damageEntries.push({
          target: dmgLedgerTarget,
          value: ev.value,
          bonusType: ev.bonusType,
          sourceTag: ev.sourceTag,
          sourceLabel: ev.sourceLabel,
          abilitySource: ev.abilitySource ?? null,
          abilityDerivation: ev.abilityDerivation,
        });
      }
    }
  }

  // PF1e APG p. 40 / CRB p. 469 (Inquisitor Bane): raises weapon's effective enhancement bonus by +2
  // for attack, damage, AND DR bypass thresholds (+1 -> +3 cold iron/silver, +3 -> +5 alignment),
  // without double-stacking if the weapon ALREADY has matching Bane!
  const appliedInquisitorBaneEnh = !baneActive && inquisitorBaneEnhFromRules > 0
    ? inquisitorBaneEnhFromRules
    : 0;
  const totalSituationalEnhBonus = situationalEnhBonus + appliedInquisitorBaneEnh;

  // PF1e UM p. 10 (Arcane Pool), ACG p. 60 (Warpriest Sacred Weapon), CRB p. 63 (Paladin Divine Bond):
  // class weapon enhancement abilities stack with a weapon's permanent enhancement bonus up to +5,
  // without stacking with external spell enhancement buffs (Magic Weapon / GMW).
  const classifyWeaponEnhStacker = (rawTag: string): "Arcane Pool" | "Sacred Weapon" | "Divine Bond" | null => {
    const tag = rawTag.trim().toLowerCase();
    if (tag.startsWith("class:magus:arcane-pool") || tag.includes("arcane-pool")) return "Arcane Pool";
    if (tag.startsWith("class:warpriest:sacred-weapon") || tag.includes("sacred-weapon")) return "Sacred Weapon";
    if (tag.startsWith("class:paladin:divine-bond") || tag.includes("divine-bond")) return "Divine Bond";
    return null;
  };
  const isWeaponEnhStackerTag = (tag: string): boolean => classifyWeaponEnhStacker(tag) !== null;

  let stackerAtk = 0;
  let stackerDmg = 0;
  let stackerLabel: "Arcane Pool" | "Sacred Weapon" | "Divine Bond" = "Arcane Pool";
  for (const entry of attackEntries) {
    const kind = entry.bonusType === "enhancement" ? classifyWeaponEnhStacker(entry.sourceTag) : null;
    if (kind && entry.value > stackerAtk) {
      stackerAtk = entry.value;
      stackerLabel = kind;
    }
  }
  for (const entry of damageEntries) {
    const kind = entry.bonusType === "enhancement" ? classifyWeaponEnhStacker(entry.sourceTag) : null;
    if (kind && entry.value > stackerDmg) {
      stackerDmg = entry.value;
      stackerLabel = kind;
    }
  }
  const weaponStackerBonus = Math.min(stackerAtk, stackerDmg);
  const poolWithWeapon = Math.min(5, baseWeaponEnh + weaponStackerBonus) + totalSituationalEnhBonus;
  const stackedWeaponEnh = weaponStackerBonus > 0
    ? Math.max(effectiveEnh + appliedInquisitorBaneEnh, poolWithWeapon)
    : Math.max(effectiveEnh, baseWeaponEnh + totalSituationalEnhBonus);
  const weaponTierEnh = weaponStackerBonus > 0
    ? Math.max(baseWeaponEnh + totalSituationalEnhBonus, poolWithWeapon)
    : baseWeaponEnh + totalSituationalEnhBonus;
  if (weaponStackerBonus > 0 || appliedInquisitorBaneEnh > 0) {
    const ownEnhTag = `weapon:enh:${item.id}`;
    const ownMwTag = `weapon:masterwork:${item.id}`;
    const replaceWithStackedEnh = (list: BonusLedgerEntry[], target: string, isDamageList: boolean): void => {
      for (let idx = list.length - 1; idx >= 0; idx -= 1) {
        const tag = list[idx]!.sourceTag;
        if (isWeaponEnhStackerTag(tag) || tag === ownEnhTag || tag === ownMwTag) {
          list.splice(idx, 1);
        }
      }
      const baseWithPool = Math.min(5, baseWeaponEnh + weaponStackerBonus);
      const appliedPool = Math.max(0, Math.min(weaponStackerBonus, baseWithPool - baseWeaponEnh));
      // Prevent `formulaIncludesEnh` double-counting: when item's damage formula ALREADY includes `item.enh`,
      // emit only the incremental enhancement bonus above `item.enh` into `damageEntries`!
      const valueToEmit = isDamageList && item.formulaIncludesEnh
        ? Math.max(0, stackedWeaponEnh - item.enh)
        : stackedWeaponEnh;
      if (valueToEmit <= 0) return;

      const parts: string[] = [];
      if (baseWeaponEnh > 0 && !(isDamageList && item.formulaIncludesEnh)) {
        parts.push(abpDrivesEnh ? `ABP Weapon Attunement (+${baseWeaponEnh})` : `Enhancement (+${baseWeaponEnh})`);
      }
      if (appliedPool > 0) parts.push(`${stackerLabel} (+${appliedPool})`);
      if (baneActive || appliedInquisitorBaneEnh > 0) parts.push("Bane (+2)");
      if (furiousActive) parts.push("Furious (+2)");
      list.push({
        target,
        value: valueToEmit,
        bonusType: "enhancement",
        sourceTag: ownEnhTag,
        sourceLabel: parts.length > 0
          ? (weaponStackerBonus > 0 && appliedPool < weaponStackerBonus
              ? `${parts.join(" + ")} (capped at +${baseWithPool})`
              : parts.join(" + "))
          : `Enhancement (+${valueToEmit})`,
      });
    };
    replaceWithStackedEnh(attackEntries, atkLedgerTarget, false);
    replaceWithStackedEnh(damageEntries, dmgLedgerTarget, true);
  }

  // 10. Combat Stances & Situational Roll Options (deduplicated by canonical stance family so Rule Elements NEVER double-stack!)
  const existingAtkTags = new Set<string>(attackEntries.map((e) => e.sourceTag.trim().toLowerCase()));
  const existingDmgTags = new Set<string>(damageEntries.map((e) => e.sourceTag.trim().toLowerCase()));
  const hasTagFamily = (tags: ReadonlySet<string>, familyKeys: readonly string[]): boolean => {
    for (const tag of tags) {
      for (const fam of familyKeys) {
        if (tag === fam || tag.includes(`:${fam}`) || tag.startsWith(`${fam}:`)) {
          return true;
        }
      }
    }
    return false;
  };
  const addAtkIfAbsent = (entry: BonusLedgerEntry, familyKeys?: readonly string[]): void => {
    const key = entry.sourceTag.trim().toLowerCase();
    if (existingAtkTags.has(key)) return;
    if (familyKeys && hasTagFamily(existingAtkTags, familyKeys)) return;
    attackEntries.push(entry);
    existingAtkTags.add(key);
  };
  const addDmgIfAbsent = (entry: BonusLedgerEntry, familyKeys?: readonly string[]): void => {
    const key = entry.sourceTag.trim().toLowerCase();
    if (existingDmgTags.has(key)) return;
    if (familyKeys && hasTagFamily(existingDmgTags, familyKeys)) return;
    damageEntries.push(entry);
    existingDmgTags.add(key);
  };

  const babStep = 1 + Math.floor(Math.max(0, actor.bab) / 4);

  // Power Attack / Risky Strike (melee, natural, unarmed; CRB p. 131 requires BAB >= 1 and blocks touch attacks)
  if (!isRangedLike && !isTouchStrike && actor.bab >= 1 && (flags.powerAttack || flags.riskyStrike)) {
    const isRisky = flags.riskyStrike && !flags.powerAttack;
    const label = isRisky ? "Risky Strike" : "Power Attack";
    const fam = isRisky ? ["risky-strike"] : ["power-attack"];
    const atkTag = isRisky ? "stance:risky-strike:atk" : "stance:power-attack:atk";
    const dmgTag = isRisky ? "stance:risky-strike:dmg" : "stance:power-attack:dmg";
    const paPenalty = -babStep;
    const basePaDmg = 2 * babStep;

    const isTwoHandedScale = !flurryCapStrAndPaTo1x && (
      (grip === "2h" && item.weaponSubtype !== "light" && !isUnarmed)
      || (isNatural && params.soleNaturalAttack && !flags.mixedNaturalRoutine)
    );
    const isOffhandScale = grip === "offhand" || isEffectiveSecondaryNatural;

    let paDamage = basePaDmg;
    if (isTwoHandedScale) {
      paDamage = Math.floor(basePaDmg * 1.5);
    } else if (isOffhandScale) {
      paDamage = Math.floor(basePaDmg * 0.5);
    }

    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: paPenalty,
      bonusType: "penalty",
      sourceTag: atkTag,
      sourceLabel: label,
    }, fam);
    addDmgIfAbsent({
      target: dmgLedgerTarget,
      value: paDamage,
      bonusType: "untyped",
      sourceTag: dmgTag,
      sourceLabel: isTwoHandedScale ? `${label} (2H)` : (isOffhandScale ? `${label} (0.5×)` : label),
    }, fam);
  } else if (
    !isRangedLike
    && !isTouchStrike
    && actor.bab >= 1
    && flags.piranhaStrike
    && (item.weaponSubtype === "light" || isUnarmed || isNatural)
  ) {
    const psPenalty = -babStep;
    const basePsDmg = 2 * babStep;
    const isSecondaryOrOffhand = grip === "offhand" || isEffectiveSecondaryNatural;
    const psDamage = isSecondaryOrOffhand ? Math.floor(basePsDmg * 0.5) : basePsDmg;
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: psPenalty,
      bonusType: "penalty",
      sourceTag: "stance:piranha-strike:atk",
      sourceLabel: "Piranha Strike",
    }, ["piranha-strike"]);
    addDmgIfAbsent({
      target: dmgLedgerTarget,
      value: psDamage,
      bonusType: "untyped",
      sourceTag: "stance:piranha-strike:dmg",
      sourceLabel: isSecondaryOrOffhand ? "Piranha Strike (0.5×)" : "Piranha Strike",
    }, ["piranha-strike"]);
  }

  // Deadly Aim / EitR Ranged Risky Strike (ranged / thrown / firearm touch; blocked on rays & splash weapons — CRB p. 121)
  if (isRangedLike && actor.bab >= 1 && flags.deadlyAim && !isRayOrSpellTouch && !item.isSplash) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -babStep,
      bonusType: "penalty",
      sourceTag: "stance:deadly-aim:atk",
      sourceLabel: "Deadly Aim",
    }, ["deadly-aim"]);
    addDmgIfAbsent({
      target: dmgLedgerTarget,
      value: 2 * babStep,
      bonusType: "untyped",
      sourceTag: "stance:deadly-aim:dmg",
      sourceLabel: "Deadly Aim",
    }, ["deadly-aim"]);
  } else if (
    isRangedLike
    && actor.bab >= 1
    && flags.riskyStrike
    && actor.rulesetVariant === "eitr_2021"
    && !isRayOrSpellTouch
    && !item.isSplash
  ) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -babStep,
      bonusType: "penalty",
      sourceTag: "stance:risky-strike:atk",
      sourceLabel: "Risky Strike",
    }, ["risky-strike"]);
    addDmgIfAbsent({
      target: dmgLedgerTarget,
      value: 2 * babStep,
      bonusType: "untyped",
      sourceTag: "stance:risky-strike:dmg",
      sourceLabel: "Risky Strike",
    }, ["risky-strike"]);
  }

  // Point-Blank Shot (ranged / thrown within 30 ft)
  if (isRangedLike && flags.pointBlankShot) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: 1,
      bonusType: "untyped",
      sourceTag: "feat:point-blank-shot",
      sourceLabel: "Point-Blank Shot",
    }, ["point-blank-shot"]);
    addDmgIfAbsent({
      target: dmgLedgerTarget,
      value: 1,
      bonusType: "untyped",
      sourceTag: "feat:point-blank-shot",
      sourceLabel: "Point-Blank Shot",
    }, ["point-blank-shot"]);
  }

  // Haste (+1 attack bonus on all weapon/natural attacks; same-source deduplicated with spell:haste)
  if (flags.haste) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: 1,
      bonusType: "untyped",
      sourceTag: "spell:haste",
      sourceLabel: "Haste",
    }, ["haste"]);
  }

  // Rapid Shot (-2 to all ranged attacks in full attack + 1 extra top-BAB arrow; blocked on rays/spell touch)
  if (isRangedLike && !isRayOrSpellTouch && flags.rapidShot) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -2,
      bonusType: "penalty",
      sourceTag: "stance:rapid-shot:atk",
      sourceLabel: "Rapid Shot",
    }, ["rapid-shot"]);
  }

  // Flanking (+2 melee), Menacing (+2 additional while flanking -> +4 total), Charge (+2 melee), High Ground (+1 melee)
  // Unified canonical `tactical:*` sourceTags shared with `alt-tactical-bridge.mjs` and `action-resolver.ts`.
  if (!isRangedLike && flags.flanking) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: 2,
      bonusType: "untyped",
      sourceTag: "tactical:flanking",
      sourceLabel: "Flanking",
    }, ["flanking"]);
    if (menacingActive) {
      addAtkIfAbsent({
        target: atkLedgerTarget,
        value: 2,
        bonusType: "untyped",
        sourceTag: "weapon:menacing",
        sourceLabel: "Menacing (Flanking)",
      }, ["menacing"]);
    }
  }
  if (!isRangedLike && flags.charge) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: 2,
      bonusType: "untyped",
      sourceTag: "tactical:charge",
      sourceLabel: "Charge",
    }, ["charge"]);
  }
  if (!isRangedLike && flags.highGround) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: 1,
      bonusType: "untyped",
      sourceTag: "tactical:higher-ground",
      sourceLabel: "Higher Ground",
    }, ["high-ground", "higher-ground"]);
  }

  // Fighting Defensively (-4 attack) / Combat Expertise (-step attack) / EitR Defensive Stance (-step melee attack)
  if (flags.fightingDefensively) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -4,
      bonusType: "penalty",
      sourceTag: "stance:fighting-defensively:atk",
      sourceLabel: "Fighting Defensively",
    }, ["fighting-defensively"]);
  }
  if (flags.combatExpertisePenalty > 0) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -flags.combatExpertisePenalty,
      bonusType: "penalty",
      sourceTag: "stance:combat-expertise:atk",
      sourceLabel: "Combat Expertise",
    }, ["combat-expertise"]);
  } else if (flags.defensiveStancePenalty > 0 && !isRangedLike) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -flags.defensiveStancePenalty,
      bonusType: "penalty",
      sourceTag: "stance:defensive-stance:atk",
      sourceLabel: "Defensive Stance",
    }, ["defensive-stance"]);
  }

  // Magus Spell Combat (-2 attack penalty; requires a free off-hand — Master Spec v2.5 L3.3)
  const spellCombatFreeHandOk = !isRangedLike && !isNatural && grip !== "2h" && !params.hasOffhandWeapon;
  if (flags.spellCombat && spellCombatFreeHandOk) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -2,
      bonusType: "penalty",
      sourceTag: "stance:spell-combat:atk",
      sourceLabel: "Spell Combat",
    }, ["spell-combat"]);
  }

  // Natural Attack Secondary Penalty (-5, or -2 with Multiattack; CRB p. 182 / Bestiary p. 315)
  if (isEffectiveSecondaryNatural) {
    const secPenalty = flags.multiattack ? -2 : -5;
    attackEntries.push({
      target: atkLedgerTarget,
      value: secPenalty,
      bonusType: "penalty",
      sourceTag: "natural:secondary",
      sourceLabel: flags.multiattack ? "Secondary Natural (Multiattack)" : "Secondary Natural",
    });
  }

  // Two-Weapon Fighting Penalties (CRB p. 202 Table 8-6; applies to 1H/offhand melee AND thrown weapons/bombs, never 2H/bows/natural)
  const isThrownTwfEligible = grip === "thrown" && !isBow && !item.isCrossbow && !item.isFirearm;
  const twfAppliesToThisStrike = flags.twfActive && ((!isRangedLike && !isNatural && grip !== "2h") || isThrownTwfEligible);
  let thrownOffhandLight = true;
  if (twfAppliesToThisStrike) {
    const offLight = isThrownTwfEligible
      ? (flags.offhandLightOverride ?? (item.isSplash || isWeaponLightForOffhand(item)))
      : (grip === "offhand"
          ? (flags.offhandLightOverride ?? isWeaponLightForOffhand(item))
          : params.offhandIsLight);
    if (isThrownTwfEligible) {
      thrownOffhandLight = offLight;
    }

    let twfPenalty: number;
    if (flags.hasTwfFeat) {
      twfPenalty = offLight ? -2 : -4;
    } else if (grip === "offhand") {
      twfPenalty = offLight ? -8 : -10;
    } else {
      twfPenalty = offLight ? -4 : -6;
    }

    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: twfPenalty,
      bonusType: "penalty",
      sourceTag: "stance:twf:atk",
      sourceLabel: grip === "offhand"
        ? (offLight ? "Two-Weapon Fighting (Off-Hand Light)" : "Two-Weapon Fighting (Off-Hand)")
        : (offLight ? "Two-Weapon Fighting (Light Off-Hand)" : "Two-Weapon Fighting"),
    }, ["twf", "two-weapon-fighting"]);
  }

  // Resolve Attack & Damage via pure algebraic BonusLedger!
  const atkResolution = resolveBonusLedger(atkLedgerTarget, attackEntries);
  const dmgResolution = resolveBonusLedger(dmgLedgerTarget, damageEntries);

  const topAttackBonus = atkResolution.total;
  const flatDamageTotal = dmgResolution.total;

  // 11. Build Exact Attack Chips & Iterative Progression
  const chips: StrikeAttackChip[] = [];
  const manyshotActiveOnFirst = isBow && flags.manyshot;

  if (isNatural && !(effectiveFlurryActive && feralCombatEligible)) {
    // Natural attacks NEVER receive BAB iteratives (CRB p. 182), unless used via Feral Combat Training in Flurry.
    const kind: StrikeAttackChipKind = isEffectiveSecondaryNatural ? "natural-secondary" : "natural-primary";
    for (let n = 0; n < item.naturalCount; n += 1) {
      chips.push({
        index: chips.length,
        bonus: topAttackBonus,
        formattedBonus: formatSignedBonus(topAttackBonus),
        kind,
        ...(isEffectiveSecondaryNatural ? { tag: "2nd" } : {}),
        projectiles: 1,
      });
    }
    // Formal Proof Parity (`CombatRules.lean:77-80` & `z3_legality_prover.py:7450`):
    // Haste grants at most 1 extra attack on PRIMARY natural attacks ONLY — NEVER on secondary natural attacks!
    if (!isEffectiveSecondaryNatural && (flags.haste || speedWeaponActive) && params.grantHasteExtraAttack !== false) {
      chips.push({
        index: chips.length,
        bonus: topAttackBonus,
        formattedBonus: formatSignedBonus(topAttackBonus),
        kind: "haste",
        tag: flags.haste ? "Haste" : "Speed",
        projectiles: 1,
      });
    }
  } else if (grip === "offhand") {
    // Off-hand iteratives are forbidden during Flurry of Blows (CRB p. 57 / Paizo Flurry FAQ).
    if (!flags.flurryOfBlows) {
      // Off-hand iteratives:
      // - 1PP: TWF (1), ITWF (+1 at -5), GTWF (+1 at -10)
      // - EitR 2021 (ElephantInTheRoom.lean:241, Master Spec v2.5 L3.3): requires BOTH TWF and GTWF
      //   for 2 (BAB 6..10) or 3 (BAB >= 11) off-hand attacks; TWF alone grants 1 off-hand attack.
      const eitrOffhandCount = actor.rulesetVariant === "eitr_2021"
        ? getEitrGtwfOffhandAttacks(actor.bab, flags.hasTwfFeat, flags.hasGtwfFeat)
        : 0;
      const grantSecondOffhand = actor.rulesetVariant === "eitr_2021"
        ? eitrOffhandCount >= 2
        : flags.hasItwfFeat;
      const grantThirdOffhand = actor.rulesetVariant === "eitr_2021"
        ? eitrOffhandCount >= 3
        : flags.hasGtwfFeat;

      chips.push({
        index: 0,
        bonus: topAttackBonus,
        formattedBonus: formatSignedBonus(topAttackBonus),
        kind: "offhand",
        tag: "OH",
        projectiles: 1,
      });
      if (grantSecondOffhand) {
        chips.push({
          index: 1,
          bonus: topAttackBonus - 5,
          formattedBonus: formatSignedBonus(topAttackBonus - 5),
          kind: "offhand",
          tag: "ITWF",
          projectiles: 1,
        });
      }
      if (grantThirdOffhand) {
        chips.push({
          index: 2,
          bonus: topAttackBonus - 10,
          formattedBonus: formatSignedBonus(topAttackBonus - 10),
          kind: "offhand",
          tag: "GTWF",
          projectiles: 1,
        });
      }
      const grantOffhandExtraAttack = (flags.haste && !params.hasPrimaryWeapon)
        || (speedWeaponActive && !flags.haste && !params.primaryHasSpeed);
      if (grantOffhandExtraAttack) {
        chips.splice(1, 0, {
          index: 1,
          bonus: topAttackBonus,
          formattedBonus: formatSignedBonus(topAttackBonus),
          kind: "haste",
          tag: flags.haste ? "Haste" : "Speed",
          projectiles: 1,
        });
        // Re-index sequentially
        for (let c = 0; c < chips.length; c += 1) {
          chips[c] = { ...chips[c]!, index: c };
        }
      }
    }
  } else {
    // Standard manufactured / ranged / unarmed BAB iterative progression (+6/+11/+16)
    const babOffsets = computeBabIteratives(effectiveBabForIteratives);
    // Furious Focus (APG p. 161): first 2H Power Attack / Risky Strike swing ignores the attack penalty!
    const furiousFocusFirstSwingBonus =
      !isRangedLike
      && !isTouchStrike
      && actor.bab >= 1
      && flags.furiousFocus
      && (flags.powerAttack || flags.riskyStrike)
      && grip === "2h"
      && item.weaponSubtype !== "light"
      && !isUnarmed
        ? babStep
        : 0;
    const firstChipBonus = topAttackBonus + furiousFocusFirstSwingBonus;
    chips.push({
      index: 0,
      bonus: firstChipBonus,
      formattedBonus: formatSignedBonus(firstChipBonus),
      kind: manyshotActiveOnFirst ? "manyshot" : "primary",
      ...(manyshotActiveOnFirst ? { tag: "2×", manyshot: true } : {}),
      projectiles: manyshotActiveOnFirst ? 2 : 1,
    });

    if (isRangedLike && !isRayOrSpellTouch && flags.rapidShot) {
      chips.push({
        index: chips.length,
        bonus: topAttackBonus,
        formattedBonus: formatSignedBonus(topAttackBonus),
        kind: "rapid-shot",
        tag: "Rapid",
        projectiles: 1,
      });
    }

    // Thrown TWF / ITWF / GTWF off-hand throws (CRB Table 8-6 + EitR GTWF progression)
    if (isThrownTwfEligible && flags.twfActive) {
      const eitrThrownOffhandCount = actor.rulesetVariant === "eitr_2021"
        ? getEitrGtwfOffhandAttacks(actor.bab, flags.hasTwfFeat, flags.hasGtwfFeat)
        : 0;
      const grantSecondThrownOffhand = actor.rulesetVariant === "eitr_2021"
        ? eitrThrownOffhandCount >= 2
        : flags.hasItwfFeat;
      const grantThirdThrownOffhand = actor.rulesetVariant === "eitr_2021"
        ? eitrThrownOffhandCount >= 3
        : flags.hasGtwfFeat;
      // Untrained TWF imposes -4/-8 (light) or -6/-10 (1H), i.e., an extra -4 on off-hand throws!
      const untrainedOffhandDelta = flags.hasTwfFeat ? 0 : (thrownOffhandLight ? -4 : -4);
      const thrownOffhandTopBonus = topAttackBonus + untrainedOffhandDelta;
      // Off-hand thrown weapons apply 0.5x positive Str unless Double Slice is owned (CRB p. 113)
      const thrownOffhandStrDelta = !item.isSplash && !flags.hasDoubleSlice && strMod > 0
        ? Math.floor(strMod * 0.5) - strMod
        : 0;

      chips.push({
        index: chips.length,
        bonus: thrownOffhandTopBonus,
        formattedBonus: formatSignedBonus(thrownOffhandTopBonus),
        kind: "offhand",
        tag: "TWF",
        projectiles: 1,
        ...(thrownOffhandStrDelta !== 0 ? { damageDelta: thrownOffhandStrDelta } : {}),
      });
      if (grantSecondThrownOffhand) {
        chips.push({
          index: chips.length,
          bonus: thrownOffhandTopBonus - 5,
          formattedBonus: formatSignedBonus(thrownOffhandTopBonus - 5),
          kind: "offhand",
          tag: "ITWF",
          projectiles: 1,
          ...(thrownOffhandStrDelta !== 0 ? { damageDelta: thrownOffhandStrDelta } : {}),
        });
      }
      if (grantThirdThrownOffhand) {
        chips.push({
          index: chips.length,
          bonus: thrownOffhandTopBonus - 10,
          formattedBonus: formatSignedBonus(thrownOffhandTopBonus - 10),
          kind: "offhand",
          tag: "GTWF",
          projectiles: 1,
          ...(thrownOffhandStrDelta !== 0 ? { damageDelta: thrownOffhandStrDelta } : {}),
        });
      }
    }

    // Flurry of Blows (Unchained Monk L1/L11+, Chained Monk L1/L8/L15, Brawler L2/L8/L15)
    if (effectiveFlurryActive) {
      for (let f = 0; f < flurryExtraAttacks.length; f += 1) {
        const extra = flurryExtraAttacks[f]!;
        const flurryBonus = topAttackBonus + extra.offset;
        chips.push({
          index: chips.length,
          bonus: flurryBonus,
          formattedBonus: formatSignedBonus(flurryBonus),
          kind: extra.offset === 0 ? "primary" : "offhand",
          tag: extra.tag,
          projectiles: 1,
        });
      }
    }

    // Haste and Speed never stack: grant at most 1 bonus attack at highest BAB
    if ((flags.haste || speedWeaponActive) && params.grantHasteExtraAttack !== false) {
      chips.push({
        index: chips.length,
        bonus: topAttackBonus,
        formattedBonus: formatSignedBonus(topAttackBonus),
        kind: "haste",
        tag: flags.haste ? "Haste" : "Speed",
        projectiles: 1,
      });
    }

    for (let i = 1; i < babOffsets.length; i += 1) {
      const bonus = topAttackBonus + babOffsets[i]!;
      chips.push({
        index: chips.length,
        bonus,
        formattedBonus: formatSignedBonus(bonus),
        kind: "iterative",
        projectiles: 1,
      });
    }
  }

  const iterativeBonuses = chips.map((c) => c.bonus);
  const effectiveFirstAttackTotal = chips[0]?.bonus ?? topAttackBonus;
  const furiousFocusAppliedDelta = effectiveFirstAttackTotal - topAttackBonus;
  const displayAttackModifiers: readonly ResolvedModifier[] = furiousFocusAppliedDelta > 0
    ? [
      ...atkResolution.winningModifiers,
      {
        id: undefined,
        target: atkLedgerTarget,
        originalTarget: atkLedgerTarget,
        rawValue: furiousFocusAppliedDelta,
        effectiveValue: furiousFocusAppliedDelta,
        bonusType: "untyped",
        sourceTag: "feat:furious-focus",
        canonicalSourceTag: "feat:furious-focus",
        sourceLabel: "Furious Focus (1st Attack)",
        abilitySource: null,
        abilityDerivation: "none",
        isStatReplacement: false,
        replacesAbility: null,
      },
    ]
    : atkResolution.winningModifiers;

  // 12. Damage Dice Evaluation (Paizo May 2015 Size FAQ `scaleDamageDieBySize`, max 1 actual + 1 effective,
  // Gargantuan/Colossal Strong Jaw doubling, overrideBaseDie, kinetic-blast-damage, and elemental/precision dice)
  const baseDmgDiceRes = evaluateDamageDice(damageDiceRules, strikeContext, rollData, {
    rulesetVariant: actor.rulesetVariant,
    selectorFilter: isRangedLike ? "ranged-damage" : "melee-damage",
    polymorphActive: Boolean(actor.activePolymorph),
  });
  const kineticDiceRes = isKineticBlast
    ? evaluateDamageDice(damageDiceRules, strikeContext, rollData, {
        rulesetVariant: actor.rulesetVariant,
        selectorFilter: "kinetic-blast-damage",
        polymorphActive: Boolean(actor.activePolymorph),
      })
    : null;
  const dmgDiceRes = kineticDiceRes
    ? {
        ...baseDmgDiceRes,
        overrideBaseDie: kineticDiceRes.overrideBaseDie ?? baseDmgDiceRes.overrideBaseDie,
        extraDice: [
          ...baseDmgDiceRes.extraDice,
          ...kineticDiceRes.extraDice.filter(
            (kd) => !baseDmgDiceRes.extraDice.some(
              (bd) => bd.sourceLabel === kd.sourceLabel && bd.formula === kd.formula && bd.damageType === kd.damageType,
            ),
          ),
        ],
      }
    : baseDmgDiceRes;

  const rawBaseDie = dmgDiceRes.overrideBaseDie ?? item.damageDice;
  const initialWeaponSize: SizeKey = item.size ?? actor.size;
  const hasStrongJawEffect =
    hasAnyOption(flags.optionSet, ["spell:strong-jaw", "self:buff:strong-jaw", "self:spell:strong-jaw"])
    || damageDiceRules.some(
      (r) =>
        !r.ignored
        && r.sizeStepDelta?.kind === "effective"
        && /strong[\s_-]?jaw/i.test(`${r.sourceTag ?? ""} ${r.label ?? ""}`),
    );
  const SIZE_ORDER_FOR_DIE: readonly SizeKey[] = ["fine", "dim", "tiny", "sm", "med", "lg", "huge", "grg", "col"];
  let effectiveBaseDie = rawBaseDie;
  if (dmgDiceRes.actualSizeSteps !== 0 || dmgDiceRes.effectiveSizeSteps !== 0) {
    let workingSize = initialWeaponSize;
    if (dmgDiceRes.actualSizeSteps !== 0) {
      effectiveBaseDie = scaleDamageDieBySize(effectiveBaseDie, workingSize, dmgDiceRes.actualSizeSteps);
      const idx = SIZE_ORDER_FOR_DIE.indexOf(workingSize);
      const nextIdx = Math.max(0, Math.min(SIZE_ORDER_FOR_DIE.length - 1, (idx === -1 ? 4 : idx) + Math.trunc(dmgDiceRes.actualSizeSteps)));
      workingSize = SIZE_ORDER_FOR_DIE[nextIdx]!;
    }
    if (dmgDiceRes.effectiveSizeSteps !== 0) {
      effectiveBaseDie = scaleDamageDieBySize(effectiveBaseDie, workingSize, dmgDiceRes.effectiveSizeSteps, {
        isStrongJaw: hasStrongJawEffect,
      });
    }
  }

  let baseDamageFormula = formatDamagePartFormula(effectiveBaseDie, flatDamageTotal);
  const damageParts: StrikeDamagePart[] = [];
  if (item.isBomb) {
    // APG p. 27: Alchemist Bomb splits base 1d6 + Int (multiplied on critical hit)
    // from bonus (ceil(lvl/2) - 1)d6 (NOT multiplied on critical hit).
    const bombDieMatch = /^(\d+)d(\d+)/i.exec(effectiveBaseDie.trim());
    const bombDiceCount = bombDieMatch ? Math.max(1, Number.parseInt(bombDieMatch[1]!, 10)) : 1;
    const bombDieSides = bombDieMatch ? bombDieMatch[2]! : "6";
    const bombBaseDie = `1d${bombDieSides}`;
    baseDamageFormula = formatDamagePartFormula(bombBaseDie, flatDamageTotal);
    damageParts.push({
      formula: baseDamageFormula,
      dice: bombBaseDie,
      flat: flatDamageTotal,
      damageTypes: item.damageTypes,
      category: "energy",
      multiplyOnCrit: true,
      label: item.name,
    });
    if (bombDiceCount > 1) {
      const bonusFormula = `${bombDiceCount - 1}d${bombDieSides}`;
      damageParts.push({
        formula: bonusFormula,
        dice: bonusFormula,
        flat: 0,
        damageTypes: item.damageTypes,
        category: "elemental",
        multiplyOnCrit: false,
        label: "Bomb Bonus Dice",
      });
    }
  } else {
    damageParts.push({
      formula: baseDamageFormula,
      dice: effectiveBaseDie,
      flat: flatDamageTotal,
      damageTypes: item.damageTypes,
      category: "weapon-base",
      multiplyOnCrit: true,
      ...(mercifulActive ? { nonlethal: true } : {}),
      label: item.name,
    });
  }

  // Weapon special qualities (Flaming/Frost/Shock/Corrosive/Burst/Holy/Bane/Vicious/Merciful) unless already present in extraDamageParts
  const seenQualityLabels = new Set<string>(item.extraDamageParts.map((p) => (p.label ?? "").toLowerCase()));
  for (let i = 0; i < item.extraDamageParts.length; i += 1) {
    const extra = item.extraDamageParts[i]!;
    const normDt = normalizeDamageTrait(extra.damageType);
    const extraTypes = [
      normDt,
      ...(extra.secondaryDamageTypes ?? [])
        .map(normalizeDamageTrait)
        .filter((t) => t.length > 0 && t !== normDt),
    ];
    damageParts.push({
      formula: extra.formula,
      dice: extra.formula,
      flat: 0,
      damageTypes: extraTypes,
      category: extra.category ?? "elemental",
      multiplyOnCrit: extra.multiplyOnCrit ?? false,
      label: extra.label ?? normDt,
    });
  }

  if (!abpSpecialSuppressed) {
    for (let i = 0; i < item.specialQualities.length; i += 1) {
      const qual = normalizeQualityKey(item.specialQualities[i]!);
      const burstSpec = BURST_QUALITY_DICE[qual];
      if (burstSpec) {
        const baseKey = burstSpec.baseLabel.toLowerCase();
        if (!seenQualityLabels.has(baseKey)) {
          damageParts.push({
            formula: burstSpec.baseFormula,
            dice: burstSpec.baseFormula,
            flat: 0,
            damageTypes: [burstSpec.damageType],
            category: "elemental",
            multiplyOnCrit: false,
            label: burstSpec.baseLabel,
          });
          seenQualityLabels.add(baseKey);
        }
        const burstKey = burstSpec.burstLabel.toLowerCase();
        if (!seenQualityLabels.has(burstKey)) {
          damageParts.push({
            formula: burstSpec.burstFormula,
            dice: burstSpec.burstFormula,
            flat: 0,
            damageTypes: [burstSpec.damageType],
            category: "crit-burst",
            multiplyOnCrit: false,
            scaleWithCritMultiplier: true,
            label: burstSpec.burstLabel,
          });
          seenQualityLabels.add(burstKey);
        }
        continue;
      }
      const spec = ELEMENTAL_QUALITY_DICE[qual];
      if (spec && !seenQualityLabels.has(spec.label.toLowerCase())) {
        damageParts.push({
          formula: spec.formula,
          dice: spec.formula,
          flat: 0,
          damageTypes: [spec.damageType],
          category: "elemental",
          multiplyOnCrit: false,
          label: spec.label,
        });
        seenQualityLabels.add(spec.label.toLowerCase());
        continue;
      }
      const alignSpec = ALIGNMENT_QUALITY_DICE[qual];
      if (alignSpec && !seenQualityLabels.has(alignSpec.label.toLowerCase())) {
        // CRB p. 469: Holy/Unholy/Axiomatic/Anarchic deal +2d6 ONLY vs opposing alignment!
        // Zero-leak safe: if target alignment is known in rollOptions and does NOT match, omit;
        // otherwise emit with Stage-5 predicate `{ or: [target:alignment:<req>, { not: target:alignment:known }] }`.
        let targetAlignmentKnown = flags.optionSet.has("target:alignment:known");
        if (!targetAlignmentKnown) {
          for (const opt of flags.optionSet) {
            if (opt.toLowerCase().startsWith("target:alignment:")) {
              targetAlignmentKnown = true;
              break;
            }
          }
        }
        const reqOpt = `target:alignment:${alignSpec.requiredTargetAlignment}`;
        const matchesTargetAlign = !targetAlignmentKnown || flags.optionSet.has(reqOpt);
        if (matchesTargetAlign) {
          damageParts.push({
            formula: alignSpec.formula,
            dice: alignSpec.formula,
            flat: 0,
            damageTypes: [alignSpec.damageType],
            category: "elemental",
            multiplyOnCrit: false,
            predicate: [{ or: [reqOpt, { not: "target:alignment:known" }] }],
            label: alignSpec.label,
          });
          seenQualityLabels.add(alignSpec.label.toLowerCase());
        }
      }
    }
  }

  // Bane (+2d6 untyped when matched), Vicious (+2d6 untyped + 1d6 self backlash), Merciful (+1d6 nonlethal when active)
  if (baneActive && !seenQualityLabels.has("bane")) {
    damageParts.push({
      formula: "2d6",
      dice: "2d6",
      flat: 0,
      damageTypes: ["untyped"],
      category: "elemental",
      multiplyOnCrit: false,
      label: "Bane",
    });
    seenQualityLabels.add("bane");
  }
  if (viciousActive && !seenQualityLabels.has("vicious")) {
    damageParts.push({
      formula: "2d6",
      dice: "2d6",
      flat: 0,
      damageTypes: ["untyped"],
      category: "elemental",
      multiplyOnCrit: false,
      label: "Vicious",
    });
    seenQualityLabels.add("vicious");
  }
  if (mercifulActive && !seenQualityLabels.has("merciful")) {
    damageParts.push({
      formula: "1d6",
      dice: "1d6",
      flat: 0,
      damageTypes: ["nonlethal"],
      category: "elemental",
      multiplyOnCrit: false,
      nonlethal: true,
      label: "Merciful",
    });
    seenQualityLabels.add("merciful");
  }

  // CRB p. 136 & Paizo Vital Strike FAQ: strictly gated on standard attack action (NEVER full attacks
  // or charges — unless EitR 2021 + Savage Charge on Charge/Spring Attack), takes MAX tier only
  // (Vital/Improved/Greater never stack), and multiplies weapon dice terms ONLY (never flat bonuses).
  const isStandardAttackAction = flags.optionSet.has("action:standard-attack")
    && !flags.optionSet.has("action:full-attack")
    && !flags.optionSet.has("action:charge");
  const hasSavageChargeFeat = hasAnyOption(flags.optionSet, ["self:feat:savage-charge", "feat:savage-charge"]);
  const eitrSavageChargeOk = actor.rulesetVariant === "eitr_2021"
    && hasSavageChargeFeat
    && (flags.optionSet.has("action:charge") || flags.optionSet.has("action:spring-attack"))
    && !flags.optionSet.has("action:full-attack");
  const vitalStrikeActionAllowed = isStandardAttackAction || eitrSavageChargeOk;

  let maxVitalStrikeRolls = 0;
  let maxVitalStrikeLabel = "Vital Strike";

  for (let i = 0; i < dmgDiceRes.extraDice.length; i += 1) {
    const extra = dmgDiceRes.extraDice[i]!;
    if (extra.category === "vital-strike") {
      const extraRolls = Math.max(1, Math.floor(extra.diceNumber || 1));
      if (extraRolls > maxVitalStrikeRolls) {
        maxVitalStrikeRolls = extraRolls;
        maxVitalStrikeLabel = extra.sourceLabel;
      }
      continue;
    }
    damageParts.push({
      formula: extra.formula,
      dice: extra.formula,
      flat: 0,
      damageTypes: [normalizeDamageTrait(extra.damageType)],
      category: extra.category,
      multiplyOnCrit: extra.multiplyOnCrit,
      label: extra.sourceLabel,
    });
  }

  if (flags.vitalStrikeTier > maxVitalStrikeRolls) {
    maxVitalStrikeRolls = flags.vitalStrikeTier;
    maxVitalStrikeLabel = flags.vitalStrikeTier === 3
      ? "Greater Vital Strike"
      : (flags.vitalStrikeTier === 2 ? "Improved Vital Strike" : "Vital Strike");
  }

  if (vitalStrikeActionAllowed && maxVitalStrikeRolls > 0) {
    // Parse ONLY weapon dice terms (`\d+d\d+`), ignoring flat constants (e.g. `1d8+2` -> `1d8` * tier).
    const diceTerms = [...effectiveBaseDie.trim().matchAll(/(\d+)d(\d+)/gi)];
    if (diceTerms.length > 0) {
      const vsFormula = diceTerms
        .map((m) => `${Number.parseInt(m[1]!, 10) * maxVitalStrikeRolls}d${m[2]!}`)
        .join("+");
      damageParts.push({
        formula: vsFormula,
        dice: vsFormula,
        flat: 0,
        damageTypes: item.damageTypes,
        category: "vital-strike",
        multiplyOnCrit: false,
        label: maxVitalStrikeLabel,
      });
    }
  }

  for (let i = 0; i < occultPainfulStareParts.length; i += 1) {
    damageParts.push(occultPainfulStareParts[i]!);
  }

  // 13. Critical Spec Evaluation (Keen + Improved Critical never double-stack; Keen requires P or S per CRB p. 469;
  // broken weapons clamp threat/mult to 20/x2 while preserving confirmBonus & onCritConditions per CRB p. 566!)
  const localCritRules: CriticalSpecRule[] = [...critSpecRules];
  const keenEligible = item.damageTypes.includes("piercing") || item.damageTypes.includes("slashing");
  if (keenActive && keenEligible) {
    localCritRules.push({
      key: "CriticalSpec",
      selector: "weapon-attack",
      threatExpansionSource: "keen",
      threatRangeMultiplier: 2,
      label: "Keen",
      sourceTag: `weapon:keen:${item.id}`,
    });
  }
  if (choiceMatchesWeapon(actor.weaponChoices.improvedCritical, item)) {
    localCritRules.push({
      key: "CriticalSpec",
      selector: "weapon-attack",
      threatExpansionSource: "improved-critical",
      threatRangeMultiplier: 2,
      label: "Improved Critical",
      sourceTag: "feat:improved-critical",
    });
  }

  const rawCritRes = evaluateCriticalSpec(
    localCritRules,
    item.critRange,
    item.critMultiplier,
    strikeContext,
    rollData,
    {
      rulesetVariant: actor.rulesetVariant,
      selectorFilter: isRangedLike ? "ranged-attack" : "melee-attack",
    },
  );
  const critRes = item.broken
    ? {
      ...rawCritRes,
      effectiveThreatMin: 20,
      effectiveMultiplier: 2,
      shadowedThreatExpansions: [] as readonly { source: string; shadowedBy: string }[],
    }
    : rawCritRes;

  // Canonical damageFormula & concise damageSummary ("2d6+18 S")
  const formulaSegments: string[] = [baseDamageFormula];
  const summarySegments: string[] = [`${baseDamageFormula} ${formatDamageTypeShort(item.damageTypes)}`];
  for (let i = 1; i < damageParts.length; i += 1) {
    const part = damageParts[i]!;
    const dtLabel = formatDamageTypeShort(part.damageTypes);
    if (part.category === "crit-burst") {
      const burstDieMatch = /^(\d+)d(\d+)$/i.exec(part.formula.trim());
      const burstMultCount = Math.min(3, Math.max(1, critRes.effectiveMultiplier - 1));
      const scaledLabel = burstDieMatch
        ? `${Number.parseInt(burstDieMatch[1]!, 10) * burstMultCount}d${burstDieMatch[2]!}`
        : part.formula;
      formulaSegments.push(`${part.formula}[${part.damageTypes[0] ?? "untyped"},crit]`);
      summarySegments.push(`${scaledLabel} ${dtLabel} (crit)`);
    } else {
      formulaSegments.push(`${part.formula}[${part.damageTypes[0] ?? "untyped"}]`);
      summarySegments.push(`${part.formula} ${dtLabel}`);
    }
  }
  const damageFormula = formulaSegments.join(" + ");
  const damageSummary = summarySegments.join(" + ");

  // 14. DR Bypass Traits & Strike Trait Tags
  const isMasterworkWeapon = Boolean(item.masterwork && !isNatural && !isUnarmed);
  const isMasterworkAny = Boolean((item.masterwork || item.ammo?.masterwork) && !isNatural && !isUnarmed);
  const ownEnhTag = `weapon:enh:${item.id}`;
  const ownMwTag = `weapon:masterwork:${item.id}`;
  const externalEnhAttack = attackEntries.reduce(
    (max, entry) => (
      entry.bonusType === "enhancement"
      && entry.value > max
      && entry.sourceTag !== ownEnhTag
      && entry.sourceTag !== ownMwTag
        ? entry.value
        : max
    ),
    0,
  );
  const externalEnhDamage = damageEntries.reduce(
    (max, entry) => (
      entry.bonusType === "enhancement"
      && entry.value > max
      && entry.sourceTag !== ownEnhTag
        ? entry.value
        : max
    ),
    0,
  );
  // PF1e CRB p. 309 (Magic Weapon / Greater Magic Weapon): attack+damage spell enhancement buffs
  // grant magical DR/magic bypass & hit Incorporeal targets, without granting +3/+4/+5 material tiers.
  // Magus Arcane Pool stacks with permanent weapon enhancement up to +5 (`weaponTierEnh`) above.
  const externalMagicEnh = Math.min(externalEnhAttack, externalEnhDamage);
  const isExternallyMagical = externalMagicEnh >= 1;
  // Monk Ki Pool unarmed DR bypass:
  // - Unchained Monk (PU p. 16): magic at L3, cold iron + silver at L7, lawful at L10, adamantine at L16.
  // - Chained Monk (CRB p. 59): magic at L4, cold iron + silver at L7, lawful at L10, adamantine at L16.
  const chainedMonkKiLvl = getNormalizedClassLevel(actor.classes, "monk");
  const unchainedMonkKiLvl = getNormalizedClassLevel(actor.classes, "unchained_monk");
  const monkKiLvl = Math.max(chainedMonkKiLvl, unchainedMonkKiLvl);
  const kiMagicMinLvl = unchainedMonkKiLvl >= 3 ? 3 : 4;
  const kiRemainingValue = Math.max(
    actor.kiPoolRemaining ?? 0,
    Number(strikeContext.values.get("pool:ki:remaining") ?? 0),
  );
  const kiPoolActive = isUnarmed && monkKiLvl >= kiMagicMinLvl && (
    hasAnyOption(flags.optionSet, ["self:feature:ki-pool-active", "self:mode:ki-pool", "ki-pool:active"])
    || kiRemainingValue >= 1
  );
  const kiExtraQualities: string[] = [];
  const kiExtraAlignments: string[] = [];
  if (kiPoolActive) {
    kiExtraQualities.push("magic");
    if (monkKiLvl >= 7) kiExtraQualities.push("coldIron", "alchemicalSilver");
    if (monkKiLvl >= 10) kiExtraAlignments.push("lawful");
    if (monkKiLvl >= 16) kiExtraQualities.push("adamantine");
  }

  // Inquisitor Smiting Judgment DR bypass (APG p. 39: magic L1, alignment L6, adamantine L10)
  const inqSmitingLvl = getNormalizedClassLevel(actor.classes, "inquisitor");
  const smitingActive = smitingDrBypassFromRules || hasAnyOption(flags.optionSet, ["self:mode:judgment:smiting"]);
  const smitingExtraQualities: string[] = [];
  const smitingExtraAlignments: string[] = [];
  if (smitingActive) {
    smitingExtraQualities.push("magic");
    if (inqSmitingLvl >= 6) {
      for (const alignSub of actor.attackerAlignmentSubtypes) {
        smitingExtraAlignments.push(alignSub);
      }
    }
    if (inqSmitingLvl >= 10) smitingExtraQualities.push("adamantine");
  }

  const extraClassBypassQualities = [...kiExtraQualities, ...smitingExtraQualities];
  const extraClassBypassAlignments = [...kiExtraAlignments, ...smitingExtraAlignments];
  const effectiveItemSpecialQualities = abpSpecialSuppressed
    ? item.specialQualities.filter((q) => !isWeaponSpecialAbilityQuality(q))
    : item.specialQualities;
  const baseWeaponBypassSpec: StrikeWeaponBypassSpec = {
    damageTypes: item.damageTypes,
    enh: weaponTierEnh,
    bakedAttackEnh: Math.max(stackedWeaponEnh, isMasterworkAny ? 1 : 0, externalEnhAttack),
    bakedDamageEnh: Math.max(stackedWeaponEnh, externalEnhDamage),
    externalEnhAttack,
    externalEnhDamage,
    masterwork: isMasterworkWeapon,
    materials: item.materials,
    alignments: extraClassBypassAlignments.length > 0
      ? [...item.alignments, ...extraClassBypassAlignments]
      : item.alignments,
    specialQualities: extraClassBypassQualities.length > 0
      ? [...effectiveItemSpecialQualities, ...extraClassBypassQualities]
      : effectiveItemSpecialQualities,
    isNaturalAttack: isNatural,
    attackerDrTraits: actor.attackerDrTraits,
    attackerAlignmentSubtypes: actor.attackerAlignmentSubtypes,
    isMagical: weaponTierEnh >= 1 || isExternallyMagical || kiPoolActive || smitingActive,
    ...(grip === "ranged" ? { isProjectileLauncher: true } : {}),
    ...(brilliantEnergyActive
      ? { ignoresArmorAndShieldAC: true, cannotHarmConstructsOrUndead: true }
      : {}),
  };
  const { drBypassTraits: rawDrBypassTraits, isActualAdamantine } = collectDrBypassTraits({
    ...baseWeaponBypassSpec,
    ammo: item.ammo,
    isMagical: weaponTierEnh >= 1 || (item.ammo?.enh ?? 0) >= 1 || isExternallyMagical || kiPoolActive || smitingActive,
  });
  const drBypassTraits = bypassAllDrFromRules
    ? [...new Set([...rawDrBypassTraits, "bypass-all-dr"])].sort()
    : rawDrBypassTraits;
  const weaponBypassSpec: StrikeWeaponBypassSpec = {
    ...baseWeaponBypassSpec,
    ...(isActualAdamantine ? { ignoresHardnessBelow: 20 } : {}),
  };

  const traits = new Set<string>(drBypassTraits);
  if (item.isReachWeapon) traits.add("reach");
  if (item.isSplash) traits.add("splash");
  if (isWeaponFinessable(item) || dervishDanceEligible) traits.add("finesse");
  if (isRangedLike && flags.clusteredShots) traits.add("clustered-shots");
  if (manyshotActiveOnFirst) traits.add("manyshot");
  if (mercifulActive) traits.add("nonlethal");
  if (brilliantEnergyActive) traits.add("brilliant-energy");
  if (isUnarmed) {
    traits.add("unarmed");
    if (!actor.improvedUnarmedStrike) traits.add("nonlethal");
  }
  if (isNatural) {
    traits.add("natural");
    traits.add(isEffectiveSecondaryNatural ? "secondary" : "primary");
  }
  if (item.isFirearm) {
    traits.add(item.firearmEra === "advanced" ? "touch-five-increments" : "touch-first-increment");
    if (item.isScatter) traits.add("scatter");
  }

  // Build structured Firearm & Splash specs for ActionResolver execution
  let firearmSpec: FirearmStrikeSpec | null = null;
  if (item.isFirearm && item.firearmEra) {
    const baseMisfire = item.misfireRange ?? (item.firearmEra === "early" && item.weaponSubtype === "2h" ? 2 : 1);
    const effectiveMisfire = baseMisfire + (item.broken ? 4 : 0) + (item.alchemicalCartridge ? 1 : 0);
    const hasRapidReload = hasAnyOption(flags.optionSet, ["self:feat:rapid-reload", "feat:rapid-reload"]);
    const hasMusketMaster = hasAnyOption(flags.optionSet, ["self:archetype:musket-master", "self:feature:fast-musket"]);
    const effectiveReloadAction = computeFirearmEffectiveReloadAction({
      firearmEra: item.firearmEra,
      isTwoHanded: item.weaponSubtype === "2h" || /\b(?:musket|rifle|blunderbuss|shotgun)\b/i.test(item.name),
      hasRapidReload,
      hasMusketMaster,
      alchemicalCartridge: item.alchemicalCartridge,
      hasFreeHand: !params.hasOffhandWeapon,
      explicitReloadAction: item.reloadAction,
    });
    firearmSpec = {
      era: item.firearmEra,
      baseMisfire,
      effectiveMisfire,
      broken: item.broken,
      alchemicalCartridge: item.alchemicalCartridge,
      isScatter: item.isScatter,
      scatterConeFt: item.scatterConeFt,
      capacity: item.capacity,
      effectiveReloadAction,
    };
  }

  let splashSpec: SplashWeaponSpec | null = item.splashSpec;
  if (!splashSpec && item.isBomb) {
    const alchLvl = Math.max(1, getNormalizedClassLevel(actor.classes, "alchemist") || actor.level);
    const saveDc = 10 + Math.floor(alchLvl / 2) + actor.abilityMods.int;
    splashSpec = {
      splashDamage: Math.max(1, 1 + Math.max(0, flatDamageTotal)),
      splashDamageType: item.damageTypes[0] ?? "fire",
      saveDcFormula: "10 + floor(@classes.alchemist.level / 2) + @abilities.int.mod",
      saveDc,
      radiusFt: 5,
    };
  } else if (!splashSpec && item.isSplash) {
    splashSpec = {
      splashDamage: 1,
      splashDamageType: item.damageTypes[0] ?? "acid",
      radiusFt: 5,
    };
  }

  const effectiveCleaveMode: "cleave" | "great-cleave" | null =
    !isRangedLike && isStandardAttackAction && flags.cleaveMode ? flags.cleaveMode : null;

  // 15. Ammo State
  const ammo: StrikeAmmoState | null = item.ammo
    ? {
      ...(item.ammo.itemId !== undefined ? { itemId: item.ammo.itemId } : {}),
      name: item.ammo.name ?? item.ammo.type ?? "Ammo",
      remaining: Math.max(0, Math.floor(item.ammo.remaining)),
      capacity: item.ammo.capacity ?? null,
      perShot: Math.max(1, Math.floor(item.ammo.perShot ?? 1)),
      ...(item.ammo.abundant ? { abundant: true } : {}),
      ...(item.ammo.reloadAction !== undefined ? { reloadAction: item.ammo.reloadAction } : {}),
    }
    : null;

  // 16. Combined Shadowed Diagnostics
  const shadowed: ShadowedModifierDiagnostic[] = [
    ...atkResolution.shadowedModifiers,
    ...dmgResolution.shadowedModifiers,
  ];

  const reachFt = isRangedLike
    ? null
    : (item.isReachWeapon ? actor.reachWeaponFt : actor.reachFt);
  const minReachFt = isRangedLike
    ? null
    : (item.isReachWeapon ? Math.min(actor.reachWeaponFt, actor.reachFt + 5) : 0);

  const resolvedImg = item.img?.trim() || (isUnarmed ? DEFAULT_UNARMED_STRIKE_IMG : undefined);

  return {
    id: `strike:${item.id}`,
    label: item.name,
    sourceItemId: item.id,
    sourceType,
    category,
    ...(resolvedImg !== undefined ? { img: resolvedImg } : {}),
    grip,
    iterativeBonuses,
    attacks: chips,
    damageFormula,
    damageSummary,
    damageParts,
    critRange: formatCritRange(critRes.effectiveThreatMin),
    critMultiplier: critRes.effectiveMultiplier,
    critSummary: formatCritSummary(critRes.effectiveThreatMin, critRes.effectiveMultiplier),
    critThreatMin: critRes.effectiveThreatMin,
    critConfirmBonus: critRes.confirmBonus,
    availableGrips,
    ammo,
    traits: [...traits].sort(),
    drBypassTraits,
    ...(bypassAllDrFromRules ? { ignoresDR: true } : {}),
    isActualAdamantine,
    ...(isActualAdamantine ? { ignoresHardnessBelow: 20 } : {}),
    ...(viciousActive ? { selfBacklashFormula: "1d6" } : {}),
    ...(mercifulActive ? { nonlethal: true } : {}),
    ...(speedWeaponActive ? { hasSpeedWeapon: true } : {}),
    ...(brilliantEnergyActive
      ? { ignoresArmorAndShieldAC: true, cannotHarmConstructsOrUndead: true }
      : {}),
    weaponBypassSpec,
    proficient: item.proficient,
    broken: item.broken,
    isTouch: isTouchStrike,
    isFirearm: item.isFirearm,
    firearmEra: item.firearmEra,
    isRayOrSpellTouch,
    ...(item.isSplash ? { isSplash: true } : {}),
    ...(splashSpec ? { splashSpec } : {}),
    ...(firearmSpec ? { firearmSpec } : {}),
    ...(effectiveCleaveMode ? { cleaveMode: effectiveCleaveMode } : {}),
    ...(actor.attackerAlignmentSubtypes.length > 0
      ? { attackerAlignmentSubtypes: actor.attackerAlignmentSubtypes }
      : {}),
    ...(isNatural ? { isNaturalPrimary: !isEffectiveSecondaryNatural } : {}),
    manyshotFirstStrike: manyshotActiveOnFirst,
    clusteredShots: isRangedLike && flags.clusteredShots,
    rangeIncrementFt: isRangedLike ? item.rangeIncrementFt : null,
    reachFt,
    minReachFt,
    ...(item.onHitConditions.length > 0 ? { onHitConditions: item.onHitConditions } : {}),
    ...(critRes.onCritConditions.length > 0 ? { onCritConditions: critRes.onCritConditions } : {}),
    shadowed,
    breakdown: {
      attackTotal: effectiveFirstAttackTotal,
      attackModifiers: displayAttackModifiers,
      damageTotal: flatDamageTotal,
      damageModifiers: dmgResolution.winningModifiers,
      shadowed,
      shadowedThreatExpansions: critRes.shadowedThreatExpansions,
    },
  };
}

function synthesizeManeuverStrike(params: {
  readonly maneuverId: CombatManeuverId;
  readonly actor: NormalizedActorContext;
  readonly flags: ResolvedRollFlags;
  readonly primaryMeleeWeapon: NormalizedStrikeItem | null;
}): UnifiedStrikeViewModel {
  const { maneuverId, actor, flags, primaryMeleeWeapon } = params;
  const label = MANEUVER_LABELS[maneuverId];

  const strikeTags = [
    "attack:melee",
    "attack:maneuver",
    `maneuver:${maneuverId}`,
    `cmb:${maneuverId}`,
  ];
  const strikeContext = buildStrikeRollContext(actor, flags, strikeTags);
  const rollData = buildStrikeRollData(actor);
  const { flatEnvelopes, statRepRules } = collectPipelineAndItemRules(actor, []);
  const statRepRes = evaluateStatReplacements(
    statRepRules,
    actor.abilityMods,
    strikeContext,
    actor.rulesetVariant,
  );

  const entries: BonusLedgerEntry[] = [];

  if (actor.bab !== 0) {
    entries.push({
      target: "cmb",
      value: actor.bab,
      bonusType: "untyped",
      sourceTag: "actor:bab",
      sourceLabel: "Base Attack Bonus",
    });
  }

  const sizeSpecialMod = SIZE_SPECIAL_MOD[actor.size] ?? 0;
  if (sizeSpecialMod !== 0) {
    entries.push({
      target: "cmb",
      value: sizeSpecialMod,
      bonusType: "size",
      sourceTag: "actor:size-special",
      sourceLabel: `Size (${actor.size})`,
    });
  }

  // CMB Ability: Tiny/Dim/Fine ALWAYS use Dex (CRB p. 198); otherwise Str by default,
  // or Dex with Agile Maneuvers / EitR Agile Combatant / Paizo 1PP FAQ Weapon Finesse on weapon maneuvers!
  const isTinyOrSmaller = actor.size === "fine" || actor.size === "dim" || actor.size === "tiny";
  const hasWeaponFinesse =
    flags.weaponFinesse
    || actor.rulesetVariant === "eitr_2021"
    || strikeContext.options.has("self:feat:weapon-finesse")
    || strikeContext.options.has("feat:weapon-finesse");
  const weaponFinesseManeuver =
    hasWeaponFinesse
    && WEAPON_BASED_MANEUVERS.has(maneuverId)
    && primaryMeleeWeapon !== null
    && isWeaponFinessable(primaryMeleeWeapon);
  const hasAgileCombatant =
    actor.rulesetVariant === "eitr_2021"
    && (strikeContext.options.has("self:feat:agile-combatant") || strikeContext.options.has("feat:agile-combatant"));

  // Collect owned feat slugs from rollOptions for unified 12-maneuver resolver (Improved/Greater/Deft/Powerful/Unarmed/Fury's Fall)
  const ownedManeuverFeats = new Set<string>();
  for (const opt of strikeContext.options) {
    const low = opt.trim().toLowerCase();
    if (low.startsWith("self:feat:")) ownedManeuverFeats.add(low.slice("self:feat:".length));
    else if (low.startsWith("feat:")) ownedManeuverFeats.add(low.slice("feat:".length));
  }
  if (flags.agileManeuvers) ownedManeuverFeats.add("agile-maneuvers");
  if (hasWeaponFinesse) ownedManeuverFeats.add("weapon-finesse");

  // Extract explicit weapon maneuver traits using kebab-case CombatManeuverId keys (fixing camelCase mismatch!)
  const extractWeaponManeuverTraits = (wep: NormalizedStrikeItem | null): CombatManeuverId[] => {
    if (!wep) return [];
    const aliasPairs: ReadonlyArray<readonly [CombatManeuverId, readonly string[]]> = [
      ["trip", ["trp", "trip"]],
      ["disarm", ["dis", "disarm"]],
      ["sunder", ["snd", "sunder"]],
      ["grapple", ["grp", "grapple"]],
      ["reposition", ["rep", "reposition"]],
      ["bull-rush", ["bull-rush", "bullrush"]],
      ["drag", ["drag"]],
      ["dirty-trick", ["dirty-trick", "dirtytrick"]],
      ["steal", ["steal"]],
      ["overrun", ["overrun"]],
    ];
    const matched: CombatManeuverId[] = [];
    for (const [mid, keys] of aliasPairs) {
      if (
        keys.some((k) => wep.properties.has(k) || wep.specialQualities.some((q) => q.trim().toLowerCase() === k))
      ) {
        matched.push(mid);
      }
    }
    return matched;
  };
  const weaponTraitsList = extractWeaponManeuverTraits(primaryMeleeWeapon);
  const hasExplicitManeuverTrait = weaponTraitsList.includes(maneuverId);

  // Resolve authoritative maneuver ruleset metadata via unified 12-maneuver resolver
  const unifiedManeuver = resolveCombatManeuver({
    maneuver: maneuverId,
    rulesetVariant: actor.rulesetVariant,
    bab: actor.bab,
    strMod: actor.abilityMods.str ?? 0,
    dexMod: actor.abilityMods.dex ?? 0,
    sizeMod: sizeSpecialMod,
    actorSize: actor.size,
    ownedFeats: ownedManeuverFeats,
    weaponUsed: Boolean(primaryMeleeWeapon),
    weaponFinessable: Boolean(primaryMeleeWeapon && isWeaponFinessable(primaryMeleeWeapon)),
    weaponTraits: weaponTraitsList,
    weaponEnhancement: primaryMeleeWeapon
      ? (primaryMeleeWeapon.enh > 0 ? primaryMeleeWeapon.enh : (primaryMeleeWeapon.masterwork ? 1 : 0))
      : 0,
    isUnarmed: primaryMeleeWeapon === null,
    freeHands: actor.freeHands,
    bluffTotal: actor.bluffTotal,
  });

  // Feint uses Bluff check directly (no BAB/size/weapon bonuses, CRB p. 201)
  if (maneuverId === "feint" && unifiedManeuver) {
    const feintEntries: BonusLedgerEntry[] = [
      {
        target: "cmb",
        value: actor.bluffTotal,
        bonusType: "untyped",
        sourceTag: "skill:bluff",
        sourceLabel: "Bluff",
      },
    ];
    const feintRes = resolveBonusLedger("cmb", feintEntries);
    const chip: StrikeAttackChip = {
      index: 0,
      bonus: feintRes.total,
      formattedBonus: formatSignedBonus(feintRes.total),
      kind: "maneuver",
      projectiles: 1,
    };
    return {
      id: `maneuver:${maneuverId}`,
      label,
      sourceItemId: `maneuver:${maneuverId}`,
      sourceType: "maneuver",
      category: "maneuver",
      grip: "1h",
      iterativeBonuses: [feintRes.total],
      attacks: [chip],
      damageFormula: "",
      damageSummary: "",
      damageParts: [],
      critRange: "20",
      critMultiplier: 2,
      critSummary: "",
      critThreatMin: 20,
      critConfirmBonus: 0,
      availableGrips: [],
      ammo: null,
      traits: ["maneuver", maneuverId],
      drBypassTraits: [],
      proficient: true,
      broken: false,
      isTouch: false,
      isFirearm: false,
      firearmEra: null,
      isRayOrSpellTouch: false,
      manyshotFirstStrike: false,
      clusteredShots: false,
      rangeIncrementFt: null,
      reachFt: actor.reachFt,
      maneuverId,
      maneuverMeta: {
        provokesAoo: unifiedManeuver.provokesAoo,
        targetProvokesAooOnSuccess: unifiedManeuver.targetProvokesAooOnSuccess,
        actionType: unifiedManeuver.actionType,
        defenseKind: unifiedManeuver.defenseKind,
        aidAnotherBonus: unifiedManeuver.aidAnotherBonus,
        furysFallApplied: false,
        furysFallBlockedByFaq: false,
      },
      shadowed: feintRes.shadowedModifiers,
      breakdown: {
        attackTotal: feintRes.total,
        attackModifiers: feintRes.winningModifiers,
        damageTotal: 0,
        damageModifiers: [],
        shadowed: feintRes.shadowedModifiers,
        shadowedThreatExpansions: [],
      },
    };
  }

  let cmbAbility: AbilityKey = "str";
  const contextCmbRep = statRepRes.byTarget.get("cmb");

  if (contextCmbRep) {
    cmbAbility = contextCmbRep.effectiveAbility;
  } else if (actor.statReplacements.cmb) {
    cmbAbility = actor.statReplacements.cmb;
  } else if (isTinyOrSmaller) {
    cmbAbility = "dex";
  } else if (
    (flags.agileManeuvers || hasAgileCombatant || weaponFinesseManeuver)
    && actor.abilityMods.dex > actor.abilityMods.str
  ) {
    cmbAbility = "dex";
  }

  const cmbAbilityMod = actor.abilityMods[cmbAbility] ?? 0;
  if (cmbAbilityMod !== 0) {
    entries.push({
      target: "cmb",
      value: cmbAbilityMod,
      bonusType: "untyped",
      sourceTag: `ability:${cmbAbility}`,
      sourceLabel: cmbAbility.toUpperCase(),
      abilitySource: cmbAbility,
      abilityDerivation: "untypedAbilityMod",
    });
  }

  // Fury's Fall (Paizo June 2013 FAQ safe via abilitySource:"dex" + abilityDerivation:"untypedAbilityMod"):
  // Stacks with Str, automatically blocked by BonusLedger if primary CMB ability is already Dex!
  if (maneuverId === "trip" && (ownedManeuverFeats.has("furys-fall") || ownedManeuverFeats.has("fury-s-fall"))) {
    const dexMod = actor.abilityMods.dex ?? 0;
    if (dexMod !== 0) {
      entries.push({
        target: "cmb",
        value: dexMod,
        bonusType: "untyped",
        sourceTag: "feat:furys-fall",
        sourceLabel: "Fury's Fall (Dex)",
        abilitySource: "dex",
        abilityDerivation: "untypedAbilityMod",
      });
    }
  }

  if (actor.cmbBonus !== 0) {
    entries.push({
      target: "cmb",
      value: actor.cmbBonus,
      bonusType: "untyped",
      sourceTag: "actor:cmb-bonus",
      sourceLabel: "CMB Bonus",
    });
  }

  // Weapon bonus inheritance (trip/disarm/sunder OR explicit weapon maneuver trait such as Mancatcher grapple)
  const weaponEnhOrMwkApplies = (WEAPON_BASED_MANEUVERS.has(maneuverId) || hasExplicitManeuverTrait || maneuverId === "aid-another") && primaryMeleeWeapon !== null;
  if (weaponEnhOrMwkApplies && primaryMeleeWeapon) {
    if (primaryMeleeWeapon.enh > 0) {
      entries.push({
        target: "cmb",
        value: primaryMeleeWeapon.enh,
        bonusType: "enhancement",
        sourceTag: `weapon:enh:${primaryMeleeWeapon.id}`,
        sourceLabel: `${primaryMeleeWeapon.name} (+${primaryMeleeWeapon.enh})`,
      });
    } else if (primaryMeleeWeapon.masterwork) {
      entries.push({
        target: "cmb",
        value: 1,
        bonusType: "enhancement",
        sourceTag: `weapon:masterwork:${primaryMeleeWeapon.id}`,
        sourceLabel: `${primaryMeleeWeapon.name} (Masterwork)`,
      });
    }
    if (maneuverId === "disarm" && hasExplicitManeuverTrait) {
      entries.push({
        target: "cmb",
        value: 2,
        bonusType: "untyped",
        sourceTag: `weapon:trait:disarm:${primaryMeleeWeapon.id}`,
        sourceLabel: `${primaryMeleeWeapon.name} (Disarm +2)`,
      });
    }
    // Inherit Weapon Focus / Greater Weapon Focus on weapon-based or trait-matched maneuvers
    const wfBonus =
      (choiceMatchesWeapon(actor.weaponChoices.weaponFocus, primaryMeleeWeapon) ? 1 : 0)
      + (choiceMatchesWeapon(actor.weaponChoices.greaterWeaponFocus, primaryMeleeWeapon) ? 1 : 0);
    if (wfBonus > 0) {
      entries.push({
        target: "cmb",
        value: wfBonus,
        bonusType: "untyped",
        sourceTag: `feat:weapon-focus:${primaryMeleeWeapon.id}`,
        sourceLabel: wfBonus >= 2 ? "Greater Weapon Focus" : "Weapon Focus",
      });
    }
  }

  // Unarmed Disarm -4 and Grapple <2 free hands -4 (CRB p. 199)
  if (maneuverId === "disarm" && primaryMeleeWeapon === null) {
    entries.push({
      target: "cmb",
      value: -4,
      bonusType: "penalty",
      sourceTag: "maneuver:disarm:unarmed",
      sourceLabel: "Unarmed Disarm (-4)",
    });
  }
  if (maneuverId === "grapple" && actor.freeHands !== undefined && actor.freeHands < 2) {
    entries.push({
      target: "cmb",
      value: -4,
      bonusType: "penalty",
      sourceTag: "maneuver:grapple:fewer-than-two-hands",
      sourceLabel: "Grapple (<2 Free Hands, -4)",
    });
  }

  for (let i = 0; i < actor.bonusEntries.length; i += 1) {
    const entry = actor.bonusEntries[i]!;
    if (projectRuleTargetForStrike(entry.target, "cmb", maneuverId) === "attack") {
      entries.push({ ...entry, target: "cmb" });
    }
  }

  for (let i = 0; i < flatEnvelopes.length; i += 1) {
    const env = flatEnvelopes[i]!;
    const evaluated = evaluateFlatModifier(env.rule, strikeContext, rollData, {
      rulesetVariant: actor.rulesetVariant,
      defaultSourceTag: env.sourceTag,
      defaultSourceLabel: env.sourceLabel,
    });
    for (let j = 0; j < evaluated.length; j += 1) {
      const ev = evaluated[j]!;
      if (projectRuleTargetForStrike(ev.target, "cmb", maneuverId) === "attack") {
        entries.push({
          target: "cmb",
          value: ev.value,
          bonusType: ev.bonusType,
          sourceTag: ev.sourceTag,
          sourceLabel: ev.sourceLabel,
          abilitySource: ev.abilitySource ?? null,
          abilityDerivation: ev.abilityDerivation,
        });
      }
    }
  }

  // Route combat stance & situational attack modifiers into CMB (CRB pp. 119, 131, 198) without double-stacking.
  const existingCmbTags = new Set<string>(entries.map((e) => e.sourceTag.trim().toLowerCase()));
  const hasCmbFamily = (familyKeys: readonly string[]): boolean => {
    for (const tag of existingCmbTags) {
      for (const fam of familyKeys) {
        if (tag === fam || tag.includes(`:${fam}`) || tag.startsWith(`${fam}:`)) {
          return true;
        }
      }
    }
    return false;
  };
  const addCmbIfAbsent = (entry: BonusLedgerEntry, familyKeys: readonly string[]): void => {
    const key = entry.sourceTag.trim().toLowerCase();
    if (existingCmbTags.has(key) || hasCmbFamily(familyKeys)) return;
    entries.push(entry);
    existingCmbTags.add(key);
  };
  const cmbBabStep = 1 + Math.floor(Math.max(0, actor.bab) / 4);

  if (actor.bab >= 1 && (flags.powerAttack || flags.riskyStrike)) {
    const isRisky = flags.riskyStrike && !flags.powerAttack;
    addCmbIfAbsent({
      target: "cmb",
      value: -cmbBabStep,
      bonusType: "penalty",
      sourceTag: isRisky ? "stance:risky-strike:atk" : "stance:power-attack:atk",
      sourceLabel: isRisky ? "Risky Strike" : "Power Attack",
    }, isRisky ? ["risky-strike"] : ["power-attack"]);
  }
  if (flags.fightingDefensively) {
    addCmbIfAbsent({
      target: "cmb",
      value: -4,
      bonusType: "penalty",
      sourceTag: "stance:fighting-defensively:atk",
      sourceLabel: "Fighting Defensively",
    }, ["fighting-defensively"]);
  }
  if (flags.combatExpertisePenalty > 0) {
    addCmbIfAbsent({
      target: "cmb",
      value: -flags.combatExpertisePenalty,
      bonusType: "penalty",
      sourceTag: "stance:combat-expertise:atk",
      sourceLabel: "Combat Expertise",
    }, ["combat-expertise"]);
  } else if (flags.defensiveStancePenalty > 0) {
    addCmbIfAbsent({
      target: "cmb",
      value: -flags.defensiveStancePenalty,
      bonusType: "penalty",
      sourceTag: "stance:defensive-stance:atk",
      sourceLabel: "Defensive Stance",
    }, ["defensive-stance"]);
  }
  if (flags.twfActive) {
    const offLight = flags.offhandLightOverride ?? true;
    const twfPen = flags.hasTwfFeat ? (offLight ? -2 : -4) : (offLight ? -4 : -6);
    addCmbIfAbsent({
      target: "cmb",
      value: twfPen,
      bonusType: "penalty",
      sourceTag: "stance:twf:atk",
      sourceLabel: "Two-Weapon Fighting",
    }, ["twf", "two-weapon-fighting"]);
  }
  if (flags.haste) {
    addCmbIfAbsent({
      target: "cmb",
      value: 1,
      bonusType: "untyped",
      sourceTag: "spell:haste",
      sourceLabel: "Haste",
    }, ["haste"]);
  }
  if (flags.flanking) {
    addCmbIfAbsent({
      target: "cmb",
      value: 2,
      bonusType: "untyped",
      sourceTag: "tactical:flanking",
      sourceLabel: "Flanking",
    }, ["flanking"]);
  }
  if (flags.charge) {
    addCmbIfAbsent({
      target: "cmb",
      value: 2,
      bonusType: "untyped",
      sourceTag: "tactical:charge",
      sourceLabel: "Charge",
    }, ["charge"]);
  }
  if (flags.highGround) {
    addCmbIfAbsent({
      target: "cmb",
      value: 1,
      bonusType: "untyped",
      sourceTag: "tactical:higher-ground",
      sourceLabel: "Higher Ground",
    }, ["high-ground", "higher-ground"]);
  }

  const res = resolveBonusLedger("cmb", entries);
  const chip: StrikeAttackChip = {
    index: 0,
    bonus: res.total,
    formattedBonus: formatSignedBonus(res.total),
    kind: "maneuver",
    projectiles: 1,
  };

  return {
    id: `maneuver:${maneuverId}`,
    label,
    sourceItemId: `maneuver:${maneuverId}`,
    sourceType: "maneuver",
    category: "maneuver",
    grip: "1h",
    iterativeBonuses: [res.total],
    attacks: [chip],
    damageFormula: "",
    damageSummary: "",
    damageParts: [],
    critRange: "20",
    critMultiplier: 2,
    critSummary: "",
    critThreatMin: 20,
    critConfirmBonus: 0,
    availableGrips: [],
    ammo: null,
    traits: ["maneuver", maneuverId],
    drBypassTraits: [],
    proficient: true,
    broken: false,
    isTouch: false,
    isFirearm: false,
    firearmEra: null,
    isRayOrSpellTouch: false,
    manyshotFirstStrike: false,
    clusteredShots: false,
    rangeIncrementFt: null,
    reachFt: actor.reachFt,
    maneuverId,
    ...(unifiedManeuver
      ? {
        maneuverMeta: {
          provokesAoo: unifiedManeuver.provokesAoo,
          targetProvokesAooOnSuccess: unifiedManeuver.targetProvokesAooOnSuccess,
          actionType: unifiedManeuver.actionType,
          defenseKind: unifiedManeuver.defenseKind,
          aidAnotherBonus: unifiedManeuver.aidAnotherBonus,
          furysFallApplied: unifiedManeuver.furysFallApplied,
          furysFallBlockedByFaq: unifiedManeuver.furysFallBlockedByFaq,
        },
      }
      : {}),
    shadowed: res.shadowedModifiers,
    breakdown: {
      attackTotal: res.total,
      attackModifiers: res.winningModifiers,
      damageTotal: 0,
      damageModifiers: [],
      shadowed: res.shadowedModifiers,
      shadowedThreatExpansions: [],
    },
  };
}

/**
 * Computes effective reload action for PF1e firearms (UC pp. 136-138).
 * - Early 1H firearm: standard -> Rapid Reload: move -> + Alchemical Cartridge: free.
 * - Early 2H firearm: full-round -> Rapid Reload: standard (Musket Master Fast Musket: move)
 *   -> + Alchemical Cartridge: move (free with Rapid Reload + Musket Master).
 * - Advanced firearm: move -> Rapid Reload: free.
 */
export function computeFirearmEffectiveReloadAction(input: {
  readonly firearmEra: "early" | "advanced";
  readonly isTwoHanded: boolean;
  readonly hasRapidReload?: boolean;
  readonly hasMusketMaster?: boolean;
  readonly alchemicalCartridge?: boolean;
  readonly hasFreeHand?: boolean;
  readonly explicitReloadAction?: string | null;
}): "free" | "swift" | "move" | "standard" | "full-round" {
  const order: readonly ("free" | "swift" | "move" | "standard" | "full-round")[] = [
    "free",
    "swift",
    "move",
    "standard",
    "full-round",
  ];
  const explicit = input.explicitReloadAction?.trim().toLowerCase();
  if (
    explicit === "free"
    || explicit === "swift"
    || explicit === "move"
    || explicit === "standard"
    || explicit === "full-round"
  ) {
    return explicit;
  }

  // Starting action index: 0=free, 1=swift, 2=move, 3=standard, 4=full-round
  let idx: number;
  if (input.firearmEra === "advanced") {
    idx = 2; // move
    if (input.hasRapidReload) idx = 0; // free
  } else if (input.isTwoHanded && !input.hasMusketMaster) {
    idx = 4; // full-round
    if (input.hasRapidReload) idx = 3; // standard
    if (input.alchemicalCartridge) idx = Math.max(2, idx - 1); // standard -> move
  } else {
    // Early 1H firearm OR Early 2H with Musket Master Fast Musket
    idx = 3; // standard
    if (input.hasRapidReload) idx = 2; // move
    if (input.alchemicalCartridge) {
      idx = input.hasRapidReload ? 0 : 2; // move -> free, or standard -> move
    }
  }

  // Reloading a firearm requires a free hand; without one, cannot free-action reload during full attack.
  if (input.hasFreeHand === false && idx === 0) {
    idx = 2;
  }
  return order[Math.max(0, Math.min(order.length - 1, idx))]!;
}

export interface RoutineLimbBudgetInputWeapon {
  readonly id?: string;
  readonly name?: string;
  readonly grip?: WeaponGrip | string | null;
  readonly weaponSubtype?: string;
  readonly limbId?: string | null;
  readonly properties?: readonly string[] | ReadonlySet<string> | Readonly<Record<string, boolean>>;
}

export interface RoutineLimbBudgetInputShield {
  readonly id?: string;
  readonly name?: string;
  readonly equipped?: boolean;
  readonly isBuckler?: boolean;
  readonly subType?: string;
}

export interface RoutineLimbBudgetInputNatural {
  readonly id: string;
  readonly name: string;
  readonly limbId?: string | null;
  readonly naturalCount?: number;
}

export interface RoutineLimbBudgetResult<T extends RoutineLimbBudgetInputNatural = RoutineLimbBudgetInputNatural> {
  readonly occupiedHands: number;
  readonly occupiedLimbs: ReadonlySet<string>;
  readonly availableNaturals: readonly { readonly item: T; readonly effectiveCount: number }[];
}

/**
 * Canonical PF1e limb budget & shield-hand occupancy resolver (Bestiary 1 pp. 301-302):
 * - Normalizes limb aliases (`right-hand`/`right_hand` -> `hand-main`, `left-hand`/`left_hand` -> `hand-off`, `both-hands` -> `hands-both`).
 * - Infers `hand` category for unannotated Claw/Slam/Pincer/Talon natural attacks (excluding Bite/Gore/Wing/Tail/Hoof/Sting/Tentacle/Horn).
 * - Counts held weapons (`1h`: 1, `2h`: 2, `offhand`: 1, 2H ranged: 2) AND equipped non-buckler shields (+1 hand).
 * - Decrements multi-count hand natural attacks by `occupiedHands` (`2 Claws` + `1H Longsword` -> `1` free claw!).
 */
export function resolveRoutineLimbBudget<T extends RoutineLimbBudgetInputNatural>(
  weapons: readonly RoutineLimbBudgetInputWeapon[],
  shields: readonly RoutineLimbBudgetInputShield[],
  naturalItems: readonly T[],
  extraOccupiedLimbIds: readonly string[] | ReadonlySet<string> = [],
): RoutineLimbBudgetResult<T> {
  const occupiedLimbs = new Set<string>();
  let occupiedHands = 0;

  for (const rawLimb of extraOccupiedLimbIds) {
    const norm = normalizeLimbId(rawLimb);
    if (!norm) continue;
    if (norm === "hands-both") {
      occupiedLimbs.add("hand-main");
      occupiedLimbs.add("hand-off");
      occupiedHands = Math.max(occupiedHands, 2);
    } else {
      occupiedLimbs.add(norm);
      if (norm === "hand-main" || norm === "hand-off") {
        occupiedHands += 1;
      }
    }
  }

  for (let i = 0; i < weapons.length; i += 1) {
    const wep = weapons[i]!;
    const explicitLimb = normalizeLimbId(wep.limbId);
    if (explicitLimb) {
      if (explicitLimb === "hands-both") {
        occupiedLimbs.add("hand-main");
        occupiedLimbs.add("hand-off");
      } else {
        occupiedLimbs.add(explicitLimb);
      }
    }
    const grip = String(wep.grip ?? "").trim().toLowerCase();
    const subtype = String(wep.weaponSubtype ?? "").trim().toLowerCase();
    if (grip === "2h") {
      occupiedLimbs.add("hand-main");
      occupiedLimbs.add("hand-off");
      occupiedHands += 2;
    } else if (grip === "1h") {
      occupiedLimbs.add("hand-main");
      occupiedHands += 1;
    } else if (grip === "offhand" || grip === "oh") {
      occupiedLimbs.add("hand-off");
      occupiedHands += 1;
    } else if (grip === "ranged") {
      if (subtype === "1h" || subtype === "light") {
        occupiedLimbs.add("hand-main");
        occupiedHands += 1;
      } else {
        occupiedLimbs.add("hand-main");
        occupiedLimbs.add("hand-off");
        occupiedHands += 2;
      }
    }
  }

  for (let i = 0; i < shields.length; i += 1) {
    const sh = shields[i]!;
    if (sh.equipped === false) continue;
    const isBuckler = Boolean(sh.isBuckler || /\bbuckler\b/i.test(String(sh.name ?? "")));
    if (isBuckler) continue;
    occupiedLimbs.add("hand-off");
    occupiedHands += 1;
  }

  let remainingHandOccupancy = occupiedHands;
  const usedExplicitNonHandLimbs = new Set<string>();
  const usedExplicitHandLimbs = new Set<string>();
  const availableNaturals: { readonly item: T; readonly effectiveCount: number }[] = [];

  for (let i = 0; i < naturalItems.length; i += 1) {
    const nat = naturalItems[i]!;
    const rawCount = Math.max(1, Math.floor(nat.naturalCount ?? 1));
    const normLimb = normalizeLimbId(nat.limbId);
    const category = inferNaturalLimbCategory(nat.name, normLimb);

    if (normLimb === "hands-both") {
      const freeCount = Math.max(0, rawCount - remainingHandOccupancy);
      remainingHandOccupancy = Math.max(0, remainingHandOccupancy - rawCount);
      if (freeCount > 0) {
        availableNaturals.push({ item: nat, effectiveCount: freeCount });
      }
      continue;
    }

    if (normLimb === "hand-main" || normLimb === "hand-off") {
      if (occupiedLimbs.has(normLimb) || usedExplicitHandLimbs.has(normLimb)) {
        continue;
      }
      if (remainingHandOccupancy > 0) {
        remainingHandOccupancy -= 1;
        continue;
      }
      usedExplicitHandLimbs.add(normLimb);
      availableNaturals.push({ item: nat, effectiveCount: rawCount });
      continue;
    }

    if (normLimb && category === "other") {
      if (occupiedLimbs.has(normLimb) || usedExplicitNonHandLimbs.has(normLimb)) {
        continue;
      }
      usedExplicitNonHandLimbs.add(normLimb);
      availableNaturals.push({ item: nat, effectiveCount: rawCount });
      continue;
    }

    if (category === "hand") {
      const deducted = Math.min(remainingHandOccupancy, rawCount);
      const freeCount = rawCount - deducted;
      remainingHandOccupancy -= deducted;
      if (freeCount > 0) {
        availableNaturals.push({ item: nat, effectiveCount: freeCount });
      }
      continue;
    }

    // Unannotated non-hand natural attack (e.g., Bite, Gore, Wings, Tail Slap, Hooves, Sting)
    availableNaturals.push({ item: nat, effectiveCount: rawCount });
  }

  return {
    occupiedHands,
    occupiedLimbs,
    availableNaturals,
  };
}

/**
 * Synthesizes live `UnifiedStrikeViewModel[]` directly from equipped `weapon` items,
 * active natural attacks (item or active `PolymorphFormRule`), Unarmed Strike, and
 * enabled combat maneuvers.
 *
 * Pure TypeScript — zero Foundry VTT globals required.
 */
export function buildUnifiedStrikes(
  actorState: StrikeActorState | PreparedActorState | PipelineStage4State,
  items: readonly StrikeItemInput[],
  rollOptions?: StrikeRollOptionsInput,
): readonly UnifiedStrikeViewModel[] {
  const actor = normalizeActorState(actorState);
  const normalizedItems = items.map(normalizeStrikeItem);

  // Polymorph melded gear suppression (CRB p. 212)
  const polyMeldsWeapons = actor.activePolymorph?.meldGearPolicy === "meld-all-non-constant";
  const isItemMelded = (item: NormalizedStrikeItem): boolean =>
    item.melded || actor.meldedItemIds.has(item.id) || (polyMeldsWeapons && item.type === "weapon");

  // 1. Equipped, non-melded physical weapons (ignores pf1-core's `showInCombat: false` bug!)
  const equippedWeapons = normalizedItems.filter(
    (item) => item.type === "weapon" && item.equipped && item.carried && item.enabled && !isItemMelded(item),
  );
  const equippedShields = normalizedItems.filter(
    (item) => item.type === "equipment" && item.subType === "shield" && item.equipped && item.enabled && !isItemMelded(item),
  );

  // Determine pre-pass grips so TWF off-hand light/non-light status is known across all melee strikes
  const initialOverrides = (
    rollOptions
    && typeof rollOptions === "object"
    && !isRollContext(rollOptions)
    && !(rollOptions instanceof Set)
    && !Array.isArray(rollOptions)
  )
    ? ((rollOptions as StrikeRollOptions).gripOverrides ?? {})
    : {};

  const weaponGrips = new Map<string, WeaponGrip>();
  let hasOffhandWeapon = false;
  let hasPrimaryMeleeWeapon = false;
  let primaryHasSpeed = false;
  let detectedOffhandIsLight: boolean | null = null;

  for (let i = 0; i < equippedWeapons.length; i += 1) {
    const wep = equippedWeapons[i]!;
    const grip = resolveEffectiveGrip(wep, initialOverrides);
    weaponGrips.set(wep.id, grip);
    if (grip === "offhand") {
      hasOffhandWeapon = true;
      detectedOffhandIsLight = isWeaponLightForOffhand(wep);
    } else if (grip === "1h" || grip === "2h") {
      hasPrimaryMeleeWeapon = true;
      if (wep.isSpeedWeapon) primaryHasSpeed = true;
    }
  }

  const flags = resolveRollFlags(actor, rollOptions, hasOffhandWeapon);

  // Double Weapons (CRB p. 144, Table 8-6 p. 202): when wielded in `1h` grip OR with TWF active
  // (and no separate off-hand weapon), treat main end as `1h` and synthesize light off-hand end!
  const doubleTwfWeaponIds = new Set<string>();
  for (let i = 0; i < equippedWeapons.length; i += 1) {
    const wep = equippedWeapons[i]!;
    const isDouble = wep.properties.has("dbl") || wep.properties.has("double");
    if (!isDouble) continue;
    const grip = weaponGrips.get(wep.id) ?? "2h";
    if (grip === "1h" || (flags.twfActive && !hasOffhandWeapon && grip === "2h")) {
      weaponGrips.set(wep.id, "1h");
      doubleTwfWeaponIds.add(wep.id);
      hasOffhandWeapon = true;
      detectedOffhandIsLight = true;
    }
  }

  const effectiveFlags: ResolvedRollFlags = doubleTwfWeaponIds.size > 0 && !flags.twfActive && !flags.flurryOfBlows
    ? { ...flags, twfActive: true }
    : flags;
  const effectiveOffhandLight = effectiveFlags.offhandLightOverride ?? detectedOffhandIsLight ?? true;

  // Detect redundant legacy Attack clones matching equipped weapons
  const redundantMatches = effectiveFlags.hideRedundantLegacyAttacks
    ? detectRedundantLegacyAttacks(items)
    : [];
  const redundantLegacyIds = new Set<string>(redundantMatches.map((m) => m.legacyAttackId));

  const strikes: UnifiedStrikeViewModel[] = [];
  let weaponConsumedHaste = false;

  // 2. Synthesize equipped weapon strikes
  for (let i = 0; i < equippedWeapons.length; i += 1) {
    const wep = equippedWeapons[i]!;
    const grip = weaponGrips.get(wep.id) ?? resolveEffectiveGrip(wep, effectiveFlags.gripOverrides);
    const category: StrikeCategory = grip === "ranged" || grip === "thrown" ? "ranged" : "melee";
    const availableGrips = deriveAvailableGrips(wep);
    const isDoubleMain = doubleTwfWeaponIds.has(wep.id);

    const strike = synthesizeWeaponLikeStrike({
      item: wep,
      sourceType: "weapon",
      category,
      grip,
      availableGrips,
      actor,
      flags: effectiveFlags,
      offhandIsLight: isDoubleMain ? true : effectiveOffhandLight,
      hasPrimaryWeapon: hasPrimaryMeleeWeapon,
      hasOffhandWeapon,
      primaryHasSpeed,
      soleNaturalAttack: false,
    });
    if (strike.attacks.some((a) => a.kind === "haste")) {
      weaponConsumedHaste = true;
    }
    strikes.push(strike);

    if (isDoubleMain) {
      const offhandDoubleItem: NormalizedStrikeItem = {
        ...wep,
        id: `${wep.id}:offhand`,
        name: `${wep.name} (Off-Hand)`,
        weaponSubtype: "light",
        held: "offhand",
      };
      strikes.push(
        synthesizeWeaponLikeStrike({
          item: offhandDoubleItem,
          sourceType: "weapon",
          category: "melee",
          grip: "offhand",
          availableGrips: ["offhand"],
          actor,
          flags: effectiveFlags,
          offhandIsLight: true,
          hasPrimaryWeapon: true,
          hasOffhandWeapon: true,
          primaryHasSpeed: primaryHasSpeed || wep.isSpeedWeapon,
          soleNaturalAttack: false,
        }),
      );
    }
  }

  // 3. Synthesize non-redundant active legacy weapon/misc attacks (including ranged `subType: "natural"` like Rock/Heated Rock)
  const isRangedNaturalAttack = (item: NormalizedStrikeItem): boolean =>
    item.type === "attack"
    && item.subType === "natural"
    && (item.weaponSubtype === "ranged" || (item.rangeIncrementFt !== null && item.rangeIncrementFt > 0));

  const standaloneLegacyAttacks = normalizedItems.filter(
    (item) =>
      item.type === "attack"
      && (item.subType !== "natural" || isRangedNaturalAttack(item))
      && item.enabled
      && !redundantLegacyIds.has(item.id)
      && !isItemMelded(item),
  );
  for (let i = 0; i < standaloneLegacyAttacks.length; i += 1) {
    const atk = standaloneLegacyAttacks[i]!;
    const grip = resolveEffectiveGrip(atk, effectiveFlags.gripOverrides);
    const category: StrikeCategory = grip === "ranged" || grip === "thrown" ? "ranged" : "melee";
    strikes.push(
      synthesizeWeaponLikeStrike({
        item: atk,
        sourceType: "legacy-attack",
        category,
        grip,
        availableGrips: deriveAvailableGrips(atk),
        actor,
        flags: effectiveFlags,
        offhandIsLight: effectiveOffhandLight,
        hasPrimaryWeapon: hasPrimaryMeleeWeapon,
        hasOffhandWeapon,
        primaryHasSpeed,
        soleNaturalAttack: false,
      }),
    );
  }

  // 4. Synthesize active natural attacks (both PolymorphForm natural attacks and innate natural attack items)
  // Uses `resolveRoutineLimbBudget` for canonical limb alias normalization, shield occupancy,
  // and multi-count hand decrement (e.g. `2 Claws` + `1H Longsword` -> `1` free claw!).
  const rawNaturalCandidates: { readonly item: NormalizedStrikeItem; readonly sourceType: "natural" | "polymorph-natural" }[] = [];

  if (actor.activePolymorph?.naturalAttacks && actor.activePolymorph.naturalAttacks.length > 0) {
    for (let i = 0; i < actor.activePolymorph.naturalAttacks.length; i += 1) {
      const na = actor.activePolymorph.naturalAttacks[i]!;
      rawNaturalCandidates.push({
        sourceType: "polymorph-natural",
        item: normalizeStrikeItem({
          id: `polymorph:${actor.activePolymorph.formName.toLowerCase().replace(/\s+/g, "-")}:${na.limbId}:${i}`,
          name: na.count > 1 ? `${na.name} (×${na.count})` : na.name,
          type: "attack",
          subType: "natural",
          enabled: true,
          damageDice: na.dice,
          damageTypes: na.damageTypes,
          naturalPrimary: na.primary,
          naturalCount: na.count,
          limbId: na.limbId,
          specialQualities: na.traits,
        }),
      });
    }
  }

  // Innate natural attack items (suppressed while polymorphed if form replaces creature's body)
  if (!actor.activePolymorph) {
    const innateNaturals = normalizedItems.filter(
      (item) => item.type === "attack" && item.subType === "natural" && !isRangedNaturalAttack(item) && item.enabled,
    );
    for (let i = 0; i < innateNaturals.length; i += 1) {
      rawNaturalCandidates.push({ sourceType: "natural", item: innateNaturals[i]! });
    }
  }

  const limbBudget = resolveRoutineLimbBudget(
    effectiveFlags.mixedNaturalRoutine
      ? equippedWeapons.map((w) => ({
        id: w.id,
        name: w.name,
        grip: doubleTwfWeaponIds.has(w.id) ? "2h" : (weaponGrips.get(w.id) ?? "1h"),
        weaponSubtype: w.weaponSubtype,
        limbId: w.limbId,
      }))
      : [],
    effectiveFlags.mixedNaturalRoutine
      ? equippedShields.map((s) => ({ id: s.id, name: s.name, equipped: s.equipped, subType: s.subType }))
      : [],
    rawNaturalCandidates.map((entry) => ({
      id: entry.item.id,
      name: entry.item.name,
      limbId: entry.item.limbId,
      naturalCount: entry.item.naturalCount,
      entry,
    })),
    effectiveFlags.occupiedLimbIds,
  );

  const naturalItems: { readonly item: NormalizedStrikeItem; readonly sourceType: "natural" | "polymorph-natural" }[] =
    limbBudget.availableNaturals.map(({ item: wrapped, effectiveCount }) => ({
      sourceType: wrapped.entry.sourceType,
      item: effectiveCount === wrapped.entry.item.naturalCount
        ? wrapped.entry.item
        : { ...wrapped.entry.item, naturalCount: effectiveCount },
    }));

  const totalNaturalCount = naturalItems.reduce((sum, entry) => sum + entry.item.naturalCount, 0);
  const distinctNaturalTypes = new Set(
    naturalItems.map((entry) => entry.item.name.trim().toLowerCase().replace(/\s*\(×\d+\)\s*$/, "")),
  ).size;
  const isSoleNaturalAttack = naturalItems.length === 1 && totalNaturalCount === 1;
  const isSingleNaturalType = distinctNaturalTypes === 1 && totalNaturalCount > 1;

  // Formal Proof Parity (`CombatRules.lean:77-80` & `z3_legality_prover.py:7450`):
  // Haste grants AT MOST 1 extra attack across the natural routine on PRIMARY natural attacks ONLY
  // (NEVER on secondary natural attacks!). Under `mixedNaturalRoutine`, all natural attacks are demoted
  // to secondary and NEVER receive Haste.
  const explicitHasteItemPresent = Boolean(
    effectiveFlags.hasteAttackItemId
    && naturalItems.some(
      (e) =>
        e.item.id === effectiveFlags.hasteAttackItemId
        && !effectiveFlags.mixedNaturalRoutine
        && (e.item.naturalPrimary || isSoleNaturalAttack || isSingleNaturalType),
    ),
  );
  let grantedNaturalHaste = effectiveFlags.mixedNaturalRoutine && weaponConsumedHaste;

  for (let i = 0; i < naturalItems.length; i += 1) {
    const entry = naturalItems[i]!;
    const entryIsSecondary = effectiveFlags.mixedNaturalRoutine
      || (!entry.item.naturalPrimary && !isSoleNaturalAttack && !isSingleNaturalType);
    const wantsHasteHere = !entryIsSecondary && (
      explicitHasteItemPresent
        ? entry.item.id === effectiveFlags.hasteAttackItemId
        : !grantedNaturalHaste
    );
    const grantHasteHere = wantsHasteHere && !grantedNaturalHaste;
    if (grantHasteHere && (effectiveFlags.haste || entry.item.isSpeedWeapon)) {
      grantedNaturalHaste = true;
    }
    strikes.push(
      synthesizeWeaponLikeStrike({
        item: entry.item,
        sourceType: entry.sourceType,
        category: "natural",
        grip: "natural",
        availableGrips: ["natural"],
        actor,
        flags: effectiveFlags,
        offhandIsLight: false,
        hasPrimaryWeapon: hasPrimaryMeleeWeapon,
        hasOffhandWeapon,
        soleNaturalAttack: isSoleNaturalAttack,
        singleNaturalType: isSingleNaturalType,
        grantHasteExtraAttack: grantHasteHere,
      }),
    );
  }

  // 5. Synthesize Unarmed Strike (always available unless explicitly excluded)
  if (flags.includeUnarmed) {
    const unarmedDie = actor.unarmedDamageDie ?? UNARMED_BASE_DIE_BY_SIZE[actor.size] ?? "1d3";
    const unarmedItem = normalizeStrikeItem({
      id: "unarmed-strike",
      name: "Unarmed Strike",
      img: DEFAULT_UNARMED_STRIKE_IMG,
      type: "weapon",
      equipped: true,
      weaponSubtype: "light",
      held: "1h",
      damageDice: unarmedDie,
      damageTypes: ["bludgeoning"],
      critRange: 20,
      critMultiplier: 2,
      baseTypes: ["unarmed"],
      weaponGroups: ["close"],
      properties: ["fin"],
      proficient: true,
    });
    const unarmedGrip = flags.gripOverrides["unarmed-strike"] ?? "1h";
    strikes.push(
      synthesizeWeaponLikeStrike({
        item: unarmedItem,
        sourceType: "unarmed",
        category: "unarmed",
        grip: unarmedGrip,
        availableGrips: ["1h", "offhand"],
        actor,
        flags,
        offhandIsLight: effectiveOffhandLight,
        hasPrimaryWeapon: hasPrimaryMeleeWeapon,
        soleNaturalAttack: false,
      }),
    );
  }

  // 6. Synthesize Enabled Combat Maneuvers (ONLY enabled maneuvers, honoring EitR 2021 Hamstring gate)
  if (flags.includeManeuvers && actor.enabledManeuvers.length > 0) {
    const primaryMelee = equippedWeapons.find((w) => {
      const g = weaponGrips.get(w.id);
      return g === "1h" || g === "2h";
    }) ?? null;

    const seenManeuvers = new Set<CombatManeuverId>();
    for (let i = 0; i < actor.enabledManeuvers.length; i += 1) {
      const maneuverId = actor.enabledManeuvers[i]!;
      if (seenManeuvers.has(maneuverId)) continue;
      if (maneuverId === "hamstring" && actor.rulesetVariant !== "eitr_2021") continue;
      seenManeuvers.add(maneuverId);

      strikes.push(
        synthesizeManeuverStrike({
          maneuverId,
          actor,
          flags,
          primaryMeleeWeapon: primaryMelee,
        }),
      );
    }
  }

  return strikes;
}

function mergeRollOptionsForRoutine(
  rollOptions: StrikeRollOptionsInput,
  overrides: Partial<StrikeRollOptions>,
): StrikeRollOptions {
  if (!rollOptions) {
    return {
      includeUnarmed: false,
      includeManeuvers: false,
      ...overrides,
      options: new Set(["action:full-attack"]),
    };
  }
  if (isRollContext(rollOptions)) {
    const opts = new Set<string>(rollOptions.options);
    opts.add("action:full-attack");
    opts.delete("action:standard-attack");
    return {
      options: opts,
      includeUnarmed: false,
      includeManeuvers: false,
      ...overrides,
    };
  }
  if (rollOptions instanceof Set || Array.isArray(rollOptions)) {
    const opts = new Set<string>(rollOptions);
    opts.add("action:full-attack");
    opts.delete("action:standard-attack");
    return {
      options: opts,
      includeUnarmed: false,
      includeManeuvers: false,
      ...overrides,
    };
  }
  const structuredRollOpts = rollOptions as StrikeRollOptions;
  const opts = new Set<string>(structuredRollOpts.options ?? []);
  opts.add("action:full-attack");
  opts.delete("action:standard-attack");
  return {
    ...structuredRollOpts,
    options: opts,
    includeUnarmed: false,
    includeManeuvers: false,
    ...overrides,
  };
}

function formatRoutinePreviewEntry(strike: UnifiedStrikeViewModel): string {
  const cleanLabel = strike.label.replace(/\s*\(×\d+\)\s*$/i, "").trim();
  const nonHasteChips = strike.attacks.filter((c) => c.kind !== "haste");
  const hasteChips = strike.attacks.filter((c) => c.kind === "haste");
  if (strike.category === "natural") {
    const count = nonHasteChips.length;
    const bonus = nonHasteChips[0]?.formattedBonus ?? formatSignedBonus(strike.breakdown.attackTotal);
    const hasLeadingCount = /^\d+\s+/.test(cleanLabel);
    const baseText = count > 1 && !hasLeadingCount
      ? `${count} ${cleanLabel} ${bonus}`
      : `${cleanLabel} ${bonus}`;
    return hasteChips.length > 0 ? `${baseText} (+${hasteChips[0]!.tag ?? "Haste"} ${hasteChips[0]!.formattedBonus})` : baseText;
  }
  const bonuses = strike.attacks.map((c) => c.formattedBonus).join("/");
  return `${cleanLabel} ${bonuses}`;
}

/**
 * Tier-2 Pure Builder for Combined Natural & Mixed Weapon+Natural Full Attack Routines
 * (Bestiary 1 pp. 301-302; Design Spec §1).
 *
 * - `mode: "natural"`: collects all active natural attacks (polymorph or innate). Returns `null`
 *   if fewer than 2 total natural attacks OR only 1 natural strike row (which already exposes its
 *   own `Full` button -> zero clutter!).
 * - `mode: "mixed"`: collects primary melee weapon iteratives (plus TWF off-hand if active) +
 *   all free-limb natural attacks forcibly demoted to secondary (`-5` / `-2 Multiattack`,
 *   `0.5× Str`, `0.5× PA`) respecting equipped shields and multi-count claw decrement.
 *   Returns `null` unless actor has BOTH an equipped melee weapon AND at least 1 free-limb natural attack.
 * - Enforces at most ONE Haste/Speed bonus attack across the ENTIRE combined routine.
 */
export function buildCombinedFullAttackRoutine(
  actorState: StrikeActorState | PreparedActorState | PipelineStage4State,
  items: readonly StrikeItemInput[],
  rollOptions: StrikeRollOptionsInput | undefined,
  mode: "natural" | "mixed",
): CombinedAttackRoutineViewModel | null {
  const actor = normalizeActorState(actorState);
  const normalizedItems = items.map(normalizeStrikeItem);
  // In pure natural combined routines without explicit `hasteAttackItemId`, prefer the first primary
  // natural attack over secondary natural attacks for the single Haste bonus attack.
  let preferredNaturalHasteItemId: string | null | undefined = undefined;
  const existingHasteId = (
    rollOptions
    && typeof rollOptions === "object"
    && !isRollContext(rollOptions)
    && !(rollOptions instanceof Set)
    && !Array.isArray(rollOptions)
  )
    ? (rollOptions as StrikeRollOptions).hasteAttackItemId
    : undefined;
  if (mode === "natural" && !existingHasteId) {
    if (actor.activePolymorph?.naturalAttacks && actor.activePolymorph.naturalAttacks.length > 0) {
      const polyPrimIdx = actor.activePolymorph.naturalAttacks.findIndex((na) => na.primary);
      if (polyPrimIdx >= 0) {
        const na = actor.activePolymorph.naturalAttacks[polyPrimIdx]!;
        preferredNaturalHasteItemId = `polymorph:${actor.activePolymorph.formName.toLowerCase().replace(/\s+/g, "-")}:${na.limbId}:${polyPrimIdx}`;
      }
    } else {
      const innateNaturals = normalizedItems.filter(
        (it) => it.type === "attack" && it.subType === "natural" && it.enabled && it.weaponSubtype !== "ranged" && !(it.rangeIncrementFt !== null && it.rangeIncrementFt > 0),
      );
      const firstPrimary = innateNaturals.find((it) => it.naturalPrimary);
      if (firstPrimary) {
        preferredNaturalHasteItemId = firstPrimary.id;
      }
    }
  }
  const routineRollOpts = mergeRollOptionsForRoutine(rollOptions, {
    mixedNaturalRoutine: mode === "mixed",
    ...(preferredNaturalHasteItemId ? { hasteAttackItemId: preferredNaturalHasteItemId } : {}),
  });

  const strikes = buildUnifiedStrikes(actorState, items, routineRollOpts);

  let selectedStrikes: UnifiedStrikeViewModel[] = [];
  let occupiedHands = 0;

  if (mode === "natural") {
    const naturalStrikes = strikes.filter((s) => s.category === "natural");
    const totalNaturalAttacks = naturalStrikes.reduce(
      (sum, s) => sum + s.attacks.filter((c) => c.kind !== "haste").length,
      0,
    );
    // Zero-clutter gate: <2 natural attacks or single natural row already having its own Full button
    if (totalNaturalAttacks < 2 || naturalStrikes.length < 2) {
      return null;
    }
    selectedStrikes = naturalStrikes;
  } else {
    // CRB p. 57 / Paizo Flurry FAQ: Flurry of Blows cannot be combined with free mixed secondary natural attacks
    // or TWF off-hand attacks (use Feral Combat Training to make a natural attack part of the Flurry itself).
    const flurryRequested = Boolean(
      routineRollOpts.flurryOfBlows
      || (routineRollOpts.options && hasAnyOption(new Set(routineRollOpts.options), [
        "self:mode:flurry-of-blows",
        "self:ability:brawler-s-flurry",
        "self:mode:brawler-s-flurry",
        "attack:flurry-of-blows",
        "flurry-of-blows",
      ])),
    );
    if (flurryRequested) {
      return null;
    }
    const meleeWeapons = strikes.filter((s) => s.category === "melee" && s.sourceType === "weapon");
    const naturalStrikes = strikes.filter((s) => s.category === "natural");
    if (meleeWeapons.length === 0 || naturalStrikes.length === 0) {
      return null;
    }
    // Primary melee weapon + optional TWF off-hand weapon (if active) + free-limb secondary naturals
    const primaryWeapon = meleeWeapons.find((s) => s.grip === "2h" || s.grip === "1h") ?? meleeWeapons[0]!;
    const offhandWeapon = meleeWeapons.find((s) => s.id !== primaryWeapon.id && s.grip === "offhand") ?? null;
    selectedStrikes = offhandWeapon
      ? [primaryWeapon, offhandWeapon, ...naturalStrikes]
      : [primaryWeapon, ...naturalStrikes];

    const polyMeldsWeapons = actor.activePolymorph?.meldGearPolicy === "meld-all-non-constant";
    const eqWeapons = normalizedItems.filter(
      (it) => it.type === "weapon" && it.equipped && it.carried && it.enabled && !it.melded && !(polyMeldsWeapons && it.type === "weapon"),
    );
    const eqShields = normalizedItems.filter(
      (it) => it.type === "equipment" && it.subType === "shield" && it.equipped && it.enabled && !it.melded,
    );
    const budget = resolveRoutineLimbBudget(
      eqWeapons.map((w) => ({
        id: w.id,
        name: w.name,
        grip: resolveEffectiveGrip(w, routineRollOpts.gripOverrides ?? {}),
        weaponSubtype: w.weaponSubtype,
        limbId: w.limbId,
      })),
      eqShields.map((s) => ({ id: s.id, name: s.name, equipped: s.equipped, subType: s.subType })),
      [],
      routineRollOpts.occupiedLimbIds ?? [],
    );
    occupiedHands = budget.occupiedHands;
  }

  // Enforce strictly ONE Haste/Speed bonus attack across the ENTIRE routine!
  // Prefer `hasteAttackItemId`, else highest-bonus primary weapon/natural strike.
  const hasteItemId = routineRollOpts.hasteAttackItemId ?? null;
  const hasteCandidates = selectedStrikes.filter((s) => s.attacks.some((c) => c.kind === "haste"));
  let winningHasteStrikeId: string | null = null;
  if (hasteCandidates.length > 0) {
    const explicitMatch = hasteItemId
      ? hasteCandidates.find((s) => s.sourceItemId === hasteItemId || s.id === hasteItemId)
      : null;
    if (explicitMatch) {
      winningHasteStrikeId = explicitMatch.id;
    } else {
      const sorted = [...hasteCandidates].sort((a, b) => {
        // In mixed mode, prefer manufactured primary weapon; in natural mode, prefer primary natural.
        const aPrimary = a.category === "melee" ? 2 : (a.isNaturalPrimary ? 1 : 0);
        const bPrimary = b.category === "melee" ? 2 : (b.isNaturalPrimary ? 1 : 0);
        if (bPrimary !== aPrimary) return bPrimary - aPrimary;
        return (b.attacks[0]?.bonus ?? 0) - (a.attacks[0]?.bonus ?? 0);
      });
      winningHasteStrikeId = sorted[0]!.id;
    }
  }

  const routineSlots: CombinedRoutineSlot[] = [];
  const previewSegments: string[] = [];

  for (let sIdx = 0; sIdx < selectedStrikes.length; sIdx += 1) {
    const strike = selectedStrikes[sIdx]!;
    const keptChips = strike.attacks.filter((chip) => chip.kind !== "haste" || strike.id === winningHasteStrikeId);
    if (keptChips.length === 0) continue;

    const strikeForPreview: UnifiedStrikeViewModel = keptChips.length === strike.attacks.length
      ? strike
      : { ...strike, attacks: keptChips };
    previewSegments.push(formatRoutinePreviewEntry(strikeForPreview));

    const cleanName = strike.label.replace(/\s*\(×\d+\)\s*$/i, "").trim();
    const enhBonus = strike.weaponBypassSpec?.enh ?? 0;
    const isMagical = Boolean(strike.weaponBypassSpec?.isMagical || strike.drBypassTraits.includes("magic"));
    const isNaturalAttack = strike.category === "natural";
    const attackerDrTraits = strike.weaponBypassSpec?.attackerDrTraits ?? actor.attackerDrTraits;
    const attackerAlignmentSubtypes = strike.attackerAlignmentSubtypes ?? actor.attackerAlignmentSubtypes;

    for (let cIdx = 0; cIdx < keptChips.length; cIdx += 1) {
      const chip = keptChips[cIdx]!;
      const slotLabel = keptChips.length > 1
        ? `${cleanName} #${cIdx + 1}${chip.tag ? ` (${chip.tag})` : ""}`
        : `${cleanName}${chip.tag ? ` (${chip.tag})` : ""}`;
      routineSlots.push({
        slotIndex: routineSlots.length,
        sourceStrikeId: strike.id,
        sourceItemId: strike.sourceItemId,
        label: slotLabel,
        attackBonus: chip.bonus,
        formattedBonus: chip.formattedBonus,
        kind: chip.kind,
        ...(chip.tag ? { tag: chip.tag } : {}),
        ...(chip.manyshot ? { isManyshot: true } : {}),
        damageParts: strike.damageParts,
        damageSummary: strike.damageSummary,
        critThreatMin: strike.critThreatMin,
        critMultiplier: strike.critMultiplier,
        critConfirmBonus: strike.critConfirmBonus,
        drBypassTraits: strike.drBypassTraits,
        isNaturalAttack,
        isActualAdamantine: Boolean(strike.isActualAdamantine),
        isMagical,
        enhancementBonus: enhBonus,
        attackerDrTraits,
        attackerAlignmentSubtypes,
        onHitConditions: strike.onHitConditions ?? [],
        onCritConditions: strike.onCritConditions ?? [],
        ...(strike.selfBacklashFormula ? { selfBacklashFormula: strike.selfBacklashFormula } : {}),
        ...(strike.ignoresArmorAndShieldAC ? { ignoresArmorAndShieldAC: true } : {}),
        ...(strike.cannotHarmConstructsOrUndead ? { cannotHarmConstructsOrUndead: true } : {}),
      });
    }
  }

  if (routineSlots.length < 2) {
    return null;
  }

  return {
    id: mode === "natural" ? "routine:natural" : "routine:mixed",
    mode,
    label: mode === "natural" ? "Full Natural Attack" : "Full Routine (Weapon + Natural)",
    previewSummary: previewSegments.join(", "),
    routineSlots,
    primaryStrike: selectedStrikes[0]!,
    occupiedHands,
  };
}
