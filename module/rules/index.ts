/**
 * PF1e-Next Rule Elements & 5-Stage Acyclic ActorPreparationPipeline seam.
 *
 * Wave 0A scaffold: defines the stub registry and stage interface contracts
 * for all 14 PF1e-native Rule Elements so Wave 0B modules implement against
 * one stable TypeScript contract with zero file collisions.
 */

import {
  DEFAULT_PROVENANCE,
  PF1_RULE_ELEMENT_KEYS,
  type AbilityKey,
  type PF1RuleElementKey,
  type PF1RuleElementSource,
  type RollContext,
  type RulesetVariant,
  type ShadowedModifierDiagnostic,
  type SizeKey,
} from "../engine/types";

export const RULES_SEAM_STATUS = "phase-0a-scaffold" as const;
export { DEFAULT_PROVENANCE, PF1_RULE_ELEMENT_KEYS };

export type PipelineStageNumber = 1 | 2 | 3 | 4 | 5;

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

export interface RuleElementDescriptor<K extends PF1RuleElementKey = PF1RuleElementKey> {
  readonly key: K;
  readonly primaryStage: PipelineStageNumber;
  readonly summary: string;
}

export const RULE_ELEMENT_DESCRIPTORS: Readonly<Record<PF1RuleElementKey, RuleElementDescriptor>> = Object.freeze({
  FlatModifier: {
    key: "FlatModifier",
    primaryStage: 3,
    summary: "Typed/untyped bonus or penalty routed into the algebraic BonusLedger.",
  },
  StatReplacement: {
    key: "StatReplacement",
    primaryStage: 3,
    summary: "Ability modifier substitution preventing illegal double-ability stacking.",
  },
  RollOption: {
    key: "RollOption",
    primaryStage: 1,
    summary: "Toggleable combat stances, class modes, and predicate flags.",
  },
  ChoiceSet: {
    key: "ChoiceSet",
    primaryStage: 1,
    summary: "Item acquisition and level-up choice resolution with EitR weapon-group support.",
  },
  GrantItem: {
    key: "GrantItem",
    primaryStage: 1,
    summary: "Declarative feature, bonus feat, and ephemeral item granting.",
  },
  ArchetypeReplace: {
    key: "ArchetypeReplace",
    primaryStage: 1,
    summary: "Class feature swap, delay, and overlap conflict resolution.",
  },
  DamageDice: {
    key: "DamageDice",
    primaryStage: 4,
    summary: "Scaling, elemental, precision, and effective-size damage dice.",
  },
  CriticalSpec: {
    key: "CriticalSpec",
    primaryStage: 3,
    summary: "Non-stacking threat expansion and critical multiplier algebra.",
  },
  ResistanceDR: {
    key: "ResistanceDR",
    primaryStage: 3,
    summary: "DR, Energy Resistance, Hardness, Immunity, and Vulnerability resolution.",
  },
  Aura: {
    key: "Aura",
    primaryStage: 4,
    summary: "Spatial canvas aura emanations and line-of-effect enforcement.",
  },
  PolymorphForm: {
    key: "PolymorphForm",
    primaryStage: 2,
    summary: "Single-polymorph form law, gear melding, and size-spell suppression.",
  },
  SpellEffectLink: {
    key: "SpellEffectLink",
    primaryStage: 5,
    summary: "Spell-to-buff, debuff, figment, and Shadow Magic reality bindings.",
  },
  ActionTrigger: {
    key: "ActionTrigger",
    primaryStage: 5,
    summary: "Event-driven combat reactions, weapon preconditions, and on-hit triggers.",
  },
  MetamagicModifier: {
    key: "MetamagicModifier",
    primaryStage: 4,
    summary: "Slot-level, action-economy, and spell-effect metamagic modifiers.",
  },
});

export interface RuleElementHandler<T extends PF1RuleElementSource = PF1RuleElementSource> {
  readonly key: T["key"];
  readonly primaryStage: PipelineStageNumber;
  validate(source: unknown): source is T;
}

export interface RuleElementRegistry {
  register<T extends PF1RuleElementSource>(handler: RuleElementHandler<T>): void;
  get<K extends PF1RuleElementKey>(key: K): RuleElementHandler<Extract<PF1RuleElementSource, { key: K }>> | undefined;
  has(key: PF1RuleElementKey): boolean;
  keys(): PF1RuleElementKey[];
}

/**
 * Creates an in-memory RuleElementRegistry stub for headless and Foundry bootstrap usage.
 */
export function createRuleElementRegistry(): RuleElementRegistry {
  const handlers = new Map<PF1RuleElementKey, RuleElementHandler>();

  return {
    register(handler) {
      handlers.set(handler.key, handler);
    },
    get<K extends PF1RuleElementKey>(key: K) {
      return handlers.get(key) as RuleElementHandler<Extract<PF1RuleElementSource, { key: K }>> | undefined;
    },
    has(key) {
      return handlers.has(key);
    },
    keys() {
      return [...handlers.keys()];
    },
  };
}

export interface ActorPipelineInput {
  readonly actorId: string;
  readonly rulesetVariant: RulesetVariant;
  readonly rules: readonly PF1RuleElementSource[];
  readonly baseRollContext: RollContext;
}

export interface PipelineStage1State {
  readonly stage: 1;
  readonly rulesetVariant: RulesetVariant;
  readonly activeRules: readonly PF1RuleElementSource[];
  readonly activeOptions: ReadonlySet<string>;
}

export interface PipelineStage2State {
  readonly stage: 2;
  readonly size: SizeKey;
  readonly reachFt: number;
  readonly abilityTotals: Readonly<Record<AbilityKey, number>>;
  readonly abilityMods: Readonly<Record<AbilityKey, number>>;
  readonly meldedItemIds: ReadonlySet<string>;
}

export interface PipelineStage3State {
  readonly stage: 3;
  readonly totals: ReadonlyMap<string, number>;
  readonly shadowed: readonly ShadowedModifierDiagnostic[];
}

export interface PipelineStage4State {
  readonly stage: 4;
  readonly rollContext: RollContext;
  readonly derived: Readonly<Record<string, unknown>>;
}

export interface PipelineStage5Result {
  readonly stage: 5;
  readonly rollContext: RollContext;
  readonly modifiers: ReadonlyMap<string, number>;
  readonly shadowed: readonly ShadowedModifierDiagnostic[];
}

/**
 * Deterministic 5-stage acyclic preparation contract implemented in Wave 0B.
 */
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
}
