/**
 * Discriminated TypeScript Draft Models for PF1e-Next Custom Item & Ability Authoring.
 *
 * Covers all 10 plain-English Effect Cards, `choice-prompt` (`ChoiceSet`), and
 * lossless `raw-rule` fallback, plus the 5-mode `ValueSpec`, `ConditionSpec`,
 * and preserved opaque `PF1RuleElementBase` metadata.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 * Provenance: `original_book_verified: false`.
 */

import type {
  AbilityDerivation,
  AbilityKey,
  ActionTriggerRule,
  AuraRule,
  ChoiceSetRule,
  CriticalSpecRule,
  DamageDiceRule,
  FormulaString,
  GrantItemRule,
  PF1BonusType,
  PF1RuleElementSource,
  PredicateStatement,
  ResistanceDRRule,
  RollOptionProhibitions,
  RollOptionRule,
  RuleCitation,
  RuleModifierScope,
  RulesetScope,
  SaveKey,
  SpecificityTier,
  SpellEffectLinkRule,
  StatReplacementRule,
} from "../../engine/types";

/* -------------------------------------------------------------------------- */
/*  Opaque Metadata & Preserved Fields                                        */
/* -------------------------------------------------------------------------- */

export interface OpaqueRuleMetadata {
  readonly id?: string;
  readonly sourceTag?: string;
  readonly priority?: number;
  readonly specificityTier?: SpecificityTier;
  readonly citation?: RuleCitation;
  readonly deferred?: boolean;
  readonly extraFields?: Readonly<Record<string, unknown>>;
}

/* -------------------------------------------------------------------------- */
/*  5-Mode Structured ValueSpec                                               */
/* -------------------------------------------------------------------------- */

export interface FixedValueSpec {
  readonly kind: "fixed";
  readonly value: number;
}

export type AbilityMultiplier = 0.5 | 1 | 1.5 | 2;

export interface AbilityValueSpec {
  readonly kind: "ability";
  readonly ability: AbilityKey;
  readonly multiplier: AbilityMultiplier;
  readonly minFloor?: number | null;
  readonly maxCap?: number | null;
}

export type LevelScalingSource = "character" | "class" | "item" | "caster" | "bab";

export interface LevelBracketRow {
  readonly start?: number;
  readonly end?: number;
  readonly value: number;
}

export type LevelValueSpec =
  | {
    readonly kind: "level";
    readonly source: LevelScalingSource;
    readonly classTag?: string;
    readonly subMode: "linear";
    readonly multiplier: 0.5 | 1 | 2;
    readonly offset?: number;
    readonly minFloor?: number | null;
    readonly maxCap?: number | null;
  }
  | {
    readonly kind: "level";
    readonly source: LevelScalingSource;
    readonly classTag?: string;
    readonly subMode: "every-n";
    readonly baseValue: number;
    readonly stepValue: number;
    readonly everyN: number;
    readonly indexing: "one-based" | "zero-based";
    readonly minFloor?: number | null;
    readonly maxCap?: number | null;
  }
  | {
    readonly kind: "level";
    readonly source: LevelScalingSource;
    readonly classTag?: string;
    readonly subMode: "table";
    readonly brackets: readonly LevelBracketRow[];
    readonly minFloor?: number | null;
    readonly maxCap?: number | null;
  };

export type SaveDCScalingMode =
  | "half-character-level"
  | "half-class-level"
  | "item-level"
  | "spell-level"
  | "fixed"
  | "custom";

export interface SaveDCValueSpec {
  readonly kind: "save-dc";
  readonly base: number;
  readonly scaling: SaveDCScalingMode;
  readonly classTag?: string;
  readonly fixedBonus?: number;
  readonly ability?: AbilityKey | null;
  readonly miscBonus?: number;
  readonly customFormula?: FormulaString;
}

export type SaveDCSpec = SaveDCValueSpec;

export interface CustomFormulaValueSpec {
  readonly kind: "custom-formula";
  readonly formula: FormulaString;
  readonly minFloor?: number | null;
  readonly maxCap?: number | null;
}

export type ValueSpec =
  | FixedValueSpec
  | AbilityValueSpec
  | LevelValueSpec
  | SaveDCValueSpec
  | CustomFormulaValueSpec;

/* -------------------------------------------------------------------------- */
/*  Canonical Condition Builder Spec                                          */
/* -------------------------------------------------------------------------- */

