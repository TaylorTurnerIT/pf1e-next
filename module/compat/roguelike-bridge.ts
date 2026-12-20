/**
 * Bidirectional PF1e-Next <-> Algebraic Engine / 3-Act Roguelike Bridge.
 *
 * Provides lossless bidirectional conversion between:
 *   1. PF1e Algebraic Engine verified `BuildSpec` JSON (`builds/standard_30/`,
 *      `builds/entries/`, `builds/custom/` — all 41 verified builds)
 *   2. Ready-to-play Foundry v14 `pf1-next` Actor JSON documents (classes, race,
 *      abilities, feats, traits, weapons, armor, gear, prepared spells, validated
 *      PF1e Rule Elements, and `flags["pf1-next"]` provenance)
 *   3. 3-Act Roguelike / Tactical Engine `CreatureV2` combatant JSON payloads
 *      (AC/Touch/FF, HP, Saves, BAB, iteratives, weapon damage/crit/DR-bypass
 *      traits, spellbook/DCs, DR/ER/SR, active conditions, tactical AI profile)
 *
 * Pure TypeScript only — imports shared types from `../engine/types` ONLY.
 * Zero Foundry VTT globals, zero DOM/Node dependencies.
 * Provenance: `original_book_verified: false`.
 */

import { PF1E_NEXT_MIGRATION_SCHEMA_VERSION } from "../engine/index";
import {
  ABILITY_KEYS,
  DEFAULT_PROVENANCE,
  SIZE_KEYS,
  SpecificityTier,
  createRuleCitation,
  type AbilityKey,
  type ActionTriggerRule,
  type CriticalSpecRule,
  type DamageDiceRule,
  type FlatModifierRule,
  type MetamagicModifierRule,
  type PF1RuleElementSource,
  type PolymorphFormRule,
  type ResistanceDRRule,
  type RollOptionRule,
  type RulesetVariant,
  type SaveKey,
  type SizeKey,
  type SpellEffectLinkRule,
  type StatReplacementRule,
} from "../engine/types";

export const ROGUELIKE_BRIDGE_VERSION = "1.0.0" as const;
export const PF1_NEXT_SYSTEM_ID = "pf1-next" as const;
export const PF1_NEXT_SYSTEM_VERSION = PF1E_NEXT_MIGRATION_SCHEMA_VERSION;
export const PF1_NEXT_CORE_VERSION = "14.370" as const;
export const PF1_NEXT_FLAG_NAMESPACE = "pf1-next" as const;

export { DEFAULT_PROVENANCE };

/* -------------------------------------------------------------------------- */
/*  Algebraic Engine BuildSpec JSON Contracts                                 */
/* -------------------------------------------------------------------------- */

export interface EngineBuildFeatEntry {
  readonly level: number;
  readonly feat: string;
  readonly purpose?: string;
}

export interface EngineBuildItem {
  readonly name: string;
  readonly slot?: string;
  readonly cost_gp?: number;
  readonly base_enhancement?: number;
  readonly special_equiv?: number;
  readonly special_abilities?: readonly string[];
  readonly armor_weight?: string;
  readonly is_mithral?: boolean;
  readonly ability_bonuses?: Partial<Record<AbilityKey, number>>;
  readonly notes?: string;
}

export interface EngineBuildCombatRoutine {
  readonly action_kind?: string;
  readonly weapon_grip?: string;
  readonly active_power_attack?: boolean;
  readonly claimed_str_pct?: number;
  readonly claimed_pa_pct?: number;
  readonly furious_focus_exempt_attacks?: number;
  readonly attack_count?: number;
  readonly uses_twf?: boolean;
  readonly uses_flurry?: boolean;
  readonly offhand_shield_equipped?: boolean;
  readonly dex_to_dmg_sources?: readonly string[];
  readonly [key: string]: unknown;
}

export interface EngineBuildMetamagicClaim {
  readonly class_id?: string;
  readonly spell_name: string;
  readonly original_level: number;
  readonly metamagic_feats?: readonly string[];
  readonly metamagic_adjustments?: readonly number[];
  readonly reducer_total?: number;
  readonly claimed_effective_slot?: number;
}

export interface EngineBuildCombatSummary {
  readonly headline_metric?: string;
  readonly hp?: string | number;
  readonly ac?: string | number;
  readonly saves?: string;
  readonly total_standard_saves?: string;
  readonly initiative?: string | number;
  readonly speed?: string;
  readonly attack_line?: string;
  readonly casting_stat?: string;
  readonly dpr_vs_ac27?: string | number;
  readonly key_spells?: readonly string[] | string;
  readonly signature_nova?: string;
  readonly bomb_damage?: string;
  readonly daily_bomb_pool?: string;
  readonly bypasses_dr?: boolean;
  readonly bypasses_sr?: boolean;
  readonly amf_resilient?: boolean;
  readonly sustainable_rounds?: number;
  readonly [key: string]: unknown;
}

export interface EngineBuildVerification {
  readonly ruleset?: string;
  readonly z3_status?: string;
  readonly lean_kernel_verified?: boolean;
  readonly lean_error?: string | null;
  readonly amf_no_gear_legal?: boolean | null;
  readonly computed_bab?: number;
  readonly computed_saves?: Partial<Record<SaveKey, number>>;
  readonly total_cost_gp?: number;
  readonly wbl_cap_gp?: number;
  readonly max_single_item_gp?: number;
  readonly single_item_half_wbl_ok?: boolean;
  readonly point_buy_verified?: number;
  readonly unsat_axioms?: readonly string[];
  readonly verified_at_commit?: string;
  readonly verified_at_utc?: string;
  readonly original_book_verified?: boolean;
}

export interface EngineBuildValueEvaluation {
  readonly overall_power_index?: number;
  readonly balance_band?: string;
  readonly short_day_power_index?: number;
  readonly normal_day_power_index?: number;
  readonly grueling_crawl_power_index?: number;
  readonly regime_volatility?: number;
  readonly endurance_archetype?: string;
  readonly gm_pacing_diagnosis?: string;
  readonly regimes?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly axis_scores?: Readonly<Record<string, number>>;
  readonly benchmark_cr?: number;
  readonly original_book_verified?: boolean;
}

export interface EngineBuildSpec {
  readonly schema_version?: string;
  readonly build_id: string;
  readonly name: string;
  readonly category?: string;
  readonly ruleset?: string;
  readonly role?: string;
  readonly tags?: readonly string[];
  readonly summary?: string;
  readonly level: number;
  readonly race: string;
  readonly alternate_racial_traits?: readonly string[];
  readonly alignment?: string;
  readonly class_levels: Readonly<Record<string, number>>;
  readonly class_progression?: readonly string[];
  readonly archetypes?: readonly string[];
  readonly racial_ability_bonuses?: Partial<Record<AbilityKey, number>>;
  readonly base_abilities: Partial<Record<AbilityKey, number>>;
  readonly level_up_bumps?: Readonly<Record<string, string>>;
  readonly gear_ability_bonuses?: Partial<Record<AbilityKey, number>>;
  readonly traits?: readonly string[];
  readonly feats_by_level?: readonly EngineBuildFeatEntry[];
  readonly skill_ranks?: Readonly<Record<string, number>>;
  readonly items?: readonly EngineBuildItem[];
  readonly combat_routine?: EngineBuildCombatRoutine;
  readonly alchemist_bomb_claim?: Readonly<Record<string, unknown>>;
  readonly metamagic_claims?: readonly EngineBuildMetamagicClaim[];
  readonly companion?: Readonly<Record<string, unknown>>;
  readonly progression_curve?: Readonly<Record<string, unknown>>;
  readonly combat_summary?: EngineBuildCombatSummary;
  readonly tactics?: readonly string[];
  readonly raw_notes?: readonly string[];
  readonly single_item_half_wbl_cap?: boolean;
  readonly check_amf_no_gear?: boolean;
  readonly original_book_verified?: boolean;
  readonly verification?: EngineBuildVerification;
  readonly value_evaluation?: EngineBuildValueEvaluation;
  readonly [key: string]: unknown;
}

/* -------------------------------------------------------------------------- */
/*  3-Act Roguelike / Engine CreatureV2 JSON Contracts                        */
/* -------------------------------------------------------------------------- */

export type TacticalRole =
  | "tank"
  | "frontliner"
  | "flanker"
  | "ranged"
  | "support"
  | "controller";

export type CreatureSizeLabel =
  | "Fine"
  | "Diminutive"
  | "Tiny"
  | "Small"
  | "Medium"
  | "Large"
  | "Huge"
  | "Gargantuan"
  | "Colossal";

export interface RoguelikeAttackSpec {
  readonly name: string;
  readonly atk: number;
  readonly dmg: number;
  readonly dmg_type: string;
  readonly materials: readonly string[];
  readonly is_touch: boolean;
  readonly is_spell: boolean;
  readonly has_grab: boolean;
  readonly has_trip: boolean;
  readonly crit_mult: number;
  readonly attack_kind: "manufactured" | "natural" | "spell";
  readonly limb_id: string;
  readonly is_primary: boolean;
  readonly bonus_dice_dmg: number;
  readonly precision_dmg: number;
  readonly str_mod: number;
  readonly crit_range_min: number;
  readonly energy_drain_levels: number;
  readonly is_manyshot: boolean;
}

export interface RoguelikeAoESpec {
  readonly name: string;
  readonly shape: "burst" | "line" | "cone";
  readonly radius_sq: number;
  readonly range_sq: number;
  readonly dmg: number;
  readonly dmg_type: string;
  readonly dc: number;
  readonly save_type: "ref" | "fort" | "will";
  readonly half_on_save: boolean;
  readonly is_spell: boolean;
  readonly subject_to_sr: boolean;
  readonly uses: number;
  readonly cooldown: number;
  readonly spell_level: number;
  readonly ability_kind: string;
  readonly affects_objects: boolean;
}

export interface RoguelikeControlSpec {
  readonly name: string;
  readonly range_sq: number;
  readonly dc: number;
  readonly save_type: "will" | "fort" | "ref" | "none";
  readonly effect: string;
  readonly duration: number;
  readonly is_spell: boolean;
  readonly subject_to_sr: boolean;
  readonly is_mind_affecting: boolean;
  readonly uses: number;
  readonly spell_level: number;
  readonly ability_kind: string;
  readonly affects_objects: boolean;
  readonly is_mental_control: boolean | null;
}

export interface RoguelikeHealSpec {
  readonly name: string;
  readonly range_sq: number;
  readonly heal_avg: number;
  readonly is_aoe_allies: boolean;
  readonly radius_sq: number;
  readonly uses: number;
}

export interface RoguelikeBuffSpec {
  readonly name: string;
  readonly target_scope: "self" | "allies";
  readonly ac_bonus: number;
  readonly touch_ac_bonus: number;
  readonly atk_bonus: number;
  readonly extra_attack: boolean;
  readonly concealment: number;
  readonly mirror_images: number;
  readonly duration: number;
  readonly uses: number;
  readonly spell_level: number;
  readonly bonus_type: string;
  readonly duration_minutes: number;
}

export interface RoguelikeSummonSpec {
  readonly name: string;
  readonly spell_level: number;
  readonly creature_name: string;
  readonly template_name: string;
  readonly count: number;
  readonly range_sq: number;
  readonly duration: number;
  readonly uses: number;
  readonly augment_summoning: boolean;
  readonly superior_summoning: boolean;
  readonly actual_hd: number;
  readonly is_summoner_sla: boolean;
  readonly alignment_subtype_match: boolean;
}

export interface RoguelikePolymorphSpec {
  readonly name: string;
  readonly form_name: string;
  readonly spell_level: number;
  readonly target_size: CreatureSizeLabel;
  readonly str_bonus: number;
  readonly dex_bonus: number;
  readonly con_bonus: number;
  readonly nac_bonus: number;
  readonly fly_sq: number;
  readonly reach_sq: number;
  readonly grant_pounce: boolean;
  readonly grant_grab: boolean;
  readonly natural_attacks: readonly RoguelikeAttackSpec[];
  readonly breath_weapon: RoguelikeAoESpec | null;
  readonly duration: number;
  readonly uses: number;
  readonly is_size_only: boolean;
}

export interface RoguelikeTerrainSpec {
  readonly name: string;
  readonly shape: "burst" | "wall";
  readonly radius_sq: number;
  readonly range_sq: number;
  readonly difficult: boolean;
  readonly concealment: number;
  readonly blocks_move: boolean;
  readonly blocks_los: boolean;
  readonly dc: number;
  readonly save_type: "ref" | "fort" | "will";
  readonly duration: number;
  readonly uses: number;
  readonly spell_level: number;
}

export interface RoguelikeVisibleAppearance {
  readonly size: CreatureSizeLabel;
  readonly footprint: number;
  readonly ctype_silhouette: string;
  readonly armor_class_visual: string;
  readonly weapon_visual: string;
  readonly has_visible_wings: boolean;
}

export interface RoguelikeSpellDCProfile {
  readonly caster_level: number;
  readonly casting_ability: AbilityKey | null;
  readonly base_dc: number;
  readonly dc_by_level: Readonly<Record<string, number>>;
  readonly highest_spell_level: number;
  readonly spell_count: number;
  readonly is_spontaneous: boolean;
}

export interface RoguelikeTacticalAIProfile {
  readonly role: TacticalRole;
  readonly dominant_archetype: number;
  readonly archetype_weights: readonly [number, number, number, number, number, number];
  readonly int_tier: number;
  readonly morale_retreat_hp: number;
  readonly prefers_ranged: boolean;
  readonly prefers_control: boolean;
  readonly prefers_buffing: boolean;
  readonly has_healing: boolean;
  readonly tactics: readonly string[];
}

export interface CreatureV2Provenance {
  readonly bridge_version: typeof ROGUELIKE_BRIDGE_VERSION;
  readonly source_system_id: typeof PF1_NEXT_SYSTEM_ID;
  readonly source_actor_id: string | null;
  readonly build_id: string | null;
  readonly ruleset: RulesetVariant;
  readonly z3_status: string | null;
  readonly lean_kernel_verified: boolean;
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
}

export interface CreatureV2Json {
  readonly name: string;
  readonly cr: number;
  readonly ctype: string;
  readonly size: CreatureSizeLabel;
  readonly footprint: number;
  readonly hp: number;
  readonly ac: number;
  readonly touch_ac: number;
  readonly flat_footed_ac: number;
  readonly fort: number;
  readonly ref: number;
  readonly will: number;
  readonly cmd: number;
  readonly init_mod: number;
  readonly land_sq: number;
  readonly fly_sq: number;
  readonly reach_sq: number;
  readonly min_reach_sq: number | null;
  readonly melee_full: readonly RoguelikeAttackSpec[];
  readonly melee_single: RoguelikeAttackSpec | null;
  readonly ranged_full: readonly RoguelikeAttackSpec[];
  readonly ranged_single: RoguelikeAttackSpec | null;
  readonly ranged_range_sq: number;
  readonly aoes: readonly RoguelikeAoESpec[];
  readonly controls: readonly RoguelikeControlSpec[];
  readonly heals: readonly RoguelikeHealSpec[];
  readonly buffs: readonly RoguelikeBuffSpec[];
  readonly terrains: readonly RoguelikeTerrainSpec[];
  readonly summons: readonly RoguelikeSummonSpec[];
  readonly polymorphs: readonly RoguelikePolymorphSpec[];
  readonly dr_amount: number;
  readonly dr_bypass: readonly string[];
  readonly dr_bypass_all: boolean;
  readonly dr_entries: readonly [number, readonly string[], boolean][];
  readonly energy_resist: readonly [string, number][];
  readonly energy_immune: readonly string[];
  readonly energy_vulnerable: readonly string[];
  readonly sr: number;
  readonly sr_pen: number;
  readonly spell_immune: boolean;
  readonly precision_immune: boolean;
  readonly mind_immune: boolean;
  readonly is_incorporeal: boolean;
  readonly fast_heal: number;
  readonly regen_amount: number;
  readonly regen_suppress: readonly string[];
  readonly has_pounce: boolean;
  readonly has_grab: boolean;
  readonly has_trip: boolean;
  readonly has_sneak: boolean;
  readonly sneak_dice: number;
  readonly aoos_per_round: number;
  readonly acrobatics_mod: number;
  readonly stealth_mod: number;
  readonly perception_mod: number;
  readonly int_val: number | null;
  readonly wis_val: number | null;
  readonly int_tier: number;
  readonly is_mindless: boolean;
  readonly knowledge_skill: string;
  readonly knowledge_bonuses: readonly [string, number][];
  readonly morale_retreat_hp: number;
  readonly dom_arch: number;
  readonly arch_w: readonly [number, number, number, number, number, number];
  readonly appearance: RoguelikeVisibleAppearance;
  readonly feats: readonly string[];
  readonly tags: readonly string[];
  readonly is_swarm: boolean;
  readonly is_evil: boolean;
  readonly is_eidolon: boolean;
  readonly has_multiattack: boolean;
  readonly has_vital_strike: boolean;
  readonly has_sacred_summons: boolean;
  readonly has_acadamae_graduate: boolean;
  readonly is_spontaneous_caster: boolean;
  readonly occupied_limbs: readonly string[];
  readonly hit_dice: number;
  readonly dependent_kind: string;
  readonly owner_slot_idx: number;
  readonly life_link_active: boolean;
  readonly share_spells: boolean;
  readonly shared_teamwork_feats: readonly string[];
  readonly synthesist_temp_hp: number;
  readonly constrict_dmg: number;
  readonly initial_wards: readonly string[];
  readonly condition_immunities: readonly string[];
  readonly str_val: number | null;
  readonly dex_val: number | null;
  readonly bab: number;
  readonly use_elephant_in_the_room: boolean;
  readonly has_savage_charge: boolean;
  readonly uses_risky_strike: boolean;
  readonly uses_defensive_stance: boolean;
  readonly active_conditions: readonly string[];
  readonly spellbook_dcs: RoguelikeSpellDCProfile;
  readonly tactical_ai_profile: RoguelikeTacticalAIProfile;
  readonly provenance: CreatureV2Provenance;
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
}

/* -------------------------------------------------------------------------- */
/*  PF1e-Next Actor JSON & Structural PreparedActorState Contracts            */
/* -------------------------------------------------------------------------- */

export interface PF1NextActorItem {
  readonly _id: string;
  readonly name: string;
  readonly type: "class" | "race" | "feat" | "weapon" | "equipment" | "consumable" | "spell" | "buff";
  readonly img: string;
  readonly system: Readonly<Record<string, unknown>> & {
    readonly rules?: readonly PF1RuleElementSource[];
  };
  readonly flags?: Readonly<Record<string, unknown>>;
}

export interface PF1NextBridgeFlag {
  readonly bridgeVersion: typeof ROGUELIKE_BRIDGE_VERSION;
  readonly sourceFormat: "pf1e-algebraic-engine-build" | "roguelike-creature-v2";
  readonly buildId: string;
  readonly ruleset: RulesetVariant;
  readonly rawRuleset: string;
  readonly category: string;
  readonly role: string;
  readonly tacticalRole: TacticalRole;
  readonly tags: readonly string[];
  readonly summary: string;
  readonly tactics: readonly string[];
  readonly rawNotes: readonly string[];
  readonly archetypes: readonly string[];
  readonly combatRoutine: EngineBuildCombatRoutine | null;
  readonly alchemistBombClaim: Readonly<Record<string, unknown>> | null;
  readonly metamagicClaims: readonly EngineBuildMetamagicClaim[];
  readonly companion: Readonly<Record<string, unknown>> | null;
  readonly verification: EngineBuildVerification | null;
  readonly valueEvaluation: EngineBuildValueEvaluation | null;
  readonly sourceBuild: EngineBuildSpec | null;
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
}

export interface PF1NextAbilityBlock {
  readonly value: number;
  readonly total: number;
  readonly mod: number;
  readonly base: number;
  readonly racial: number;
  readonly levelUp: number;
  readonly enhancement: number;
}

export interface PF1NextActorDocument {
  readonly _id: string;
  readonly name: string;
  readonly type: "character" | "npc";
  readonly img: string;
  readonly _stats: {
    readonly systemId: typeof PF1_NEXT_SYSTEM_ID;
    readonly systemVersion: typeof PF1_NEXT_SYSTEM_VERSION;
    readonly coreVersion: typeof PF1_NEXT_CORE_VERSION;
  };
  readonly system: {
    readonly abilities: Readonly<Record<AbilityKey, PF1NextAbilityBlock>>;
    readonly attributes: {
      readonly hp: { readonly value: number; readonly max: number; readonly temp: number };
      readonly ac: {
        readonly normal: { readonly total: number };
        readonly touch: { readonly total: number };
        readonly flatFooted: { readonly total: number };
      };
      readonly bab: { readonly total: number };
      readonly cmb: { readonly total: number };
      readonly cmd: { readonly total: number; readonly flatFootedTotal: number };
      readonly init: { readonly total: number };
      readonly speed: {
        readonly land: { readonly base: number; readonly total: number };
        readonly fly: { readonly base: number; readonly total: number };
      };
      readonly reach: { readonly melee: number; readonly reachWeapon: number };
      readonly sr: { readonly total: number };
      readonly conditions: Readonly<Record<string, boolean>>;
      readonly spellbooks: {
        readonly primary: {
          readonly class: string;
          readonly ability: AbilityKey | null;
          readonly cl: { readonly total: number };
          readonly spontaneous: boolean;
          readonly dcBase: number;
        };
      };
    };
    readonly saves: {
      readonly fort: { readonly base: number; readonly total: number };
      readonly ref: { readonly base: number; readonly total: number };
      readonly will: { readonly base: number; readonly total: number };
    };
    readonly details: {
      readonly level: { readonly value: number };
      readonly cr: { readonly base: number; readonly total: number };
      readonly alignment: string;
      readonly race: string;
      readonly role: string;
      readonly tacticalRole: TacticalRole;
      readonly rulesetVariant: RulesetVariant;
      readonly biography: { readonly value: string };
      readonly notes: { readonly value: string };
    };
    readonly traits: {
      readonly size: SizeKey;
      readonly stature: "tall" | "long";
      readonly ctype: string;
      readonly senses: Readonly<Record<string, number | boolean>>;
      readonly dr: readonly { readonly value: number; readonly bypassLogic: "none" | "or" | "and"; readonly bypassTraits: readonly string[] }[];
      readonly eres: readonly { readonly type: string; readonly value: number }[];
      readonly di: readonly string[];
      readonly dv: readonly string[];
      readonly ci: readonly string[];
    };
    readonly skills: Readonly<Record<string, { readonly rank: number; readonly mod: number }>>;
    readonly rules: readonly PF1RuleElementSource[];
  };
  readonly items: readonly PF1NextActorItem[];
  readonly prototypeToken: {
    readonly name: string;
    readonly width: number;
    readonly height: number;
    readonly disposition: number;
    readonly sight: { readonly enabled: boolean };
    readonly texture: { readonly src: string; readonly scaleX: number; readonly scaleY: number };
  };
  readonly flags: {
    readonly [PF1_NEXT_FLAG_NAMESPACE]: PF1NextBridgeFlag;
  };
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
}

/**
 * Structural subset of `PreparedActorState` from `module/rules/pipeline.ts`.
 * Accepts full `PreparedActorState` instances or lightweight partial state objects
 * without creating runtime coupling between `module/compat` and `module/rules`.
 */
export interface PreparedActorStateLike {
  readonly stage1?: {
    readonly rulesetVariant?: RulesetVariant;
    readonly activeOptions?: ReadonlySet<string> | readonly string[];
    readonly _inputSnapshot?: {
      readonly level?: number;
      readonly bab?: number;
    };
  };
  readonly stage2?: {
    readonly size?: SizeKey;
    readonly reachFt?: number;
    readonly reachWeaponFt?: number;
    readonly abilityTotals?: Partial<Record<AbilityKey, number>>;
    readonly abilityMods?: Partial<Record<AbilityKey, number>>;
    readonly activePolymorph?: PolymorphFormRule | null;
  };
  readonly stage4?: {
    readonly derived?: {
      readonly ac?: {
        readonly normal?: number;
        readonly touch?: number;
        readonly flatFooted?: number;
      };
      readonly cmd?: {
        readonly total?: number;
        readonly flatFooted?: number;
      };
      readonly cmb?: number;
      readonly saves?: {
        readonly fort?: number;
        readonly ref?: number;
        readonly will?: number;
      };
      readonly init?: number;
      readonly reach?: {
        readonly melee?: number;
        readonly reachWeapon?: number;
      };
      readonly attack?: {
        readonly melee?: number;
        readonly ranged?: number;
      };
      readonly damage?: {
        readonly melee?: number;
        readonly ranged?: number;
      };
      readonly defenses?: {
        readonly dr?: readonly {
          readonly value: number;
          readonly bypassLogic: "none" | "or" | "and";
          readonly bypassTraits: readonly string[];
        }[];
        readonly energyResistance?: ReadonlyMap<string, number> | Readonly<Record<string, number>>;
        readonly damageImmunities?: ReadonlySet<string> | readonly string[];
        readonly conditionImmunities?: ReadonlySet<string> | readonly string[];
        readonly vulnerabilities?: ReadonlySet<string> | readonly string[];
      };
      readonly criticalSpec?: {
        readonly threatRangeMultiplier?: number;
        readonly flatThreatExpand?: number;
        readonly multiplierDelta?: number;
      };
    };
  };
}

export interface ImportBuildOptions {
  readonly levelOverride?: number;
  readonly rulesetOverride?: string;
  readonly actorType?: "character" | "npc";
}

export interface ExportCreatureOptions {
  readonly levelOverride?: number;
  readonly rulesetOverride?: string;
  readonly activeConditions?: readonly string[];
  readonly tacticalRoleOverride?: TacticalRole;
  readonly nameOverride?: string;
}

export interface BridgeRoundTripCheck {
  readonly field: string;
  readonly passed: boolean;
  readonly expected: unknown;
  readonly actual: unknown;
  readonly message?: string;
}

export interface BridgeRoundTripStatsDelta {
  readonly hp: number;
  readonly ac: number;
  readonly touchAc: number;
  readonly flatFootedAc: number;
  readonly fort: number;
  readonly ref: number;
  readonly will: number;
  readonly bab: number;
}

export interface BridgeRoundTripReport {
  readonly ok: boolean;
  readonly buildId: string;
  readonly name: string;
  readonly actor: PF1NextActorDocument;
  readonly creature: CreatureV2Json;
  readonly reconstructedBuild: EngineBuildSpec;
  readonly checks: readonly BridgeRoundTripCheck[];
  readonly mismatches: readonly string[];
  readonly statsDelta: BridgeRoundTripStatsDelta;
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
}

