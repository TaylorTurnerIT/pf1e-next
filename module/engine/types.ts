/**
 * Canonical shared TypeScript types for the PF1e-Next pure algebraic engine
 * and the 14 declarative PF1e Rule Elements.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 * Mirrors:
 * - docs/audit/pf1e_next_architecture.md
 * - formal/PF1e/BonusAlgebra.lean
 * - formal/PF1e/RuleOverride.lean
 */

export const ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type AbilityKey = (typeof ABILITY_KEYS)[number];

export const SAVE_KEYS = ["fort", "ref", "will"] as const;
export type SaveKey = (typeof SAVE_KEYS)[number];

export const SIZE_KEYS = [
  "fine",
  "dim",
  "tiny",
  "sm",
  "med",
  "lg",
  "huge",
  "grg",
  "col",
] as const;
export type SizeKey = (typeof SIZE_KEYS)[number];

/** Evaluated synchronously via the rules formula engine / RollPF.safeRollSync. */
export type FormulaString = string;

/**
 * Seven-tier PF1e Specific-Overrides-General precedence lattice.
 * Mirrors formal/PF1e/RuleOverride.lean and engine/overrides.py.
 */
export enum SpecificityTier {
  CORE_GENERAL = 0,
  SUBSYSTEM_DEFAULT = 1,
  CLASS_FEATURE = 2,
  ARCHETYPE_OVERRIDE = 3,
  FEAT_OR_SPELL_EXCEPTION = 4,
  SPECIFIC_ITEM_OR_TRAIT = 5,
  EXPLICIT_PROHIBITION_OR_ERRATA = 6,
}

export const SPECIFICITY_TIER_ORDER: readonly SpecificityTier[] = [
  SpecificityTier.CORE_GENERAL,
  SpecificityTier.SUBSYSTEM_DEFAULT,
  SpecificityTier.CLASS_FEATURE,
  SpecificityTier.ARCHETYPE_OVERRIDE,
  SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
  SpecificityTier.SPECIFIC_ITEM_OR_TRAIT,
  SpecificityTier.EXPLICIT_PROHIBITION_OR_ERRATA,
] as const;

/**
 * Complete 23 canonical PF1e bonus types mirroring formal/PF1e/BonusAlgebra.lean.
 */
export const PF1_CANONICAL_BONUS_TYPES = [
  "dodge",
  "untyped",
  "circumstance",
  "racial",
  "enhancement",
  "armorEnhancement",
  "shieldEnhancement",
  "naturalArmorEnhancement",
  "deflection",
  "naturalArmor",
  "armor",
  "shield",
  "resistance",
  "morale",
  "luck",
  "sacred",
  "profane",
  "insight",
  "competence",
  "alchemical",
  "size",
  "trait",
  "inherent",
] as const;

export type PF1CanonicalBonusType = (typeof PF1_CANONICAL_BONUS_TYPES)[number];

/**
 * Complete PF1e modifier type enumeration: all 23 canonical bonus types plus "penalty".
 */
export const PF1_BONUS_TYPES = [
  ...PF1_CANONICAL_BONUS_TYPES,
  "penalty",
] as const;

export type PF1BonusType = (typeof PF1_BONUS_TYPES)[number];

/**
 * Bonus types that stack across distinct sources per CRB p. 208 & BonusAlgebra.lean
 * (still subject to same-source and double-ability-mod deduplication guards).
 */
export const PF1_STACKING_BONUS_TYPES = [
  "dodge",
  "untyped",
  "circumstance",
  "racial",
] as const;

export type PF1StackingBonusType = (typeof PF1_STACKING_BONUS_TYPES)[number];

/**
 * Injective canonical rank matching formal/PF1e/BonusAlgebra.lean (`0..22`) plus `penalty` (`23`).
 */