export type ConditionClause =
  | { readonly kind: "preset"; readonly presetId: string }
  | {
    readonly kind: "item-toggle";
    readonly optionSlug: string;
    readonly state: "on" | "off";
    readonly label?: string;
  }
  | {
    readonly kind: "target-marked";
    readonly markSlug: string;
    readonly label?: string;
  }
  | {
    readonly kind: "target-choice";
    readonly choiceFlag: string;
    readonly label?: string;
  }
  | {
    readonly kind: "save-against";
    readonly descriptor: string;
    readonly label?: string;
  }
  | { readonly kind: "raw-predicate"; readonly statement: PredicateStatement };

export interface ConditionSpec {
  readonly combinator: "and" | "or";
  readonly clauses: readonly ConditionClause[];
  readonly rulesetScope: RulesetScope;
}

/* -------------------------------------------------------------------------- */
/*  10 Effect Cards + ChoiceSet + Raw-Rule Fallback                           */
/* -------------------------------------------------------------------------- */

export const EFFECT_CARD_KINDS = [
  "bonus",
  "damage-dice",
  "resistance-dr",
  "stat-replacement",
  "toggle-mode",
  "activated-power",
  "critical-spec",
  "aura",
  "action-trigger",
  "grant-item",
  "choice-prompt",
  "raw-rule",
] as const;

export type EffectCardKind = (typeof EFFECT_CARD_KINDS)[number];

export interface EffectDraftBase {
  readonly label: string;
  readonly ignored: boolean;
  readonly conditions: ConditionSpec;
  readonly metadata: OpaqueRuleMetadata;
}

/** Card 1: Bonus or Penalty -> `FlatModifier` */
export interface BonusEffectDraft extends EffectDraftBase {
  readonly cardKind: "bonus";
  readonly selectors: readonly string[];
  readonly bonusType: PF1BonusType;
  readonly value: ValueSpec;
  readonly scope?: RuleModifierScope;
  readonly enhancementDelta?: number | null;
  readonly drBypass?: "all" | readonly string[] | null;
  readonly critical?: boolean | null;
  readonly damageType?: string | null;
  readonly abilitySourceOverride?: AbilityKey | null;
  readonly abilityDerivationOverride?: AbilityDerivation;
}

/** Card 2: Extra Damage Dice -> `DamageDice` */
export interface DamageDiceEffectDraft extends EffectDraftBase {
  readonly cardKind: "damage-dice";
  readonly selectors: readonly string[];
  readonly scope?: RuleModifierScope;
  readonly diceCount?: ValueSpec | null;
  readonly dieSize: DamageDiceRule["dieSize"];
  readonly damageType: string;
  readonly category: DamageDiceRule["category"];
  readonly multiplyOnCrit: boolean;
  readonly sizeStepDelta?: { readonly steps: number; readonly kind: "actual" | "effective" } | null;
  readonly overrideBaseDie?: string | null;
}

/** Card 3: Resistance, DR, or Immunity -> `ResistanceDR` */
export interface ResistanceDREffectDraft extends EffectDraftBase {
  readonly cardKind: "resistance-dr";
  readonly kind: ResistanceDRRule["kind"];
  readonly value?: ValueSpec | null;
  readonly energyTypes: readonly string[];
  readonly conditionOrTraitImmunities: readonly string[];
  readonly bypassLogic: "none" | "or" | "and";
  readonly bypassTraits: readonly string[];
  readonly poolMax?: ValueSpec | null;
  readonly stackingMode: "highest-only" | "add-explicit";
}

/** Card 4: Swap Ability Score -> `StatReplacement` */
export interface StatReplacementEffectDraft extends EffectDraftBase {
  readonly cardKind: "stat-replacement";
  readonly target: StatReplacementRule["target"];
  readonly replacesAbility: AbilityKey;
  readonly withAbility: AbilityKey;
  readonly mode: "replace" | "replace-if-higher";
  readonly respectsArmorMaxDex: boolean;
  readonly denyWhenFlatFooted: boolean;
}