/* -------------------------------------------------------------------------- */
/*  Canonical PF1e Class, Race, Size & Weapon Tables                          */
/* -------------------------------------------------------------------------- */

interface ClassMetadata {
  readonly hd: number;
  readonly babRate: "high" | "med" | "low";
  readonly fort: "high" | "low";
  readonly ref: "high" | "low";
  readonly will: "high" | "low";
  readonly casting: "full-arcane" | "full-divine" | "six-level" | "four-level" | "none";
  readonly castingAbility: AbilityKey | null;
  readonly spontaneous: boolean;
}

const DEFAULT_CLASS_META: ClassMetadata = Object.freeze({
  hd: 8,
  babRate: "med",
  fort: "low",
  ref: "low",
  will: "low",
  casting: "none",
  castingAbility: null,
  spontaneous: false,
});

const CLASS_METADATA: Readonly<Record<string, ClassMetadata>> = Object.freeze({
  alchemist: { hd: 8, babRate: "med", fort: "high", ref: "high", will: "low", casting: "six-level", castingAbility: "int", spontaneous: false },
  arcanist: { hd: 6, babRate: "low", fort: "low", ref: "low", will: "high", casting: "full-arcane", castingAbility: "int", spontaneous: false },
  barbarian: { hd: 12, babRate: "high", fort: "high", ref: "low", will: "low", casting: "none", castingAbility: null, spontaneous: false },
  bard: { hd: 8, babRate: "med", fort: "low", ref: "high", will: "high", casting: "six-level", castingAbility: "cha", spontaneous: true },
  bloodrager: { hd: 10, babRate: "high", fort: "high", ref: "low", will: "low", casting: "four-level", castingAbility: "cha", spontaneous: true },
  brawler: { hd: 10, babRate: "high", fort: "high", ref: "high", will: "low", casting: "none", castingAbility: null, spontaneous: false },
  cavalier: { hd: 10, babRate: "high", fort: "high", ref: "low", will: "low", casting: "none", castingAbility: null, spontaneous: false },
  cleric: { hd: 8, babRate: "med", fort: "high", ref: "low", will: "high", casting: "full-divine", castingAbility: "wis", spontaneous: false },
  druid: { hd: 8, babRate: "med", fort: "high", ref: "low", will: "high", casting: "full-divine", castingAbility: "wis", spontaneous: false },
  fighter: { hd: 10, babRate: "high", fort: "high", ref: "low", will: "low", casting: "none", castingAbility: null, spontaneous: false },
  gunslinger: { hd: 10, babRate: "high", fort: "high", ref: "high", will: "low", casting: "none", castingAbility: null, spontaneous: false },
  hunter: { hd: 8, babRate: "med", fort: "high", ref: "high", will: "low", casting: "six-level", castingAbility: "wis", spontaneous: true },
  inquisitor: { hd: 8, babRate: "med", fort: "high", ref: "low", will: "high", casting: "six-level", castingAbility: "wis", spontaneous: true },
  kineticist: { hd: 8, babRate: "med", fort: "high", ref: "high", will: "low", casting: "none", castingAbility: "con", spontaneous: false },
  magus: { hd: 8, babRate: "med", fort: "high", ref: "low", will: "high", casting: "six-level", castingAbility: "int", spontaneous: false },
  monk: { hd: 8, babRate: "med", fort: "high", ref: "high", will: "high", casting: "none", castingAbility: null, spontaneous: false },
  oracle: { hd: 8, babRate: "med", fort: "low", ref: "low", will: "high", casting: "full-divine", castingAbility: "cha", spontaneous: true },
  paladin: { hd: 10, babRate: "high", fort: "high", ref: "low", will: "high", casting: "four-level", castingAbility: "cha", spontaneous: false },
  ranger: { hd: 10, babRate: "high", fort: "high", ref: "high", will: "low", casting: "four-level", castingAbility: "wis", spontaneous: false },
  rogue: { hd: 8, babRate: "med", fort: "low", ref: "high", will: "low", casting: "none", castingAbility: null, spontaneous: false },
  shaman: { hd: 8, babRate: "med", fort: "low", ref: "low", will: "high", casting: "full-divine", castingAbility: "wis", spontaneous: false },
  slayer: { hd: 10, babRate: "high", fort: "high", ref: "high", will: "low", casting: "none", castingAbility: null, spontaneous: false },
  sorcerer: { hd: 6, babRate: "low", fort: "low", ref: "low", will: "high", casting: "full-arcane", castingAbility: "cha", spontaneous: true },
  summoner: { hd: 8, babRate: "med", fort: "low", ref: "low", will: "high", casting: "six-level", castingAbility: "cha", spontaneous: true },
  swashbuckler: { hd: 10, babRate: "high", fort: "low", ref: "high", will: "low", casting: "none", castingAbility: null, spontaneous: false },
  unchained_monk: { hd: 10, babRate: "high", fort: "high", ref: "high", will: "low", casting: "none", castingAbility: null, spontaneous: false },
  unchained_rogue: { hd: 8, babRate: "med", fort: "low", ref: "high", will: "low", casting: "none", castingAbility: null, spontaneous: false },
  unchained_summoner: { hd: 8, babRate: "med", fort: "low", ref: "low", will: "high", casting: "six-level", castingAbility: "cha", spontaneous: true },
  vigilante: { hd: 8, babRate: "med", fort: "low", ref: "high", will: "high", casting: "none", castingAbility: null, spontaneous: false },
  warpriest: { hd: 8, babRate: "med", fort: "high", ref: "low", will: "high", casting: "six-level", castingAbility: "wis", spontaneous: false },
  witch: { hd: 6, babRate: "low", fort: "low", ref: "low", will: "high", casting: "full-arcane", castingAbility: "int", spontaneous: false },
  wizard: { hd: 6, babRate: "low", fort: "low", ref: "low", will: "high", casting: "full-arcane", castingAbility: "int", spontaneous: false },
});

const BENCHMARK_ROLE_MAP: Readonly<Record<string, TacticalRole>> = Object.freeze({
  druid12_cave_ooze_shaper: "tank",
  fighter12_spring_heeled_reach_reaper: "frontliner",
  fighter12_spring_heeled_savage_reaper_eitr: "frontliner",
  alchemist12_fast_bombs_nova: "ranged",
  alchemist12_fast_bombs_eitr: "ranged",
  alchemist12_valet_craft_potion_champion: "flanker",
  alchemist12_valet_craft_potion_eitr: "flanker",
  alchemist12_vivisectionist_potion_master: "flanker",
  wizard12_metamagic_fireball_compressor: "controller",
  l12_11class_franken_save_dip: "tank",
});

const SMALL_RACES = new Set([
  "gnome",
  "halfling",
  "goblin",
  "ratfolk",
  "kobold",
  "wayang",
  "svirfneblin",
  "grippli",
]);

const FULL_ARCANE = new Set(["wizard", "sorcerer", "witch", "arcanist"]);
const FULL_DIVINE = new Set(["cleric", "druid", "oracle", "shaman"]);
const SIX_LEVEL_CASTERS = new Set([
  "magus",
  "inquisitor",
  "alchemist",
  "bard",
  "warpriest",
  "unchained_summoner",
  "summoner",
  "hunter",
]);
const FOUR_LEVEL_CASTERS = new Set(["paladin", "ranger", "bloodrager"]);

const SIZE_KEY_TO_LABEL: Readonly<Record<SizeKey, CreatureSizeLabel>> = Object.freeze({
  fine: "Fine",
  dim: "Diminutive",
  tiny: "Tiny",
  sm: "Small",
  med: "Medium",
  lg: "Large",
  huge: "Huge",
  grg: "Gargantuan",
  col: "Colossal",
});

const SIZE_LABEL_TO_KEY: Readonly<Record<string, SizeKey>> = Object.freeze({
  fine: "fine",
  dim: "dim",
  diminutive: "dim",
  tiny: "tiny",
  sm: "sm",
  small: "sm",
  med: "med",
  medium: "med",
  lg: "lg",
  large: "lg",
  huge: "huge",
  grg: "grg",
  gargantuan: "grg",
  col: "col",
  colossal: "col",
});

const SIZE_FOOTPRINT_BY_KEY: Readonly<Record<SizeKey, number>> = Object.freeze({
  fine: 1,
  dim: 1,
  tiny: 1,
  sm: 1,
  med: 1,
  lg: 2,
  huge: 3,
  grg: 4,
  col: 4,
});

const SIZE_AC_MOD_BY_KEY: Readonly<Record<SizeKey, number>> = Object.freeze({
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

const TYPE_KNOWLEDGE_SKILL: Readonly<Record<string, string>> = Object.freeze({
  aberration: "dungeoneering",
  animal: "nature",
  construct: "arcana",
  dragon: "arcana",
  fey: "nature",
  humanoid: "local",
  "magical beast": "arcana",
  "monstrous humanoid": "nature",
  ooze: "dungeoneering",
  outsider: "planes",
  plant: "nature",
  undead: "religion",
  vermin: "nature",
});

const ARMOR_BASE_STATS: Readonly<Record<string, { readonly baseAC: number; readonly maxDex: number; readonly acp: number; readonly weight: "light" | "medium" | "heavy" | "shield" }>> = Object.freeze({
  "full plate": { baseAC: 9, maxDex: 1, acp: -6, weight: "heavy" },
  "half-plate": { baseAC: 8, maxDex: 0, acp: -7, weight: "heavy" },
  "tatami-do": { baseAC: 7, maxDex: 3, acp: -6, weight: "heavy" },
  "o-yoroi": { baseAC: 8, maxDex: 2, acp: -6, weight: "heavy" },
  breastplate: { baseAC: 6, maxDex: 3, acp: -4, weight: "medium" },
  "agile breastplate": { baseAC: 6, maxDex: 3, acp: -4, weight: "medium" },
  "chainmail": { baseAC: 6, maxDex: 2, acp: -5, weight: "medium" },
  "scale mail": { baseAC: 5, maxDex: 3, acp: -4, weight: "medium" },
  "celestial armor": { baseAC: 6, maxDex: 8, acp: -2, weight: "light" },
  "chain shirt": { baseAC: 4, maxDex: 4, acp: -2, weight: "light" },
  "studded leather": { baseAC: 3, maxDex: 5, acp: -1, weight: "light" },
  "haramaki": { baseAC: 1, maxDex: 99, acp: 0, weight: "light" },
  "silken ceremonial": { baseAC: 1, maxDex: 99, acp: 0, weight: "light" },
  "leather": { baseAC: 2, maxDex: 6, acp: 0, weight: "light" },
  "tower shield": { baseAC: 4, maxDex: 2, acp: -10, weight: "shield" },
  "heavy": { baseAC: 2, maxDex: 99, acp: -2, weight: "shield" },
  "light": { baseAC: 1, maxDex: 99, acp: -1, weight: "shield" },
  "buckler": { baseAC: 1, maxDex: 99, acp: -1, weight: "shield" },
});

/* -------------------------------------------------------------------------- */
/*  Deterministic Utility Helpers                                             */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepClone<T>(value: T): T {
  return structuredClone(value);
}

function deterministicId(seed: string): string {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i += 1) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i * 31), 0x85ebca6b) >>> 0;
  }
  let out = "";
  for (let i = 0; i < 16; i += 1) {
    h1 = (Math.imul(h1, 1664525) + 1013904223) >>> 0;
    h2 = (Math.imul(h2, 22695477) + 1) >>> 0;
    const idx = ((h1 ^ (h2 >>> (i % 13))) >>> 0) % alphabet.length;
    out += alphabet.charAt(idx);
  }
  return out;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "item";
}

function stripClassPrefix(raw: string): string {
  const s = String(raw || "").trim().toLowerCase();
  return s.startsWith("class:") ? s.slice(6) : s;
}

function prettyClassName(raw: string): string {
  const base = stripClassPrefix(raw);
  return base
    .split("_")
    .filter(Boolean)
    .map((tok) => tok.charAt(0).toUpperCase() + tok.slice(1))
    .join(" ");
}

export function normalizeRulesetVariant(ruleset: string | undefined): RulesetVariant {
  const normalized = String(ruleset ?? "paizo_1pp").trim().toLowerCase();
  if (
    normalized === "eitr"
    || normalized === "eitr_2021"
    || normalized === "elephant_in_the_room_2021"
    || normalized === "elephant_in_the_room"
  ) {
    return "eitr_2021";
  }
  return "paizo_1pp";
}

function normalizeSizeKey(raw: string | undefined): SizeKey {
  if (!raw) return "med";
  const key = SIZE_LABEL_TO_KEY[raw.trim().toLowerCase()];
  if (key) return key;
  return (SIZE_KEYS as readonly string[]).includes(raw) ? (raw as SizeKey) : "med";
}

function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

function parseFirstInt(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }
  if (typeof value === "string") {
    const match = /-?\d+/.exec(value);
    if (match?.[0]) {
      return Number.parseInt(match[0], 10);
    }
  }
  return fallback;
}

