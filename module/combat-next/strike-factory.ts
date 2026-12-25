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
  RollContext,
  RulesetVariant,
  ShadowedModifierDiagnostic,
  SizeKey,
  StatReplacementRule,
} from "../engine/types";
import {
  evaluateCriticalSpec,
  evaluateDamageDice,
  evaluateFlatModifier,
  evaluateStatReplacements,
  getEitrGtwfOffhandAttacks,
  stepDamageDie,
  type FormulaRollData,
  type PipelineStage4State,
  type PreparedActorState,
} from "../rules/index";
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

export const COMBAT_MANEUVER_IDS = [
  "trip",
  "disarm",
  "sunder",
  "grapple",
  "bull-rush",
  "overrun",
  "dirty-trick",
  "steal",
  "reposition",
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
  steal: "Steal",
  reposition: "Reposition",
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
  holy: { formula: "2d6", damageType: "good", label: "Holy" },
  unholy: { formula: "2d6", damageType: "evil", label: "Unholy" },
  axiomatic: { formula: "2d6", damageType: "lawful", label: "Axiomatic" },
  anarchic: { formula: "2d6", damageType: "chaotic", label: "Anarchic" },
});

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
}

export interface StrikeDamagePart {
  readonly formula: string;
  readonly dice: string;
  readonly flat: number;
  readonly damageTypes: readonly string[];
  readonly category: "weapon-base" | "precision" | "elemental" | "energy" | "crit-burst" | "bleed" | "vital-strike";
  readonly multiplyOnCrit: boolean;
  readonly scaleWithCritMultiplier?: boolean;
  readonly nonlethal?: boolean;
  readonly label: string;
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
  readonly rangeIncrementFt: number | null;
  readonly reachFt: number | null;
  readonly minReachFt?: number | null;
  readonly onHitConditions?: readonly {
    readonly conditionId: string;
    readonly label?: string;
    readonly duration?: string;
    readonly save?: { readonly type: "fort" | "ref" | "will"; readonly dc: number };
  }[];
  readonly maneuverId?: CombatManeuverId;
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
  readonly isComposite?: boolean;
  readonly compositeStrCap?: number | null;
  readonly isCrossbow?: boolean;
  readonly isFirearm?: boolean;
  readonly firearmEra?: "early" | "advanced" | null;
  readonly isTouch?: boolean;
  readonly isRayOrSpellTouch?: boolean;
  readonly isSplash?: boolean;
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
  readonly activeOptions?: ReadonlySet<string> | readonly string[];
  readonly weaponChoices?: Readonly<Record<string, readonly string[]>>;
  readonly enabledManeuvers?: readonly CombatManeuverId[];
  readonly unarmedDamageDie?: string;
  readonly improvedUnarmedStrike?: boolean;
  readonly shadowed?: readonly ShadowedModifierDiagnostic[];
  readonly preparedState?: PreparedActorState | PipelineStage4State;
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
  readonly activeOptions: ReadonlySet<string>;
  readonly weaponChoices: Readonly<Record<string, readonly string[]>>;
  readonly enabledManeuvers: readonly CombatManeuverId[];
  readonly unarmedDamageDie: string | null;
  readonly improvedUnarmedStrike: boolean;
  readonly baseShadowed: readonly ShadowedModifierDiagnostic[];
  readonly stage4: PipelineStage4State | null;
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
  readonly isComposite: boolean;
  readonly compositeStrCap: number | null;
  readonly isCrossbow: boolean;
  readonly isFirearm: boolean;
  readonly firearmEra: "early" | "advanced" | null;
  readonly isTouch: boolean;
  readonly isRayOrSpellTouch: boolean;
  readonly isSplash: boolean;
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
  const firearmEra: "early" | "advanced" | null = !isFirearm
    ? null
    : (item.firearmEra
      ?? (/\b(?:revolver|rifle|shotgun|pepperbox\s+rifle|advanced)\b/i.test(item.name)
        || baseTypes.some((bt) => /\b(?:revolver|rifle|shotgun|advanced)\b/i.test(bt))
        ? "advanced"
        : "early"));
  const isTouch = Boolean(item.isTouch || isFirearm || isSplash || item.isRayOrSpellTouch);
  const isRayOrSpellTouch = Boolean(
    item.isRayOrSpellTouch
    || (Boolean(item.isTouch) && !isFirearm && !isSplash && (weaponSubtype === "ranged" || /\b(?:ray|touch\s+spell)\b/i.test(item.name))),
  );
  const isReachWeapon = Boolean(
    item.isReachWeapon || properties.has("rch") || properties.has("reach"),
  );
  const actionBonus = typeof item.actionBonus === "number" && Number.isFinite(item.actionBonus)
    ? Math.trunc(item.actionBonus)
    : 0;
  const isSpeedWeapon = Boolean(
    item.isSpeedWeapon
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
  const limbId = typeof item.limbId === "string" && item.limbId.trim().length > 0 ? item.limbId.trim() : null;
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
  const naturalPrimary = item.naturalPrimary ?? firstAction?.naturalAttack?.primary ?? true;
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
    isComposite,
    compositeStrCap: item.compositeStrCap ?? null,
    isCrossbow,
    isFirearm,
    firearmEra,
    isTouch,
    isRayOrSpellTouch,
    isSplash,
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

    // Collect attacker DR bypass traits for Bestiary UMR natural-attack inheritance (RE-008)
    const attackerDrTraits = new Set<string>(direct?.attackerDrTraits ?? []);
    for (const dr of s3.defenses.dr) {
      for (const trait of dr.bypassTraits) {
        attackerDrTraits.add(trait);
      }
    }

    const statReps: Partial<Record<"attack:melee" | "attack:ranged" | "damage:melee" | "damage:ranged" | "cmb", AbilityKey>> = {
      ...(direct?.statReplacements ?? {}),
    };
    for (const key of ["attack:melee", "attack:ranged", "damage:melee", "damage:ranged", "cmb"] as const) {
      const rep = s3.statReplacements.get(key);
      if (rep && statReps[key] === undefined) {
        statReps[key] = rep.effectiveAbility;
      }
    }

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
      activeOptions,
      weaponChoices: direct?.weaponChoices ?? {},
      enabledManeuvers: direct?.enabledManeuvers ?? [],
      unarmedDamageDie: direct?.unarmedDamageDie ?? null,
      improvedUnarmedStrike: Boolean(
        direct?.improvedUnarmedStrike
        || activeOptions.has("feat:improved-unarmed-strike")
        || activeOptions.has("self:feat:improved-unarmed-strike"),
      ),
      baseShadowed: direct?.shadowed ?? s3.shadowed,
      stage4,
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
    attackerDrTraits: actor.attackerDrTraits ?? [],
    activeOptions,
    weaponChoices: actor.weaponChoices ?? {},
    enabledManeuvers: actor.enabledManeuvers ?? [],
    unarmedDamageDie: actor.unarmedDamageDie ?? null,
    improvedUnarmedStrike: Boolean(
      actor.improvedUnarmedStrike
      || activeOptions.has("feat:improved-unarmed-strike")
      || activeOptions.has("self:feat:improved-unarmed-strike"),
    ),
    baseShadowed: actor.shadowed ?? [],
    stage4: null,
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
    ?? hasAnyOption(optionSet, ["self:mode:flurry-of-blows", "attack:flurry-of-blows", "flurry-of-blows"]);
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
    attackerDrTraits: input.attackerDrTraits,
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
    || (domain === "melee" && (norm === "melee" || norm === "melee-attack" || norm === "attack:melee"))
    || (domain === "ranged" && (norm === "ranged" || norm === "ranged-attack" || norm === "attack:ranged"));
  if (atkMatch) return "attack";

  const dmgMatch = norm === "damage"
    || norm === "weapon-damage"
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

  const strikeTags: string[] = [
    isRangedLike ? "attack:ranged" : "attack:melee",
    `attack:grip:${grip}`,
    `attack:category:${category}`,
    `item:id:${item.id}`,
    `weapon:id:${item.id}`,
    `item:subtype:${item.weaponSubtype}`,
    `weapon:subtype:${item.weaponSubtype}`,
  ];
  if (item.isFirearm) {
    strikeTags.push("attack:firearm-touch", "weapon:firearm");
    if (item.firearmEra) strikeTags.push(`weapon:firearm:${item.firearmEra}`);
  } else if (isTouchStrike) {
    strikeTags.push("attack:touch");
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

  const attackEntries: BonusLedgerEntry[] = [];
  const damageEntries: BonusLedgerEntry[] = [];

  // 1. Base Attack Bonus
  if (actor.bab !== 0) {
    attackEntries.push({
      target: atkLedgerTarget,
      value: actor.bab,
      bonusType: "untyped",
      sourceTag: "actor:bab",
      sourceLabel: "Base Attack Bonus",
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
      dmgAbilityValue = rawMod > 0 ? Math.floor(rawMod * mult) : rawMod;
      dmgAbilityLabel = mult === 1 ? dmgAbility.toUpperCase() : `${dmgAbility.toUpperCase()} (${mult}×)`;
    } else {
      dmgAbilityValue = 0;
    }
  } else if (item.isSplash) {
    // PF1e CRB p. 158: Splash weapons (Acid, Alchemist's Fire) do not add STR to damage.
    dmgAbility = null;
    dmgAbilityValue = 0;
  } else if (contextDmgRep) {
    dmgAbility = contextDmgRep.effectiveAbility;
    dmgAbilityValue = contextDmgRep.effectiveMod;
    dmgAbilityLabel = dmgAbility.toUpperCase();
  } else if (actor.statReplacements[dmgRepKey]) {
    dmgAbility = actor.statReplacements[dmgRepKey]!;
    dmgAbilityValue = actor.abilityMods[dmgAbility] ?? 0;
    dmgAbilityLabel = dmgAbility.toUpperCase();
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
    const agileEligible = isWeaponAgile(item) && (isWeaponFinessable(item) || isUnarmed);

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
      // Light weapons cannot gain 1.5x Str when held two-handed (CRB p. 141)
      if (grip === "2h" && item.weaponSubtype !== "light" && !isUnarmed) {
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
  const baneActive = isBaneMatched(item, flags.optionSet);
  const furiousActive = item.isFurious && flags.raging;
  const situationalEnhBonus = (baneActive ? 2 : 0) + (furiousActive ? 2 : 0);
  const mercifulActive = item.isMerciful
    && item.mercifulActive !== false
    && !hasAnyOption(flags.optionSet, ["weapon:merciful:off", "attack:merciful:off", "merciful:off"]);
  const weaponOwnEffectiveEnh = item.enh + situationalEnhBonus;
  const ammoEnh = item.ammo?.enh ?? 0;
  const effectiveEnh = Math.max(weaponOwnEffectiveEnh, ammoEnh);
  const enhLabelParts: string[] = [];
  if (weaponOwnEffectiveEnh >= ammoEnh) {
    if (item.enh > 0) enhLabelParts.push(`+${item.enh}`);
    if (baneActive) enhLabelParts.push("Bane +2");
    if (furiousActive) enhLabelParts.push("Furious +2");
  }
  const enhSourceLabel = situationalEnhBonus > 0 && weaponOwnEffectiveEnh >= ammoEnh
    ? `Enhancement (+${effectiveEnh}, ${enhLabelParts.join(" + ")})`
    : `Enhancement (+${effectiveEnh})`;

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
    const proj = projectRuleTargetForStrike(entry.target, atkDomainTarget);
    if (proj === "attack") {
      attackEntries.push({ ...entry, target: atkLedgerTarget });
    } else if (proj === "damage") {
      damageEntries.push({ ...entry, target: dmgLedgerTarget });
    }
  }

  // 9. Stage 5 Pipeline & Item FlatModifier Rules
  for (let i = 0; i < flatEnvelopes.length; i += 1) {
    const env = flatEnvelopes[i]!;
    const evaluated = evaluateFlatModifier(env.rule, strikeContext, rollData, {
      rulesetVariant: actor.rulesetVariant,
      defaultSourceTag: env.sourceTag,
      defaultSourceLabel: env.sourceLabel,
    });
    for (let j = 0; j < evaluated.length; j += 1) {
      const ev = evaluated[j]!;
      const proj = projectRuleTargetForStrike(ev.target, atkDomainTarget);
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

  // PF1e Ultimate Magic p. 10 (Arcane Pool): stacks with a weapon's permanent enhancement bonus
  // up to a maximum of +5, without stacking with external spell enhancement buffs (Magic Weapon / GMW).
  const isArcanePoolTag = (tag: string): boolean => tag.startsWith("class:magus:arcane-pool:");
  const arcanePoolAtk = attackEntries.reduce(
    (max, entry) => (entry.bonusType === "enhancement" && entry.value > max && isArcanePoolTag(entry.sourceTag) ? entry.value : max),
    0,
  );
  const arcanePoolDmg = damageEntries.reduce(
    (max, entry) => (entry.bonusType === "enhancement" && entry.value > max && isArcanePoolTag(entry.sourceTag) ? entry.value : max),
    0,
  );
  const arcanePoolBonus = Math.min(arcanePoolAtk, arcanePoolDmg);
  const poolWithWeapon = Math.min(5, item.enh + arcanePoolBonus) + situationalEnhBonus;
  const stackedWeaponEnh = arcanePoolBonus > 0
    ? Math.max(effectiveEnh, poolWithWeapon)
    : effectiveEnh;
  const weaponTierEnh = arcanePoolBonus > 0
    ? Math.max(item.enh + situationalEnhBonus, poolWithWeapon)
    : item.enh + situationalEnhBonus;
  if (arcanePoolBonus > 0) {
    const ownEnhTag = `weapon:enh:${item.id}`;
    const ownMwTag = `weapon:masterwork:${item.id}`;
    const replaceWithStackedEnh = (list: BonusLedgerEntry[], target: string): void => {
      for (let idx = list.length - 1; idx >= 0; idx -= 1) {
        const tag = list[idx]!.sourceTag;
        if (isArcanePoolTag(tag) || tag === ownEnhTag || tag === ownMwTag) {
          list.splice(idx, 1);
        }
      }
      const baseWithPool = Math.min(5, item.enh + arcanePoolBonus);
      const appliedPool = Math.max(0, Math.min(arcanePoolBonus, baseWithPool - item.enh));
      const parts: string[] = [];
      if (item.enh > 0) parts.push(`Enhancement (+${item.enh})`);
      if (appliedPool > 0) parts.push(`Arcane Pool (+${appliedPool})`);
      if (baneActive) parts.push("Bane (+2)");
      if (furiousActive) parts.push("Furious (+2)");
      list.push({
        target,
        value: stackedWeaponEnh,
        bonusType: "enhancement",
        sourceTag: ownEnhTag,
        sourceLabel: parts.length > 0
          ? (appliedPool < arcanePoolBonus
              ? `${parts.join(" + ")} (pool capped at +${baseWithPool})`
              : parts.join(" + "))
          : `Arcane Pool (+${stackedWeaponEnh})`,
      });
    };
    replaceWithStackedEnh(attackEntries, atkLedgerTarget);
    replaceWithStackedEnh(damageEntries, dmgLedgerTarget);
  }

  // 10. Combat Stances & Situational Roll Options (skip built-in fallback if already supplied by a Rule Element)
  const existingAtkTags = new Set<string>(attackEntries.map((e) => e.sourceTag.trim().toLowerCase()));
  const existingDmgTags = new Set<string>(damageEntries.map((e) => e.sourceTag.trim().toLowerCase()));
  const addAtkIfAbsent = (entry: BonusLedgerEntry): void => {
    const key = entry.sourceTag.trim().toLowerCase();
    if (!existingAtkTags.has(key)) {
      attackEntries.push(entry);
      existingAtkTags.add(key);
    }
  };
  const addDmgIfAbsent = (entry: BonusLedgerEntry): void => {
    const key = entry.sourceTag.trim().toLowerCase();
    if (!existingDmgTags.has(key)) {
      damageEntries.push(entry);
      existingDmgTags.add(key);
    }
  };

  const babStep = 1 + Math.floor(Math.max(0, actor.bab) / 4);

  // Power Attack / Risky Strike (melee, natural, unarmed)
  if (!isRangedLike && (flags.powerAttack || flags.riskyStrike)) {
    const isRisky = flags.riskyStrike && !flags.powerAttack;
    const label = isRisky ? "Risky Strike" : "Power Attack";
    const srcTag = isRisky ? "mode:risky-strike" : "mode:power-attack";
    const paPenalty = -babStep;
    const basePaDmg = 2 * babStep;

    const isTwoHandedScale = (grip === "2h" && item.weaponSubtype !== "light" && !isUnarmed)
      || (isNatural && params.soleNaturalAttack && !flags.mixedNaturalRoutine);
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
      sourceTag: srcTag,
      sourceLabel: label,
    });
    addDmgIfAbsent({
      target: dmgLedgerTarget,
      value: paDamage,
      bonusType: "untyped",
      sourceTag: srcTag,
      sourceLabel: isTwoHandedScale ? `${label} (2H)` : (isOffhandScale ? `${label} (0.5×)` : label),
    });
  } else if (!isRangedLike && flags.piranhaStrike && (item.weaponSubtype === "light" || isUnarmed)) {
    const psPenalty = -babStep;
    const basePsDmg = 2 * babStep;
    const psDamage = grip === "offhand" ? Math.floor(basePsDmg * 0.5) : basePsDmg;
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: psPenalty,
      bonusType: "penalty",
      sourceTag: "mode:piranha-strike",
      sourceLabel: "Piranha Strike",
    });
    addDmgIfAbsent({
      target: dmgLedgerTarget,
      value: psDamage,
      bonusType: "untyped",
      sourceTag: "mode:piranha-strike",
      sourceLabel: "Piranha Strike",
    });
  }

  // Deadly Aim / EitR Ranged Risky Strike (ranged / thrown / firearm touch; blocked on rays — Master Spec v2.5 L3.1 & L3.3)
  if (isRangedLike && flags.deadlyAim && !isRayOrSpellTouch) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -babStep,
      bonusType: "penalty",
      sourceTag: "mode:deadly-aim",
      sourceLabel: "Deadly Aim",
    });
    addDmgIfAbsent({
      target: dmgLedgerTarget,
      value: 2 * babStep,
      bonusType: "untyped",
      sourceTag: "mode:deadly-aim",
      sourceLabel: "Deadly Aim",
    });
  } else if (
    isRangedLike
    && flags.riskyStrike
    && actor.rulesetVariant === "eitr_2021"
    && !isRayOrSpellTouch
  ) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -babStep,
      bonusType: "penalty",
      sourceTag: "mode:risky-strike",
      sourceLabel: "Risky Strike",
    });
    addDmgIfAbsent({
      target: dmgLedgerTarget,
      value: 2 * babStep,
      bonusType: "untyped",
      sourceTag: "mode:risky-strike",
      sourceLabel: "Risky Strike",
    });
  }

  // Point-Blank Shot (ranged / thrown within 30 ft)
  if (isRangedLike && flags.pointBlankShot) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: 1,
      bonusType: "untyped",
      sourceTag: "feat:point-blank-shot",
      sourceLabel: "Point-Blank Shot",
    });
    addDmgIfAbsent({
      target: dmgLedgerTarget,
      value: 1,
      bonusType: "untyped",
      sourceTag: "feat:point-blank-shot",
      sourceLabel: "Point-Blank Shot",
    });
  }

  // Haste (+1 attack bonus on all weapon/natural attacks; same-source deduplicated with spell:haste)
  if (flags.haste) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: 1,
      bonusType: "untyped",
      sourceTag: "spell:haste",
      sourceLabel: "Haste",
    });
  }

  // Rapid Shot (-2 to all ranged attacks in full attack + 1 extra top-BAB arrow)
  if (isRangedLike && flags.rapidShot) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -2,
      bonusType: "penalty",
      sourceTag: "mode:rapid-shot",
      sourceLabel: "Rapid Shot",
    });
  }

  // Flanking (+2 melee), Menacing (+2 additional while flanking -> +4 total), Charge (+2 melee), High Ground (+1 melee)
  if (!isRangedLike && flags.flanking) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: 2,
      bonusType: "untyped",
      sourceTag: "situation:flanking",
      sourceLabel: "Flanking",
    });
    if (item.isMenacing) {
      addAtkIfAbsent({
        target: atkLedgerTarget,
        value: 2,
        bonusType: "untyped",
        sourceTag: "weapon:menacing",
        sourceLabel: "Menacing (Flanking)",
      });
    }
  }
  if (!isRangedLike && flags.charge) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: 2,
      bonusType: "untyped",
      sourceTag: "situation:charge",
      sourceLabel: "Charge",
    });
  }
  if (!isRangedLike && flags.highGround) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: 1,
      bonusType: "untyped",
      sourceTag: "situation:high-ground",
      sourceLabel: "Higher Ground",
    });
  }

  // Fighting Defensively (-4 attack) / Combat Expertise (-step attack)
  if (flags.fightingDefensively) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -4,
      bonusType: "penalty",
      sourceTag: "mode:fighting-defensively",
      sourceLabel: "Fighting Defensively",
    });
  }
  if (flags.combatExpertisePenalty > 0) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -flags.combatExpertisePenalty,
      bonusType: "penalty",
      sourceTag: "mode:combat-expertise",
      sourceLabel: "Combat Expertise",
    });
  } else if (flags.defensiveStancePenalty > 0 && !isRangedLike) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -flags.defensiveStancePenalty,
      bonusType: "penalty",
      sourceTag: "mode:defensive-stance",
      sourceLabel: "Defensive Stance",
    });
  }

  // Magus Spell Combat (-2 attack penalty; requires a free off-hand — Master Spec v2.5 L3.3)
  const spellCombatFreeHandOk = !isRangedLike && !isNatural && grip !== "2h" && !params.hasOffhandWeapon;
  if (flags.spellCombat && spellCombatFreeHandOk) {
    addAtkIfAbsent({
      target: atkLedgerTarget,
      value: -2,
      bonusType: "penalty",
      sourceTag: "mode:spell-combat",
      sourceLabel: "Spell Combat",
    });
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
  if (twfAppliesToThisStrike) {
    const offLight = isThrownTwfEligible
      ? true
      : (grip === "offhand"
          ? (flags.offhandLightOverride ?? isWeaponLightForOffhand(item))
          : params.offhandIsLight);

    let twfPenalty: number;
    if (flags.hasTwfFeat) {
      twfPenalty = offLight ? -2 : -4;
    } else if (grip === "offhand") {
      twfPenalty = offLight ? -8 : -10;
    } else {
      twfPenalty = offLight ? -4 : -6;
    }

    attackEntries.push({
      target: atkLedgerTarget,
      value: twfPenalty,
      bonusType: "penalty",
      sourceTag: "mode:two-weapon-fighting",
      sourceLabel: grip === "offhand"
        ? (offLight ? "Two-Weapon Fighting (Off-Hand Light)" : "Two-Weapon Fighting (Off-Hand)")
        : (offLight ? "Two-Weapon Fighting (Light Off-Hand)" : "Two-Weapon Fighting"),
    });
  }

  // Resolve Attack & Damage via pure algebraic BonusLedger!
  const atkResolution = resolveBonusLedger(atkLedgerTarget, attackEntries);
  const dmgResolution = resolveBonusLedger(dmgLedgerTarget, damageEntries);

  const topAttackBonus = atkResolution.total;
  const flatDamageTotal = dmgResolution.total;

  // 11. Build Exact Attack Chips & Iterative Progression
  const chips: StrikeAttackChip[] = [];
  const manyshotActiveOnFirst = isBow && flags.manyshot;

  if (isNatural) {
    // Natural attacks NEVER receive BAB iteratives (CRB p. 182)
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
    // Master Spec v2.5 L3.2 ([PF1-RAW]): Haste grants at most 1 extra attack per full-attack routine
    // (never stacking with Speed) on primary OR secondary natural attacks, preserving the weapon's
    // exact resolved routine modifiers (e.g. -5 / -2 Multiattack + 0.5x Str) plus Haste's +1 attack.
    if ((flags.haste || item.isSpeedWeapon) && params.grantHasteExtraAttack !== false) {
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
      || (item.isSpeedWeapon && !flags.haste && !params.primaryHasSpeed);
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
  } else {
    // Standard manufactured / ranged / unarmed BAB iterative progression (+6/+11/+16)
    const babOffsets = computeBabIteratives(actor.bab);
    // Furious Focus (APG p. 161): first 2H Power Attack / Risky Strike swing ignores the attack penalty!
    const furiousFocusFirstSwingBonus =
      !isRangedLike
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

    if (isRangedLike && flags.rapidShot) {
      chips.push({
        index: chips.length,
        bonus: topAttackBonus,
        formattedBonus: formatSignedBonus(topAttackBonus),
        kind: "rapid-shot",
        tag: "Rapid",
        projectiles: 1,
      });
    }

    // Thrown TWF / ITWF / GTWF off-hand throws (e.g. Fast Bombs / Thrown Daggers)
    if (isThrownTwfEligible && flags.twfActive) {
      chips.push({
        index: chips.length,
        bonus: topAttackBonus,
        formattedBonus: formatSignedBonus(topAttackBonus),
        kind: "offhand",
        tag: "TWF",
        projectiles: 1,
      });
      if (flags.hasItwfFeat) {
        chips.push({
          index: chips.length,
          bonus: topAttackBonus - 5,
          formattedBonus: formatSignedBonus(topAttackBonus - 5),
          kind: "offhand",
          tag: "ITWF",
          projectiles: 1,
        });
      }
      if (flags.hasGtwfFeat) {
        chips.push({
          index: chips.length,
          bonus: topAttackBonus - 10,
          formattedBonus: formatSignedBonus(topAttackBonus - 10),
          kind: "offhand",
          tag: "GTWF",
          projectiles: 1,
        });
      }
    }

    // Flurry of Blows (Unchained Monk / Brawler): +1 extra attack at highest BAB on unarmed/monk weapons
    const isFlurryEligible = flags.flurryOfBlows && (
      isUnarmed
      || item.properties.has("mnk")
      || item.properties.has("monk")
      || item.weaponGroups.some((g) => g.toLowerCase() === "monk")
    );
    if (isFlurryEligible) {
      chips.push({
        index: chips.length,
        bonus: topAttackBonus,
        formattedBonus: formatSignedBonus(topAttackBonus),
        kind: "primary",
        tag: "Flurry",
        projectiles: 1,
      });
    }

    // Haste and Speed never stack: grant at most 1 bonus attack at highest BAB
    if (flags.haste || item.isSpeedWeapon) {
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

  // 12. Damage Dice Evaluation (Size steps, overrideBaseDie, elemental/precision dice)
  const dmgDiceRes = evaluateDamageDice(damageDiceRules, strikeContext, rollData, {
    rulesetVariant: actor.rulesetVariant,
    selectorFilter: isRangedLike ? "ranged-damage" : "melee-damage",
    polymorphActive: Boolean(actor.activePolymorph),
  });

  const rawBaseDie = dmgDiceRes.overrideBaseDie ?? item.damageDice;
  const effectiveBaseDie = dmgDiceRes.totalSizeSteps !== 0
    ? stepDamageDie(rawBaseDie, dmgDiceRes.totalSizeSteps)
    : rawBaseDie;

  const baseDamageFormula = formatDamagePartFormula(effectiveBaseDie, flatDamageTotal);
  const damageParts: StrikeDamagePart[] = [
    {
      formula: baseDamageFormula,
      dice: effectiveBaseDie,
      flat: flatDamageTotal,
      damageTypes: item.damageTypes,
      category: "weapon-base",
      multiplyOnCrit: true,
      ...(mercifulActive ? { nonlethal: true } : {}),
      label: item.name,
    },
  ];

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
  if (item.isVicious && !seenQualityLabels.has("vicious")) {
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

  for (let i = 0; i < dmgDiceRes.extraDice.length; i += 1) {
    const extra = dmgDiceRes.extraDice[i]!;
    if (extra.category === "vital-strike") {
      // Master Spec v2.5 L3.5: compute Vital Strike extra dice from actual post-size weapon dice (never hardcoded "d8")
      const baseDieMatch = /^(\d+)d(\d+)$/i.exec(effectiveBaseDie.trim());
      const extraRolls = Math.max(1, Math.floor(extra.diceNumber || 1));
      const vsFormula = baseDieMatch
        ? `${Number.parseInt(baseDieMatch[1]!, 10) * extraRolls}d${baseDieMatch[2]!}`
        : effectiveBaseDie;
      damageParts.push({
        formula: vsFormula,
        dice: vsFormula,
        flat: 0,
        damageTypes: item.damageTypes,
        category: "vital-strike",
        multiplyOnCrit: false,
        label: extra.sourceLabel,
      });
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

  // Synthesize Vital Strike / Improved Vital Strike / Greater Vital Strike extra weapon dice when active
  // and not already provided by an explicit `DamageDice` Rule Element (CRB p. 136).
  if (flags.vitalStrikeTier > 0 && !damageParts.some((p) => p.category === "vital-strike")) {
    const baseDieMatch = /^(\d+)d(\d+)/i.exec(effectiveBaseDie.trim());
    if (baseDieMatch) {
      const vsCount = Number.parseInt(baseDieMatch[1]!, 10) * flags.vitalStrikeTier;
      const vsFormula = `${vsCount}d${baseDieMatch[2]!}`;
      const vsLabel = flags.vitalStrikeTier === 3
        ? "Greater Vital Strike"
        : (flags.vitalStrikeTier === 2 ? "Improved Vital Strike" : "Vital Strike");
      damageParts.push({
        formula: vsFormula,
        dice: vsFormula,
        flat: 0,
        damageTypes: item.damageTypes,
        category: "vital-strike",
        multiplyOnCrit: false,
        label: vsLabel,
      });
    }
  }

  // 13. Critical Spec Evaluation (Keen + Improved Critical never double-stack; broken forces 20/x2)
  const localCritRules: CriticalSpecRule[] = [...critSpecRules];
  if (item.keen) {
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

  const critRes = item.broken
    ? {
      effectiveThreatMin: 20,
      effectiveMultiplier: 2,
      confirmBonus: 0,
      shadowedThreatExpansions: [] as readonly { source: string; shadowedBy: string }[],
    }
    : evaluateCriticalSpec(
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
  const baseWeaponBypassSpec: StrikeWeaponBypassSpec = {
    damageTypes: item.damageTypes,
    enh: weaponTierEnh,
    bakedAttackEnh: Math.max(stackedWeaponEnh, isMasterworkAny ? 1 : 0, externalEnhAttack),
    bakedDamageEnh: Math.max(stackedWeaponEnh, externalEnhDamage),
    externalEnhAttack,
    externalEnhDamage,
    masterwork: isMasterworkWeapon,
    materials: item.materials,
    alignments: item.alignments,
    specialQualities: item.specialQualities,
    isNaturalAttack: isNatural,
    attackerDrTraits: actor.attackerDrTraits,
    isMagical: weaponTierEnh >= 1 || isExternallyMagical,
    ...(grip === "ranged" ? { isProjectileLauncher: true } : {}),
    ...(item.isBrilliantEnergy
      ? { ignoresArmorAndShieldAC: true, cannotHarmConstructsOrUndead: true }
      : {}),
  };
  const { drBypassTraits, isActualAdamantine } = collectDrBypassTraits({
    ...baseWeaponBypassSpec,
    ammo: item.ammo,
    isMagical: weaponTierEnh >= 1 || (item.ammo?.enh ?? 0) >= 1 || isExternallyMagical,
  });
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
  if (item.isBrilliantEnergy) traits.add("brilliant-energy");
  if (isUnarmed) {
    traits.add("unarmed");
    if (!actor.improvedUnarmedStrike) traits.add("nonlethal");
  }
  if (isNatural) {
    traits.add("natural");
    traits.add(isEffectiveSecondaryNatural ? "secondary" : "primary");
  }
  if (item.isFirearm) traits.add("touch-first-increment");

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

  return {
    id: `strike:${item.id}`,
    label: item.name,
    sourceItemId: item.id,
    sourceType,
    category,
    ...(item.img !== undefined ? { img: item.img } : {}),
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
    isActualAdamantine,
    ...(isActualAdamantine ? { ignoresHardnessBelow: 20 } : {}),
    ...(item.isVicious ? { selfBacklashFormula: "1d6" } : {}),
    ...(mercifulActive ? { nonlethal: true } : {}),
    ...(item.isSpeedWeapon ? { hasSpeedWeapon: true } : {}),
    ...(item.isBrilliantEnergy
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
    ...(isNatural ? { isNaturalPrimary: !isEffectiveSecondaryNatural } : {}),
    manyshotFirstStrike: manyshotActiveOnFirst,
    clusteredShots: isRangedLike && flags.clusteredShots,
    rangeIncrementFt: isRangedLike ? item.rangeIncrementFt : null,
    reachFt,
    minReachFt,
    ...(item.onHitConditions.length > 0 ? { onHitConditions: item.onHitConditions } : {}),
    shadowed,
    breakdown: {
      attackTotal: topAttackBonus,
      attackModifiers: atkResolution.winningModifiers,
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

  // CMB Ability: Str by default; Dex with Agile Maneuvers or EitR 2021 finesse weapon
  let cmbAbility: AbilityKey = "str";
  const contextCmbRep = statRepRes.byTarget.get("cmb");
  const eitrFinesseManeuver = actor.rulesetVariant === "eitr_2021"
    && WEAPON_BASED_MANEUVERS.has(maneuverId)
    && primaryMeleeWeapon !== null
    && isWeaponFinessable(primaryMeleeWeapon);

  if (contextCmbRep) {
    cmbAbility = contextCmbRep.effectiveAbility;
  } else if (actor.statReplacements.cmb) {
    cmbAbility = actor.statReplacements.cmb;
  } else if ((flags.agileManeuvers || eitrFinesseManeuver) && actor.abilityMods.dex > actor.abilityMods.str) {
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

  if (actor.cmbBonus !== 0) {
    entries.push({
      target: "cmb",
      value: actor.cmbBonus,
      bonusType: "untyped",
      sourceTag: "actor:cmb-bonus",
      sourceLabel: "CMB Bonus",
    });
  }

  // Master Spec v2.5 L3.5: Grant weapon bonuses for trip/disarm/sunder OR any maneuver matching a
  // weapon's explicit maneuver trait; PF1 RAW grants +2 untyped bonus on Disarm for disarm weapons,
  // while Trip grants drop-to-avoid-counter-trip eligibility (NOT an untyped +2).
  const weaponHasManeuverTrait = (wep: NormalizedStrikeItem | null, mid: CombatManeuverId): boolean => {
    if (!wep) return false;
    const aliases: Readonly<Record<string, readonly string[]>> = {
      trip: ["trp", "trip"],
      disarm: ["dis", "disarm"],
      sunder: ["snd", "sunder"],
      grapple: ["grp", "grapple"],
      reposition: ["rep", "reposition"],
      bullRush: ["bull-rush", "bullrush"],
      drag: ["drag"],
      dirtyTrick: ["dirty-trick", "dirtytrick"],
    };
    const keys = aliases[mid] ?? [mid.toLowerCase()];
    for (const k of keys) {
      if (wep.properties.has(k)) return true;
      if (wep.specialQualities.some((q) => q.trim().toLowerCase() === k)) return true;
    }
    return false;
  };
  const hasExplicitManeuverTrait = weaponHasManeuverTrait(primaryMeleeWeapon, maneuverId);
  if ((WEAPON_BASED_MANEUVERS.has(maneuverId) || hasExplicitManeuverTrait) && primaryMeleeWeapon) {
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

  if (flags.haste) {
    entries.push({
      target: "cmb",
      value: 1,
      bonusType: "untyped",
      sourceTag: "spell:haste",
      sourceLabel: "Haste",
    });
  }
  if (flags.flanking) {
    entries.push({
      target: "cmb",
      value: 2,
      bonusType: "untyped",
      sourceTag: "situation:flanking",
      sourceLabel: "Flanking",
    });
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
  const effectiveOffhandLight = flags.offhandLightOverride ?? detectedOffhandIsLight ?? true;

  // Detect redundant legacy Attack clones matching equipped weapons
  const redundantMatches = flags.hideRedundantLegacyAttacks
    ? detectRedundantLegacyAttacks(items)
    : [];
  const redundantLegacyIds = new Set<string>(redundantMatches.map((m) => m.legacyAttackId));

  const strikes: UnifiedStrikeViewModel[] = [];

  // 2. Synthesize equipped weapon strikes
  for (let i = 0; i < equippedWeapons.length; i += 1) {
    const wep = equippedWeapons[i]!;
    const grip = weaponGrips.get(wep.id) ?? resolveEffectiveGrip(wep, flags.gripOverrides);
    const category: StrikeCategory = grip === "ranged" || grip === "thrown" ? "ranged" : "melee";
    const availableGrips = deriveAvailableGrips(wep);

    strikes.push(
      synthesizeWeaponLikeStrike({
        item: wep,
        sourceType: "weapon",
        category,
        grip,
        availableGrips,
        actor,
        flags,
        offhandIsLight: effectiveOffhandLight,
        hasPrimaryWeapon: hasPrimaryMeleeWeapon,
        hasOffhandWeapon,
        primaryHasSpeed,
        soleNaturalAttack: false,
      }),
    );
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
    const grip = resolveEffectiveGrip(atk, flags.gripOverrides);
    const category: StrikeCategory = grip === "ranged" || grip === "thrown" ? "ranged" : "melee";
    strikes.push(
      synthesizeWeaponLikeStrike({
        item: atk,
        sourceType: "legacy-attack",
        category,
        grip,
        availableGrips: deriveAvailableGrips(atk),
        actor,
        flags,
        offhandIsLight: effectiveOffhandLight,
        hasPrimaryWeapon: hasPrimaryMeleeWeapon,
        hasOffhandWeapon,
        primaryHasSpeed,
        soleNaturalAttack: false,
      }),
    );
  }

  // 4. Synthesize active natural attacks (both PolymorphForm natural attacks and innate natural attack items)
  // Master Spec v2.5 L3.2 (CombatRules.lean:53-60, limbExclusivityLegal): reject natural attacks whose
  // `limbId` is occupied by a manufactured weapon/shield in the routine OR duplicates another natural limb.
  const occupiedLimbs = new Set<string>(flags.occupiedLimbIds);
  if (flags.mixedNaturalRoutine) {
    for (let i = 0; i < equippedWeapons.length; i += 1) {
      const wep = equippedWeapons[i]!;
      if (wep.limbId) occupiedLimbs.add(wep.limbId);
      const grip = weaponGrips.get(wep.id);
      if (grip === "2h") {
        occupiedLimbs.add("hand-main");
        occupiedLimbs.add("hand-off");
      } else if (grip === "1h") {
        occupiedLimbs.add("hand-main");
      } else if (grip === "offhand") {
        occupiedLimbs.add("hand-off");
      }
    }
  }

  const naturalItems: { readonly item: NormalizedStrikeItem; readonly sourceType: "natural" | "polymorph-natural" }[] = [];
  const usedNaturalLimbs = new Set<string>();

  const pushIfLimbAvailable = (
    entry: { readonly item: NormalizedStrikeItem; readonly sourceType: "natural" | "polymorph-natural" },
  ): void => {
    const limb = entry.item.limbId;
    if (limb) {
      if (occupiedLimbs.has(limb) || usedNaturalLimbs.has(limb)) return;
      usedNaturalLimbs.add(limb);
    }
    naturalItems.push(entry);
  };

  if (actor.activePolymorph?.naturalAttacks && actor.activePolymorph.naturalAttacks.length > 0) {
    for (let i = 0; i < actor.activePolymorph.naturalAttacks.length; i += 1) {
      const na = actor.activePolymorph.naturalAttacks[i]!;
      pushIfLimbAvailable({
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
      pushIfLimbAvailable({ sourceType: "natural", item: innateNaturals[i]! });
    }
  }

  const totalNaturalCount = naturalItems.reduce((sum, entry) => sum + entry.item.naturalCount, 0);
  const distinctNaturalTypes = new Set(
    naturalItems.map((entry) => entry.item.name.trim().toLowerCase().replace(/\s*\(×\d+\)\s*$/, "")),
  ).size;
  const isSoleNaturalAttack = naturalItems.length === 1 && totalNaturalCount === 1;
  const isSingleNaturalType = distinctNaturalTypes === 1 && totalNaturalCount > 1;
  let grantedNaturalHaste = false;
  const explicitHasteItemPresent = Boolean(
    flags.hasteAttackItemId && naturalItems.some((e) => e.item.id === flags.hasteAttackItemId),
  );

  for (let i = 0; i < naturalItems.length; i += 1) {
    const entry = naturalItems[i]!;
    // Master Spec v2.5 L3.2 ([PF1-RAW]): Haste grants at most 1 extra attack across the natural
    // routine on ANY natural attack (primary OR secondary), preferring `hasteAttackItemId` if set.
    const wantsHasteHere = explicitHasteItemPresent
      ? entry.item.id === flags.hasteAttackItemId
      : !grantedNaturalHaste;
    const grantHasteHere = wantsHasteHere && !grantedNaturalHaste;
    if (grantHasteHere && (flags.haste || entry.item.isSpeedWeapon)) {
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
        flags,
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