/** Card 5: Toggleable Mode / Stance -> `RollOption` */
export interface ToggleModeEffectDraft extends EffectDraftBase {
  readonly cardKind: "toggle-mode";
  readonly domain: string;
  readonly option: string;
  readonly toggleable: boolean;
  readonly defaultValue: boolean | string;
  readonly placement: NonNullable<RollOptionRule["placement"]>;
  readonly actionCost: NonNullable<RollOptionRule["actionCost"]>;
  readonly resourceCost: RollOptionRule["resourceCost"];
  readonly mutuallyExclusiveWith: readonly string[];
  readonly exclusiveGroup?: string | null;
  readonly prohibitions?: Readonly<RollOptionProhibitions> | null;
  readonly suboptions: readonly {
    readonly value: string;
    readonly label: string;
    readonly predicate?: readonly PredicateStatement[];
  }[];
}

export interface ActivatedPowerActionConfig {
  readonly actionCost: "standard" | "move" | "swift" | "free" | "immediate" | "full-round";
  readonly usesMode: "at-will" | "per-day" | "charges";
  readonly usesMax?: number;
  readonly casterLevel?: number | ValueSpec;
  readonly save?: {
    readonly type: SaveKey;
    readonly dc: SaveDCSpec;
  } | null;
}

/** Card 6: Activated Power / Spell -> `SpellEffectLink` (+ optional `system.actions` spec) */
export interface ActivatedPowerEffectDraft extends EffectDraftBase {
  readonly cardKind: "activated-power";
  readonly linkMode: "compendium" | "inline";
  readonly effectUuid?: string | null;
  readonly inlineEffect?: {
    readonly name: string;
    readonly img?: string;
    readonly subType: "spell" | "temp" | "debuff" | "aura" | "figment";
    readonly conditions: readonly string[];
    readonly childDrafts: readonly EffectDraft[];
  } | null;
  readonly targetScope: SpellEffectLinkRule["targetScope"];
  readonly applyOn: SpellEffectLinkRule["applyOn"];
  readonly personalRangeGuard: boolean;
  readonly duration: {
    readonly formula: FormulaString;
    readonly units: SpellEffectLinkRule["duration"]["units"];
    readonly concentrationPlusRounds?: number;
    readonly dismissible?: boolean;
  };
  readonly shadowMagic?: SpellEffectLinkRule["shadowMagic"];
  readonly activation?: ActivatedPowerActionConfig | null;
}

/** Card 7: Critical Hit Upgrade -> `CriticalSpec` */
export interface CriticalSpecEffectDraft extends EffectDraftBase {
  readonly cardKind: "critical-spec";
  readonly selectors: readonly string[];
  readonly threatExpansionMode: "none" | "double" | "flat";
  readonly threatExpansionSource?: CriticalSpecRule["threatExpansionSource"];
  readonly flatThreatExpand?: number;
  readonly multiplierDelta?: number;
  readonly confirmBonus?: ValueSpec | null;
  readonly onCritApplyCondition?: {
    readonly conditionId: string;
    readonly duration: string;
    readonly save?: {
      readonly type: SaveKey;
      readonly dc: SaveDCSpec;
    } | null;
  } | null;
}

export interface AuraChildEffectDraft {
  readonly uuid?: string;
  readonly childDrafts?: readonly EffectDraft[];
  readonly save?: {
    readonly type: SaveKey;
    readonly dc: SaveDCSpec;
    readonly immuneOnSuccessHours?: number;
  } | null;
  readonly predicate?: readonly PredicateStatement[];
}

/** Card 8: Aura -> `Aura` */
export interface AuraEffectDraft extends EffectDraftBase {
  readonly cardKind: "aura";
  readonly slug: string;
  readonly radiusFt: ValueSpec;
  readonly shape: "emanation" | "cone";
  readonly affects: AuraRule["affects"];
  readonly requiresLineOfEffect: boolean;
  readonly suppressesMagic: boolean;
  readonly powerType: NonNullable<AuraRule["powerType"]>;
  readonly effects: readonly AuraChildEffectDraft[];
  readonly visual?: AuraRule["visual"];
}

export type ActionTriggerOutcomeDraft =
  | {
    readonly kind: "free-maneuver";
    readonly maneuver: "grab" | "trip" | "bull-rush" | "disarm" | "sunder" | "dirty-trick";
    readonly bonus?: FormulaString;
  }
  | {
    readonly kind: "apply-condition";
    readonly conditionId: string;
    readonly duration: string;
    readonly save?: {
      readonly type: SaveKey;
      readonly dc: SaveDCSpec;
    } | null;
  }
  | {
    readonly kind: "apply-damage";
    readonly formula: FormulaString;
    readonly damageType: string;
  }
  | {
    readonly kind: "modify-save-damage";
    readonly onPassMultiplier: number;
    readonly onFailMultiplier?: number;
  }
  | {
    readonly kind: "prompt-reaction";
    readonly promptLabel: string;
    readonly opposedRoll: "attack" | "cmb" | "save" | "skill";
    readonly onSuccess: string;
  }
  | {
    readonly kind: "maintain-concentration";
    readonly actionCostOverride?: "swift" | "move" | "standard";
  };