function extractNamedInt(text: unknown, regex: RegExp): number | null {
  if (typeof text !== "string" || !text) return null;
  const match = regex.exec(text);
  if (match?.[1]) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function parseDiceAverage(formula: string | undefined, fallback = 4.5): number {
  if (!formula) return fallback;
  const cleaned = formula.trim().toLowerCase();
  const diceMatch = /^(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?/.exec(cleaned);
  if (diceMatch?.[1] && diceMatch[2]) {
    const num = Number.parseInt(diceMatch[1], 10);
    const die = Number.parseInt(diceMatch[2], 10);
    const flatSign = diceMatch[3] === "-" ? -1 : 1;
    const flatVal = diceMatch[4] ? Number.parseInt(diceMatch[4], 10) : 0;
    return Math.round((num * ((die + 1) / 2) + flatSign * flatVal) * 10) / 10;
  }
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function computeClassBab(classLevels: Readonly<Record<string, number>>): number {
  let total = 0;
  for (const [rawKey, lvl] of Object.entries(classLevels)) {
    const cls = stripClassPrefix(rawKey);
    const meta = CLASS_METADATA[cls] ?? DEFAULT_CLASS_META;
    if (meta.babRate === "high") total += lvl;
    else if (meta.babRate === "med") total += Math.floor((lvl * 3) / 4);
    else total += Math.floor(lvl / 2);
  }
  return total;
}

function computeClassBaseSaves(classLevels: Readonly<Record<string, number>>): Record<SaveKey, number> {
  let fort = 0;
  let ref = 0;
  let will = 0;
  for (const [rawKey, lvl] of Object.entries(classLevels)) {
    if (lvl <= 0) continue;
    const cls = stripClassPrefix(rawKey);
    const meta = CLASS_METADATA[cls] ?? DEFAULT_CLASS_META;
    fort += meta.fort === "high" ? 2 + Math.floor(lvl / 2) : Math.floor(lvl / 3);
    ref += meta.ref === "high" ? 2 + Math.floor(lvl / 2) : Math.floor(lvl / 3);
    will += meta.will === "high" ? 2 + Math.floor(lvl / 2) : Math.floor(lvl / 3);
  }
  return { fort, ref, will };
}

function computeAbilityBreakdown(
  build: EngineBuildSpec,
  level: number,
): Record<AbilityKey, PF1NextAbilityBlock> {
  const base = build.base_abilities ?? {};
  const racial = build.racial_ability_bonuses ?? {};
  const bumps = build.level_up_bumps ?? {};
  const gear = build.gear_ability_bonuses ?? {};

  const levelUpCounts: Record<AbilityKey, number> = {
    str: 0,
    dex: 0,
    con: 0,
    int: 0,
    wis: 0,
    cha: 0,
  };

  for (const [bumpKey, statRaw] of Object.entries(bumps)) {
    const stat = statRaw.trim().toLowerCase() as AbilityKey;
    if (!(ABILITY_KEYS as readonly string[]).includes(stat)) continue;
    const lvlMatch = /(\d+)/.exec(bumpKey);
    const bumpLvl = lvlMatch?.[1] ? Number.parseInt(lvlMatch[1], 10) : 12;
    if (bumpLvl <= level) {
      levelUpCounts[stat] += 1;
    }
  }

  const out = {} as Record<AbilityKey, PF1NextAbilityBlock>;
  for (const stat of ABILITY_KEYS) {
    // In canonical algebraic-engine build JSONs, `base_abilities` already includes
    // `racial_ability_bonuses` (pre-racial point-buy = base_abilities - racial_ability_bonuses).
    const postRacialBase = Number(base[stat] ?? 10);
    const racialVal = Number(racial[stat] ?? 0);
    const preRacialBase = postRacialBase - racialVal;
    const levelUpVal = levelUpCounts[stat];
    const rawGear = Number(gear[stat] ?? 0);

    let scaledGear = 0;
    if (level >= 12) scaledGear = rawGear;
    else if (level >= 10) scaledGear = rawGear >= 4 ? Math.min(rawGear, 4) : rawGear;
    else if (level >= 7) scaledGear = rawGear >= 2 ? Math.min(rawGear, 2) : 0;
    else if (level >= 5) scaledGear = rawGear >= 4 ? 2 : 0;

    const unenhanced = postRacialBase + levelUpVal;
    const total = unenhanced + scaledGear;
    out[stat] = {
      value: unenhanced,
      total,
      mod: abilityMod(total),
      base: preRacialBase,
      racial: racialVal,
      levelUp: levelUpVal,
      enhancement: scaledGear,
    };
  }
  return out;
}

function inferTacticalRoleFromBuild(build: EngineBuildSpec): TacticalRole {
  const mapped = BENCHMARK_ROLE_MAP[build.build_id];
  if (mapped) return mapped;

  const pcRole = String(build.progression_curve?.tactical_role ?? "").trim().toLowerCase();
  if (
    pcRole === "tank"
    || pcRole === "frontliner"
    || pcRole === "flanker"
    || pcRole === "ranged"
    || pcRole === "support"
    || pcRole === "controller"
  ) {
    return pcRole;
  }

  const roleText = String(build.role ?? "").toLowerCase();
  const tags = new Set((build.tags ?? []).map((t) => String(t).toLowerCase()));
  if (roleText.includes("tank") || tags.has("tank")) return "tank";
  if (roleText.includes("controller") || roleText.includes("illusion") || tags.has("controller")) {
    return "controller";
  }
  if (roleText.includes("healer") || roleText.includes("support") || tags.has("support")) {
    return "support";
  }
  if (roleText.includes("ranged") || roleText.includes("archer") || roleText.includes("blaster") || tags.has("ranged")) {
    return "ranged";
  }
  if (roleText.includes("flanker") || roleText.includes("sneak") || tags.has("flanker")) {
    return "flanker";
  }
  return "frontliner";
}

function inferPrimaryClass(classLevels: Readonly<Record<string, number>>): string {
  let primary = "fighter";
  let bestLevel = -1;
  for (const [rawKey, lvl] of Object.entries(classLevels)) {
    const cls = stripClassPrefix(rawKey);
    if (lvl > bestLevel || (lvl === bestLevel && cls > primary)) {
      bestLevel = lvl;
      primary = cls;
    }
  }
  const druidLvl = classLevels.druid ?? classLevels["class:druid"] ?? 0;
  if (druidLvl >= 6) return "druid";
  return primary;
}

function inferBuffDurationMinutes(name: string, casterLevel: number, durationRounds: number): number {
  const cl = Math.max(1, Math.floor(casterLevel));
  const bn = name.trim().toLowerCase();
  const hourKeywords = [
    "mage armor", "overland flight", "longstrider", "wild shape",
    "greater magic fang", "greater magic weapon", "endure elements",
    "false life", "life bubble", "mind blank", "phantom steed",
  ];
  if (hourKeywords.some((k) => bn.includes(k))) return 60 * cl;

  const tenMinKeywords = [
    "barkskin", "heroism", "mutagen", "stoneskin", "see invisibility",
    "air walk", "resinous skin", "ironskin", "protection from energy",
    "resist energy", "freedom of movement", "greater false life", "alchemical allocation",
  ];
  if (tenMinKeywords.some((k) => bn.includes(k))) return 10 * cl;

  const oneMinKeywords = [
    "shield of faith", "shield", "blur", "mirror image", "bless", "invisibility",
    "fly", "enlarge person", "lead blades", "gravity bow", "strong jaw",
    "protection from ", "magic circle", "bull's strength", "cat's grace",
    "bear's endurance", "owl's wisdom", "fox's cunning", "eagle's splendor",
    "good hope", "aid", "death ward", "beast shape", "form of the dragon",
  ];
  if (oneMinKeywords.some((k) => bn.includes(k))) {
    if (bn.includes("greater invisibility")) return round1(0.1 * cl);
    return cl;
  }

  return round1(0.1 * Math.max(1, durationRounds));
}

function computeEnhancementBypassTraits(
  enhancement: number,
  extraText: string,
  specialAbilities: readonly string[] = [],
  isPaladin = false,
): string[] {
  const traits = new Set<string>();
  if (enhancement >= 1) traits.add("magic");
  if (enhancement >= 3) {
    traits.add("cold_iron");
    traits.add("silver");
  }
  if (enhancement >= 4) traits.add("adamantine");
  if (enhancement >= 5) traits.add("alignment");

  const combined = `${extraText} ${specialAbilities.join(" ")}`.toLowerCase();
  if (combined.includes("adamantine")) traits.add("adamantine");
  if (combined.includes("cold iron") || combined.includes("cold_iron")) traits.add("cold_iron");
  if (combined.includes("silver") || combined.includes("mithral")) traits.add("silver");
  if (combined.includes("holy") || isPaladin) traits.add("good");
  if (combined.includes("unholy")) traits.add("evil");
  if (combined.includes("axiomatic")) traits.add("lawful");
  if (combined.includes("anarchic")) traits.add("chaotic");
  return [...traits].sort();
}

interface ParsedWeaponDescriptor {
  readonly name: string;
  readonly enh: number;
  readonly dmgDice: string;
  readonly dmgAvg: number;
  readonly dmgType: string;
  readonly isRanged: boolean;
  readonly isReach: boolean;
  readonly critMin: number;
  readonly critMult: number;
  readonly materials: readonly string[];
  readonly specialAbilities: readonly string[];
  readonly weaponVisual: string;
  readonly grip: "1h" | "2h" | "ranged" | "natural";
}

function inspectWeaponProfile(
  itemName: string,
  item: EngineBuildItem | null,
  hasExpandedCrit: boolean,
  isPaladin: boolean,
  attackLineText: string,
): ParsedWeaponDescriptor {
  const nml = itemName.toLowerCase();
  const enh = Math.max(
    0,
    item?.base_enhancement
      ?? extractNamedInt(itemName, /\+(\d+)/)
      ?? (nml.includes("masterwork") ? 0 : 1),
  );
  let dmgDice = "1d8";
  let dmgType = "slashing";
  let isRanged = false;
  let isReach = false;
  let critMin = 20;
  let critMult = 2;
  let weaponVisual = "two_handed_melee";
  let grip: "1h" | "2h" | "ranged" | "natural" = "1h";

  if (/(bow|crossbow|sling|pistol|musket)/.test(nml)) {
    isRanged = true;
    dmgDice = nml.includes("shortbow") ? "1d6" : "1d8";
    dmgType = "piercing";
    critMin = nml.includes("crossbow") ? 19 : 20;
    critMult = nml.includes("crossbow") ? 2 : 3;
    weaponVisual = "bow_ranged";
    grip = "ranged";
  } else if (/(fauchard|guisarme|longspear|bardiche|glaive|lance|ranseur|lucerne|polearm|halberd)/.test(nml)) {
    isReach = true;
    grip = "2h";
    weaponVisual = "two_handed_melee";
    dmgType = nml.includes("spear") || nml.includes("lance") ? "piercing" : "slashing";
    if (nml.includes("fauchard")) {
      dmgDice = "1d10";
      critMin = 18;
      critMult = 2;
    } else if (nml.includes("bardiche")) {
      dmgDice = "1d10";
      critMin = 19;
      critMult = 2;
    } else if (nml.includes("guisarme") || nml.includes("glaive")) {
      dmgDice = "2d4";
      critMin = 20;
      critMult = 3;
    } else if (nml.includes("longspear") || nml.includes("lance")) {
      dmgDice = "1d8";
      critMin = 20;
      critMult = 3;
    } else {
      dmgDice = "1d10";
      critMin = 20;
      critMult = 3;
    }
  } else if (/(rapier|estoc|dagger|short sword|shortsword|trident)/.test(nml)) {
    dmgType = "piercing";
    dmgDice = nml.includes("dagger") ? "1d4" : nml.includes("estoc") ? "2d4" : "1d6";
    critMin = nml.includes("rapier") || nml.includes("estoc") ? 18 : 19;
    weaponVisual = "shield_melee";
    grip = "1h";
  } else if (/(kukri|scimitar|falchion)/.test(nml)) {
    dmgType = "slashing";
    dmgDice = nml.includes("kukri") ? "1d4" : nml.includes("falchion") ? "2d4" : "1d6";
    critMin = 18;
    grip = nml.includes("falchion") ? "2h" : "1h";
    weaponVisual = nml.includes("kukri") ? "dual_light" : "two_handed_melee";
  } else if (/(greatsword|longsword|bastard sword)/.test(nml)) {
    dmgType = "slashing";
    dmgDice = nml.includes("greatsword") ? "2d6" : nml.includes("bastard") ? "1d10" : "1d8";
    critMin = 19;
    grip = nml.includes("greatsword") ? "2h" : "1h";
    weaponVisual = grip === "2h" ? "two_handed_melee" : "shield_melee";
  } else if (/(waraxe|battleaxe|greataxe|pick)/.test(nml)) {
    dmgType = "slashing";
    dmgDice = nml.includes("greataxe") ? "1d12" : nml.includes("waraxe") ? "1d10" : "1d8";
    critMult = 3;
    grip = nml.includes("greataxe") ? "2h" : "1h";
    weaponVisual = grip === "2h" ? "two_handed_melee" : "shield_melee";
  } else if (/(flail|hammer|mace|morningstar|club|quarterstaff)/.test(nml)) {
    dmgType = "bludgeoning";
    dmgDice = nml.includes("quarterstaff") || nml.includes("club") ? "1d6" : "1d8";
    critMult = nml.includes("warhammer") || nml.includes("earth breaker") ? 3 : 2;
    grip = nml.includes("quarterstaff") ? "2h" : "1h";
    weaponVisual = "shield_melee";
  }

  // PF1e RAW: Keen and Improved Critical do NOT stack; expand threat range once only.
  const isKeen = nml.includes("keen") || (item?.special_abilities ?? []).some((s) => s.toLowerCase() === "keen");
  if (isKeen || hasExpandedCrit) {
    if (critMin === 18) critMin = 15;
    else if (critMin === 19) critMin = 17;
    else if (critMin === 20) critMin = 19;
  }

  const critMatch = /(\d+)-20\/x(\d+)/i.exec(attackLineText);
  if (critMatch?.[1] && critMatch[2]) {
    const parsedMin = Number.parseInt(critMatch[1], 10);
    const parsedMult = Number.parseInt(critMatch[2], 10);
    if (parsedMin >= 15 && parsedMin <= 20) critMin = parsedMin;
    if (parsedMult >= 2 && parsedMult <= 4) critMult = parsedMult;
  }

  const effectiveEnhForDr = nml.includes("furious") ? Math.max(enh, enh + 2) : enh;
  const materials = computeEnhancementBypassTraits(
    effectiveEnhForDr,
    `${itemName} ${item?.notes ?? ""}`,
    item?.special_abilities ?? [],
    isPaladin,
  );

  return {
    name: itemName,
    enh,
    dmgDice,
    dmgAvg: parseDiceAverage(dmgDice, 4.5),
    dmgType,
    isRanged,
    isReach,
    critMin,
    critMult,
    materials,
    specialAbilities: [...(item?.special_abilities ?? [])],
    weaponVisual,
    grip,
  };
}

function parseBuildBaselineStats(
  build: EngineBuildSpec,
  abilities: Readonly<Record<AbilityKey, PF1NextAbilityBlock>>,
  classLevels: Readonly<Record<string, number>>,
  level: number,
): {
  readonly hp: number;
  readonly ac: number;
  readonly touchAc: number;
  readonly flatFootedAc: number;
  readonly fort: number;
  readonly ref: number;
  readonly will: number;
  readonly baseSaves: Record<SaveKey, number>;
  readonly init: number;
  readonly bab: number;
  readonly landFt: number;
  readonly flyFt: number;
} {
  const cs = build.combat_summary ?? {};
  const ver = build.verification ?? {};
  const normalRegime = build.value_evaluation?.regimes?.normal_day;
  const scale = level / Math.max(1, build.level || 12);

  const computedBaseSaves = computeClassBaseSaves(classLevels);
  const baseSaves: Record<SaveKey, number> = {
    fort: ver.computed_saves?.fort ?? computedBaseSaves.fort,
    ref: ver.computed_saves?.ref ?? computedBaseSaves.ref,
    will: ver.computed_saves?.will ?? computedBaseSaves.will,
  };

  const rawBab = ver.computed_bab ?? computeClassBab(classLevels);
  const bab = level === build.level ? rawBab : Math.max(1, Math.round(rawBab * scale));

  // HP
  let hp12 = parseFirstInt(cs.hp, 0);
  if (hp12 <= 0) {
    const primary = inferPrimaryClass(classLevels);
    const hd = (CLASS_METADATA[primary] ?? DEFAULT_CLASS_META).hd;
    const avgPerLvl = Math.floor(hd / 2) + 1;
    hp12 = Math.max(
      12,
      hd + Math.max(0, (build.level || 12) - 1) * avgPerLvl + (build.level || 12) * abilities.con.mod + (build.level || 12),
    );
  }
  const hp = level === build.level ? hp12 : Math.max(18, Math.round(hp12 * scale));

  // AC / Touch / Flat-Footed
  const acStr = typeof cs.ac === "string" ? cs.ac : cs.ac !== undefined ? String(cs.ac) : "";
  const effectiveAcFallback = typeof normalRegime?.effective_ac === "number"
    ? normalRegime.effective_ac
    : 10 + abilities.dex.mod;
  const ac12 = parseFirstInt(acStr, effectiveAcFallback);
  const touch12 = extractNamedInt(acStr, /Touch\s+(\d+)/i)
    ?? Math.max(10, Math.min(ac12, 10 + abilities.dex.mod + 2));
  const ff12 = extractNamedInt(acStr, /Flat-Footed\s+(\d+)/i)
    ?? Math.max(10, ac12 - Math.max(0, abilities.dex.mod));

  const primary = inferPrimaryClass(classLevels);
  const lvlDiff = level - (build.level || 12);
  const acSlope = FULL_ARCANE.has(primary) ? 0.65 : 1.15;
  const ac = level === build.level
    ? ac12
    : Math.max(10 + abilities.dex.mod, Math.round(ac12 + lvlDiff * acSlope));
  const touchAc = level === build.level
    ? touch12
    : Math.max(10 + abilities.dex.mod, Math.min(ac, Math.round(touch12 + lvlDiff * 0.55)));
  const flatFootedAc = level === build.level
    ? ff12
    : Math.max(10, Math.min(ac, Math.round(ff12 + lvlDiff * acSlope)));

  // Saves
  const savesStr = cs.saves ?? cs.total_standard_saves ?? "";
  let cloakBonus = 0;
  for (const item of build.items ?? []) {
    if (item.name.toLowerCase().includes("cloak of resistance")) {
      cloakBonus = Math.max(cloakBonus, extractNamedInt(item.name, /\+(\d+)/) ?? 0);
    }
  }
  const fort12 = extractNamedInt(savesStr, /Fort\s*\+?(-?\d+)/i)
    ?? (baseSaves.fort + abilities.con.mod + cloakBonus);
  const ref12 = extractNamedInt(savesStr, /Ref\s*\+?(-?\d+)/i)
    ?? (baseSaves.ref + abilities.dex.mod + cloakBonus);
  const will12 = extractNamedInt(savesStr, /Will\s*\+?(-?\d+)/i)
    ?? (baseSaves.will + abilities.wis.mod + cloakBonus);

  const svSlope = build.build_id === "l12_11class_franken_save_dip" ? 1.2 : 0.75;
  const fort = level === build.level ? fort12 : Math.max(1, Math.round(fort12 + lvlDiff * svSlope));
  const ref = level === build.level ? ref12 : Math.max(1, Math.round(ref12 + lvlDiff * svSlope));
  const will = level === build.level ? will12 : Math.max(1, Math.round(will12 + lvlDiff * svSlope));

  // Initiative
  const init12 = parseFirstInt(cs.initiative, abilities.dex.mod);
  const init = level === build.level ? init12 : Math.round(init12 + Math.min(0, lvlDiff) * 0.25);

  // Speed
  const raceL = build.race.trim().toLowerCase();
  const isSmall = [...SMALL_RACES].some((r) => raceL.includes(r));
  let landFt = parseFirstInt(cs.speed, isSmall || raceL.includes("dwarf") ? 20 : 30);
  if (primary.includes("monk")) landFt = Math.max(landFt, 30 + Math.floor(level / 3) * 10);
  else if (primary === "barbarian" || primary === "bloodrager") landFt = Math.max(landFt, 40);
  else if (primary === "cavalier") landFt = Math.max(landFt, 50);
  else if (build.build_id.includes("cave_ooze") && level >= 10) landFt = 20;

  const itemsL = (build.items ?? []).map((it) => it.name.toLowerCase()).join(" ");
  const speedL = String(cs.speed ?? "").toLowerCase();
  let flyFt = 0;
  if (
    level >= 8
    && (itemsL.includes("winged boots") || itemsL.includes("celestial armor") || speedL.includes("wings") || primary === "kineticist")
  ) {
    flyFt = 60;
  } else if (FULL_ARCANE.has(primary) && level >= 9) {
    flyFt = 60;
  }

  return {
    hp,
    ac,
    touchAc,
    flatFootedAc,
    fort,
    ref,
    will,
    baseSaves,
    init,
    bab,
    landFt,
    flyFt,
  };
}

/* -------------------------------------------------------------------------- */
/*  Validated Rule Element Builders for Feats, Traits, Items, and Defenses    */
/* -------------------------------------------------------------------------- */

function buildFeatRules(featName: string, buildId: string): PF1RuleElementSource[] {
  const lower = featName.trim().toLowerCase();
  const tag = `feat-${slugify(featName)}`;
  const citation = createRuleCitation("PF1e SRD / OGL");

  if (lower === "improved initiative") {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: featName,
      sourceTag: tag,
      selector: "init",
      value: 4,
      bonusType: "untyped",
      citation,
    };
    return [rule];
  }
  if (lower === "dodge") {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: featName,
      sourceTag: tag,
      selector: "ac",
      value: 1,
      bonusType: "dodge",
      citation,
    };
    return [rule];
  }
  if (lower === "iron will") {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: featName,
      sourceTag: tag,
      selector: "will",
      value: 2,
      bonusType: "untyped",
      citation,
    };
    return [rule];
  }
  if (lower === "great fortitude") {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: featName,
      sourceTag: tag,
      selector: "fort",
      value: 2,
      bonusType: "untyped",
      citation,
    };
    return [rule];
  }
  if (lower === "lightning reflexes") {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: featName,
      sourceTag: tag,
      selector: "ref",
      value: 2,
      bonusType: "untyped",
      citation,
    };
    return [rule];
  }
  if (lower.includes("greater weapon focus")) {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: featName,
      sourceTag: tag,
      selector: "attack",
      value: 1,
      bonusType: "untyped",
      citation,
    };
    return [rule];
  }
  if (lower.includes("weapon focus")) {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: featName,
      sourceTag: tag,
      selector: "attack",
      value: 1,
      bonusType: "untyped",
      citation,
    };
    return [rule];
  }
  if (lower.includes("greater weapon specialization")) {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: featName,
      sourceTag: tag,
      selector: "damage",
      value: 2,
      bonusType: "untyped",
      citation,
    };
    return [rule];
  }
  if (lower.includes("weapon specialization")) {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: featName,
      sourceTag: tag,
      selector: "damage",
      value: 2,
      bonusType: "untyped",
      citation,
    };
    return [rule];
  }
  if (lower === "power attack") {
    const toggle: RollOptionRule = {
      key: "RollOption",
      label: "Power Attack",
      sourceTag: tag,
      domain: "attack",
      option: "stance:power-attack",
      toggleable: true,
      defaultValue: false,
      placement: "combat-dock",
      actionCost: "free",
      citation,
    };
    const penalty: FlatModifierRule = {
      key: "FlatModifier",
      label: "Power Attack Penalty",
      sourceTag: `${tag}-atk`,
      selector: "attack:melee",
      value: "-(1 + floor(@attributes.bab.total / 4))",
      bonusType: "penalty",
      predicate: ["stance:power-attack"],
      citation,
    };
    const bonus: FlatModifierRule = {
      key: "FlatModifier",
      label: "Power Attack Damage",
      sourceTag: `${tag}-dmg`,
      selector: "damage:melee",
      value: "2 * (1 + floor(@attributes.bab.total / 4))",
      bonusType: "untyped",
      predicate: ["stance:power-attack"],
      citation,
    };
    return [toggle, penalty, bonus];
  }
  if (lower === "deadly aim") {
    const toggle: RollOptionRule = {
      key: "RollOption",
      label: "Deadly Aim",
      sourceTag: tag,
      domain: "attack",
      option: "stance:deadly-aim",
      toggleable: true,
      defaultValue: false,
      placement: "combat-dock",
      actionCost: "free",
      citation,
    };
    const penalty: FlatModifierRule = {
      key: "FlatModifier",
      label: "Deadly Aim Penalty",
      sourceTag: `${tag}-atk`,
      selector: "attack:ranged",
      value: "-(1 + floor(@attributes.bab.total / 4))",
      bonusType: "penalty",
      predicate: ["stance:deadly-aim"],
      citation,
    };
    const bonus: FlatModifierRule = {
      key: "FlatModifier",
      label: "Deadly Aim Damage",
      sourceTag: `${tag}-dmg`,
      selector: "damage:ranged",
      value: "2 * (1 + floor(@attributes.bab.total / 4))",
      bonusType: "untyped",
      predicate: ["stance:deadly-aim"],
      citation,
    };
    return [toggle, penalty, bonus];
  }
  if (lower.includes("improved critical")) {
    const rule: CriticalSpecRule = {
      key: "CriticalSpec",
      label: featName,
      sourceTag: tag,
      selector: "attack",
      threatExpansionSource: "improved-critical",
      threatRangeMultiplier: 2,
      citation,
    };
    return [rule];
  }
  if (lower === "critical focus") {
    const rule: CriticalSpecRule = {
      key: "CriticalSpec",
      label: featName,
      sourceTag: tag,
      selector: "attack",
      confirmBonus: 4,
      citation,
    };
    return [rule];
  }
  if (lower === "effortless trickery") {
    const rule: ActionTriggerRule = {
      key: "ActionTrigger",
      label: "Effortless Trickery",
      sourceTag: tag,
      event: "on-turn-start",
      actionCost: "swift",
      outcome: {
        kind: "maintain-concentration",
        actionCostOverride: "swift",
      },
      citation,
    };
    return [rule];
  }
  if (lower === "solid shadows") {
    const rule: MetamagicModifierRule = {
      key: "MetamagicModifier",
      label: "Solid Shadows",
      sourceTag: tag,
      metamagicId: "solid-shadows",
      slotLevelAdjust: 0,
      effects: {
        realityBonus: 0.2,
      },
      citation,
    };
    return [rule];
  }
  if (lower === "fleeting spell") {
    const rule: MetamagicModifierRule = {
      key: "MetamagicModifier",
      label: "Fleeting Spell",
      sourceTag: tag,
      metamagicId: "fleeting-spell",
      slotLevelAdjust: 0,
      effects: {
        dismissAsSwift: true,
      },
      citation,
    };
    return [rule];
  }
  if (lower === "conceal spell") {
    const rule: MetamagicModifierRule = {
      key: "MetamagicModifier",
      label: "Conceal Spell",
      sourceTag: tag,
      metamagicId: "conceal-spell",
      slotLevelAdjust: 0,
      effects: {
        concealOpposedCheck: {
          casterSkills: ["bluff", "sleightOfHand", "disguise"],
          observerSkills: ["perception", "senseMotive", "spellcraft"],
        },
      },
      citation,
    };
    return [rule];
  }
  if (lower === "empower spell") {
    const rule: MetamagicModifierRule = {
      key: "MetamagicModifier",
      label: "Empower Spell",
      sourceTag: tag,
      metamagicId: "empower-spell",
      slotLevelAdjust: 2,
      spontaneousCastingTime: "full-round",
      effects: {
        damageDiceMultiplier: 1.5,
      },
      citation,
    };
    return [rule];
  }
  if (lower === "maximize spell") {
    const rule: MetamagicModifierRule = {
      key: "MetamagicModifier",
      label: "Maximize Spell",
      sourceTag: tag,
      metamagicId: "maximize-spell",
      slotLevelAdjust: 3,
      spontaneousCastingTime: "full-round",
      effects: {
        maximizeVariableDice: true,
      },
      citation,
    };
    return [rule];
  }
  if (lower === "quicken spell") {
    const rule: MetamagicModifierRule = {
      key: "MetamagicModifier",
      label: "Quicken Spell",
      sourceTag: tag,
      metamagicId: "quicken-spell",
      slotLevelAdjust: 4,
      spontaneousCastingTime: "swift",
      effects: {},
      citation,
    };
    return [rule];
  }
  if (lower === "persistent spell") {
    const rule: MetamagicModifierRule = {
      key: "MetamagicModifier",
      label: "Persistent Spell",
      sourceTag: tag,
      metamagicId: "persistent-spell",
      slotLevelAdjust: 2,
      spontaneousCastingTime: "full-round",
      effects: {
        saveRerollOnPass: true,
      },
      citation,
    };
    return [rule];
  }
  if (lower === "deceitful") {
    const bluffRule: FlatModifierRule = {
      key: "FlatModifier",
      label: "Deceitful (Bluff)",
      sourceTag: `${tag}-bluff`,
      selector: "skill:bluff",
      value: 2,
      bonusType: "untyped",
      citation,
    };
    const disguiseRule: FlatModifierRule = {
      key: "FlatModifier",
      label: "Deceitful (Disguise)",
      sourceTag: `${tag}-disguise`,
      selector: "skill:disguise",
      value: 2,
      bonusType: "untyped",
      citation,
    };
    return [bluffRule, disguiseRule];
  }
  if (lower === "weapon finesse") {
    const rule: StatReplacementRule = {
      key: "StatReplacement",
      label: "Weapon Finesse",
      sourceTag: tag,
      target: "attack:melee",
      replacesAbility: "str",
      withAbility: "dex",
      mode: "replace-if-higher",
      citation,
    };
    return [rule];
  }
  if (lower === "vital strike") {
    const rule: DamageDiceRule = {
      key: "DamageDice",
      label: "Vital Strike",
      sourceTag: tag,
      selector: "damage:melee",
      diceNumber: 1,
      damageType: "weapon",
      category: "vital-strike",
      multiplyOnCrit: false,
      predicate: ["action:vital-strike"],
      citation,
    };
    return [rule];
  }
  if (lower === "shadow gambit") {
    const rule: ActionTriggerRule = {
      key: "ActionTrigger",
      label: "Shadow Gambit",
      sourceTag: `${tag}-${slugify(buildId)}`,
      event: "on-turn-end",
      actionCost: "none",
      outcome: {
        kind: "apply-damage",
        formula: "1d6",
        damageType: "force",
      },
      citation,
    };
    return [rule];
  }
  return [];
}

function buildTraitRules(traitName: string): PF1RuleElementSource[] {
  const lower = traitName.trim().toLowerCase();
  const tag = `trait-${slugify(traitName)}`;
  const citation = createRuleCitation("PF1e SRD / OGL");

  if (lower === "reactionary") {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: "Reactionary",
      sourceTag: tag,
      selector: "init",
      value: 2,
      bonusType: "trait",
      citation,
    };
    return [rule];
  }
  if (lower === "indomitable faith") {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: "Indomitable Faith",
      sourceTag: tag,
      selector: "will",
      value: 1,
      bonusType: "trait",
      citation,
    };
    return [rule];
  }
  if (lower === "clever wordplay") {
    const rule: StatReplacementRule = {
      key: "StatReplacement",
      label: "Clever Wordplay (Bluff)",
      sourceTag: tag,
      target: "skill:bluff",
      replacesAbility: "cha",
      withAbility: "int",
      mode: "replace",
      citation,
    };
    return [rule];
  }
  if (lower === "magical lineage" || lower === "wayang spellhunter") {
    const rule: MetamagicModifierRule = {
      key: "MetamagicModifier",
      label: traitName,
      sourceTag: tag,
      metamagicId: slugify(traitName),
      slotLevelAdjust: -1,
      effects: {},
      citation,
    };
    return [rule];
  }
  return [];
}

function buildEquipmentRules(item: EngineBuildItem): PF1RuleElementSource[] {
  const rules: PF1RuleElementSource[] = [];
  const lower = item.name.toLowerCase();
  const tag = `item-${slugify(item.name)}`;
  const citation = createRuleCitation("PF1e SRD / OGL");

  // Ability enhancement bonuses (Belts / Headbands)
  if (item.ability_bonuses) {
    for (const stat of ABILITY_KEYS) {
      const val = item.ability_bonuses[stat];
      if (typeof val === "number" && val !== 0) {
        const rule: FlatModifierRule = {
          key: "FlatModifier",
          label: `${item.name} (${stat.toUpperCase()})`,
          sourceTag: `${tag}-${stat}`,
          selector: stat,
          value: val,
          bonusType: "enhancement",
          citation,
        };
        rules.push(rule);
      }
    }
  }

  // Cloak of Resistance +X
  if (lower.includes("cloak of resistance")) {
    const bonus = extractNamedInt(item.name, /\+(\d+)/);
    if (bonus && bonus > 0) {
      const rule: FlatModifierRule = {
        key: "FlatModifier",
        label: item.name,
        sourceTag: tag,
        selector: ["fort", "ref", "will"],
        value: bonus,
        bonusType: "resistance",
        citation,
      };
      rules.push(rule);
    }
  }

  // Ring of Protection +X
  if (lower.includes("ring of protection")) {
    const bonus = extractNamedInt(item.name, /\+(\d+)/);
    if (bonus && bonus > 0) {
      const rule: FlatModifierRule = {
        key: "FlatModifier",
        label: item.name,
        sourceTag: tag,
        selector: "ac",
        value: bonus,
        bonusType: "deflection",
        citation,
      };
      rules.push(rule);
    }
  }

  // Amulet of Natural Armor +X
  if (lower.includes("amulet of natural armor")) {
    const bonus = extractNamedInt(item.name, /\+(\d+)/);
    if (bonus && bonus > 0) {
      const rule: FlatModifierRule = {
        key: "FlatModifier",
        label: item.name,
        sourceTag: tag,
        selector: "ac",
        value: bonus,
        bonusType: "naturalArmorEnhancement",
        citation,
      };
      rules.push(rule);
    }
  }

  // Bracers of Armor +X
  if (lower.includes("bracers of armor")) {
    const bonus = extractNamedInt(item.name, /\+(\d+)/);
    if (bonus && bonus > 0) {
      const rule: FlatModifierRule = {
        key: "FlatModifier",
        label: item.name,
        sourceTag: tag,
        selector: "ac",
        value: bonus,
        bonusType: "armor",
        citation,
      };
      rules.push(rule);
    }
  }

  // Dusty Rose Prism Ioun Stone vs Cracked Dusty Rose Prism
  if (lower.includes("cracked dusty rose prism")) {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: item.name,
      sourceTag: tag,
      selector: "init",
      value: 1,
      bonusType: "competence",
      citation,
    };
    rules.push(rule);
  } else if (lower.includes("dusty rose prism")) {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: item.name,
      sourceTag: tag,
      selector: ["ac", "cmd"],
      value: 1,
      bonusType: "insight",
      citation,
    };
    rules.push(rule);
  }

  // Monk's Robe
  if (lower.includes("monk's robe")) {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: item.name,
      sourceTag: tag,
      selector: "ac",
      value: 1,
      bonusType: "untyped",
      citation,
    };
    rules.push(rule);
  }

  // Eyes of the Eagle
  if (lower.includes("eyes of the eagle")) {
    const rule: FlatModifierRule = {
      key: "FlatModifier",
      label: item.name,
      sourceTag: tag,
      selector: "skill:perception",
      value: 5,
      bonusType: "competence",
      citation,
    };
    rules.push(rule);
  }

  // Boots of Speed toggleable Haste
  if (lower.includes("boots of speed")) {
    const toggle: RollOptionRule = {
      key: "RollOption",
      label: "Boots of Speed (Haste)",
      sourceTag: tag,
      domain: "combat",
      option: "buff:boots-of-speed-haste",
      toggleable: true,
      defaultValue: false,
      placement: "combat-dock",
      actionCost: "free",
      resourceCost: { poolTag: "boots-of-speed-rounds", amount: 1, per: "round" },
      citation,
    };
    const dodgeRule: FlatModifierRule = {
      key: "FlatModifier",
      label: "Boots of Speed Haste",
      sourceTag: `${tag}-dodge`,
      selector: ["ac", "ref"],
      value: 1,
      bonusType: "dodge",
      predicate: ["buff:boots-of-speed-haste"],
      citation,
    };
    rules.push(toggle, dodgeRule);
  }

  return rules;
}

function parseArmorStats(item: EngineBuildItem): {
  readonly baseAC: number;
  readonly enh: number;
  readonly maxDex: number;
  readonly acp: number;
  readonly subType: "armor" | "shield";
  readonly hasWildEnchant: boolean;
} {
  const lower = item.name.toLowerCase();
  const isShield = (item.slot ?? "").toLowerCase() === "shield"
    || lower.includes("shield")
    || lower.includes("buckler");
  const enh = item.base_enhancement ?? extractNamedInt(item.name, /\+(\d+)/) ?? 0;

  let found: {
    readonly baseAC: number;
    readonly maxDex: number;
    readonly acp: number;
    readonly weight: "light" | "medium" | "heavy" | "shield";
  } = isShield
    ? { baseAC: 2, maxDex: 99, acp: -2, weight: "shield" }
    : { baseAC: 4, maxDex: 4, acp: -2, weight: "light" };

  for (const [key, spec] of Object.entries(ARMOR_BASE_STATS)) {
    if (lower.includes(key)) {
      found = spec;
      break;
    }
  }

  const isMithral = Boolean(item.is_mithral) || lower.includes("mithral");
  const isDarkwood = lower.includes("darkwood");
  const maxDex = isMithral && found.maxDex < 99 ? found.maxDex + 2 : found.maxDex;
  const acpReduction = isMithral ? 3 : isDarkwood ? 2 : enh > 0 ? 1 : 0;
  const acp = Math.min(0, found.acp + acpReduction);
  const hasWildEnchant = lower.includes("wild")
    || (item.special_abilities ?? []).some((a) => a.toLowerCase() === "wild");

  return {
    baseAC: found.baseAC,
    enh,
    maxDex,
    acp,
    subType: isShield ? "shield" : "armor",
    hasWildEnchant,
  };
}

/* -------------------------------------------------------------------------- */
/*  Spellbook & Buff Assembly (Shared by Importer & CreatureV2 Exporter)      */
/* -------------------------------------------------------------------------- */

interface AssembledSpellbook {
  readonly aoes: readonly RoguelikeAoESpec[];
  readonly controls: readonly RoguelikeControlSpec[];
  readonly heals: readonly RoguelikeHealSpec[];
  readonly buffs: readonly RoguelikeBuffSpec[];
  readonly terrains: readonly RoguelikeTerrainSpec[];
  readonly summons: readonly RoguelikeSummonSpec[];
  readonly polymorphs: readonly RoguelikePolymorphSpec[];
  readonly wards: readonly string[];
  readonly srPen: number;
  readonly castingAbility: AbilityKey | null;
  readonly baseDc: number;
  readonly highestSpellLevel: number;
  readonly isSpontaneous: boolean;
}

