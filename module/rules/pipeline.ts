/**
 * Deterministic 5-Stage Acyclic ActorPreparationPipeline for PF1e-Next.
 *
 * Stage 1 (Structural Assembly): enabled items, ChoiceSet, GrantItem, ArchetypeReplace, RollOption.
 * Stage 2 (Polymorph, Size & Frozen Ability Mods): PolymorphForm, melded gear, size/reach, frozen ability mods.
 * Stage 3 (Algebraic Modifier Resolution): FlatModifier stacking ledger, StatReplacement, ResistanceDR, CriticalSpec.
 * Stage 4 (Derived Combat, Reach, CMD, Saves & Auras): AC/Touch/FF, Saves, CMD/FF-CMD, CMB, Init, Reach, Defenses, Auras.
 * Stage 5 (Roll-Time Cloned-Context Predicates): Non-mutating cloned-ledger evaluation for situational/target predicates.
 *
 * Pure TypeScript — zero Foundry VTT globals.
 */

import { filterEffectsForAntimagic, type AuraPowerType } from "../combat-next/aura-manager";
import { compileActiveConditionRules } from "../combat-next/conditions-next";
import { BonusLedger, resolveBonusLedger, type BonusLedgerEntry } from "../engine/bonus-ledger";
import {
  collectDenyDexCauses,
  effectiveDenyDex,
  flatFootedDeniesDex,
  hasEffectiveDexZeroCause,
  hasUncannyDodge,
  type DenyDexCause,
} from "../engine/deny-dex";
import {
  ABILITY_KEYS,
  SIZE_KEYS,
  type AbilityKey,
  type ActionTriggerRule,
  type ArchetypeReplaceRule,
  type AuraRule,
  type ChoiceSetRule,
  type CriticalSpecRule,
  type DamageDiceRule,
  type FlatModifierRule,
  type GrantItemRule,
  type MetamagicModifierRule,
  type PF1RuleElementSource,
  type PolymorphFormRule,
  type ResistanceDRRule,
  type RollContext,
  type RollOptionRule,
  type RulesetVariant,
  type SaveKey,
  type ShadowedModifierDiagnostic,
  type SizeKey,
  type SpellEffectLinkRule,
  type StatReplacementRule,
} from "../engine/types";
import {
  cloneRollContext,
  evaluatePredicates,
  matchesRulesetScope,
  type FormulaRollData,
} from "./formula";
import {
  RulesBonusLedger,
  type StackingLedgerLike,
  type StackingLedgerOptions,
} from "./stacking";
import {
  evaluateActionTriggers,
  type EvaluatedActionTrigger,
  type TriggerWeaponInfo,
} from "./elements/action-trigger";
import {
  evaluateArchetypeReplacements,
  type ArchetypeConflict,
  type ClassFeatureDescriptor,
  type ResolvedClassFeature,
} from "./elements/archetype-replace";
import { evaluateAuras, type EvaluatedAura } from "./elements/aura";
import { evaluateChoiceSet, type EvaluatedChoiceSet } from "./elements/choice-set";
import { evaluateCriticalSpec, type EvaluatedCriticalSpec } from "./elements/critical-spec";
import { evaluateDamageDice, type DamageDiceResolution } from "./elements/damage-dice";
import {
  evaluateFlatModifier,
  isDeferredFlatModifier,
} from "./elements/flat-modifier";
import { evaluateGrantItem, type EvaluatedGrantedItem } from "./elements/grant-item";
import {
  evaluateMetamagicModifiers,
  type EvaluatedMetamagicProfile,
} from "./elements/metamagic-modifier";
import {
  evaluatePolymorphForms,
  type PolymorphGearDescriptor,
} from "./elements/polymorph-form";
import {
  evaluateResistanceDR,
  type EvaluatedDefenses,
} from "./elements/resistance-dr";
import { evaluateRollOptions, type EvaluatedRollOption } from "./elements/roll-option";
import {
  evaluateSpellEffectLink,
  type EvaluatedSpellEffectLink,
} from "./elements/spell-effect-link";
import {
  abilityTypeToAuraPowerType,
  isSuppressedByAntimagicField,
  normalizeAbilityType,
  type PF1AbilityType,
} from "./ability-type-amf";
import {
  evaluateStatReplacements,
  type ResolvedStatReplacement,
} from "./elements/stat-replacement";
import type { PipelineStageNumber } from "./elements/base";

export type PipelineStageId =
  | "structural-assembly"
  | "form-and-abilities"
  | "algebraic-ledger"
  | "derived-totals"
  | "roll-time-predicates";

export interface PipelineStageMetadata {
  readonly stage: PipelineStageNumber;
  readonly id: PipelineStageId;
  readonly label: string;
}

export const PIPELINE_STAGES: readonly PipelineStageMetadata[] = Object.freeze([
  { stage: 1, id: "structural-assembly", label: "Stage 1: Structural Assembly" },
  { stage: 2, id: "form-and-abilities", label: "Stage 2: Form, Size & Ability Mods" },
  { stage: 3, id: "algebraic-ledger", label: "Stage 3: Algebraic Stacking Ledger" },
  { stage: 4, id: "derived-totals", label: "Stage 4: Derived Combat, Spell & Strike Totals" },
  { stage: 5, id: "roll-time-predicates", label: "Stage 5: Roll-Time Predicate Evaluation" },
]);

export interface ActorEquipmentArmorInput {
  readonly id: string;
  readonly name: string;
  readonly kind: "armor" | "shield";
  readonly baseAC: number;
  readonly enhAC: number;
  readonly maxDex?: number | null;
  readonly isBroken?: boolean;
  readonly hasWildEnchant?: boolean;
  readonly equipped?: boolean;
}

export interface ActorItemInput {
  readonly id: string;
  readonly name: string;
  readonly tag?: string;
  readonly type?: string;
  readonly uuid?: string;
  readonly enabled?: boolean;
  readonly rules?: readonly PF1RuleElementSource[];
  readonly choices?: Readonly<Record<string, string>>;
  readonly isPhysicalGear?: boolean;
  readonly isArmorOrShield?: boolean;
  readonly isConstantMagicBonus?: boolean;
  readonly hasWildEnchant?: boolean;
  readonly isSizeSpell?: boolean;
  readonly powerType?: AuraPowerType;
  /** Optional PF1e special ability type (`"ex"`, `"su"`, `"sp"`, `"spell"`, `"natural"`, `"none"`). */
  readonly abilityType?: string;
  /** Optional item level / caster level override for `@item.level` / `@item.unlevel` formulas. */
  readonly level?: number;
  readonly casterLevel?: number;
  /** Optional item remaining uses override for `@item.uses.value` formulas. */
  readonly uses?: { readonly value?: number; readonly max?: number };
  /** Optional Foundry-shaped item system data carrying `abilityType` and common structural flags. */
  readonly system?: {
    readonly abilityType?: string;
    readonly tag?: string;
    readonly subType?: string;
    readonly weaponSubtype?: string;
    readonly carried?: boolean;
    readonly equipped?: boolean;
    readonly active?: boolean;
    readonly disabled?: boolean;
    readonly level?: number;
    readonly cl?: number;
    readonly uses?: { readonly value?: number; readonly max?: number };
    readonly rules?: readonly PF1RuleElementSource[];
  };
  /** True when an effect is exempt from Antimagic Field (artifact, deity, instantaneous conjuration, etc.). */
  readonly amfExempt?: boolean;
  readonly artifactOrDeity?: boolean;
  readonly instantaneousConjurationCreation?: boolean;
  readonly createdTime?: number | null;
}

export interface ActorPipelineInput {
  readonly actorId: string;
  readonly rulesetVariant: RulesetVariant;
  readonly rules: readonly PF1RuleElementSource[];
  readonly baseRollContext: RollContext;
  readonly items?: readonly ActorItemInput[];
  readonly baseAbilities?: Partial<Record<AbilityKey, number>>;
  readonly abilityDamage?: Partial<Record<AbilityKey, number>>;
  readonly abilityPenalty?: Partial<Record<AbilityKey, number>>;
  readonly baseSize?: SizeKey;
  readonly stature?: "tall" | "long";
  readonly level?: number;
  readonly bab?: number;
  readonly baseSaves?: Partial<Record<SaveKey, number>>;
  readonly classes?: Readonly<Record<string, number>>;
  readonly baseClassFeatures?: readonly ClassFeatureDescriptor[];
  readonly armorMaxDex?: number | null;
  readonly equippedArmors?: readonly ActorEquipmentArmorInput[];
  readonly loseDexToAC?: boolean;
  /** Canonical actor-supplied Dex-denial causes (merged with compiled conditions in Stage 1). */
  readonly denyDexCauses?: ReadonlySet<DenyDexCause> | readonly DenyDexCause[];
  /** Explicit Uncanny Dodge override (also auto-detected from active items / `self:feature:uncanny-dodge`). */
  readonly hasUncannyDodge?: boolean;
  readonly conditions?: readonly string[];
  /** Token-scoped Antimagic Field flag (Master Spec v2.5 L2.6 — never read from actor-wide flags). */
  readonly inAntimagicField?: boolean;
  readonly rollOptionToggles?: Readonly<Record<string, boolean | string>>;
  readonly storedChoices?: Readonly<Record<string, string>>;
  readonly knownSkills?: readonly string[];
  /** Optional current HP for `@attributes.hp.value` formulas (default: 0). */
  readonly hp?: number;
  /** Optional base caster level for `@cl` formulas & Stage 4 `spellcasting.casterLevel` (default: actor level). */
  readonly casterLevel?: number;
  /** Optional mythic tier for `@tier` formulas (default: 0). */
  readonly mythicTier?: number;
  /** Optional base movement speeds in feet (default: land 30 for Med+/20 for Small-, others 0). */
  readonly speeds?: Partial<Record<"land" | "fly" | "swim" | "climb" | "burrow", number>>;
}

export interface SuppressedAntimagicDiagnostic {
  readonly itemId: string | null;
  readonly itemName: string | null;
  readonly ruleId: string | null;
  readonly powerType: AuraPowerType;
  readonly abilityType: PF1AbilityType;
  readonly reason: string;
}

interface RuleEnvelope {
  readonly rule: PF1RuleElementSource;
  readonly itemId: string | null;
  readonly itemTag: string | null;
  readonly itemName: string | null;
  readonly itemCreatedTime?: number | null;
  readonly itemLevel?: number;
  readonly itemUsesValue?: number;
  readonly isSizeSpell: boolean;
  readonly powerType: AuraPowerType;
  readonly abilityType: PF1AbilityType;
  readonly amfExempt: boolean;
}

const VALID_POWER_TYPES = new Set<AuraPowerType>(["Ex", "Su", "Sp", "spell", "magic-item", "mundane"]);

const POWER_TYPE_TO_ABILITY_TYPE: Readonly<Record<AuraPowerType, PF1AbilityType>> = Object.freeze({
  Ex: "ex",
  Su: "su",
  Sp: "sp",
  spell: "spell",
  mundane: "natural",
  "magic-item": "none",
});

function inferEnvelopeAbilityType(
  rule: PF1RuleElementSource,
  item?: ActorItemInput | null,
): PF1AbilityType {
  const ruleAbilityType = (rule as { readonly abilityType?: unknown }).abilityType;
  if (ruleAbilityType !== undefined) {
    const normalized = normalizeAbilityType(ruleAbilityType);
    if (normalized !== "none") return normalized;
  }
  const rulePower = (rule as { readonly powerType?: unknown }).powerType;
  if (typeof rulePower === "string" && VALID_POWER_TYPES.has(rulePower as AuraPowerType)) {
    return POWER_TYPE_TO_ABILITY_TYPE[rulePower as AuraPowerType];
  }
  if (item?.abilityType !== undefined) {
    const normalized = normalizeAbilityType(item.abilityType);
    if (normalized !== "none") return normalized;
  }
  if (item?.system?.abilityType !== undefined) {
    const normalized = normalizeAbilityType(item.system.abilityType);
    if (normalized !== "none") return normalized;
  }
  return "none";
}

function inferEnvelopeAmfExempt(
  rule: PF1RuleElementSource,
  item?: ActorItemInput | null,
): boolean {
  const r = rule as {
    readonly amfExempt?: unknown;
    readonly artifactOrDeity?: unknown;
    readonly instantaneousConjurationCreation?: unknown;
  };
  return (
    r.amfExempt === true
    || r.artifactOrDeity === true
    || r.instantaneousConjurationCreation === true
    || item?.amfExempt === true
    || item?.artifactOrDeity === true
    || item?.instantaneousConjurationCreation === true
  );
}

