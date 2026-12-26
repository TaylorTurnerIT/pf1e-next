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
  type PredicateStatement,
  type ResistanceDRRule,
  type RollContext,
  type RollOptionRule,
  type RuleModifierScope,
  type RulesetVariant,
  type SaveKey,
  type ShadowedModifierDiagnostic,
  type SizeKey,
  type SpellEffectLinkRule,
  type StatReplacementRule,
} from "../engine/types";
import {
  cloneRollContext,
  evaluateNumericValue,
  evaluatePredicates,
  interpolateChoiceTemplate,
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
import { evaluateGrantItem, normalizeGrantUuid, type EvaluatedGrantedItem } from "./elements/grant-item";
import { buildEitrSyntheticRules } from "./eitr-ruleset";
import {
  buildAbpSyntheticRules,
  evaluateAbpProfile,
  isBigSixBonusItem,
  normalizeAbpConfig,
  resolveArmorAttunementForSlot,
  shouldApplyAbpToActor,
  type AbpActorKind,
  type AbpArmorAttunementResolution,
  type AbpPipelineSummary,
  type AbpResolvedProfile,
  type AbpRulesConfig,
  type AbpSuppressedItemDiagnostic,
  type ActorAbpSelections,
} from "./abp-engine";
import { computeMythicPipelineModifiers, type MythicPathSlug } from "./mythic-and-tech-engine";
import { normalizeClassTag } from "../engine/class-tags";
import { getPrePolymorphSizeAdjustment } from "../engine/polymorph-engine";
import { kineticistElementalOverflow } from "./occult-subsystems-engine";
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
  /** Optional total +X bonus equivalent of special abilities on this armor/shield (e.g., Fortification +1, Wild +3) for ABP `raw_subtract`. */
  readonly specialAbilityEquiv?: number;
  readonly maxDex?: number | null;
  readonly isBroken?: boolean;
  readonly hasWildEnchant?: boolean;
  readonly equipped?: boolean;
  readonly isNonMetal?: boolean;
}

export interface SubsystemsHubPipelineState {
  readonly kineticist?: {
    readonly burn?: number;
    readonly kineticistLevel?: number;
    readonly overflowAbilityPicks?: readonly AbilityKey[];
  };
  readonly occultist?: {
    readonly resonantPowers?: readonly {
      readonly school: string;
      readonly focusInvested?: number;
      readonly selector?: string | readonly string[];
      readonly bonusType?: FlatModifierRule["bonusType"];
      readonly value?: number;
      readonly label?: string;
    }[];
  };
  readonly medium?: {
    readonly spirit?: string;
    readonly spiritBonus?: number;
    readonly influence?: number;
    readonly seanceBoonSelector?: string;
    readonly seanceBoonValue?: number;
  };
  readonly mesmerist?: {
    readonly stareActive?: boolean;
    readonly painfulStareActive?: boolean;
    readonly psychicInception?: boolean;
    readonly mesmeristLevel?: number;
  };
  readonly psychic?: {
    readonly centered?: boolean;
    readonly logicalSpell?: boolean;
    readonly intuitiveSpell?: boolean;
    readonly phrenicPoolRemaining?: number;
  };
}

export interface ActorItemInput {
  readonly id: string;
  readonly name: string;
  readonly tag?: string;
  readonly type?: string;
  readonly uuid?: string;
  readonly sourceUuid?: string;
  readonly classTag?: string;
  readonly associations?: { readonly classes?: readonly string[] };
  readonly enabled?: boolean;
  readonly rules?: readonly PF1RuleElementSource[];
  readonly choices?: Readonly<Record<string, string>>;
  readonly isPhysicalGear?: boolean;
  readonly isArmorOrShield?: boolean;
  readonly isConstantMagicBonus?: boolean;
  /** True when this item is a magic item suppressed inside Antimagic Field (separate from polymorph melding). */
  readonly isMagicItem?: boolean;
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
    readonly associations?: { readonly classes?: readonly string[] };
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
  readonly baseAbilities?: Partial<Record<AbilityKey, number | null>>;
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
  /** Optional explicit encumbrance Max Dex cap (e.g. Medium = 3, Heavy = 1) preserved even when armor melds. */
  readonly encumbranceMaxDex?: number | null;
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
  /** Optional mythic path (enables Mythic bonus HP, Amazing Initiative, and tier ability bonuses via `computeMythicPipelineModifiers`). */
  readonly mythicPath?: MythicPathSlug;
  /** Optional Tier 2/4/6/8/10 mythic `+2` ability increase picks (requires `mythicPath` + `mythicTier >= 2`). */
  readonly mythicAbilityPicks?: readonly AbilityKey[];
  /** Optional base movement speeds in feet (default: land 30 for Med+/20 for Small-, others 0). */
  readonly speeds?: Partial<Record<"land" | "fly" | "swim" | "climb" | "burrow", number>>;
  /** Optional Automatic Bonus Progression (ABP) world config & actor selections (zero effect when disabled or omitted). */
  readonly abp?: {
    readonly config: AbpRulesConfig;
    readonly selections?: ActorAbpSelections;
    readonly actorKind?: AbpActorKind;
    readonly masterLevel?: number;
  };
  /** Optional Subsystems Hub live state (also read from `flags["pf1-next"].subsystemsHub`). */
  readonly subsystemsHub?: SubsystemsHubPipelineState;
  readonly flags?: {
    readonly ["pf1-next"]?: {
      readonly subsystemsHub?: SubsystemsHubPipelineState;
      readonly abp?: ActorAbpSelections;
    };
  };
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
  readonly itemSourceUuid?: string | null;
  readonly owningClassTag?: string | null;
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

  // CRB p. 241: PolymorphForm (Beast Shape, Wild Shape (Su), Alter Self, etc.) and SpellEffectLink
  // default to magical ("spell") inside Antimagic Field unless explicitly marked (Ex)/amfExempt above.
  if (rule.key === "PolymorphForm" || rule.key === "SpellEffectLink") {
    return "spell";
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
  if (
    item?.isMagicItem === true
    || item?.isConstantMagicBonus === true
    || lowerRuleTag.startsWith("magic:")
    || lowerItemTag.startsWith("magic:")
  ) {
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
  readonly nonAbilities: Readonly<Record<AbilityKey, boolean>>;
  readonly abilityDamage: Readonly<Record<AbilityKey, number>>;
  readonly abilityPenalty: Readonly<Record<AbilityKey, number>>;
  readonly baseSize: SizeKey;
  readonly stature: "tall" | "long";
  readonly level: number;
  readonly bab: number;
  readonly baseSaves: Readonly<Record<SaveKey, number>>;
  readonly classes: Readonly<Record<string, number>>;
  readonly rollDataClasses: Readonly<Record<string, number>>;
  readonly armorMaxDex: number | null;
  readonly encumbranceMaxDex: number | null;
  readonly equippedArmors: readonly ActorEquipmentArmorInput[];
  readonly hasEquipmentContext: boolean;
  readonly hasEncumbranceContext: boolean;
  readonly loseDexToAC: boolean;
  readonly denyDexCauses: ReadonlySet<DenyDexCause>;
  readonly hasUncannyDodge: boolean;
  readonly flatFootedDeniesDex: boolean;
  readonly effectiveDexZero: boolean;
  readonly effectiveStrZero: boolean;
  readonly hasNoStrScore: boolean;
  readonly speedMultiplier: number;
  readonly immobile: boolean;
  readonly gearItems: readonly PolymorphGearDescriptor[];
  readonly baseValues: ReadonlyMap<string, number | string>;
  readonly knownSkills: readonly string[];
  readonly hpValue: number;
  readonly casterLevel: number;
  readonly mythicTier: number;
  readonly baseSpeeds: Readonly<Record<"land" | "fly" | "swim" | "climb" | "burrow", number>>;
  readonly abpProfile: AbpResolvedProfile | null;
  readonly abpSuppressedBigSixItems: readonly AbpSuppressedItemDiagnostic[];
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
    itemId?: string | null;
    itemTag?: string | null;
    itemLevel?: number;
    itemUsesValue?: number;
  }[];
  readonly _rollData: FormulaRollData;
  readonly _stage3Context: RollContext;
  readonly _survivingEnvelopes: readonly RuleEnvelope[];
  readonly _abpArmorResolution: AbpArmorAttunementResolution | null;
  readonly _abpShieldResolution: AbpArmorAttunementResolution | null;
  readonly _abpClothingResolution: AbpArmorAttunementResolution | null;
  readonly _abpSuppressedBigSixItems: readonly AbpSuppressedItemDiagnostic[];
  readonly _abpSuppressedSpecialAbilityItemIds: readonly string[];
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
    readonly ability: AbilityKey;
    readonly abilityMod: number;
    readonly abilityTotalBonus: number;
  };
  readonly skills: Readonly<
    Record<
      string,
      {
        readonly ability: AbilityKey;
        readonly abilityMod: number;
        readonly modifier: number;
        readonly total: number;
      }
    >
  >;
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
  /** Resolved Automatic Bonus Progression summary (strictly `null` when ABP is disabled or does not apply). */
  readonly abpSummary?: AbpPipelineSummary | null;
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
  readonly statReplacements?: ReadonlyMap<string, ResolvedStatReplacement>;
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
  tiny: { melee: 0, reach: 5 },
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
  tiny: { melee: 0, reach: 5 },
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
  "hp:max": "hp-max",
  "all-checks": "ability-check:all",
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

const STAGE5_DOMAIN_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  ac: "ac-normal",
  "ac:dex": "ac-normal",
  touch: "ac-touch",
  "ac:touch": "ac-touch",
  "flat-footed": "ac-ff",
  flatfooted: "ac-ff",
  "ac:ff": "ac-ff",
  "save:fort": "fort",
  "save:ref": "ref",
  "save:will": "will",
  "attack:melee": "melee-attack",
  "attack:ranged": "ranged-attack",
  "damage:melee": "melee-damage",
  "damage:ranged": "ranged-damage",
  "cmd:dex": "cmd",
});

function canonicalizeStage5Domain(domain: string): string {
  const trimmed = domain.trim();
  const lower = trimmed.toLowerCase();
  if (lower in STAGE5_DOMAIN_ALIASES) {
    return STAGE5_DOMAIN_ALIASES[lower]!;
  }
  return canonicalizePipelineSelector(trimmed);
}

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
  const dmgPen = Math.floor(Math.abs(damage) / 2);
  const ablPen = Math.floor(Math.abs(penalty) / 2);
  return Math.max(-5, baseMod - dmgPen - ablPen);
}

function bindItemRollDataToResistanceDR(
  rule: ResistanceDRRule,
  env: RuleEnvelope,
  baseRollData: FormulaRollData,
  context: RollContext,
  fallbackLevel: number,
): ResistanceDRRule {
  if (env.itemLevel === undefined && env.itemUsesValue === undefined) return rule;
  const itemRollData = resolveItemRollData(baseRollData, fallbackLevel, env.itemLevel, env.itemUsesValue);
  const nextVal = rule.value !== undefined && typeof rule.value !== "number"
    ? evaluateNumericValue(rule.value, itemRollData, context.values)
    : rule.value;
  const nextPool = rule.poolMax !== undefined && rule.poolMax !== null && typeof rule.poolMax !== "number"
    ? evaluateNumericValue(rule.poolMax, itemRollData, context.values)
    : rule.poolMax;
  return {
    ...rule,
    ...(nextVal !== undefined && Number.isFinite(nextVal) ? { value: nextVal } : {}),
    ...(nextPool !== undefined && (nextPool === null || Number.isFinite(nextPool)) ? { poolMax: nextPool } : {}),
  };
}

function bindItemRollDataToCriticalSpec(
  rule: CriticalSpecRule,
  env: RuleEnvelope,
  baseRollData: FormulaRollData,
  context: RollContext,
  fallbackLevel: number,
): CriticalSpecRule {
  if (env.itemLevel === undefined && env.itemUsesValue === undefined) return rule;
  const itemRollData = resolveItemRollData(baseRollData, fallbackLevel, env.itemLevel, env.itemUsesValue);
  const nextConfirm = rule.confirmBonus !== undefined && typeof rule.confirmBonus === "string"
    ? evaluateNumericValue(rule.confirmBonus, itemRollData, context.values)
    : rule.confirmBonus;
  const nextOnCrit = rule.onCritApplyCondition?.save
    ? {
      ...rule.onCritApplyCondition,
      save: {
        ...rule.onCritApplyCondition.save,
        dc: String(evaluateNumericValue(rule.onCritApplyCondition.save.dc, itemRollData, context.values)),
      },
    }
    : rule.onCritApplyCondition;
  return {
    ...rule,
    ...(nextConfirm !== undefined && Number.isFinite(nextConfirm) ? { confirmBonus: nextConfirm } : {}),
    ...(nextOnCrit !== undefined ? { onCritApplyCondition: nextOnCrit } : {}),
  };
}

function bindItemRollDataToAura(
  rule: AuraRule,
  env: RuleEnvelope,
  baseRollData: FormulaRollData,
  context: RollContext,
  fallbackLevel: number,
): AuraRule {
  if (env.itemLevel === undefined && env.itemUsesValue === undefined) return rule;
  const itemRollData = resolveItemRollData(baseRollData, fallbackLevel, env.itemLevel, env.itemUsesValue);
  const nextRadius = typeof rule.radiusFt === "string"
    ? evaluateNumericValue(rule.radiusFt, itemRollData, context.values)
    : rule.radiusFt;
  const nextEffects = rule.effects.map((eff) =>
    eff.save
      ? {
        ...eff,
        save: {
          ...eff.save,
          dc: String(evaluateNumericValue(eff.save.dc, itemRollData, context.values)),
        },
      }
      : eff,
  );
  return {
    ...rule,
    ...(Number.isFinite(nextRadius) ? { radiusFt: nextRadius } : {}),
    effects: nextEffects,
  };
}

function bindItemRollDataToDamageDice(
  rule: DamageDiceRule,
  env: RuleEnvelope,
  baseRollData: FormulaRollData,
  context: RollContext,
  fallbackLevel: number,
): DamageDiceRule {
  if (env.itemLevel === undefined && env.itemUsesValue === undefined) return rule;
  const itemRollData = resolveItemRollData(baseRollData, fallbackLevel, env.itemLevel, env.itemUsesValue);
  const nextCount = rule.diceNumber !== undefined && typeof rule.diceNumber !== "number"
    ? evaluateNumericValue(rule.diceNumber, itemRollData, context.values)
    : rule.diceNumber;
  return {
    ...rule,
    ...(nextCount !== undefined && Number.isFinite(nextCount) ? { diceNumber: nextCount } : {}),
  };
}

interface BaseAbilityContribution {
  readonly ability: AbilityKey;
  readonly mod: number;
  readonly sourceTag: string;
}

interface DerivedBucketResolution {
  readonly total: number;
  readonly shadowed: readonly ShadowedModifierDiagnostic[];
}

function resolveDerivedBucketWithLedger(
  ledger: StackingLedgerLike,
  bucketTargets: readonly string[],
  displayTarget: string,
  baseAbilities: readonly BaseAbilityContribution[],
  options: {
    readonly denyDexCauses?: ReadonlySet<DenyDexCause>;
    readonly hasUncannyDodge?: boolean;
    readonly maxDexCap?: number | null;
    readonly maxDexAbility?: AbilityKey | null;
    readonly denyPositiveAbilities?: ReadonlySet<AbilityKey>;
  } = {},
): DerivedBucketResolution {
  const canonicalTarget = `__derived__:${displayTarget}`;
  const seenRefs = new Set<object>();
  const bucketEntries: BonusLedgerEntry[] = [];

  if (typeof ledger.getProjectedEntriesFor === "function") {
    for (let t = 0; t < bucketTargets.length; t += 1) {
      const projected = ledger.getProjectedEntriesFor(bucketTargets[t]!);
      for (let i = 0; i < projected.length; i += 1) {
        const e = projected[i]!;
        if (seenRefs.has(e)) continue;
        seenRefs.add(e);
        if (
          options.denyPositiveAbilities &&
          e.value > 0 &&
          e.abilitySource &&
          options.denyPositiveAbilities.has(e.abilitySource) &&
          (e.abilityDerivation === "untypedAbilityMod" || (e.abilityDerivation === undefined && e.bonusType === "untyped"))
        ) {
          continue;
        }
        bucketEntries.push({
          target: canonicalTarget,
          value: e.value,
          bonusType: e.bonusType,
          sourceTag: e.sourceTag,
          sourceLabel: e.sourceLabel,
          ...(e.abilitySource !== undefined ? { abilitySource: e.abilitySource } : {}),
          ...(e.abilityDerivation !== undefined ? { abilityDerivation: e.abilityDerivation } : {}),
        });
      }
    }
  }

  let negBase = 0;
  for (let i = 0; i < baseAbilities.length; i += 1) {
    const ba = baseAbilities[i]!;
    if (ba.mod > 0) {
      if (options.denyPositiveAbilities?.has(ba.ability)) {
        continue;
      }
      bucketEntries.push({
        target: canonicalTarget,
        value: ba.mod,
        bonusType: "untyped",
        sourceTag: ba.sourceTag,
        sourceLabel: `${ba.ability.toUpperCase()} Modifier`,
        abilitySource: ba.ability,
        abilityDerivation: "untypedAbilityMod",
      });
    } else if (ba.mod < 0) {
      negBase += ba.mod;
    }
  }

  const resolved = resolveBonusLedger(canonicalTarget, bucketEntries, {
    ...(options.denyDexCauses !== undefined ? { denyDexCauses: options.denyDexCauses } : {}),
    ...(options.hasUncannyDodge !== undefined ? { hasUncannyDodge: options.hasUncannyDodge } : {}),
    rejectInherentOnNonAbility: true,
  });

  // Apply Armor Max Dex AFTER Paizo June 2013 FAQ double-ability-mod deduplication so an
  // untyped Dex-to-AC FlatModifier cannot beat a pre-capped base Dex entry and bypass Max Dex.
  let maxDexAdjustment = 0;
  if (
    options.maxDexCap !== undefined &&
    options.maxDexCap !== null &&
    options.maxDexAbility !== undefined &&
    options.maxDexAbility !== null
  ) {
    for (let i = 0; i < resolved.winningModifiers.length; i += 1) {
      const mod = resolved.winningModifiers[i]!;
      if (
        mod.effectiveValue > 0 &&
        mod.abilitySource === options.maxDexAbility &&
        mod.abilityDerivation === "untypedAbilityMod" &&
        mod.effectiveValue > options.maxDexCap
      ) {
        maxDexAdjustment -= mod.effectiveValue - options.maxDexCap;
      }
    }
  }

  const shadowed: ShadowedModifierDiagnostic[] = resolved.shadowedModifiers.map((s) => ({
    ...s,
    target: displayTarget,
  }));

  return {
    total: negBase + resolved.total + maxDexAdjustment,
    shadowed,
  };
}