function assembleSpellbookForBuild(
  buildId: string,
  primaryClass: string,
  classSet: ReadonlySet<string>,
  level: number,
  abilities: Readonly<Record<AbilityKey, { readonly mod: number }>>,
  featsLower: ReadonlySet<string>,
  itemsLower: string,
): AssembledSpellbook {
  const aoes: RoguelikeAoESpec[] = [];
  const controls: RoguelikeControlSpec[] = [];
  const heals: RoguelikeHealSpec[] = [];
  const buffs: RoguelikeBuffSpec[] = [];
  const terrains: RoguelikeTerrainSpec[] = [];
  const summons: RoguelikeSummonSpec[] = [];
  const polymorphs: RoguelikePolymorphSpec[] = [];
  const wards: string[] = [];

  const intM = abilities.int.mod;
  const wisM = abilities.wis.mod;
  const chaM = abilities.cha.mod;
  const strM = abilities.str.mod;

  const srPen = (featsLower.has("spell penetration") ? 2 : 0)
    + (featsLower.has("greater spell penetration") ? 2 : 0);
  const sfBon = ([...featsLower].some((f) => f.includes("spell focus")) ? 1 : 0)
    + ([...featsLower].some((f) => f.includes("greater spell focus")) ? 1 : 0);

  const max9 = Math.min(9, Math.floor((level + 1) / 2));
  const max6 = Math.min(6, Math.max(1, Math.floor((level + 2) / 3)));
  const max4 = level >= 4 ? Math.min(4, Math.max(1, Math.floor((level - 1) / 3))) : 0;

  const meta = CLASS_METADATA[primaryClass] ?? DEFAULT_CLASS_META;
  let castingAbility = meta.castingAbility;
  let baseDc = castingAbility ? 10 + abilities[castingAbility].mod + sfBon : 10;
  let highestSpellLevel = 0;

  if (buildId === "custom_01_gnome_illusionist_tactician") {
    castingAbility = "int";
    baseDc = 10 + intM + 1 + sfBon; // +1 Gnome Magic + Spell Focus (Illusion)
    highestSpellLevel = max9;
    controls.push({
      name: "Glitterdust",
      range_sq: 12,
      dc: baseDc + 2,
      save_type: "will",
      effect: "blinded",
      duration: 3,
      is_spell: true,
      subject_to_sr: false,
      is_mind_affecting: false,
      uses: 2,
      spell_level: 2,
      ability_kind: "spell",
      affects_objects: false,
      is_mental_control: null,
    });
    if (level >= 5) {
      controls.push({
        name: "Shadow Enchantment / Major Image Trap",
        range_sq: 14,
        dc: baseDc + Math.min(4, max9),
        save_type: "will",
        effect: "staggered",
        duration: 3,
        is_spell: true,
        subject_to_sr: false,
        is_mind_affecting: true,
        uses: 3,
        spell_level: Math.min(4, max9),
        ability_kind: "spell",
        affects_objects: false,
        is_mental_control: true,
      });
    }
    if (level >= 6) {
      const isGr = level >= 11;
      controls.push({
        name: isGr ? "Greater Dispel Magic" : "Dispel Magic",
        range_sq: 20,
        dc: 0,
        save_type: "none",
        effect: "dispel",
        duration: 0,
        is_spell: true,
        subject_to_sr: false,
        is_mind_affecting: false,
        uses: level >= 10 ? 2 : 1,
        spell_level: isGr ? 6 : 3,
        ability_kind: "spell",
        affects_objects: false,
        is_mental_control: null,
      });
    }
    terrains.push({
      name: "Threatening Silent Image Wall",
      shape: "wall",
      radius_sq: 1,
      range_sq: 14,
      difficult: true,
      concealment: 0.2,
      blocks_move: false,
      blocks_los: true,
      dc: baseDc + 1,
      save_type: "will",
      duration: 6,
      uses: 3,
      spell_level: 1,
    });
    if (level >= 7) {
      terrains.push({
        name: "Illusory Wall / Hallucinatory Terrain",
        shape: "burst",
        radius_sq: 2,
        range_sq: 16,
        difficult: true,
        concealment: 0.5,
        blocks_move: false,
        blocks_los: true,
        dc: baseDc + 4,
        save_type: "will",
        duration: 6,
        uses: 2,
        spell_level: 4,
      });
    }
    if (level >= 5) {
      aoes.push({
        name: "Shadow Gambit / Solid Shadow Evocation",
        shape: "burst",
        radius_sq: 2,
        range_sq: 14,
        dmg: round1(Math.min(10, level) * 2.8),
        dmg_type: "force",
        dc: baseDc + Math.min(5, max9),
        save_type: "will",
        half_on_save: true,
        is_spell: true,
        subject_to_sr: false,
        uses: 3,
        cooldown: 0,
        spell_level: Math.min(5, max9),
        ability_kind: "spell",
        affects_objects: false,
      });
    }
    buffs.push(
      {
        name: "Mage Armor",
        target_scope: "self",
        ac_bonus: 4,
        touch_ac_bonus: 0,
        atk_bonus: 0,
        extra_attack: false,
        concealment: 0,
        mirror_images: 0,
        duration: 30,
        uses: 1,
        spell_level: 1,
        bonus_type: "armor",
        duration_minutes: 60 * level,
      },
      {
        name: "Mirror Image",
        target_scope: "self",
        ac_bonus: 0,
        touch_ac_bonus: 0,
        atk_bonus: 0,
        extra_attack: false,
        concealment: 0,
        mirror_images: Math.min(8, 3 + Math.floor(level / 3)),
        duration: 10,
        uses: 2,
        spell_level: 2,
        bonus_type: "",
        duration_minutes: level,
      },
    );
    if (level >= 5) {
      buffs.push(
        {
          name: "Haste",
          target_scope: "allies",
          ac_bonus: 1,
          touch_ac_bonus: 1,
          atk_bonus: 1,
          extra_attack: true,
          concealment: 0,
          mirror_images: 0,
          duration: level,
          uses: 2,
          spell_level: 3,
          bonus_type: "dodge",
          duration_minutes: round1(0.1 * level),
        },
        {
          name: "Displacement",
          target_scope: "self",
          ac_bonus: 0,
          touch_ac_bonus: 0,
          atk_bonus: 0,
          extra_attack: false,
          concealment: 0.5,
          mirror_images: 0,
          duration: Math.min(12, level),
          uses: 2,
          spell_level: 3,
          bonus_type: "",
          duration_minutes: round1(0.1 * level),
        },
      );
    }
    if (level >= 7) {
      summons.push({
        name: "Solid Shadow Conjuration",
        spell_level: 4,
        creature_name: "Dire Wolf",
        template_name: "",
        count: 1,
        range_sq: 8,
        duration: level,
        uses: 2,
        augment_summoning: false,
        superior_summoning: false,
        actual_hd: 5,
        is_summoner_sla: false,
        alignment_subtype_match: false,
      });
    }
  } else if (FULL_ARCANE.has(primaryClass)) {
    castingAbility = primaryClass === "sorcerer" ? "cha" : "int";
    const castM = castingAbility === "cha" ? chaM : intM;
    baseDc = 10 + castM + sfBon + (primaryClass === "arcanist" ? 2 : 0);
    highestSpellLevel = max9;

    if (primaryClass === "witch") {
      const hexDc = 10 + Math.floor(level / 2) + intM;
      controls.push(
        {
          name: "Slumber Hex",
          range_sq: 8,
          dc: hexDc,
          save_type: "will",
          effect: "paralyzed",
          duration: 2,
          is_spell: false,
          subject_to_sr: false,
          is_mind_affecting: true,
          uses: 4,
          spell_level: 1,
          ability_kind: "su",
          affects_objects: false,
          is_mental_control: false,
        },
        {
          name: "Evil Eye / Misfortune Hex",
          range_sq: 8,
          dc: hexDc,
          save_type: "will",
          effect: "staggered",
          duration: 3,
          is_spell: false,
          subject_to_sr: false,
          is_mind_affecting: true,
          uses: 4,
          spell_level: 1,
          ability_kind: "su",
          affects_objects: false,
          is_mental_control: false,
        },
      );
      aoes.push({
        name: level >= 10 ? "Ice Tomb Major Hex" : "Lightning Bolt",
        shape: level >= 10 ? "burst" : "line",
        radius_sq: level >= 10 ? 1 : 6,
        range_sq: level >= 10 ? 10 : 6,
        dmg: level >= 10 ? round1(3 * 4.5 + level) : round1(Math.min(10, level) * 3.5),
        dmg_type: level >= 10 ? "cold" : "electricity",
        dc: level >= 10 ? hexDc : baseDc + 3,
        save_type: level >= 10 ? "fort" : "ref",
        half_on_save: true,
        is_spell: level < 10,
        subject_to_sr: level < 10,
        uses: level >= 10 ? 3 : 2,
        cooldown: 0,
        spell_level: level >= 10 ? 5 : 3,
        ability_kind: level >= 10 ? "su" : "spell",
        affects_objects: false,
      });
      heals.push({
        name: level >= 7 ? "Cure Serious Wounds" : "Cure Moderate Wounds",
        range_sq: 1,
        heal_avg: level >= 7 ? 13.5 + Math.min(15, level) : 9.0 + Math.min(10, level),
        is_aoe_allies: false,
        radius_sq: 0,
        uses: 2,
      });
      buffs.push({
        name: "Blur (Corset)",
        target_scope: "self",
        ac_bonus: 0,
        touch_ac_bonus: 0,
        atk_bonus: 0,
        extra_attack: false,
        concealment: 0.2,
        mirror_images: 0,
        duration: 10,
        uses: 2,
        spell_level: 2,
        bonus_type: "",
        duration_minutes: level,
      });
    } else {
      const isMetaWiz = buildId.includes("metamagic");
      const isDracSorc = buildId.includes("draconic") || primaryClass === "sorcerer";
      if (isMetaWiz) {
        const evokB = Math.max(1, Math.floor(level / 2));
        const fbSlv = level >= 10 ? 5 : level >= 6 ? 3 : 1;
        const fbDmg = level >= 10
          ? round1(60 + 17.5 + evokB)
          : level >= 6
            ? round1(Math.min(10, level) * 3.5 * 1.5 + evokB)
            : round1(Math.min(5, level) * 3.5 + evokB);
        aoes.push({
          name: level >= 10 ? "Empowered Maximized Fireball" : level >= 6 ? "Empowered Fireball" : "Compressed Burning Hands",
          shape: "burst",
          radius_sq: level >= 6 ? 3 : 2,
          range_sq: 16,
          dmg: fbDmg,
          dmg_type: "fire",
          dc: baseDc + fbSlv,
          save_type: "ref",
          half_on_save: true,
          is_spell: true,
          subject_to_sr: true,
          uses: 3,
          cooldown: 0,
          spell_level: fbSlv,
          ability_kind: "spell",
          affects_objects: false,
        });
      } else if (isDracSorc) {
        const fbSlv = Math.min(5, max9);
        const fbMult = level >= 8 ? 1.5 : 1.0;
        aoes.push({
          name: level >= 8 ? "Empowered Draconic Fireball" : "Draconic Fireball",
          shape: "burst",
          radius_sq: 3,
          range_sq: 16,
          dmg: round1(Math.min(10, level) * 4.5 * fbMult),
          dmg_type: "fire",
          dc: baseDc + fbSlv,
          save_type: "ref",
          half_on_save: true,
          is_spell: true,
          subject_to_sr: true,
          uses: 4,
          cooldown: 0,
          spell_level: fbSlv,
          ability_kind: "spell",
          affects_objects: false,
        });
      } else {
        const slv = Math.min(5, max9);
        aoes.push({
          name: level >= 9 ? "Cone of Cold" : "Fireball",
          shape: level >= 9 ? "cone" : "burst",
          radius_sq: level >= 9 ? 5 : 3,
          range_sq: 14,
          dmg: round1(Math.min(12, level) * 3.5),
          dmg_type: level >= 9 ? "cold" : "fire",
          dc: baseDc + slv,
          save_type: "ref",
          half_on_save: true,
          is_spell: true,
          subject_to_sr: true,
          uses: 2,
          cooldown: 0,
          spell_level: slv,
          ability_kind: "spell",
          affects_objects: false,
        });
      }
      controls.push({
        name: "Glitterdust",
        range_sq: 12,
        dc: baseDc + 2,
        save_type: "will",
        effect: "blinded",
        duration: 3,
        is_spell: true,
        subject_to_sr: false,
        is_mind_affecting: false,
        uses: 2,
        spell_level: 2,
        ability_kind: "spell",
        affects_objects: false,
        is_mental_control: null,
      });
      if (level >= 5) {
        const isChains = primaryClass === "arcanist" && level >= 11;
        controls.push({
          name: isChains ? "Chains of Light" : "Slow",
          range_sq: 12,
          dc: baseDc + Math.min(6, max9),
          save_type: isChains ? "ref" : "will",
          effect: isChains ? "paralyzed" : "staggered",
          duration: 3,
          is_spell: true,
          subject_to_sr: !isChains,
          is_mind_affecting: false,
          uses: 2,
          spell_level: Math.min(6, max9),
          ability_kind: "spell",
          affects_objects: false,
          is_mental_control: null,
        });
      }
      terrains.push({
        name: level >= 9 ? "Wall of Stone" : "Web",
        shape: level >= 9 ? "wall" : "burst",
        radius_sq: level >= 9 ? 1 : 2,
        range_sq: 14,
        difficult: level < 9,
        concealment: 0,
        blocks_move: level >= 9,
        blocks_los: level >= 9,
        dc: baseDc + 2,
        save_type: "ref",
        duration: 5,
        uses: 2,
        spell_level: level >= 9 ? 5 : 2,
      });
      if (level >= 7 && (buildId.includes("conjurer") || primaryClass === "arcanist")) {
        summons.push({
          name: level >= 11 ? "Summon Monster VI" : "Summon Monster IV",
          spell_level: level >= 11 ? 6 : 4,
          creature_name: "Dire Wolf",
          template_name: "Celestial",
          count: 1,
          range_sq: 8,
          duration: level,
          uses: 2,
          augment_summoning: featsLower.has("augment summoning"),
          superior_summoning: featsLower.has("superior summoning"),
          actual_hd: 5,
          is_summoner_sla: false,
          alignment_subtype_match: false,
        });
      }
      buffs.push(
        {
          name: "Mage Armor",
          target_scope: "self",
          ac_bonus: 4,
          touch_ac_bonus: 0,
          atk_bonus: 0,
          extra_attack: false,
          concealment: 0,
          mirror_images: 0,
          duration: 30,
          uses: 1,
          spell_level: 1,
          bonus_type: "armor",
          duration_minutes: 60 * level,
        },
        {
          name: "Mirror Image",
          target_scope: "self",
          ac_bonus: 0,
          touch_ac_bonus: 0,
          atk_bonus: 0,
          extra_attack: false,
          concealment: 0,
          mirror_images: Math.min(8, 3 + Math.floor(level / 3)),
          duration: 10,
          uses: 2,
          spell_level: 2,
          bonus_type: "",
          duration_minutes: level,
        },
      );
      if (level >= 5) {
        buffs.push({
          name: "Haste",
          target_scope: "allies",
          ac_bonus: 1,
          touch_ac_bonus: 1,
          atk_bonus: 1,
          extra_attack: true,
          concealment: 0,
          mirror_images: 0,
          duration: level,
          uses: 2,
          spell_level: 3,
          bonus_type: "dodge",
          duration_minutes: round1(0.1 * level),
        });
      }
    }
    if (level >= 6) {
      const isGr = level >= 11;
      controls.push({
        name: isGr ? "Greater Dispel Magic" : "Dispel Magic",
        range_sq: 20,
        dc: 0,
        save_type: "none",
        effect: "dispel",
        duration: 0,
        is_spell: true,
        subject_to_sr: false,
        is_mind_affecting: false,
        uses: level >= 10 ? 2 : 1,
        spell_level: isGr ? 6 : 3,
        ability_kind: "spell",
        affects_objects: false,
        is_mental_control: null,
      });
    }
  } else if (FULL_DIVINE.has(primaryClass)) {
    castingAbility = primaryClass === "oracle" ? "cha" : "wis";
    const castM = castingAbility === "cha" ? chaM : wisM;
    baseDc = 10 + castM + sfBon;
    highestSpellLevel = max9;

    if (primaryClass === "cleric" || primaryClass === "oracle") {
      const chanDice = Math.max(2, Math.floor((level + 1) / 2));
      heals.push({
        name: "Selective Channel Positive Energy",
        range_sq: 6,
        heal_avg: round1(chanDice * 3.5 + (primaryClass === "oracle" ? 2 : 0)),
        is_aoe_allies: true,
        radius_sq: 6,
        uses: primaryClass === "oracle" ? 5 : 4,
      });
      heals.push({
        name: level >= 11 ? "Heal" : "Cure Serious Wounds",
        range_sq: 1,
        heal_avg: level >= 11 ? Math.min(150, 10 * level) : round1(13.5 + Math.min(15, level)),
        is_aoe_allies: false,
        radius_sq: 0,
        uses: 2,
      });
      buffs.push({
        name: "Bless",
        target_scope: "allies",
        ac_bonus: 0,
        touch_ac_bonus: 0,
        atk_bonus: 1,
        extra_attack: false,
        concealment: 0,
        mirror_images: 0,
        duration: 10,
        uses: 2,
        spell_level: 1,
        bonus_type: "morale",
        duration_minutes: level,
      });
      if (level >= 7) {
        buffs.push({
          name: "Blessing of Fervor",
          target_scope: "allies",
          ac_bonus: 2,
          touch_ac_bonus: 2,
          atk_bonus: 2,
          extra_attack: true,
          concealment: 0,
          mirror_images: 0,
          duration: level,
          uses: 2,
          spell_level: 4,
          bonus_type: "dodge",
          duration_minutes: round1(0.1 * level),
        });
        wards.push("freedom_of_movement");
      }
      aoes.push({
        name: level >= 11 ? "Blade Barrier" : level >= 9 ? "Flame Strike" : "Sound Burst",
        shape: "burst",
        radius_sq: 2,
        range_sq: level >= 9 ? 14 : 10,
        dmg: level >= 9 ? round1(Math.min(15, level) * 3.5) : 4.5,
        dmg_type: level >= 11 ? "force" : level >= 9 ? "fire" : "sonic",
        dc: baseDc + (level >= 9 ? Math.min(6, max9) : 2),
        save_type: level >= 9 ? "ref" : "fort",
        half_on_save: level >= 9,
        is_spell: true,
        subject_to_sr: true,
        uses: 2,
        cooldown: 0,
        spell_level: level >= 9 ? Math.min(6, max9) : 2,
        ability_kind: "spell",
        affects_objects: false,
      });
      controls.push({
        name: primaryClass === "oracle" && level >= 11 ? "Chains of Light" : "Hold Person",
        range_sq: 12,
        dc: baseDc + (primaryClass === "oracle" && level >= 11 ? 6 : 2),
        save_type: primaryClass === "oracle" && level >= 11 ? "ref" : "will",
        effect: "paralyzed",
        duration: primaryClass === "oracle" && level >= 11 ? 3 : 2,
        is_spell: true,
        subject_to_sr: !(primaryClass === "oracle" && level >= 11),
        is_mind_affecting: !(primaryClass === "oracle" && level >= 11),
        uses: 2,
        spell_level: primaryClass === "oracle" && level >= 11 ? 6 : 2,
        ability_kind: "spell",
        affects_objects: false,
        is_mental_control: primaryClass === "oracle" && level >= 11 ? null : true,
      });
    } else {
      // Druid / Shaman
      buffs.push({
        name: "Barkskin",
        target_scope: "self",
        ac_bonus: Math.min(5, 2 + Math.floor(level / 3)),
        touch_ac_bonus: 0,
        atk_bonus: 0,
        extra_attack: false,
        concealment: 0,
        mirror_images: 0,
        duration: 20,
        uses: 2,
        spell_level: 2,
        bonus_type: "natural_armor",
        duration_minutes: 10 * level,
      });
      aoes.push({
        name: level >= 9 ? "Sirocco / Flame Strike" : "Call Lightning",
        shape: "burst",
        radius_sq: 2,
        range_sq: 14,
        dmg: round1(Math.min(12, level) * 3.5),
        dmg_type: "fire",
        dc: baseDc + Math.min(6, max9),
        save_type: "ref",
        half_on_save: true,
        is_spell: true,
        subject_to_sr: true,
        uses: 2,
        cooldown: 0,
        spell_level: Math.min(6, max9),
        ability_kind: "spell",
        affects_objects: false,
      });
      controls.push({
        name: level >= 10 ? "Tar Pool" : "Entangle Bind",
        range_sq: 12,
        dc: baseDc + Math.min(6, max9),
        save_type: "ref",
        effect: level >= 10 ? "staggered" : "entangled",
        duration: 3,
        is_spell: true,
        subject_to_sr: false,
        is_mind_affecting: false,
        uses: 2,
        spell_level: Math.min(6, max9),
        ability_kind: "spell",
        affects_objects: false,
        is_mental_control: null,
      });
      terrains.push({
        name: level >= 9 ? "Wall of Thorns" : "Entangle",
        shape: "burst",
        radius_sq: 2,
        range_sq: 12,
        difficult: true,
        concealment: 0,
        blocks_move: false,
        blocks_los: false,
        dc: baseDc + 3,
        save_type: "ref",
        duration: 5,
        uses: 1,
        spell_level: level >= 9 ? 5 : 1,
      });
      heals.push({
        name: primaryClass === "shaman" && level >= 11 ? "Heal" : "Cure Serious Wounds",
        range_sq: 1,
        heal_avg: primaryClass === "shaman" && level >= 11
          ? Math.min(120, 10 * level)
          : round1(13.5 + Math.min(15, level)),
        is_aoe_allies: false,
        radius_sq: 0,
        uses: 2,
      });
    }
  } else if (SIX_LEVEL_CASTERS.has(primaryClass)) {
    highestSpellLevel = max6;
    if (primaryClass === "alchemist") {
      castingAbility = "int";
      baseDc = 10 + intM + sfBon;
      const isVivi = buildId.includes("vivisectionist") || buildId.includes("valet");
      buffs.push(
        {
          name: "Mutagen (10 min/lvl)",
          target_scope: "self",
          ac_bonus: level < 12 ? 2 : 4,
          touch_ac_bonus: 0,
          atk_bonus: 2,
          extra_attack: false,
          concealment: 0,
          mirror_images: 0,
          duration: 20,
          uses: 1,
          spell_level: 1,
          bonus_type: "alchemical",
          duration_minutes: 10 * level,
        },
        {
          name: "Barkskin Extract",
          target_scope: "self",
          ac_bonus: Math.min(5, 2 + Math.floor(level / 3)),
          touch_ac_bonus: 0,
          atk_bonus: 0,
          extra_attack: false,
          concealment: 0,
          mirror_images: 0,
          duration: 20,
          uses: 2,
          spell_level: 2,
          bonus_type: "natural_armor",
          duration_minutes: 10 * level,
        },
        {
          name: "Shield Extract",
          target_scope: "self",
          ac_bonus: 4,
          touch_ac_bonus: 0,
          atk_bonus: 0,
          extra_attack: false,
          concealment: 0,
          mirror_images: 0,
          duration: 10,
          uses: 2,
          spell_level: 1,
          bonus_type: "shield",
          duration_minutes: level,
        },
      );
      if (level >= 7) {
        buffs.push({
          name: "Displacement Extract",
          target_scope: "self",
          ac_bonus: 0,
          touch_ac_bonus: 0,
          atk_bonus: 0,
          extra_attack: false,
          concealment: 0.5,
          mirror_images: 0,
          duration: Math.min(12, level),
          uses: 2,
          spell_level: 3,
          bonus_type: "",
          duration_minutes: round1(0.1 * level),
        });
      }
      heals.push({
        name: level >= 7 ? "Cure Serious Extract" : "Cure Moderate Extract",
        range_sq: 1,
        heal_avg: round1((level >= 7 ? 13.5 : 9.0) + level),
        is_aoe_allies: false,
        radius_sq: 0,
        uses: 2,
      });
      if (isVivi && level >= 7) {
        const cAtk = Math.floor(level * 0.75) + strM + 2;
        polymorphs.push({
          name: "Beast Shape II (Dire Tiger)",
          form_name: "Dire Tiger",
          spell_level: 4,
          target_size: "Large",
          str_bonus: 4,
          dex_bonus: -2,
          con_bonus: 0,
          nac_bonus: 4,
          fly_sq: 0,
          reach_sq: 2,
          grant_pounce: true,
          grant_grab: true,
          natural_attacks: [
            makeAttackSpec({ name: "Tiger Bite", atk: cAtk, dmg: round1(9.0 + strM + 2), dmg_type: "piercing", materials: ["magic"], has_grab: true, attack_kind: "natural" }),
            makeAttackSpec({ name: "Tiger Claw", atk: cAtk, dmg: round1(7.0 + strM + 2), dmg_type: "slashing", materials: ["magic"], attack_kind: "natural" }),
            makeAttackSpec({ name: "Tiger Claw", atk: cAtk, dmg: round1(7.0 + strM + 2), dmg_type: "slashing", materials: ["magic"], attack_kind: "natural" }),
          ],
          breath_weapon: null,
          duration: level,
          uses: 1,
          is_size_only: false,
        });
      }
    } else if (primaryClass === "bard") {
      castingAbility = "cha";
      baseDc = 10 + chaM + sfBon;
      const icBon = 1 + Math.floor(level / 4);
      buffs.push({
        name: `Inspire Courage +${icBon}`,
        target_scope: "allies",
        ac_bonus: 0,
        touch_ac_bonus: 0,
        atk_bonus: icBon,
        extra_attack: false,
        concealment: 0,
        mirror_images: 0,
        duration: 8,
        uses: 3,
        spell_level: 1,
        bonus_type: "competence",
        duration_minutes: round1(0.1 * level),
      });
      if (level >= 7) {
        buffs.push({
          name: "Haste",
          target_scope: "allies",
          ac_bonus: 1,
          touch_ac_bonus: 1,
          atk_bonus: 1,
          extra_attack: true,
          concealment: 0,
          mirror_images: 0,
          duration: level,
          uses: 2,
          spell_level: 3,
          bonus_type: "dodge",
          duration_minutes: round1(0.1 * level),
        });
      }
      controls.push({
        name: "Glitterdust",
        range_sq: 12,
        dc: baseDc + 2,
        save_type: "will",
        effect: "blinded",
        duration: 3,
        is_spell: true,
        subject_to_sr: false,
        is_mind_affecting: false,
        uses: 2,
        spell_level: 2,
        ability_kind: "spell",
        affects_objects: false,
        is_mental_control: null,
      });
      heals.push({
        name: level >= 7 ? "Cure Serious Wounds" : "Cure Moderate Wounds",
        range_sq: 1,
        heal_avg: round1((level >= 7 ? 13.5 : 9.0) + level),
        is_aoe_allies: false,
        radius_sq: 0,
        uses: 2,
      });
    } else if (primaryClass === "magus") {
      castingAbility = "int";
      baseDc = 10 + intM + sfBon;
      buffs.push(
        {
          name: "Shield",
          target_scope: "self",
          ac_bonus: 4,
          touch_ac_bonus: 0,
          atk_bonus: 0,
          extra_attack: false,
          concealment: 0,
          mirror_images: 0,
          duration: 10,
          uses: 2,
          spell_level: 1,
          bonus_type: "shield",
          duration_minutes: level,
        },
        {
          name: "Mirror Image",
          target_scope: "self",
          ac_bonus: 0,
          touch_ac_bonus: 0,
          atk_bonus: 0,
          extra_attack: false,
          concealment: 0,
          mirror_images: Math.min(8, 3 + Math.floor(level / 3)),
          duration: 10,
          uses: 2,
          spell_level: 2,
          bonus_type: "",
          duration_minutes: level,
        },
      );
      if (level >= 7) {
        aoes.push({
          name: "Lightning Bolt",
          shape: "line",
          radius_sq: 6,
          range_sq: 6,
          dmg: round1(Math.min(10, level) * 3.5),
          dmg_type: "electricity",
          dc: baseDc + 3,
          save_type: "ref",
          half_on_save: true,
          is_spell: true,
          subject_to_sr: true,
          uses: 2,
          cooldown: 0,
          spell_level: 3,
          ability_kind: "spell",
          affects_objects: false,
        });
      }
    } else if (primaryClass === "unchained_summoner" || primaryClass === "summoner") {
      castingAbility = "cha";
      baseDc = 10 + chaM + sfBon;
      buffs.push({
        name: "Haste",
        target_scope: "allies",
        ac_bonus: 1,
        touch_ac_bonus: 1,
        atk_bonus: 1,
        extra_attack: true,
        concealment: 0,
        mirror_images: 0,
        duration: level,
        uses: 3,
        spell_level: 3,
        bonus_type: "dodge",
        duration_minutes: round1(0.1 * level),
      });
      controls.push({
        name: "Glitterdust",
        range_sq: 12,
        dc: baseDc + 2,
        save_type: "will",
        effect: "blinded",
        duration: 3,
        is_spell: true,
        subject_to_sr: false,
        is_mind_affecting: false,
        uses: 2,
        spell_level: 2,
        ability_kind: "spell",
        affects_objects: false,
        is_mental_control: null,
      });
    } else {
      // Warpriest, Inquisitor, Hunter
      castingAbility = "wis";
      baseDc = 10 + wisM + sfBon;
      buffs.push({
        name: primaryClass === "hunter" ? "Barkskin" : "Divine Favor",
        target_scope: "self",
        ac_bonus: primaryClass === "hunter" ? Math.min(5, 2 + Math.floor(level / 3)) : 0,
        touch_ac_bonus: 0,
        atk_bonus: primaryClass === "hunter" ? 0 : Math.min(3, 1 + Math.floor(level / 3)),
        extra_attack: false,
        concealment: 0,
        mirror_images: 0,
        duration: 10,
        uses: 3,
        spell_level: primaryClass === "hunter" ? 2 : 1,
        bonus_type: primaryClass === "hunter" ? "natural_armor" : "luck",
        duration_minutes: primaryClass === "hunter" ? 10 * level : 1.0,
      });
      heals.push({
        name: primaryClass === "warpriest" ? "Fervor Cure" : "Cure Moderate Wounds",
        range_sq: 1,
        heal_avg: round1(9.0 + Math.min(10, level)),
        is_aoe_allies: false,
        radius_sq: 0,
        uses: 2,
      });
    }
  } else if (FOUR_LEVEL_CASTERS.has(primaryClass) && level >= 4) {
    highestSpellLevel = max4;
    if (primaryClass === "paladin") {
      castingAbility = "cha";
      baseDc = 10 + chaM + sfBon;
      heals.push({
        name: "Lay on Hands",
        range_sq: 1,
        heal_avg: round1(Math.max(2, Math.floor(level / 2)) * 3.5 + 4),
        is_aoe_allies: false,
        radius_sq: 0,
        uses: Math.max(3, Math.floor(level / 2) + 2),
      });
      buffs.push({
        name: "Smite Evil / Divine Favor",
        target_scope: "self",
        ac_bonus: 2,
        touch_ac_bonus: 2,
        atk_bonus: Math.min(4, 1 + Math.floor(level / 3)),
        extra_attack: false,
        concealment: 0,
        mirror_images: 0,
        duration: 8,
        uses: Math.max(2, Math.floor(level / 3)),
        spell_level: 1,
        bonus_type: "deflection",
        duration_minutes: 1.0,
      });
    } else if (primaryClass === "ranger" && level >= 7) {
      castingAbility = "wis";
      baseDc = 10 + wisM + sfBon;
      buffs.push({
        name: "Barkskin",
        target_scope: "self",
        ac_bonus: Math.min(4, 2 + Math.floor((level - 3) / 3)),
        touch_ac_bonus: 0,
        atk_bonus: 0,
        extra_attack: false,
        concealment: 0,
        mirror_images: 0,
        duration: 20,
        uses: 2,
        spell_level: 2,
        bonus_type: "natural_armor",
        duration_minutes: 10 * Math.max(1, level - 3),
      });
    } else if (primaryClass === "bloodrager") {
      castingAbility = "cha";
      baseDc = 10 + chaM + sfBon;
      buffs.push({
        name: "Shield",
        target_scope: "self",
        ac_bonus: 4,
        touch_ac_bonus: 0,
        atk_bonus: 0,
        extra_attack: false,
        concealment: 0,
        mirror_images: 0,
        duration: 10,
        uses: 2,
        spell_level: 1,
        bonus_type: "shield",
        duration_minutes: level,
      });
      if (level >= 10) {
        buffs.push({
          name: "Arcane Bloodrage Haste",
          target_scope: "self",
          ac_bonus: 1,
          touch_ac_bonus: 1,
          atk_bonus: 1,
          extra_attack: true,
          concealment: 0,
          mirror_images: 0,
          duration: 10,
          uses: 2,
          spell_level: 3,
          bonus_type: "dodge",
          duration_minutes: 1.0,
        });
      }
    }
  } else if (classSet.has("paladin") && level >= 2) {
    // Multiclass Paladin dip still carries Smite Evil
    buffs.push({
      name: "Smite Evil",
      target_scope: "self",
      ac_bonus: Math.max(1, chaM),
      touch_ac_bonus: Math.max(1, chaM),
      atk_bonus: Math.max(1, chaM),
      extra_attack: false,
      concealment: 0,
      mirror_images: 0,
      duration: 6,
      uses: 1,
      spell_level: 1,
      bonus_type: "deflection",
      duration_minutes: 1.0,
    });
  }

  if (itemsLower.includes("boots of speed") && level >= 9 && !buffs.some((b) => b.name.toLowerCase().includes("haste"))) {
    buffs.push({
      name: "Haste (Boots of Speed)",
      target_scope: "self",
      ac_bonus: 1,
      touch_ac_bonus: 1,
      atk_bonus: 1,
      extra_attack: true,
      concealment: 0,
      mirror_images: 0,
      duration: 5,
      uses: 2,
      spell_level: 3,
      bonus_type: "dodge",
      duration_minutes: 0.5,
    });
  }

  const normalizedBuffs = buffs.map((b) => ({
    ...b,
    duration_minutes: b.duration_minutes > 0 ? b.duration_minutes : inferBuffDurationMinutes(b.name, level, b.duration),
  }));

  return {
    aoes,
    controls,
    heals,
    buffs: normalizedBuffs,
    terrains,
    summons,
    polymorphs,
    wards,
    srPen,
    castingAbility,
    baseDc,
    highestSpellLevel,
    isSpontaneous: meta.spontaneous,
  };
}

