/**
 * Character-Scoped Stance Bar & Roll Options Dock (Phase 1-2).
 *
 * Progressive Disclosure & Zero Clutter invariants:
 * - Strictly scoped to features, feats, buffs, and RollOption Rule Elements
 *   owned by this actor (a Wizard never sees Power Attack, Rage, or Smite Evil;
 *   a Fighter without Smite never sees Smite Evil).
 * - Universal situational states (Flanking, Charge, Cover) live inside a compact
 *   collapsible Situational menu and surface on the top strip only while active.
 * - Automatically adapts Paizo 1PP stances (Power Attack, Deadly Aim,
 *   Combat Expertise) vs EitR 2021 combat options (Risky Strike, Defensive Stance).
 * - Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 */

import type {
  ArchetypeReplaceRule,
  FlatModifierRule,
  PF1RuleElementSource,
  PredicateStatement,
  RollContext,
  RollOptionRule,
  RulesetScope,
  RulesetVariant,
} from "../../engine/types";
import { normalizeClassTag } from "../../engine/class-tags";
import { evaluatePredicates, matchesRulesetScope } from "../../rules/formula";
import type { EvaluatedRollOption } from "../../rules/elements/roll-option";
import {
  ALL_INQUISITOR_JUDGMENTS,
  evaluateResourcePoolTransaction,
  getBardicPerformanceActionCost,
  getCanonicalStanceResourceTransaction,
  getMaxSimultaneousJudgments,
  normalizeResourcePoolTransaction,
  type ResourcePoolTransaction,
} from "../../combat-next/class-actions-engine";
import {
  DEFAULT_ACTOR_PREPARATION_PIPELINE,
  type ActorItemInput,
  type DerivedActorTotals,
  type ExtraRollPredicates,
  type PipelineStage1State,
  type PipelineStage3State,
  type PipelineStage4State,
  type PipelineStage5Result,
  type PreparedActorState,
} from "../../rules/pipeline";
import { buildStanceTooltip } from "../components/tooltip-catalog";

export const ROLL_OPTIONS_DOCK_TEMPLATE =
  "systems/pf1-next/templates/actors/parts/roll-options-dock.hbs" as const;

export type RollOptionToggleGroup =
  | "stances-and-feats"
  | "class-modes"
  | "tactical-situation";

export type RollOptionToggleCategory =
  | "melee-stance"
  | "ranged-stance"
  | "class-mode"
  | "caster-mode"
  | "buff-toggle"
  | "situational";

export type RollOptionDockSurface = "top-bar" | "situational-menu";

export interface OwnedStanceItemSystemData {
  readonly tag?: string;
  readonly subType?: string;
  readonly weaponSubtype?: string;
  readonly carried?: boolean;
  readonly equipped?: boolean;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly rules?: readonly PF1RuleElementSource[];
}

/**
 * Character-owned item descriptor accepted by `buildCharacterScopedToggles`.
 * Directly compatible with `ActorItemInput` and Foundry Item documents.
 */
export interface OwnedStanceItem extends Omit<ActorItemInput, "id"> {
  readonly id?: string;
  readonly _id?: string;
  readonly system?: OwnedStanceItemSystemData;
}