/** Card 9: On-Hit / Reactive Trigger -> `ActionTrigger` */
export interface ActionTriggerEffectDraft extends EffectDraftBase {
  readonly cardKind: "action-trigger";
  readonly event: ActionTriggerRule["event"];
  readonly actionCost: ActionTriggerRule["actionCost"];
  readonly weaponPreconditions?: ActionTriggerRule["weaponPreconditions"];
  readonly resourceCost?: ActionTriggerRule["resourceCost"];
  readonly outcome: ActionTriggerOutcomeDraft;
}

/** Card 10: Grant Feat, Spell, or Item -> `GrantItem` */
export interface GrantItemEffectDraft extends EffectDraftBase {
  readonly cardKind: "grant-item";
  readonly uuid: string;
  readonly minLevel?: number;
  readonly maxLevel?: number;
  readonly inMemoryOnly: boolean;
  readonly allowDuplicate: boolean;
  readonly trackAsBonusFeat: boolean;
  readonly preselectChoices?: Readonly<Record<string, string>>;
  readonly onDeleteActions: {
    readonly grantee: "cascade" | "detach" | "restrict";
    readonly granter: "cascade" | "detach";
  };
}

export type ChoicePromptSource =
  | {
    readonly kind: "query";
    readonly query: Exclude<ChoiceSetRule["choices"], Array<unknown>>["query"];
    readonly pack?: string;
    readonly filter?: Readonly<Record<string, unknown>>;
  }
  | {
    readonly kind: "custom";
    readonly choices: readonly {
      readonly value: string;
      readonly label: string;
      readonly predicate?: readonly PredicateStatement[];
    }[];
  };

/** Player Choice Prompt -> `ChoiceSet` */
export interface ChoicePromptEffectDraft extends EffectDraftBase {
  readonly cardKind: "choice-prompt";
  readonly flag: string;
  readonly prompt: string;
  readonly choiceSource: ChoicePromptSource;
  readonly adjustName: boolean;
  readonly rollOptionPrefix?: string;
  readonly eitrGroupUpgrade: boolean;
}

/** Lossless fallback for unsupported/advanced Rule Elements */
export interface RawRuleEffectDraft extends EffectDraftBase {
  readonly cardKind: "raw-rule";
  readonly rawRule: PF1RuleElementSource;
  readonly fallbackReason?: string;
}

export type EffectDraft =
  | BonusEffectDraft
  | DamageDiceEffectDraft
  | ResistanceDREffectDraft
  | StatReplacementEffectDraft
  | ToggleModeEffectDraft
  | ActivatedPowerEffectDraft
  | CriticalSpecEffectDraft
  | AuraEffectDraft
  | ActionTriggerEffectDraft
  | GrantItemEffectDraft
  | ChoicePromptEffectDraft
  | RawRuleEffectDraft;

/* -------------------------------------------------------------------------- */
/*  Default Draft Factories                                                   */
/* -------------------------------------------------------------------------- */

export function createDefaultConditionSpec(
  overrides?: Partial<ConditionSpec>,
): ConditionSpec {
  return {
    combinator: overrides?.combinator ?? "and",
    clauses: overrides?.clauses ? [...overrides.clauses] : [],
    rulesetScope: overrides?.rulesetScope ?? "always",
  };
}

export function createDefaultSaveDCSpec(
  overrides?: Partial<SaveDCSpec>,
): SaveDCSpec {
  return {
    kind: "save-dc",
    base: overrides?.base ?? 10,
    scaling: overrides?.scaling ?? "half-character-level",
    ...(overrides?.classTag !== undefined ? { classTag: overrides.classTag } : {}),
    ...(overrides?.fixedBonus !== undefined ? { fixedBonus: overrides.fixedBonus } : {}),
    ability: overrides?.ability !== undefined ? overrides.ability : "cha",
    ...(overrides?.miscBonus !== undefined ? { miscBonus: overrides.miscBonus } : {}),
    ...(overrides?.customFormula !== undefined ? { customFormula: overrides.customFormula } : {}),
  };
}