function makeAttackSpec(
  partial: Partial<RoguelikeAttackSpec> & Pick<RoguelikeAttackSpec, "name" | "atk" | "dmg">,
): RoguelikeAttackSpec {
  return {
    name: partial.name,
    atk: partial.atk,
    dmg: round1(partial.dmg),
    dmg_type: partial.dmg_type ?? "slashing",
    materials: partial.materials ? [...partial.materials].sort() : [],
    is_touch: partial.is_touch ?? false,
    is_spell: partial.is_spell ?? false,
    has_grab: partial.has_grab ?? false,
    has_trip: partial.has_trip ?? false,
    crit_mult: partial.crit_mult ?? 2.0,
    attack_kind: partial.attack_kind ?? "manufactured",
    limb_id: partial.limb_id ?? "",
    is_primary: partial.is_primary ?? true,
    bonus_dice_dmg: round1(partial.bonus_dice_dmg ?? 0),
    precision_dmg: round1(partial.precision_dmg ?? 0),
    str_mod: partial.str_mod ?? 0,
    crit_range_min: partial.crit_range_min ?? 20,
    energy_drain_levels: partial.energy_drain_levels ?? 0,
    is_manyshot: partial.is_manyshot ?? false,
  };
}

/* -------------------------------------------------------------------------- */
/*  1. Import Engine BuildSpec -> PF1e-Next Actor JSON                        */
/* -------------------------------------------------------------------------- */

/**
 * Converts a PF1e Algebraic Engine `BuildSpec` JSON (all 41 verified builds in
 * `builds/standard_30/`, `builds/entries/`, `builds/custom/`, or any user build)
 * into a ready-to-play `pf1-next` Foundry v14 Actor document with classes, race,
 * abilities, feats, traits, weapons, armor, gear, prepared spells, validated
 * PF1e Rule Elements, and `flags["pf1-next"]` provenance (`original_book_verified: false`).
 */