export interface RollOptionSuboptionView {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface RollOptionToggleView {
  readonly option: string;
  readonly label: string;
  readonly group: RollOptionToggleGroup;
  readonly category: RollOptionToggleCategory;
  readonly domain: string;
  readonly active: boolean;
  readonly surface: RollOptionDockSurface;
  readonly showInTopBar: boolean;
  readonly isUniversal: boolean;
  readonly sourceItemId: string | null;
  readonly sourceItemName: string | null;
  readonly actionCost: NonNullable<RollOptionRule["actionCost"]>;
  readonly mutuallyExclusiveWith: readonly string[];
  readonly suppressedBy: string | null;
  readonly suboptions: readonly RollOptionSuboptionView[];
  readonly selectedSuboption: string | null;
  readonly maxActiveSuboptions?: number;
  readonly resourceTransaction?: ResourcePoolTransaction | null;
  readonly bridgedOptions: readonly string[];
  readonly tooltipTitle: string;
  readonly tooltipDesc: string;
  readonly tooltipMeta: string | null;
}

export interface RollOptionsDockViewModel {
  readonly rulesetVariant: RulesetVariant;
  readonly topBarToggles: readonly RollOptionToggleView[];
  readonly situationalToggles: readonly RollOptionToggleView[];
  readonly hasTopBarToggles: boolean;
  readonly hasSituationalToggles: boolean;
  readonly activeSituationalCount: number;
  readonly situationalMenuOpen: boolean;
}

export interface BuildCharacterScopedTogglesOptions {
  readonly activeToggles?: Readonly<Record<string, boolean | string>>;
  readonly includeUniversalSituational?: boolean;
  readonly situationalMenuOpen?: boolean;
}

export interface ApplyToggleUpdateOptions {
  readonly domain?: string;
  readonly suboption?: string | null;
  readonly suboptions?: readonly string[];
  readonly rulesetVariant?: RulesetVariant;
  readonly extraPredicates?: ExtraRollPredicates;
  /** Live remaining resource pool counts keyed by canonical `poolTag` (enforces `ResourcePoolTransaction`). */
  readonly resourcePools?: Readonly<Record<string, number>>;
}

export interface ToggleUpdateResult {
  readonly option: string;
  readonly enabled: boolean;
  readonly selectedSuboption: string | null;
  readonly activeOptions: ReadonlySet<string>;
  readonly disabledConflicts: readonly string[];
  readonly preparedActor: PreparedActorState;
  readonly stage5: PipelineStage5Result;
  readonly blocked?: boolean;
  readonly blockedReason?: string | null;
  readonly resourceDelta?: {
    readonly poolTag: string;
    readonly debited: number;
    readonly remainingAfter: number;
  } | null;
}

interface CanonicalToggleDescriptor {
  readonly option: string;
  readonly label: string;
  readonly group: RollOptionToggleGroup;
  readonly category: RollOptionToggleCategory;
  readonly domain: string;
  readonly actionCost: NonNullable<RollOptionRule["actionCost"]>;
  readonly rulesetScope: RulesetScope;
  readonly matchKeys: readonly string[];
  readonly featureTag?: string;
  readonly eitrReplacementOption?: string;
  readonly replacesOptions?: readonly string[];
  readonly mutuallyExclusiveWith?: readonly string[];
  readonly isUniversal?: boolean;
  readonly minBab?: number;
}

const CANONICAL_OWNED_TOGGLES: readonly CanonicalToggleDescriptor[] = Object.freeze([
  // --- Stances & Combat Feats (Paizo 1PP & EitR 2021) ---
  {
    option: "self:mode:power-attack",
    label: "Power Attack",
    group: "stances-and-feats",
    category: "melee-stance",
    domain: "melee-attack",
    actionCost: "free",
    rulesetScope: "paizo_1pp",
    matchKeys: ["power_attack", "feat:power_attack", "self:mode:power-attack"],
    eitrReplacementOption: "self:mode:risky-strike",
  },
  {
    option: "self:mode:deadly-aim",
    label: "Deadly Aim",
    group: "stances-and-feats",
    category: "ranged-stance",
    domain: "ranged-attack",
    actionCost: "free",
    rulesetScope: "paizo_1pp",
    matchKeys: ["deadly_aim", "feat:deadly_aim", "self:mode:deadly-aim"],
    eitrReplacementOption: "self:mode:risky-strike",
  },
  {
    option: "self:mode:piranha-strike",
    label: "Piranha Strike",
    group: "stances-and-feats",
    category: "melee-stance",
    domain: "melee-attack",
    actionCost: "free",
    rulesetScope: "paizo_1pp",
    matchKeys: ["piranha_strike", "feat:piranha_strike", "self:mode:piranha-strike"],
    eitrReplacementOption: "self:mode:risky-strike",
  },
  {
    option: "self:mode:combat-expertise",
    label: "Combat Expertise",
    group: "stances-and-feats",
    category: "melee-stance",
    domain: "attack",
    actionCost: "free",
    rulesetScope: "paizo_1pp",
    matchKeys: ["combat_expertise", "feat:combat_expertise", "self:mode:combat-expertise"],
    eitrReplacementOption: "self:mode:defensive-stance",
    mutuallyExclusiveWith: ["self:mode:rage"],
  },
  {
    option: "self:mode:risky-strike",
    label: "Risky Strike",
    group: "stances-and-feats",
    category: "melee-stance",
    domain: "attack",
    actionCost: "free",
    rulesetScope: "eitr_2021",
    matchKeys: ["risky_strike", "feat:risky_strike", "self:mode:risky-strike"],
    replacesOptions: [
      "self:mode:power-attack",
      "self:mode:deadly-aim",
      "self:mode:piranha-strike",
    ],
    minBab: 1,
  },
  {
    option: "self:mode:defensive-stance",
    label: "Defensive Stance",
    group: "stances-and-feats",
    category: "melee-stance",
    domain: "attack",
    actionCost: "free",
    rulesetScope: "eitr_2021",
    matchKeys: ["defensive_stance", "feat:defensive_stance", "self:mode:defensive-stance"],
    replacesOptions: ["self:mode:combat-expertise"],
    mutuallyExclusiveWith: ["self:mode:rage"],
    minBab: 1,
  },
  {
    option: "self:mode:rapid-shot",
    label: "Rapid Shot",
    group: "stances-and-feats",
    category: "ranged-stance",
    domain: "ranged-attack",
    actionCost: "free",
    rulesetScope: "always",
    matchKeys: ["rapid_shot", "feat:rapid_shot", "self:mode:rapid-shot"],
  },
  {
    option: "self:mode:manyshot",
    label: "Manyshot",
    group: "stances-and-feats",
    category: "ranged-stance",
    domain: "ranged-attack",
    actionCost: "free",
    rulesetScope: "always",
    matchKeys: ["manyshot", "feat:manyshot", "self:mode:manyshot"],
  },
  {
    option: "self:mode:twf",
    label: "Two-Weapon Fighting",
    group: "stances-and-feats",
    category: "melee-stance",
    domain: "melee-attack",
    actionCost: "free",
    rulesetScope: "always",
    matchKeys: ["two_weapon_fighting", "twf", "feat:two_weapon_fighting", "self:mode:twf", "self:mode:two-weapon-fighting"],
    mutuallyExclusiveWith: ["self:mode:flurry-of-blows"],
  },
  {
    option: "self:mode:lunge",
    label: "Lunge",
    group: "stances-and-feats",
    category: "melee-stance",
    domain: "melee-attack",
    actionCost: "free",
    rulesetScope: "always",
    matchKeys: ["lunge", "feat:lunge", "self:mode:lunge"],
  },
  {
    option: "self:mode:point-blank-shot",
    label: "Point-Blank Shot",
    group: "stances-and-feats",
    category: "ranged-stance",
    domain: "ranged-attack",
    actionCost: "passive",
    rulesetScope: "always",
    matchKeys: ["point_blank_shot", "feat:point_blank_shot", "self:mode:point-blank-shot"],
  },
  {
    option: "self:mode:vital-strike",
    label: "Vital Strike",
    group: "stances-and-feats",
    category: "melee-stance",
    domain: "attack",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: [
      "vital_strike",
      "improved_vital_strike",
      "greater_vital_strike",
      "feat:vital_strike",
      "feat:improved_vital_strike",
      "feat:greater_vital_strike",
      "self:mode:vital-strike",
    ],
  },
  {
    option: "self:mode:spell-combat",
    label: "Spell Combat",
    group: "stances-and-feats",
    category: "melee-stance",
    domain: "attack",
    actionCost: "free",
    rulesetScope: "always",
    matchKeys: ["spell_combat", "self:mode:spell-combat"],
    featureTag: "spell_combat",
  },
  {
    option: "self:mode:flurry-of-blows",
    label: "Flurry of Blows",
    group: "stances-and-feats",
    category: "melee-stance",
    domain: "melee-attack",
    actionCost: "free",
    rulesetScope: "always",
    matchKeys: [
      "flurry_of_blows",
      "brawler_s_flurry",
      "brawlers_flurry",
      "self:mode:flurry-of-blows",
      "self:mode:brawler-s-flurry",
      "self:ability:brawler-s-flurry",
    ],
    featureTag: "flurry_of_blows",
    mutuallyExclusiveWith: ["self:mode:twf"],
  },
  {
    option: "self:mode:conceal-spell",
    label: "Conceal Spell",
    group: "stances-and-feats",
    category: "caster-mode",
    domain: "spellcasting",
    actionCost: "free",
    rulesetScope: "always",
    matchKeys: ["conceal_spell", "feat:conceal_spell", "self:mode:conceal-spell"],
  },
  {
    option: "self:mode:solid-shadows",
    label: "Solid Shadows",
    group: "stances-and-feats",
    category: "caster-mode",
    domain: "spellcasting",
    actionCost: "passive",
    rulesetScope: "always",
    matchKeys: ["solid_shadows", "feat:solid_shadows", "self:mode:solid-shadows"],
  },

  // --- Class Modes ---
  {
    option: "self:mode:smite-evil",
    label: "Smite Evil",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "swift",
    rulesetScope: "always",
    matchKeys: ["smite_evil", "class_feature:paladin:smite_evil", "self:mode:smite-evil"],
    featureTag: "smite_evil",
  },
  {
    option: "self:mode:smite-good",
    label: "Smite Good",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "swift",
    rulesetScope: "always",
    matchKeys: ["smite_good", "class_feature:antipaladin:smite_good", "self:mode:smite-good"],
    featureTag: "smite_good",
  },
  {
    option: "self:mode:rage",
    label: "Rage",
    group: "class-modes",
    category: "melee-stance",
    domain: "all",
    actionCost: "free",
    rulesetScope: "always",
    matchKeys: ["rage", "unchained_rage", "class_feature:barbarian:rage", "self:mode:rage"],
    featureTag: "rage",
    mutuallyExclusiveWith: ["self:mode:combat-expertise", "self:mode:defensive-stance"],
  },
  {
    option: "self:mode:bloodrage",
    label: "Bloodrage",
    group: "class-modes",
    category: "melee-stance",
    domain: "all",
    actionCost: "free",
    rulesetScope: "always",
    matchKeys: ["bloodrage", "class_feature:bloodrager:bloodrage", "self:mode:bloodrage"],
    featureTag: "bloodrage",
  },
  {
    option: "self:mode:studied-target",
    label: "Studied Target",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "move",
    rulesetScope: "always",
    matchKeys: ["studied_target", "class_feature:slayer:studied_target", "self:mode:studied-target"],
    featureTag: "studied_target",
  },
  {
    option: "self:mode:studied-combat",
    label: "Studied Combat",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "move",
    rulesetScope: "always",
    matchKeys: ["studied_combat", "class_feature:investigator:studied_combat", "self:mode:studied-combat"],
    featureTag: "studied_combat",
  },
  {
    option: "self:mode:inspire-courage",
    label: "Inspire Courage",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: ["inspire_courage", "bardic_performance_inspire_courage", "self:mode:inspire-courage"],
    featureTag: "inspire_courage",
    mutuallyExclusiveWith: [
      "self:mode:inspire-competence",
      "self:mode:inspire-greatness",
      "self:mode:inspire-heroics",
      "self:mode:dirge-of-doom",
      "self:mode:inspired-rage",
    ],
  },
  {
    option: "self:mode:inspire-competence",
    label: "Inspire Competence",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: ["inspire_competence", "bardic_performance_inspire_competence", "self:mode:inspire-competence"],
    featureTag: "inspire_competence",
    mutuallyExclusiveWith: [
      "self:mode:inspire-courage",
      "self:mode:inspire-greatness",
      "self:mode:inspire-heroics",
      "self:mode:dirge-of-doom",
      "self:mode:inspired-rage",
    ],
  },
  {
    option: "self:mode:inspire-greatness",
    label: "Inspire Greatness",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "move",
    rulesetScope: "always",
    matchKeys: ["inspire_greatness", "bardic_performance_inspire_greatness", "self:mode:inspire-greatness"],
    featureTag: "inspire_greatness",
    mutuallyExclusiveWith: [
      "self:mode:inspire-courage",
      "self:mode:inspire-competence",
      "self:mode:inspire-heroics",
      "self:mode:dirge-of-doom",
      "self:mode:inspired-rage",
    ],
  },
  {
    option: "self:mode:inspire-heroics",
    label: "Inspire Heroics",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "swift",
    rulesetScope: "always",
    matchKeys: ["inspire_heroics", "bardic_performance_inspire_heroics", "self:mode:inspire-heroics"],
    featureTag: "inspire_heroics",
    mutuallyExclusiveWith: [
      "self:mode:inspire-courage",
      "self:mode:inspire-competence",
      "self:mode:inspire-greatness",
      "self:mode:dirge-of-doom",
      "self:mode:inspired-rage",
    ],
  },
  {
    option: "self:mode:dirge-of-doom",
    label: "Dirge of Doom",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "move",
    rulesetScope: "always",
    matchKeys: ["dirge_of_doom", "bardic_performance_dirge_of_doom", "self:mode:dirge-of-doom"],
    featureTag: "dirge_of_doom",
    mutuallyExclusiveWith: [
      "self:mode:inspire-courage",
      "self:mode:inspire-competence",
      "self:mode:inspire-greatness",
      "self:mode:inspire-heroics",
      "self:mode:inspired-rage",
    ],
  },
  {
    option: "self:mode:inspired-rage",
    label: "Inspired Rage",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: ["inspired_rage", "raging_song", "class_feature:skald:inspired_rage", "self:mode:inspired-rage"],
    featureTag: "inspired_rage",
    mutuallyExclusiveWith: [
      "self:mode:inspire-courage",
      "self:mode:inspire-competence",
      "self:mode:inspire-greatness",
      "self:mode:inspire-heroics",
      "self:mode:dirge-of-doom",
    ],
  },
  {
    option: "self:mode:banner",
    label: "Banner",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "passive",
    rulesetScope: "always",
    matchKeys: ["banner", "cavalier_banner", "samurai_banner", "self:mode:banner"],
    featureTag: "banner",
  },
  {
    option: "self:mode:flagbearer",
    label: "Flagbearer",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "passive",
    rulesetScope: "always",
    matchKeys: ["flagbearer", "feat:flagbearer", "self:mode:flagbearer"],
    featureTag: "flagbearer",
  },
  {
    option: "self:mode:aura-of-justice",
    label: "Aura of Justice",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: ["aura_of_justice", "class_feature:paladin:aura_of_justice", "self:mode:aura-of-justice"],
    featureTag: "aura_of_justice",
  },
  {
    option: "self:ability:destructive-aura",
    label: "Destructive Aura",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: ["destructive_aura", "self:ability:destructive-aura"],
    featureTag: "destructive_aura",
  },
  {
    option: "self:ability:deflection-aura",
    label: "Deflection Aura",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: ["deflection_aura", "self:ability:deflection-aura"],
    featureTag: "deflection_aura",
  },
  {
    option: "self:ability:aura-of-protection-domain-power",
    label: "Aura of Protection",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: [
      "aura_of_protection",
      "aura_of_protection_domain_power",
      "aura_of_protection_blessing",
      "self:ability:aura-of-protection-domain-power",
      "self:ability:aura-of-protection-blessing",
    ],
    featureTag: "aura_of_protection",
  },
  {
    option: "self:ability:aura-of-heroism",
    label: "Aura of Heroism",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "swift",
    rulesetScope: "always",
    matchKeys: ["aura_of_heroism", "self:ability:aura-of-heroism"],
    featureTag: "aura_of_heroism",
  },
  {
    option: "self:ability:aura-of-menace",
    label: "Aura of Menace",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: ["aura_of_menace", "self:ability:aura-of-menace"],
    featureTag: "aura_of_menace",
  },
  {
    option: "self:ability:protective-ward",
    label: "Protective Ward",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: ["protective_ward", "self:ability:protective-ward"],
    featureTag: "protective_ward",
  },
  {
    option: "self:mode:sacred-weapon",
    label: "Sacred Weapon",
    group: "class-modes",
    category: "class-mode",
    domain: "attack",
    actionCost: "swift",
    rulesetScope: "always",
    matchKeys: ["sacred_weapon", "class_feature:warpriest:sacred_weapon", "self:mode:sacred-weapon"],
    featureTag: "sacred_weapon",
  },
  {
    option: "self:mode:favored-enemy",
    label: "Favored Enemy",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "passive",
    rulesetScope: "always",
    matchKeys: ["favored_enemy", "class_feature:ranger:favored_enemy", "self:mode:favored-enemy"],
    featureTag: "favored_enemy",
  },
  {
    option: "self:mode:quarry",
    label: "Quarry",
    group: "class-modes",
    category: "class-mode",
    domain: "attack",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: ["quarry", "improved_quarry", "class_feature:ranger:quarry", "class_feature:slayer:quarry", "self:mode:quarry"],
    featureTag: "quarry",
  },
  {
    option: "self:mode:debilitating-injury",
    label: "Debilitating Injury",
    group: "class-modes",
    category: "class-mode",
    domain: "attack",
    actionCost: "free",
    rulesetScope: "always",
    matchKeys: ["debilitating_injury", "class_feature:unchained_rogue:debilitating_injury", "self:mode:debilitating-injury"],
    featureTag: "debilitating_injury",
  },
  {
    option: "self:mode:spellstrike",
    label: "Spellstrike",
    group: "class-modes",
    category: "melee-stance",
    domain: "attack",
    actionCost: "free",
    rulesetScope: "always",
    matchKeys: ["spellstrike", "class_feature:magus:spellstrike", "self:mode:spellstrike"],
    featureTag: "spellstrike",
  },
  {
    option: "self:mode:inquisitor-bane",
    label: "Bane",
    group: "class-modes",
    category: "class-mode",
    domain: "attack",
    actionCost: "swift",
    rulesetScope: "always",
    matchKeys: ["bane", "inquisitor_bane", "self:mode:inquisitor-bane"],
    featureTag: "bane",
  },
  {
    option: "self:mode:judgment",
    label: "Judgment",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "swift",
    rulesetScope: "always",
    matchKeys: ["judgment", "class_feature:inquisitor:judgment", "self:mode:judgment"],
    featureTag: "judgment",
  },
  {
    option: "self:mode:challenge",
    label: "Challenge",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "swift",
    rulesetScope: "always",
    matchKeys: ["challenge", "class_feature:cavalier:challenge", "self:mode:challenge"],
    featureTag: "challenge",
  },
  {
    option: "self:mode:arcane-pool",
    label: "Arcane Pool",
    group: "class-modes",
    category: "class-mode",
    domain: "attack",
    actionCost: "swift",
    rulesetScope: "always",
    matchKeys: ["arcane_pool", "class_feature:magus:arcane_pool", "self:mode:arcane-pool"],
    featureTag: "arcane_pool",
  },
  {
    option: "self:mode:mutagen",
    label: "Mutagen",
    group: "class-modes",
    category: "class-mode",
    domain: "all",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: ["mutagen", "class_feature:alchemist:mutagen", "self:mode:mutagen"],
    featureTag: "mutagen",
  },
  {
    option: "self:mode:sneak-attack",
    label: "Sneak Attack",
    group: "class-modes",
    category: "class-mode",
    domain: "damage",
    actionCost: "passive",
    rulesetScope: "always",
    matchKeys: ["sneak_attack", "self:mode:sneak-attack"],
    featureTag: "sneak_attack",
  },
  {
    option: "self:buff:haste",
    label: "Haste",
    group: "class-modes",
    category: "buff-toggle",
    domain: "all",
    actionCost: "passive",
    rulesetScope: "always",
    matchKeys: ["buff_haste", "boots_of_speed", "self:buff:haste"],
  },
]);

const UNIVERSAL_SITUATIONAL_TOGGLES: readonly CanonicalToggleDescriptor[] = Object.freeze([
  {
    option: "attack:flanking",
    label: "Flanking",
    group: "tactical-situation",
    category: "situational",
    domain: "melee-attack",
    actionCost: "passive",
    rulesetScope: "always",
    matchKeys: ["flanking", "attack:flanking"],
    isUniversal: true,
  },
  {
    option: "self:mode:charge",
    label: "Charge",
    group: "tactical-situation",
    category: "situational",
    domain: "all",
    actionCost: "standard",
    rulesetScope: "always",
    matchKeys: ["charge", "self:mode:charge"],
    isUniversal: true,
  },
  {
    option: "self:condition:cover",
    label: "Cover",
    group: "tactical-situation",
    category: "situational",
    domain: "ac",
    actionCost: "passive",
    rulesetScope: "always",
    matchKeys: ["cover", "self:condition:cover"],
    isUniversal: true,
  },
]);

/** Martial & combat-chassis classes that receive EitR universal combat stances at BAB >= 1. */
const MARTIAL_CHASSIS_CLASSES: ReadonlySet<string> = new Set<string>([
  "antipaladin",
  "barbarian",
  "bloodrager",
  "brawler",
  "cavalier",
  "fighter",
  "gunslinger",
  "hunter",
  "inquisitor",
  "magus",
  "monk",
  "ninja",
  "paladin",
  "ranger",
  "rogue",
  "samurai",
  "shifter",
  "skald",
  "slayer",
  "swashbuckler",
  "unchained_barbarian",
  "unchained_monk",
  "unchained_rogue",
  "vigilante",
  "warpriest",
]);

const DESCRIPTOR_BY_OPTION = new Map<string, CanonicalToggleDescriptor>();
const DESCRIPTOR_BY_MATCH_KEY = new Map<string, CanonicalToggleDescriptor>();

for (const desc of [...CANONICAL_OWNED_TOGGLES, ...UNIVERSAL_SITUATIONAL_TOGGLES]) {
  DESCRIPTOR_BY_OPTION.set(desc.option, desc);
  for (const key of desc.matchKeys) {
    DESCRIPTOR_BY_MATCH_KEY.set(key, desc);
  }
}

const EITR_SWAP_TARGET_BY_1PP_OPTION: Readonly<Record<string, string>> = Object.freeze({
  "self:mode:power-attack": "self:mode:risky-strike",
  "self:mode:deadly-aim": "self:mode:risky-strike",
  "self:mode:piranha-strike": "self:mode:risky-strike",
  "self:mode:combat-expertise": "self:mode:defensive-stance",
});

const EITR_BRIDGED_OPTIONS_BY_TARGET: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "self:mode:risky-strike": [
    "self:mode:power-attack",
    "self:mode:deadly-aim",
    "self:mode:piranha-strike",
  ],
  "self:mode:defensive-stance": ["self:mode:combat-expertise"],
});