function matchPowerTypeMarker(label: string, tag: string): AuraPowerType | null {
  if (/\(ex\)/.test(label) || tag.startsWith("ex:")) {
    return "Ex";
  }
  if (/\(su\)/.test(label) || tag.startsWith("su:")) {
    return "Su";
  }
  if (/\(sp\)/.test(label) || tag.startsWith("sp:")) {
    return "Sp";
  }
  return null;
}

function inferEnvelopePowerType(
  rule: PF1RuleElementSource,
  item?: ActorItemInput | null,
  abilityType?: PF1AbilityType,
): AuraPowerType {
  // 1. Explicit rule-level abilityType / powerType take highest precedence.
  const ruleAbilityType = (rule as { readonly abilityType?: unknown }).abilityType;
  if (ruleAbilityType !== undefined) {
    const fromRuleAbilityType = abilityTypeToAuraPowerType(normalizeAbilityType(ruleAbilityType));
    if (fromRuleAbilityType !== null) {
      return fromRuleAbilityType;
    }
  }
  const rulePower = (rule as { readonly powerType?: unknown }).powerType;
  if (typeof rulePower === "string" && VALID_POWER_TYPES.has(rulePower as AuraPowerType)) {
    return rulePower as AuraPowerType;
  }

  // 2. Explicit item-level abilityType / powerType.
  const resolvedAbilityType = abilityType ?? inferEnvelopeAbilityType(rule, item);
  const fromAbilityType = abilityTypeToAuraPowerType(resolvedAbilityType);
  if (fromAbilityType !== null) {
    return fromAbilityType;
  }
  if (item?.powerType && VALID_POWER_TYPES.has(item.powerType)) {
    return item.powerType;
  }

  // 3. Rule-level parenthetical (Ex)/(Su)/(Sp) or prefix tag (ex:/su:/sp:) before item-level fallback.
  // Restrict strictly to parenthetical tags so prose words like "spell-like", "mundane", or
  // "extraordinary" never misclassify abilities or spells.
  const lowerRuleLabel = String(rule.label ?? "").toLowerCase();
  const lowerRuleTag = String(rule.sourceTag ?? "").toLowerCase();
  const fromRuleMarker = matchPowerTypeMarker(lowerRuleLabel, lowerRuleTag);
  if (fromRuleMarker !== null) {
    return fromRuleMarker;
  }

  const lowerItemName = String(item?.name ?? "").toLowerCase();
  const lowerItemTag = String(item?.tag ?? "").toLowerCase();
  const fromItemMarker = matchPowerTypeMarker(lowerItemName, lowerItemTag);
  if (fromItemMarker !== null) {
    return fromItemMarker;
  }

  if (
    item?.type === "buff"
    || item?.type === "spell"
    || item?.isSizeSpell === true
    || lowerRuleTag.startsWith("spell:")
    || lowerRuleTag.startsWith("buff:")
    || lowerItemTag.startsWith("spell:")
    || lowerItemTag.startsWith("buff:")
  ) {
    return "spell";
  }
  if (item?.isConstantMagicBonus === true || lowerRuleTag.startsWith("magic:") || lowerItemTag.startsWith("magic:")) {
    return "magic-item";
  }
  return "mundane";
}

export interface PipelineStage1State {
  readonly stage: 1;
  readonly actorId: string;
  readonly rulesetVariant: RulesetVariant;
  readonly activeRules: readonly PF1RuleElementSource[];
  readonly activeOptions: ReadonlySet<string>;
  readonly resolvedChoices: readonly EvaluatedChoiceSet[];
  readonly grantedItems: readonly EvaluatedGrantedItem[];
  readonly archetypeConflicts: readonly ArchetypeConflict[];
  readonly activeClassFeatures: readonly ResolvedClassFeature[];
  readonly rollOptions: readonly EvaluatedRollOption[];
  readonly suppressedRollOptions: readonly { option: string; suppressedBy: string }[];
  readonly inAntimagicField: boolean;
  readonly suppressedAntimagicCount: number;
  readonly suppressedAntimagicDiagnostics: readonly SuppressedAntimagicDiagnostic[];
  /** Internal frozen Stage 1 carrier for downstream acyclic stages. */
  readonly _envelopes: readonly RuleEnvelope[];
  readonly _inputSnapshot: NormalizedActorBaseline;
}

interface NormalizedActorBaseline {
  readonly baseAbilities: Readonly<Record<AbilityKey, number>>;
  readonly abilityDamage: Readonly<Record<AbilityKey, number>>;
  readonly abilityPenalty: Readonly<Record<AbilityKey, number>>;
  readonly baseSize: SizeKey;
  readonly stature: "tall" | "long";
  readonly level: number;
  readonly bab: number;
  readonly baseSaves: Readonly<Record<SaveKey, number>>;
  readonly classes: Readonly<Record<string, number>>;
  readonly armorMaxDex: number | null;
  readonly equippedArmors: readonly ActorEquipmentArmorInput[];
  readonly loseDexToAC: boolean;
  readonly denyDexCauses: ReadonlySet<DenyDexCause>;
  readonly hasUncannyDodge: boolean;
  readonly flatFootedDeniesDex: boolean;
  readonly effectiveDexZero: boolean;
  readonly gearItems: readonly PolymorphGearDescriptor[];
  readonly baseValues: ReadonlyMap<string, number | string>;
  readonly knownSkills: readonly string[];
  readonly hpValue: number;
  readonly casterLevel: number;
  readonly mythicTier: number;
  readonly baseSpeeds: Readonly<Record<"land" | "fly" | "swim" | "climb" | "burrow", number>>;
}

export interface PipelineStage2State {
  readonly stage: 2;
  readonly size: SizeKey;
  readonly sizeAcMod: number;
  readonly sizeSpecialMod: number;
  readonly reachFt: number;
  readonly reachWeaponFt: number;
  readonly abilityTotals: Readonly<Record<AbilityKey, number>>;
  readonly abilityMods: Readonly<Record<AbilityKey, number>>;
  readonly meldedItemIds: ReadonlySet<string>;
  readonly activePolymorph: PolymorphFormRule | null;
  readonly suppressedPolymorphs: readonly string[];
  readonly suppressedSizeSpells: boolean;
  readonly activeOptions: ReadonlySet<string>;
  readonly abilityShadowed: readonly ShadowedModifierDiagnostic[];
  /** Internal surviving Stage 2 rule envelopes after gear-meld & size-spell suppression. */
  readonly _survivingEnvelopes: readonly RuleEnvelope[];
}

export interface PipelineStage3State {
  readonly stage: 3;
  readonly totals: ReadonlyMap<string, number>;
  readonly shadowed: readonly ShadowedModifierDiagnostic[];
  readonly statReplacements: ReadonlyMap<string, ResolvedStatReplacement>;
  readonly statReplacementAmbiguities: readonly { target: string; tiedSources: string[]; tier: number }[];
  readonly defenses: EvaluatedDefenses;
  readonly criticalSpec: EvaluatedCriticalSpec;
  readonly effectiveArmorMaxDex: number | null;
  readonly blockedAbilityCycleCount: number;
  /** Public BonusLedger containing all Stage-3-active modifiers for click-to-inspect popovers & Build Inspector. */
  readonly ledger: BonusLedger;
  /** Internal snapshots enabling non-mutating O(1)-clone Stage 5 evaluation. */
  readonly _unconditionalLedger: StackingLedgerLike;
  readonly _stage3Ledger: StackingLedgerLike;
  readonly _unconditionalAliases: ReadonlySet<string>;
  readonly _predicatedOrDeferredFlatRules: readonly {
    rule: FlatModifierRule;
    sourceTag: string;
    sourceLabel: string;
    itemLevel?: number;
    itemUsesValue?: number;
  }[];
  readonly _rollData: FormulaRollData;
  readonly _stage3Context: RollContext;
  readonly _survivingEnvelopes: readonly RuleEnvelope[];
}

export interface DerivedActorTotals extends Record<string, unknown> {
  readonly ac: {
    readonly normal: number;
    readonly touch: number;
    readonly flatFooted: number;
    readonly ability: AbilityKey;
    readonly appliedAbilityMod: number;
    readonly maxDexCap: number | null;
  };
  readonly cmd: {
    readonly total: number;
    readonly flatFooted: number;
    readonly dexAbility: AbilityKey;
    readonly appliedDexMod: number;
  };
  readonly cmb: number;
  readonly saves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly init: number;
  readonly reach: {
    readonly baseMelee: number;
    readonly baseReachWeapon: number;
    readonly modifier: number;
    readonly melee: number;
    readonly reachWeapon: number;
  };
  readonly attack: {
    readonly melee: number;
    readonly ranged: number;
  };
  readonly damage: {
    readonly melee: number;
    readonly ranged: number;
  };
  readonly hp: {
    readonly maxBonus: number;
    readonly fastHealing: number;
  };
  readonly sr: number;
  readonly bonusFeats: number;
  readonly bonusSkillRanks: number;
  readonly spellcasting: {
    readonly casterLevel: number;
    readonly casterLevelBonus: number;
    readonly concentrationBonus: number;
    readonly spellDcBonus: number;
    readonly dcBySchool: Readonly<Record<string, number>>;
    readonly clBySchool: Readonly<Record<string, number>>;
  };
  readonly speed: {
    readonly land: number;
    readonly fly: number;
    readonly swim: number;
    readonly climb: number;
    readonly burrow: number;
  };
  readonly senses: {
    readonly darkvision: number;
    readonly blindsense: number;
    readonly blindsight: number;
    readonly tremorsense: number;
    readonly scent: number;
  };
  readonly abilityChecks: {
    readonly all: number;
    readonly str: number;
    readonly dex: number;
    readonly con: number;
    readonly int: number;
    readonly wis: number;
    readonly cha: number;
  };
  readonly defenses: EvaluatedDefenses;
  readonly auras: readonly EvaluatedAura[];
  readonly damageDice: DamageDiceResolution;
  readonly criticalSpec: EvaluatedCriticalSpec;
  readonly metamagic: EvaluatedMetamagicProfile;
  readonly grantedItems: readonly EvaluatedGrantedItem[];
  readonly diagnostics: {
    readonly shadowed: readonly ShadowedModifierDiagnostic[];
    readonly archetypeConflicts: readonly ArchetypeConflict[];
    readonly statReplacementAmbiguities: readonly { target: string; tiedSources: string[]; tier: number }[];
    readonly suppressedPolymorphs: readonly string[];
    readonly suppressedRollOptions: readonly { option: string; suppressedBy: string }[];
    readonly suppressedAntimagic: readonly SuppressedAntimagicDiagnostic[];
    readonly blockedAbilityCycleCount: number;
  };
}

export interface PipelineStage4State {
  readonly stage: 4;
  readonly rollContext: RollContext;
  readonly derived: DerivedActorTotals;
  /** Internal immutable references for Stage 5 non-mutating roll-time evaluation. */
  readonly _stage1: PipelineStage1State;
  readonly _stage2: PipelineStage2State;
  readonly _stage3: PipelineStage3State;
}

export interface PipelineStage5Result {
  readonly stage: 5;
  readonly domain: string;
  readonly rollContext: RollContext;
  readonly modifiers: ReadonlyMap<string, number>;
  readonly domainTotal: number;
  readonly domainDelta: number;
  readonly shadowed: readonly ShadowedModifierDiagnostic[];
  readonly damageDice: DamageDiceResolution;
  readonly criticalSpec: EvaluatedCriticalSpec;
  readonly actionTriggers: readonly EvaluatedActionTrigger[];
  readonly spellEffectLinks: readonly EvaluatedSpellEffectLink[];
}

export interface PreparedActorState {
  readonly stage1: PipelineStage1State;
  readonly stage2: PipelineStage2State;
  readonly stage3: PipelineStage3State;
  readonly stage4: PipelineStage4State;
}

export type ExtraRollPredicates =
  | readonly string[]
  | RollContext
  | {
    readonly options?: Iterable<string>;
    readonly values?: ReadonlyMap<string, number | string> | Readonly<Record<string, number | string>>;
    readonly event?: ActionTriggerRule["event"];
    readonly weapon?: TriggerWeaponInfo;
    readonly resourcePools?: Readonly<Record<string, number>>;
    readonly targetIsSelf?: boolean;
    readonly solidShadowsActive?: boolean;
  };