export function createEmptyEffectDraft(cardKind: EffectCardKind): EffectDraft {
  const base: EffectDraftBase = {
    label: "",
    ignored: false,
    conditions: createDefaultConditionSpec(),
    metadata: {},
  };

  switch (cardKind) {
    case "bonus":
      return {
        ...base,
        cardKind: "bonus",
        selectors: ["ac"],
        bonusType: "deflection",
        value: { kind: "fixed", value: 1 },
      };
    case "damage-dice":
      return {
        ...base,
        cardKind: "damage-dice",
        selectors: ["damage"],
        scope: "this-item",
        diceCount: { kind: "fixed", value: 1 },
        dieSize: "d6",
        damageType: "fire",
        category: "elemental",
        multiplyOnCrit: false,
      };
    case "resistance-dr":
      return {
        ...base,
        cardKind: "resistance-dr",
        kind: "dr",
        value: { kind: "fixed", value: 5 },
        energyTypes: [],
        conditionOrTraitImmunities: [],
        bypassLogic: "or",
        bypassTraits: ["magic"],
        poolMax: null,
        stackingMode: "highest-only",
      };
    case "stat-replacement":
      return {
        ...base,
        cardKind: "stat-replacement",
        target: "ac:dex",
        replacesAbility: "dex",
        withAbility: "cha",
        mode: "replace",
        respectsArmorMaxDex: true,
        denyWhenFlatFooted: true,
      };
    case "toggle-mode":
      return {
        ...base,
        label: "Custom Stance",
        cardKind: "toggle-mode",
        domain: "all",
        option: "self:option:custom-stance",
        toggleable: true,
        defaultValue: false,
        placement: "combat-dock",
        actionCost: "free",
        resourceCost: null,
        mutuallyExclusiveWith: [],
        suboptions: [],
      };
    case "activated-power":
      return {
        ...base,
        label: "Activated Power",
        cardKind: "activated-power",
        linkMode: "inline",
        effectUuid: null,
        inlineEffect: {
          name: "Activated Power",
          subType: "temp",
          conditions: [],
          childDrafts: [],
        },
        targetScope: "self",
        applyOn: "cast",
        personalRangeGuard: true,
        duration: {
          formula: "1",
          units: "minute",
          dismissible: false,
        },
        shadowMagic: null,
        activation: {
          actionCost: "standard",
          usesMode: "per-day",
          usesMax: 1,
          save: null,
        },
      };
    case "critical-spec":
      return {
        ...base,
        cardKind: "critical-spec",
        selectors: ["attack"],
        threatExpansionMode: "double",
        threatExpansionSource: "keen",
        confirmBonus: null,
        onCritApplyCondition: null,
      };
    case "aura":
      return {
        ...base,
        label: "Protective Aura",
        cardKind: "aura",
        slug: "protective-aura",
        radiusFt: { kind: "fixed", value: 10 },
        shape: "emanation",
        affects: "self-and-allies",
        requiresLineOfEffect: true,
        suppressesMagic: false,
        powerType: "Su",
        effects: [{ childDrafts: [] }],
      };
    case "action-trigger":
      return {
        ...base,
        label: "On-Hit Effect",
        cardKind: "action-trigger",
        event: "on-hit",
        actionCost: "free",
        resourceCost: null,
        outcome: {
          kind: "apply-condition",
          conditionId: "shaken",
          duration: "1 round",
          save: {
            type: "will",
            dc: createDefaultSaveDCSpec(),
          },
        },
      };
    case "grant-item":
      return {
        ...base,
        label: "Granted Feature",
        cardKind: "grant-item",
        uuid: "Compendium.pf1-next.feats.Item.placeholder",
        inMemoryOnly: false,
        allowDuplicate: false,
        trackAsBonusFeat: false,
        onDeleteActions: {
          grantee: "detach",
          granter: "cascade",
        },
      };
    case "choice-prompt":
      return {
        ...base,
        label: "Choose Element",
        cardKind: "choice-prompt",
        flag: "element",
        prompt: "Choose an energy type",
        choiceSource: {
          kind: "query",
          query: "energy-types",
        },
        adjustName: true,
        eitrGroupUpgrade: false,
      };
    case "raw-rule":
      return {
        ...base,
        cardKind: "raw-rule",
        rawRule: {
          key: "FlatModifier",
          selector: "ac",
          value: 1,
          bonusType: "untyped",
        },
      };
  }
}