export const PF1_BONUS_TYPE_RANK: Readonly<Record<PF1BonusType, number>> = Object.freeze({
  dodge: 0,
  untyped: 1,
  circumstance: 2,
  racial: 3,
  enhancement: 4,
  armorEnhancement: 5,
  shieldEnhancement: 6,
  naturalArmorEnhancement: 7,
  deflection: 8,
  naturalArmor: 9,
  armor: 10,
  shield: 11,
  resistance: 12,
  morale: 13,
  luck: 14,
  sacred: 15,
  profane: 16,
  insight: 17,
  competence: 18,
  alchemical: 19,
  size: 20,
  trait: 21,
  inherent: 22,
  penalty: 23,
});

/**
 * Distinguishes Paizo FAQ #v5748eaic9sgk untyped ability additions from typed bonuses derived from an ability.
 */
export type AbilityDerivation = "none" | "untypedAbilityMod" | "typedFromAbility";

/**
 * Canonical statistic targets mirroring formal/PF1e/BonusAlgebra.lean.
 */
export const STAT_TARGETS = [
  "ac",
  "attack",
  "damage",
  "fort",
  "ref",
  "will",
  "init",
  "cmb",
  "cmd",
  "str",
  "dex",
  "con",
  "int",
  "wis",
  "cha",
  "skill",
] as const;

export type StatTarget = (typeof STAT_TARGETS)[number];

export type RulesetScope = "always" | "paizo_1pp" | "eitr_2021";
export type RulesetVariant = "paizo_1pp" | "eitr_2021";

/**
 * Honest provenance default required across all generated and unverified rule data.
 */
export const DEFAULT_PROVENANCE = Object.freeze({
  original_book_verified: false as const,
  originalBookVerified: false as const,
});

export interface RuleCitation {
  book: string;
  page?: number;
  faqId?: string;
  originalBookVerified: false;
}

export function createRuleCitation(
  book: string,
  options?: { page?: number; faqId?: string },
): RuleCitation {
  return {
    book,
    ...(options?.page !== undefined ? { page: options.page } : {}),
    ...(options?.faqId !== undefined ? { faqId: options.faqId } : {}),
    originalBookVerified: false,
  };
}

export interface BracketEntry<T = number | FormulaString> {
  start?: number;
  end?: number;
  value: T;
}

export interface BracketedValue<T = number | FormulaString> {
  field: string;
  brackets: BracketEntry<T>[];
}

export type PredicateStatement =
  | string
  | { and: PredicateStatement[] }
  | { or: PredicateStatement[] }
  | { not: PredicateStatement }
  | { nor: PredicateStatement[] }
  | { eq: [string, number | string] }
  | { gt: [string, number] }
  | { gte: [string, number] }
  | { lt: [string, number] }
  | { lte: [string, number] };

export interface RollContext {
  readonly options: ReadonlySet<string>;
  readonly values: ReadonlyMap<string, number | string>;
}

export interface ShadowedModifierDiagnostic {
  target: string;
  bonusType: PF1BonusType;
  lostValue: number;
  sourceLabel: string;
  sourceTag: string;
  shadowedByLabel: string;
  shadowedByTag: string;
  winningValue: number;
  reason: "non-stacking-type" | "same-source" | "same-ability-untyped" | "inherent-cap";
}

export type OverrideOutcome<T> =
  | { kind: "resolved"; tier: SpecificityTier; value: T }
  | { kind: "ambiguous-gm-ruling"; tier: SpecificityTier; tiedRuleIds: string[] }
  | { kind: "no-applicable-rule" };

/**
 * All 14 PF1e-Native Rule Element keys from docs/audit/pf1e_next_architecture.md.
 */
export const PF1_RULE_ELEMENT_KEYS = [
  "FlatModifier",
  "StatReplacement",
  "RollOption",
  "ChoiceSet",
  "GrantItem",
  "ArchetypeReplace",
  "DamageDice",
  "CriticalSpec",
  "ResistanceDR",
  "Aura",
  "PolymorphForm",
  "SpellEffectLink",
  "ActionTrigger",
  "MetamagicModifier",
] as const;

export type PF1RuleElementKey = (typeof PF1_RULE_ELEMENT_KEYS)[number];