export interface ActorPreparationPipelineOptions {
  readonly ledgerFactory?: (options: StackingLedgerOptions) => StackingLedgerLike;
}

export interface ActorPreparationPipeline {
  readonly stages: readonly PipelineStageMetadata[];
  runStage1(input: ActorPipelineInput): PipelineStage1State;
  runStage2(stage1: PipelineStage1State): PipelineStage2State;
  runStage3(stage1: PipelineStage1State, stage2: PipelineStage2State): PipelineStage3State;
  runStage4(
    stage1: PipelineStage1State,
    stage2: PipelineStage2State,
    stage3: PipelineStage3State,
  ): PipelineStage4State;
  runStage5(
    stage4: PipelineStage4State,
    rollTimeContext: RollContext,
  ): PipelineStage5Result;
  prepare(input: ActorPipelineInput): PreparedActorState;
  evaluateRollContext(
    preparedState: PipelineStage4State | PreparedActorState,
    domain: string,
    extraPredicates?: ExtraRollPredicates,
  ): PipelineStage5Result;
}

/* -------------------------------------------------------------------------- */
/*  PF1e Canonical Size Tables (CRB pp. 178, 193, 199)                        */
/* -------------------------------------------------------------------------- */

const SIZE_AC_MOD: Readonly<Record<SizeKey, number>> = Object.freeze({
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

const NATURAL_REACH_TALL: Readonly<Record<SizeKey, { melee: number; reach: number }>> = Object.freeze({
  fine: { melee: 0, reach: 0 },
  dim: { melee: 0, reach: 0 },
  tiny: { melee: 0, reach: 0 },
  sm: { melee: 5, reach: 10 },
  med: { melee: 5, reach: 10 },
  lg: { melee: 10, reach: 20 },
  huge: { melee: 15, reach: 30 },
  grg: { melee: 20, reach: 40 },
  col: { melee: 30, reach: 60 },
});

const NATURAL_REACH_LONG: Readonly<Record<SizeKey, { melee: number; reach: number }>> = Object.freeze({
  fine: { melee: 0, reach: 0 },
  dim: { melee: 0, reach: 0 },
  tiny: { melee: 0, reach: 0 },
  sm: { melee: 5, reach: 10 },
  med: { melee: 5, reach: 10 },
  lg: { melee: 5, reach: 10 },
  huge: { melee: 10, reach: 20 },
  grg: { melee: 15, reach: 30 },
  col: { melee: 20, reach: 40 },
});

const ABILITY_TARGET_SET = new Set<string>(ABILITY_KEYS);

const SPEED_MODES = ["land", "fly", "swim", "climb", "burrow"] as const;

/**
 * Canonicalize legacy 3-letter PF1e skill selector abbreviations and known
 * duplicate selector aliases into their single canonical pipeline key.
 */
const PIPELINE_SELECTOR_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  "caster-level": "cl",
  "hp-temp": "temp-hp",
  "skill:per": "skill:perception",
  "skill:ste": "skill:stealth",
  "skill:knw": "skill:knowledge",
  "skill:blf": "skill:bluff",
  "skill:sur": "skill:survival",
  "skill:esc": "skill:escapeArtist",
  "skill:sen": "skill:senseMotive",
  "skill:hea": "skill:heal",
  "skill:dip": "skill:diplomacy",
  "skill:dis": "skill:disguise",
  "skill:han": "skill:handleAnimal",
  "skill:int": "skill:intimidate",
  "skill:prf": "skill:perform",
  "skill:umd": "skill:useMagicDevice",
});

export function canonicalizePipelineSelector(selector: string): string {
  return PIPELINE_SELECTOR_ALIASES[selector] ?? selector;
}

/**
 * Mirror resolved canonical totals back onto any legacy alias keys that were
 * actually referenced by active rules (or queried as Stage 5 domain) so
 * existing callers reading legacy keys still observe the single deduplicated
 * ledger total without creating duplicate BonusLedger entries.
 */
function mirrorUsedAliasesInTotals(
  totals: ReadonlyMap<string, number>,
  usedAliases: ReadonlySet<string>,
): ReadonlyMap<string, number> {
  if (usedAliases.size === 0) return totals;
  const mirrored = new Map<string, number>(totals);
  for (const alias of usedAliases) {
    const canonical = PIPELINE_SELECTOR_ALIASES[alias];
    if (!canonical) continue;
    const val = totals.get(canonical);
    if (val !== undefined) {
      mirrored.set(alias, val);
    }
  }
  return mirrored;
}

function buildSpeedRollDataNodes(
  speeds: Readonly<Record<(typeof SPEED_MODES)[number], number>>,
): Readonly<Record<(typeof SPEED_MODES)[number], Readonly<{ base: number; total: number }>>> {
  return Object.freeze({
    land: Object.freeze({ base: speeds.land, total: speeds.land }),
    fly: Object.freeze({ base: speeds.fly, total: speeds.fly }),
    swim: Object.freeze({ base: speeds.swim, total: speeds.swim }),
    climb: Object.freeze({ base: speeds.climb, total: speeds.climb }),
    burrow: Object.freeze({ base: speeds.burrow, total: speeds.burrow }),
  });
}

function resolveItemRollData(
  baseRollData: FormulaRollData,
  fallbackLevel: number,
  itemLevel?: number,
  itemUsesValue?: number,
): FormulaRollData {
  if (itemLevel === undefined && itemUsesValue === undefined) {
    return baseRollData;
  }
  const resolvedLevel = itemLevel !== undefined && Number.isFinite(itemLevel) ? itemLevel : fallbackLevel;
  const resolvedUses = itemUsesValue !== undefined && Number.isFinite(itemUsesValue) ? itemUsesValue : 0;
  return {
    ...baseRollData,
    item: {
      level: resolvedLevel,
      unlevel: resolvedLevel,
      uses: { value: resolvedUses },
    },
  };
}

function computeAbilityMod(score: number, damage: number, penalty: number): number {
  const baseMod = Math.floor((score - 10) / 2);
  const dmgPen = Math.floor(Math.max(0, damage) / 2);
  const ablPen = Math.floor(Math.max(0, penalty) / 2);
  return baseMod - dmgPen - ablPen;
}

function stepSizeKey(base: SizeKey, steps: number): SizeKey {
  const idx = SIZE_KEYS.indexOf(base);
  const next = Math.min(SIZE_KEYS.length - 1, Math.max(0, idx + steps));
  return SIZE_KEYS[next]!;
}

function computeEffectiveArmorContribution(
  armor: ActorEquipmentArmorInput,
): { base: number; enh: number; total: number } {
  const normalAC = Math.max(0, armor.baseAC || 0);
  const enhAC = Math.max(0, armor.enhAC || 0);
  if (!armor.isBroken) {
    return { base: normalAC, enh: enhAC, total: normalAC + enhAC };
  }
  const base = Math.floor(normalAC / 2);
  const enhBase = Math.floor(enhAC / 2);
  const brokenAdjust = Math.floor(((normalAC % 2) + (enhAC % 2)) / 2);
  const enh = enhBase + brokenAdjust;
  return { base, enh, total: base + enh };
}

function selectBestArmorByKind(
  armors: readonly ActorEquipmentArmorInput[],
  meldedItemIds: ReadonlySet<string>,
  respectsWild: boolean,
  kind: "armor" | "shield",
): { item: ActorEquipmentArmorInput; base: number; enh: number; total: number } | null {
  let best: { item: ActorEquipmentArmorInput; base: number; enh: number; total: number } | null = null;
  for (let i = 0; i < armors.length; i += 1) {
    const item = armors[i]!;
    if (item.kind !== kind) continue;
    if (item.equipped === false) continue;
    if (meldedItemIds.has(item.id) && !(respectsWild && item.hasWildEnchant)) continue;

    const contrib = computeEffectiveArmorContribution(item);
    if (contrib.total <= 0) continue;

    if (!best || contrib.total > best.total || (contrib.total === best.total && contrib.enh > best.enh)) {
      best = { item, ...contrib };
    }
  }
  return best;
}

function isFlatModifierTargetingAbilitiesOnly(rule: FlatModifierRule): boolean {
  if (Array.isArray(rule.selector)) {
    return rule.selector.length > 0 && rule.selector.every((s) => ABILITY_TARGET_SET.has(s));
  }
  return ABILITY_TARGET_SET.has(rule.selector);
}

function extractDomainOptionTags(domain: string): string[] {
  const tags = [`domain:${domain}`];
  if (domain === "melee-attack" || domain === "melee-damage") {
    tags.push("attack:melee");
  } else if (domain === "ranged-attack" || domain === "ranged-damage") {
    tags.push("attack:ranged");
  }
  return tags;
}

/**
 * Create a deterministic 5-stage acyclic ActorPreparationPipeline instance.
 */