const GROUP_SORT_ORDER: Readonly<Record<RollOptionToggleGroup, number>> = Object.freeze({
  "stances-and-feats": 0,
  "class-modes": 1,
  "tactical-situation": 2,
});

const UNIVERSAL_ORDER: Readonly<Record<string, number>> = Object.freeze({
  "attack:flanking": 0,
  "self:mode:charge": 1,
  "self:condition:cover": 2,
});

interface Stage4BaselineOffsets {
  readonly acNormal: number;
  readonly acTouch: number;
  readonly acFlatFooted: number;
  readonly cmdTotal: number;
  readonly cmdFlatFooted: number;
  readonly cmb: number;
  readonly fort: number;
  readonly ref: number;
  readonly will: number;
  readonly init: number;
  readonly meleeAttack: number;
  readonly rangedAttack: number;
  readonly meleeDamage: number;
  readonly rangedDamage: number;
}

const STAGE4_BASELINE_CACHE = new WeakMap<PipelineStage3State, Stage4BaselineOffsets>();

function normalizeLookupKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9:_-]+/g, "_")
    .replace(/-/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function getItemId(item: OwnedStanceItem): string | null {
  return item.id ?? item._id ?? null;
}

function isItemEnabled(item: OwnedStanceItem): boolean {
  if (item.enabled === false) return false;
  if (item.system?.disabled === true) return false;
  if (item.type === "buff" && item.system?.active === false) return false;
  return true;
}

function getItemRules(item: OwnedStanceItem): readonly PF1RuleElementSource[] {
  if (item.rules && item.rules.length > 0) return item.rules;
  if (item.system?.rules && item.system.rules.length > 0) return item.system.rules;
  return [];
}

function getItemTag(item: OwnedStanceItem): string | null {
  return item.tag ?? item.system?.tag ?? null;
}

function getActorStateParts(
  preparedActor: PreparedActorState | PipelineStage4State,
): PreparedActorState {
  if ("stage4" in preparedActor) {
    return preparedActor;
  }
  return {
    stage1: preparedActor._stage1,
    stage2: preparedActor._stage2,
    stage3: preparedActor._stage3,
    stage4: preparedActor,
  };
}

function getActorBab(stage1: PipelineStage1State, stage4: PipelineStage4State): number {
  const fromCtx = stage4.rollContext.values.get("actor:bab");
  if (typeof fromCtx === "number" && Number.isFinite(fromCtx)) {
    return fromCtx;
  }
  return stage1._inputSnapshot.bab;
}

function getReplacedFeatureTags(stage1: PipelineStage1State): ReadonlySet<string> {
  const activeSet = new Set<string>(
    stage1.activeClassFeatures.map((f) => normalizeLookupKey(f.featureTag)),
  );
  const replaced = new Set<string>();
  for (let i = 0; i < stage1.activeRules.length; i += 1) {
    const rule = stage1.activeRules[i]!;
    if (rule.key !== "ArchetypeReplace") continue;
    const arch = rule as ArchetypeReplaceRule;
    for (let r = 0; r < arch.replaces.length; r += 1) {
      const featTag = normalizeLookupKey(arch.replaces[r]!.featureTag);
      if (!activeSet.has(featTag)) {
        replaced.add(featTag);
      }
    }
  }
  return replaced;
}

function getNormalizedStage1ClassLevel(
  stage1: PipelineStage1State,
  context: RollContext,
  canonicalClassTag: string,
): number {
  const target = normalizeClassTag(canonicalClassTag);
  let total = 0;
  for (const [clsTag, lvl] of Object.entries(stage1._inputSnapshot.classes)) {
    if (normalizeClassTag(clsTag) === target) {
      total += Math.max(0, Math.floor(Number(lvl) || 0));
    }
  }
  if (total > 0) return total;
  const fromCtx = Number(context.values.get(`class:${target}:level`) ?? 0);
  return Number.isFinite(fromCtx) && fromCtx > 0 ? Math.floor(fromCtx) : 0;
}

function isMartialChassisForEitr(
  stage1: PipelineStage1State,
  ownedItems: readonly OwnedStanceItem[],
): boolean {
  const classes = stage1._inputSnapshot.classes;
  for (const [clsTag, lvl] of Object.entries(classes)) {
    if (lvl > 0 && MARTIAL_CHASSIS_CLASSES.has(normalizeClassTag(clsTag))) {
      return true;
    }
  }
  for (let i = 0; i < ownedItems.length; i += 1) {
    const item = ownedItems[i]!;
    if (!isItemEnabled(item)) continue;
    if (item.type === "weapon" && item.system?.equipped !== false) {
      return true;
    }
  }
  return false;
}

function buildEffectiveContext(
  stage4: PipelineStage4State,
  rulesetVariant: RulesetVariant,
  activeToggles?: Readonly<Record<string, boolean | string>>,
): RollContext {
  const options = new Set<string>(stage4.rollContext.options);
  options.delete("self:ruleset:paizo_1pp");
  options.delete("self:ruleset:paizo-1pp");
  options.delete("self:ruleset:eitr_2021");
  options.delete("self:ruleset:eitr-2021");
  options.add(`self:ruleset:${rulesetVariant}`);
  options.add(
    rulesetVariant === "eitr_2021" ? "self:ruleset:eitr-2021" : "self:ruleset:paizo-1pp",
  );

  if (activeToggles) {
    for (const [key, val] of Object.entries(activeToggles)) {
      if (val === false) {
        options.delete(key);
        for (const existing of options) {
          if (existing.startsWith(`${key}:`)) {
            options.delete(existing);
          }
        }
      } else if (val === true) {
        options.add(key);
      } else if (typeof val === "string" && val.length > 0) {
        options.add(key);
        options.add(`${key}:${val}`);
      }
    }
  }

  return {
    options,
    values: stage4.rollContext.values,
  };
}

function inferToggleMetadataFromOption(
  rule: RollOptionRule,
  item: OwnedStanceItem | null,
): {
  group: RollOptionToggleGroup;
  category: RollOptionToggleCategory;
  label: string;
  isUniversal: boolean;
} {
  const canonical = DESCRIPTOR_BY_OPTION.get(rule.option);
  if (canonical) {
    return {
      group: canonical.group,
      category: canonical.category,
      label: rule.label?.trim() || canonical.label,
      isUniversal: canonical.isUniversal === true,
    };
  }

  const label = rule.label?.trim() || item?.name?.trim() || formatOptionAsLabel(rule.option);
  const itemSubType = normalizeLookupKey(item?.system?.subType ?? "");
  const itemType = normalizeLookupKey(item?.type ?? "");

  if (rule.domain === "spellcasting" || rule.option.includes("spell")) {
    return {
      group: "stances-and-feats",
      category: "caster-mode",
      label,
      isUniversal: false,
    };
  }
  if (itemType === "buff" || rule.option.startsWith("self:buff:")) {
    return {
      group: "class-modes",
      category: "buff-toggle",
      label,
      isUniversal: false,
    };
  }
  if (itemSubType === "classfeat" || itemSubType === "class_feature" || rule.option.startsWith("self:class:")) {
    return {
      group: "class-modes",
      category: "class-mode",
      label,
      isUniversal: false,
    };
  }
  if (rule.domain === "ranged-attack" || rule.domain === "ranged-damage") {
    return {
      group: "stances-and-feats",
      category: "ranged-stance",
      label,
      isUniversal: false,
    };
  }
  if (
    rule.domain === "melee-attack"
    || rule.domain === "melee-damage"
    || rule.domain === "attack"
    || rule.domain === "damage"
  ) {
    return {
      group: "stances-and-feats",
      category: "melee-stance",
      label,
      isUniversal: false,
    };
  }
  return {
    group: "class-modes",
    category: "class-mode",
    label,
    isUniversal: false,
  };
}

function formatOptionAsLabel(option: string): string {
  const tail = option.split(":").pop() ?? option;
  return tail
    .split(/[-_]+/)
    .filter((part) => part.length > 0)
    .map((part) => `${part[0]!.toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function resolveCanonicalDescriptorForItem(item: OwnedStanceItem): CanonicalToggleDescriptor | null {
  const candidates: string[] = [];
  const tag = getItemTag(item);
  if (tag) {
    candidates.push(tag, normalizeLookupKey(tag));
  }
  if (item.name) {
    const rawName = String(item.name);
    const normName = normalizeLookupKey(rawName);
    candidates.push(normName);
    // Strip trailing parenthetical qualifiers such as "Arcane Pool (9/day)", "Mutagen (120 min)", "Smite Evil (4/day)"
    const baseName = rawName.replace(/\s*\([^)]*\)\s*$/, "").trim();
    if (baseName && baseName !== rawName) {
      candidates.push(normalizeLookupKey(baseName));
    }
    if (item.type === "buff" && (normName === "haste" || normalizeLookupKey(baseName) === "haste")) {
      candidates.push("buff_haste");
    }
  }
  for (let i = 0; i < candidates.length; i += 1) {
    const key = candidates[i]!;
    const hit = DESCRIPTOR_BY_MATCH_KEY.get(key);
    if (hit) {
      return hit;
    }
  }
  return null;
}

function extractSelectedSuboption(
  option: string,
  suboptions: RollOptionRule["suboptions"],
  activeOptions: ReadonlySet<string>,
  activeToggles?: Readonly<Record<string, boolean | string>>,
): string | null {
  const overrideVal = activeToggles?.[option];
  if (typeof overrideVal === "string" && overrideVal.length > 0) {
    return overrideVal;
  }
  if (!suboptions || suboptions.length === 0) {
    return null;
  }
  for (let i = 0; i < suboptions.length; i += 1) {
    const sub = suboptions[i]!;
    if (activeOptions.has(`${option}:${sub.value}`)) {
      return sub.value;
    }
  }
  return null;
}

function dedupeStrings(values: readonly string[]): readonly string[] {
  if (values.length <= 1) return values;
  return [...new Set(values)];
}

function predicateMentionsOption(
  predicates: readonly PredicateStatement[] | undefined,
  optionId: string,
): boolean {
  if (!predicates || predicates.length === 0) return false;
  for (let i = 0; i < predicates.length; i += 1) {
    const stmt = predicates[i]!;
    if (typeof stmt === "string") {
      if (stmt === optionId || stmt.startsWith(`${optionId}:`)) return true;
      continue;
    }
    if ("and" in stmt && predicateMentionsOption(stmt.and, optionId)) return true;
    if ("or" in stmt && predicateMentionsOption(stmt.or, optionId)) return true;
    if ("nor" in stmt && predicateMentionsOption(stmt.nor, optionId)) return true;
    if ("not" in stmt && predicateMentionsOption([stmt.not], optionId)) return true;
  }
  return false;
}

function actorHasPredicatedRuleForOption(
  stage3: PipelineStage3State,
  optionId: string,
): boolean {
  for (let i = 0; i < stage3._predicatedOrDeferredFlatRules.length; i += 1) {
    const fm: FlatModifierRule = stage3._predicatedOrDeferredFlatRules[i]!.rule;
    if (predicateMentionsOption(fm.predicate, optionId)) {
      return true;
    }
  }
  return false;
}

function collectMutuallyExclusiveTargets(
  stage1: PipelineStage1State,
  optionId: string,
): Set<string> {
  const conflicts = new Set<string>();

  const canonical = DESCRIPTOR_BY_OPTION.get(optionId);
  if (canonical?.mutuallyExclusiveWith) {
    for (const target of canonical.mutuallyExclusiveWith) {
      conflicts.add(target);
    }
  }
  for (const desc of DESCRIPTOR_BY_OPTION.values()) {
    if (desc.mutuallyExclusiveWith?.includes(optionId)) {
      conflicts.add(desc.option);
    }
  }

  for (let i = 0; i < stage1.activeRules.length; i += 1) {
    const rule = stage1.activeRules[i]!;
    if (rule.key !== "RollOption") continue;
    const ro = rule as RollOptionRule;
    if (ro.option === optionId && ro.mutuallyExclusiveWith) {
      for (const target of ro.mutuallyExclusiveWith) {
        conflicts.add(target);
      }
    } else if (ro.mutuallyExclusiveWith?.includes(optionId)) {
      conflicts.add(ro.option);
    }
  }

  conflicts.delete(optionId);
  return conflicts;
}

function getOrCaptureStage4Baseline(
  stage3: PipelineStage3State,
  stage4: PipelineStage4State,
): Stage4BaselineOffsets {
  const cached = STAGE4_BASELINE_CACHE.get(stage3);
  if (cached) {
    return cached;
  }
  const d = stage4.derived;
  const t = stage3.totals;
  const baseline: Stage4BaselineOffsets = Object.freeze({
    acNormal: d.ac.normal - (t.get("ac-normal") ?? 0),
    acTouch: d.ac.touch - (t.get("ac-touch") ?? 0),
    acFlatFooted: d.ac.flatFooted - (t.get("ac-ff") ?? 0),
    cmdTotal: d.cmd.total - (t.get("cmd") ?? 0),
    cmdFlatFooted: d.cmd.flatFooted - (t.get("cmd-ff") ?? 0),
    cmb: d.cmb - (t.get("cmb") ?? 0),
    fort: d.saves.fort - (t.get("fort") ?? 0),
    ref: d.saves.ref - (t.get("ref") ?? 0),
    will: d.saves.will - (t.get("will") ?? 0),
    init: d.init - (t.get("init") ?? 0),
    meleeAttack: d.attack.melee - (t.get("melee-attack") ?? 0),
    rangedAttack: d.attack.ranged - (t.get("ranged-attack") ?? 0),
    meleeDamage: d.damage.melee - (t.get("melee-damage") ?? 0),
    rangedDamage: d.damage.ranged - (t.get("ranged-damage") ?? 0),
  });
  STAGE4_BASELINE_CACHE.set(stage3, baseline);
  return baseline;
}

/**
 * Builds the character-scoped list of RollOption toggle views for the stance bar.
 *
 * Strictly enforces Progressive Disclosure:
 * - Only features, feats, buffs, and toggleable RollOption rules owned by this
 *   character are included on the primary stance strip.
 * - Automatically swaps Paizo 1PP stances (`Power Attack`, `Deadly Aim`,
 *   `Piranha Strike`, `Combat Expertise`) to EitR 2021 options (`Risky Strike`,
 *   `Defensive Stance`) when `rulesetVariant === "eitr_2021"`.
 * - Universal situational combat states (`Flanking`, `Charge`, `Cover`) stay
 *   collapsed in the situational menu unless currently toggled active.
 */
export function buildCharacterScopedToggles(
  preparedActor: PreparedActorState | PipelineStage4State,
  ownedItems: readonly OwnedStanceItem[],
  rulesetVariant?: RulesetVariant,
  options: BuildCharacterScopedTogglesOptions = {},
): readonly RollOptionToggleView[] {
  const actor = getActorStateParts(preparedActor);
  const { stage1, stage4 } = actor;
  const effectiveVariant: RulesetVariant = rulesetVariant ?? stage1.rulesetVariant;
  const context = buildEffectiveContext(stage4, effectiveVariant, options.activeToggles);
  const bab = getActorBab(stage1, stage4);
  const replacedFeatureTags = getReplacedFeatureTags(stage1);
  const includeUniversal = options.includeUniversalSituational !== false;

  interface MutableCandidate {
    option: string;
    label: string;
    group: RollOptionToggleGroup;
    category: RollOptionToggleCategory;
    domain: string;
    actionCost: NonNullable<RollOptionRule["actionCost"]>;
    sourceItemId: string | null;
    sourceItemName: string | null;
    isUniversal: boolean;
    mutuallyExclusiveWith: string[];
    suboptions: RollOptionSuboptionView[];
    selectedSuboption: string | null;
    bridgedOptions: string[];
    resourceCost?: RollOptionRule["resourceCost"];
  }

  const byOption = new Map<string, MutableCandidate>();

  const registerDescriptor = (
    desc: CanonicalToggleDescriptor,
    sourceItemId: string | null,
    sourceItemName: string | null,
    bridgedFromOption?: string,
  ): void => {
    if (desc.minBab !== undefined && bab < desc.minBab) {
      return;
    }
    const existing = byOption.get(desc.option);
    if (existing) {
      if (bridgedFromOption && !existing.bridgedOptions.includes(bridgedFromOption)) {
        existing.bridgedOptions.push(bridgedFromOption);
      }
      if (!existing.sourceItemId && sourceItemId) {
        existing.sourceItemId = sourceItemId;
        existing.sourceItemName = sourceItemName;
      }
      return;
    }
    const bridged: string[] = [];
    if (bridgedFromOption) {
      bridged.push(bridgedFromOption);
    } else if (desc.replacesOptions && effectiveVariant === "eitr_2021") {
      for (const replacedOpt of desc.replacesOptions) {
        bridged.push(replacedOpt);
      }
    }
    byOption.set(desc.option, {
      option: desc.option,
      label: desc.label,
      group: desc.group,
      category: desc.category,
      domain: desc.domain,
      actionCost: desc.actionCost,
      sourceItemId,
      sourceItemName,
      isUniversal: desc.isUniversal === true,
      mutuallyExclusiveWith: [...(desc.mutuallyExclusiveWith ?? [])],
      suboptions: [],
      selectedSuboption: null,
      bridgedOptions: bridged,
    });
  };

  const registerRuleOption = (
    rule: RollOptionRule,
    item: OwnedStanceItem | null,
  ): void => {
    if (rule.ignored) return;
    if (rule.toggleable !== true) return;
    const placement = rule.placement ?? "combat-dock";
    if (placement === "hidden" || placement === "roll-dialog") return;

    const itemId = item ? getItemId(item) : null;
    const itemName = item?.name ?? null;

    // Under EitR 2021, automatically swap owned 1PP feat stances to EitR options.
    if (effectiveVariant === "eitr_2021") {
      const eitrTargetOption = EITR_SWAP_TARGET_BY_1PP_OPTION[rule.option];
      if (eitrTargetOption) {
        const eitrDesc = DESCRIPTOR_BY_OPTION.get(eitrTargetOption);
        if (eitrDesc) {
          registerDescriptor(eitrDesc, itemId, itemName, rule.option);
        }
        return;
      }
    }

    if (!matchesRulesetScope(rule.rulesetScope, effectiveVariant)) return;
    if (!evaluatePredicates(rule.predicate, context)) return;

    const canonical = DESCRIPTOR_BY_OPTION.get(rule.option);
    if (canonical?.featureTag && replacedFeatureTags.has(canonical.featureTag)) {
      return;
    }

    const meta = inferToggleMetadataFromOption(rule, item);
    const selectedSub = extractSelectedSuboption(
      rule.option,
      rule.suboptions,
      context.options,
      options.activeToggles,
    );
    const suboptions: RollOptionSuboptionView[] = [];
    if (rule.suboptions) {
      for (let s = 0; s < rule.suboptions.length; s += 1) {
        const sub = rule.suboptions[s]!;
        if (!evaluatePredicates(sub.predicate, context)) continue;
        suboptions.push({
          value: sub.value,
          label: sub.label,
          selected: selectedSub === sub.value,
        });
      }
    }

    const existing = byOption.get(rule.option);
    if (existing) {
      if (suboptions.length > 0 && existing.suboptions.length === 0) {
        existing.suboptions = suboptions;
        existing.selectedSuboption = selectedSub;
      }
      if (rule.mutuallyExclusiveWith) {
        for (const conflict of rule.mutuallyExclusiveWith) {
          if (!existing.mutuallyExclusiveWith.includes(conflict)) {
            existing.mutuallyExclusiveWith.push(conflict);
          }
        }
      }
      if (rule.resourceCost && !existing.resourceCost) {
        existing.resourceCost = rule.resourceCost;
      }
      return;
    }

    const bridged = effectiveVariant === "eitr_2021"
      ? [...(EITR_BRIDGED_OPTIONS_BY_TARGET[rule.option] ?? [])]
      : [];

    byOption.set(rule.option, {
      option: rule.option,
      label: meta.label,
      group: meta.group,
      category: meta.category,
      domain: rule.domain,
      actionCost: rule.actionCost ?? "free",
      sourceItemId: itemId,
      sourceItemName: itemName,
      isUniversal: meta.isUniversal,
      mutuallyExclusiveWith: [
        ...(canonical?.mutuallyExclusiveWith ?? []),
        ...(rule.mutuallyExclusiveWith ?? []),
      ],
      suboptions,
      selectedSuboption: selectedSub,
      bridgedOptions: bridged,
      ...(rule.resourceCost ? { resourceCost: rule.resourceCost } : {}),
    });
  };

  // 1. Inspect every enabled character-owned item (explicit RollOption REs + canonical descriptors).
  const ownedItemIds = new Set<string>();
  for (let i = 0; i < ownedItems.length; i += 1) {
    const item = ownedItems[i]!;
    if (!isItemEnabled(item)) continue;

    const itemId = getItemId(item);
    if (itemId) ownedItemIds.add(itemId);

    const itemRules = getItemRules(item);
    let itemDeclaredRollOption = false;
    for (let r = 0; r < itemRules.length; r += 1) {
      const rule = itemRules[r]!;
      if (rule.key !== "RollOption") continue;
      const ro = rule as RollOptionRule;
      if (ro.toggleable === true) {
        itemDeclaredRollOption = true;
        registerRuleOption(ro, item);
      }
    }

    // Fallback to canonical catalog only when the item did not already declare its own RollOption RE
    // (skip weapons so weapon names like "Bane Longsword" never synthesize class-feature toggles).
    if (!itemDeclaredRollOption && item.type !== "weapon") {
      const desc = resolveCanonicalDescriptorForItem(item);
      if (!desc) continue;
      if (desc.featureTag && replacedFeatureTags.has(desc.featureTag)) continue;

      if (effectiveVariant === "eitr_2021" && desc.eitrReplacementOption) {
        const eitrDesc = DESCRIPTOR_BY_OPTION.get(desc.eitrReplacementOption);
        if (eitrDesc) {
          registerDescriptor(eitrDesc, itemId, item.name, desc.option);
        }
        continue;
      }

      if (!matchesRulesetScope(desc.rulesetScope, effectiveVariant)) continue;
      registerDescriptor(desc, itemId, item.name);
    }
  }

  // 2. Include actor-owned Stage-1 RollOption rules (item-backed rules only if still in ownedItems).
  for (let i = 0; i < stage1._envelopes.length; i += 1) {
    const env = stage1._envelopes[i]!;
    if (env.rule.key !== "RollOption") continue;
    if (env.itemId !== null && !ownedItemIds.has(env.itemId)) {
      continue;
    }
    const syntheticItem: OwnedStanceItem | null = env.itemId !== null
      ? {
          id: env.itemId,
          name: env.itemName ?? env.itemId,
          ...(env.itemTag ? { tag: env.itemTag } : {}),
        }
      : null;
    registerRuleOption(env.rule as RollOptionRule, syntheticItem);
  }

  // 2B. Populate Magus Arcane Pool weapon picker suboptions when no custom rule supplied them.
  const arcanePoolCandidate = byOption.get("self:mode:arcane-pool");
  if (arcanePoolCandidate && arcanePoolCandidate.suboptions.length === 0) {
    const equippedWeapons = ownedItems.filter((item) => {
      if (item.type !== "weapon") return false;
      if (!isItemEnabled(item)) return false;
      if (item.system?.carried === false) return false;
      return Boolean(getItemId(item));
    });
    const weaponChoices: Array<{ value: string; label: string; isMelee: boolean }> = equippedWeapons.map((w) => {
      const sub = String(w.system?.weaponSubtype ?? w.system?.subType ?? "").toLowerCase();
      return {
        value: getItemId(w)!,
        label: String(w.name ?? getItemId(w)),
        isMelee: sub !== "ranged",
      };
    });
    weaponChoices.push({ value: "unarmed-strike", label: "Unarmed Strike", isMelee: true });

    const activeRaw = options.activeToggles?.["self:mode:arcane-pool"];
    const storedChoice = typeof activeRaw === "string" ? activeRaw.trim() : "";
    const hasStoredChoice = storedChoice.length > 0 && weaponChoices.some((c) => c.value === storedChoice);
    const defaultChoice = weaponChoices.find((c) => c.isMelee)?.value ?? weaponChoices[0]?.value ?? "unarmed-strike";
    const selectedWeaponId = hasStoredChoice ? storedChoice : defaultChoice;

    arcanePoolCandidate.selectedSuboption = selectedWeaponId;
    arcanePoolCandidate.suboptions = weaponChoices.map((c) => ({
      value: c.value,
      label: c.label,
      selected: c.value === selectedWeaponId,
    }));
  }

  // 2C. Populate Alchemist Mutagen STR/DEX/CON picker when no custom rule supplied suboptions.
  const mutagenCandidate = byOption.get("self:mode:mutagen");
  if (mutagenCandidate && mutagenCandidate.suboptions.length === 0) {
    const rawMutSub = typeof options.activeToggles?.["self:mode:mutagen"] === "string"
      ? options.activeToggles["self:mode:mutagen"].trim().toLowerCase()
      : "str";
    const selectedMut = rawMutSub === "dex" || rawMutSub === "con" ? rawMutSub : "str";
    mutagenCandidate.selectedSuboption = selectedMut;
    mutagenCandidate.suboptions = [
      { value: "str", label: "Strength (+4 Str, -2 Int, +2 NA)", selected: selectedMut === "str" },
      { value: "dex", label: "Dexterity (+4 Dex, -2 Wis, +2 NA)", selected: selectedMut === "dex" },
      { value: "con", label: "Constitution (+4 Con, -2 Cha, +2 NA)", selected: selectedMut === "con" },
    ];
  }

  // 2D. Populate Inquisitor Judgment all-9 suboptions & level-scaled multi-select cap (1/2/3).
  const inqLvl = getNormalizedStage1ClassLevel(stage1, context, "inquisitor");
  const judgmentCandidate = byOption.get("self:mode:judgment");
  if (judgmentCandidate && judgmentCandidate.suboptions.length === 0) {
    const rawJudgSub = typeof options.activeToggles?.["self:mode:judgment"] === "string"
      ? options.activeToggles["self:mode:judgment"].trim().toLowerCase()
      : "destruction";
    const selectedSet = new Set(rawJudgSub.split(",").map((s) => s.trim()).filter(Boolean));
    if (selectedSet.size === 0) selectedSet.add("destruction");
    const judgmentLabels: Record<string, string> = {
      destruction: "Destruction (+Damage)",
      healing: "Healing (Fast Healing)",
      justice: "Justice (+Attack)",
      piercing: "Piercing (+Concentration/SR)",
      protection: "Protection (+AC)",
      purity: "Purity (+Saves)",
      resiliency: "Resiliency (DR)",
      resistance: "Resistance (Energy)",
      smiting: "Smiting (DR Bypass)",
    };
    judgmentCandidate.selectedSuboption = Array.from(selectedSet)[0] ?? "destruction";
    judgmentCandidate.suboptions = ALL_INQUISITOR_JUDGMENTS.map((val) => ({
      value: val,
      label: judgmentLabels[val] ?? val,
      selected: selectedSet.has(val),
    }));
  }

  // 2E. Scale Bardic Performance / Skald Raging Song action costs & gate level-locked stances cleanly.
  const bardLvl = getNormalizedStage1ClassLevel(stage1, context, "bard");
  if (bardLvl > 0) {
    const perfAction = getBardicPerformanceActionCost(bardLvl);
    for (const perfOpt of ["self:mode:inspire-courage", "self:mode:inspire-competence", "self:mode:dirge-of-doom"] as const) {
      const cand = byOption.get(perfOpt);
      if (!cand) continue;
      if (perfOpt === "self:mode:dirge-of-doom" && bardLvl < 8) {
        byOption.delete(perfOpt);
        continue;
      }
      if (perfOpt === "self:mode:inspire-competence" && bardLvl < 3) {
        byOption.delete(perfOpt);
        continue;
      }
      cand.actionCost = perfAction;
    }
  }
  const skaldLvl = getNormalizedStage1ClassLevel(stage1, context, "skald");
  const inspiredRageCand = byOption.get("self:mode:inspired-rage");
  if (inspiredRageCand && skaldLvl > 0) {
    inspiredRageCand.actionCost = getBardicPerformanceActionCost(skaldLvl);
  }
  // Gate Brawler's Flurry to Brawler L2+ when no Monk levels are present (ACG p. 24).
  const brawlerLvl = getNormalizedStage1ClassLevel(stage1, context, "brawler");
  const chainedMonkLvl = getNormalizedStage1ClassLevel(stage1, context, "monk");
  const unchainedMonkLvl = getNormalizedStage1ClassLevel(stage1, context, "unchained_monk");
  const monkLvl = chainedMonkLvl + unchainedMonkLvl;
  const flurryCand = byOption.get("self:mode:flurry-of-blows");
  if (flurryCand && brawlerLvl > 0 && monkLvl === 0) {
    if (brawlerLvl < 2) {
      byOption.delete("self:mode:flurry-of-blows");
    } else {
      flurryCand.label = "Brawler's Flurry";
    }
  }
  // Gate Investigator Studied Combat to L4+ when class level is known (ACG p. 31).
  const invLvl = getNormalizedStage1ClassLevel(stage1, context, "investigator");
  if (invLvl > 0 && invLvl < 4) {
    byOption.delete("self:mode:studied-combat");
  }
  // Resolve additional class levels & variant flags for live stance tooltip copy.
  const chainedBarbLvl = getNormalizedStage1ClassLevel(stage1, context, "barbarian");
  const unchainedBarbLvl = getNormalizedStage1ClassLevel(stage1, context, "unchained_barbarian");
  const slayerLvl = getNormalizedStage1ClassLevel(stage1, context, "slayer");
  const rangerLvl = getNormalizedStage1ClassLevel(stage1, context, "ranger");
  let hasUnchainedRageItem = false;
  let hasBrawlerFlurryItem = false;
  let hasImprovedQuarryItem = false;
  for (let i = 0; i < ownedItems.length; i += 1) {
    const item = ownedItems[i]!;
    if (!isItemEnabled(item)) continue;
    const tagKey = normalizeLookupKey(getItemTag(item) ?? "");
    const baseNameKey = normalizeLookupKey(String(item.name ?? "").replace(/\s*\([^)]*\)\s*$/, ""));
    if (tagKey === "unchained_rage" || baseNameKey === "unchained_rage") {
      hasUnchainedRageItem = true;
    }
    if (
      tagKey === "brawler_s_flurry"
      || tagKey === "brawlers_flurry"
      || baseNameKey === "brawler_s_flurry"
      || baseNameKey === "brawlers_flurry"
    ) {
      hasBrawlerFlurryItem = true;
    }
    if (tagKey === "improved_quarry" || baseNameKey === "improved_quarry") {
      hasImprovedQuarryItem = true;
    }
  }
  if (!hasImprovedQuarryItem) {
    hasImprovedQuarryItem = stage1.activeClassFeatures.some(
      (f) => normalizeLookupKey(f.featureTag) === "improved_quarry",
    );
  }
  const isUnchainedBarbarian = (unchainedBarbLvl > 0 || hasUnchainedRageItem)
    ? true
    : (chainedBarbLvl > 0 ? false : undefined);
  const barbarianLevel = unchainedBarbLvl > 0
    ? unchainedBarbLvl
    : (chainedBarbLvl > 0 ? chainedBarbLvl : undefined);
  const isBrawlerFlurry = (brawlerLvl >= 2 && monkLvl === 0) || (hasBrawlerFlurryItem && monkLvl === 0)
    ? true
    : (monkLvl > 0 ? false : undefined);
  const isUnchainedMonk = unchainedMonkLvl > 0
    ? true
    : (chainedMonkLvl > 0 ? false : undefined);
  const resolvedMonkLevel = unchainedMonkLvl > 0
    ? unchainedMonkLvl
    : (chainedMonkLvl > 0 ? chainedMonkLvl : undefined);
  const hasImprovedQuarry = hasImprovedQuarryItem || rangerLvl >= 19 || slayerLvl >= 19
    ? true
    : (rangerLvl > 0 || slayerLvl > 0 ? false : undefined);
  // Populate Unchained Rogue Debilitating Injury modes (PU p. 21; L4+ unlock).
  const ucRogueLvl = getNormalizedStage1ClassLevel(stage1, context, "unchained_rogue");
  const debilCand = byOption.get("self:mode:debilitating-injury");
  if (debilCand) {
    if (ucRogueLvl > 0 && ucRogueLvl < 4) {
      byOption.delete("self:mode:debilitating-injury");
    } else if (debilCand.suboptions.length === 0) {
      const rawDebil = typeof options.activeToggles?.["self:mode:debilitating-injury"] === "string"
        ? options.activeToggles["self:mode:debilitating-injury"].trim().toLowerCase()
        : "bewildered";
      const selectedDebil = rawDebil === "disoriented" || rawDebil === "hampered" ? rawDebil : "bewildered";
      debilCand.selectedSuboption = selectedDebil;
      debilCand.suboptions = [
        { value: "bewildered", label: "Bewildered (-AC)", selected: selectedDebil === "bewildered" },
        { value: "disoriented", label: "Disoriented (-Attack)", selected: selectedDebil === "disoriented" },
        { value: "hampered", label: "Hampered (Half Speed / No 5-ft)", selected: selectedDebil === "hampered" },
      ];
    }
  }

  // 3. Under EitR 2021, grant universal Risky Strike & Defensive Stance ONLY to martial chassis
  //    with BAB >= 1 (never cluttering pure caster sheets like Wizard 12!).
  if (effectiveVariant === "eitr_2021" && bab >= 1 && isMartialChassisForEitr(stage1, ownedItems)) {
    const riskyStrike = DESCRIPTOR_BY_OPTION.get("self:mode:risky-strike");
    const defensiveStance = DESCRIPTOR_BY_OPTION.get("self:mode:defensive-stance");
    if (riskyStrike) registerDescriptor(riskyStrike, null, "Elephant in the Room (2021)");
    if (defensiveStance) registerDescriptor(defensiveStance, null, "Elephant in the Room (2021)");
  }

  // 4. Register universal situational combat states inside the compact situational menu
  //    (promoted to the top bar ONLY when actively toggled on).
  if (includeUniversal) {
    for (let i = 0; i < UNIVERSAL_SITUATIONAL_TOGGLES.length; i += 1) {
      const univ = UNIVERSAL_SITUATIONAL_TOGGLES[i]!;
      if (!byOption.has(univ.option)) {
        registerDescriptor(univ, null, null);
      }
    }
  }

  // 5. Resolve active state & mutual-exclusivity suppression against effective RollContext.
  const activeOptionSet = new Set<string>();
  for (const candidate of byOption.values()) {
    const isDirectlyActive = context.options.has(candidate.option);
    const isBridgedActive =
      effectiveVariant === "eitr_2021"
      && candidate.bridgedOptions.some((b) => context.options.has(b));
    if (isDirectlyActive || isBridgedActive) {
      activeOptionSet.add(candidate.option);
    }
  }

  const stage1SuppressedBy = new Map<string, string>();
  const stage1EntryByOption = new Map<string, EvaluatedRollOption>();
  for (let i = 0; i < stage1.rollOptions.length; i += 1) {
    const entry = stage1.rollOptions[i]!;
    if (!stage1EntryByOption.has(entry.option)) {
      stage1EntryByOption.set(entry.option, entry);
    }
    if (entry.suppressedBy) {
      stage1SuppressedBy.set(entry.option, entry.suppressedBy);
    }
  }

  const ruleResourceCostByOption = new Map<string, RollOptionRule["resourceCost"]>();
  for (let i = 0; i < stage1._envelopes.length; i += 1) {
    const env = stage1._envelopes[i]!;
    if (env.rule.key !== "RollOption") continue;
    const ro = env.rule as RollOptionRule;
    if (ro.resourceCost && !ruleResourceCostByOption.has(ro.option)) {
      ruleResourceCostByOption.set(ro.option, ro.resourceCost);
    }
  }

  const views: RollOptionToggleView[] = [];
  for (const candidate of byOption.values()) {
    let suppressedBy: string | null = stage1SuppressedBy.get(candidate.option) ?? null;

    // Check bidirectional mutual exclusivity against active toggles
    if (!suppressedBy) {
      for (const conflict of candidate.mutuallyExclusiveWith) {
        if (activeOptionSet.has(conflict) || context.options.has(conflict)) {
          suppressedBy = conflict;
          break;
        }
      }
    }
    if (!suppressedBy) {
      for (const other of byOption.values()) {
        if (other.option === candidate.option) continue;
        if (!activeOptionSet.has(other.option)) continue;
        if (other.mutuallyExclusiveWith.includes(candidate.option)) {
          suppressedBy = other.option;
          break;
        }
      }
    }

    const active = !suppressedBy && activeOptionSet.has(candidate.option);
    const showInTopBar = candidate.isUniversal ? active : true;
    const surface: RollOptionDockSurface = showInTopBar ? "top-bar" : "situational-menu";

    const stage1Entry = stage1EntryByOption.get(candidate.option);
    const ruleRc = candidate.resourceCost ?? ruleResourceCostByOption.get(candidate.option) ?? null;
    const resourceTransaction =
      stage1Entry?.resourceTransaction
      ?? (ruleRc ? normalizeResourcePoolTransaction(ruleRc) : getCanonicalStanceResourceTransaction(candidate.option));
    const maxActiveSuboptions = candidate.option === "self:mode:judgment"
      ? getMaxSimultaneousJudgments(inqLvl > 0 ? inqLvl : 1)
      : undefined;
    const suppressedByLabel = suppressedBy
      ? (byOption.get(suppressedBy)?.label ?? DESCRIPTOR_BY_OPTION.get(suppressedBy)?.label ?? formatOptionAsLabel(suppressedBy))
      : null;
    const tooltip = buildStanceTooltip({
      option: candidate.option,
      label: candidate.label,
      bab,
      actionCost: candidate.actionCost,
      suppressedBy,
      suppressedByLabel,
      resourceTransaction,
      maxActiveSuboptions,
      ...(isUnchainedBarbarian !== undefined ? { isUnchainedBarbarian } : {}),
      ...(barbarianLevel !== undefined ? { barbarianLevel } : {}),
      ...(isBrawlerFlurry !== undefined ? { isBrawlerFlurry } : {}),
      ...(isUnchainedMonk !== undefined ? { isUnchainedMonk } : {}),
      ...(resolvedMonkLevel !== undefined ? { monkLevel: resolvedMonkLevel } : {}),
      ...(brawlerLvl > 0 ? { brawlerLevel: brawlerLvl } : {}),
      ...(bardLvl > 0 ? { bardLevel: bardLvl } : {}),
      ...(skaldLvl > 0 ? { skaldLevel: skaldLvl } : {}),
      ...(slayerLvl > 0 ? { slayerLevel: slayerLvl } : {}),
      ...(invLvl > 0 ? { investigatorLevel: invLvl } : {}),
      ...(rangerLvl > 0 ? { rangerLevel: rangerLvl } : {}),
      ...(ucRogueLvl > 0 ? { unchainedRogueLevel: ucRogueLvl } : {}),
      ...(hasImprovedQuarry !== undefined ? { hasImprovedQuarry } : {}),
    });

    views.push(
      Object.freeze({
        option: candidate.option,
        label: candidate.label,
        group: candidate.group,
        category: candidate.category,
        domain: candidate.domain,
        active,
        surface,
        showInTopBar,
        isUniversal: candidate.isUniversal,
        sourceItemId: candidate.sourceItemId,
        sourceItemName: candidate.sourceItemName,
        actionCost: candidate.actionCost,
        mutuallyExclusiveWith: Object.freeze(dedupeStrings(candidate.mutuallyExclusiveWith)),
        suppressedBy,
        suboptions: Object.freeze(candidate.suboptions),
        selectedSuboption: candidate.selectedSuboption,
        ...(maxActiveSuboptions !== undefined ? { maxActiveSuboptions } : {}),
        ...(resourceTransaction ? { resourceTransaction } : {}),
        bridgedOptions: Object.freeze(dedupeStrings(candidate.bridgedOptions)),
        tooltipTitle: tooltip.title,
        tooltipDesc: tooltip.desc,
        tooltipMeta: tooltip.meta,
      }),
    );
  }

  views.sort((a, b) => {
    const groupDiff = GROUP_SORT_ORDER[a.group] - GROUP_SORT_ORDER[b.group];
    if (groupDiff !== 0) return groupDiff;
    if (a.group === "tactical-situation") {
      const aOrd = UNIVERSAL_ORDER[a.option] ?? 99;
      const bOrd = UNIVERSAL_ORDER[b.option] ?? 99;
      if (aOrd !== bOrd) return aOrd - bOrd;
    }
    return a.label.localeCompare(b.label);
  });

  return Object.freeze(views);
}

/**
 * Builds the Handlebars template view model for `roll-options-dock.hbs`.
 */
export function buildRollOptionsDockViewModel(
  preparedActor: PreparedActorState | PipelineStage4State,
  ownedItems: readonly OwnedStanceItem[],
  rulesetVariant?: RulesetVariant,
  options: BuildCharacterScopedTogglesOptions = {},
): RollOptionsDockViewModel {
  const actor = getActorStateParts(preparedActor);
  const effectiveVariant: RulesetVariant = rulesetVariant ?? actor.stage1.rulesetVariant;
  const allToggles = buildCharacterScopedToggles(actor, ownedItems, effectiveVariant, options);

  const topBarToggles: RollOptionToggleView[] = [];
  const situationalToggles: RollOptionToggleView[] = [];
  let activeSituationalCount = 0;

  for (let i = 0; i < allToggles.length; i += 1) {
    const toggle = allToggles[i]!;
    if (toggle.showInTopBar) {
      topBarToggles.push(toggle);
    }
    if (toggle.group === "tactical-situation") {
      situationalToggles.push(toggle);
      if (toggle.active) {
        activeSituationalCount += 1;
      }
    }
  }

  return Object.freeze({
    rulesetVariant: effectiveVariant,
    topBarToggles: Object.freeze(topBarToggles),
    situationalToggles: Object.freeze(situationalToggles),
    hasTopBarToggles: topBarToggles.length > 0,
    hasSituationalToggles: situationalToggles.length > 0,
    activeSituationalCount,
    situationalMenuOpen: options.situationalMenuOpen === true,
  });
}

/**
 * Applies a single RollOption toggle update in Stage 5 without mutating the input
 * `preparedActor` or re-running Stages 1–3.
 *
 * Enforces mutual exclusivity, bridges EitR 2021 option replacements when needed,
 * evaluates Stage 5 in <2 ms, and returns both the Stage 5 result and an updated
 * immutable `PreparedActorState`.
 */
export function applyToggleUpdate(
  preparedActor: PreparedActorState | PipelineStage4State,
  optionId: string,
  enabled: boolean,
  options: ApplyToggleUpdateOptions = {},
): ToggleUpdateResult {
  const actor = getActorStateParts(preparedActor);
  const { stage1, stage2, stage3, stage4 } = actor;
  const effectiveVariant: RulesetVariant = options.rulesetVariant ?? stage1.rulesetVariant;
  const domain = options.domain ?? "all";
  const multiSubs = enabled && options.suboptions && options.suboptions.length > 0
    ? options.suboptions.map((s) => String(s).trim()).filter(Boolean)
    : (enabled && options.suboption
        ? (options.suboption.includes(",")
            ? options.suboption.split(",").map((s) => s.trim()).filter(Boolean)
            : [options.suboption.trim()])
        : []);
  const suboption = multiSubs[0] ?? null;

  // Enforce ResourcePoolTransaction when live resourcePools are supplied and enabling a resource-backed mode.
  let resourceDelta: ToggleUpdateResult["resourceDelta"] = null;
  if (enabled && options.resourcePools) {
    const stage1Entry = stage1.rollOptions.find((e) => e.option === optionId);
    const ruleEnv = stage1._envelopes.find((e) => e.rule.key === "RollOption" && (e.rule as RollOptionRule).option === optionId);
    const ruleRc = ruleEnv ? (ruleEnv.rule as RollOptionRule).resourceCost : null;
    const tx = stage1Entry?.resourceTransaction
      ?? (ruleRc ? normalizeResourcePoolTransaction(ruleRc) : getCanonicalStanceResourceTransaction(optionId));
    if (tx) {
      const aliasTags = [tx.poolTag];
      if (tx.poolTag === "rage-rounds") aliasTags.push("rage");
      else if (tx.poolTag === "rage") aliasTags.push("rage-rounds");
      else if (tx.poolTag === "bloodrage-rounds") aliasTags.push("bloodrage");
      else if (tx.poolTag === "bloodrage") aliasTags.push("bloodrage-rounds");
      const matchedTag = aliasTags.find((tag) => options.resourcePools![tag] !== undefined);
      if (matchedTag !== undefined) {
        const res = evaluateResourcePoolTransaction({
          transaction: tx,
          phase: "activate",
          available: options.resourcePools[matchedTag]!,
        });
        if (res.blocked) {
          const noopStage5 = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(
            stage4,
            domain,
            options.extraPredicates,
          );
          return Object.freeze({
            option: optionId,
            enabled: false,
            selectedSuboption: null,
            activeOptions: stage4.rollContext.options,
            disabledConflicts: Object.freeze([]),
            preparedActor: Object.freeze({ stage1, stage2, stage3, stage4 }),
            stage5: noopStage5,
            blocked: true,
            blockedReason: res.message,
            resourceDelta: null,
          });
        }
        resourceDelta = Object.freeze({
          poolTag: matchedTag,
          debited: res.debited,
          remainingAfter: res.nextRemaining,
        });
      }
    }
  }

  const baseline = getOrCaptureStage4Baseline(stage3, stage4);
  const nextOptions = new Set<string>(stage4.rollContext.options);
  const disabledConflicts: string[] = [];

  // Determine any EitR bridged option keys (only bridge when the actor has no native EitR rule
  // for optionId, preventing double application).
  const bridgedKeys: string[] = [];
  if (effectiveVariant === "eitr_2021") {
    const candidates = EITR_BRIDGED_OPTIONS_BY_TARGET[optionId];
    if (candidates && !actorHasPredicatedRuleForOption(stage3, optionId)) {
      for (let i = 0; i < candidates.length; i += 1) {
        const legacyOpt = candidates[i]!;
        if (actorHasPredicatedRuleForOption(stage3, legacyOpt)) {
          bridgedKeys.push(legacyOpt);
        }
      }
    }
  }

  const clearOptionAndSuboptions = (targetOpt: string): void => {
    nextOptions.delete(targetOpt);
    const prefix = `${targetOpt}:`;
    for (const entry of nextOptions) {
      if (entry.startsWith(prefix)) {
        nextOptions.delete(entry);
      }
    }
  };

  if (enabled) {
    // Enforce mutual exclusivity by turning off conflicting options cleanly.
    const conflicts = collectMutuallyExclusiveTargets(stage1, optionId);
    for (const conflict of conflicts) {
      if (nextOptions.has(conflict)) {
        clearOptionAndSuboptions(conflict);
        disabledConflicts.push(conflict);
      }
    }

    clearOptionAndSuboptions(optionId);
    nextOptions.add(optionId);
    for (const sub of multiSubs) {
      nextOptions.add(`${optionId}:${sub}`);
    }
    for (let i = 0; i < bridgedKeys.length; i += 1) {
      nextOptions.add(bridgedKeys[i]!);
    }
  } else {
    clearOptionAndSuboptions(optionId);
    for (let i = 0; i < bridgedKeys.length; i += 1) {
      clearOptionAndSuboptions(bridgedKeys[i]!);
    }
    // Also remove any EitR bridged legacy options that were already active when disabling an EitR toggle.
    if (effectiveVariant === "eitr_2021") {
      const candidates = EITR_BRIDGED_OPTIONS_BY_TARGET[optionId];
      if (candidates) {
        for (let i = 0; i < candidates.length; i += 1) {
          clearOptionAndSuboptions(candidates[i]!);
        }
      }
    }
  }

  const nextRollContext: RollContext = Object.freeze({
    options: nextOptions,
    values: stage4.rollContext.values,
  });

  // Update lightweight Stage-1 rollOption metadata snapshot without mutating original Stage 1.
  const updatedRollOptions: EvaluatedRollOption[] = stage1.rollOptions.map((entry) => {
    if (entry.option === optionId) {
      return Object.freeze({
        ...entry,
        enabled,
        selectedSuboption: suboption,
        suppressedBy: null,
      });
    }
    if (disabledConflicts.includes(entry.option)) {
      return Object.freeze({
        ...entry,
        enabled: false,
        selectedSuboption: null,
        suppressedBy: optionId,
      });
    }
    if (!enabled && entry.suppressedBy === optionId) {
      return Object.freeze({
        ...entry,
        suppressedBy: null,
      });
    }
    return entry;
  });

  const updatedStage1: PipelineStage1State = Object.freeze({
    ...stage1,
    activeOptions: nextOptions,
    rollOptions: Object.freeze(updatedRollOptions),
  });

  // Evaluate Stage 5 over the immutable Stage-3 unconditional ledger + updated RollContext.
  const preEvalStage4: PipelineStage4State = Object.freeze({
    stage: 4 as const,
    rollContext: nextRollContext,
    derived: stage4.derived,
    _stage1: updatedStage1,
    _stage2: stage2,
    _stage3: stage3,
  });

  const stage5 = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(
    preEvalStage4,
    domain,
    options.extraPredicates,
  );

  // Reflect Stage-5 deltas cleanly into the returned immutable Stage-4 derived snapshot.
  const mods = stage5.modifiers;
  const reachMod = mods.get("reach") ?? 0;
  const prev = stage4.derived;

  const updatedDerived: DerivedActorTotals = Object.freeze({
    ...prev,
    ac: Object.freeze({
      ...prev.ac,
      normal: baseline.acNormal + (mods.get("ac-normal") ?? 0),
      touch: baseline.acTouch + (mods.get("ac-touch") ?? 0),
      flatFooted: baseline.acFlatFooted + (mods.get("ac-ff") ?? 0),
    }),
    cmd: Object.freeze({
      ...prev.cmd,
      total: baseline.cmdTotal + (mods.get("cmd") ?? 0),
      flatFooted: baseline.cmdFlatFooted + (mods.get("cmd-ff") ?? 0),
    }),
    cmb: baseline.cmb + (mods.get("cmb") ?? 0),
    saves: Object.freeze({
      fort: baseline.fort + (mods.get("fort") ?? 0),
      ref: baseline.ref + (mods.get("ref") ?? 0),
      will: baseline.will + (mods.get("will") ?? 0),
    }),
    init: baseline.init + (mods.get("init") ?? 0),
    reach: Object.freeze({
      ...prev.reach,
      modifier: reachMod,
      melee: Math.max(0, prev.reach.baseMelee + reachMod),
      reachWeapon: Math.max(0, prev.reach.baseReachWeapon + reachMod),
    }),
    attack: Object.freeze({
      melee: baseline.meleeAttack + (mods.get("melee-attack") ?? 0),
      ranged: baseline.rangedAttack + (mods.get("ranged-attack") ?? 0),
    }),
    damage: Object.freeze({
      melee: baseline.meleeDamage + (mods.get("melee-damage") ?? 0),
      ranged: baseline.rangedDamage + (mods.get("ranged-damage") ?? 0),
    }),
    damageDice: stage5.damageDice,
    criticalSpec: stage5.criticalSpec,
    diagnostics: Object.freeze({
      ...prev.diagnostics,
      shadowed: stage5.shadowed,
    }),
  });

  const updatedStage4: PipelineStage4State = Object.freeze({
    stage: 4 as const,
    rollContext: nextRollContext,
    derived: updatedDerived,
    _stage1: updatedStage1,
    _stage2: stage2,
    _stage3: stage3,
  });

  const updatedPreparedActor: PreparedActorState = Object.freeze({
    stage1: updatedStage1,
    stage2,
    stage3,
    stage4: updatedStage4,
  });

  return Object.freeze({
    option: optionId,
    enabled,
    selectedSuboption: suboption,
    activeOptions: nextOptions,
    disabledConflicts: Object.freeze(disabledConflicts),
    preparedActor: updatedPreparedActor,
    stage5,
    blocked: false,
    blockedReason: null,
    resourceDelta,
  });
}

/* -------------------------------------------------------------------------- */
/*  Rage / Bloodrage Entry Legality (Master Spec v2.5 L3.4)                   */
/* -------------------------------------------------------------------------- */

export interface RageImmunityProfile {
  /** Immune to the `fatigued` condition (e.g., Oracle Lame curse at 5th level; NOT Tireless Rage). */
  readonly fatigueImmune: boolean;
  /** Immune to the `exhausted` condition (separate from `fatigueImmune`; Lame curse L5 sets false). */
  readonly exhaustionImmune: boolean;
}

export interface RageEntryCheckInput {
  readonly targetActive: boolean;
  readonly fatigued: boolean;
  readonly exhausted: boolean;
  readonly fatigueImmune: boolean;
  readonly exhaustionImmune: boolean;
}

export interface RageEntryCheckResult {
  readonly legal: boolean;
  readonly reason: "ok" | "blocked-fatigued" | "blocked-exhausted";
  readonly message: string | null;
}

/**
 * Evaluates whether entering or exiting Rage / Bloodrage is RAW-legal given separate
 * `fatigueImmune` and `exhaustionImmune` flags (Tier4Systems.lean:273-282, Master Spec v2.5 L3.4):
 * - Exiting Rage (`targetActive === false`) is ALWAYS legal.
 * - Entering Rage while `exhausted` requires `exhaustionImmune === true`.
 * - Entering Rage while `fatigued` requires `fatigueImmune === true`.
 */
export function evaluateRageEntryLegality(input: RageEntryCheckInput): RageEntryCheckResult {
  if (!input.targetActive) {
    return Object.freeze({ legal: true, reason: "ok", message: null });
  }
  if (input.exhausted && !input.exhaustionImmune) {
    return Object.freeze({
      legal: false,
      reason: "blocked-exhausted",
      message: "Cannot enter Rage while Exhausted (requires Exhaustion immunity).",
    });
  }
  if (input.fatigued && !input.fatigueImmune) {
    return Object.freeze({
      legal: false,
      reason: "blocked-fatigued",
      message: "Cannot enter Rage while Fatigued (requires Fatigue immunity).",
    });
  }
  return Object.freeze({ legal: true, reason: "ok", message: null });
}

/**
 * Derives separate `fatigueImmune` and `exhaustionImmune` flags from an actor's traits/items
 * (Master Spec v2.5 L3.4: Oracle Lame curse at L5+ grants `fatigueImmune: true, exhaustionImmune: false`;
 * Barbarian Tireless Rage grants NEITHER — it only prevents fatigue after ending Rage).
 */
export function detectActorRageImmunities(actor: unknown): RageImmunityProfile {
  if (!actor || typeof actor !== "object") {
    return Object.freeze({ fatigueImmune: false, exhaustionImmune: false });
  }
  const rec = actor as {
    system?: {
      traits?: { ci?: { total?: Iterable<string>; standard?: Iterable<string>; custom?: Iterable<string>; value?: Iterable<string> } };
      details?: { level?: { value?: number } };
    };
    items?: Iterable<{ name?: string; type?: string; system?: { level?: number; tag?: string; disabled?: boolean } }>;
  };

  let fatigueImmune = false;
  let exhaustionImmune = false;

  const ciRaw = rec.system?.traits?.ci;
  const ciTokens = new Set<string>();
  const addCi = (src: unknown): void => {
    if (!src || typeof src === "string") return;
    if (typeof (src as Iterable<unknown>)[Symbol.iterator] === "function") {
      for (const t of src as Iterable<unknown>) {
        const s = String(t ?? "").trim().toLowerCase();
        if (s) ciTokens.add(s);
      }
    }
  };
  if (ciRaw) {
    addCi(ciRaw.total);
    addCi(ciRaw.standard);
    addCi(ciRaw.custom);
    addCi(ciRaw.value);
  }
  if (ciTokens.has("fatigue") || ciTokens.has("fatigued")) fatigueImmune = true;
  if (ciTokens.has("exhaustion") || ciTokens.has("exhausted")) exhaustionImmune = true;

  const items = rec.items ? Array.from(rec.items) : [];
  let oracleLevel = 0;
  let totalLevel = Number(rec.system?.details?.level?.value ?? 0) || 0;
  let hasLameCurse = false;
  for (const item of items) {
    if (item?.system?.disabled) continue;
    const name = String(item?.name ?? "").trim().toLowerCase();
    if (item?.type === "class") {
      const lvl = Number(item.system?.level ?? 0) || 0;
      if (normalizeClassTag(String(item.system?.tag ?? item.name ?? "")) === "oracle") {
        oracleLevel += lvl;
      }
      if (!rec.system?.details?.level?.value) totalLevel += lvl;
    } else if (/\blame\b/.test(name) && (/curse|oracle/i.test(name) || item?.type === "feat")) {
      hasLameCurse = true;
    }
  }
  // Oracle Lame Curse effective level = oracleLevel + floor(otherLevels / 2); 5th+ grants fatigue immunity ONLY
  if (hasLameCurse) {
    const otherLevels = Math.max(0, totalLevel - oracleLevel);
    const effectiveCurseLevel = oracleLevel + Math.floor(otherLevels / 2);
    if (effectiveCurseLevel >= 5) {
      fatigueImmune = true;
    }
  }

  return Object.freeze({ fatigueImmune, exhaustionImmune });
}