export interface PF1RuleElementBase {
  key: PF1RuleElementKey;
  id?: string;
  label?: string;
  sourceTag?: string;
  priority?: number;
  specificityTier?: SpecificityTier;
  predicate?: PredicateStatement[];
  rulesetScope?: RulesetScope;
  ignored?: boolean;
  citation?: RuleCitation;
}

export type RuleModifierScope = "actor" | "this-item";

export interface RollOptionProhibitions {
  blocksSpellcasting?: boolean;
  blocksConcentration?: boolean;
}

export interface FlatModifierRule extends PF1RuleElementBase {
  key: "FlatModifier";
  selector: string | string[];
  value: number | FormulaString | BracketedValue<number | FormulaString>;
  bonusType: PF1BonusType;
  abilitySource?: AbilityKey | null;
  abilityDerivation?: AbilityDerivation;
  critical?: boolean | null;
  damageType?: string | null;
  maxCap?: number | null;
  minFloor?: number | null;
  deferred?: boolean;
  scope?: RuleModifierScope;
  enhancementDelta?: number;
  drBypass?: "all" | string[];
}

export interface StatReplacementRule extends PF1RuleElementBase {
  key: "StatReplacement";
  target:
    | "attack:melee"
    | "attack:ranged"
    | "damage:melee"
    | "damage:ranged"
    | "ac:dex"
    | "cmd:dex"
    | "init"
    | "cmb"
    | "save:fort"
    | "save:ref"
    | "save:will"
    | "hp:con"
    | `skill:${string}`;
  replacesAbility: AbilityKey;
  withAbility: AbilityKey;
  mode: "replace" | "replace-if-higher";
  respectsArmorMaxDex?: boolean;
  denyWhenFlatFooted?: boolean;
}

export interface RollOptionRule extends PF1RuleElementBase {
  key: "RollOption";
  domain: string;
  option: string;
  toggleable?: boolean;
  defaultValue?: boolean | string;
  placement?: "combat-dock" | "sheet-actions" | "roll-dialog" | "hidden";
  suboptions?: Array<{ value: string; label: string; predicate?: PredicateStatement[] }>;
  mutuallyExclusiveWith?: string[];
  exclusiveGroup?: string;
  prohibitions?: RollOptionProhibitions;
  actionCost?: "passive" | "free" | "swift" | "move" | "standard";
  resourceCost?: { poolTag: string; amount: number; per: "round" | "use" | "minute" } | null;
}

export interface ChoiceSetRule extends PF1RuleElementBase {
  key: "ChoiceSet";
  flag: string;
  prompt: string;
  choices:
    | Array<{ value: string; label: string; predicate?: PredicateStatement[] }>
    | {
      query:
        | "weapons"
        | "weapon-groups"
        | "skills"
        | "spell-schools"
        | "creature-types"
        | "energy-types"
        | "compendium";
      pack?: string;
      filter?: Record<string, unknown>;
    };
  adjustName?: boolean;
  rollOptionPrefix?: string;
  eitrGroupUpgrade?: boolean;
}

export interface GrantItemRule extends PF1RuleElementBase {
  key: "GrantItem";
  uuid: string;
  minLevel?: number;
  maxLevel?: number;
  inMemoryOnly?: boolean;
  allowDuplicate?: boolean;
  trackAsBonusFeat?: boolean;
  preselectChoices?: Record<string, string>;
  onDeleteActions?: {
    grantee: "cascade" | "detach" | "restrict";
    granter: "cascade" | "detach";
  };
}

export interface ArchetypeReplaceRule extends PF1RuleElementBase {
  key: "ArchetypeReplace";
  baseClassTag: string;
  unchainedMonkCompatible?: boolean;
  replaces: Array<{
    featureTag: string;
    atLevels?: number[];
  }>;
  alters: Array<{
    featureTag: string;
    delayToLevel?: number;
    removeSubfeatures?: string[];
    patchRules?: PF1RuleElementSource[];
  }>;
  adds: Array<{
    uuid: string;
    featureTag: string;
    level: number;
  }>;
  optionalSwaps?: Array<{
    featureTag: string;
    atLevels?: number[];
    replacementFeatureTag: string;
    uuid?: string;
    level?: number;
    chosen?: boolean;
  }>;
  overrides?: {
    hd?: number;
    babRate?: "low" | "med" | "high";
    skillsPerLevelDelta?: number;
    alignmentAllowed?: string[];
    castingAbility?: AbilityKey;
    classSkillsAdd?: string[];
    classSkillsRemove?: string[];
  };
}