function getEffectiveAbilityMod(
  abl: AbilityKey,
  mods: Readonly<Record<AbilityKey, number>>,
  baseline: NormalizedActorBaseline,
): number {
  if (baseline.nonAbilities[abl]) return 0;
  if (abl === "str" && baseline.hasNoStrScore) return 0;
  if (abl === "str" && baseline.effectiveStrZero) return -5;
  if (abl === "dex" && baseline.effectiveDexZero) return -5;
  return mods[abl];
}

function getSkillReplacementKey(
  skillId: string,
  reps: ReadonlyMap<string, ResolvedStatReplacement>,
): ResolvedStatReplacement | undefined {
  const direct = reps.get(`skill:${skillId}`);
  if (direct) return direct;
  const canonical = canonicalizePipelineSelector(`skill:${skillId}`);
  if (canonical !== `skill:${skillId}`) {
    return reps.get(canonical);
  }
  for (const [alias, canon] of Object.entries(PIPELINE_SELECTOR_ALIASES)) {
    if (canon === `skill:${skillId}` && reps.has(alias)) {
      return reps.get(alias);
    }
  }
  return undefined;
}

const DEFAULT_SKILL_ABILITY: Readonly<Record<string, AbilityKey>> = Object.freeze({
  acrobatics: "dex",
  appraise: "int",
  bluff: "cha",
  climb: "str",
  craft: "int",
  diplomacy: "cha",
  disableDevice: "dex",
  disguise: "cha",
  escapeArtist: "dex",
  fly: "dex",
  handleAnimal: "cha",
  heal: "wis",
  intimidate: "cha",
  knowledge: "int",
  linguistics: "int",
  perception: "wis",
  perform: "cha",
  profession: "wis",
  ride: "dex",
  senseMotive: "wis",
  sleightOfHand: "dex",
  spellcraft: "int",
  stealth: "dex",
  survival: "wis",
  swim: "str",
  useMagicDevice: "cha",
});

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

interface AbpEvaluatedArmorPick {
  readonly item: ActorEquipmentArmorInput;
  readonly base: number;
  readonly itemEnh: number;
  readonly abpEnh: number;
  readonly total: number;
  readonly abpResolution: AbpArmorAttunementResolution;
}

function selectBestArmorByKindWithAbp(
  armors: readonly ActorEquipmentArmorInput[],
  meldedItemIds: ReadonlySet<string>,
  respectsWild: boolean,
  kind: "armor" | "shield",
  abpProfile: AbpResolvedProfile,
  hasEquippedArmor: boolean,
): {
  best: AbpEvaluatedArmorPick | null;
  meldedAttunedResolution: AbpArmorAttunementResolution | null;
} {
  let best: AbpEvaluatedArmorPick | null = null;
  let meldedAttunedResolution: AbpArmorAttunementResolution | null = null;

  for (let i = 0; i < armors.length; i += 1) {
    const item = armors[i]!;
    if (item.kind !== kind) continue;
    if (item.equipped === false) continue;

    const isMelded = meldedItemIds.has(item.id);
    const resolution = resolveArmorAttunementForSlot(abpProfile, {
      kind: item.kind,
      itemId: item.id,
      name: item.name,
      itemEnhancement: item.enhAC,
      ...(item.specialAbilityEquiv !== undefined ? { specialAbilityEquiv: item.specialAbilityEquiv } : {}),
      equipped: true,
      melded: isMelded,
      ...(item.hasWildEnchant !== undefined ? { hasWildEnchant: item.hasWildEnchant } : {}),
      respectsWild,
      hasEquippedArmor,
    });

    if (isMelded && !(respectsWild && item.hasWildEnchant)) {
      if (
        !meldedAttunedResolution
        && (item.id === abpProfile.armorAttunement.primaryItemId
          || item.id === abpProfile.armorAttunement.secondaryItemId)
      ) {
        meldedAttunedResolution = resolution;
      }
      continue;
    }

    const effectiveItemEnh = resolution.itemEnhancementSuppressed ? 0 : Math.max(0, item.enhAC || 0);
    const abpFlatEnh = resolution.applies ? resolution.abpFlatEnhancement : 0;
    const winningEnh = Math.max(effectiveItemEnh, abpFlatEnh);

    const contrib = computeEffectiveArmorContribution({
      ...item,
      enhAC: winningEnh,
    });
    if (contrib.total <= 0) continue;

    // For broken armor, halve item and ABP enhancement contributions consistently with computeEffectiveArmorContribution
    const finalItemEnh = item.isBroken
      ? computeEffectiveArmorContribution({ ...item, enhAC: effectiveItemEnh }).enh
      : effectiveItemEnh;
    const finalAbpEnh = item.isBroken
      ? computeEffectiveArmorContribution({ ...item, enhAC: abpFlatEnh }).enh
      : abpFlatEnh;

    if (
      !best
      || contrib.total > best.total
      || (contrib.total === best.total && contrib.enh > Math.max(best.itemEnh, best.abpEnh))
    ) {
      best = {
        item,
        base: contrib.base,
        itemEnh: finalItemEnh,
        abpEnh: finalAbpEnh,
        total: contrib.total,
        abpResolution: resolution,
      };
    }
  }

  return { best, meldedAttunedResolution };
}

function isFlatModifierTargetingAbilitiesOnly(rule: FlatModifierRule): boolean {
  if (Array.isArray(rule.selector)) {
    return rule.selector.length > 0 && rule.selector.every((s) => ABILITY_TARGET_SET.has(s));
  }
  return ABILITY_TARGET_SET.has(rule.selector);
}

function interpolateString(
  value: string,
  choices: Readonly<Record<string, string>>,
): string {
  return value.includes("{") ? interpolateChoiceTemplate(value, choices) : value;
}

function interpolateStringArray(
  values: readonly string[],
  choices: Readonly<Record<string, string>>,
): string[] {
  let changed = false;
  const out: string[] = [];
  for (let i = 0; i < values.length; i += 1) {
    const orig = values[i]!;
    const next = interpolateString(orig, choices);
    if (next !== orig) changed = true;
    out.push(next);
  }
  return changed ? out : (values as string[]);
}

function interpolateSelectorChoices(
  selector: string | string[],
  choices: Readonly<Record<string, string>>,
): string | string[] {
  if (typeof selector === "string") {
    return interpolateString(selector, choices);
  }
  return interpolateStringArray(selector, choices);
}

function interpolatePredicateStatement(
  stmt: PredicateStatement,
  choices: Readonly<Record<string, string>>,
): PredicateStatement {
  if (typeof stmt === "string") {
    return interpolateString(stmt, choices);
  }
  if ("and" in stmt) {
    const next = interpolatePredicateArray(stmt.and, choices);
    return next === stmt.and ? stmt : { and: next };
  }
  if ("or" in stmt) {
    const next = interpolatePredicateArray(stmt.or, choices);
    return next === stmt.or ? stmt : { or: next };
  }
  if ("nor" in stmt) {
    const next = interpolatePredicateArray(stmt.nor, choices);
    return next === stmt.nor ? stmt : { nor: next };
  }
  if ("not" in stmt) {
    const next = interpolatePredicateStatement(stmt.not, choices);
    return next === stmt.not ? stmt : { not: next };
  }
  if ("eq" in stmt) {
    const [rawKey, rawExpected] = stmt.eq;
    const nextKey = interpolateString(rawKey, choices);
    const nextExpected = typeof rawExpected === "string"
      ? interpolateString(rawExpected, choices)
      : rawExpected;
    return nextKey === rawKey && nextExpected === rawExpected ? stmt : { eq: [nextKey, nextExpected] };
  }
  if ("gt" in stmt) {
    const nextKey = interpolateString(stmt.gt[0], choices);
    return nextKey === stmt.gt[0] ? stmt : { gt: [nextKey, stmt.gt[1]] };
  }
  if ("gte" in stmt) {
    const nextKey = interpolateString(stmt.gte[0], choices);
    return nextKey === stmt.gte[0] ? stmt : { gte: [nextKey, stmt.gte[1]] };
  }
  if ("lt" in stmt) {
    const nextKey = interpolateString(stmt.lt[0], choices);
    return nextKey === stmt.lt[0] ? stmt : { lt: [nextKey, stmt.lt[1]] };
  }
  if ("lte" in stmt) {
    const nextKey = interpolateString(stmt.lte[0], choices);
    return nextKey === stmt.lte[0] ? stmt : { lte: [nextKey, stmt.lte[1]] };
  }
  return stmt;
}

function interpolatePredicateArray(
  predicates: readonly PredicateStatement[],
  choices: Readonly<Record<string, string>>,
): PredicateStatement[] {
  let changed = false;
  const out: PredicateStatement[] = [];
  for (let i = 0; i < predicates.length; i += 1) {
    const orig = predicates[i]!;
    const next = interpolatePredicateStatement(orig, choices);
    if (next !== orig) changed = true;
    out.push(next);
  }
  return changed ? out : (predicates as PredicateStatement[]);
}

/**
 * Interpolates `{choice:<flag>}` and `{item|flags.pf1-next.choices.<flag>}` templates across
 * rule string fields (`FlatModifier.selector`, `DamageDice.damageType`, `ResistanceDR.energyTypes`,
 * `predicate` strings, etc.) using the owning item's resolved choices.
 */
export function interpolateRuleChoices<T extends PF1RuleElementSource>(
  rule: T,
  choices: Readonly<Record<string, string>>,
): T {
  if (Object.keys(choices).length === 0) return rule;

  let changed = false;
  const nextLabel = typeof rule.label === "string" ? interpolateString(rule.label, choices) : rule.label;
  if (nextLabel !== rule.label) changed = true;

  const nextSourceTag = typeof rule.sourceTag === "string" ? interpolateString(rule.sourceTag, choices) : rule.sourceTag;
  if (nextSourceTag !== rule.sourceTag) changed = true;

  const nextPredicate = rule.predicate ? interpolatePredicateArray(rule.predicate, choices) : rule.predicate;
  if (nextPredicate !== rule.predicate) changed = true;

  const r: PF1RuleElementSource = rule;

  const patchBase = <R extends PF1RuleElementSource>(base: R, extra: Partial<R>): R => ({
    ...base,
    ...(nextLabel !== undefined ? { label: nextLabel } : {}),
    ...(nextSourceTag !== undefined ? { sourceTag: nextSourceTag } : {}),
    ...(nextPredicate !== undefined ? { predicate: nextPredicate } : {}),
    ...extra,
  });

  switch (r.key) {
    case "FlatModifier": {
      const nextSelector = interpolateSelectorChoices(r.selector, choices);
      const nextDamageType = typeof r.damageType === "string"
        ? interpolateString(r.damageType, choices)
        : r.damageType;
      const nextDrBypass = Array.isArray(r.drBypass)
        ? interpolateStringArray(r.drBypass, choices)
        : r.drBypass;
      if (nextSelector !== r.selector || nextDamageType !== r.damageType || nextDrBypass !== r.drBypass) {
        changed = true;
      }
      return (changed
        ? patchBase(r, {
          selector: nextSelector,
          ...(nextDamageType !== undefined ? { damageType: nextDamageType } : {}),
          ...(nextDrBypass !== undefined ? { drBypass: nextDrBypass } : {}),
        })
        : r) as T;
    }
    case "DamageDice": {
      const nextSelector = interpolateSelectorChoices(r.selector, choices);
      const nextDamageType = interpolateString(r.damageType, choices);
      if (nextSelector !== r.selector || nextDamageType !== r.damageType) {
        changed = true;
      }
      return (changed
        ? patchBase(r, {
          selector: nextSelector,
          damageType: nextDamageType,
        })
        : r) as T;
    }
    case "ResistanceDR": {
      const nextEnergyTypes = r.energyTypes
        ? interpolateStringArray(r.energyTypes, choices)
        : r.energyTypes;
      const nextImmunities = r.conditionOrTraitImmunities
        ? interpolateStringArray(r.conditionOrTraitImmunities, choices)
        : r.conditionOrTraitImmunities;
      const nextBypassTraits = r.bypass?.traits
        ? interpolateStringArray(r.bypass.traits, choices)
        : r.bypass?.traits;
      const nextBypass = r.bypass && nextBypassTraits !== r.bypass.traits
        ? { ...r.bypass, traits: nextBypassTraits! }
        : r.bypass;
      if (
        nextEnergyTypes !== r.energyTypes
        || nextImmunities !== r.conditionOrTraitImmunities
        || nextBypass !== r.bypass
      ) {
        changed = true;
      }
      return (changed
        ? patchBase(r, {
          ...(nextEnergyTypes !== undefined ? { energyTypes: nextEnergyTypes } : {}),
          ...(nextImmunities !== undefined ? { conditionOrTraitImmunities: nextImmunities } : {}),
          ...(nextBypass !== undefined ? { bypass: nextBypass } : {}),
        })
        : r) as T;
    }
    case "StatReplacement": {
      const nextTarget = interpolateString(r.target, choices) as StatReplacementRule["target"];
      if (nextTarget !== r.target) changed = true;
      return (changed ? patchBase(r, { target: nextTarget }) : r) as T;
    }
    case "CriticalSpec": {
      const nextSelector = interpolateSelectorChoices(r.selector, choices);
      if (nextSelector !== r.selector) changed = true;
      return (changed ? patchBase(r, { selector: nextSelector }) : r) as T;
    }
    case "RollOption": {
      const nextDomain = interpolateString(r.domain, choices);
      const nextOption = interpolateString(r.option, choices);
      const nextExclusiveGroup = typeof r.exclusiveGroup === "string"
        ? interpolateString(r.exclusiveGroup, choices)
        : r.exclusiveGroup;
      const nextMutuallyExclusive = r.mutuallyExclusiveWith
        ? interpolateStringArray(r.mutuallyExclusiveWith, choices)
        : r.mutuallyExclusiveWith;
      let subChanged = false;
      const nextSuboptions = r.suboptions?.map((sub) => {
        const subVal = interpolateString(sub.value, choices);
        const subLbl = interpolateString(sub.label, choices);
        const subPred = sub.predicate ? interpolatePredicateArray(sub.predicate, choices) : sub.predicate;
        if (subVal !== sub.value || subLbl !== sub.label || subPred !== sub.predicate) {
          subChanged = true;
          return {
            ...sub,
            value: subVal,
            label: subLbl,
            ...(subPred !== undefined ? { predicate: subPred } : {}),
          };
        }
        return sub;
      });
      if (
        nextDomain !== r.domain
        || nextOption !== r.option
        || nextExclusiveGroup !== r.exclusiveGroup
        || nextMutuallyExclusive !== r.mutuallyExclusiveWith
        || subChanged
      ) {
        changed = true;
      }
      return (changed
        ? patchBase(r, {
          domain: nextDomain,
          option: nextOption,
          ...(nextExclusiveGroup !== undefined ? { exclusiveGroup: nextExclusiveGroup } : {}),
          ...(nextMutuallyExclusive !== undefined ? { mutuallyExclusiveWith: nextMutuallyExclusive } : {}),
          ...(nextSuboptions !== undefined ? { suboptions: nextSuboptions } : {}),
        })
        : r) as T;
    }
    case "Aura": {
      let effChanged = false;
      const nextEffects = r.effects.map((eff) => {
        const nextPred = eff.predicate ? interpolatePredicateArray(eff.predicate, choices) : eff.predicate;
        let inlineChanged = false;
        const nextInline = eff.inlineRules?.map((ir) => {
          const interp = interpolateRuleChoices(ir, choices);
          if (interp !== ir) inlineChanged = true;
          return interp;
        });
        if (nextPred !== eff.predicate || inlineChanged) {
          effChanged = true;
          return {
            ...eff,
            ...(nextPred !== undefined ? { predicate: nextPred } : {}),
            ...(nextInline !== undefined ? { inlineRules: nextInline } : {}),
          };
        }
        return eff;
      });
      if (effChanged) changed = true;
      return (changed ? patchBase(r, { effects: nextEffects }) : r) as T;
    }
    case "SpellEffectLink": {
      if (r.inlineEffect) {
        let inlineChanged = false;
        const nextRules = r.inlineEffect.rules.map((ir) => {
          const interp = interpolateRuleChoices(ir, choices);
          if (interp !== ir) inlineChanged = true;
          return interp;
        });
        if (inlineChanged) {
          changed = true;
          return patchBase(r, {
            inlineEffect: { ...r.inlineEffect, rules: nextRules },
          }) as T;
        }
      }
      return (changed ? patchBase(r, {}) : r) as T;
    }
    case "ActionTrigger": {
      let trigChanged = false;
      const nextPrecond = r.weaponPreconditions?.damageTypes
        ? (() => {
          const nextDts = interpolateStringArray(r.weaponPreconditions.damageTypes, choices);
          if (nextDts !== r.weaponPreconditions.damageTypes) {
            trigChanged = true;
            return { ...r.weaponPreconditions, damageTypes: nextDts };
          }
          return r.weaponPreconditions;
        })()
        : r.weaponPreconditions;
      const nextOutcome = r.outcome.kind === "apply-damage"
        ? (() => {
          const nextDt = interpolateString(r.outcome.damageType, choices);
          if (nextDt !== r.outcome.damageType) {
            trigChanged = true;
            return { ...r.outcome, damageType: nextDt };
          }
          return r.outcome;
        })()
        : r.outcome;
      if (trigChanged) changed = true;
      return (changed
        ? patchBase(r, {
          ...(nextPrecond !== undefined ? { weaponPreconditions: nextPrecond } : {}),
          outcome: nextOutcome,
        })
        : r) as T;
    }
    default:
      return (changed ? patchBase(r, {}) : r) as T;
  }
}