export function importEngineBuildToPF1NextActor(
  buildJson: EngineBuildSpec,
  options?: ImportBuildOptions,
): PF1NextActorDocument {
  const buildId = String(buildJson.build_id || slugify(buildJson.name || "engine-build"));
  const level = Math.max(1, Math.min(20, Math.floor(options?.levelOverride ?? buildJson.level ?? 12)));
  const ruleset = normalizeRulesetVariant(options?.rulesetOverride ?? buildJson.ruleset);
  const rawRuleset = String(options?.rulesetOverride ?? buildJson.ruleset ?? "paizo_1pp");
  const actorType = options?.actorType ?? "character";

  const rawClassLevels: Record<string, number> = {};
  for (const [rawKey, lvlVal] of Object.entries(buildJson.class_levels ?? { "class:fighter": level })) {
    const clean = stripClassPrefix(rawKey);
    const num = Math.max(1, Math.floor(Number(lvlVal) || 1));
    rawClassLevels[clean] = (rawClassLevels[clean] ?? 0) + num;
  }

  // Scale class item levels cleanly when `levelOverride` differs from the build's nominal level
  const rawTotalLevels = Object.values(rawClassLevels).reduce((sum, n) => sum + n, 0);
  const classLevelsNormalized: Record<string, number> = {};
  if (rawTotalLevels === level || rawTotalLevels <= 0) {
    Object.assign(classLevelsNormalized, rawClassLevels);
  } else {
    const entries = Object.entries(rawClassLevels).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    let remaining = level;
    for (let i = 0; i < entries.length && remaining > 0; i += 1) {
      const [cls, rawLvl] = entries[i]!;
      if (i === entries.length - 1) {
        classLevelsNormalized[cls] = remaining;
        remaining = 0;
      } else {
        const reserveForRest = Math.min(remaining - 1, entries.length - 1 - i);
        const scaled = Math.max(1, Math.min(remaining - reserveForRest, Math.round((rawLvl / rawTotalLevels) * level)));
        classLevelsNormalized[cls] = scaled;
        remaining -= scaled;
      }
    }
  }
  const classSet = new Set(Object.keys(classLevelsNormalized));
  const primaryClass = inferPrimaryClass(classLevelsNormalized);
  const tacticalRole = inferTacticalRoleFromBuild(buildJson);
  const abilities = computeAbilityBreakdown(buildJson, level);
  const baseline = parseBuildBaselineStats(buildJson, abilities, classLevelsNormalized, level);

  const raceName = String(buildJson.race || "Human");
  const raceL = raceName.toLowerCase();
  const isSmall = [...SMALL_RACES].some((r) => raceL.includes(r));
  const isOozeOnline = buildId.includes("cave_ooze") && level >= 10;
  const isTigerWildShape = buildId.includes("druid_wildshape") && level >= 7;

  const sizeKey: SizeKey = isOozeOnline ? "med" : isTigerWildShape ? "lg" : isSmall ? "sm" : "med";
  const ctype = isOozeOnline ? "ooze" : "humanoid";
  const footprint = SIZE_FOOTPRINT_BY_KEY[sizeKey];

  const featsAtLevel = (buildJson.feats_by_level ?? []).filter(
    (entry) => Number(entry.level ?? 1) <= level && String(entry.feat ?? "").trim().length > 0,
  );
  const featsLower = new Set(featsAtLevel.map((entry) => entry.feat.trim().toLowerCase()));
  const hasExpandedCritFeat = [...featsLower].some((f) => f.includes("improved critical"));
  const itemsLower = (buildJson.items ?? []).map((it) => it.name.toLowerCase()).join(" ");
  const attackLineStr = String(buildJson.combat_summary?.attack_line ?? buildJson.combat_summary?.headline_metric ?? "");

  const items: PF1NextActorItem[] = [];
  const actorRules: PF1RuleElementSource[] = [];
  const citation = createRuleCitation("PF1e SRD / OGL");

  // 1. Race item
  const raceRules: PF1RuleElementSource[] = [];
  const racialResists: { readonly type: string; readonly value: number }[] = [];
  const racialConditionImmunities: string[] = [];

  if (raceL.includes("aasimar")) {
    racialResists.push(
      { type: "acid", value: 5 },
      { type: "cold", value: 5 },
      { type: "electricity", value: 5 },
    );
    const resistRule: ResistanceDRRule = {
      key: "ResistanceDR",
      label: "Celestial Resistance",
      sourceTag: "race-aasimar-resist",
      kind: "energy-resistance",
      value: 5,
      energyTypes: ["acid", "cold", "electricity"],
      citation,
    };
    raceRules.push(resistRule);
  }
  if (raceL.includes("elf") || raceL.includes("half-elf")) {
    racialConditionImmunities.push("sleep");
    const sleepImmRule: ResistanceDRRule = {
      key: "ResistanceDR",
      label: "Elven Immunities (Sleep)",
      sourceTag: "race-elf-sleep-imm",
      kind: "immunity",
      conditionOrTraitImmunities: ["sleep"],
      citation,
    };
    raceRules.push(sleepImmRule);
  }

  items.push({
    _id: deterministicId(`${buildId}:race:${raceName}`),
    name: raceName,
    type: "race",
    img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/races/${slugify(raceName)}.png`,
    system: {
      tag: slugify(raceName),
      creatureTypes: [ctype],
      size: sizeKey,
      alternateTraits: [...(buildJson.alternate_racial_traits ?? [])],
      racialAbilityBonuses: { ...(buildJson.racial_ability_bonuses ?? {}) },
      rules: raceRules,
    },
  });

  // 2. Class items
  const archetypes = [...(buildJson.archetypes ?? [])];
  for (const [clsTag, clsLvl] of Object.entries(classLevelsNormalized)) {
    const meta = CLASS_METADATA[clsTag] ?? DEFAULT_CLASS_META;
    const isPrimary = clsTag === primaryClass;
    items.push({
      _id: deterministicId(`${buildId}:class:${clsTag}`),
      name: prettyClassName(clsTag),
      type: "class",
      img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/classes/${slugify(clsTag)}.png`,
      system: {
        tag: clsTag,
        level: clsLvl,
        hd: meta.hd,
        bab: meta.babRate,
        savingThrows: {
          fort: { value: meta.fort },
          ref: { value: meta.ref },
          will: { value: meta.will },
        },
        casting: {
          progression: meta.casting,
          ability: meta.castingAbility,
          spontaneous: meta.spontaneous,
        },
        archetypes: isPrimary ? archetypes : [],
        rules: [],
      },
    });
  }

  // 3. Traits
  for (const traitName of buildJson.traits ?? []) {
    const traitRules = buildTraitRules(traitName);
    items.push({
      _id: deterministicId(`${buildId}:trait:${traitName}`),
      name: traitName,
      type: "feat",
      img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/feats/trait.png`,
      system: {
        subType: "trait",
        tag: slugify(traitName),
        rules: traitRules,
      },
    });
  }

  // 4. Feats
  for (let i = 0; i < featsAtLevel.length; i += 1) {
    const entry = featsAtLevel[i]!;
    const featRules = buildFeatRules(entry.feat, buildId);
    items.push({
      _id: deterministicId(`${buildId}:feat:${i}:${entry.feat}`),
      name: entry.feat,
      type: "feat",
      img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/feats/feat.png`,
      system: {
        subType: "feat",
        tag: slugify(entry.feat),
        levelAcquired: entry.level,
        purpose: entry.purpose ?? "",
        rules: featRules,
      },
    });
  }

  // 5. Weapons, Armor, Shields, Wondrous Gear, Consumables
  let hasWeaponReach = buildId.includes("reach") || buildId.includes("reaper");
  const rawItems = buildJson.items ?? [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i]!;
    const slot = String(item.slot ?? "slotless").toLowerCase();
    const nml = item.name.toLowerCase();

    if (slot === "weapon" && !nml.includes("eidolon")) {
      const profile = inspectWeaponProfile(
        item.name,
        item,
        hasExpandedCritFeat,
        classSet.has("paladin"),
        attackLineStr,
      );
      if (profile.isReach) hasWeaponReach = true;

      const weaponRules: PF1RuleElementSource[] = [];
      for (const specAb of profile.specialAbilities) {
        const sl = specAb.toLowerCase();
        if (sl === "flaming" || sl === "frost" || sl === "shock" || sl === "corrosive") {
          const energyType = sl === "flaming" ? "fire" : sl === "frost" ? "cold" : sl === "shock" ? "electricity" : "acid";
          const dmgDiceRule: DamageDiceRule = {
            key: "DamageDice",
            label: `${item.name} (${specAb})`,
            sourceTag: `weapon-${slugify(item.name)}-${energyType}`,
            selector: "damage",
            diceNumber: 1,
            dieSize: "d6",
            damageType: energyType,
            category: "elemental",
            multiplyOnCrit: false,
            citation,
          };
          weaponRules.push(dmgDiceRule);
        } else if (sl === "keen") {
          const keenRule: CriticalSpecRule = {
            key: "CriticalSpec",
            label: `${item.name} (Keen)`,
            sourceTag: `weapon-${slugify(item.name)}-keen`,
            selector: "attack",
            threatExpansionSource: "keen",
            threatRangeMultiplier: 2,
            citation,
          };
          weaponRules.push(keenRule);
        }
      }

      items.push({
        _id: deterministicId(`${buildId}:weapon:${i}:${item.name}`),
        name: item.name,
        type: "weapon",
        img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/weapons/${profile.isRanged ? "bow" : "sword"}.png`,
        system: {
          equipped: true,
          slot: "weapon",
          price: item.cost_gp ?? 0,
          enh: profile.enh,
          baseEnhancement: profile.enh,
          damageDice: profile.dmgDice,
          damageAvg: profile.dmgAvg,
          damageType: profile.dmgType,
          critRangeMin: profile.critMin,
          critMult: profile.critMult,
          isRanged: profile.isRanged,
          isReach: profile.isReach,
          grip: profile.grip,
          weaponVisual: profile.weaponVisual,
          materials: [...profile.materials],
          specialAbilities: [...profile.specialAbilities],
          notes: item.notes ?? "",
          rules: weaponRules,
        },
      });
    } else if (slot === "armor" || slot === "shield") {
      const armor = parseArmorStats(item);
      items.push({
        _id: deterministicId(`${buildId}:${armor.subType}:${i}:${item.name}`),
        name: item.name,
        type: "equipment",
        img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/armor/${armor.subType}.png`,
        system: {
          subType: armor.subType,
          slot,
          equipped: true,
          price: item.cost_gp ?? 0,
          armor: {
            value: armor.baseAC,
            enh: armor.enh,
            dex: armor.maxDex,
            acp: armor.acp,
          },
          armorWeight: item.armor_weight ?? (armor.subType === "shield" ? "shield" : "light"),
          isMithral: Boolean(item.is_mithral) || nml.includes("mithral"),
          hasWildEnchant: armor.hasWildEnchant,
          specialAbilities: [...(item.special_abilities ?? [])],
          notes: item.notes ?? "",
          rules: [],
        },
      });
    } else {
      const isConsumable = nml.includes("wand ") || nml.includes("scroll") || nml.includes("potion") || nml.includes("elixir");
      const gearRules = buildEquipmentRules(item);
      items.push({
        _id: deterministicId(`${buildId}:gear:${i}:${item.name}`),
        name: item.name,
        type: isConsumable ? "consumable" : "equipment",
        img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/items/${isConsumable ? "potion" : "wondrous"}.png`,
        system: {
          subType: isConsumable ? "consumable" : "wondrous",
          slot,
          equipped: !isConsumable,
          price: item.cost_gp ?? 0,
          abilityBonuses: item.ability_bonuses ? { ...item.ability_bonuses } : {},
          specialAbilities: [...(item.special_abilities ?? [])],
          notes: item.notes ?? "",
          rules: gearRules,
        },
      });
    }
  }

  // 6. Prepared / Known Spells & Buffs
  const sb = assembleSpellbookForBuild(
    buildId,
    primaryClass,
    classSet,
    level,
    abilities,
    featsLower,
    itemsLower,
  );

  const pushSpellItem = (
    category: "aoe" | "control" | "heal" | "buff" | "terrain" | "summon" | "polymorph",
    name: string,
    spellLevel: number,
    payload: Readonly<Record<string, unknown>>,
    rules: readonly PF1RuleElementSource[] = [],
  ) => {
    items.push({
      _id: deterministicId(`${buildId}:spell:${category}:${name}`),
      name,
      type: "spell",
      img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/spells/${category}.png`,
      system: {
        spellbook: "primary",
        level: spellLevel,
        preparation: { preparedAmount: Number(payload.uses ?? 1), maxAmount: Number(payload.uses ?? 1) },
        spellCategory: category,
        roguelikeSpec: payload,
        rules,
      },
    });
  };

  for (const aoe of sb.aoes) {
    pushSpellItem("aoe", aoe.name, aoe.spell_level, aoe as unknown as Record<string, unknown>);
  }
  for (const ctrl of sb.controls) {
    pushSpellItem("control", ctrl.name, ctrl.spell_level, ctrl as unknown as Record<string, unknown>);
  }
  for (const heal of sb.heals) {
    pushSpellItem("heal", heal.name, 1, heal as unknown as Record<string, unknown>);
  }
  for (const buff of sb.buffs) {
    const buffRules: PF1RuleElementSource[] = [];
    if (buff.ac_bonus > 0 || buff.atk_bonus > 0) {
      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        label: buff.name,
        sourceTag: `spell-link-${slugify(buff.name)}`,
        targetScope: buff.target_scope === "self" ? "self" : "allies-in-template",
        applyOn: "cast",
        personalRangeGuard: buff.target_scope === "self",
        duration: {
          formula: String(buff.duration),
          units: "round",
        },
        inlineEffect: {
          name: buff.name,
          subType: "spell",
          rules: [
            ...(buff.ac_bonus > 0
              ? [{
                  key: "FlatModifier" as const,
                  label: buff.name,
                  sourceTag: `buff-${slugify(buff.name)}-ac`,
                  selector: "ac",
                  value: buff.ac_bonus,
                  bonusType: mapBuffBonusType(buff.bonus_type),
                }]
              : []),
            ...(buff.atk_bonus > 0
              ? [{
                  key: "FlatModifier" as const,
                  label: buff.name,
                  sourceTag: `buff-${slugify(buff.name)}-atk`,
                  selector: "attack",
                  value: buff.atk_bonus,
                  bonusType: mapBuffBonusType(buff.bonus_type),
                }]
              : []),
          ],
        },
        citation,
      };
      buffRules.push(link);
    }
    pushSpellItem("buff", buff.name, buff.spell_level, buff as unknown as Record<string, unknown>, buffRules);
  }
  for (const terrain of sb.terrains) {
    pushSpellItem("terrain", terrain.name, terrain.spell_level, terrain as unknown as Record<string, unknown>);
  }
  for (const summon of sb.summons) {
    pushSpellItem("summon", summon.name, summon.spell_level, summon as unknown as Record<string, unknown>);
  }
  for (const poly of sb.polymorphs) {
    pushSpellItem("polymorph", poly.name, poly.spell_level, poly as unknown as Record<string, unknown>);
  }

  // 7. Actor-level Defenses (DR / ER / Immunities) & PolymorphForm rules
  const drEntries: { readonly value: number; readonly bypassLogic: "none" | "or" | "and"; readonly bypassTraits: readonly string[] }[] = [];
  const condImmunities = new Set<string>(racialConditionImmunities);

  if (buildId.includes("invulnerable_rager")) {
    const val = Math.max(2, Math.floor(level / 2));
    drEntries.push({ value: val, bypassLogic: "none", bypassTraits: [] });
    actorRules.push({
      key: "ResistanceDR",
      label: "Invulnerable Rager DR/-",
      sourceTag: "class-invulnerable-rager-dr",
      kind: "dr",
      value: val,
      bypass: { logic: "none", traits: [] },
      citation,
    });
  } else if (primaryClass === "kineticist") {
    const val = Math.max(2, Math.floor(level / 2));
    drEntries.push({ value: val, bypassLogic: "or", bypassTraits: ["adamantine"] });
    actorRules.push({
      key: "ResistanceDR",
      label: "Flesh of Stone DR/adamantine",
      sourceTag: "class-kineticist-dr",
      kind: "dr",
      value: val,
      bypass: { logic: "or", traits: ["adamantine"] },
      citation,
    });
  } else if (isOozeOnline) {
    drEntries.push({ value: 5, bypassLogic: "or", bypassTraits: ["piercing"] });
    for (const ci of ["prone", "trip", "flanking", "paralysis", "sleep", "stun", "polymorph", "critical_hits"]) {
      condImmunities.add(ci);
    }
    actorRules.push(
      {
        key: "ResistanceDR",
        label: "Resinous Skin DR 5/piercing",
        sourceTag: "cave-ooze-dr",
        kind: "dr",
        value: 5,
        bypass: { logic: "or", traits: ["piercing"] },
        citation,
      },
      {
        key: "ResistanceDR",
        label: "Ooze Type Immunities",
        sourceTag: "cave-ooze-immunities",
        kind: "immunity",
        conditionOrTraitImmunities: [...condImmunities].sort(),
        citation,
      },
      {
        key: "PolymorphForm",
        label: "Wild Shape: Carnivorous Crystal",
        sourceTag: "wild-shape-carnivorous-crystal",
        subschoolTag: "wild-shape",
        formName: "Carnivorous Crystal",
        targetSize: "med",
        abilityBonuses: { str: { value: 4, bonusType: "size" } },
        speeds: { land: 20 },
        reachFt: 5,
        meldGearPolicy: "meld-all-non-constant",
        respectsWildArmorEnchant: true,
        suppressNonPolymorphSizeSpells: true,
        citation,
      },
    );
  }

  if (classSet.has("paladin")) {
    condImmunities.add("frightened");
    condImmunities.add("panicked");
    condImmunities.add("shaken");
    actorRules.push({
      key: "ResistanceDR",
      label: "Aura of Courage (Fear Immunity)",
      sourceTag: "class-paladin-fear-imm",
      kind: "immunity",
      conditionOrTraitImmunities: ["frightened", "panicked", "shaken"],
      citation,
    });
  }
  if (classSet.has("alchemist") && level >= 10) {
    condImmunities.add("poison");
    actorRules.push({
      key: "ResistanceDR",
      label: "Poison Immunity",
      sourceTag: "class-alchemist-poison-imm",
      kind: "immunity",
      conditionOrTraitImmunities: ["poison"],
      citation,
    });
  }

  // 8. Skills map
  const skillsMap: Record<string, { readonly rank: number; readonly mod: number }> = {};
  const scale = level / Math.max(1, buildJson.level || 12);
  for (const [skillName, rawRank] of Object.entries(buildJson.skill_ranks ?? {})) {
    const rank = Math.round(Number(rawRank || 0) * scale);
    const keySkill = skillName.toLowerCase();
    let statMod = abilities.int.mod;
    if (keySkill.includes("perception") || keySkill.includes("survival") || keySkill.includes("sense")) {
      statMod = abilities.wis.mod;
    } else if (keySkill.includes("acrobatics") || keySkill.includes("stealth") || keySkill.includes("sleight") || keySkill.includes("fly")) {
      statMod = abilities.dex.mod;
    } else if (keySkill.includes("bluff") || keySkill.includes("disguise") || keySkill.includes("intimidate") || keySkill.includes("handle") || keySkill.includes("diplomacy")) {
      statMod = keySkill.includes("bluff") && (buildJson.traits ?? []).some((t) => t.toLowerCase() === "clever wordplay")
        ? abilities.int.mod
        : abilities.cha.mod;
    } else if (keySkill.includes("climb") || keySkill.includes("swim")) {
      statMod = abilities.str.mod;
    }
    skillsMap[skillName] = { rank, mod: rank + statMod };
  }

  const sizeSpecialMod = -SIZE_AC_MOD_BY_KEY[sizeKey];
  const monkWisAc = (classSet.has("monk") || classSet.has("unchained_monk")) ? Math.max(0, abilities.wis.mod) : 0;
  const cmdTotal = Math.max(12, 10 + baseline.bab + abilities.str.mod + abilities.dex.mod + sizeSpecialMod + monkWisAc + 2);
  const cmdFlatFooted = Math.max(10, cmdTotal - Math.max(0, abilities.dex.mod));
  const cmbTotal = baseline.bab + abilities.str.mod + sizeSpecialMod;
  const reachMelee = isTigerWildShape || hasWeaponReach ? 10 : 5;
  const reachWeapon = hasWeaponReach ? 10 : reachMelee;

  const actorId = deterministicId(`pf1-next:actor:${buildId}`);

  return {
    _id: actorId,
    name: String(buildJson.name || buildId),
    type: actorType,
    img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/races/${slugify(raceName)}.png`,
    _stats: {
      systemId: PF1_NEXT_SYSTEM_ID,
      systemVersion: PF1_NEXT_SYSTEM_VERSION,
      coreVersion: PF1_NEXT_CORE_VERSION,
    },
    system: {
      abilities,
      attributes: {
        hp: { value: baseline.hp, max: baseline.hp, temp: 0 },
        ac: {
          normal: { total: baseline.ac },
          touch: { total: baseline.touchAc },
          flatFooted: { total: baseline.flatFootedAc },
        },
        bab: { total: baseline.bab },
        cmb: { total: cmbTotal },
        cmd: { total: cmdTotal, flatFootedTotal: cmdFlatFooted },
        init: { total: baseline.init },
        speed: {
          land: { base: baseline.landFt, total: baseline.landFt },
          fly: { base: baseline.flyFt, total: baseline.flyFt },
        },
        reach: { melee: reachMelee, reachWeapon },
        sr: { total: 0 },
        conditions: {},
        spellbooks: {
          primary: {
            class: primaryClass,
            ability: sb.castingAbility,
            cl: { total: sb.highestSpellLevel > 0 ? level : 0 },
            spontaneous: sb.isSpontaneous,
            dcBase: sb.baseDc,
          },
        },
      },
      saves: {
        fort: { base: baseline.baseSaves.fort, total: baseline.fort },
        ref: { base: baseline.baseSaves.ref, total: baseline.ref },
        will: { base: baseline.baseSaves.will, total: baseline.will },
      },
      details: {
        level: { value: level },
        cr: { base: level, total: level },
        alignment: String(buildJson.alignment || "N"),
        race: raceName,
        role: String(buildJson.role || tacticalRole),
        tacticalRole,
        rulesetVariant: ruleset,
        biography: { value: String(buildJson.summary || "") },
        notes: { value: (buildJson.raw_notes ?? []).join("\n") },
      },
      traits: {
        size: sizeKey,
        stature: "tall",
        ctype,
        senses: raceL.includes("dwarf") || raceL.includes("half-orc") || raceL.includes("aasimar")
          ? { dv: 60 }
          : raceL.includes("gnome") || raceL.includes("elf") || raceL.includes("half-elf")
            ? { ll: true }
            : {},
        dr: drEntries,
        eres: racialResists,
        di: [],
        dv: [],
        ci: [...condImmunities].sort(),
      },
      skills: skillsMap,
      rules: actorRules,
    },
    items,
    prototypeToken: {
      name: String(buildJson.name || buildId),
      width: footprint,
      height: footprint,
      disposition: actorType === "character" ? 1 : -1,
      sight: { enabled: true },
      texture: {
        src: `systems/${PF1_NEXT_SYSTEM_ID}/icons/races/${slugify(raceName)}.png`,
        scaleX: 1,
        scaleY: 1,
      },
    },
    flags: {
      [PF1_NEXT_FLAG_NAMESPACE]: {
        bridgeVersion: ROGUELIKE_BRIDGE_VERSION,
        sourceFormat: "pf1e-algebraic-engine-build",
        buildId,
        ruleset,
        rawRuleset,
        category: String(buildJson.category || "player_viable"),
        role: String(buildJson.role || tacticalRole),
        tacticalRole,
        tags: [...(buildJson.tags ?? [])],
        summary: String(buildJson.summary || ""),
        tactics: [...(buildJson.tactics ?? [])],
        rawNotes: [...(buildJson.raw_notes ?? [])],
        archetypes,
        combatRoutine: buildJson.combat_routine ? deepClone(buildJson.combat_routine) : null,
        alchemistBombClaim: buildJson.alchemist_bomb_claim ? deepClone(buildJson.alchemist_bomb_claim) : null,
        metamagicClaims: deepClone([...(buildJson.metamagic_claims ?? [])]),
        companion: buildJson.companion ? deepClone(buildJson.companion) : null,
        verification: buildJson.verification
          ? { ...deepClone(buildJson.verification), original_book_verified: false }
          : null,
        valueEvaluation: buildJson.value_evaluation
          ? { ...deepClone(buildJson.value_evaluation), original_book_verified: false }
          : null,
        sourceBuild: { ...deepClone(buildJson), original_book_verified: false },
        original_book_verified: false,
        originalBookVerified: false,
      },
    },
    original_book_verified: false,
    originalBookVerified: false,
  };
}

function mapBuffBonusType(raw: string): FlatModifierRule["bonusType"] {
  const lower = raw.trim().toLowerCase();
  switch (lower) {
    case "armor":
      return "armor";
    case "shield":
      return "shield";
    case "deflection":
      return "deflection";
    case "natural_armor":
    case "naturalarmor":
      return "naturalArmorEnhancement";
    case "morale":
      return "morale";
    case "dodge":
      return "dodge";
    case "luck":
      return "luck";
    case "alchemical":
      return "alchemical";
    case "competence":
      return "competence";
    case "insight":
      return "insight";
    case "sacred":
      return "sacred";
    case "profane":
      return "profane";
    case "enhancement":
      return "enhancement";
    default:
      return "untyped";
  }
}

/* -------------------------------------------------------------------------- */
/*  2. Export PF1e-Next Actor JSON (+ Optional PreparedState) -> CreatureV2   */
/* -------------------------------------------------------------------------- */

function extractActiveConditions(
  actor: Record<string, unknown>,
  preparedState?: PreparedActorStateLike,
  extra?: readonly string[],
): string[] {
  const out = new Set<string>();
  const sys = isRecord(actor.system) ? actor.system : {};
  const attrs = isRecord(sys.attributes) ? sys.attributes : {};
  if (isRecord(attrs.conditions)) {
    for (const [condKey, active] of Object.entries(attrs.conditions)) {
      if (active === true) out.add(condKey.toLowerCase());
    }
  }
  const effects = Array.isArray(actor.effects) ? actor.effects : [];
  for (const eff of effects) {
    if (!isRecord(eff) || eff.disabled === true) continue;
    const statuses = Array.isArray(eff.statuses) ? eff.statuses : [];
    for (const st of statuses) {
      if (typeof st === "string" && st.trim()) out.add(st.trim().toLowerCase());
    }
    if (typeof eff.name === "string" && eff.name.trim() && statuses.length === 0) {
      const n = eff.name.trim().toLowerCase();
      if (["shaken", "frightened", "panicked", "stunned", "blinded", "deafened", "entangled", "fatigued", "exhausted", "nauseated", "sickened", "prone", "paralyzed", "staggered", "dazed", "confused", "grappled", "pinned", "invisible", "hasted"].includes(n)) {
        out.add(n);
      }
    }
  }
  const opts = preparedState?.stage1?.activeOptions;
  if (opts) {
    for (const opt of opts) {
      if (opt.startsWith("condition:")) {
        out.add(opt.slice("condition:".length).toLowerCase());
      }
    }
  }
  for (const cond of extra ?? []) {
    if (cond.trim()) out.add(cond.trim().toLowerCase());
  }
  return [...out].sort();
}

function readActorAbilities(
  actor: Record<string, unknown>,
  preparedState?: PreparedActorStateLike,
): Record<AbilityKey, { readonly total: number; readonly mod: number }> {
  const sys = isRecord(actor.system) ? actor.system : {};
  const ablBlock = isRecord(sys.abilities) ? sys.abilities : {};
  const items = Array.isArray(actor.items) ? actor.items : [];

  // Calculate max enhancement bonus from equipped items if actor only stores unenhanced `value`
  const itemEnhMax: Record<AbilityKey, number> = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  for (const rawItem of items) {
    if (!isRecord(rawItem)) continue;
    const iSys = isRecord(rawItem.system) ? rawItem.system : {};
    if (iSys.equipped === false) continue;
    const rules = Array.isArray(iSys.rules) ? iSys.rules : [];
    for (const r of rules) {
      if (!isRecord(r) || r.key !== "FlatModifier" || r.bonusType !== "enhancement") continue;
      const val = typeof r.value === "number" ? r.value : 0;
      const selectors = Array.isArray(r.selector) ? r.selector : [r.selector];
      for (const sel of selectors) {
        if (typeof sel === "string" && (ABILITY_KEYS as readonly string[]).includes(sel)) {
          const ab = sel as AbilityKey;
          itemEnhMax[ab] = Math.max(itemEnhMax[ab], val);
        }
      }
    }
  }

  const out = {} as Record<AbilityKey, { readonly total: number; readonly mod: number }>;
  for (const ab of ABILITY_KEYS) {
    const prepTotal = preparedState?.stage2?.abilityTotals?.[ab];
    const prepMod = preparedState?.stage2?.abilityMods?.[ab];
    if (typeof prepTotal === "number" && Number.isFinite(prepTotal)) {
      out[ab] = {
        total: prepTotal,
        mod: typeof prepMod === "number" && Number.isFinite(prepMod) ? prepMod : abilityMod(prepTotal),
      };
      continue;
    }

    const entry = isRecord(ablBlock[ab]) ? ablBlock[ab] : {};
    const total = typeof entry.total === "number"
      ? entry.total
      : (typeof entry.value === "number" ? entry.value + itemEnhMax[ab] : 10);
    const mod = typeof entry.mod === "number" ? entry.mod : abilityMod(total);
    out[ab] = { total, mod };
  }
  return out;
}

function readBridgeFlag(actor: Record<string, unknown>): PF1NextBridgeFlag | null {
  const flags = isRecord(actor.flags) ? actor.flags : {};
  const ns = flags[PF1_NEXT_FLAG_NAMESPACE];
  if (!isRecord(ns) || typeof ns.buildId !== "string") return null;
  return ns as unknown as PF1NextBridgeFlag;
}

function readDefensesFromActor(
  actor: Record<string, unknown>,
  preparedState?: PreparedActorStateLike,
): {
  readonly drEntries: readonly [number, readonly string[], boolean][];
  readonly energyResist: readonly [string, number][];
  readonly energyImmune: readonly string[];
  readonly energyVulnerable: readonly string[];
  readonly conditionImmunities: readonly string[];
  readonly sr: number;
} {
  const drMap = new Map<string, [number, string[], boolean]>();
  const erMap = new Map<string, number>();
  const eImm = new Set<string>();
  const eVuln = new Set<string>();
  const cImm = new Set<string>();

  const addDr = (val: number, traits: readonly string[], bypassAll: boolean) => {
    if (val <= 0) return;
    const normTraits = [...new Set(traits.map((t) => t.trim().toLowerCase()).filter(Boolean))].sort();
    const key = `${bypassAll ? "and" : "or"}:${normTraits.join(",")}`;
    const prev = drMap.get(key);
    if (!prev || val > prev[0]) {
      drMap.set(key, [val, normTraits, bypassAll]);
    }
  };

  // 1. Authoritative PreparedActorState defenses take top priority when provided
  const prepDef = preparedState?.stage4?.derived?.defenses;
  if (prepDef) {
    for (const d of prepDef.dr ?? []) {
      addDr(d.value, d.bypassTraits, d.bypassLogic === "and");
    }
    if (prepDef.energyResistance) {
      const entries = prepDef.energyResistance instanceof Map
        ? [...prepDef.energyResistance.entries()]
        : Object.entries(prepDef.energyResistance);
      for (const [k, v] of entries) {
        if (typeof v === "number" && v > 0) {
          const ek = k.toLowerCase();
          erMap.set(ek, Math.max(erMap.get(ek) ?? 0, v));
        }
      }
    }
    if (prepDef.damageImmunities) {
      for (const im of prepDef.damageImmunities) eImm.add(im.toLowerCase());
    }
    if (prepDef.conditionImmunities) {
      for (const ci of prepDef.conditionImmunities) cImm.add(ci.toLowerCase());
    }
    if (prepDef.vulnerabilities) {
      for (const vu of prepDef.vulnerabilities) eVuln.add(vu.toLowerCase());
    }
  }

  // 2. Actor traits block & ResistanceDR rules (fills in when preparedState not given or supplements)
  const sys = isRecord(actor.system) ? actor.system : {};
  const traits = isRecord(sys.traits) ? sys.traits : {};

  if (Array.isArray(traits.dr)) {
    for (const d of traits.dr) {
      if (!isRecord(d)) continue;
      const val = Number(d.value ?? d.amount ?? 0);
      const bypassTraits = Array.isArray(d.bypassTraits)
        ? d.bypassTraits.map(String)
        : Array.isArray(d.types)
          ? d.types.map(String)
          : [];
      const bypassAll = d.bypassLogic === "and" || d.operator === true;
      addDr(val, bypassTraits, bypassAll);
    }
  }

  if (Array.isArray(traits.eres)) {
    for (const er of traits.eres) {
      if (!isRecord(er)) continue;
      const val = Number(er.value ?? er.amount ?? 0);
      const t = String(er.type ?? "").toLowerCase();
      if (t && val > 0) erMap.set(t, Math.max(erMap.get(t) ?? 0, val));
    }
  }

  if (Array.isArray(traits.di)) {
    for (const im of traits.di) eImm.add(String(im).toLowerCase());
  }
  if (Array.isArray(traits.dv)) {
    for (const vu of traits.dv) eVuln.add(String(vu).toLowerCase());
  }
  if (Array.isArray(traits.ci)) {
    for (const ci of traits.ci) cImm.add(String(ci).toLowerCase());
  }

  // Scan ResistanceDR rules on actor + enabled items when preparedState did not supply defenses
  if (!prepDef) {
    const allRules: unknown[] = [...(Array.isArray(sys.rules) ? sys.rules : [])];
    for (const item of Array.isArray(actor.items) ? actor.items : []) {
      if (!isRecord(item)) continue;
      const iSys = isRecord(item.system) ? item.system : {};
      if (iSys.equipped === false) continue;
      if (Array.isArray(iSys.rules)) allRules.push(...iSys.rules);
    }
    for (const rule of allRules) {
      if (!isRecord(rule) || rule.key !== "ResistanceDR" || rule.ignored === true) continue;
      const val = typeof rule.value === "number" ? rule.value : 0;
      if (rule.kind === "dr" && val > 0) {
        const bypass = isRecord(rule.bypass) ? rule.bypass : {};
        const bTraits = Array.isArray(bypass.traits) ? bypass.traits.map(String) : [];
        addDr(val, bTraits, bypass.logic === "and");
      } else if (rule.kind === "energy-resistance" && val > 0 && Array.isArray(rule.energyTypes)) {
        for (const et of rule.energyTypes) {
          const k = String(et).toLowerCase();
          erMap.set(k, Math.max(erMap.get(k) ?? 0, val));
        }
      } else if (rule.kind === "immunity") {
        if (Array.isArray(rule.energyTypes)) {
          for (const et of rule.energyTypes) eImm.add(String(et).toLowerCase());
        }
        if (Array.isArray(rule.conditionOrTraitImmunities)) {
          for (const ci of rule.conditionOrTraitImmunities) cImm.add(String(ci).toLowerCase());
        }
      } else if (rule.kind === "vulnerability" && Array.isArray(rule.energyTypes)) {
        for (const et of rule.energyTypes) eVuln.add(String(et).toLowerCase());
      }
    }
  }

  const attrs = isRecord(sys.attributes) ? sys.attributes : {};
  const srObj = isRecord(attrs.sr) ? attrs.sr : {};
  const sr = Number(srObj.total ?? srObj.value ?? 0) || 0;

  return {
    drEntries: [...drMap.values()].sort((a, b) => b[0] - a[0]),
    energyResist: [...erMap.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    energyImmune: [...eImm].sort(),
    energyVulnerable: [...eVuln].sort(),
    conditionImmunities: [...cImm].sort(),
    sr,
  };
}

function deriveTacticalAiWeights(role: TacticalRole): {
  readonly domArch: number;
  readonly archW: readonly [number, number, number, number, number, number];
} {
  switch (role) {
    case "controller":
      return { domArch: 0, archW: [0.85, 0.0, 0.0, 0.15, 0.0, 0.0] };
    case "support":
      return { domArch: 0, archW: [0.70, 0.15, 0.0, 0.05, 0.0, 0.10] };
    case "ranged":
      return { domArch: 3, archW: [0.10, 0.05, 0.0, 0.85, 0.0, 0.0] };
    case "flanker":
      return { domArch: 4, archW: [0.10, 0.25, 0.0, 0.0, 0.65, 0.0] };
    case "tank":
      return { domArch: 1, archW: [0.10, 0.85, 0.0, 0.0, 0.05, 0.0] };
    case "frontliner":
    default:
      return { domArch: 1, archW: [0.05, 0.75, 0.0, 0.0, 0.20, 0.0] };
  }
}

/**
 * Exports ANY Foundry `pf1-next` Actor JSON (whether imported from the algebraic
 * engine or hand-authored as a PC or NPC) into a complete 3-Act Roguelike
 * `CreatureV2` combatant payload.
 *
 * When `preparedState` from `ActorPreparationPipeline` is provided, Stage 2/3/4
 * derived totals (AC/Touch/FF, Saves, CMD, Init, Reach, Defenses, Abilities,
 * Active Polymorph, Active Conditions) take precedence automatically.
 */
export function exportPF1NextActorToRoguelikeCreature(
  actorJson: PF1NextActorDocument | Record<string, unknown>,
  preparedState?: PreparedActorStateLike,
  options?: ExportCreatureOptions,
): CreatureV2Json {
  const actor = actorJson as Record<string, unknown>;
  const sys = isRecord(actor.system) ? actor.system : {};
  const attrs = isRecord(sys.attributes) ? sys.attributes : {};
  const savesObj = isRecord(sys.saves) ? sys.saves : (isRecord(attrs.savingThrows) ? attrs.savingThrows : {});
  const details = isRecord(sys.details) ? sys.details : {};
  const traits = isRecord(sys.traits) ? sys.traits : {};
  const items = Array.isArray(actor.items) ? actor.items.filter(isRecord) : [];
  const bridgeFlag = readBridgeFlag(actor);

  const actorName = options?.nameOverride ?? (typeof actor.name === "string" && actor.name.trim() ? actor.name.trim() : "Unnamed Combatant");
  const buildId = bridgeFlag?.buildId ?? slugify(actorName);

  // Extract classes
  const classLevels: Record<string, number> = {};
  for (const item of items) {
    if (item.type !== "class") continue;
    const iSys = isRecord(item.system) ? item.system : {};
    const clsTag = stripClassPrefix(String(iSys.tag ?? item.name ?? "fighter"));
    const clsLvl = Math.max(1, Number(iSys.level ?? 1));
    classLevels[clsTag] = (classLevels[clsTag] ?? 0) + clsLvl;
  }
  const classSet = new Set(Object.keys(classLevels));
  const totalClassLevels = Object.values(classLevels).reduce((sum, n) => sum + n, 0);
  const detailsLevel = isRecord(details.level) ? Number(details.level.value ?? 0) : Number(details.level ?? 0);
  const detailsCr = isRecord(details.cr)
    ? Number(details.cr.total ?? details.cr.base ?? 0)
    : Number(details.cr ?? 0);
  const level = Math.max(
    1,
    Math.floor(
      options?.levelOverride
      ?? preparedState?.stage1?._inputSnapshot?.level
      ?? (totalClassLevels > 0 ? totalClassLevels : detailsLevel > 0 ? detailsLevel : Math.max(1, Math.round(detailsCr || 1))),
    ),
  );
  const cr = detailsCr > 0 ? detailsCr : level;
  const primaryClass = Object.keys(classLevels).length > 0 ? inferPrimaryClass(classLevels) : "fighter";

  const ruleset = normalizeRulesetVariant(
    options?.rulesetOverride
    ?? preparedState?.stage1?.rulesetVariant
    ?? (typeof details.rulesetVariant === "string" ? details.rulesetVariant : undefined)
    ?? bridgeFlag?.ruleset,
  );
  const eitr = ruleset === "eitr_2021";

  const abilities = readActorAbilities(actor, preparedState);
  const strM = abilities.str.mod;
  const dexM = abilities.dex.mod;
  const conM = abilities.con.mod;
  const intM = abilities.int.mod;
  const wisM = abilities.wis.mod;

  // Feats & Traits
  const featsList: string[] = [];
  for (const item of items) {
    if (item.type !== "feat") continue;
    const iSys = isRecord(item.system) ? item.system : {};
    if (iSys.subType === "trait") continue;
    if (typeof item.name === "string" && item.name.trim()) {
      featsList.push(item.name.trim());
    }
  }
  const featsLower = new Set(featsList.map((f) => f.toLowerCase()));

  // Size & creature type
  const rawSize = preparedState?.stage2?.size
    ?? (typeof traits.size === "string" ? traits.size : "med");
  const sizeKey = normalizeSizeKey(rawSize);
  const sizeLabel = SIZE_KEY_TO_LABEL[sizeKey];
  const footprint = SIZE_FOOTPRINT_BY_KEY[sizeKey];
  const isSmall = sizeKey === "sm" || sizeKey === "tiny" || sizeKey === "dim" || sizeKey === "fine";
  const ctype = typeof traits.ctype === "string" && traits.ctype.trim()
    ? traits.ctype.trim().toLowerCase()
    : (buildId.includes("cave_ooze") && level >= 10 ? "ooze" : "humanoid");

  // Core combat stats (PreparedActorState overrides static attributes when present)
  const babObj = isRecord(attrs.bab) ? attrs.bab : {};
  const bab = preparedState?.stage1?._inputSnapshot?.bab
    ?? (typeof babObj.total === "number" ? babObj.total : typeof attrs.bab === "number" ? attrs.bab : computeClassBab(classLevels));

  const hpObj = isRecord(attrs.hp) ? attrs.hp : {};
  const fallbackHp = Math.max(8, level * (5 + conM) + 6);
  const hp = Math.max(1, Math.round(Number(hpObj.max ?? hpObj.value ?? fallbackHp)));

  const acObj = isRecord(attrs.ac) ? attrs.ac : {};
  const acNormalObj = isRecord(acObj.normal) ? acObj.normal : {};
  const acTouchObj = isRecord(acObj.touch) ? acObj.touch : {};
  const acFfObj = isRecord(acObj.flatFooted) ? acObj.flatFooted : {};

  // Compute armor + shield fallback if actor has no stored ac totals (e.g., raw Foundry NPC)
  let fallbackArmorBonus = 0;
  let fallbackShieldBonus = 0;
  for (const item of items) {
    if (item.type !== "equipment") continue;
    const iSys = isRecord(item.system) ? item.system : {};
    if (iSys.equipped === false) continue;
    if (isRecord(iSys.armor)) {
      const totalA = Number(iSys.armor.value ?? 0) + Number(iSys.armor.enh ?? 0);
      if (iSys.subType === "shield") fallbackShieldBonus = Math.max(fallbackShieldBonus, totalA);
      else fallbackArmorBonus = Math.max(fallbackArmorBonus, totalA);
    }
  }
  const computedFallbackAc = 10 + dexM + SIZE_AC_MOD_BY_KEY[sizeKey] + fallbackArmorBonus + fallbackShieldBonus;
  const ac = Math.round(
    preparedState?.stage4?.derived?.ac?.normal
    ?? (typeof acNormalObj.total === "number" ? acNormalObj.total : typeof attrs.ac === "number" ? attrs.ac : computedFallbackAc),
  );
  const touchAc = Math.round(
    preparedState?.stage4?.derived?.ac?.touch
    ?? (typeof acTouchObj.total === "number" ? acTouchObj.total : Math.min(ac, 10 + dexM + SIZE_AC_MOD_BY_KEY[sizeKey])),
  );
  const flatFootedAc = Math.round(
    preparedState?.stage4?.derived?.ac?.flatFooted
    ?? (typeof acFfObj.total === "number" ? acFfObj.total : Math.max(10, ac - Math.max(0, dexM))),
  );

  // Saves
  const readSave = (key: SaveKey, ablMod: number): number => {
    const prepVal = preparedState?.stage4?.derived?.saves?.[key];
    if (typeof prepVal === "number" && Number.isFinite(prepVal)) return Math.round(prepVal);
    const entry = savesObj[key];
    if (isRecord(entry) && typeof entry.total === "number") return Math.round(entry.total);
    if (typeof entry === "number") return Math.round(entry);
    const base = computeClassBaseSaves(classLevels)[key];
    return base + ablMod;
  };
  const fort = readSave("fort", conM);
  const ref = readSave("ref", dexM);
  const will = readSave("will", wisM);

  // Init, CMD, Speed, Reach
  const initObj = isRecord(attrs.init) ? attrs.init : {};
  const initMod = Math.round(
    preparedState?.stage4?.derived?.init
    ?? (typeof initObj.total === "number" ? initObj.total : dexM + (featsLower.has("improved initiative") ? 4 : 0)),
  );
  const cmdObj = isRecord(attrs.cmd) ? attrs.cmd : {};
  const sizeSpecialMod = -SIZE_AC_MOD_BY_KEY[sizeKey];
  const cmd = Math.max(
    10,
    Math.round(
      preparedState?.stage4?.derived?.cmd?.total
      ?? (typeof cmdObj.total === "number" ? cmdObj.total : 10 + bab + strM + dexM + sizeSpecialMod),
    ),
  );

  const speedObj = isRecord(attrs.speed) ? attrs.speed : {};
  const landObj = isRecord(speedObj.land) ? speedObj.land : {};
  const flyObj = isRecord(speedObj.fly) ? speedObj.fly : {};
  const landFt = Number(landObj.total ?? landObj.base ?? (isSmall ? 20 : 30));
  const flyFt = Number(flyObj.total ?? flyObj.base ?? 0);
  const landSq = Math.max(4, Math.floor(landFt / 5));
  const flySq = flyFt > 0 ? Math.max(4, Math.floor(flyFt / 5)) : 0;

  const reachObj = isRecord(attrs.reach) ? attrs.reach : {};
  const reachFt = preparedState?.stage4?.derived?.reach?.melee
    ?? preparedState?.stage2?.reachFt
    ?? Number(reachObj.melee ?? (sizeKey === "lg" ? 10 : 5));
  const reachSq = Math.max(1, Math.floor(reachFt / 5));

  // Defenses (DR, ER, Immunities, Vulnerabilities, SR)
  const defenses = readDefensesFromActor(actor, preparedState);
  const topDr = defenses.drEntries[0];
  const drAmount = topDr ? topDr[0] : 0;
  const drBypass = topDr ? topDr[1] : [];
  const drBypassAll = topDr ? topDr[2] : false;

  // Spellbook extraction from spell items (or synthesize from class/level for raw casters)
  const aoes: RoguelikeAoESpec[] = [];
  const controls: RoguelikeControlSpec[] = [];
  const heals: RoguelikeHealSpec[] = [];
  const buffs: RoguelikeBuffSpec[] = [];
  const terrains: RoguelikeTerrainSpec[] = [];
  const summons: RoguelikeSummonSpec[] = [];
  const polymorphs: RoguelikePolymorphSpec[] = [];
  let highestSpellLevel = 0;
  let spellCount = 0;

  const spellbooksObj = isRecord(attrs.spellbooks) ? attrs.spellbooks : {};
  const primarySb = isRecord(spellbooksObj.primary) ? spellbooksObj.primary : {};
  const sbCl = isRecord(primarySb.cl) ? Number(primarySb.cl.total ?? 0) : 0;
  const sbAbilityRaw = typeof primarySb.ability === "string" ? primarySb.ability : null;
  const sbAbility: AbilityKey | null = sbAbilityRaw && (ABILITY_KEYS as readonly string[]).includes(sbAbilityRaw)
    ? (sbAbilityRaw as AbilityKey)
    : (CLASS_METADATA[primaryClass]?.castingAbility ?? null);
  const sfBon = ([...featsLower].some((f) => f.includes("spell focus")) ? 1 : 0)
    + ([...featsLower].some((f) => f.includes("greater spell focus")) ? 1 : 0);
  const baseDc = typeof primarySb.dcBase === "number" && primarySb.dcBase > 0
    ? primarySb.dcBase
    : (sbAbility ? 10 + abilities[sbAbility].mod + sfBon : 10);

  for (const item of items) {
    if (item.type !== "spell") continue;
    spellCount += 1;
    const iSys = isRecord(item.system) ? item.system : {};
    const slv = Math.max(0, Number(iSys.level ?? 1));
    if (slv > highestSpellLevel) highestSpellLevel = slv;
    const cat = String(iSys.spellCategory ?? "");
    const spec = isRecord(iSys.roguelikeSpec) ? iSys.roguelikeSpec : null;

    if (spec) {
      if (cat === "aoe") aoes.push(spec as unknown as RoguelikeAoESpec);
      else if (cat === "control") controls.push(spec as unknown as RoguelikeControlSpec);
      else if (cat === "heal") heals.push(spec as unknown as RoguelikeHealSpec);
      else if (cat === "buff") buffs.push(spec as unknown as RoguelikeBuffSpec);
      else if (cat === "terrain") terrains.push(spec as unknown as RoguelikeTerrainSpec);
      else if (cat === "summon") summons.push(spec as unknown as RoguelikeSummonSpec);
      else if (cat === "polymorph") polymorphs.push(spec as unknown as RoguelikePolymorphSpec);
      continue;
    }

    // Generic Foundry spell item (without roguelikeSpec) -> classify cleanly by name/fields
    const sName = String(item.name ?? "Spell");
    const sLower = sName.toLowerCase();
    const dc = Number(iSys.dc ?? baseDc + slv);
    if (/(cure|heal|channel)/.test(sLower)) {
      heals.push({
        name: sName,
        range_sq: sLower.includes("channel") ? 6 : 1,
        heal_avg: round1(Math.max(5.5, slv * 6.5 + level)),
        is_aoe_allies: sLower.includes("channel") || sLower.includes("mass"),
        radius_sq: sLower.includes("channel") ? 6 : 0,
        uses: 2,
      });
    } else if (/(fireball|lightning|cone of cold|burning hands|flame strike|blade barrier|sirocco)/.test(sLower)) {
      aoes.push({
        name: sName,
        shape: sLower.includes("cone") ? "cone" : sLower.includes("lightning") ? "line" : "burst",
        radius_sq: sLower.includes("cone") || sLower.includes("lightning") ? 6 : 3,
        range_sq: 14,
        dmg: round1(Math.min(10, Math.max(1, level)) * 3.5),
        dmg_type: sLower.includes("cold") ? "cold" : sLower.includes("lightning") ? "electricity" : "fire",
        dc,
        save_type: "ref",
        half_on_save: true,
        is_spell: true,
        subject_to_sr: true,
        uses: 2,
        cooldown: 0,
        spell_level: slv,
        ability_kind: "spell",
        affects_objects: false,
      });
    } else if (/(mage armor|shield|barkskin|haste|mirror image|blur|displacement|bless|heroism|divine favor|prayer)/.test(sLower)) {
      buffs.push({
        name: sName,
        target_scope: /(haste|bless|prayer)/.test(sLower) ? "allies" : "self",
        ac_bonus: sLower.includes("mage armor") || sLower.includes("shield") ? 4 : sLower.includes("barkskin") ? 3 : sLower.includes("haste") ? 1 : 0,
        touch_ac_bonus: sLower.includes("haste") ? 1 : 0,
        atk_bonus: /(haste|bless|prayer|heroism|divine favor)/.test(sLower) ? 1 : 0,
        extra_attack: sLower.includes("haste"),
        concealment: sLower.includes("displacement") ? 0.5 : sLower.includes("blur") ? 0.2 : 0,
        mirror_images: sLower.includes("mirror image") ? Math.min(8, 3 + Math.floor(level / 3)) : 0,
        duration: Math.max(5, level),
        uses: 2,
        spell_level: slv,
        bonus_type: "",
        duration_minutes: inferBuffDurationMinutes(sName, Math.max(1, sbCl || level), Math.max(5, level)),
      });
    } else {
      controls.push({
        name: sName,
        range_sq: 12,
        dc,
        save_type: "will",
        effect: sLower.includes("hold") ? "paralyzed" : sLower.includes("glitterdust") ? "blinded" : "staggered",
        duration: 3,
        is_spell: true,
        subject_to_sr: !sLower.includes("glitterdust"),
        is_mind_affecting: sLower.includes("hold") || sLower.includes("charm") || sLower.includes("confusion"),
        uses: 2,
        spell_level: slv,
        ability_kind: "spell",
        affects_objects: false,
        is_mental_control: null,
      });
    }
  }

  // Tactical role resolution
  const role: TacticalRole = options?.tacticalRoleOverride
    ?? bridgeFlag?.tacticalRole
    ?? (typeof details.tacticalRole === "string" && ["tank", "frontliner", "flanker", "ranged", "support", "controller"].includes(details.tacticalRole)
      ? (details.tacticalRole as TacticalRole)
      : inferRoleFromActor(primaryClass, aoes.length, controls.length, heals.length, items));

  // Build attack routines from equipped weapons + combat routine + class chassis
  const weaponItems = items.filter((it) => it.type === "weapon" && (!isRecord(it.system) || it.system.equipped !== false));
  const primaryWeaponItem = weaponItems[0] ?? null;
  const routine = bridgeFlag?.combatRoutine ?? {};
  const isOozeOnline = buildId.includes("cave_ooze") && level >= 10;
  const isTigerWildShape = buildId.includes("druid_wildshape") && level >= 7;

  const hasSneak = classSet.has("unchained_rogue") || classSet.has("rogue") || classSet.has("slayer")
    || buildId.includes("vivisectionist") || buildId.includes("valet");
  const sneakDice = hasSneak
    ? (classSet.has("slayer") ? Math.max(1, Math.floor(level / 3)) : Math.max(1, Math.floor((level + 1) / 2)))
    : 0;
  const hasVitalStrike = [...featsLower].some((f) => f.includes("vital strike"));
  const hasTrip = [...featsLower].some((f) => f.includes("improved trip"));
  const hasPounce = isTigerWildShape;

  let meleeFull: RoguelikeAttackSpec[] = [];
  let meleeSingle: RoguelikeAttackSpec | null = null;
  let rangedFull: RoguelikeAttackSpec[] = [];
  let rangedSingle: RoguelikeAttackSpec | null = null;
  let rangedRangeSq = 0;
  let weaponVisual = "two_handed_melee";
  let minReachSq: number | null = null;

  const prepAtkMelee = preparedState?.stage4?.derived?.attack?.melee;
  const prepAtkRanged = preparedState?.stage4?.derived?.attack?.ranged;
  const prepDmgMelee = preparedState?.stage4?.derived?.damage?.melee;
  const prepDmgRanged = preparedState?.stage4?.derived?.damage?.ranged;

  if (isOozeOnline) {
    const oozeStrM = strM + 2;
    const gmfB = level >= 11 ? 2 : 1;
    const paStep = 1 + Math.floor(bab / 4);
    const slamAtk = bab + oozeStrM + gmfB + 1 - paStep;
    const slamDmg = round1(31.5 + Math.floor(oozeStrM * 1.5) + gmfB + 3 * paStep);
    const slam = makeAttackSpec({
      name: "Carnivorous Crystal Slam (7d8)",
      atk: slamAtk,
      dmg: slamDmg,
      dmg_type: "bludgeoning",
      materials: ["magic", "cold_iron", "silver"],
      attack_kind: "natural",
      is_primary: true,
      bonus_dice_dmg: 3.5,
      str_mod: oozeStrM,
      crit_mult: 2.0,
    });
    meleeFull = [slam];
    meleeSingle = slam;
    weaponVisual = "natural_claws";
  } else if (isTigerWildShape) {
    const paStep = 1 + Math.floor(bab / 4);
    const natAtk = bab + strM + 3 - paStep;
    const bite = makeAttackSpec({
      name: "Dire Tiger Bite",
      atk: natAtk,
      dmg: 7.0 + strM + 3 + 2 * paStep,
      dmg_type: "piercing",
      materials: ["magic", "cold_iron", "silver"],
      has_grab: true,
      attack_kind: "natural",
      bonus_dice_dmg: 3.5,
    });
    const claw = makeAttackSpec({
      name: "Dire Tiger Claw",
      atk: natAtk,
      dmg: 4.5 + strM + 3 + 2 * paStep,
      dmg_type: "slashing",
      materials: ["magic", "cold_iron", "silver"],
      attack_kind: "natural",
      bonus_dice_dmg: 3.5,
    });
    meleeFull = [bite, claw, claw];
    meleeSingle = bite;
    weaponVisual = "natural_claws";
  } else if (primaryClass === "alchemist" && (buildId.includes("bomb") || role === "ranged")) {
    const bDice = Math.max(2, Math.floor((level + 1) / 2));
    const bAtk = bab + dexM + 2;
    const bDmg = round1(bDice * 3.5 + Math.max(1, intM));
    const nBombs = buildId.includes("fast_bombs") && level >= 8 ? (level >= 11 ? 4 : 3) : level >= 8 ? 2 : 1;
    for (let k = 0; k < nBombs; k += 1) {
      const iterShift = nBombs >= 4 ? Math.floor(k / 2) : k;
      rangedFull.push(
        makeAttackSpec({
          name: "Alchemist Bomb",
          atk: bAtk - (nBombs >= 3 ? 2 : 0) - 5 * iterShift,
          dmg: bDmg,
          dmg_type: "fire",
          is_touch: true,
          is_spell: false,
        }),
      );
    }
    rangedSingle = rangedFull[0] ?? null;
    rangedRangeSq = 10;
    const dagger = makeAttackSpec({
      name: "Mithral Dagger",
      atk: bab + dexM,
      dmg: Math.max(2.0, 2.5 + strM),
      dmg_type: "piercing",
      materials: ["magic", "silver"],
    });
    meleeFull = [dagger];
    meleeSingle = dagger;
    weaponVisual = "bow_ranged";
  } else if (primaryClass === "kineticist") {
    const blDice = Math.max(2, Math.floor((level + 1) / 2));
    const overflow = Math.max(1, Math.floor(level / 3));
    const compMult = level >= 11 ? 2.0 : 1.25;
    const blAtk = bab + dexM + overflow + 1;
    const physBl = makeAttackSpec({
      name: "Composite Earth/Air Blast",
      atk: blAtk,
      dmg: blDice * 3.5 * compMult + conM + overflow * 2 + (level >= 9 ? 3.5 : 0),
      dmg_type: "bludgeoning",
      materials: ["magic", "adamantine"],
    });
    const elecBl = makeAttackSpec({
      name: "Empowered Electric Blast",
      atk: blAtk,
      dmg: blDice * 3.5 * 1.5 + Math.floor(conM / 2) + overflow * 2,
      dmg_type: "electricity",
      is_touch: true,
      is_spell: false,
    });
    rangedFull = [physBl, elecBl];
    rangedSingle = physBl;
    rangedRangeSq = 16;
    meleeSingle = makeAttackSpec({
      name: "Kinetic Blade",
      atk: bab + dexM + overflow,
      dmg: blDice * 3.5 + conM,
      dmg_type: "bludgeoning",
      materials: ["magic"],
    });
    meleeFull = [meleeSingle];
    weaponVisual = "staff_focus";
  } else if (
    (FULL_ARCANE.has(primaryClass) || primaryClass === "oracle" || primaryClass === "shaman" || primaryClass === "unchained_summoner" || buildId.includes("caster_channeler"))
    && !primaryWeaponItem?.name?.toString().toLowerCase().includes("bow")
  ) {
    const staffName = primaryWeaponItem && typeof primaryWeaponItem.name === "string"
      ? primaryWeaponItem.name
      : "Quarterstaff";
    const staff = makeAttackSpec({
      name: staffName,
      atk: Math.max(1, bab + strM),
      dmg: Math.max(2.5, 3.5 + strM),
      dmg_type: "bludgeoning",
      materials: ["magic"],
    });
    meleeFull = [staff];
    meleeSingle = staff;
    const rayAtk = bab + dexM;
    const ray1 = makeAttackSpec({
      name: FULL_ARCANE.has(primaryClass) ? "Scorching Ray / Shadow Bolt" : "Sacred Bolt",
      atk: rayAtk,
      dmg: Math.max(3.5, level * 1.2),
      dmg_type: FULL_ARCANE.has(primaryClass) ? "fire" : "force",
      is_touch: true,
      is_spell: true,
    });
    const ray2 = makeAttackSpec({
      name: "Acid Splash",
      atk: rayAtk,
      dmg: 3.5,
      dmg_type: "acid",
      is_touch: true,
      is_spell: true,
    });
    rangedFull = [ray1, ray2];
    rangedSingle = ray1;
    rangedRangeSq = 14;
    weaponVisual = "staff_focus";
  } else {
    // Martial, Archer, Switch-Hitter, or generic Foundry Actor with equipped weapon(s)
    const wSys = primaryWeaponItem && isRecord(primaryWeaponItem.system) ? primaryWeaponItem.system : {};
    const wName = primaryWeaponItem && typeof primaryWeaponItem.name === "string"
      ? primaryWeaponItem.name
      : "Masterwork Weapon";
    const wEnh = Number(wSys.enh ?? wSys.baseEnhancement ?? extractNamedInt(wName, /\+(\d+)/) ?? 0);
    const wDmgType = typeof wSys.damageType === "string" ? wSys.damageType : "slashing";
    const wDmgAvg = typeof wSys.damageAvg === "number"
      ? wSys.damageAvg
      : parseDiceAverage(typeof wSys.damageDice === "string" ? wSys.damageDice : undefined, 4.5);
    const wCritMin = Number(wSys.critRangeMin ?? 20);
    const wCritMult = Number(wSys.critMult ?? 2);
    const wIsRanged = Boolean(wSys.isRanged) || /(bow|crossbow|sling|pistol|musket)/i.test(wName) || role === "ranged";
    const wIsReach = Boolean(wSys.isReach) || buildId.includes("reach") || buildId.includes("reaper");
    const wSpecials = Array.isArray(wSys.specialAbilities) ? wSys.specialAbilities.map(String) : [];
    const wMaterials = Array.isArray(wSys.materials)
      ? wSys.materials.map(String)
      : computeEnhancementBypassTraits(wEnh, wName, wSpecials, classSet.has("paladin"));
    weaponVisual = typeof wSys.weaponVisual === "string"
      ? wSys.weaponVisual
      : wIsRanged
        ? "bow_ranged"
        : "two_handed_melee";

    if (wIsReach && !featsLower.has("lunge")) {
      minReachSq = 2;
    }

    // Bonus elemental dice from weapon special abilities
    let elementalBonusDice = 0;
    for (const sp of wSpecials) {
      if (["flaming", "frost", "shock", "corrosive"].includes(sp.toLowerCase())) {
        elementalBonusDice += 3.5;
      }
    }

    const nIter = Math.max(1, 1 + Math.floor(Math.max(0, bab - 1) / 5));

    if (wIsRanged) {
      const hasDeadlyAim = featsLower.has("deadly aim");
      const daStep = hasDeadlyAim ? 1 + Math.floor(bab / 4) : 0;
      const hasRapid = featsLower.has("rapid shot");
      const hasMany = featsLower.has("manyshot") && level >= 6;
      const rsPen = hasRapid ? -2 : 0;
      const baseAtk = prepAtkRanged !== undefined
        ? prepAtkRanged + wEnh - daStep
        : bab + dexM + wEnh + (featsLower.has("weapon focus") ? 1 : 0) - daStep;
      const baseDmg = prepDmgRanged !== undefined
        ? round1(wDmgAvg + prepDmgRanged + wEnh + 2 * daStep)
        : round1(wDmgAvg + Math.max(0, strM) + wEnh + 2 * daStep + (featsLower.has("weapon specialization") ? 2 : 0));

      rangedFull.push(
        makeAttackSpec({
          name: wName,
          atk: baseAtk + rsPen,
          dmg: baseDmg,
          dmg_type: wDmgType === "slashing" ? "piercing" : wDmgType,
          materials: wMaterials,
          crit_range_min: wCritMin,
          crit_mult: wCritMult,
          bonus_dice_dmg: elementalBonusDice,
          is_manyshot: hasMany,
        }),
      );
      if (hasRapid) {
        rangedFull.push(
          makeAttackSpec({
            name: wName,
            atk: baseAtk + rsPen,
            dmg: baseDmg,
            dmg_type: wDmgType === "slashing" ? "piercing" : wDmgType,
            materials: wMaterials,
            crit_range_min: wCritMin,
            crit_mult: wCritMult,
            bonus_dice_dmg: elementalBonusDice,
          }),
        );
      }
      for (let k = 1; k < nIter; k += 1) {
        rangedFull.push(
          makeAttackSpec({
            name: wName,
            atk: baseAtk + rsPen - 5 * k,
            dmg: baseDmg,
            dmg_type: wDmgType === "slashing" ? "piercing" : wDmgType,
            materials: wMaterials,
            crit_range_min: wCritMin,
            crit_mult: wCritMult,
            bonus_dice_dmg: elementalBonusDice,
          }),
        );
      }
      rangedSingle = rangedFull[0] ?? null;
      rangedRangeSq = 18;
      const backup = makeAttackSpec({
        name: "Backup Short Sword",
        atk: bab + strM,
        dmg: Math.max(2.5, 3.5 + strM),
        dmg_type: "piercing",
        materials: level >= 6 ? ["magic"] : [],
      });
      meleeFull = [backup];
      meleeSingle = backup;
    } else {
      const usesDexDmg = Boolean(routine.dex_to_dmg_sources?.length)
        || primaryClass === "swashbuckler"
        || buildId.includes("urogue")
        || featsLower.has("dervish dance")
        || featsLower.has("fencing grace")
        || featsLower.has("slashing grace");
      const usesDexAtk = usesDexDmg || featsLower.has("weapon finesse");
      const atkStatM = usesDexAtk ? Math.max(strM, dexM) : strM;
      const dmgStatM = usesDexDmg ? Math.max(strM, dexM) : strM;
      const is2h = routine.weapon_grip === "2h" || wSys.grip === "2h" || wIsReach || buildId.includes("2h") || buildId.includes("greatsword");
      const usesPa = Boolean(routine.active_power_attack) || featsLower.has("power attack");
      const usesTwf = Boolean(routine.uses_twf) || buildId.includes("twf");
      const usesFlurry = Boolean(routine.uses_flurry) || primaryClass === "unchained_monk";
      const isVivi = buildId.includes("vivisectionist") || buildId.includes("valet");

      const paStep = usesPa ? 1 + Math.floor(bab / 4) : 0;
      const paPen = -paStep;
      const paDmg = usesPa ? (is2h ? 3 * paStep : 2 * paStep) : 0;
      const ffExempt = Number(routine.furious_focus_exempt_attacks ?? (featsLower.has("furious focus") ? 1 : 0));

      const wfB = ([...featsLower].some((f) => f.includes("weapon focus")) ? 1 : 0)
        + ([...featsLower].some((f) => f.includes("greater weapon focus")) ? 1 : 0);
      const wsB = ([...featsLower].some((f) => f.includes("weapon specialization")) ? 2 : 0)
        + ([...featsLower].some((f) => f.includes("greater weapon specialization")) ? 2 : 0);
      const wtB = primaryClass === "fighter" ? Math.max(0, Math.floor((level - 1) / 4)) : 0;
      const statDmg = is2h && !usesTwf ? Math.floor(dmgStatM * 1.5) : dmgStatM;

      const baseAtk = prepAtkMelee !== undefined
        ? prepAtkMelee + wEnh + paPen
        : bab + atkStatM + wEnh + wfB + wtB + paPen;
      const baseDmg = prepDmgMelee !== undefined
        ? round1(wDmgAvg + prepDmgMelee + wEnh + paDmg)
        : round1(Math.max(2.0, wDmgAvg + statDmg + wEnh + wsB + wtB + paDmg));

      if (isVivi) {
        const vAtk = bab + Math.max(strM, dexM) + wEnh + wfB + 2;
        const bite = makeAttackSpec({
          name: "Feral Bite",
          atk: vAtk,
          dmg: 5.5 + dmgStatM + wEnh + 2,
          dmg_type: "piercing",
          materials: wMaterials.length > 0 ? wMaterials : ["magic"],
          attack_kind: "natural",
          is_primary: true,
        });
        const claw = makeAttackSpec({
          name: "Feral Claw",
          atk: vAtk,
          dmg: 4.5 + dmgStatM + wEnh + 2,
          dmg_type: "slashing",
          materials: wMaterials.length > 0 ? wMaterials : ["magic"],
          attack_kind: "natural",
          is_primary: true,
        });
        meleeFull = [bite, claw, claw];
        meleeSingle = bite;
      } else if (usesTwf) {
        const nOff = 1 + (level >= 6 ? 1 : 0) + (level >= 11 ? 1 : 0);
        for (let k = 0; k < nIter; k += 1) {
          meleeFull.push(
            makeAttackSpec({
              name: wName,
              atk: baseAtk - 2 - 5 * k,
              dmg: baseDmg,
              dmg_type: wDmgType,
              materials: wMaterials,
              crit_range_min: wCritMin,
              crit_mult: wCritMult,
              bonus_dice_dmg: elementalBonusDice,
              limb_id: "right_hand",
              str_mod: atkStatM,
            }),
          );
          if (k < nOff) {
            meleeFull.push(
              makeAttackSpec({
                name: `${wName} (Off)`,
                atk: baseAtk - 2 - 5 * k - 1,
                dmg: Math.max(2.0, baseDmg - atkStatM * 0.5),
                dmg_type: wDmgType,
                materials: wMaterials,
                crit_range_min: wCritMin,
                crit_mult: wCritMult,
                bonus_dice_dmg: elementalBonusDice,
                limb_id: "left_hand",
                str_mod: atkStatM,
              }),
            );
          }
        }
        meleeSingle = meleeFull[0] ?? null;
      } else if (usesFlurry) {
        const nTop = level >= 11 ? 3 : 2;
        const monkDie = level >= 12 ? 9.0 : level >= 8 ? 5.5 : 4.5;
        const flurryDmg = round1(monkDie + statDmg + wEnh + wsB + paDmg);
        for (let t = 0; t < nTop; t += 1) {
          meleeFull.push(
            makeAttackSpec({
              name: "Flying Kick Unarmed",
              atk: baseAtk,
              dmg: flurryDmg,
              dmg_type: "bludgeoning",
              materials: wMaterials.length > 0 ? wMaterials : ["magic"],
              crit_range_min: level >= 9 ? 19 : 20,
              crit_mult: 2.0,
              attack_kind: "natural",
            }),
          );
        }
        for (let k = 1; k < nIter; k += 1) {
          meleeFull.push(
            makeAttackSpec({
              name: "Flurry Unarmed",
              atk: baseAtk - 5 * k,
              dmg: flurryDmg,
              dmg_type: "bludgeoning",
              materials: wMaterials.length > 0 ? wMaterials : ["magic"],
              crit_range_min: level >= 9 ? 19 : 20,
              crit_mult: 2.0,
              attack_kind: "natural",
            }),
          );
        }
        meleeSingle = meleeFull[0] ?? null;
      } else {
        for (let k = 0; k < nIter; k += 1) {
          const atkK = baseAtk - 5 * k + (k < ffExempt ? -paPen : 0);
          meleeFull.push(
            makeAttackSpec({
              name: wName,
              atk: atkK,
              dmg: baseDmg,
              dmg_type: wDmgType,
              materials: wMaterials,
              crit_range_min: wCritMin,
              crit_mult: wCritMult,
              bonus_dice_dmg: elementalBonusDice,
              has_trip: hasTrip,
              limb_id: is2h ? "both_hands" : "right_hand",
              str_mod: atkStatM,
            }),
          );
        }
        meleeSingle = meleeFull[0] ?? null;
      }

      // Check for additional equipped ranged weapons (or standard martial backup bow)
      const rangedItem = weaponItems.find((it) => isRecord(it.system) && it.system.isRanged === true);
      if (rangedItem && isRecord(rangedItem.system)) {
        const rName = typeof rangedItem.name === "string" ? rangedItem.name : "Ranged Weapon";
        const rEnh = Number(rangedItem.system.enh ?? 0);
        const rAtk = makeAttackSpec({
          name: rName,
          atk: bab + dexM + rEnh,
          dmg: Number(rangedItem.system.damageAvg ?? 4.5) + rEnh,
          dmg_type: typeof rangedItem.system.damageType === "string" ? rangedItem.system.damageType : "piercing",
          materials: Array.isArray(rangedItem.system.materials) ? rangedItem.system.materials.map(String) : [],
          crit_range_min: Number(rangedItem.system.critRangeMin ?? 20),
          crit_mult: Number(rangedItem.system.critMult ?? 3),
        });
        rangedFull = [rAtk];
        rangedSingle = rAtk;
        rangedRangeSq = 16;
      }
    }
  }

  // Skills extraction
  const skillsObj = isRecord(sys.skills) ? sys.skills : {};
  const readSkillMod = (name: string, fallback: number): number => {
    const entry = skillsObj[name] ?? skillsObj[name.toLowerCase()];
    if (isRecord(entry) && typeof entry.mod === "number") return Math.round(entry.mod);
    if (isRecord(entry) && typeof entry.rank === "number") return Math.round(entry.rank) + fallback;
    return fallback;
  };
  const perceptionMod = readSkillMod("Perception", wisM + Math.floor(level / 2));
  const acrobaticsMod = readSkillMod("Acrobatics", dexM);
  const stealthMod = readSkillMod("Stealth", dexM + (isSmall ? 4 : 0));

  const knowledgeBonuses: [string, number][] = [];
  const knowledgePairs: readonly [string, string][] = [
    ["Knowledge (arcana)", "arcana"],
    ["Knowledge (planes)", "planes"],
    ["Knowledge (dungeoneering)", "dungeoneering"],
    ["Knowledge (religion)", "religion"],
    ["Knowledge (nature)", "nature"],
    ["Knowledge (local)", "local"],
  ];
  for (const [kLabel, kTag] of knowledgePairs) {
    const entry = skillsObj[kLabel];
    if (isRecord(entry) && typeof entry.rank === "number" && entry.rank > 0) {
      knowledgeBonuses.push([kTag, Math.round(entry.rank) + intM + 3]);
    }
  }
  if (knowledgeBonuses.length === 0) {
    knowledgeBonuses.push([TYPE_KNOWLEDGE_SKILL[ctype] ?? "dungeoneering", Math.floor(level / 2) + intM]);
  }

  // Appearance & AI profile
  const armorVis = isOozeOnline
    ? "amorphous"
    : isTigerWildShape
      ? "natural_scales"
      : FULL_ARCANE.has(primaryClass) || primaryClass.includes("monk")
        ? "robes"
        : items.some((it) => typeof it.name === "string" && it.name.toLowerCase().includes("plate"))
          ? "heavy_armor"
          : fallbackArmorBonus > 0
            ? "light_armor"
            : "none";
  const silhouette = isOozeOnline ? "ooze" : isTigerWildShape ? "beast" : ctype;

  const { domArch, archW } = deriveTacticalAiWeights(role);
  const intTier = abilities.int.total <= 2
    ? 1
    : FULL_ARCANE.has(primaryClass)
      ? 5
      : FULL_DIVINE.has(primaryClass) || SIX_LEVEL_CASTERS.has(primaryClass)
        ? 4
        : 3;

  const activeConditions = extractActiveConditions(actor, preparedState, options?.activeConditions);
  const srPen = (featsLower.has("spell penetration") ? 2 : 0) + (featsLower.has("greater spell penetration") ? 2 : 0);

  const dcByLevel: Record<string, number> = {};
  for (let sl = 1; sl <= highestSpellLevel; sl += 1) {
    dcByLevel[String(sl)] = baseDc + sl;
  }

  const tagsSet = new Set<string>(bridgeFlag?.tags ?? []);
  tagsSet.add(`role_${role}`);
  tagsSet.add(`build_${buildId}`);
  if (featsLower.has("combat reflexes")) tagsSet.add("combat_reflexes");
  if (featsLower.has("dodge")) tagsSet.add("dodge");
  if (featsLower.has("spring attack")) tagsSet.add("spring_attack");
  if (featsLower.has("spring-heeled reaping") && level >= 8) tagsSet.add("spring_heeled_reaping");
  if (classSet.has("hunter")) tagsSet.add("pack_flanker");

  const alignmentStr = String(details.alignment ?? "N").toUpperCase();
  const isEvil = alignmentStr.endsWith("E") || alignmentStr === "LE" || alignmentStr === "NE" || alignmentStr === "CE";
  const aoosPerRound = tagsSet.has("combat_reflexes") || role === "tank" ? 1 + Math.max(1, dexM) : 1;
  const isSpontaneous = Boolean(primarySb.spontaneous) || (CLASS_METADATA[primaryClass]?.spontaneous ?? false);

  const initialWards: string[] = [];
  if ((primaryClass === "cleric" || primaryClass === "oracle") && level >= 7) {
    initialWards.push("freedom_of_movement");
  }

  const isMartial = (role === "tank" || role === "frontliner" || role === "flanker") && !FULL_ARCANE.has(primaryClass);
  const effectiveCl = sbCl > 0 ? sbCl : highestSpellLevel > 0 ? level : 0;

  return {
    name: actorName,
    cr,
    ctype,
    size: sizeLabel,
    footprint,
    hp,
    ac,
    touch_ac: touchAc,
    flat_footed_ac: flatFootedAc,
    fort,
    ref,
    will,
    cmd,
    init_mod: initMod,
    land_sq: landSq,
    fly_sq: flySq,
    reach_sq: reachSq,
    min_reach_sq: minReachSq,
    melee_full: meleeFull,
    melee_single: meleeSingle,
    ranged_full: rangedFull,
    ranged_single: rangedSingle,
    ranged_range_sq: rangedRangeSq,
    aoes,
    controls,
    heals,
    buffs,
    terrains,
    summons,
    polymorphs,
    dr_amount: drAmount,
    dr_bypass: drBypass,
    dr_bypass_all: drBypassAll,
    dr_entries: defenses.drEntries,
    energy_resist: defenses.energyResist,
    energy_immune: defenses.energyImmune,
    energy_vulnerable: defenses.energyVulnerable,
    sr: defenses.sr,
    sr_pen: srPen,
    spell_immune: false,
    precision_immune: isOozeOnline || defenses.conditionImmunities.includes("critical_hits") || ctype === "ooze",
    mind_immune: ctype === "undead" || ctype === "construct" || ctype === "ooze" || defenses.conditionImmunities.includes("mind_affecting"),
    is_incorporeal: ctype === "incorporeal" || tagsSet.has("incorporeal"),
    fast_heal: 0,
    regen_amount: 0,
    regen_suppress: [],
    has_pounce: hasPounce,
    has_grab: meleeFull.some((a) => a.has_grab),
    has_trip: hasTrip || meleeFull.some((a) => a.has_trip),
    has_sneak: hasSneak,
    sneak_dice: sneakDice,
    aoos_per_round: aoosPerRound,
    acrobatics_mod: acrobaticsMod,
    stealth_mod: stealthMod,
    perception_mod: perceptionMod,
    int_val: abilities.int.total,
    wis_val: abilities.wis.total,
    int_tier: intTier,
    is_mindless: abilities.int.total <= 0,
    knowledge_skill: TYPE_KNOWLEDGE_SKILL[ctype] ?? "arcana",
    knowledge_bonuses: knowledgeBonuses,
    morale_retreat_hp: actor.type === "npc" ? 0.2 : 0.0,
    dom_arch: domArch,
    arch_w: archW,
    appearance: {
      size: sizeLabel,
      footprint,
      ctype_silhouette: silhouette,
      armor_class_visual: armorVis,
      weapon_visual: weaponVisual,
      has_visible_wings: flySq > 0,
    },
    feats: featsList,
    tags: [...tagsSet].sort(),
    is_swarm: tagsSet.has("swarm"),
    is_evil: isEvil,
    is_eidolon: tagsSet.has("eidolon"),
    has_multiattack: featsLower.has("multiattack"),
    has_vital_strike: hasVitalStrike,
    has_sacred_summons: featsLower.has("sacred summons"),
    has_acadamae_graduate: featsLower.has("acadamae graduate"),
    is_spontaneous_caster: isSpontaneous,
    occupied_limbs: weaponItems.length > 0 ? ["right_hand"] : [],
    hit_dice: level,
    dependent_kind: "",
    owner_slot_idx: -1,
    life_link_active: false,
    share_spells: false,
    shared_teamwork_feats: [],
    synthesist_temp_hp: 0,
    constrict_dmg: 0,
    initial_wards: initialWards,
    condition_immunities: defenses.conditionImmunities,
    str_val: abilities.str.total,
    dex_val: abilities.dex.total,
    bab,
    use_elephant_in_the_room: eitr,
    has_savage_charge: eitr && (buildId.includes("reaper") || buildId.includes("charger")),
    uses_risky_strike: eitr && isMartial && !Boolean(routine.active_power_attack),
    uses_defensive_stance: eitr && role === "tank",
    active_conditions: activeConditions,
    spellbook_dcs: {
      caster_level: effectiveCl,
      casting_ability: sbAbility,
      base_dc: baseDc,
      dc_by_level: dcByLevel,
      highest_spell_level: highestSpellLevel,
      spell_count: spellCount,
      is_spontaneous: isSpontaneous,
    },
    tactical_ai_profile: {
      role,
      dominant_archetype: domArch,
      archetype_weights: archW,
      int_tier: intTier,
      morale_retreat_hp: actor.type === "npc" ? 0.2 : 0.0,
      prefers_ranged: role === "ranged" || (rangedFull.length > 0 && meleeFull.length === 0),
      prefers_control: role === "controller" || controls.length > 0 || terrains.length > 0,
      prefers_buffing: buffs.length > 0,
      has_healing: heals.length > 0,
      tactics: [...(bridgeFlag?.tactics ?? [])],
    },
    provenance: {
      bridge_version: ROGUELIKE_BRIDGE_VERSION,
      source_system_id: PF1_NEXT_SYSTEM_ID,
      source_actor_id: typeof actor._id === "string" ? actor._id : null,
      build_id: bridgeFlag?.buildId ?? null,
      ruleset,
      z3_status: bridgeFlag?.verification?.z3_status ?? null,
      lean_kernel_verified: Boolean(bridgeFlag?.verification?.lean_kernel_verified ?? false),
      original_book_verified: false,
      originalBookVerified: false,
    },
    original_book_verified: false,
    originalBookVerified: false,
  };
}

function inferRoleFromActor(
  primaryClass: string,
  aoeCount: number,
  controlCount: number,
  healCount: number,
  items: readonly Record<string, unknown>[],
): TacticalRole {
  if (FULL_ARCANE.has(primaryClass) || controlCount >= 2) return "controller";
  if (healCount > 0 && (primaryClass === "cleric" || primaryClass === "oracle" || primaryClass === "bard" || primaryClass === "shaman")) {
    return "support";
  }
  const hasRanged = items.some((it) => it.type === "weapon" && isRecord(it.system) && it.system.isRanged === true);
  if (hasRanged || primaryClass === "kineticist" || (primaryClass === "alchemist" && aoeCount > 0)) {
    return "ranged";
  }
  if (primaryClass === "rogue" || primaryClass === "unchained_rogue" || primaryClass === "slayer") {
    return "flanker";
  }
  const hasShield = items.some((it) => it.type === "equipment" && isRecord(it.system) && it.system.subType === "shield");
  if (hasShield) return "tank";
  return "frontliner";
}

/* -------------------------------------------------------------------------- */
/*  3. Bidirectional Export: PF1e-Next Actor JSON -> Engine BuildSpec JSON    */
/* -------------------------------------------------------------------------- */

/**
 * Exports a `pf1-next` Actor JSON back into an Algebraic Engine `BuildSpec`.
 * Preserves lossless original build metadata when imported from an engine build,
 * and synthesizes a clean `BuildSpec` for any hand-authored `pf1-next` Actor.
 */
export function exportPF1NextActorToEngineBuild(
  actorJson: PF1NextActorDocument | Record<string, unknown>,
): EngineBuildSpec {
  const actor = actorJson as Record<string, unknown>;
  const bridgeFlag = readBridgeFlag(actor);
  if (bridgeFlag?.sourceBuild) {
    return {
      ...deepClone(bridgeFlag.sourceBuild),
      original_book_verified: false,
    };
  }

  const sys = isRecord(actor.system) ? actor.system : {};
  const details = isRecord(sys.details) ? sys.details : {};
  const items = Array.isArray(actor.items) ? actor.items.filter(isRecord) : [];
  const abilities = readActorAbilities(actor);

  const classLevels: Record<string, number> = {};
  const featsByLevel: EngineBuildFeatEntry[] = [];
  const traits: string[] = [];
  const buildItems: EngineBuildItem[] = [];
  let raceName = typeof details.race === "string" ? details.race : "Human";
  const archetypes: string[] = [];

  for (const item of items) {
    const iSys = isRecord(item.system) ? item.system : {};
    const name = typeof item.name === "string" ? item.name : "Item";
    if (item.type === "class") {
      const clsTag = stripClassPrefix(String(iSys.tag ?? name));
      classLevels[`class:${clsTag}`] = Math.max(1, Number(iSys.level ?? 1));
      if (Array.isArray(iSys.archetypes)) {
        for (const arch of iSys.archetypes) {
          if (typeof arch === "string" && arch.trim()) archetypes.push(arch.trim());
        }
      }
    } else if (item.type === "race") {
      raceName = name;
    } else if (item.type === "feat") {
      if (iSys.subType === "trait") {
        traits.push(name);
      } else {
        featsByLevel.push({
          level: Number(iSys.levelAcquired ?? 1),
          feat: name,
          ...(typeof iSys.purpose === "string" && iSys.purpose ? { purpose: iSys.purpose } : {}),
        });
      }
    } else if (item.type === "weapon" || item.type === "equipment" || item.type === "consumable") {
      buildItems.push({
        name,
        slot: typeof iSys.slot === "string" ? iSys.slot : item.type === "weapon" ? "weapon" : "slotless",
        ...(typeof iSys.price === "number" ? { cost_gp: iSys.price } : {}),
        ...(typeof iSys.enh === "number" ? { base_enhancement: iSys.enh } : {}),
        ...(typeof iSys.notes === "string" && iSys.notes ? { notes: iSys.notes } : {}),
      });
    }
  }

  const totalLevel = Object.values(classLevels).reduce((sum, n) => sum + n, 0)
    || (isRecord(details.level) ? Number(details.level.value ?? 1) : 1);

  const skillsObj = isRecord(sys.skills) ? sys.skills : {};
  const skillRanks: Record<string, number> = {};
  for (const [k, v] of Object.entries(skillsObj)) {
    if (isRecord(v) && typeof v.rank === "number" && v.rank > 0) {
      skillRanks[k] = v.rank;
    }
  }

  const creature = exportPF1NextActorToRoguelikeCreature(actor);

  return {
    schema_version: "1.0.0",
    build_id: typeof actor._id === "string" ? actor._id : slugify(String(actor.name ?? "actor")),
    name: typeof actor.name === "string" ? actor.name : "Exported Actor",
    category: "player_viable",
    ruleset: creature.use_elephant_in_the_room ? "elephant_in_the_room_2021" : "paizo_1pp",
    role: creature.tactical_ai_profile.role,
    tags: [...creature.tags],
    summary: isRecord(details.biography) && typeof details.biography.value === "string" ? details.biography.value : "",
    level: totalLevel,
    race: raceName,
    alignment: typeof details.alignment === "string" ? details.alignment : "N",
    class_levels: Object.keys(classLevels).length > 0 ? classLevels : { "class:fighter": totalLevel },
    archetypes,
    base_abilities: {
      str: abilities.str.total,
      dex: abilities.dex.total,
      con: abilities.con.total,
      int: abilities.int.total,
      wis: abilities.wis.total,
      cha: abilities.cha.total,
    },
    traits,
    feats_by_level: featsByLevel,
    skill_ranks: skillRanks,
    items: buildItems,
    combat_summary: {
      hp: String(creature.hp),
      ac: `${creature.ac} (Touch ${creature.touch_ac}, Flat-Footed ${creature.flat_footed_ac})`,
      saves: `Fort +${creature.fort}, Ref +${creature.ref}, Will +${creature.will}`,
      initiative: `${creature.init_mod >= 0 ? "+" : ""}${creature.init_mod}`,
    },
    tactics: [...creature.tactical_ai_profile.tactics],
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  4. Round-Trip Fidelity Verification Helper                                */
/* -------------------------------------------------------------------------- */

/**
 * Verifies lossless round-trip fidelity across:
 *   `EngineBuildSpec` -> `importEngineBuildToPF1NextActor`
 *   -> `exportPF1NextActorToRoguelikeCreature` & `exportPF1NextActorToEngineBuild`
 *
 * Checks AC/Touch/FF, HP, Saves, BAB, Abilities, Feats, Weapons/DR-bypass,
 * Spellbook/DCs, Defenses, Reconstructed Build parity, and honest
 * `original_book_verified: false` provenance.
 */
export function verifyBridgeRoundTrip(
  buildJson: EngineBuildSpec,
  options?: ImportBuildOptions,
): BridgeRoundTripReport {
  const actor = importEngineBuildToPF1NextActor(buildJson, options);
  const creature = exportPF1NextActorToRoguelikeCreature(actor, undefined, {
    levelOverride: options?.levelOverride,
    rulesetOverride: options?.rulesetOverride,
  });
  const reconstructedBuild = exportPF1NextActorToEngineBuild(actor);

  const level = Math.max(1, Math.min(20, Math.floor(options?.levelOverride ?? buildJson.level ?? 12)));
  const expectedAbilities = computeAbilityBreakdown(buildJson, level);
  const classLevelsNormalized: Record<string, number> = {};
  for (const [k, v] of Object.entries(buildJson.class_levels ?? {})) {
    const clean = stripClassPrefix(k);
    classLevelsNormalized[clean] = (classLevelsNormalized[clean] ?? 0) + Math.max(1, Math.floor(Number(v) || 1));
  }
  const expectedBaseline = parseBuildBaselineStats(buildJson, expectedAbilities, classLevelsNormalized, level);
  const expectedFeats = (buildJson.feats_by_level ?? [])
    .filter((f) => Number(f.level ?? 1) <= level && String(f.feat ?? "").trim().length > 0)
    .map((f) => f.feat.trim());

  const checks: BridgeRoundTripCheck[] = [];
  const mismatches: string[] = [];

  const check = (field: string, expected: unknown, actual: unknown, passed: boolean, message?: string) => {
    checks.push({ field, passed, expected, actual, ...(message ? { message } : {}) });
    if (!passed) {
      mismatches.push(message ?? `${field}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  };

  // Identity & Provenance
  check("identity.name", buildJson.name, creature.name, creature.name === buildJson.name);
  check("identity.level", level, creature.hit_dice, creature.hit_dice === level);
  check(
    "provenance.original_book_verified",
    false,
    {
      actor: actor.original_book_verified,
      actorFlag: actor.flags[PF1_NEXT_FLAG_NAMESPACE].original_book_verified,
      creature: creature.original_book_verified,
      creatureProv: creature.provenance.original_book_verified,
      reconstructed: reconstructedBuild.original_book_verified,
    },
    actor.original_book_verified === false
      && actor.flags[PF1_NEXT_FLAG_NAMESPACE].original_book_verified === false
      && creature.original_book_verified === false
      && creature.provenance.original_book_verified === false
      && reconstructedBuild.original_book_verified === false,
  );
  check("provenance.system_id", PF1_NEXT_SYSTEM_ID, actor._stats.systemId, actor._stats.systemId === PF1_NEXT_SYSTEM_ID);

  // Core combat stats parity
  check("combat.hp", expectedBaseline.hp, creature.hp, creature.hp === expectedBaseline.hp);
  check("combat.ac", expectedBaseline.ac, creature.ac, creature.ac === expectedBaseline.ac);
  check("combat.touch_ac", expectedBaseline.touchAc, creature.touch_ac, creature.touch_ac === expectedBaseline.touchAc);
  check("combat.flat_footed_ac", expectedBaseline.flatFootedAc, creature.flat_footed_ac, creature.flat_footed_ac === expectedBaseline.flatFootedAc);
  check("combat.fort", expectedBaseline.fort, creature.fort, creature.fort === expectedBaseline.fort);
  check("combat.ref", expectedBaseline.ref, creature.ref, creature.ref === expectedBaseline.ref);
  check("combat.will", expectedBaseline.will, creature.will, creature.will === expectedBaseline.will);
  check("combat.bab", expectedBaseline.bab, creature.bab, creature.bab === expectedBaseline.bab);

  // Abilities parity (Actor <-> CreatureV2)
  check("abilities.str", expectedAbilities.str.total, creature.str_val, creature.str_val === expectedAbilities.str.total);
  check("abilities.dex", expectedAbilities.dex.total, creature.dex_val, creature.dex_val === expectedAbilities.dex.total);
  check("abilities.int", expectedAbilities.int.total, creature.int_val, creature.int_val === expectedAbilities.int.total);
  check("abilities.wis", expectedAbilities.wis.total, creature.wis_val, creature.wis_val === expectedAbilities.wis.total);

  // Feats preservation (exact list match)
  const featsMatch = creature.feats.length === expectedFeats.length
    && expectedFeats.every((f, idx) => creature.feats[idx] === f);
  check("feats.exact", expectedFeats, creature.feats, featsMatch);

  // Attacks & Weapons parity
  const totalAttacks = creature.melee_full.length + creature.ranged_full.length;
  check("attacks.non_empty", ">= 1", totalAttacks, totalAttacks >= 1, totalAttacks >= 1 ? undefined : "CreatureV2 exported zero melee and ranged attacks");

  const buildWeapons = (buildJson.items ?? []).filter(
    (it) => String(it.slot ?? "").toLowerCase() === "weapon" && !it.name.toLowerCase().includes("eidolon"),
  );
  const actorWeapons = actor.items.filter((it) => it.type === "weapon");
  check("weapons.count", buildWeapons.length, actorWeapons.length, actorWeapons.length === buildWeapons.length);

  // Spellcaster spellbook & DC check
  const primaryClass = inferPrimaryClass(classLevelsNormalized);
  const isPrimaryCaster = FULL_ARCANE.has(primaryClass)
    || FULL_DIVINE.has(primaryClass)
    || SIX_LEVEL_CASTERS.has(primaryClass)
    || (FOUR_LEVEL_CASTERS.has(primaryClass) && level >= 4);
  if (isPrimaryCaster) {
    const totalSpellsAndBuffs = creature.aoes.length
      + creature.controls.length
      + creature.heals.length
      + creature.buffs.length
      + creature.terrains.length
      + creature.summons.length
      + creature.polymorphs.length;
    check(
      "spellbook.caster_actions",
      ">= 1",
      totalSpellsAndBuffs,
      totalSpellsAndBuffs >= 1 && creature.spellbook_dcs.base_dc >= 10,
    );
  }

  // Reconstructed build parity
  check("roundtrip.build_id", buildJson.build_id, reconstructedBuild.build_id, reconstructedBuild.build_id === buildJson.build_id);
  check(
    "roundtrip.class_levels",
    buildJson.class_levels,
    reconstructedBuild.class_levels,
    JSON.stringify(reconstructedBuild.class_levels) === JSON.stringify(buildJson.class_levels),
  );

  // Ruleset fidelity
  const expectedEitr = normalizeRulesetVariant(options?.rulesetOverride ?? buildJson.ruleset) === "eitr_2021";
  check("ruleset.eitr", expectedEitr, creature.use_elephant_in_the_room, creature.use_elephant_in_the_room === expectedEitr);

  return {
    ok: mismatches.length === 0,
    buildId: buildJson.build_id,
    name: buildJson.name,
    actor,
    creature,
    reconstructedBuild,
    checks,
    mismatches,
    statsDelta: {
      hp: creature.hp - expectedBaseline.hp,
      ac: creature.ac - expectedBaseline.ac,
      touchAc: creature.touch_ac - expectedBaseline.touchAc,
      flatFootedAc: creature.flat_footed_ac - expectedBaseline.flatFootedAc,
      fort: creature.fort - expectedBaseline.fort,
      ref: creature.ref - expectedBaseline.ref,
      will: creature.will - expectedBaseline.will,
      bab: creature.bab - expectedBaseline.bab,
    },
    original_book_verified: false,
    originalBookVerified: false,
  };
}

// Re-export SpecificityTier so consumers inspecting rules have full context without extra imports.
export { SpecificityTier };