export interface DamageDiceRule extends PF1RuleElementBase {
  key: "DamageDice";
  selector: string | string[];
  diceNumber?: number | FormulaString | BracketedValue<number>;
  dieSize?: "d2" | "d3" | "d4" | "d6" | "d8" | "d10" | "d12" | null;
  damageType: string;
  category:
    | "weapon-base"
    | "weapon-extra"
    | "precision"
    | "elemental"
    | "energy"
    | "bleed"
    | "vital-strike";
  multiplyOnCrit?: boolean;
  sizeStepDelta?: { steps: number; kind: "actual" | "effective" } | null;
  overrideBaseDie?: string | null;
  scope?: RuleModifierScope;
}

export interface CriticalSpecRule extends PF1RuleElementBase {
  key: "CriticalSpec";
  selector: string | string[];
  threatExpansionSource?: "keen" | "improved-critical" | "spell-keen-edge" | "class-feature" | "flat";
  threatRangeMultiplier?: 2;
  flatThreatExpand?: number;
  multiplierDelta?: number;
  confirmBonus?: number | FormulaString;
  onCritApplyCondition?: {
    conditionId: string;
    duration: string;
    save?: { type: SaveKey; dc: FormulaString };
  };
}

export interface ResistanceDRRule extends PF1RuleElementBase {
  key: "ResistanceDR";
  kind: "dr" | "energy-resistance" | "hardness" | "immunity" | "vulnerability";
  value?: number | FormulaString | BracketedValue<number>;
  energyTypes?: string[];
  conditionOrTraitImmunities?: string[];
  bypass?: {
    logic: "none" | "or" | "and";
    traits: string[];
  };
  poolMax?: number | FormulaString | null;
  stackingMode?: "highest-only" | "add-explicit";
}

export interface AuraRule extends PF1RuleElementBase {
  key: "Aura";
  slug: string;
  radiusFt: number | FormulaString;
  shape?: "emanation" | "cone";
  affects: "self-and-allies" | "allies" | "enemies" | "all";
  requiresLineOfEffect?: boolean;
  suppressesMagic?: boolean;
  /** PF1e ability/effect source category governing AMF suppression (`Ex`/`mundane` ignore AMF). */
  powerType?: "Ex" | "Su" | "Sp" | "spell" | "magic-item" | "mundane";
  effects: Array<{
    uuid?: string;
    inlineRules?: PF1RuleElementSource[];
    save?: { type: SaveKey; dc: FormulaString; immuneOnSuccessHours?: number };
    predicate?: PredicateStatement[];
  }>;
  visual?: { color: string; opacity: number; showToPlayers: boolean };
}

export interface PolymorphFormRule extends PF1RuleElementBase {
  key: "PolymorphForm";
  subschoolTag:
    | "alter-self"
    | "beast-shape"
    | "elemental-body"
    | "fey-form"
    | "form-of-the-dragon"
    | "giant-form"
    | "ooze-form"
    | "plant-shape"
    | "undead-anatomy"
    | "vermin-shape"
    | "wild-shape";
  formName: string;
  targetSize: SizeKey;
  abilityBonuses: Partial<Record<AbilityKey, { value: number; bonusType: "size" }>>;
  naturalArmorBonus?: number;
  speeds?: Partial<Record<"land" | "fly" | "swim" | "climb" | "burrow", number>>;
  flyManeuverability?: "clumsy" | "poor" | "average" | "good" | "perfect";
  senses?: Record<string, number | boolean>;
  reachFt?: number;
  naturalAttacks?: Array<{
    name: string;
    dice: string;
    damageTypes: string[];
    primary: boolean;
    count: number;
    limbId: string;
    traits?: string[];
  }>;
  specialQualities?: string[];
  meldGearPolicy: "meld-all-non-constant" | "resize-keep-worn" | "keep-all";
  respectsWildArmorEnchant?: boolean;
  suppressNonPolymorphSizeSpells?: boolean;
}