function matchesThisItemScope(
  scope: RuleModifierScope | undefined,
  itemId: string | null | undefined,
  itemTag: string | null | undefined,
  context: RollContext,
): boolean {
  if (scope !== "this-item" || !itemId) return true;
  if (
    context.options.has(`item:id:${itemId}`)
    || context.options.has(`weapon:id:${itemId}`)
    || (itemTag !== null && itemTag !== undefined && context.options.has(`item:tag:${itemTag}`))
    || context.values.get("item:id") === itemId
  ) {
    return true;
  }
  return false;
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
      const effectiveDexZero =
        Boolean(compiledConditions?.effectiveDexZero) || hasEffectiveDexZeroCause(denyDexCauses);
      const effectiveStrZero = Boolean(compiledConditions?.effectiveStrZero);
      const hasNoStrScore = Boolean(compiledConditions?.hasNoStrScore);
      const speedMultiplier =
        compiledConditions !== null && Number.isFinite(compiledConditions.speedMultiplier)
          ? Math.max(0, compiledConditions.speedMultiplier)
          : 1;
      const immobile = Boolean(compiledConditions?.immobile);

      const classes: Record<string, number> = {};
      const rollDataClasses: Record<string, number> = {};
      let computedLevel = 0;
      for (const [rawClsTag, clsLvl] of Object.entries(input.classes ?? {})) {
        if (!(clsLvl > 0)) continue;
        const clsTag = normalizeClassTag(rawClsTag);
        if (!clsTag) continue;
        classes[clsTag] = (classes[clsTag] ?? 0) + clsLvl;
        rollDataClasses[clsTag] = classes[clsTag]!;
        if (rawClsTag !== clsTag) {
          rollDataClasses[rawClsTag] = (rollDataClasses[rawClsTag] ?? 0) + clsLvl;
        }
        computedLevel += clsLvl;
        activeOptions.add(`self:class:${clsTag}`);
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
      const normalizedExistingUuids = new Set<string>();
      const gearItems: PolymorphGearDescriptor[] = [];
      const baseStoredChoices: Record<string, string> = { ...(input.storedChoices ?? {}) };
      const mergedChoices: Record<string, string> = { ...baseStoredChoices };
      const itemChoicesByItemId = new Map<string, Record<string, string>>();

      const inferOwningClassTag = (
        rule: PF1RuleElementSource,
        item?: ActorItemInput | null,
      ): string | null => {
        if (item?.classTag && item.classTag.trim()) return normalizeClassTag(item.classTag);
        const assoc = item?.associations?.classes ?? item?.system?.associations?.classes;
        if (Array.isArray(assoc) && assoc.length > 0 && typeof assoc[0] === "string" && assoc[0].trim()) {
          return normalizeClassTag(assoc[0]);
        }
        if (item?.type === "class" && item.tag && item.tag.trim()) {
          return normalizeClassTag(item.tag);
        }
        const tagCandidates = [rule.sourceTag, item?.tag];
        for (const candidate of tagCandidates) {
          if (typeof candidate !== "string") continue;
          const m = candidate.match(/^(?:class|class_feature|archetype):([a-z0-9_-]+)(?::|$)/i);
          if (m?.[1]) return normalizeClassTag(m[1]);
        }
        if (Array.isArray(rule.predicate)) {
          for (const pred of rule.predicate) {
            if (typeof pred === "string") {
              const sm = pred.match(/^self:class:([a-z0-9_-]+)$/i);
              if (sm?.[1]) return normalizeClassTag(sm[1]);
            } else if (pred && typeof pred === "object") {
              for (const val of Object.values(pred)) {
                if (Array.isArray(val) && typeof val[0] === "string") {
                  const cm = val[0].match(/^class:([a-z0-9_-]+):level$/i);
                  if (cm?.[1]) return normalizeClassTag(cm[1]);
                }
              }
            }
          }
        }
        return null;
      };

      const resolveClassLevelForTag = (clsTag: string): number => {
        const norm = normalizeClassTag(clsTag);
        if (!norm) return level;
        const classEntries = Object.entries(classes);
        // If the caller omitted `classes` entirely (synthetic rule-only preparation), fall back to `level`.
        if (classEntries.length === 0) return level;
        let best = 0;
        let foundAny = false;
        for (const [k, v] of classEntries) {
          const nk = normalizeClassTag(k);
          if (
            nk === norm
            || (norm === "monk" && nk === "unchained_monk")
            || (norm === "rogue" && nk === "unchained_rogue")
            || (norm === "barbarian" && nk === "unchained_barbarian")
            || (norm === "summoner" && nk === "unchained_summoner")
          ) {
            foundAny = true;
            best = Math.max(best, v);
          }
        }
        return foundAny ? best : 0;
      };

      for (let i = 0; i < input.rules.length; i += 1) {
        const rule = input.rules[i]!;
        if (rule.ignored) continue;
        if (!matchesRulesetScope(rule.rulesetScope, input.rulesetVariant)) continue;
        if (rule.id) seenRuleIds.add(rule.id);
        const abilityType = inferEnvelopeAbilityType(rule, null);
        const owningClassTag = inferOwningClassTag(rule, null);
        rawEnvelopes.push({
          rule,
          itemId: null,
          itemTag: rule.sourceTag ?? null,
          itemName: rule.label ?? null,
          itemSourceUuid: null,
          owningClassTag,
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
            itemSourceUuid: null,
            owningClassTag: null,
            isSizeSpell: false,
            powerType: "mundane",
            abilityType: "none",
            amfExempt: false,
          });
        }
      }

      // Evaluate Automatic Bonus Progression (ABP) profile (strictly null when disabled or omitted).
      let abpProfile: AbpResolvedProfile | null = null;
      const abpSuppressedBigSixItems: AbpSuppressedItemDiagnostic[] = [];
      if (input.abp) {
        const abpConfig = normalizeAbpConfig(input.abp.config);
        const abpActorKind = input.abp.actorKind ?? "pc";
        if (shouldApplyAbpToActor(abpConfig, abpActorKind)) {
          const abpSelections = input.abp.selections ?? input.flags?.["pf1-next"]?.abp ?? null;
          const evaluatedProfile = evaluateAbpProfile(level, abpConfig, abpSelections, {
            actorKind: abpActorKind,
            ...(input.abp.masterLevel !== undefined ? { masterLevel: input.abp.masterLevel } : {}),
          });
          if (evaluatedProfile.enabled) {
            abpProfile = evaluatedProfile;
          }
        }
      }
      const suppressBigSixOnItems =
        abpProfile !== null && abpProfile.tweaks.bigSixItemPolicy === "suppress_big_six_bonuses";
      const includeWeaponArmorBigSix =
        abpProfile !== null && abpProfile.tweaks.specialAbilityTaxMode !== "no_weapon_armor_abp";

      const ownedFeatIdsForEitr: string[] = [];
      if (input.items) {
        for (let i = 0; i < input.items.length; i += 1) {
          const item = input.items[i]!;
          if (item.enabled === false) continue;

          if (item.type === "feat") {
            const featToken = item.tag || item.name;
            if (featToken) ownedFeatIdsForEitr.push(featToken);
          }

          const itemSourceUuid = item.sourceUuid ?? item.uuid ?? null;
          if (item.uuid) {
            existingUuids.add(item.uuid);
            const norm = normalizeGrantUuid(item.uuid);
            if (norm) normalizedExistingUuids.add(norm);
          }
          if (item.sourceUuid) {
            existingUuids.add(item.sourceUuid);
            const norm = normalizeGrantUuid(item.sourceUuid);
            if (norm) normalizedExistingUuids.add(norm);
          }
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
            itemChoicesByItemId.set(item.id, { ...item.choices });
            for (const [k, v] of Object.entries(item.choices)) {
              mergedChoices[k] = v;
            }
          }

          if (item.rules && item.rules.length > 0) {
            let suppressedRuleIndexSet: ReadonlySet<number> | null = null;
            if (
              suppressBigSixOnItems
              && item.powerType !== "spell"
              && item.isSizeSpell !== true
            ) {
              const bigSixRes = isBigSixBonusItem({
                id: item.id,
                name: item.name,
                ...(item.tag !== undefined ? { tag: item.tag } : {}),
                ...(item.type !== undefined ? { type: item.type } : {}),
                rules: item.rules,
                includeWeaponArmorEnhancements: includeWeaponArmorBigSix,
              });
              if (bigSixRes.suppressedRuleIndices.length > 0) {
                suppressedRuleIndexSet = new Set<number>(bigSixRes.suppressedRuleIndices);
                abpSuppressedBigSixItems.push(Object.freeze({
                  itemId: item.id,
                  itemName: item.name,
                  categories: bigSixRes.categories,
                  suppressedRuleIds: bigSixRes.suppressedRuleIds,
                  reason: "abp-suppress-big-six",
                }));
              }
            }

            const itemTag = item.tag ?? item.id;
            const rawItemLevel = item.level ?? item.casterLevel ?? item.system?.level ?? item.system?.cl;
            const itemLevel = typeof rawItemLevel === "number" && Number.isFinite(rawItemLevel) ? rawItemLevel : undefined;
            const rawUsesVal = item.uses?.value ?? item.system?.uses?.value;
            const itemUsesValue = typeof rawUsesVal === "number" && Number.isFinite(rawUsesVal) ? rawUsesVal : undefined;
            for (let r = 0; r < item.rules.length; r += 1) {
              if (suppressedRuleIndexSet?.has(r)) continue;
              const rule = item.rules[r]!;
              if (rule.ignored) continue;
              if (!matchesRulesetScope(rule.rulesetScope, input.rulesetVariant)) continue;
              if (rule.id) seenRuleIds.add(rule.id);
              const abilityType = inferEnvelopeAbilityType(rule, item);
              const owningClassTag = inferOwningClassTag(rule, item);
              rawEnvelopes.push({
                rule,
                itemId: item.id,
                itemTag: rule.sourceTag ?? itemTag,
                itemName: rule.label ?? item.name,
                itemSourceUuid,
                owningClassTag,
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

      // Wire EitR 2021 universal synthetic rules into live pipeline preparation (strictly [] under paizo_1pp!)
      if (input.rulesetVariant === "eitr_2021") {
        const eitrAbilities: Record<AbilityKey, number> = {
          str: input.baseAbilities?.str ?? 10,
          dex: input.baseAbilities?.dex ?? 10,
          con: input.baseAbilities?.con ?? 10,
          int: input.baseAbilities?.int ?? 10,
          wis: input.baseAbilities?.wis ?? 10,
          cha: input.baseAbilities?.cha ?? 10,
        };
        const eitrSynthetic = buildEitrSyntheticRules(
          {
            bab: input.bab ?? 0,
            level,
            abilities: eitrAbilities,
            ownedFeats: ownedFeatIdsForEitr,
            classLevels: classes,
          },
          "eitr_2021",
        );
        const EITR_MARTIAL_CLASSES = new Set<string>([
          "antipaladin", "barbarian", "bloodrager", "brawler", "cavalier", "fighter",
          "gunslinger", "hunter", "inquisitor", "magus", "monk", "ninja", "paladin",
          "ranger", "rogue", "samurai", "shifter", "skald", "slayer", "swashbuckler",
          "unchained_barbarian", "unchained_monk", "unchained_rogue", "vigilante", "warpriest",
        ]);
        const hasMartialChassisOrWeapon =
          Object.keys(classes).some((c) => EITR_MARTIAL_CLASSES.has(normalizeClassTag(c)))
          || (input.items ?? []).some((it) => it.enabled !== false && it.type === "weapon");
        for (const synthRule of eitrSynthetic) {
          if (synthRule.id && seenRuleIds.has(synthRule.id)) continue;
          // Progressive disclosure (AGENTS.md §2): never surface melee stance toggle RollOptions on a pure
          // caster with zero weapons/martial levels unless explicitly toggled on (keep the FlatModifiers ready!).
          if (
            synthRule.key === "RollOption"
            && (synthRule.option === "self:mode:risky-strike" || synthRule.option === "self:mode:defensive-stance")
            && !hasMartialChassisOrWeapon
            && !input.rollOptionToggles?.[synthRule.option]
          ) {
            continue;
          }
          if (synthRule.id) seenRuleIds.add(synthRule.id);
          rawEnvelopes.push({
            rule: synthRule,
            itemId: null,
            itemTag: synthRule.sourceTag ?? "eitr-synthetic",
            itemName: synthRule.label ?? "EitR 2021 Rule",
            itemSourceUuid: null,
            owningClassTag: null,
            isSizeSpell: false,
            powerType: "mundane",
            abilityType: "none",
            amfExempt: true,
          });
        }
      }

      // Wire Mythic Adventure modifiers (bonus HP, Amazing Initiative, Tier 2/4/6/8/10 +2 abilities)
      const stage1MythicTier = typeof input.mythicTier === "number" && Number.isFinite(input.mythicTier)
        ? Math.max(0, Math.trunc(input.mythicTier))
        : 0;
      if (stage1MythicTier > 0 && input.mythicPath) {
        const mythicMods = computeMythicPipelineModifiers({
          path: input.mythicPath,
          tier: stage1MythicTier,
          ...(input.mythicAbilityPicks ? { abilityPicks: input.mythicAbilityPicks } : {}),
        });
        if (mythicMods.ok) {
          activeOptions.add("self:mythic");
          activeOptions.add(`self:mythic:path:${mythicMods.path}`);
          const mythicRules: PF1RuleElementSource[] = [];
          if (mythicMods.bonusHp > 0) {
            mythicRules.push({
              key: "FlatModifier",
              id: "mythic-bonus-hp",
              selector: "hp-max",
              value: mythicMods.bonusHp,
              bonusType: "untyped",
              sourceTag: "mythic:bonus-hp",
              label: `Mythic Bonus HP (${mythicMods.path} Tier ${mythicMods.tier})`,
            });
          }
          if (mythicMods.initiativeBonus > 0) {
            mythicRules.push({
              key: "FlatModifier",
              id: "mythic-amazing-initiative",
              selector: "init",
              value: mythicMods.initiativeBonus,
              bonusType: "untyped",
              sourceTag: "mythic:amazing-initiative",
              label: `Amazing Initiative (Tier ${mythicMods.tier})`,
            });
          }
          for (const ab of ABILITY_KEYS) {
            const abBonus = mythicMods.abilityBonuses[ab];
            if (abBonus > 0) {
              mythicRules.push({
                key: "FlatModifier",
                id: `mythic-ability-increase-${ab}`,
                selector: ab,
                value: abBonus,
                bonusType: "untyped",
                sourceTag: `mythic:ability-increase:${ab}`,
                label: `Mythic Ability Increase (${ab.toUpperCase()})`,
              });
            }
          }
          for (const mRule of mythicRules) {
            if (mRule.id && seenRuleIds.has(mRule.id)) continue;
            if (mRule.id) seenRuleIds.add(mRule.id);
            rawEnvelopes.push({
              rule: mRule,
              itemId: null,
              itemTag: mRule.sourceTag ?? "mythic",
              itemName: mRule.label ?? "Mythic Tier",
              itemSourceUuid: null,
              owningClassTag: null,
              isSizeSpell: false,
              powerType: "mundane",
              abilityType: "ex",
              amfExempt: true,
            });
          }
        }
      }

      // Wire Automatic Bonus Progression (ABP) synthetic FlatModifiers & RollOptions (strictly no-op when disabled!)
      if (abpProfile?.enabled) {
        activeOptions.add("self:ruleset:abp");
        activeOptions.add(`self:abp:mode:${abpProfile.mode}`);
        activeOptions.add(`self:abp:preset:${abpProfile.preset}`);
        for (let g = 0; g < abpProfile.activeLegendaryGifts.length; g += 1) {
          activeOptions.add(`self:abp:gift:${abpProfile.activeLegendaryGifts[g]!.giftId}`);
        }
        for (let im = 0; im < abpProfile.immunities.length; im += 1) {
          activeOptions.add(`self:immunity:${abpProfile.immunities[im]!}`);
        }
        const abpSyntheticRules = buildAbpSyntheticRules(abpProfile, { actorLevel: level });
        for (let a = 0; a < abpSyntheticRules.length; a += 1) {
          const abpRule = abpSyntheticRules[a]!;
          if (abpRule.id && seenRuleIds.has(abpRule.id)) continue;
          if (abpRule.id) seenRuleIds.add(abpRule.id);
          rawEnvelopes.push({
            rule: abpRule,
            itemId: null,
            itemTag: abpRule.sourceTag ?? "abp",
            itemName: abpRule.label ?? "Automatic Bonus Progression",
            itemSourceUuid: null,
            owningClassTag: null,
            isSizeSpell: false,
            powerType: "mundane",
            abilityType: "ex",
            amfExempt: true,
          });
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
      // Expose base-class level alias for Unchained classes so shared Monk/Rogue/Barbarian/Summoner
      // BracketedValues (e.g. Flurry of Blows `class:monk:level`) scale cleanly on Unchained builds.
      if ((classes.unchained_monk ?? 0) > (classes.monk ?? 0)) {
        stage1Values.set("class:monk:level", classes.unchained_monk!);
      }
      if ((classes.unchained_rogue ?? 0) > (classes.rogue ?? 0)) {
        stage1Values.set("class:rogue:level", classes.unchained_rogue!);
      }
      if ((classes.unchained_barbarian ?? 0) > (classes.barbarian ?? 0)) {
        stage1Values.set("class:barbarian:level", classes.unchained_barbarian!);
      }
      if ((classes.unchained_summoner ?? 0) > (classes.summoner ?? 0)) {
        stage1Values.set("class:summoner:level", classes.unchained_summoner!);
      }

      // Wire `flags["pf1-next"].subsystemsHub` (or direct `input.subsystemsHub`) into Stage 1/2
      // for Kineticist Overflow/Burn, Occultist Resonant Powers, Medium Spirit Bonus/Penalty,
      // Mesmerist Painful Stare, and Psychic flags.
      const hubState = input.subsystemsHub ?? input.flags?.["pf1-next"]?.subsystemsHub;
      if (hubState) {
        if (hubState.kineticist) {
          const burn = Math.max(0, Math.trunc(hubState.kineticist.burn ?? 0));
          const kinLvl = Math.max(0, Math.trunc(hubState.kineticist.kineticistLevel ?? classes.kineticist ?? 0));
          stage1Values.set("self:burn", burn);
          if (burn > 0) {
            activeOptions.add("self:burn");
            pushEnvelopeWithAmfGate({
              rule: {
                key: "FlatModifier",
                id: "subsystems-hub-kineticist-burn-nonlethal",
                label: "Kineticist Burn (Nonlethal)",
                sourceTag: "subsystems-hub:kineticist:burn",
                selector: "burn-nonlethal-damage",
                value: burn * level,
                bonusType: "untyped",
              },
              itemId: null,
              itemTag: "subsystems-hub:kineticist",
              itemName: "Kineticist Burn",
              itemSourceUuid: null,
              owningClassTag: "kineticist",
              isSizeSpell: false,
              powerType: "Ex",
              abilityType: "ex",
              amfExempt: true,
            });
            const overflow = kineticistElementalOverflow(kinLvl, burn);
            if (overflow.active) {
              activeOptions.add("self:kineticist:elemental-overflow");
              if (overflow.attackBonus > 0) {
                pushEnvelopeWithAmfGate({
                  rule: {
                    key: "FlatModifier",
                    id: "subsystems-hub-kineticist-overflow-attack",
                    label: "Elemental Overflow (Attack)",
                    sourceTag: "subsystems-hub:kineticist:overflow:attack",
                    selector: "kinetic-blast-attack",
                    value: overflow.attackBonus,
                    bonusType: "untyped",
                  },
                  itemId: null,
                  itemTag: "subsystems-hub:kineticist",
                  itemName: "Elemental Overflow",
                  itemSourceUuid: null,
                  owningClassTag: "kineticist",
                  isSizeSpell: false,
                  powerType: "Ex",
                  abilityType: "ex",
                  amfExempt: true,
                });
              }
              if (overflow.damageBonus > 0) {
                pushEnvelopeWithAmfGate({
                  rule: {
                    key: "FlatModifier",
                    id: "subsystems-hub-kineticist-overflow-damage",
                    label: "Elemental Overflow (Damage)",
                    sourceTag: "subsystems-hub:kineticist:overflow:damage",
                    selector: "kinetic-blast-damage",
                    value: overflow.damageBonus,
                    bonusType: "untyped",
                  },
                  itemId: null,
                  itemTag: "subsystems-hub:kineticist",
                  itemName: "Elemental Overflow",
                  itemSourceUuid: null,
                  owningClassTag: "kineticist",
                  isSizeSpell: false,
                  powerType: "Ex",
                  abilityType: "ex",
                  amfExempt: true,
                });
              }
              const picks = hubState.kineticist.overflowAbilityPicks ?? [];
              for (let p = 0; p < Math.min(picks.length, overflow.statBonuses.length); p += 1) {
                const abl = picks[p]!;
                const val = overflow.statBonuses[p]!;
                if (val > 0) {
                  pushEnvelopeWithAmfGate({
                    rule: {
                      key: "FlatModifier",
                      id: `subsystems-hub-kineticist-overflow-stat-${abl}`,
                      label: `Elemental Overflow (${abl.toUpperCase()})`,
                      sourceTag: `subsystems-hub:kineticist:overflow:${abl}`,
                      selector: abl,
                      value: val,
                      bonusType: "size",
                    },
                    itemId: null,
                    itemTag: "subsystems-hub:kineticist",
                    itemName: "Elemental Overflow",
                    itemSourceUuid: null,
                    owningClassTag: "kineticist",
                    isSizeSpell: false,
                    powerType: "Ex",
                    abilityType: "ex",
                    amfExempt: true,
                  });
                }
              }
            }
          }
        }
        if (hubState.occultist?.resonantPowers) {
          for (let r = 0; r < hubState.occultist.resonantPowers.length; r += 1) {
            const rp = hubState.occultist.resonantPowers[r]!;
            const schoolSlug = rp.school.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-");
            if (schoolSlug) activeOptions.add(`self:occultist:resonant:${schoolSlug}`);
            if (rp.selector && typeof rp.value === "number" && rp.value !== 0) {
              pushEnvelopeWithAmfGate({
                rule: {
                  key: "FlatModifier",
                  id: `subsystems-hub-occultist-resonant-${schoolSlug}-${r}`,
                  label: rp.label ?? `Occultist Resonant Power (${rp.school})`,
                  sourceTag: `subsystems-hub:occultist:resonant:${schoolSlug}`,
                  selector: typeof rp.selector === "string" ? rp.selector : [...rp.selector],
                  value: rp.value,
                  bonusType: rp.bonusType ?? "enhancement",
                },
                itemId: null,
                itemTag: "subsystems-hub:occultist",
                itemName: rp.label ?? "Occultist Resonant Power",
                itemSourceUuid: null,
                owningClassTag: "occultist",
                isSizeSpell: false,
                powerType: "Su",
                abilityType: "su",
                amfExempt: false,
              });
            }
          }
        }
        if (hubState.medium) {
          const spirit = hubState.medium.spirit?.trim().toLowerCase();
          if (spirit) activeOptions.add(`self:medium:spirit:${spirit}`);
          const influence = Math.max(0, Math.trunc(hubState.medium.influence ?? 0));
          stage1Values.set("self:medium:influence", influence);
          if (influence >= 5) {
            activeOptions.add("self:medium:npc-controlled");
          }
          const spiritBonus = Math.trunc(hubState.medium.spiritBonus ?? 0);
          if (spiritBonus !== 0) {
            const spiritSelectors =
              spirit === "champion"
                ? ["attack", "damage", "fort"]
                : spirit === "guardian"
                  ? ["ac", "fort", "ref", "will"]
                  : spirit === "trickster"
                    ? ["all-skills", "ref", "init"]
                    : ["all-checks"];
            pushEnvelopeWithAmfGate({
              rule: {
                key: "FlatModifier",
                id: `subsystems-hub-medium-spirit-bonus-${spirit ?? "active"}`,
                label: `Medium Spirit Bonus (${spirit ?? "spirit"})`,
                sourceTag: `subsystems-hub:medium:spirit:${spirit ?? "active"}`,
                selector: spiritSelectors,
                value: spiritBonus,
                bonusType: "untyped",
              },
              itemId: null,
              itemTag: "subsystems-hub:medium",
              itemName: "Medium Spirit Bonus",
              itemSourceUuid: null,
              owningClassTag: "medium",
              isSizeSpell: false,
              powerType: "Su",
              abilityType: "su",
              amfExempt: false,
            });
          }
          if (hubState.medium.seanceBoonSelector && typeof hubState.medium.seanceBoonValue === "number" && hubState.medium.seanceBoonValue !== 0) {
            pushEnvelopeWithAmfGate({
              rule: {
                key: "FlatModifier",
                id: "subsystems-hub-medium-seance-boon",
                label: "Medium Seance Boon",
                sourceTag: "subsystems-hub:medium:seance-boon",
                selector: hubState.medium.seanceBoonSelector,
                value: hubState.medium.seanceBoonValue,
                bonusType: "untyped",
              },
              itemId: null,
              itemTag: "subsystems-hub:medium",
              itemName: "Medium Seance Boon",
              itemSourceUuid: null,
              owningClassTag: "medium",
              isSizeSpell: false,
              powerType: "Su",
              abilityType: "su",
              amfExempt: false,
            });
          }
        }
        if (hubState.mesmerist) {
          if (hubState.mesmerist.stareActive) activeOptions.add("self:mesmerist:stare-active");
          if (hubState.mesmerist.psychicInception) activeOptions.add("self:mesmerist:psychic-inception");
          if (hubState.mesmerist.painfulStareActive) {
            activeOptions.add("self:mesmerist:painful-stare");
            const mesmLvl = Math.max(1, Math.trunc(hubState.mesmerist.mesmeristLevel ?? classes.mesmerist ?? 1));
            const bonusDmg = Math.max(1, Math.floor(mesmLvl / 2));
            pushEnvelopeWithAmfGate({
              rule: {
                key: "FlatModifier",
                id: "subsystems-hub-mesmerist-painful-stare",
                label: "Painful Stare",
                sourceTag: "subsystems-hub:mesmerist:painful-stare",
                selector: "damage",
                value: bonusDmg,
                bonusType: "untyped",
                critical: false,
              },
              itemId: null,
              itemTag: "subsystems-hub:mesmerist",
              itemName: "Painful Stare",
              itemSourceUuid: null,
              owningClassTag: "mesmerist",
              isSizeSpell: false,
              powerType: "Su",
              abilityType: "su",
              amfExempt: false,
            });
          }
        }
        if (hubState.psychic) {
          if (hubState.psychic.centered) activeOptions.add("self:psychic:centered");
          if (hubState.psychic.logicalSpell) activeOptions.add("self:psychic:logical-spell");
          if (hubState.psychic.intuitiveSpell) activeOptions.add("self:psychic:intuitive-spell");
          if (typeof hubState.psychic.phrenicPoolRemaining === "number") {
            stage1Values.set("pool:phrenic:remaining", Math.max(0, Math.trunc(hubState.psychic.phrenicPoolRemaining)));
          }
        }
      }

      const stage1Ctx: RollContext = { options: activeOptions, values: stage1Values };

      // 1A. Resolve ArchetypeReplace rules & conflict detection FIRST so `self:feature:*` options
      // and archetype patchRules are live before ChoiceSet / GrantItem / RollOption predicates run.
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
      for (const removedTag of archetypeResolution.removedFeatureTags) {
        activeOptions.delete(`self:feature:${removedTag}`);
      }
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
            itemSourceUuid: null,
            owningClassTag: inferOwningClassTag(pr, null),
            isSizeSpell: false,
            powerType: inferEnvelopePowerType(pr, null, prAbilityType),
            abilityType: prAbilityType,
            amfExempt: inferEnvelopeAmfExempt(pr, null),
          });
        }
      }
      const suppressedAntimagicCount = suppressedAntimagicDiagnostics.length;

      // 1B. Resolve RollOption toggles (Pass 1) so `self:mode:*` options are available to ChoiceSet & GrantItem
      const rollOptionRules: RollOptionRule[] = [];
      for (let i = 0; i < envelopes.length; i += 1) {
        if (envelopes[i]!.rule.key === "RollOption") {
          rollOptionRules.push(envelopes[i]!.rule as RollOptionRule);
        }
      }
      let rollOptionRes = evaluateRollOptions(
        rollOptionRules,
        input.rollOptionToggles ?? {},
        stage1Ctx,
        input.rulesetVariant,
      );
      for (const opt of rollOptionRes.activeOptions) {
        activeOptions.add(opt);
      }

      // 1C. Resolve ChoiceSet rules with STRICT per-item choice scoping (no cross-feat `weapon`/`skill` collisions!)
      const resolvedChoices: EvaluatedChoiceSet[] = [];
      const resolvedItemChoicesByItemId = new Map<string, Record<string, string>>();
      const getResolvedItemChoices = (itemId: string): Record<string, string> => {
        let existing = resolvedItemChoicesByItemId.get(itemId);
        if (!existing) {
          existing = { ...baseStoredChoices, ...(itemChoicesByItemId.get(itemId) ?? {}) };
          resolvedItemChoicesByItemId.set(itemId, existing);
        }
        return existing;
      };
      const resolvedGlobalChoices: Record<string, string> = { ...mergedChoices };

      let emittedChoiceOption = false;
      for (let i = 0; i < envelopes.length; i += 1) {
        const env = envelopes[i]!;
        if (env.rule.key !== "ChoiceSet") continue;
        const scopedChoices = env.itemId
          ? { ...baseStoredChoices, ...(itemChoicesByItemId.get(env.itemId) ?? {}) }
          : mergedChoices;
        const result = evaluateChoiceSet(
          env.rule as ChoiceSetRule,
          scopedChoices,
          input.rulesetVariant,
          stage1Ctx,
          env.itemName ?? undefined,
        );
        if (result) {
          resolvedChoices.push(result);
          if (env.itemId) {
            const itemMap = getResolvedItemChoices(env.itemId);
            if (result.selection !== null) {
              itemMap[result.flag] = result.selection;
            } else {
              delete itemMap[result.flag];
            }
          } else if (result.selection !== null) {
            resolvedGlobalChoices[result.flag] = result.selection;
          } else {
            delete resolvedGlobalChoices[result.flag];
          }
          if (result.emittedRollOption) {
            activeOptions.add(result.emittedRollOption);
            emittedChoiceOption = true;
          }
        }
      }

      // 1C.5 (Stage 1.5): Per-item `{choice:<flag>}` interpolation across all rule string fields
      // (`DamageDice.damageType`, `ResistanceDR.energyTypes`, `FlatModifier.selector`, `predicate` strings, etc.)
      // before Stages 2-5 so every downstream stage receives resolved item choices without cross-item collisions.
      let interpolatedAnyRollOption = false;
      for (let i = 0; i < envelopes.length; i += 1) {
        const env = envelopes[i]!;
        const scopedChoices = env.itemId
          ? getResolvedItemChoices(env.itemId)
          : resolvedGlobalChoices;
        const interpolatedRule = interpolateRuleChoices(env.rule, scopedChoices);
        if (interpolatedRule !== env.rule) {
          envelopes[i] = { ...env, rule: interpolatedRule };
          if (interpolatedRule.key === "RollOption") {
            interpolatedAnyRollOption = true;
          }
        }
      }

      // 1D. Re-evaluate RollOptions (Pass 2) if ChoiceSet emitted new options or interpolated RollOption fields
      if (emittedChoiceOption || interpolatedAnyRollOption) {
        const updatedRollOptionRules: RollOptionRule[] = [];
        for (let i = 0; i < envelopes.length; i += 1) {
          if (envelopes[i]!.rule.key === "RollOption") {
            updatedRollOptionRules.push(envelopes[i]!.rule as RollOptionRule);
          }
        }
        if (updatedRollOptionRules.length > 0) {
          rollOptionRes = evaluateRollOptions(
            updatedRollOptionRules,
            input.rollOptionToggles ?? {},
            stage1Ctx,
            input.rulesetVariant,
          );
          for (const opt of rollOptionRes.activeOptions) {
            activeOptions.add(opt);
          }
        }
      }

      // Emit canonical target-stance aliases only when target-match markers are explicitly present
      // (never mark every unstudied target as studied when only `self:mode:studied-target` is toggled!).
      if (activeOptions.has("target:studied") || activeOptions.has("self:studied-target-match")) {
        activeOptions.add("target:studied-by-self");
      }
      if (activeOptions.has("target:quarry") || activeOptions.has("self:quarry-target-match")) {
        activeOptions.add("target:quarry-by-self");
      }

      // 1E. Resolve GrantItem rules using owning class level (NOT total character level!) & canonical UUID dedup
      const grantedItems: EvaluatedGrantedItem[] = [];
      for (let i = 0; i < envelopes.length; i += 1) {
        const env = envelopes[i]!;
        if (env.rule.key !== "GrantItem") continue;
        const grantLevel = env.owningClassTag
          ? resolveClassLevelForTag(env.owningClassTag)
          : level;
        const scopedChoices = env.itemId
          ? { ...baseStoredChoices, ...(itemChoicesByItemId.get(env.itemId) ?? {}) }
          : mergedChoices;
        const granted = evaluateGrantItem(
          env.rule as GrantItemRule,
          grantLevel,
          scopedChoices,
          existingUuids,
          stage1Ctx,
          input.rulesetVariant,
          {
            granterItemId: env.itemId,
            granterSourceUuid: env.itemSourceUuid ?? null,
            normalizedExistingUuids,
          },
        );
        if (granted) {
          grantedItems.push(granted);
          if (granted.skippedReason === null) {
            existingUuids.add(granted.uuid);
            if (granted.canonicalUuid) {
              normalizedExistingUuids.add(granted.canonicalUuid);
            }
          }
        }
      }

      // Compute Uncanny Dodge and Deny-Dex AFTER Steps 1A-1D so ChoiceSet, ArchetypeReplace
      // (both granted baseClassFeatures and archetype-removed features), and RollOption toggles
      // are all reflected accurately.
      const activeFeatureTags = new Set(archetypeResolution.activeFeatures.map((f) => f.featureTag));
      const revokedFeatureTags = new Set<string>();
      for (const removedTag of archetypeResolution.removedFeatureTags) {
        if (!activeFeatureTags.has(removedTag)) {
          revokedFeatureTags.add(removedTag.toLowerCase());
        }
      }
      const uncannyItems = input.items && revokedFeatureTags.size > 0
        ? input.items.filter((item) => {
          const tagNorm = String(item.tag ?? item.system?.tag ?? "").trim().toLowerCase();
          const nameSlug = String(item.name ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
          if (tagNorm && revokedFeatureTags.has(tagNorm)) return false;
          if (nameSlug && revokedFeatureTags.has(nameSlug)) return false;
          return true;
        })
        : input.items;

      const actorHasUncannyDodge = hasUncannyDodge({
        items: uncannyItems,
        rollOptions: activeOptions,
        ...(input.hasUncannyDodge === true ? { hasUncannyDodge: true } : {}),
      });
      const effectiveLoseDexToAC = effectiveDenyDex(denyDexCauses, actorHasUncannyDodge);
      const ffDeniesDex = flatFootedDeniesDex(denyDexCauses, actorHasUncannyDodge);

      if (effectiveLoseDexToAC) {
        activeOptions.add("self:denied-dex");
      } else {
        activeOptions.delete("self:denied-dex");
        activeOptions.delete("self:lose-dex-to-ac");
      }

      const nonAbilities: Record<AbilityKey, boolean> = {
        str: input.baseAbilities?.str === null || hasNoStrScore,
        dex: input.baseAbilities?.dex === null,
        con: input.baseAbilities?.con === null,
        int: input.baseAbilities?.int === null,
        wis: input.baseAbilities?.wis === null,
        cha: input.baseAbilities?.cha === null,
      };
      const baseAbilities: Record<AbilityKey, number> = {
        str: nonAbilities.str ? 0 : (input.baseAbilities?.str ?? 10),
        dex: nonAbilities.dex ? 0 : (input.baseAbilities?.dex ?? 10),
        con: nonAbilities.con ? 0 : (input.baseAbilities?.con ?? 10),
        int: nonAbilities.int ? 0 : (input.baseAbilities?.int ?? 10),
        wis: nonAbilities.wis ? 0 : (input.baseAbilities?.wis ?? 10),
        cha: nonAbilities.cha ? 0 : (input.baseAbilities?.cha ?? 10),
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
        nonAbilities: Object.freeze(nonAbilities),
        abilityDamage: Object.freeze(abilityDamage),
        abilityPenalty: Object.freeze(abilityPenalty),
        baseSize: normalizedBaseSize,
        stature: input.stature ?? "tall",
        level,
        bab: input.bab ?? 0,
        baseSaves: Object.freeze(baseSaves),
        classes: Object.freeze(classes),
        rollDataClasses: Object.freeze(rollDataClasses),
        armorMaxDex: input.armorMaxDex ?? null,
        encumbranceMaxDex: input.encumbranceMaxDex ?? null,
        equippedArmors: Object.freeze(effectiveEquippedArmors),
        hasEquipmentContext: input.equippedArmors !== undefined || input.items !== undefined,
        hasEncumbranceContext:
          input.equippedArmors !== undefined
          || input.items !== undefined
          || input.encumbranceMaxDex !== undefined,
        loseDexToAC: effectiveLoseDexToAC,
        denyDexCauses,
        hasUncannyDodge: actorHasUncannyDodge,
        flatFootedDeniesDex: ffDeniesDex,
        effectiveDexZero,
        effectiveStrZero,
        hasNoStrScore,
        speedMultiplier,
        immobile,
        gearItems: Object.freeze(gearItems),
        baseValues: stage1Values,
        knownSkills: Object.freeze([...(input.knownSkills ?? [])]),
        hpValue,
        casterLevel,
        mythicTier,
        baseSpeeds,
        abpProfile,
        abpSuppressedBigSixItems: Object.freeze(abpSuppressedBigSixItems),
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

      // 2B. Filter out melded-gear rules and suppressed non-polymorph size spells (including
      // unflagged size-spell penalties such as Enlarge Person / Reduce Person / Righteous Might).
      const SIZE_SPELL_SOURCE_REGEX =
        /\b(enlarge[\s_-]person|reduce[\s_-]person|righteous[\s_-]might|legendary[\s_-]proportions|frightful[\s_-]aspect|animal[\s_-]growth|giant[\s_-]vermin)\b/i;
      const survivingEnvelopes: RuleEnvelope[] = [];
      for (let i = 0; i < stage1._envelopes.length; i += 1) {
        const env = stage1._envelopes[i]!;
        if (env.itemId && polyRes.meldedItemIds.has(env.itemId)) continue;
        if (polyRes.suppressNonPolymorphSizeSpells) {
          if (env.isSizeSpell) continue;
          const srcProbe = `${env.itemTag ?? ""} ${env.itemName ?? ""} ${env.rule.sourceTag ?? ""} ${env.rule.label ?? ""}`;
          if (SIZE_SPELL_SOURCE_REGEX.test(srcProbe)) continue;
        }
        survivingEnvelopes.push(env);
      }

      // Emit canonical post-polymorph armor/shield/load actor-state predicates ONLY when equipment/load
      // state was actually provided (never override synthetic rule-only tests that control armor tags
      // strictly through `baseRollContext.options`).
      if (baseline.hasEquipmentContext) {
        const stage2RespectsWild = polyRes.activeForm
          ? (polyRes.activeForm.respectsWildArmorEnchant ?? (polyRes.activeForm.subschoolTag === "wild-shape"))
          : false;
        const activeArmorItem = selectBestArmorByKind(baseline.equippedArmors, polyRes.meldedItemIds, stage2RespectsWild, "armor");
        const activeShieldItem = selectBestArmorByKind(baseline.equippedArmors, polyRes.meldedItemIds, stage2RespectsWild, "shield");
        const hasExplicitArmorTag =
          stage2Options.has("self:armor:light")
          || stage2Options.has("self:armor:medium")
          || stage2Options.has("self:armor:heavy")
          || stage2Options.has("self:armor:metal")
          || stage2Options.has("armor:light")
          || stage2Options.has("armor:medium")
          || stage2Options.has("armor:heavy");
        const hasAnyActiveArmorFromItems =
          !activeArmorItem
          && baseline.gearItems.some(
            (g) => g.isArmorOrShield && !polyRes.meldedItemIds.has(g.id) && !stage2Options.has("self:unarmored"),
          );
        if (!activeArmorItem && !hasAnyActiveArmorFromItems && !hasExplicitArmorTag) {
          stage2Options.add("self:unarmored");
          stage2Options.add("self:armor:nonmetal");
        } else if (activeArmorItem) {
          const armorNameLower = activeArmorItem.item.name.toLowerCase();
          const isNonMetalArmor =
            activeArmorItem.item.isNonMetal === true
            || /\b(padded|leather|hide|dragonhide|darkleaf|darkwood|wood|cloth|leaf|bone|chitin)\b/.test(armorNameLower);
          if (isNonMetalArmor) {
            stage2Options.add("self:armor:nonmetal");
          }
        }
        if (!activeShieldItem && !stage2Options.has("self:shield:equipped") && !stage2Options.has("self:shield")) {
          stage2Options.add("self:no-shield");
        }
      }
      if (baseline.hasEncumbranceContext) {
        const isHeavyOrMedLoad =
          stage2Options.has("self:encumbrance:medium")
          || stage2Options.has("self:encumbrance:heavy")
          || stage2Options.has("self:load:medium")
          || stage2Options.has("self:load:heavy")
          || (baseline.encumbranceMaxDex !== null && baseline.encumbranceMaxDex <= 3);
        if (!isHeavyOrMedLoad) {
          stage2Options.add("self:load:light");
        }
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
          Object.entries(baseline.rollDataClasses).map(([k, lvl]) => [k, { level: lvl }]),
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
          const itemStage2RollData = resolveItemRollData(
            stage2RollData,
            baseline.level,
            env.itemLevel,
            env.itemUsesValue,
          );
          const evaluated = evaluateFlatModifier(fm, stage2Context, itemStage2RollData, {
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

      // Update Stage 2 rollData size/sizeKey AFTER Step 2C so Step 2D ability FlatModifiers
      // observe the resolved post-polymorph / post-size-change size.
      const stage2PostSizeRollData: FormulaRollData = {
        ...stage2RollData,
        size: SIZE_KEYS.indexOf(finalSize),
        sizeKey: finalSize,
      };

      const reachTable = baseline.stature === "long" ? NATURAL_REACH_LONG : NATURAL_REACH_TALL;
      const naturalReach = reachTable[finalSize];
      const reachFt = polyRes.activeForm?.reachFt !== undefined ? polyRes.activeForm.reachFt : naturalReach.melee;
      const reachWeaponFt = polyRes.activeForm?.reachFt !== undefined
        ? polyRes.activeForm.reachFt * 2
        : naturalReach.reach;

      // 2D. Resolve Ability Scores (str..cha) via BonusLedger & FREEZE before Stage 3
      const abilityLedger = createLedger({});
      if (polyRes.activeForm) {
        // CRB p. 212: Non-Medium/non-Small creatures adjust their physical scores to Medium
        // BEFORE applying polymorph spell size bonuses.
        const prePolyAdj = getPrePolymorphSizeAdjustment(baseline.baseSize);
        const polyTag = polyRes.activeForm.sourceTag ?? `polymorph:${polyRes.activeForm.formName}`;
        for (const preAbl of ["str", "dex", "con"] as const) {
          const adjVal = prePolyAdj[preAbl];
          if (adjVal !== 0) {
            abilityLedger.add({
              target: preAbl,
              value: adjVal,
              bonusType: "untyped",
              sourceTag: `${polyTag}:pre-size-adjustment`,
              sourceLabel: `${polyRes.activeForm.formName} (Pre-Polymorph Size Adjustment)`,
            });
          }
        }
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

        const itemStage2RollData = resolveItemRollData(
          stage2PostSizeRollData,
          baseline.level,
          env.itemLevel,
          env.itemUsesValue,
        );
        const evaluated = evaluateFlatModifier(fm, stage2Context, itemStage2RollData, {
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
        // Bestiary p. 298: Non-abilities (e.g. Undead/Construct Con —, Incorporeal Str —)
        // cannot be modified and always have modifier 0 (never -5).
        if (baseline.nonAbilities[abl]) {
          abilityTotals[abl] = 0;
          abilityMods[abl] = 0;
          continue;
        }

        // CRB p. 555: Ability penalties cannot reduce an ability score below 1,
        // whereas ability drain floors at 0.
        let total: number;
        if (typeof abilityLedger.getProjectedEntriesFor === "function") {
          const ablEntries = abilityLedger.getProjectedEntriesFor(abl).map((e) => ({
            target: abl,
            value: e.value,
            bonusType: e.bonusType,
            sourceTag: e.sourceTag,
            sourceLabel: e.sourceLabel,
            ...(e.abilitySource !== undefined ? { abilitySource: e.abilitySource } : {}),
            ...(e.abilityDerivation !== undefined ? { abilityDerivation: e.abilityDerivation } : {}),
          }));
          const ablResolved = resolveBonusLedger(abl, ablEntries);
          let posSum = 0;
          let nonDrainPenSum = 0;
          let drainPenSum = 0;
          for (let w = 0; w < ablResolved.winningModifiers.length; w += 1) {
            const mod = ablResolved.winningModifiers[w]!;
            if (mod.effectiveValue > 0) {
              posSum += mod.effectiveValue;
            } else {
              const lowerSrc = `${mod.sourceTag} ${mod.sourceLabel}`.toLowerCase();
              if (lowerSrc.includes("drain")) {
                drainPenSum += mod.effectiveValue;
              } else {
                nonDrainPenSum += mod.effectiveValue;
              }
            }
          }
          // CRB p. 555: Apply permanent Ability Drain BEFORE temporary penalties;
          // temporary ability penalties cannot reduce a score below 1 (unless already 0 from Drain).
          const afterDrain = Math.max(0, baseline.baseAbilities[abl] + posSum + drainPenSum);
          total = afterDrain >= 1
            ? Math.max(1, afterDrain + nonDrainPenSum)
            : 0;
        } else {
          const rawTotal = baseline.baseAbilities[abl] + (abilityRes.totals.get(abl) ?? 0);
          total = baseline.baseAbilities[abl] >= 1 ? Math.max(1, rawTotal) : Math.max(0, rawTotal);
        }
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

      // CRB p. 463: Wild armor enchantment applies strictly to Wild Shape, never polymorph spells.
      const respectsWild = stage2.activePolymorph
        ? (stage2.activePolymorph.respectsWildArmorEnchant ?? (stage2.activePolymorph.subschoolTag === "wild-shape"))
        : false;
      const bestArmor = selectBestArmorByKind(baseline.equippedArmors, stage2.meldedItemIds, respectsWild, "armor");
      const bestShield = selectBestArmorByKind(baseline.equippedArmors, stage2.meldedItemIds, respectsWild, "shield");

      // Expose Stage-3 rollData.skills.<sk>.rank (plus subSkills) and rollData.armor.type
      // so all 38 Skill Focus (*) BracketedValues, Martial Dominance, and Defender of the Society evaluate cleanly.
      const SKILL_CODE_ALIASES: Readonly<Record<string, string>> = {
        acrobatics: "acr", appraise: "apr", artistry: "art", bluff: "blf", climb: "clm",
        craft: "crf", diplomacy: "dip", disabledevice: "dev", disguise: "dis",
        escapeartist: "esc", fly: "fly", handleanimal: "han", heal: "hea", intimidate: "int",
        "knowledge.arcana": "kar", "knowledge.dungeoneering": "kdu", "knowledge.engineering": "ken",
        "knowledge.geography": "kge", "knowledge.history": "khi", "knowledge.local": "klo",
        "knowledge.nature": "kna", "knowledge.nobility": "kno", "knowledge.planes": "kpl",
        "knowledge.religion": "kre", knowledge: "kno", linguistics: "lin", lore: "lor",
        perception: "per", perform: "prf", profession: "pro", ride: "rid",
        sensemotive: "sen", sleightofhand: "slt", spellcraft: "spl", stealth: "ste",
        survival: "sur", swim: "swm", usemagicdevice: "umd",
      };
      const skillsRollData: Record<string, { rank: number; subSkills?: Record<string, { rank: number }> }> = {};
      const setSkillRankNode = (rawKey: string, rankVal: number, subKey?: string): void => {
        const key = rawKey.trim();
        if (!key) return;
        const alias = SKILL_CODE_ALIASES[key.toLowerCase()];
        const targets = alias && alias !== key ? [key, alias] : [key];
        for (const t of targets) {
          const existing = skillsRollData[t] ?? { rank: 0 };
          if (subKey) {
            existing.subSkills = existing.subSkills ?? {};
            existing.subSkills[subKey] = { rank: rankVal };
            existing.rank = Math.max(existing.rank, rankVal);
          } else {
            existing.rank = rankVal;
          }
          skillsRollData[t] = existing;
        }
      };
      for (const sk of baseline.knownSkills) {
        setSkillRankNode(sk, 0);
      }
      for (const [valKey, valRaw] of stage3Values.entries()) {
        if (typeof valRaw !== "number" || !Number.isFinite(valRaw)) continue;
        if (valKey.startsWith("skills.") && valKey.endsWith(".rank")) {
          const inner = valKey.slice("skills.".length, -".rank".length);
          const parts = inner.split(".");
          if (parts.length === 1) {
            setSkillRankNode(parts[0]!, valRaw);
          } else if (parts.length === 3 && (parts[1] === "subSkills" || parts[1] === "subskills")) {
            setSkillRankNode(parts[0]!, valRaw, parts[2]!);
          }
        } else if (valKey.startsWith("skill:") && valKey.endsWith(":rank")) {
          const inner = valKey.slice("skill:".length, -":rank".length);
          setSkillRankNode(inner, valRaw);
        }
      }

      let armorTypeNum = 0;
      const explicitArmorType = stage3Values.get("armor.type") ?? stage3Values.get("armor:type");
      if (typeof explicitArmorType === "number" && Number.isFinite(explicitArmorType)) {
        armorTypeNum = explicitArmorType;
      } else if (stage2.activeOptions.has("self:armor:heavy") || stage2.activeOptions.has("armor:heavy")) {
        armorTypeNum = 3;
      } else if (stage2.activeOptions.has("self:armor:medium") || stage2.activeOptions.has("armor:medium")) {
        armorTypeNum = 2;
      } else if (stage2.activeOptions.has("self:armor:light") || stage2.activeOptions.has("armor:light")) {
        armorTypeNum = 1;
      } else if (bestArmor) {
        const armorItem = bestArmor.item as ActorEquipmentArmorInput & { armorType?: string | number };
        const rawAt = armorItem.armorType;
        if (typeof rawAt === "number" && Number.isFinite(rawAt)) {
          armorTypeNum = rawAt;
        } else if (rawAt === "heavy") {
          armorTypeNum = 3;
        } else if (rawAt === "medium") {
          armorTypeNum = 2;
        } else if (rawAt === "light") {
          armorTypeNum = 1;
        } else if (bestArmor.base >= 7 || (bestArmor.item.maxDex !== undefined && bestArmor.item.maxDex !== null && bestArmor.item.maxDex <= 1)) {
          armorTypeNum = 3;
        } else if (bestArmor.base >= 5 || (bestArmor.item.maxDex !== undefined && bestArmor.item.maxDex !== null && bestArmor.item.maxDex <= 4)) {
          armorTypeNum = 2;
        } else if (bestArmor.base >= 1) {
          armorTypeNum = 1;
        }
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
            Object.entries(baseline.rollDataClasses).map(([k, lvl]) => [k, Object.freeze({ level: lvl })]),
          ),
        ),
        skills: Object.freeze(skillsRollData),
        armor: Object.freeze({ type: armorTypeNum }),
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
      // Plus ABP Armor/Shield/Clothing Attunement when ABP is active.
      let abpArmorResolution: AbpArmorAttunementResolution | null = null;
      let abpShieldResolution: AbpArmorAttunementResolution | null = null;
      let abpClothingResolution: AbpArmorAttunementResolution | null = null;
      const abpStage3SuppressedBigSix: AbpSuppressedItemDiagnostic[] = [...baseline.abpSuppressedBigSixItems];
      const abpSuppressedSpecialAbilityItemIds: string[] = [];

      if (baseline.abpProfile?.enabled) {
        const abpProfile = baseline.abpProfile;
        const armorPickRes = selectBestArmorByKindWithAbp(
          baseline.equippedArmors,
          stage2.meldedItemIds,
          respectsWild,
          "armor",
          abpProfile,
          true,
        );
        const hasActiveArmor = armorPickRes.best !== null;
        const shieldPickRes = selectBestArmorByKindWithAbp(
          baseline.equippedArmors,
          stage2.meldedItemIds,
          respectsWild,
          "shield",
          abpProfile,
          hasActiveArmor,
        );

        const abpBestArmor = armorPickRes.best;
        const abpBestShield = shieldPickRes.best;
        abpArmorResolution = abpBestArmor?.abpResolution ?? armorPickRes.meldedAttunedResolution;
        abpShieldResolution = abpBestShield?.abpResolution ?? shieldPickRes.meldedAttunedResolution;

        if (abpBestArmor) {
          if (abpBestArmor.base > 0) {
            unconditionalLedger.add({
              target: "ac",
              value: abpBestArmor.base,
              bonusType: "armor",
              sourceTag: `armor:${abpBestArmor.item.id}`,
              sourceLabel: abpBestArmor.item.name,
            });
          }
          if (abpBestArmor.itemEnh > 0) {
            unconditionalLedger.add({
              target: "ac",
              value: abpBestArmor.itemEnh,
              bonusType: "armorEnhancement",
              sourceTag: `armor-enh:${abpBestArmor.item.id}`,
              sourceLabel: `${abpBestArmor.item.name} (Enhancement)`,
            });
          }
          if (abpBestArmor.abpResolution.itemEnhancementSuppressed) {
            abpStage3SuppressedBigSix.push(Object.freeze({
              itemId: abpBestArmor.item.id,
              itemName: abpBestArmor.item.name,
              categories: Object.freeze(["magic_armor_enhancement"] as const),
              suppressedRuleIds: Object.freeze([]),
              reason: "abp-suppress-big-six",
            }));
          }
          if (abpBestArmor.abpEnh > 0) {
            unconditionalLedger.add({
              target: "ac",
              value: abpBestArmor.abpEnh,
              bonusType: "armorEnhancement",
              sourceTag: "abp:armor-attunement",
              sourceLabel: abpBestArmor.abpResolution.label ?? `ABP Armor Attunement (+${abpBestArmor.abpEnh})`,
            });
          }
          if (abpBestArmor.abpResolution.specialAbilitiesSuppressed) {
            abpSuppressedSpecialAbilityItemIds.push(abpBestArmor.item.id);
          }
        } else if (abpProfile.armorAttunement.enabled && abpProfile.armorAttunement.attuneClothing) {
          const clothingMelded = stage2.activePolymorph?.meldGearPolicy === "meld-all-non-constant";
          const clothingRes = resolveArmorAttunementForSlot(abpProfile, {
            kind: "clothing",
            isUnarmored: true,
            melded: clothingMelded,
          });
          abpClothingResolution = clothingRes;
          if (clothingRes.applies && clothingRes.abpFlatEnhancement > 0 && clothingRes.bonusType) {
            unconditionalLedger.add({
              target: "ac",
              value: clothingRes.abpFlatEnhancement,
              bonusType: clothingRes.bonusType,
              sourceTag: "abp:armor-attunement:clothing",
              sourceLabel: clothingRes.label ?? `ABP Armor Attunement (Clothing +${clothingRes.abpFlatEnhancement})`,
            });
          }
        }

        if (abpBestShield) {
          if (abpBestShield.base > 0) {
            unconditionalLedger.add({
              target: "ac",
              value: abpBestShield.base,
              bonusType: "shield",
              sourceTag: `shield:${abpBestShield.item.id}`,
              sourceLabel: abpBestShield.item.name,
            });
          }
          if (abpBestShield.itemEnh > 0) {
            unconditionalLedger.add({
              target: "ac",
              value: abpBestShield.itemEnh,
              bonusType: "shieldEnhancement",
              sourceTag: `shield-enh:${abpBestShield.item.id}`,
              sourceLabel: `${abpBestShield.item.name} (Enhancement)`,
            });
          }
          if (abpBestShield.abpResolution.itemEnhancementSuppressed) {
            abpStage3SuppressedBigSix.push(Object.freeze({
              itemId: abpBestShield.item.id,
              itemName: abpBestShield.item.name,
              categories: Object.freeze(["magic_shield_enhancement"] as const),
              suppressedRuleIds: Object.freeze([]),
              reason: "abp-suppress-big-six",
            }));
          }
          if (abpBestShield.abpEnh > 0) {
            unconditionalLedger.add({
              target: "ac",
              value: abpBestShield.abpEnh,
              bonusType: "shieldEnhancement",
              sourceTag: "abp:shield-attunement",
              sourceLabel: abpBestShield.abpResolution.label ?? `ABP Shield Attunement (+${abpBestShield.abpEnh})`,
            });
          }
          if (abpBestShield.abpResolution.specialAbilitiesSuppressed) {
            abpSuppressedSpecialAbilityItemIds.push(abpBestShield.item.id);
          }
        }
      } else {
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
      }

      // Compute effective armor maxDex cap across non-melded equipped armors/shields and encumbrance.
      // CRB p. 212: Melded non-Wild armor applies no Max Dex cap, so ignore pre-polymorph armorMaxDex
      // when any equipped armor (from `equippedArmors` OR `input.items`) melded into the polymorph form.
      const anyArmorMelded =
        stage2.activePolymorph !== null &&
        (baseline.equippedArmors.some(
          (item) =>
            item.equipped !== false &&
            stage2.meldedItemIds.has(item.id) &&
            !(respectsWild && item.hasWildEnchant),
        )
        || baseline.gearItems.some(
          (item) =>
            item.isArmorOrShield &&
            stage2.meldedItemIds.has(item.id) &&
            !(respectsWild && item.hasWildEnchant),
        ));
      let effectiveArmorMaxDex: number | null = anyArmorMelded
        ? baseline.encumbranceMaxDex
        : baseline.armorMaxDex;
      if (anyArmorMelded && effectiveArmorMaxDex === null) {
        if (stage2.activeOptions.has("self:encumbrance:heavy")) {
          effectiveArmorMaxDex = 1;
        } else if (stage2.activeOptions.has("self:encumbrance:medium")) {
          effectiveArmorMaxDex = 3;
        }
      }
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
        itemId?: string | null;
        itemTag?: string | null;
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
            const deferred = isDeferredFlatModifier(fm);
            // Ability targets were resolved & frozen in Stage 2; ignore ability-only rules in Stage 3.
            if (isFlatModifierTargetingAbilitiesOnly(fm)) {
              // Count deferred rules attempting to mutate abilities after Stage 2.
              if (deferred) {
                blockedAbilityCycleCount += 1;
              }
              break;
            }
            const rawSelectors = Array.isArray(fm.selector) ? fm.selector : [fm.selector];
            if (
              deferred &&
              rawSelectors.some((s) => ABILITY_TARGET_SET.has(canonicalizePipelineSelector(s)))
            ) {
              blockedAbilityCycleCount += 1;
            }
            const sourceTag = fm.sourceTag ?? env.itemTag ?? fm.id ?? fm.label ?? `flat-${i}`;
            const sourceLabel = fm.label ?? env.itemName ?? sourceTag;
            const hasPredicates = Boolean(fm.predicate && fm.predicate.length > 0);

            if (deferred || hasPredicates) {
              predicatedOrDeferredFlatRules.push({
                rule: fm,
                sourceTag,
                sourceLabel,
                ...(env.itemId !== null ? { itemId: env.itemId } : {}),
                ...(env.itemTag !== null ? { itemTag: env.itemTag } : {}),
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
                if (entry.value === 0) continue;
                const target = canonicalizePipelineSelector(entry.target);
                // Multi-selector rules (e.g. Rage ["str", "con", "will"]) already had their
                // ability selectors resolved in Stage 2; skip silently without false cycle count.
                if (ABILITY_TARGET_SET.has(target)) {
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
            const drRule = bindItemRollDataToResistanceDR(
              rule as ResistanceDRRule,
              env,
              rollData,
              stage3Context,
              baseline.level,
            );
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
            critSpecRules.push(
              bindItemRollDataToCriticalSpec(
                rule as CriticalSpecRule,
                env,
                rollData,
                stage3Context,
                baseline.level,
              ),
            );
            break;
          default:
            break;
        }
      }

      // 3C. Resolve StatReplacement rules against post-paralysis effective ability mods
      // (so `replace-if-higher` sees effective Dex/Str -5 when paralyzed).
      const effectiveStage3AbilityMods: Record<AbilityKey, number> = {
        str: getEffectiveAbilityMod("str", stage2.abilityMods, baseline),
        dex: getEffectiveAbilityMod("dex", stage2.abilityMods, baseline),
        con: getEffectiveAbilityMod("con", stage2.abilityMods, baseline),
        int: getEffectiveAbilityMod("int", stage2.abilityMods, baseline),
        wis: getEffectiveAbilityMod("wis", stage2.abilityMods, baseline),
        cha: getEffectiveAbilityMod("cha", stage2.abilityMods, baseline),
      };
      const statRepRes = evaluateStatReplacements(
        statRepRules,
        effectiveStage3AbilityMods,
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
          if (entry.value === 0) continue;
          const target = canonicalizePipelineSelector(entry.target);
          if (ABILITY_TARGET_SET.has(target)) {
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
        ledger: new BonusLedger(publicLedgerEntries, {
          denyDexCauses: baseline.denyDexCauses,
          hasUncannyDodge: baseline.hasUncannyDodge,
          rejectInherentOnNonAbility: true,
        }),
        _unconditionalLedger: unconditionalLedger,
        _stage3Ledger: stage3Ledger,
        _unconditionalAliases: unconditionalAliases,
        _predicatedOrDeferredFlatRules: Object.freeze(predicatedOrDeferredFlatRules),
        _rollData: rollData,
        _stage3Context: stage3Context,
        _survivingEnvelopes: stage2._survivingEnvelopes,
        _abpArmorResolution: abpArmorResolution,
        _abpShieldResolution: abpShieldResolution,
        _abpClothingResolution: abpClothingResolution,
        _abpSuppressedBigSixItems: Object.freeze(abpStage3SuppressedBigSix),
        _abpSuppressedSpecialAbilityItemIds: Object.freeze(abpSuppressedSpecialAbilityItemIds),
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

      const stage4Shadowed: ShadowedModifierDiagnostic[] = [...stage3.shadowed];
      const seenShadowKeys = new Set<string>(
        stage4Shadowed.map(
          (d) => `${d.target}|${d.bonusType}|${d.sourceTag}|${d.shadowedByTag}|${d.lostValue}|${d.reason}`,
        ),
      );
      const recordShadowed = (diags: readonly ShadowedModifierDiagnostic[]): void => {
        for (let i = 0; i < diags.length; i += 1) {
          const d = diags[i]!;
          const key = `${d.target}|${d.bonusType}|${d.sourceTag}|${d.shadowedByTag}|${d.lostValue}|${d.reason}`;
          if (!seenShadowKeys.has(key)) {
            seenShadowKeys.add(key);
            stage4Shadowed.push(d);
          }
        }
      };

      const effMod = (abl: AbilityKey): number => getEffectiveAbilityMod(abl, mods, baseline);

      const resolveDerivedBucket = (
        bucketTargets: string | readonly string[],
        displayTarget: string,
        baseAbilities: readonly BaseAbilityContribution[],
        bucketOpts: {
          readonly maxDexCap?: number | null;
          readonly maxDexAbility?: AbilityKey | null;
          readonly denyPositiveAbilities?: ReadonlySet<AbilityKey>;
        } = {},
      ): number => {
        const targetList = Array.isArray(bucketTargets) ? bucketTargets : [bucketTargets];
        const res = resolveDerivedBucketWithLedger(
          stage3._stage3Ledger,
          targetList,
          displayTarget,
          baseAbilities,
          {
            denyDexCauses: baseline.denyDexCauses,
            hasUncannyDodge: baseline.hasUncannyDodge,
            ...bucketOpts,
          },
        );
        recordShadowed(res.shadowed);
        return res.total;
      };

      // 4A. AC / Touch / Flat-Footed (StatReplacement + post-dedup armor Max Dex + effectiveDenyDex + Helpless Dex=0)
      const acDexRep = reps.get("ac:dex");
      const acAbility: AbilityKey = acDexRep ? acDexRep.effectiveAbility : "dex";
      const rawAcAblMod = effMod(acAbility);
      const acRespectsMaxDex = acDexRep ? acDexRep.respectsArmorMaxDex : true;
      const acDenyFF = acDexRep ? acDexRep.denyWhenFlatFooted : true;

      // Pass uncapped (but deny-Dex checked) base ability mod into resolveDerivedBucket so Paizo FAQ
      // double-ability-mod dedup happens BEFORE Armor Max Dex capping.
      const normalAcBaseForLedger = baseline.loseDexToAC && acDenyFF
        ? Math.min(0, rawAcAblMod)
        : rawAcAblMod;
      const ffAcBaseForLedger = baseline.flatFootedDeniesDex && acDenyFF
        ? Math.min(0, rawAcAblMod)
        : rawAcAblMod;

      let appliedAcAblMod = normalAcBaseForLedger;
      if (stage3.effectiveArmorMaxDex !== null && acRespectsMaxDex) {
        appliedAcAblMod = Math.min(stage3.effectiveArmorMaxDex, appliedAcAblMod);
      }

      const normalAcDenyAbilities = baseline.loseDexToAC && acDenyFF ? new Set<AbilityKey>([acAbility]) : undefined;
      const ffAcDenyAbilities = baseline.flatFootedDeniesDex && acDenyFF ? new Set<AbilityKey>([acAbility]) : undefined;
      const acMaxDexCap = acRespectsMaxDex ? stage3.effectiveArmorMaxDex : null;

      const acNormal = 10 + stage2.sizeAcMod + resolveDerivedBucket(
        "ac-normal",
        "ac-normal",
        [{ ability: acAbility, mod: normalAcBaseForLedger, sourceTag: "base:ac-ability" }],
        { maxDexCap: acMaxDexCap, maxDexAbility: acAbility, denyPositiveAbilities: normalAcDenyAbilities },
      );
      const acTouch = 10 + stage2.sizeAcMod + resolveDerivedBucket(
        "ac-touch",
        "ac-touch",
        [{ ability: acAbility, mod: normalAcBaseForLedger, sourceTag: "base:ac-ability" }],
        { maxDexCap: acMaxDexCap, maxDexAbility: acAbility, denyPositiveAbilities: normalAcDenyAbilities },
      );
      const acFlatFooted = 10 + stage2.sizeAcMod + resolveDerivedBucket(
        "ac-ff",
        "ac-ff",
        [{ ability: acAbility, mod: ffAcBaseForLedger, sourceTag: "base:ac-ability" }],
        {
          maxDexCap: baseline.flatFootedDeniesDex && acDenyFF ? null : acMaxDexCap,
          maxDexAbility: acAbility,
          denyPositiveAbilities: ffAcDenyAbilities,
        },
      );

      // 4B. CMD & FF-CMD (RE-006 negative AC penalties + RE-015 loseDexToAC + Paralyzed Str=0/Dex=0 + Incorporeal no-Str)
      const cmdDexRep = reps.get("cmd:dex");
      const cmdDexAbility: AbilityKey = cmdDexRep ? cmdDexRep.effectiveAbility : "dex";
      const rawCmdDexMod = effMod(cmdDexAbility);
      const cmdStrMod = effMod("str");
      const cmdDenyFF = cmdDexRep ? cmdDexRep.denyWhenFlatFooted : true;

      const appliedCmdDexMod = baseline.loseDexToAC && cmdDenyFF
        ? Math.min(0, rawCmdDexMod)
        : rawCmdDexMod;
      const ffCmdDexMod = baseline.flatFootedDeniesDex && cmdDenyFF
        ? Math.min(0, rawCmdDexMod)
        : rawCmdDexMod;

      const cmdBaseAbilities: BaseAbilityContribution[] = [];
      if (!baseline.hasNoStrScore && !baseline.nonAbilities.str) {
        cmdBaseAbilities.push({ ability: "str", mod: cmdStrMod, sourceTag: "base:cmd-str-ability" });
      }
      if (cmdDexAbility !== "str" || cmdBaseAbilities.length === 0) {
        cmdBaseAbilities.push({ ability: cmdDexAbility, mod: appliedCmdDexMod, sourceTag: "base:cmd-dex-ability" });
      }
      const cmdFfBaseAbilities: BaseAbilityContribution[] = [];
      if (!baseline.hasNoStrScore && !baseline.nonAbilities.str) {
        cmdFfBaseAbilities.push({ ability: "str", mod: cmdStrMod, sourceTag: "base:cmd-str-ability" });
      }
      if (cmdDexAbility !== "str" || cmdFfBaseAbilities.length === 0) {
        cmdFfBaseAbilities.push({ ability: cmdDexAbility, mod: ffCmdDexMod, sourceTag: "base:cmd-dex-ability" });
      }

      const cmdDenyAbilities = baseline.loseDexToAC && cmdDenyFF ? new Set<AbilityKey>([cmdDexAbility]) : undefined;
      const cmdFfDenyAbilities = baseline.flatFootedDeniesDex && cmdDenyFF ? new Set<AbilityKey>([cmdDexAbility]) : undefined;

      const cmdTotal = 10 + baseline.bab + stage2.sizeSpecialMod + resolveDerivedBucket(
        "cmd",
        "cmd",
        cmdBaseAbilities,
        { denyPositiveAbilities: cmdDenyAbilities },
      );
      const cmdFlatFooted = 10 + baseline.bab + stage2.sizeSpecialMod + resolveDerivedBucket(
        "cmd-ff",
        "cmd-ff",
        cmdFfBaseAbilities,
        { denyPositiveAbilities: cmdFfDenyAbilities },
      );

      // 4C. CMB (CRB p. 198: Tiny/Dim/Fine use Dex; unified double-ability-mod dedup e.g. Agile Maneuvers + Fury's Fall)
      const cmbRep = reps.get("cmb");
      const usesTinyDexCmb = stage2.size === "fine" || stage2.size === "dim" || stage2.size === "tiny";
      const cmbAbility: AbilityKey = cmbRep
        ? cmbRep.effectiveAbility
        : (usesTinyDexCmb || baseline.hasNoStrScore ? "dex" : "str");
      const cmbAblMod = effMod(cmbAbility);
      const cmb = baseline.bab + stage2.sizeSpecialMod + resolveDerivedBucket(
        "cmb",
        "cmb",
        [{ ability: cmbAbility, mod: cmbAblMod, sourceTag: "base:cmb-ability" }],
      );

      // 4D. Saving Throws (StatReplacement + Paralyzed/Helpless Dex=0 + double-ability-mod dedup e.g. Divine Grace + Irrepressible)
      const fortAbility: AbilityKey = reps.get("save:fort")?.effectiveAbility ?? "con";
      const refAbility: AbilityKey = reps.get("save:ref")?.effectiveAbility ?? "dex";
      const willAbility: AbilityKey = reps.get("save:will")?.effectiveAbility ?? "wis";
      const fort = baseline.baseSaves.fort + resolveDerivedBucket(
        "fort",
        "fort",
        [{ ability: fortAbility, mod: effMod(fortAbility), sourceTag: "base:fort-ability" }],
      );
      const ref = baseline.baseSaves.ref + resolveDerivedBucket(
        "ref",
        "ref",
        [{ ability: refAbility, mod: effMod(refAbility), sourceTag: "base:ref-ability" }],
      );
      const will = baseline.baseSaves.will + resolveDerivedBucket(
        "will",
        "will",
        [{ ability: willAbility, mod: effMod(willAbility), sourceTag: "base:will-ability" }],
      );

      // 4E. Initiative (StatReplacement e.g. Noble Scion + Paralyzed/Helpless Dex=0 + double-ability-mod dedup)
      const initAbility: AbilityKey = reps.get("init")?.effectiveAbility ?? "dex";
      const init = resolveDerivedBucket(
        "init",
        "init",
        [{ ability: initAbility, mod: effMod(initAbility), sourceTag: "base:init-ability" }],
      );

      // 4F. Reach (RE-005: base + reachModifiers, NEVER clobbered!)
      const reachModifier = totals.get("reach") ?? 0;
      const reachMelee = Math.max(0, stage2.reachFt + reachModifier);
      const reachWeapon = Math.max(0, stage2.reachWeaponFt + reachModifier);

      // 4G. Attack & Damage baseline totals (with StatReplacement, Incorporeal no-Str, ranged replace-if-higher fallback, & double-ability-mod dedup)
      const meleeAtkAbility: AbilityKey = reps.get("attack:melee")?.effectiveAbility
        ?? (baseline.hasNoStrScore ? "dex" : "str");
      const rangedAtkAbility: AbilityKey = reps.get("attack:ranged")?.effectiveAbility ?? "dex";
      const meleeDmgRep = reps.get("damage:melee");
      const meleeDmgBases: BaseAbilityContribution[] = meleeDmgRep
        ? [{ ability: meleeDmgRep.effectiveAbility, mod: effMod(meleeDmgRep.effectiveAbility), sourceTag: "base:melee-damage-ability" }]
        : (baseline.hasNoStrScore || baseline.nonAbilities.str
          ? []
          : [{ ability: "str", mod: effMod("str"), sourceTag: "base:melee-damage-ability" }]);

      const rangedDmgRep = reps.get("damage:ranged");
      const isCompositeRanged =
        stage3._stage3Context.options.has("item:weapon:composite") ||
        stage3._stage3Context.options.has("weapon:composite");
      const rangedDmgFallbackToZero = Boolean(
        rangedDmgRep &&
        rangedDmgRep.usedReplacement === false &&
        rangedDmgRep.replacesAbility === "str" &&
        !isCompositeRanged,
      );
      const rangedDmgBases: BaseAbilityContribution[] =
        rangedDmgRep && !rangedDmgFallbackToZero
          ? [{ ability: rangedDmgRep.effectiveAbility, mod: effMod(rangedDmgRep.effectiveAbility), sourceTag: "base:ranged-damage-ability" }]
          : [];

      const meleeAttack = baseline.bab + stage2.sizeAcMod + resolveDerivedBucket(
        "melee-attack",
        "melee-attack",
        [{ ability: meleeAtkAbility, mod: effMod(meleeAtkAbility), sourceTag: "base:melee-attack-ability" }],
      );
      const rangedAttack = baseline.bab + stage2.sizeAcMod + resolveDerivedBucket(
        "ranged-attack",
        "ranged-attack",
        [{ ability: rangedAtkAbility, mod: effMod(rangedAtkAbility), sourceTag: "base:ranged-attack-ability" }],
      );
      const meleeDamage = resolveDerivedBucket("melee-damage", "melee-damage", meleeDmgBases);
      const rangedDamage = resolveDerivedBucket("ranged-damage", "ranged-damage", rangedDmgBases);

      // 4G2. HP (consuming hp:con StatReplacement), Skills (consuming skill:<id> StatReplacement),
      // SR, Bonus Feats/Ranks, Spellcasting, Speeds (Polymorph + condition speedMultiplier/immobile), Senses & Ability Checks
      const hpMaxBonus = totals.get("hp-max") ?? 0;
      const fastHealing = Math.max(0, totals.get("fast-healing") ?? 0);
      const hpConRep = reps.get("hp:con");
      const hpAbility: AbilityKey = hpConRep ? hpConRep.effectiveAbility : "con";
      const hpAbilityMod = effMod(hpAbility);
      const hpAbilityTotalBonus = hpAbilityMod * baseline.level;

      const skillKeys = new Set<string>(baseline.knownSkills);
      for (const repKey of reps.keys()) {
        if (repKey.startsWith("skill:")) {
          const canon = canonicalizePipelineSelector(repKey);
          skillKeys.add(canon.slice("skill:".length));
        }
      }
      for (const totKey of totals.keys()) {
        if (totKey.startsWith("skill:")) {
          const canon = canonicalizePipelineSelector(totKey);
          skillKeys.add(canon.slice("skill:".length));
        }
      }
      const skillsMutable: Record<
        string,
        {
          readonly ability: AbilityKey;
          readonly abilityMod: number;
          readonly modifier: number;
          readonly total: number;
        }
      > = {};
      for (const skillId of [...skillKeys].sort()) {
        const skillRep = getSkillReplacementKey(skillId, reps);
        const skillAbility: AbilityKey = skillRep?.effectiveAbility ?? DEFAULT_SKILL_ABILITY[skillId] ?? "int";
        const skillAblMod = effMod(skillAbility);
        const skillBucket = resolveDerivedBucket(
          `skill:${skillId}`,
          `skill:${skillId}`,
          [{ ability: skillAbility, mod: skillAblMod, sourceTag: `base:skill:${skillId}-ability` }],
        );
        skillsMutable[skillId] = Object.freeze({
          ability: skillAbility,
          abilityMod: skillAblMod,
          modifier: skillBucket - skillAblMod,
          total: skillBucket,
        });
      }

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

      const polySpeeds = stage2.activePolymorph?.speeds;
      const computeFinalSpeed = (mode: (typeof SPEED_MODES)[number]): number => {
        if (baseline.immobile) return 0;
        const baseSpd = polySpeeds && typeof polySpeeds[mode] === "number" && Number.isFinite(polySpeeds[mode])
          ? Math.max(0, polySpeeds[mode]!)
          : baseline.baseSpeeds[mode];
        const rawSpd = Math.max(0, baseSpd + (totals.get(`speed:${mode}`) ?? 0));
        if (baseline.speedMultiplier < 1) {
          return Math.max(0, Math.floor(rawSpd * baseline.speedMultiplier));
        }
        return rawSpd;
      };

      const speed = Object.freeze({
        land: computeFinalSpeed("land"),
        fly: computeFinalSpeed("fly"),
        swim: computeFinalSpeed("swim"),
        climb: computeFinalSpeed("climb"),
        burrow: computeFinalSpeed("burrow"),
      });

      const polySenses = stage2.activePolymorph?.senses;
      const readPolySense = (key: string, defaultBoolFt = 0): number => {
        const v = polySenses?.[key];
        if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, v);
        if (v === true) return defaultBoolFt;
        return 0;
      };

      const senses = Object.freeze({
        darkvision: Math.max(0, totals.get("sense:darkvision") ?? 0, readPolySense("darkvision", 60)),
        blindsense: Math.max(0, totals.get("sense:blindsense") ?? 0, readPolySense("blindsense", 30)),
        blindsight: Math.max(0, totals.get("sense:blindsight") ?? 0, readPolySense("blindsight", 30)),
        tremorsense: Math.max(0, totals.get("sense:tremorsense") ?? 0, readPolySense("tremorsense", 30)),
        scent: Math.max(0, totals.get("sense:scent") ?? 0, readPolySense("scent", 30)),
      });

      const abilityCheckAll = totals.get("ability-check:all") ?? 0;
      const abilityChecks = Object.freeze({
        all: abilityCheckAll,
        str: resolveDerivedBucket(
          ["ability-check:all", "ability-check:str"],
          "ability-check:str",
          [{ ability: "str", mod: effMod("str"), sourceTag: "base:ability-check:str" }],
        ),
        dex: resolveDerivedBucket(
          ["ability-check:all", "ability-check:dex"],
          "ability-check:dex",
          [{ ability: "dex", mod: effMod("dex"), sourceTag: "base:ability-check:dex" }],
        ),
        con: resolveDerivedBucket(
          ["ability-check:all", "ability-check:con"],
          "ability-check:con",
          [{ ability: "con", mod: effMod("con"), sourceTag: "base:ability-check:con" }],
        ),
        int: resolveDerivedBucket(
          ["ability-check:all", "ability-check:int"],
          "ability-check:int",
          [{ ability: "int", mod: effMod("int"), sourceTag: "base:ability-check:int" }],
        ),
        wis: resolveDerivedBucket(
          ["ability-check:all", "ability-check:wis"],
          "ability-check:wis",
          [{ ability: "wis", mod: effMod("wis"), sourceTag: "base:ability-check:wis" }],
        ),
        cha: resolveDerivedBucket(
          ["ability-check:all", "ability-check:cha"],
          "ability-check:cha",
          [{ ability: "cha", mod: effMod("cha"), sourceTag: "base:ability-check:cha" }],
        ),
      });

      // 4H. Auras, DamageDice, Metamagic (binding per-item @item.level / @item.uses.value)
      const auraRules: AuraRule[] = [];
      const damageDiceRules: DamageDiceRule[] = [];
      const metamagicRules: MetamagicModifierRule[] = [];
      for (let i = 0; i < stage3._survivingEnvelopes.length; i += 1) {
        const env = stage3._survivingEnvelopes[i]!;
        const rule = env.rule;
        if (rule.key === "Aura") {
          auraRules.push(
            bindItemRollDataToAura(rule as AuraRule, env, stage3._rollData, stage3._stage3Context, baseline.level),
          );
        } else if (rule.key === "DamageDice") {
          const dd = rule as DamageDiceRule;
          if (!matchesThisItemScope(dd.scope, env.itemId, env.itemTag, stage3._stage3Context)) {
            continue;
          }
          damageDiceRules.push(
            bindItemRollDataToDamageDice(dd, env, stage3._rollData, stage3._stage3Context, baseline.level),
          );
        } else if (rule.key === "MetamagicModifier") {
          metamagicRules.push(rule as MetamagicModifierRule);
        }
      }

      const auras = evaluateAuras(auraRules, stage3._stage3Context, stage3._rollData, stage1.rulesetVariant);
      const damageDice = evaluateDamageDice(damageDiceRules, stage3._stage3Context, stage3._rollData, {
        rulesetVariant: stage1.rulesetVariant,
        polymorphActive: stage2.activePolymorph !== null,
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
        hp: Object.freeze({
          maxBonus: hpMaxBonus,
          fastHealing,
          ability: hpAbility,
          abilityMod: hpAbilityMod,
          abilityTotalBonus: hpAbilityTotalBonus,
        }),
        skills: Object.freeze(skillsMutable),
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
          shadowed: Object.freeze(stage4Shadowed),
          archetypeConflicts: stage1.archetypeConflicts,
          statReplacementAmbiguities: stage3.statReplacementAmbiguities,
          suppressedPolymorphs: stage2.suppressedPolymorphs,
          suppressedRollOptions: stage1.suppressedRollOptions,
          suppressedAntimagic: stage1.suppressedAntimagicDiagnostics,
          blockedAbilityCycleCount: stage3.blockedAbilityCycleCount,
        }),
      });

      const abpSummary: AbpPipelineSummary | null = baseline.abpProfile?.enabled
        ? Object.freeze({
            enabled: true,
            mode: baseline.abpProfile.mode,
            scope: baseline.abpProfile.scope,
            preset: baseline.abpProfile.preset,
            effectiveLevel: baseline.abpProfile.effectiveLevel,
            profile: baseline.abpProfile,
            armorResolution: stage3._abpArmorResolution,
            shieldResolution: stage3._abpShieldResolution,
            clothingResolution: stage3._abpClothingResolution,
            suppressedBigSixItems: stage3._abpSuppressedBigSixItems,
            suppressedSpecialAbilityItemIds: stage3._abpSuppressedSpecialAbilityItemIds,
            original_book_verified: false,
          })
        : null;

      return Object.freeze({
        stage: 4 as const,
        rollContext: Object.freeze({
          options: new Set(stage3._stage3Context.options),
          values: new Map(stage3._stage3Context.values),
        }),
        derived,
        abpSummary,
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
      if (clonedContext.options.has("target:studied") || clonedContext.options.has("self:studied-target-match")) {
        (clonedContext.options as Set<string>).add("target:studied-by-self");
      }
      if (clonedContext.options.has("target:quarry") || clonedContext.options.has("self:quarry-target-match")) {
        (clonedContext.options as Set<string>).add("target:quarry-by-self");
      }
      const baseline = stage1._inputSnapshot;

      // Re-evaluate roll-time Deny-Dex predicates (`self:denied-dex`, `target:invisible`,
      // `self:flat-footed`, etc.) cleanly without mutating Stage 1/3 baseline state.
      const rollTimeStatusIds: string[] = [];
      const rollTimeExtraCauses: DenyDexCause[] = [];
      for (const opt of clonedContext.options) {
        if (opt.startsWith("self:condition:")) {
          rollTimeStatusIds.push(opt.slice("self:condition:".length));
        } else if (opt === "self:flat-footed" || opt === "self:flatFooted") {
          rollTimeExtraCauses.push("flatFooted");
        } else if (opt === "target:invisible" || opt === "attacker:invisible") {
          rollTimeExtraCauses.push("invisible-attacker");
        } else if (opt === "self:feinted") {
          rollTimeExtraCauses.push("feinted");
        }
      }
      const hasGenericRollTimeDeny =
        clonedContext.options.has("self:denied-dex")
        || clonedContext.options.has("self:lose-dex-to-ac");
      const stage5RollTimeCauses = collectDenyDexCauses({
        statusIds: rollTimeStatusIds,
        extraCauses: rollTimeExtraCauses,
        hasNonStatusLoseDexFlag: hasGenericRollTimeDeny && rollTimeExtraCauses.length === 0 && rollTimeStatusIds.length === 0,
      });
      const stage5DenyDexCauses = new Set<DenyDexCause>(baseline.denyDexCauses);
      for (const c of stage5RollTimeCauses) {
        stage5DenyDexCauses.add(c);
      }
      const stage5LoseDexToAC = effectiveDenyDex(stage5DenyDexCauses, baseline.hasUncannyDodge);
      const stage5FfDeniesDex = flatFootedDeniesDex(stage5DenyDexCauses, baseline.hasUncannyDodge);

      // Clone Stage 3 unconditional ledger without ever mutating stage3
      const clonedLedger =
        stage3._unconditionalLedger instanceof RulesBonusLedger
          ? stage3._unconditionalLedger.clone({
              denyDexCauses: stage5DenyDexCauses,
              hasUncannyDodge: baseline.hasUncannyDodge,
              knownSkills: baseline.knownSkills,
            })
          : stage3._unconditionalLedger.clone();
      const stage5Aliases = new Set<string>(stage3._unconditionalAliases);

      // Re-evaluate all predicated and deferred FlatModifier rules against cloned Stage 5 context
      for (let i = 0; i < stage3._predicatedOrDeferredFlatRules.length; i += 1) {
        const item = stage3._predicatedOrDeferredFlatRules[i]!;
        if (!matchesThisItemScope(item.rule.scope, item.itemId, item.itemTag, clonedContext)) {
          continue;
        }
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
          if (entry.value === 0) continue;
          const target = canonicalizePipelineSelector(entry.target);
          if (ABILITY_TARGET_SET.has(target)) continue;
          if (target !== entry.target) stage5Aliases.add(entry.target);
          clonedLedger.add(target === entry.target ? entry : { ...entry, target });
        }
      }

      const resolved = clonedLedger.resolve();
      const canonicalDomain = canonicalizeStage5Domain(domain);
      if (canonicalDomain !== domain) stage5Aliases.add(domain);

      // Re-evaluate predicated StatReplacement rules against the cloned Stage 5 context.
      const statRepRules: StatReplacementRule[] = [];
      const damageDiceRules: DamageDiceRule[] = [];
      const critSpecRules: CriticalSpecRule[] = [];
      const triggerRules: ActionTriggerRule[] = [];
      const spellLinkEnvelopes: { rule: SpellEffectLinkRule; env: RuleEnvelope }[] = [];

      for (let i = 0; i < stage3._survivingEnvelopes.length; i += 1) {
        const env = stage3._survivingEnvelopes[i]!;
        const rule = env.rule;
        switch (rule.key) {
          case "StatReplacement":
            statRepRules.push(rule as StatReplacementRule);
            break;
          case "DamageDice": {
            const dd = rule as DamageDiceRule;
            if (!matchesThisItemScope(dd.scope, env.itemId, env.itemTag, clonedContext)) {
              break;
            }
            damageDiceRules.push(
              bindItemRollDataToDamageDice(dd, env, stage3._rollData, clonedContext, baseline.level),
            );
            break;
          }
          case "CriticalSpec":
            critSpecRules.push(
              bindItemRollDataToCriticalSpec(rule as CriticalSpecRule, env, stage3._rollData, clonedContext, baseline.level),
            );
            break;
          case "ActionTrigger":
            triggerRules.push(rule as ActionTriggerRule);
            break;
          case "SpellEffectLink":
            spellLinkEnvelopes.push({ rule: rule as SpellEffectLinkRule, env });
            break;
          default:
            break;
        }
      }

      const effectiveStage5AbilityMods: Record<AbilityKey, number> = {
        str: getEffectiveAbilityMod("str", stage2.abilityMods, baseline),
        dex: getEffectiveAbilityMod("dex", stage2.abilityMods, baseline),
        con: getEffectiveAbilityMod("con", stage2.abilityMods, baseline),
        int: getEffectiveAbilityMod("int", stage2.abilityMods, baseline),
        wis: getEffectiveAbilityMod("wis", stage2.abilityMods, baseline),
        cha: getEffectiveAbilityMod("cha", stage2.abilityMods, baseline),
      };
      const stage5StatRepRes = evaluateStatReplacements(
        statRepRules,
        effectiveStage5AbilityMods,
        clonedContext,
        stage1.rulesetVariant,
      );

      // Helper to resolve an ability-backed Stage 5 domain through the unified double-ability-mod
      // deduplication bucket (matching Stage 4) while keeping domainTotal modifier-only relative to
      // the Stage 4 base ability contribution.
      const effMod = (abl: AbilityKey): number => getEffectiveAbilityMod(abl, stage2.abilityMods, baseline);
      const stage5ShadowedList: ShadowedModifierDiagnostic[] = [...stage2.abilityShadowed, ...resolved.shadowed];
      const seenS5ShadowKeys = new Set<string>(
        stage5ShadowedList.map(
          (d) => `${d.target}|${d.bonusType}|${d.sourceTag}|${d.shadowedByTag}|${d.lostValue}|${d.reason}`,
        ),
      );
      const recordS5Shadowed = (diags: readonly ShadowedModifierDiagnostic[]): void => {
        for (let i = 0; i < diags.length; i += 1) {
          const d = diags[i]!;
          const key = `${d.target}|${d.bonusType}|${d.sourceTag}|${d.shadowedByTag}|${d.lostValue}|${d.reason}`;
          if (!seenS5ShadowKeys.has(key)) {
            seenS5ShadowKeys.add(key);
            stage5ShadowedList.push(d);
          }
        }
      };

      const buildDomainBucketSpec = (
        targetDomain: string,
        repsMap: ReadonlyMap<string, ResolvedStatReplacement>,
        ctx: RollContext,
        loseDexFlag: boolean,
        ffDeniesDexFlag: boolean,
      ): {
        readonly targets: readonly string[];
        readonly bases: readonly BaseAbilityContribution[];
        readonly appliedBaseSum: number;
        readonly maxDexCap?: number | null;
        readonly maxDexAbility?: AbilityKey | null;
        readonly denyPositiveAbilities?: ReadonlySet<AbilityKey>;
      } | null => {
        const usesTinyDexCmb = stage2.size === "fine" || stage2.size === "dim" || stage2.size === "tiny";
        switch (targetDomain) {
          case "ac-normal":
          case "ac-touch":
          case "ac-ff": {
            const acRep = repsMap.get("ac:dex");
            const acAbl: AbilityKey = acRep ? acRep.effectiveAbility : "dex";
            const rawMod = effMod(acAbl);
            const respectsMaxDex = acRep ? acRep.respectsArmorMaxDex : true;
            const denyFF = acRep ? acRep.denyWhenFlatFooted : true;
            const isFF = targetDomain === "ac-ff";
            const denied = (isFF ? ffDeniesDexFlag : loseDexFlag) && denyFF;
            const baseForLedger = denied ? Math.min(0, rawMod) : rawMod;
            const maxDexCap = (!denied && respectsMaxDex) ? stage3.effectiveArmorMaxDex : null;
            const appliedBase = maxDexCap !== null ? Math.min(maxDexCap, baseForLedger) : baseForLedger;
            return {
              targets: [targetDomain],
              bases: [{ ability: acAbl, mod: baseForLedger, sourceTag: "base:ac-ability" }],
              appliedBaseSum: appliedBase,
              maxDexCap,
              maxDexAbility: acAbl,
              ...(denied ? { denyPositiveAbilities: new Set<AbilityKey>([acAbl]) } : {}),
            };
          }
          case "cmd":
          case "cmd-ff": {
            const cmdRep = repsMap.get("cmd:dex");
            const dexAbl: AbilityKey = cmdRep ? cmdRep.effectiveAbility : "dex";
            const rawDex = effMod(dexAbl);
            const strMod = effMod("str");
            const denyFF = cmdRep ? cmdRep.denyWhenFlatFooted : true;
            const isFF = targetDomain === "cmd-ff";
            const denied = (isFF ? ffDeniesDexFlag : loseDexFlag) && denyFF;
            const dexForLedger = denied ? Math.min(0, rawDex) : rawDex;
            const bases: BaseAbilityContribution[] = [];
            let appliedSum = 0;
            if (!baseline.hasNoStrScore && !baseline.nonAbilities.str) {
              bases.push({ ability: "str", mod: strMod, sourceTag: "base:cmd-str-ability" });
              appliedSum += strMod;
            }
            if (dexAbl !== "str" || bases.length === 0) {
              bases.push({ ability: dexAbl, mod: dexForLedger, sourceTag: "base:cmd-dex-ability" });
              appliedSum += dexForLedger;
            }
            return {
              targets: [targetDomain],
              bases,
              appliedBaseSum: appliedSum,
              ...(denied ? { denyPositiveAbilities: new Set<AbilityKey>([dexAbl]) } : {}),
            };
          }
          case "cmb": {
            const cmbRep = repsMap.get("cmb");
            const abl: AbilityKey = cmbRep
              ? cmbRep.effectiveAbility
              : (usesTinyDexCmb || baseline.hasNoStrScore ? "dex" : "str");
            const m = effMod(abl);
            return {
              targets: ["cmb"],
              bases: [{ ability: abl, mod: m, sourceTag: "base:cmb-ability" }],
              appliedBaseSum: m,
            };
          }
          case "fort":
          case "ref":
          case "will": {
            const defaultAbl: AbilityKey = targetDomain === "fort" ? "con" : targetDomain === "ref" ? "dex" : "wis";
            const abl: AbilityKey = repsMap.get(`save:${targetDomain}`)?.effectiveAbility ?? defaultAbl;
            const m = effMod(abl);
            return {
              targets: [targetDomain],
              bases: [{ ability: abl, mod: m, sourceTag: `base:${targetDomain}-ability` }],
              appliedBaseSum: m,
            };
          }
          case "init": {
            const abl: AbilityKey = repsMap.get("init")?.effectiveAbility ?? "dex";
            const m = effMod(abl);
            return {
              targets: ["init"],
              bases: [{ ability: abl, mod: m, sourceTag: "base:init-ability" }],
              appliedBaseSum: m,
            };
          }
          case "melee-attack": {
            const abl: AbilityKey = repsMap.get("attack:melee")?.effectiveAbility
              ?? (baseline.hasNoStrScore ? "dex" : "str");
            const m = effMod(abl);
            return {
              targets: ["melee-attack"],
              bases: [{ ability: abl, mod: m, sourceTag: "base:melee-attack-ability" }],
              appliedBaseSum: m,
            };
          }
          case "ranged-attack": {
            const abl: AbilityKey = repsMap.get("attack:ranged")?.effectiveAbility ?? "dex";
            const m = effMod(abl);
            return {
              targets: ["ranged-attack"],
              bases: [{ ability: abl, mod: m, sourceTag: "base:ranged-attack-ability" }],
              appliedBaseSum: m,
            };
          }
          case "melee-damage": {
            const rep = repsMap.get("damage:melee");
            if (rep) {
              const m = effMod(rep.effectiveAbility);
              return {
                targets: ["melee-damage"],
                bases: [{ ability: rep.effectiveAbility, mod: m, sourceTag: "base:melee-damage-ability" }],
                appliedBaseSum: m,
              };
            }
            if (baseline.hasNoStrScore || baseline.nonAbilities.str) {
              return { targets: ["melee-damage"], bases: [], appliedBaseSum: 0 };
            }
            const m = effMod("str");
            return {
              targets: ["melee-damage"],
              bases: [{ ability: "str", mod: m, sourceTag: "base:melee-damage-ability" }],
              appliedBaseSum: m,
            };
          }
          case "ranged-damage": {
            const rep = repsMap.get("damage:ranged");
            const isComp = ctx.options.has("item:weapon:composite") || ctx.options.has("weapon:composite");
            const fallbackZero = Boolean(rep && rep.usedReplacement === false && rep.replacesAbility === "str" && !isComp);
            if (rep && !fallbackZero) {
              const m = effMod(rep.effectiveAbility);
              return {
                targets: ["ranged-damage"],
                bases: [{ ability: rep.effectiveAbility, mod: m, sourceTag: "base:ranged-damage-ability" }],
                appliedBaseSum: m,
              };
            }
            return { targets: ["ranged-damage"], bases: [], appliedBaseSum: 0 };
          }
          default: {
            if (targetDomain.startsWith("skill:")) {
              const skillId = targetDomain.slice("skill:".length);
              const rep = getSkillReplacementKey(skillId, repsMap);
              const abl: AbilityKey = rep?.effectiveAbility ?? DEFAULT_SKILL_ABILITY[skillId] ?? "int";
              const m = effMod(abl);
              return {
                targets: [targetDomain],
                bases: [{ ability: abl, mod: m, sourceTag: `base:${targetDomain}-ability` }],
                appliedBaseSum: m,
              };
            }
            return null;
          }
        }
      };

      const evaluateStage5BucketDomain = (
        targetDomain: string,
      ): { readonly stage4Total: number; readonly stage5Total: number } => {
        const s4Spec = buildDomainBucketSpec(
          targetDomain,
          stage3.statReplacements,
          stage3._stage3Context,
          baseline.loseDexToAC,
          baseline.flatFootedDeniesDex,
        );
        const s5Spec = buildDomainBucketSpec(
          targetDomain,
          stage5StatRepRes.byTarget,
          clonedContext,
          stage5LoseDexToAC,
          stage5FfDeniesDex,
        );
        if (s4Spec && s5Spec) {
          const s4Bucket = resolveDerivedBucketWithLedger(
            stage3._stage3Ledger,
            s4Spec.targets,
            targetDomain,
            s4Spec.bases,
            {
              denyDexCauses: baseline.denyDexCauses,
              hasUncannyDodge: baseline.hasUncannyDodge,
              maxDexCap: s4Spec.maxDexCap,
              maxDexAbility: s4Spec.maxDexAbility,
              denyPositiveAbilities: s4Spec.denyPositiveAbilities,
            },
          );
          const s5Bucket = resolveDerivedBucketWithLedger(
            clonedLedger,
            s5Spec.targets,
            targetDomain,
            s5Spec.bases,
            {
              denyDexCauses: stage5DenyDexCauses,
              hasUncannyDodge: baseline.hasUncannyDodge,
              maxDexCap: s5Spec.maxDexCap,
              maxDexAbility: s5Spec.maxDexAbility,
              denyPositiveAbilities: s5Spec.denyPositiveAbilities,
            },
          );
          recordS5Shadowed(s5Bucket.shadowed);
          return {
            stage4Total: s4Bucket.total - s4Spec.appliedBaseSum,
            stage5Total: s5Bucket.total - s4Spec.appliedBaseSum,
          };
        }
        return {
          stage4Total: stage3.totals.get(targetDomain) ?? 0,
          stage5Total: resolved.totals.get(targetDomain) ?? 0,
        };
      };

      const stage5ModifiersMutable = new Map<string, number>(
        mirrorUsedAliasesInTotals(resolved.totals, stage5Aliases),
      );

      let stage4Total: number;
      let stage5Total: number;
      if (canonicalDomain === "all-saves") {
        const fRes = evaluateStage5BucketDomain("fort");
        const rRes = evaluateStage5BucketDomain("ref");
        const wRes = evaluateStage5BucketDomain("will");
        stage5ModifiersMutable.set("fort", fRes.stage5Total);
        stage5ModifiersMutable.set("ref", rRes.stage5Total);
        stage5ModifiersMutable.set("will", wRes.stage5Total);
        stage4Total = Math.min(fRes.stage4Total, rRes.stage4Total, wRes.stage4Total);
        stage5Total = Math.min(fRes.stage5Total, rRes.stage5Total, wRes.stage5Total);
        stage5ModifiersMutable.set("all-saves", stage5Total);
      } else {
        const resDomain = evaluateStage5BucketDomain(canonicalDomain);
        stage4Total = resDomain.stage4Total;
        stage5Total = resDomain.stage5Total;
        if (stage5ModifiersMutable.has(canonicalDomain) || stage5Total !== 0) {
          stage5ModifiersMutable.set(canonicalDomain, stage5Total);
        }
        if (canonicalDomain !== domain) {
          stage5ModifiersMutable.set(domain, stage5Total);
        }
      }
      const stage5Modifiers: ReadonlyMap<string, number> = stage5ModifiersMutable;

      const selectorFilter = domain !== "all" ? domain : undefined;
      const damageDice = evaluateDamageDice(damageDiceRules, clonedContext, stage3._rollData, {
        rulesetVariant: stage1.rulesetVariant,
        polymorphActive: stage2.activePolymorph !== null,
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
      for (let i = 0; i < spellLinkEnvelopes.length; i += 1) {
        const { rule: linkRule, env } = spellLinkEnvelopes[i]!;
        const linkRollData = resolveItemRollData(
          stage3._rollData,
          baseline.level,
          env.itemLevel,
          env.itemUsesValue,
        );
        const evaluated = evaluateSpellEffectLink(linkRule, clonedContext, linkRollData, {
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
        shadowed: Object.freeze(stage5ShadowedList),
        damageDice,
        criticalSpec,
        actionTriggers: Object.freeze(actionTriggers),
        spellEffectLinks: Object.freeze(spellEffectLinks),
        statReplacements: stage5StatRepRes.byTarget,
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