export function createActorPreparationPipeline(
  options: ActorPreparationPipelineOptions = {},
): ActorPreparationPipeline {
  const createLedger = options.ledgerFactory
    ?? ((ledgerOpts: StackingLedgerOptions) => new RulesBonusLedger(ledgerOpts));

  const pipeline: ActorPreparationPipeline = {
    stages: PIPELINE_STAGES,

    /* ---------------------------------------------------------------------- */
    /*  STAGE 1: Structural Assembly                                          */
    /* ---------------------------------------------------------------------- */
    runStage1(input: ActorPipelineInput): PipelineStage1State {
      const activeOptions = new Set<string>(input.baseRollContext.options);
      activeOptions.add(`self:ruleset:${input.rulesetVariant}`);
      activeOptions.add(
        input.rulesetVariant === "eitr_2021" ? "self:ruleset:eitr-2021" : "self:ruleset:paizo-1pp",
      );

      const compiledConditions = input.conditions && input.conditions.length > 0
        ? compileActiveConditionRules(input.conditions)
        : null;
      if (input.conditions) {
        for (let i = 0; i < input.conditions.length; i += 1) {
          activeOptions.add(`self:condition:${input.conditions[i]!}`);
        }
      }
      if (compiledConditions) {
        for (const opt of compiledConditions.rollOptions) {
          activeOptions.add(opt);
        }
      }

      // Build canonical DenyDexCause set from compiled conditions (including implied conditions),
      // raw condition IDs, actor-supplied denyDexCauses, and standalone loseDexToAC flag.
      const conditionStatusIds: string[] = [];
      if (input.conditions) conditionStatusIds.push(...input.conditions);
      if (compiledConditions) {
        for (const condId of compiledConditions.effectiveConditions) {
          conditionStatusIds.push(condId);
        }
      }
      const hasStandaloneNonStatusLoseDex =
        input.loseDexToAC === true &&
        !input.denyDexCauses &&
        !compiledConditions?.denyDexToAC;
      const denyDexCauses = collectDenyDexCauses({
        statusIds: conditionStatusIds,
        hasNonStatusLoseDexFlag: hasStandaloneNonStatusLoseDex,
        extraCauses: input.denyDexCauses ?? null,
      });
      const actorHasUncannyDodge = hasUncannyDodge({
        items: input.items,
        rollOptions: activeOptions,
        ...(input.hasUncannyDodge === true ? { hasUncannyDodge: true } : {}),
      });
      const effectiveLoseDexToAC = effectiveDenyDex(denyDexCauses, actorHasUncannyDodge);
      const ffDeniesDex = flatFootedDeniesDex(denyDexCauses, actorHasUncannyDodge);
      const effectiveDexZero =
        Boolean(compiledConditions?.effectiveDexZero) || hasEffectiveDexZeroCause(denyDexCauses);

      if (effectiveLoseDexToAC) {
        activeOptions.add("self:denied-dex");
      } else {
        activeOptions.delete("self:denied-dex");
        activeOptions.delete("self:lose-dex-to-ac");
      }

      const classes = input.classes ? { ...input.classes } : {};
      let computedLevel = 0;
      for (const [clsTag, clsLvl] of Object.entries(classes)) {
        if (clsLvl > 0) {
          computedLevel += clsLvl;
          activeOptions.add(`self:class:${clsTag}`);
        }
      }
      const level = input.level ?? Math.max(1, computedLevel);

      const inAntimagicField = input.inAntimagicField === true;
      if (inAntimagicField) {
        activeOptions.add("self:in-antimagic-field");
      }

      // Collect enabled items and build provenance envelopes
      const rawEnvelopes: RuleEnvelope[] = [];
      const seenRuleIds = new Set<string>();
      const existingUuids = new Set<string>();
      const gearItems: PolymorphGearDescriptor[] = [];
      const mergedChoices: Record<string, string> = { ...(input.storedChoices ?? {}) };

      for (let i = 0; i < input.rules.length; i += 1) {
        const rule = input.rules[i]!;
        if (rule.ignored) continue;
        if (!matchesRulesetScope(rule.rulesetScope, input.rulesetVariant)) continue;
        if (rule.id) seenRuleIds.add(rule.id);
        const abilityType = inferEnvelopeAbilityType(rule, null);
        rawEnvelopes.push({
          rule,
          itemId: null,
          itemTag: rule.sourceTag ?? null,
          itemName: rule.label ?? null,
          isSizeSpell: false,
          powerType: inferEnvelopePowerType(rule, null, abilityType),
          abilityType,
          amfExempt: inferEnvelopeAmfExempt(rule, null),
        });
      }

      if (compiledConditions) {
        for (const condRule of compiledConditions.rules) {
          if (condRule.ignored) continue;
          if (condRule.id && seenRuleIds.has(condRule.id)) continue;
          if (condRule.id) seenRuleIds.add(condRule.id);
          rawEnvelopes.push({
            rule: condRule,
            itemId: null,
            itemTag: condRule.sourceTag ?? null,
            itemName: condRule.label ?? null,
            isSizeSpell: false,
            powerType: "mundane",
            abilityType: "none",
            amfExempt: false,
          });
        }
      }

      if (input.items) {
        for (let i = 0; i < input.items.length; i += 1) {
          const item = input.items[i]!;
          if (item.enabled === false) continue;

          if (item.uuid) existingUuids.add(item.uuid);
          if (item.isPhysicalGear) {
            gearItems.push({
              id: item.id,
              isPhysicalGear: true,
              ...(item.isArmorOrShield !== undefined ? { isArmorOrShield: item.isArmorOrShield } : {}),
              ...(item.isConstantMagicBonus !== undefined ? { isConstantMagicBonus: item.isConstantMagicBonus } : {}),
              ...(item.hasWildEnchant !== undefined ? { hasWildEnchant: item.hasWildEnchant } : {}),
            });
          }
          if (item.choices) {
            for (const [k, v] of Object.entries(item.choices)) {
              mergedChoices[k] = v;
            }
          }

          if (item.rules && item.rules.length > 0) {
            const itemTag = item.tag ?? item.id;
            const rawItemLevel = item.level ?? item.casterLevel ?? item.system?.level ?? item.system?.cl;
            const itemLevel = typeof rawItemLevel === "number" && Number.isFinite(rawItemLevel) ? rawItemLevel : undefined;
            const rawUsesVal = item.uses?.value ?? item.system?.uses?.value;
            const itemUsesValue = typeof rawUsesVal === "number" && Number.isFinite(rawUsesVal) ? rawUsesVal : undefined;
            for (let r = 0; r < item.rules.length; r += 1) {
              const rule = item.rules[r]!;
              if (rule.ignored) continue;
              if (!matchesRulesetScope(rule.rulesetScope, input.rulesetVariant)) continue;
              const abilityType = inferEnvelopeAbilityType(rule, item);
              rawEnvelopes.push({
                rule,
                itemId: item.id,
                itemTag: rule.sourceTag ?? itemTag,
                itemName: rule.label ?? item.name,
                ...(item.createdTime != null ? { itemCreatedTime: item.createdTime } : {}),
                ...(itemLevel !== undefined ? { itemLevel } : {}),
                ...(itemUsesValue !== undefined ? { itemUsesValue } : {}),
                isSizeSpell: item.isSizeSpell === true,
                powerType: inferEnvelopePowerType(rule, item, abilityType),
                abilityType,
                amfExempt: inferEnvelopeAmfExempt(rule, item),
              });
            }
          }
        }
      }

      // Master Spec v2.5 L2.6 (AbilityTypes.lean:193): apply token-scoped Antimagic Field filtering
      // via `isSuppressedByAntimagicField` (for explicit `abilityType` / AMF exemptions) and
      // `filterEffectsForAntimagic` fallback (suppressing Su/Sp/spell/magic-item rules while
      // leaving Ex, natural, and mundane rules 100% active) in a single order-preserving pass.
      const envelopes: RuleEnvelope[] = [];
      const suppressedAntimagicDiagnostics: SuppressedAntimagicDiagnostic[] = [];
      const pushEnvelopeWithAmfGate = (env: RuleEnvelope): void => {
        if (!inAntimagicField) {
          envelopes.push(env);
          return;
        }
        // Structural ArchetypeReplace rules permanently replace base class features and must never
        // be suppressed in AMF; only their emitted magical patchRules in Step 1B are AMF-filtered.
        if (env.rule.key === "ArchetypeReplace") {
          envelopes.push(env);
          return;
        }
        // CRB p. 241: an Antimagic Field Aura never suppresses itself in stage4.derived.auras.
        if (
          env.rule.key === "Aura"
          && (env.rule as { readonly suppressesMagic?: boolean }).suppressesMagic === true
        ) {
          envelopes.push(env);
          return;
        }
        if (env.abilityType !== "none") {
          if (isSuppressedByAntimagicField(env.abilityType, { inAntimagicField: true, amfExempt: env.amfExempt })) {
            suppressedAntimagicDiagnostics.push({
              itemId: env.itemId,
              itemName: env.itemName,
              ruleId: env.rule.id ?? null,
              powerType: env.powerType,
              abilityType: env.abilityType,
              reason: `suppressed-by-amf:${env.abilityType}`,
            });
          } else {
            envelopes.push(env);
          }
          return;
        }
        if (env.amfExempt) {
          envelopes.push(env);
          return;
        }
        const amfFiltered = filterEffectsForAntimagic([env], true);
        if (amfFiltered.suppressed.length > 0) {
          suppressedAntimagicDiagnostics.push({
            itemId: env.itemId,
            itemName: env.itemName,
            ruleId: env.rule.id ?? null,
            powerType: env.powerType,
            abilityType: env.abilityType,
            reason: `suppressed-by-amf:${env.powerType}`,
          });
        } else {
          envelopes.push(env);
        }
      };

      for (let i = 0; i < rawEnvelopes.length; i += 1) {
        pushEnvelopeWithAmfGate(rawEnvelopes[i]!);
      }

      if (input.equippedArmors) {
        for (let i = 0; i < input.equippedArmors.length; i += 1) {
          const armor = input.equippedArmors[i]!;
          if (armor.equipped === false) continue;
          gearItems.push({
            id: armor.id,
            isPhysicalGear: true,
            isArmorOrShield: true,
            ...(armor.hasWildEnchant !== undefined ? { hasWildEnchant: armor.hasWildEnchant } : {}),
          });
        }
      }

      const stage1Values = new Map<string, number | string>(input.baseRollContext.values);
      stage1Values.set("actor:level", level);
      stage1Values.set("actor:bab", input.bab ?? 0);
      for (const [clsTag, clsLvl] of Object.entries(classes)) {
        stage1Values.set(`class:${clsTag}:level`, clsLvl);
      }

      const stage1Ctx: RollContext = { options: activeOptions, values: stage1Values };

      // 1A. Resolve ChoiceSet rules
      const resolvedChoices: EvaluatedChoiceSet[] = [];
      for (let i = 0; i < envelopes.length; i += 1) {
        const env = envelopes[i]!;
        if (env.rule.key !== "ChoiceSet") continue;
        const result = evaluateChoiceSet(
          env.rule as ChoiceSetRule,
          mergedChoices,
          input.rulesetVariant,
          stage1Ctx,
          env.itemName ?? undefined,
        );
        if (result) {
          resolvedChoices.push(result);
          if (result.emittedRollOption) {
            activeOptions.add(result.emittedRollOption);
          }
        }
      }

      // 1B. Resolve ArchetypeReplace rules & conflict detection
      const archetypeRules: ArchetypeReplaceRule[] = [];
      for (let i = 0; i < envelopes.length; i += 1) {
        if (envelopes[i]!.rule.key === "ArchetypeReplace") {
          archetypeRules.push(envelopes[i]!.rule as ArchetypeReplaceRule);
        }
      }
      const archetypeResolution = evaluateArchetypeReplacements(
        archetypeRules,
        input.baseClassFeatures ?? [],
        classes,
        stage1Ctx,
        input.rulesetVariant,
      );
      for (let i = 0; i < archetypeResolution.activeFeatures.length; i += 1) {
        activeOptions.add(`self:feature:${archetypeResolution.activeFeatures[i]!.featureTag}`);
      }
      for (let i = 0; i < archetypeResolution.patchRules.length; i += 1) {
        const pr = archetypeResolution.patchRules[i]!;
        if (!pr.ignored && matchesRulesetScope(pr.rulesetScope, input.rulesetVariant)) {
          const prAbilityType = inferEnvelopeAbilityType(pr, null);
          pushEnvelopeWithAmfGate({
            rule: pr,
            itemId: null,
            itemTag: pr.sourceTag ?? "archetype-patch",
            itemName: pr.label ?? "Archetype Patch",
            isSizeSpell: false,
            powerType: inferEnvelopePowerType(pr, null, prAbilityType),
            abilityType: prAbilityType,
            amfExempt: inferEnvelopeAmfExempt(pr, null),
          });
        }
      }
      const suppressedAntimagicCount = suppressedAntimagicDiagnostics.length;

      // 1C. Resolve GrantItem rules
      const grantedItems: EvaluatedGrantedItem[] = [];
      for (let i = 0; i < envelopes.length; i += 1) {
        const env = envelopes[i]!;
        if (env.rule.key !== "GrantItem") continue;
        const granted = evaluateGrantItem(
          env.rule as GrantItemRule,
          level,
          mergedChoices,
          existingUuids,
          stage1Ctx,
          input.rulesetVariant,
        );
        if (granted) {
          grantedItems.push(granted);
          if (granted.skippedReason === null) {
            existingUuids.add(granted.uuid);
          }
        }
      }

      // 1D. Resolve RollOption toggles & mutual-exclusivity
      const rollOptionRules: RollOptionRule[] = [];
      for (let i = 0; i < envelopes.length; i += 1) {
        if (envelopes[i]!.rule.key === "RollOption") {
          rollOptionRules.push(envelopes[i]!.rule as RollOptionRule);
        }
      }
      const rollOptionRes = evaluateRollOptions(
        rollOptionRules,
        input.rollOptionToggles ?? {},
        stage1Ctx,
        input.rulesetVariant,
      );
      for (const opt of rollOptionRes.activeOptions) {
        activeOptions.add(opt);
      }

      const baseAbilities: Record<AbilityKey, number> = {
        str: input.baseAbilities?.str ?? 10,
        dex: input.baseAbilities?.dex ?? 10,
        con: input.baseAbilities?.con ?? 10,
        int: input.baseAbilities?.int ?? 10,
        wis: input.baseAbilities?.wis ?? 10,
        cha: input.baseAbilities?.cha ?? 10,
      };
      const abilityDamage: Record<AbilityKey, number> = {
        str: input.abilityDamage?.str ?? 0,
        dex: input.abilityDamage?.dex ?? 0,
        con: input.abilityDamage?.con ?? 0,
        int: input.abilityDamage?.int ?? 0,
        wis: input.abilityDamage?.wis ?? 0,
        cha: input.abilityDamage?.cha ?? 0,
      };
      const abilityPenalty: Record<AbilityKey, number> = {
        str: input.abilityPenalty?.str ?? 0,
        dex: input.abilityPenalty?.dex ?? 0,
        con: input.abilityPenalty?.con ?? 0,
        int: input.abilityPenalty?.int ?? 0,
        wis: input.abilityPenalty?.wis ?? 0,
        cha: input.abilityPenalty?.cha ?? 0,
      };
      const baseSaves: Record<SaveKey, number> = {
        fort: input.baseSaves?.fort ?? 0,
        ref: input.baseSaves?.ref ?? 0,
        will: input.baseSaves?.will ?? 0,
      };

      const rawBaseSize: unknown = input.baseSize;
      const normalizedBaseSize: SizeKey =
        typeof rawBaseSize === "number" && Number.isInteger(rawBaseSize) && rawBaseSize >= 0 && rawBaseSize < SIZE_KEYS.length
          ? SIZE_KEYS[rawBaseSize]!
          : typeof rawBaseSize === "string" && (SIZE_KEYS as readonly string[]).includes(rawBaseSize)
            ? (rawBaseSize as SizeKey)
            : "med";

      const effectiveEquippedArmors = inAntimagicField
        ? (input.equippedArmors ?? []).map((a) => ({ ...a, enhAC: 0 }))
        : [...(input.equippedArmors ?? [])];

      const defaultLandSpeed =
        normalizedBaseSize === "sm"
        || normalizedBaseSize === "tiny"
        || normalizedBaseSize === "dim"
        || normalizedBaseSize === "fine"
          ? 20
          : 30;
      const baseSpeeds = Object.freeze({
        land: typeof input.speeds?.land === "number" && Number.isFinite(input.speeds.land)
          ? Math.max(0, input.speeds.land)
          : defaultLandSpeed,
        fly: typeof input.speeds?.fly === "number" && Number.isFinite(input.speeds.fly)
          ? Math.max(0, input.speeds.fly)
          : 0,
        swim: typeof input.speeds?.swim === "number" && Number.isFinite(input.speeds.swim)
          ? Math.max(0, input.speeds.swim)
          : 0,
        climb: typeof input.speeds?.climb === "number" && Number.isFinite(input.speeds.climb)
          ? Math.max(0, input.speeds.climb)
          : 0,
        burrow: typeof input.speeds?.burrow === "number" && Number.isFinite(input.speeds.burrow)
          ? Math.max(0, input.speeds.burrow)
          : 0,
      });
      const hpValue = typeof input.hp === "number" && Number.isFinite(input.hp) ? input.hp : 0;
      const casterLevel = typeof input.casterLevel === "number" && Number.isFinite(input.casterLevel)
        ? Math.max(0, input.casterLevel)
        : level;
      const mythicTier = typeof input.mythicTier === "number" && Number.isFinite(input.mythicTier)
        ? Math.max(0, input.mythicTier)
        : 0;

      const baseline: NormalizedActorBaseline = Object.freeze({
        baseAbilities: Object.freeze(baseAbilities),
        abilityDamage: Object.freeze(abilityDamage),
        abilityPenalty: Object.freeze(abilityPenalty),
        baseSize: normalizedBaseSize,
        stature: input.stature ?? "tall",
        level,
        bab: input.bab ?? 0,
        baseSaves: Object.freeze(baseSaves),
        classes: Object.freeze(classes),
        armorMaxDex: input.armorMaxDex ?? null,
        equippedArmors: Object.freeze(effectiveEquippedArmors),
        loseDexToAC: effectiveLoseDexToAC,
        denyDexCauses,
        hasUncannyDodge: actorHasUncannyDodge,
        flatFootedDeniesDex: ffDeniesDex,
        effectiveDexZero,
        gearItems: Object.freeze(gearItems),
        baseValues: stage1Values,
        knownSkills: Object.freeze([...(input.knownSkills ?? [])]),
        hpValue,
        casterLevel,
        mythicTier,
        baseSpeeds,
      });

      const activeRules = envelopes.map((e) => e.rule);

      return Object.freeze({
        stage: 1 as const,
        actorId: input.actorId,
        rulesetVariant: input.rulesetVariant,
        activeRules: Object.freeze(activeRules),
        activeOptions,
        resolvedChoices: Object.freeze(resolvedChoices),
        grantedItems: Object.freeze(grantedItems),
        archetypeConflicts: Object.freeze(archetypeResolution.conflicts),
        activeClassFeatures: Object.freeze(archetypeResolution.activeFeatures),
        rollOptions: Object.freeze(rollOptionRes.entries),
        suppressedRollOptions: Object.freeze(rollOptionRes.suppressedConflicts),
        inAntimagicField,
        suppressedAntimagicCount,
        suppressedAntimagicDiagnostics: Object.freeze(suppressedAntimagicDiagnostics),
        _envelopes: Object.freeze(envelopes),
        _inputSnapshot: baseline,
      });
    },

    /* ---------------------------------------------------------------------- */
    /*  STAGE 2: Polymorph, Size & Frozen Ability Mods                        */
    /* ---------------------------------------------------------------------- */
    runStage2(stage1: PipelineStage1State): PipelineStage2State {
      const baseline = stage1._inputSnapshot;
      const stage2Options = new Set<string>(stage1.activeOptions);
      const stage2Context: RollContext = { options: stage2Options, values: baseline.baseValues };

      // 2A. Evaluate PolymorphForm rules (Single-Polymorph Law, melded gear, size-spell suppression)
      const polyRules: PolymorphFormRule[] = [];
      for (let i = 0; i < stage1._envelopes.length; i += 1) {
        if (stage1._envelopes[i]!.rule.key === "PolymorphForm") {
          polyRules.push(stage1._envelopes[i]!.rule as PolymorphFormRule);
        }
      }
      const polyRes = evaluatePolymorphForms(
        polyRules,
        baseline.gearItems,
        stage2Context,
        stage1.rulesetVariant,
      );

      if (polyRes.activeForm) {
        stage2Options.add("self:polymorphed");
        stage2Options.add(`self:polymorph:${polyRes.activeForm.subschoolTag}`);
      }

      // 2B. Filter out melded-gear rules and suppressed non-polymorph size spells
      const survivingEnvelopes: RuleEnvelope[] = [];
      for (let i = 0; i < stage1._envelopes.length; i += 1) {
        const env = stage1._envelopes[i]!;
        if (env.itemId && polyRes.meldedItemIds.has(env.itemId)) continue;
        if (polyRes.suppressNonPolymorphSizeSpells && env.isSizeSpell) continue;
        survivingEnvelopes.push(env);
      }

      // Stage 2 rollData contains ONLY Stage 1 structural values (cannot read AC/saves/skills/ability mods)
      const stage2SpeedNodes = buildSpeedRollDataNodes(baseline.baseSpeeds);
      const stage2RollData: FormulaRollData = {
        details: { level: { value: baseline.level } },
        attributes: {
          bab: { total: baseline.bab },
          hd: { total: baseline.level },
          hp: { value: baseline.hpValue },
          speed: stage2SpeedNodes,
        },
        movement: stage2SpeedNodes,
        classes: Object.fromEntries(
          Object.entries(baseline.classes).map(([k, lvl]) => [k, { level: lvl }]),
        ),
        item: {
          level: baseline.level,
          unlevel: baseline.level,
          uses: { value: 0 },
        },
        level: baseline.level,
        bab: baseline.bab,
        cl: baseline.casterLevel,
        tier: baseline.mythicTier,
        size: SIZE_KEYS.indexOf(baseline.baseSize),
        sizeKey: baseline.baseSize,
      };

      // 2C. Resolve final size & base natural reach
      let finalSize: SizeKey = baseline.baseSize;
      if (polyRes.activeForm) {
        finalSize = polyRes.activeForm.targetSize;
      } else {
        let maxSizeUp = 0;
        let maxSizeDown = 0;
        for (let i = 0; i < survivingEnvelopes.length; i += 1) {
          const env = survivingEnvelopes[i]!;
          if (env.rule.key !== "FlatModifier") continue;
          const fm = env.rule as FlatModifierRule;
          const selectors = Array.isArray(fm.selector) ? fm.selector : [fm.selector];
          if (!selectors.includes("size")) continue;
          if (isDeferredFlatModifier(fm)) continue;
          const evaluated = evaluateFlatModifier(fm, stage2Context, stage2RollData, {
            rulesetVariant: stage1.rulesetVariant,
            defaultSourceTag: env.itemTag ?? undefined,
            defaultSourceLabel: env.itemName ?? undefined,
          });
          for (const mod of evaluated) {
            if (mod.target !== "size") continue;
            if (mod.value > maxSizeUp) maxSizeUp = mod.value;
            if (mod.value < maxSizeDown) maxSizeDown = mod.value;
          }
        }
        const netSizeDelta = Math.trunc(maxSizeUp + maxSizeDown);
        if (netSizeDelta !== 0) {
          finalSize = stepSizeKey(baseline.baseSize, netSizeDelta);
        }
      }

      stage2Options.add(`self:size:${finalSize}`);
      const sizeAcMod = SIZE_AC_MOD[finalSize];
      const sizeSpecialMod = SIZE_SPECIAL_MOD[finalSize];

      const reachTable = baseline.stature === "long" ? NATURAL_REACH_LONG : NATURAL_REACH_TALL;
      const naturalReach = reachTable[finalSize];
      const reachFt = polyRes.activeForm?.reachFt !== undefined ? polyRes.activeForm.reachFt : naturalReach.melee;
      const reachWeaponFt = polyRes.activeForm?.reachFt !== undefined
        ? polyRes.activeForm.reachFt * 2
        : naturalReach.reach;

      // 2D. Resolve Ability Scores (str..cha) via BonusLedger & FREEZE before Stage 3
      const abilityLedger = createLedger({});
      if (polyRes.activeForm) {
        const polyTag = polyRes.activeForm.sourceTag ?? `polymorph:${polyRes.activeForm.formName}`;
        for (const abl of ABILITY_KEYS) {
          const bonus = polyRes.abilityBonuses[abl];
          if (!bonus || bonus.value === 0) continue;
          abilityLedger.add({
            target: abl,
            value: bonus.value,
            bonusType: "size",
            sourceTag: polyTag,
            sourceLabel: polyRes.activeForm.formName,
          });
        }
      }

      for (let i = 0; i < survivingEnvelopes.length; i += 1) {
        const env = survivingEnvelopes[i]!;
        if (env.rule.key !== "FlatModifier") continue;
        const fm = env.rule as FlatModifierRule;
        if (isDeferredFlatModifier(fm)) continue;

        const selectors = Array.isArray(fm.selector) ? fm.selector : [fm.selector];
        let targetsAnyAbility = false;
        for (let s = 0; s < selectors.length; s += 1) {
          if (ABILITY_TARGET_SET.has(selectors[s]!)) {
            targetsAnyAbility = true;
            break;
          }
        }
        if (!targetsAnyAbility) continue;

        const evaluated = evaluateFlatModifier(fm, stage2Context, stage2RollData, {
          rulesetVariant: stage1.rulesetVariant,
          defaultSourceTag: env.itemTag ?? undefined,
          defaultSourceLabel: env.itemName ?? undefined,
        });
        for (let m = 0; m < evaluated.length; m += 1) {
          const entry = evaluated[m]!;
          if (ABILITY_TARGET_SET.has(entry.target)) {
            abilityLedger.add(entry);
          }
        }
      }

      const abilityRes = abilityLedger.resolve();
      const abilityTotals = {} as Record<AbilityKey, number>;
      const abilityMods = {} as Record<AbilityKey, number>;

      for (let i = 0; i < ABILITY_KEYS.length; i += 1) {
        const abl = ABILITY_KEYS[i]!;
        const total = Math.max(0, baseline.baseAbilities[abl] + (abilityRes.totals.get(abl) ?? 0));
        abilityTotals[abl] = total;
        abilityMods[abl] = computeAbilityMod(
          total,
          baseline.abilityDamage[abl],
          baseline.abilityPenalty[abl],
        );
      }

      Object.freeze(abilityTotals);
      Object.freeze(abilityMods);

      return Object.freeze({
        stage: 2 as const,
        size: finalSize,
        sizeAcMod,
        sizeSpecialMod,
        reachFt,
        reachWeaponFt,
        abilityTotals,
        abilityMods,
        meldedItemIds: polyRes.meldedItemIds,
        activePolymorph: polyRes.activeForm,
        suppressedPolymorphs: Object.freeze(polyRes.suppressedForms),
        suppressedSizeSpells: polyRes.suppressNonPolymorphSizeSpells,
        activeOptions: stage2Options,
        abilityShadowed: Object.freeze(abilityRes.shadowed),
        _survivingEnvelopes: Object.freeze(survivingEnvelopes),
      });
    },

    /* ---------------------------------------------------------------------- */
    /*  STAGE 3: Algebraic Modifier Resolution                                */
    /* ---------------------------------------------------------------------- */
    runStage3(stage1: PipelineStage1State, stage2: PipelineStage2State): PipelineStage3State {
      const baseline = stage1._inputSnapshot;
      const stage3Values = new Map<string, number | string>(baseline.baseValues);
      for (let i = 0; i < ABILITY_KEYS.length; i += 1) {
        const abl = ABILITY_KEYS[i]!;
        stage3Values.set(`ability:${abl}:total`, stage2.abilityTotals[abl]);
        stage3Values.set(`ability:${abl}:mod`, stage2.abilityMods[abl]);
      }

      const stage3Context: RollContext = {
        options: stage2.activeOptions,
        values: stage3Values,
      };

      const abilitiesRollData: Record<string, { total: number; mod: number }> = {};
      for (let i = 0; i < ABILITY_KEYS.length; i += 1) {
        const abl = ABILITY_KEYS[i]!;
        abilitiesRollData[abl] = {
          total: stage2.abilityTotals[abl],
          mod: stage2.abilityMods[abl],
        };
      }

      const stage3SpeedNodes = buildSpeedRollDataNodes(baseline.baseSpeeds);
      const rollData: FormulaRollData = Object.freeze({
        abilities: Object.freeze(abilitiesRollData),
        attributes: Object.freeze({
          bab: Object.freeze({ total: baseline.bab }),
          hd: Object.freeze({ total: baseline.level }),
          hp: Object.freeze({ value: baseline.hpValue }),
          speed: stage3SpeedNodes,
        }),
        movement: stage3SpeedNodes,
        details: Object.freeze({
          level: Object.freeze({ value: baseline.level }),
        }),
        classes: Object.freeze(
          Object.fromEntries(
            Object.entries(baseline.classes).map(([k, lvl]) => [k, Object.freeze({ level: lvl })]),
          ),
        ),
        item: Object.freeze({
          level: baseline.level,
          unlevel: baseline.level,
          uses: Object.freeze({ value: 0 }),
        }),
        level: baseline.level,
        bab: baseline.bab,
        cl: baseline.casterLevel,
        cha: stage2.abilityMods.cha,
        tier: baseline.mythicTier,
        size: SIZE_KEYS.indexOf(stage2.size),
        sizeKey: stage2.size,
      });

      const ledgerOpts: StackingLedgerOptions = {
        denyDexToAC: baseline.loseDexToAC,
        denyDexCauses: baseline.denyDexCauses,
        hasUncannyDodge: baseline.hasUncannyDodge,
        knownSkills: baseline.knownSkills,
      };
      const unconditionalLedger = createLedger(ledgerOpts);

      // 3A. Equipped Armor & Shield (RE-025: single highest-total suit per slot, never max(base)+max(enh))
      const respectsWild = stage2.activePolymorph?.respectsWildArmorEnchant ?? true;
      const bestArmor = selectBestArmorByKind(baseline.equippedArmors, stage2.meldedItemIds, respectsWild, "armor");
      const bestShield = selectBestArmorByKind(baseline.equippedArmors, stage2.meldedItemIds, respectsWild, "shield");

      if (bestArmor) {
        if (bestArmor.base > 0) {
          unconditionalLedger.add({
            target: "ac",
            value: bestArmor.base,
            bonusType: "armor",
            sourceTag: `armor:${bestArmor.item.id}`,
            sourceLabel: bestArmor.item.name,
          });
        }
        if (bestArmor.enh > 0) {
          unconditionalLedger.add({
            target: "ac",
            value: bestArmor.enh,
            bonusType: "armorEnhancement",
            sourceTag: `armor-enh:${bestArmor.item.id}`,
            sourceLabel: `${bestArmor.item.name} (Enhancement)`,
          });
        }
      }

      if (bestShield) {
        if (bestShield.base > 0) {
          unconditionalLedger.add({
            target: "ac",
            value: bestShield.base,
            bonusType: "shield",
            sourceTag: `shield:${bestShield.item.id}`,
            sourceLabel: bestShield.item.name,
          });
        }
        if (bestShield.enh > 0) {
          unconditionalLedger.add({
            target: "ac",
            value: bestShield.enh,
            bonusType: "shieldEnhancement",
            sourceTag: `shield-enh:${bestShield.item.id}`,
            sourceLabel: `${bestShield.item.name} (Enhancement)`,
          });
        }
      }

      // Compute effective armor maxDex cap across non-melded equipped armors/shields and explicit override
      let effectiveArmorMaxDex: number | null = baseline.armorMaxDex;
      for (let i = 0; i < baseline.equippedArmors.length; i += 1) {
        const item = baseline.equippedArmors[i]!;
        if (item.equipped === false) continue;
        if (stage2.meldedItemIds.has(item.id) && !(respectsWild && item.hasWildEnchant)) continue;
        if (item.maxDex !== undefined && item.maxDex !== null) {
          effectiveArmorMaxDex = effectiveArmorMaxDex === null
            ? item.maxDex
            : Math.min(effectiveArmorMaxDex, item.maxDex);
        }
      }

      // Polymorph natural armor bonus
      if (stage2.activePolymorph?.naturalArmorBonus) {
        unconditionalLedger.add({
          target: "ac",
          value: stage2.activePolymorph.naturalArmorBonus,
          bonusType: "naturalArmor",
          sourceTag: stage2.activePolymorph.sourceTag ?? `polymorph:${stage2.activePolymorph.formName}`,
          sourceLabel: stage2.activePolymorph.formName,
        });
      }

      // 3B. Partition FlatModifier rules into unconditional vs predicated/deferred
      const predicatedOrDeferredFlatRules: {
        rule: FlatModifierRule;
        sourceTag: string;
        sourceLabel: string;
        itemLevel?: number;
        itemUsesValue?: number;
      }[] = [];
      const statRepRules: StatReplacementRule[] = [];
      const resDRRules: ResistanceDRRule[] = [];
      const critSpecRules: CriticalSpecRule[] = [];
      const unconditionalAliases = new Set<string>();
      let blockedAbilityCycleCount = 0;

      for (let i = 0; i < stage2._survivingEnvelopes.length; i += 1) {
        const env = stage2._survivingEnvelopes[i]!;
        const rule = env.rule;

        switch (rule.key) {
          case "FlatModifier": {
            const fm = rule as FlatModifierRule;
            // Ability targets were resolved & frozen in Stage 2; ignore ability-only rules in Stage 3
            if (isFlatModifierTargetingAbilitiesOnly(fm)) {
              // If a deferred or predicated rule attempted to target abilities after Stage 2, count it
              if (isDeferredFlatModifier(fm)) {
                blockedAbilityCycleCount += 1;
              }
              break;
            }
            const sourceTag = fm.sourceTag ?? env.itemTag ?? fm.id ?? fm.label ?? `flat-${i}`;
            const sourceLabel = fm.label ?? env.itemName ?? sourceTag;
            const hasPredicates = Boolean(fm.predicate && fm.predicate.length > 0);
            const deferred = isDeferredFlatModifier(fm);

            if (deferred || hasPredicates) {
              predicatedOrDeferredFlatRules.push({
                rule: fm,
                sourceTag,
                sourceLabel,
                ...(env.itemLevel !== undefined ? { itemLevel: env.itemLevel } : {}),
                ...(env.itemUsesValue !== undefined ? { itemUsesValue: env.itemUsesValue } : {}),
              });
            } else {
              const itemRollData = resolveItemRollData(rollData, baseline.level, env.itemLevel, env.itemUsesValue);
              const entries = evaluateFlatModifier(fm, stage3Context, itemRollData, {
                rulesetVariant: stage1.rulesetVariant,
                defaultSourceTag: sourceTag,
                defaultSourceLabel: sourceLabel,
              });
              for (let m = 0; m < entries.length; m += 1) {
                const entry = entries[m]!;
                const target = canonicalizePipelineSelector(entry.target);
                if (ABILITY_TARGET_SET.has(target)) {
                  blockedAbilityCycleCount += 1;
                  continue;
                }
                if (target !== entry.target) unconditionalAliases.add(entry.target);
                unconditionalLedger.add(target === entry.target ? entry : { ...entry, target });
              }
            }
            break;
          }
          case "StatReplacement":
            statRepRules.push(rule as StatReplacementRule);
            break;
          case "ResistanceDR": {
            const drRule = rule as ResistanceDRRule;
            const instanceParts: string[] = [];
            if (env.itemId) instanceParts.push(env.itemId);
            if (env.itemCreatedTime != null) instanceParts.push(String(env.itemCreatedTime));
            if (drRule.id) {
              const scopedId = instanceParts.length > 0 && !drRule.id.startsWith(`${instanceParts[0]}:`)
                ? `${instanceParts.join(":")}:${drRule.id}`
                : drRule.id;
              resDRRules.push({ ...drRule, id: scopedId });
            } else if (instanceParts.length > 0) {
              resDRRules.push({ ...drRule, id: `${instanceParts.join(":")}:dr:${i}` });
            } else {
              resDRRules.push({ ...drRule, id: `actor-dr:${i}` });
            }
            break;
          }
          case "CriticalSpec":
            critSpecRules.push(rule as CriticalSpecRule);
            break;
          default:
            break;
        }
      }

      // 3C. Resolve StatReplacement rules
      const statRepRes = evaluateStatReplacements(
        statRepRules,
        stage2.abilityMods,
        stage3Context,
        stage1.rulesetVariant,
      );

      // Clone unconditional ledger and add Stage-3-active predicated (non-deferred) rules
      const stage3Ledger = unconditionalLedger.clone();
      const stage3Aliases = new Set<string>(unconditionalAliases);
      for (let i = 0; i < predicatedOrDeferredFlatRules.length; i += 1) {
        const item = predicatedOrDeferredFlatRules[i]!;
        if (isDeferredFlatModifier(item.rule)) continue;
        const itemRollData = resolveItemRollData(rollData, baseline.level, item.itemLevel, item.itemUsesValue);
        const entries = evaluateFlatModifier(item.rule, stage3Context, itemRollData, {
          rulesetVariant: stage1.rulesetVariant,
          defaultSourceTag: item.sourceTag,
          defaultSourceLabel: item.sourceLabel,
        });
        for (let m = 0; m < entries.length; m += 1) {
          const entry = entries[m]!;
          const target = canonicalizePipelineSelector(entry.target);
          if (ABILITY_TARGET_SET.has(target)) {
            blockedAbilityCycleCount += 1;
            continue;
          }
          if (target !== entry.target) stage3Aliases.add(entry.target);
          stage3Ledger.add(target === entry.target ? entry : { ...entry, target });
        }
      }

      const ledgerRes = stage3Ledger.resolve();
      const stage3Totals = mirrorUsedAliasesInTotals(ledgerRes.totals, stage3Aliases);
      const allShadowed: ShadowedModifierDiagnostic[] = [
        ...stage2.abilityShadowed,
        ...ledgerRes.shadowed,
      ];

      // 3D. Resolve ResistanceDR & CriticalSpec
      const defenses = evaluateResistanceDR(
        resDRRules,
        stage3Context,
        rollData,
        stage1.rulesetVariant,
      );
      const criticalSpec = evaluateCriticalSpec(
        critSpecRules,
        20,
        2,
        stage3Context,
        rollData,
        { rulesetVariant: stage1.rulesetVariant },
      );

      const rawStage3Entries: readonly BonusLedgerEntry[] = typeof stage3Ledger.getEntries === "function"
        ? stage3Ledger.getEntries()
        : (Array.isArray((stage3Ledger as unknown as { entries?: unknown }).entries)
          ? (stage3Ledger as unknown as { entries: readonly BonusLedgerEntry[] }).entries
          : []);
      const publicLedgerEntries = rawStage3Entries.map((e) => ({
        target: e.target,
        value: e.value,
        bonusType: e.bonusType,
        sourceTag: e.sourceTag,
        sourceLabel: e.sourceLabel,
        ...(e.abilitySource !== undefined ? { abilitySource: e.abilitySource } : {}),
        ...(e.abilityDerivation !== undefined ? { abilityDerivation: e.abilityDerivation } : {}),
      }));

      return Object.freeze({
        stage: 3 as const,
        totals: stage3Totals,
        shadowed: Object.freeze(allShadowed),
        statReplacements: statRepRes.byTarget,
        statReplacementAmbiguities: Object.freeze(statRepRes.ambiguities),
        defenses,
        criticalSpec,
        effectiveArmorMaxDex,
        blockedAbilityCycleCount,
        ledger: new BonusLedger(publicLedgerEntries),
        _unconditionalLedger: unconditionalLedger,
        _stage3Ledger: stage3Ledger,
        _unconditionalAliases: unconditionalAliases,
        _predicatedOrDeferredFlatRules: Object.freeze(predicatedOrDeferredFlatRules),
        _rollData: rollData,
        _stage3Context: stage3Context,
        _survivingEnvelopes: stage2._survivingEnvelopes,
      });
    },

    /* ---------------------------------------------------------------------- */
    /*  STAGE 4: Derived Combat, Reach, CMD, Saves & Auras                    */
    /* ---------------------------------------------------------------------- */
    runStage4(
      stage1: PipelineStage1State,
      stage2: PipelineStage2State,
      stage3: PipelineStage3State,
    ): PipelineStage4State {
      const baseline = stage1._inputSnapshot;
      const totals = stage3.totals;
      const mods = stage2.abilityMods;
      const reps = stage3.statReplacements;

      // 4A. AC / Touch / Flat-Footed (with StatReplacement + armor Max Dex cap + effectiveDenyDex + Helpless Dex=0)
      const acDexRep = reps.get("ac:dex");
      const acAbility: AbilityKey = acDexRep ? acDexRep.effectiveAbility : "dex";
      const rawAcAblMod = baseline.effectiveDexZero && acAbility === "dex"
        ? -5
        : (acDexRep ? acDexRep.effectiveMod : mods.dex);
      const acRespectsMaxDex = acDexRep ? acDexRep.respectsArmorMaxDex : true;
      const acDenyFF = acDexRep ? acDexRep.denyWhenFlatFooted : true;

      let appliedAcAblMod = rawAcAblMod;
      if (baseline.loseDexToAC && acDenyFF) {
        appliedAcAblMod = Math.min(0, appliedAcAblMod);
      }
      if (stage3.effectiveArmorMaxDex !== null && acRespectsMaxDex) {
        appliedAcAblMod = Math.min(stage3.effectiveArmorMaxDex, appliedAcAblMod);
      }

      let ffAcAblMod = rawAcAblMod;
      if (baseline.flatFootedDeniesDex && acDenyFF) {
        ffAcAblMod = Math.min(0, ffAcAblMod);
      } else if (stage3.effectiveArmorMaxDex !== null && acRespectsMaxDex) {
        ffAcAblMod = Math.min(stage3.effectiveArmorMaxDex, ffAcAblMod);
      }

      // Resolve Stage-4 AC/CMD with positive base ability contributions registered in the
      // `untypedAbilityMod` bucket (Master Spec v2.5 L1.2) without polluting Stage-3 modifier-only
      // totals returned by `evaluateRollContext`.
      const resolveDerivedBucket = (
        bucketTarget: "ac-normal" | "ac-touch" | "ac-ff" | "cmd" | "cmd-ff",
        baseAbility: AbilityKey,
        baseMod: number,
        baseSourceTag: string,
      ): number => {
        const canonicalTarget = `__derived__:${bucketTarget}`;
        const projected = typeof stage3._stage3Ledger.getProjectedEntriesFor === "function"
          ? stage3._stage3Ledger.getProjectedEntriesFor(bucketTarget)
          : [];
        const bucketEntries: BonusLedgerEntry[] = projected.map((e) => ({
          target: canonicalTarget,
          value: e.value,
          bonusType: e.bonusType,
          sourceTag: e.sourceTag,
          sourceLabel: e.sourceLabel,
          ...(e.abilitySource !== undefined ? { abilitySource: e.abilitySource } : {}),
          ...(e.abilityDerivation !== undefined ? { abilityDerivation: e.abilityDerivation } : {}),
        }));
        if (baseMod > 0) {
          bucketEntries.push({
            target: canonicalTarget,
            value: baseMod,
            bonusType: "untyped",
            sourceTag: baseSourceTag,
            sourceLabel: `${baseAbility.toUpperCase()} Modifier`,
            abilitySource: baseAbility,
            abilityDerivation: "untypedAbilityMod",
          });
        }
        const negBase = baseMod < 0 ? baseMod : 0;
        const resolved = resolveBonusLedger(canonicalTarget, bucketEntries);
        return negBase + resolved.total;
      };

      const acNormal = 10 + stage2.sizeAcMod + resolveDerivedBucket("ac-normal", acAbility, appliedAcAblMod, "base:ac-ability");
      const acTouch = 10 + stage2.sizeAcMod + resolveDerivedBucket("ac-touch", acAbility, appliedAcAblMod, "base:ac-ability");
      const acFlatFooted = 10 + stage2.sizeAcMod + resolveDerivedBucket("ac-ff", acAbility, ffAcAblMod, "base:ac-ability");

      // 4B. CMD & FF-CMD (RE-006 negative AC penalties + RE-015 loseDexToAC clamp & dodge strip + Helpless Dex=0)
      const cmdDexRep = reps.get("cmd:dex");
      const cmdDexAbility: AbilityKey = cmdDexRep ? cmdDexRep.effectiveAbility : "dex";
      const rawCmdDexMod = baseline.effectiveDexZero && cmdDexAbility === "dex"
        ? -5
        : (cmdDexRep ? cmdDexRep.effectiveMod : mods.dex);
      const cmdDenyFF = cmdDexRep ? cmdDexRep.denyWhenFlatFooted : true;

      const appliedCmdDexMod = baseline.loseDexToAC && cmdDenyFF
        ? Math.min(0, rawCmdDexMod)
        : rawCmdDexMod;
      const ffCmdDexMod = baseline.flatFootedDeniesDex && cmdDenyFF
        ? Math.min(0, rawCmdDexMod)
        : rawCmdDexMod;

      const cmdTotal = 10 + baseline.bab + mods.str + stage2.sizeSpecialMod
        + resolveDerivedBucket("cmd", cmdDexAbility, appliedCmdDexMod, "base:cmd-dex-ability");
      const cmdFlatFooted = 10 + baseline.bab + mods.str + stage2.sizeSpecialMod
        + resolveDerivedBucket("cmd-ff", cmdDexAbility, ffCmdDexMod, "base:cmd-dex-ability");

      // 4C. CMB (CRB p. 198: Tiny, Diminutive, and Fine creatures use Dexterity instead of Strength)
      const cmbRep = reps.get("cmb");
      const usesTinyDexCmb = stage2.size === "fine" || stage2.size === "dim" || stage2.size === "tiny";
      const cmbAblMod = cmbRep ? cmbRep.effectiveMod : (usesTinyDexCmb ? mods.dex : mods.str);
      const cmb = baseline.bab + cmbAblMod + stage2.sizeSpecialMod + (totals.get("cmb") ?? 0);

      // 4D. Saving Throws (with StatReplacement e.g. Sidestep Secret Cha to Ref)
      const fortAblMod = reps.get("save:fort")?.effectiveMod ?? mods.con;
      const refAblMod = reps.get("save:ref")?.effectiveMod ?? mods.dex;
      const willAblMod = reps.get("save:will")?.effectiveMod ?? mods.wis;
      const fort = baseline.baseSaves.fort + fortAblMod + (totals.get("fort") ?? 0);
      const ref = baseline.baseSaves.ref + refAblMod + (totals.get("ref") ?? 0);
      const will = baseline.baseSaves.will + willAblMod + (totals.get("will") ?? 0);

      // 4E. Initiative (with StatReplacement e.g. Noble Scion)
      const initAblMod = reps.get("init")?.effectiveMod ?? mods.dex;
      const init = initAblMod + (totals.get("init") ?? 0);

      // 4F. Reach (RE-005: base + reachModifiers, NEVER clobbered!)
      const reachModifier = totals.get("reach") ?? 0;
      const reachMelee = Math.max(0, stage2.reachFt + reachModifier);
      const reachWeapon = Math.max(0, stage2.reachWeaponFt + reachModifier);

      // 4G. Attack & Damage baseline totals
      const meleeAtkAbl = reps.get("attack:melee")?.effectiveMod ?? mods.str;
      const rangedAtkAbl = reps.get("attack:ranged")?.effectiveMod ?? mods.dex;
      const meleeDmgAbl = reps.get("damage:melee")?.effectiveMod ?? mods.str;
      const rangedDmgAbl = reps.get("damage:ranged")?.effectiveMod ?? 0;

      const meleeAttack = baseline.bab + meleeAtkAbl + stage2.sizeAcMod + (totals.get("melee-attack") ?? 0);
      const rangedAttack = baseline.bab + rangedAtkAbl + stage2.sizeAcMod + (totals.get("ranged-attack") ?? 0);
      const meleeDamage = meleeDmgAbl + (totals.get("melee-damage") ?? 0);
      const rangedDamage = rangedDmgAbl + (totals.get("ranged-damage") ?? 0);

      // 4G2. HP, SR, Bonus Feats/Ranks, Spellcasting, Speeds, Senses & Ability Checks
      const hpMaxBonus = totals.get("hp-max") ?? 0;
      const fastHealing = Math.max(0, totals.get("fast-healing") ?? 0);
      const sr = Math.max(0, totals.get("sr") ?? 0);
      const bonusFeats = totals.get("bonus-feats") ?? 0;
      const bonusSkillRanks = totals.get("bonus-skill-ranks") ?? 0;

      const casterLevelBonus = totals.get("cl") ?? 0;
      const casterLevel = Math.max(0, baseline.casterLevel + casterLevelBonus);
      const concentrationBonus = totals.get("concentration") ?? 0;
      const spellDcBonus = totals.get("spell-dc") ?? 0;
      const dcBySchoolMutable: Record<string, number> = {};
      const clBySchoolMutable: Record<string, number> = {};
      const sortedTotalKeys = [...totals.keys()].sort();
      for (let i = 0; i < sortedTotalKeys.length; i += 1) {
        const k = sortedTotalKeys[i]!;
        if (k.startsWith("dc:school:")) {
          dcBySchoolMutable[k.slice("dc:school:".length)] = totals.get(k)!;
        } else if (k.startsWith("cl:school:")) {
          clBySchoolMutable[k.slice("cl:school:".length)] = totals.get(k)!;
        }
      }

      const speed = Object.freeze({
        land: Math.max(0, baseline.baseSpeeds.land + (totals.get("speed:land") ?? 0)),
        fly: Math.max(0, baseline.baseSpeeds.fly + (totals.get("speed:fly") ?? 0)),
        swim: Math.max(0, baseline.baseSpeeds.swim + (totals.get("speed:swim") ?? 0)),
        climb: Math.max(0, baseline.baseSpeeds.climb + (totals.get("speed:climb") ?? 0)),
        burrow: Math.max(0, baseline.baseSpeeds.burrow + (totals.get("speed:burrow") ?? 0)),
      });

      const senses = Object.freeze({
        darkvision: Math.max(0, totals.get("sense:darkvision") ?? 0),
        blindsense: Math.max(0, totals.get("sense:blindsense") ?? 0),
        blindsight: Math.max(0, totals.get("sense:blindsight") ?? 0),
        tremorsense: Math.max(0, totals.get("sense:tremorsense") ?? 0),
        scent: Math.max(0, totals.get("sense:scent") ?? 0),
      });

      const abilityCheckAll = totals.get("ability-check:all") ?? 0;
      const abilityChecks = Object.freeze({
        all: abilityCheckAll,
        str: mods.str + abilityCheckAll + (totals.get("ability-check:str") ?? 0),
        dex: mods.dex + abilityCheckAll + (totals.get("ability-check:dex") ?? 0),
        con: mods.con + abilityCheckAll + (totals.get("ability-check:con") ?? 0),
        int: mods.int + abilityCheckAll + (totals.get("ability-check:int") ?? 0),
        wis: mods.wis + abilityCheckAll + (totals.get("ability-check:wis") ?? 0),
        cha: mods.cha + abilityCheckAll + (totals.get("ability-check:cha") ?? 0),
      });

      // 4H. Auras, DamageDice, Metamagic
      const auraRules: AuraRule[] = [];
      const damageDiceRules: DamageDiceRule[] = [];
      const metamagicRules: MetamagicModifierRule[] = [];
      for (let i = 0; i < stage3._survivingEnvelopes.length; i += 1) {
        const rule = stage3._survivingEnvelopes[i]!.rule;
        if (rule.key === "Aura") auraRules.push(rule as AuraRule);
        else if (rule.key === "DamageDice") damageDiceRules.push(rule as DamageDiceRule);
        else if (rule.key === "MetamagicModifier") metamagicRules.push(rule as MetamagicModifierRule);
      }

      const auras = evaluateAuras(auraRules, stage3._stage3Context, stage3._rollData, stage1.rulesetVariant);
      const damageDice = evaluateDamageDice(damageDiceRules, stage3._stage3Context, stage3._rollData, {
        rulesetVariant: stage1.rulesetVariant,
      });
      const metamagic = evaluateMetamagicModifiers(metamagicRules, 1, stage3._stage3Context, {
        rulesetVariant: stage1.rulesetVariant,
      });

      const derived: DerivedActorTotals = Object.freeze({
        ac: Object.freeze({
          normal: acNormal,
          touch: acTouch,
          flatFooted: acFlatFooted,
          ability: acAbility,
          appliedAbilityMod: appliedAcAblMod,
          maxDexCap: acRespectsMaxDex ? stage3.effectiveArmorMaxDex : null,
        }),
        cmd: Object.freeze({
          total: cmdTotal,
          flatFooted: cmdFlatFooted,
          dexAbility: cmdDexAbility,
          appliedDexMod: appliedCmdDexMod,
        }),
        cmb,
        saves: Object.freeze({ fort, ref, will }),
        init,
        reach: Object.freeze({
          baseMelee: stage2.reachFt,
          baseReachWeapon: stage2.reachWeaponFt,
          modifier: reachModifier,
          melee: reachMelee,
          reachWeapon,
        }),
        attack: Object.freeze({ melee: meleeAttack, ranged: rangedAttack }),
        damage: Object.freeze({ melee: meleeDamage, ranged: rangedDamage }),
        hp: Object.freeze({ maxBonus: hpMaxBonus, fastHealing }),
        sr,
        bonusFeats,
        bonusSkillRanks,
        spellcasting: Object.freeze({
          casterLevel,
          casterLevelBonus,
          concentrationBonus,
          spellDcBonus,
          dcBySchool: Object.freeze(dcBySchoolMutable),
          clBySchool: Object.freeze(clBySchoolMutable),
        }),
        speed,
        senses,
        abilityChecks,
        defenses: stage3.defenses,
        auras: Object.freeze(auras),
        damageDice,
        criticalSpec: stage3.criticalSpec,
        metamagic,
        grantedItems: stage1.grantedItems,
        diagnostics: Object.freeze({
          shadowed: stage3.shadowed,
          archetypeConflicts: stage1.archetypeConflicts,
          statReplacementAmbiguities: stage3.statReplacementAmbiguities,
          suppressedPolymorphs: stage2.suppressedPolymorphs,
          suppressedRollOptions: stage1.suppressedRollOptions,
          suppressedAntimagic: stage1.suppressedAntimagicDiagnostics,
          blockedAbilityCycleCount: stage3.blockedAbilityCycleCount,
        }),
      });

      return Object.freeze({
        stage: 4 as const,
        rollContext: Object.freeze({
          options: new Set(stage3._stage3Context.options),
          values: new Map(stage3._stage3Context.values),
        }),
        derived,
        _stage1: stage1,
        _stage2: stage2,
        _stage3: stage3,
      });
    },

    /* ---------------------------------------------------------------------- */
    /*  STAGE 5: Roll-Time Cloned-Context Predicates (Zero Mutation)          */
    /* ---------------------------------------------------------------------- */
    runStage5(
      stage4: PipelineStage4State,
      rollTimeContext: RollContext,
    ): PipelineStage5Result {
      return pipeline.evaluateRollContext(stage4, "all", rollTimeContext);
    },

    evaluateRollContext(
      preparedState: PipelineStage4State | PreparedActorState,
      domain: string,
      extraPredicates?: ExtraRollPredicates,
    ): PipelineStage5Result {
      const stage4 = "stage4" in preparedState ? preparedState.stage4 : preparedState;
      const stage1 = stage4._stage1;
      const stage2 = stage4._stage2;
      const stage3 = stage4._stage3;

      let extraOptions: Iterable<string> | undefined;
      let extraValues: ReadonlyMap<string, number | string> | Readonly<Record<string, number | string>> | undefined;
      let event: ActionTriggerRule["event"] | undefined;
      let weapon: TriggerWeaponInfo | undefined;
      let resourcePools: Readonly<Record<string, number>> | undefined;
      let targetIsSelf: boolean | undefined;
      let solidShadowsActive: boolean | undefined;

      if (Array.isArray(extraPredicates)) {
        extraOptions = extraPredicates as readonly string[];
      } else if (extraPredicates && typeof extraPredicates === "object") {
        const predObj = extraPredicates as Exclude<ExtraRollPredicates, readonly string[]>;
        if ("options" in predObj) extraOptions = predObj.options;
        if ("values" in predObj) extraValues = predObj.values;
        if ("event" in predObj) event = predObj.event;
        if ("weapon" in predObj) weapon = predObj.weapon;
        if ("resourcePools" in predObj) resourcePools = predObj.resourcePools;
        if ("targetIsSelf" in predObj) targetIsSelf = predObj.targetIsSelf;
        if ("solidShadowsActive" in predObj) solidShadowsActive = predObj.solidShadowsActive;
      }

      const domainTags = extractDomainOptionTags(domain);
      const mergedOptions: string[] = [...domainTags];
      if (extraOptions) {
        for (const opt of extraOptions) mergedOptions.push(opt);
      }

      // Clone RollContext without ever mutating stage4.rollContext
      const clonedContext = cloneRollContext(stage4.rollContext, mergedOptions, extraValues);

      // Clone Stage 3 unconditional ledger without ever mutating stage3
      const clonedLedger = stage3._unconditionalLedger.clone();
      const stage5Aliases = new Set<string>(stage3._unconditionalAliases);

      // Re-evaluate all predicated and deferred FlatModifier rules against cloned Stage 5 context
      for (let i = 0; i < stage3._predicatedOrDeferredFlatRules.length; i += 1) {
        const item = stage3._predicatedOrDeferredFlatRules[i]!;
        const itemRollData = resolveItemRollData(
          stage3._rollData,
          stage1._inputSnapshot.level,
          item.itemLevel,
          item.itemUsesValue,
        );
        const entries = evaluateFlatModifier(item.rule, clonedContext, itemRollData, {
          rulesetVariant: stage1.rulesetVariant,
          defaultSourceTag: item.sourceTag,
          defaultSourceLabel: item.sourceLabel,
        });
        for (let m = 0; m < entries.length; m += 1) {
          const entry = entries[m]!;
          const target = canonicalizePipelineSelector(entry.target);
          if (ABILITY_TARGET_SET.has(target)) continue;
          if (target !== entry.target) stage5Aliases.add(entry.target);
          clonedLedger.add(target === entry.target ? entry : { ...entry, target });
        }
      }

      const resolved = clonedLedger.resolve();
      const canonicalDomain = canonicalizePipelineSelector(domain);
      if (canonicalDomain !== domain) stage5Aliases.add(domain);
      const stage5Modifiers = mirrorUsedAliasesInTotals(resolved.totals, stage5Aliases);
      const stage4Total = stage3.totals.get(canonicalDomain) ?? 0;
      const stage5Total = resolved.totals.get(canonicalDomain) ?? 0;

      // Evaluate DamageDice, CriticalSpec, ActionTrigger, SpellEffectLink under cloned context
      const damageDiceRules: DamageDiceRule[] = [];
      const critSpecRules: CriticalSpecRule[] = [];
      const triggerRules: ActionTriggerRule[] = [];
      const spellLinkRules: SpellEffectLinkRule[] = [];

      for (let i = 0; i < stage3._survivingEnvelopes.length; i += 1) {
        const rule = stage3._survivingEnvelopes[i]!.rule;
        switch (rule.key) {
          case "DamageDice":
            damageDiceRules.push(rule as DamageDiceRule);
            break;
          case "CriticalSpec":
            critSpecRules.push(rule as CriticalSpecRule);
            break;
          case "ActionTrigger":
            triggerRules.push(rule as ActionTriggerRule);
            break;
          case "SpellEffectLink":
            spellLinkRules.push(rule as SpellEffectLinkRule);
            break;
          default:
            break;
        }
      }

      const selectorFilter = domain !== "all" ? domain : undefined;
      const damageDice = evaluateDamageDice(damageDiceRules, clonedContext, stage3._rollData, {
        rulesetVariant: stage1.rulesetVariant,
        ...(selectorFilter !== undefined ? { selectorFilter } : {}),
      });
      const criticalSpec = evaluateCriticalSpec(critSpecRules, 20, 2, clonedContext, stage3._rollData, {
        rulesetVariant: stage1.rulesetVariant,
        ...(selectorFilter !== undefined ? { selectorFilter } : {}),
      });
      const actionTriggers = event
        ? evaluateActionTriggers(triggerRules, event, clonedContext, {
          rulesetVariant: stage1.rulesetVariant,
          ...(weapon !== undefined ? { weapon } : {}),
          ...(resourcePools !== undefined ? { resourcePools } : {}),
        })
        : [];
      const spellEffectLinks: EvaluatedSpellEffectLink[] = [];
      for (let i = 0; i < spellLinkRules.length; i += 1) {
        const evaluated = evaluateSpellEffectLink(spellLinkRules[i]!, clonedContext, stage3._rollData, {
          rulesetVariant: stage1.rulesetVariant,
          ...(targetIsSelf !== undefined ? { targetIsSelf } : {}),
          ...(solidShadowsActive !== undefined ? { solidShadowsActive } : {}),
        });
        if (evaluated) spellEffectLinks.push(evaluated);
      }

      return Object.freeze({
        stage: 5 as const,
        domain,
        rollContext: clonedContext,
        modifiers: stage5Modifiers,
        domainTotal: stage5Total,
        domainDelta: stage5Total - stage4Total,
        shadowed: Object.freeze([...stage2.abilityShadowed, ...resolved.shadowed]),
        damageDice,
        criticalSpec,
        actionTriggers: Object.freeze(actionTriggers),
        spellEffectLinks: Object.freeze(spellEffectLinks),
      });
    },

    prepare(input: ActorPipelineInput): PreparedActorState {
      const stage1 = pipeline.runStage1(input);
      const stage2 = pipeline.runStage2(stage1);
      const stage3 = pipeline.runStage3(stage1, stage2);
      const stage4 = pipeline.runStage4(stage1, stage2, stage3);
      return Object.freeze({ stage1, stage2, stage3, stage4 });
    },
  };

  return pipeline;
}