export interface SpellEffectLinkRule extends PF1RuleElementBase {
  key: "SpellEffectLink";
  effectUuid?: string | null;
  inlineEffect?: {
    name: string;
    img?: string;
    subType: "spell" | "temp" | "debuff" | "aura" | "figment";
    conditions?: string[];
    rules: PF1RuleElementSource[];
  } | null;
  targetScope:
    | "self"
    | "target"
    | "targets-in-template"
    | "allies-in-template"
    | "enemies-in-template"
    | "canvas-marker";
  applyOn: "cast" | "hit" | "failed-save" | "saved-partial" | "manual-badge";
  personalRangeGuard?: boolean;
  duration: {
    formula: FormulaString;
    units: "round" | "minute" | "hour" | "day" | "concentration" | "permanent";
    concentrationPlusRounds?: number;
    dismissible?: boolean;
  };
  shadowMagic?: {
    spellKey:
      | "shadow_conjuration"
      | "shadow_evocation"
      | "greater_shadow_conjuration"
      | "greater_shadow_evocation"
      | "shades";
    baseReality: number;
    allowSolidShadows: boolean;
  } | null;
}

export interface ActionTriggerRule extends PF1RuleElementBase {
  key: "ActionTrigger";
  event:
    | "on-attack-roll"
    | "on-hit"
    | "on-crit"
    | "on-miss"
    | "on-save-roll"
    | "on-save-fail"
    | "on-save-pass"
    | "on-damage-taken"
    | "on-turn-start"
    | "on-turn-end"
    | "on-round-end";
  actionCost: "none" | "free" | "immediate" | "swift";
  weaponPreconditions?: {
    meleeOnly?: boolean;
    handedness?: Array<"light" | "1h" | "2h" | "natural">;
    damageTypes?: string[];
  };
  resourceCost?: { poolTag: string; amount: number } | null;
  outcome:
    | {
      kind: "free-maneuver";
      maneuver: "grab" | "trip" | "bull-rush" | "disarm" | "sunder" | "dirty-trick";
      bonus?: FormulaString;
    }
    | {
      kind: "apply-condition";
      conditionId: string;
      duration: string;
      save?: { type: SaveKey; dc: FormulaString };
    }
    | { kind: "apply-damage"; formula: FormulaString; damageType: string }
    | { kind: "modify-save-damage"; onPassMultiplier: number; onFailMultiplier?: number }
    | {
      kind: "prompt-reaction";
      promptLabel: string;
      opposedRoll: "attack" | "cmb" | "save" | "skill";
      onSuccess: string;
    }
    | { kind: "maintain-concentration"; actionCostOverride?: "swift" | "move" | "standard" };
}

export interface MetamagicModifierRule extends PF1RuleElementBase {
  key: "MetamagicModifier";
  metamagicId: string;
  slotLevelAdjust: number;
  spontaneousCastingTime?: "full-round" | "swift" | "unchanged";
  effects: {
    damageDiceMultiplier?: number;
    maximizeVariableDice?: boolean;
    durationMultiplier?: number;
    saveRerollOnPass?: boolean;
    realityBonus?: number;
    dismissAsSwift?: boolean;
    concealOpposedCheck?: { casterSkills: string[]; observerSkills: string[] };
    addConditionOnFail?: { conditionId: string; durationFormula: FormulaString };
    dcDelta?: number;
  };
}

export type PF1RuleElementSource =
  | FlatModifierRule
  | StatReplacementRule
  | RollOptionRule
  | ChoiceSetRule
  | GrantItemRule
  | ArchetypeReplaceRule
  | DamageDiceRule
  | CriticalSpecRule
  | ResistanceDRRule
  | AuraRule
  | PolymorphFormRule
  | SpellEffectLinkRule
  | ActionTriggerRule
  | MetamagicModifierRule;