/**
 * Default singleton ActorPreparationPipeline instance.
 */
export const DEFAULT_ACTOR_PREPARATION_PIPELINE: ActorPreparationPipeline = createActorPreparationPipeline();

/**
 * Standalone Stage 5 convenience helper: evaluates situational/target predicates
 * without mutating prepared actor state.
 */
export function evaluateRollContext(
  preparedState: PipelineStage4State | PreparedActorState,
  domain: string,
  extraPredicates?: ExtraRollPredicates,
): PipelineStage5Result {
  return DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(preparedState, domain, extraPredicates);
}

/**
 * Convenience class wrapper exposing ActorPreparationPipeline as a constructible value
 * as well as matching the exported TypeScript interface contract.
 */
export class PF1eActorPreparationPipeline implements ActorPreparationPipeline {
  readonly stages = PIPELINE_STAGES;
  private readonly inner: ActorPreparationPipeline;

  constructor(options: ActorPreparationPipelineOptions = {}) {
    this.inner = createActorPreparationPipeline(options);
  }

  runStage1(input: ActorPipelineInput): PipelineStage1State {
    return this.inner.runStage1(input);
  }

  runStage2(stage1: PipelineStage1State): PipelineStage2State {
    return this.inner.runStage2(stage1);
  }

  runStage3(stage1: PipelineStage1State, stage2: PipelineStage2State): PipelineStage3State {
    return this.inner.runStage3(stage1, stage2);
  }

  runStage4(
    stage1: PipelineStage1State,
    stage2: PipelineStage2State,
    stage3: PipelineStage3State,
  ): PipelineStage4State {
    return this.inner.runStage4(stage1, stage2, stage3);
  }

  runStage5(stage4: PipelineStage4State, rollTimeContext: RollContext): PipelineStage5Result {
    return this.inner.runStage5(stage4, rollTimeContext);
  }

  prepare(input: ActorPipelineInput): PreparedActorState {
    return this.inner.prepare(input);
  }

  evaluateRollContext(
    preparedState: PipelineStage4State | PreparedActorState,
    domain: string,
    extraPredicates?: ExtraRollPredicates,
  ): PipelineStage5Result {
    return this.inner.evaluateRollContext(preparedState, domain, extraPredicates);
  }
}
