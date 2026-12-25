/**
 * PF1e-Next Elephant in the Room (2021, v2.2) Optional Ruleset Runtime Engine (Phase 2-2).
 *
 * Pure TypeScript — zero Foundry VTT globals, zero DOM dependencies.
 * Enforces 100% parity with all 14 EitR 2021 verification checks (and formal/PF1e/ElephantInTheRoom.lean
 * + dataset/pf1_ir_v1/eitr_2021_overrides.json) with strict isolation: ZERO EitR rules or
 * capabilities ever leak into `rulesetVariant === "paizo_1pp"`.
 *
 * Provenance: original_book_verified: false. Optional 3PP supplement (Mathew & Michael Iantorno,
 * OGL v1.0a, Third printing v2.2 April 2021).
 */

import {
  EITR_FEAT_ALIASES,
  EITR_REMOVED_FEAT_IDS,
  EITR_WEAPON_GROUP_SCOPED_FEATS,
  checkFeatPrerequisites,
  getEitrGtwfOffhandAttacks,
  isEitrRemovedFeat,
  isEitrUniversalPrereqSatisfied,
  isVitalStrikeLegal,
  normalizeFeatId,
  validateFeatSchedule,
  type ActorPrerequisiteState,
  type FeatDefinition,
  type PrerequisiteCheckResult,
  type ScheduleValidationResult,
  type ScheduledFeatPick,
} from "../engine/prerequisite-dag";
import { getCompiledFeatPrereq, toFeatDefinition } from "./compiled-index";
import {
  SpecificityTier,
  createRuleCitation,
  type AbilityKey,
  type ChoiceSetRule,
  type FlatModifierRule,
  type PF1RuleElementSource,
  type RollOptionRule,
  type RulesetVariant,
  type StatReplacementRule,
} from "../engine/types";
import { matchesRulesetScope } from "./formula";
import { instantiateCoreTemplate } from "./templates/core-mechanics";

export const EITR_RULESET_PROVENANCE = Object.freeze({
  rulesetId: "elephant_in_the_room_2021" as const,
  isThirdPartyOptional: true as const,
  sourceTitle: "The Elephant in the Room: Feat Taxes in Pathfinder (2021)",
  printingEdition: "Third printing (v2.2) April 2021",
  license: "Open Game License v1.0a",
  originalBookVerified: false as const,
  original_book_verified: false as const,
});

const CITE_EITR = (page?: number) =>
  createRuleCitation("The Elephant in the Room: Feat Taxes in Pathfinder (2021, v2.2)", page ? { page } : undefined);

/**
 * Exact 4 melee weapons granted the EitR 2021 `Agile` special quality (Appendix IV, PDF pp. 36-37),
 * permitting Dex-to-hit (and finesse disarm/sunder/trip CMB) even though they are 1H or 2H weapons.
 */
export const EITR_AGILE_WEAPONS: readonly string[] = Object.freeze([
  "elven_curve_blade",
  "rapier",
  "spiked_chain",
  "whip",
]);

const EITR_AGILE_WEAPON_SET: ReadonlySet<string> = new Set(EITR_AGILE_WEAPONS);

/**
 * Combat maneuvers that automatically allow Dex instead of Str on CMB checks when wielding
 * a finesse or Agile weapon under EitR 2021 (PDF p. 5) without requiring a feat.
 */
export const EITR_FINESSE_CMB_MANEUVERS: readonly string[] = Object.freeze([
  "disarm",
  "sunder",
  "trip",
]);

const EITR_FINESSE_CMB_SET: ReadonlySet<string> = new Set(EITR_FINESSE_CMB_MANEUVERS);

/**
 * Deft Maneuvers consolidated maneuver coverage (CRB core: trip, disarm, feint;
 * APG extended per PDF p. 3: dirty_trick, reposition, steal).
 */
export const EITR_DEFT_MANEUVERS_CONSOLIDATED: readonly string[] = Object.freeze([
  "trip",
  "disarm",
  "feint",
  "dirty_trick",
  "reposition",
  "steal",
]);

/**
 * Powerful Maneuvers consolidated maneuver coverage (CRB core: bull_rush, overrun, sunder, hamstring;
 * APG extended per PDF p. 3: drag).
 */
export const EITR_POWERFUL_MANEUVERS_CONSOLIDATED: readonly string[] = Object.freeze([
  "bull_rush",
  "drag",
  "overrun",
  "sunder",
  "hamstring",
]);

/**
 * Consolidated EitR 2021 feat alias table extending `EITR_FEAT_ALIASES` with APG extended
 * Deft/Powerful Maneuvers mappings (Dirty Trick, Reposition, Steal, Drag).
 */
export const EITR_EXTENDED_FEAT_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  ...EITR_FEAT_ALIASES,
  "feat:deft_maneuvers": Object.freeze([
    "feat:deft_maneuvers",
    "feat:improved_trip",
    "feat:improved_disarm",
    "feat:improved_feint",
    "feat:improved_dirty_trick",
    "feat:improved_reposition",
    "feat:improved_steal",
    "feat:combat_expertise",
  ]),
  "feat:powerful_maneuvers": Object.freeze([
    "feat:powerful_maneuvers",
    "feat:improved_bull_rush",
    "feat:improved_drag",
    "feat:improved_overrun",
    "feat:improved_sunder",
    "feat:power_attack",
  ]),
});

/**
 * New/exclusive feats introduced by EitR 2021 that do NOT exist under strict `paizo_1pp`.
 */
export const EITR_EXCLUSIVE_FEAT_IDS: readonly string[] = Object.freeze([
  "feat:agile_combatant",
  "feat:deft_maneuvers",
  "feat:greater_hamstring",
  "feat:iron_guard",
  "feat:powerful_maneuvers",
  "feat:powerful_stride",
  "feat:savage_charge",
  "feat:scorpion_stance",
  "feat:unarmed_combatant",
  "feat:weapon_proficiency",
  "feat:whirling_cleave",
]);

const EITR_EXCLUSIVE_SET: ReadonlySet<string> = new Set(EITR_EXCLUSIVE_FEAT_IDS);
const EITR_WEAPON_GROUP_SET: ReadonlySet<string> = new Set(EITR_WEAPON_GROUP_SCOPED_FEATS);

/**
 * Canonical FeatDefinition catalog encoding exact 1PP vs EitR 2021 prerequisite overrides
 * (exact parity with dataset/pf1_ir_v1/eitr_2021_overrides.json and z3_legality_prover.py).
 */
export const EITR_FEAT_CATALOG: Readonly<Record<string, FeatDefinition>> = Object.freeze({
  "feat:power_attack": {
    id: "feat:power_attack",
    name: "Power Attack",
    prerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 1 },
    ],
  },
  "feat:deadly_aim": {
    id: "feat:deadly_aim",
    name: "Deadly Aim",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 1 },
    ],
  },
  "feat:combat_expertise": {
    id: "feat:combat_expertise",
    name: "Combat Expertise",
    prerequisites: [{ kind: "ability", ability: "int", min: 13 }],
  },
  "feat:mobility": {
    id: "feat:mobility",
    name: "Mobility",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "feat", featId: "feat:dodge" },
    ],
  },
  "feat:weapon_finesse": {
    id: "feat:weapon_finesse",
    name: "Weapon Finesse",
    prerequisites: [],
  },
  "feat:dodge": {
    id: "feat:dodge",
    name: "Dodge",
    prerequisites: [{ kind: "ability", ability: "dex", min: 13 }],
    eitrPrerequisites: [{ kind: "ability", ability: "dex", min: 13 }],
  },
  "feat:precise_shot": {
    id: "feat:precise_shot",
    name: "Precise Shot",
    prerequisites: [{ kind: "feat", featId: "feat:point_blank_shot" }],
    eitrPrerequisites: [],
  },
  "feat:point_blank_shot": {
    id: "feat:point_blank_shot",
    name: "Point-Blank Shot",
    prerequisites: [],
    eitrPrerequisites: [{ kind: "feat", featId: "feat:precise_shot" }],
  },
  "feat:rapid_shot": {
    id: "feat:rapid_shot",
    name: "Rapid Shot",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "feat", featId: "feat:point_blank_shot" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "feat", featId: "feat:precise_shot" },
    ],
  },
  "feat:manyshot": {
    id: "feat:manyshot",
    name: "Manyshot",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 17 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:point_blank_shot" },
      { kind: "feat", featId: "feat:rapid_shot" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 17 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:precise_shot" },
      { kind: "feat", featId: "feat:rapid_shot" },
    ],
  },
  "feat:far_shot": {
    id: "feat:far_shot",
    name: "Far Shot",
    prerequisites: [{ kind: "feat", featId: "feat:point_blank_shot" }],
    eitrPrerequisites: [{ kind: "feat", featId: "feat:precise_shot" }],
  },
  "feat:improved_precise_shot": {
    id: "feat:improved_precise_shot",
    name: "Improved Precise Shot",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 19 },
      { kind: "bab", min: 11 },
      { kind: "feat", featId: "feat:point_blank_shot" },
      { kind: "feat", featId: "feat:precise_shot" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 19 },
      { kind: "bab", min: 11 },
      { kind: "feat", featId: "feat:precise_shot" },
    ],
  },
  "feat:shot_on_the_run": {
    id: "feat:shot_on_the_run",
    name: "Shot on the Run",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 4 },
      { kind: "feat", featId: "feat:dodge" },
      { kind: "feat", featId: "feat:mobility" },
      { kind: "feat", featId: "feat:point_blank_shot" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 4 },
      { kind: "feat", featId: "feat:dodge" },
      { kind: "feat", featId: "feat:precise_shot" },
    ],
  },
  "feat:parting_shot": {
    id: "feat:parting_shot",
    name: "Parting Shot",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:dodge" },
      { kind: "feat", featId: "feat:mobility" },
      { kind: "feat", featId: "feat:point_blank_shot" },
      { kind: "feat", featId: "feat:shot_on_the_run" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:dodge" },
      { kind: "feat", featId: "feat:shot_on_the_run" },
    ],
  },
  "feat:spring_attack": {
    id: "feat:spring_attack",
    name: "Spring Attack",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 4 },
      { kind: "feat", featId: "feat:dodge" },
      { kind: "feat", featId: "feat:mobility" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 4 },
      { kind: "feat", featId: "feat:dodge" },
    ],
  },
  "feat:whirlwind_attack": {
    id: "feat:whirlwind_attack",
    name: "Whirlwind Attack",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "ability", ability: "int", min: 13 },
      { kind: "bab", min: 4 },
      { kind: "feat", featId: "feat:combat_expertise" },
      { kind: "feat", featId: "feat:dodge" },
      { kind: "feat", featId: "feat:mobility" },
      { kind: "feat", featId: "feat:spring_attack" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 4 },
      { kind: "feat", featId: "feat:combat_reflexes" },
      { kind: "feat", featId: "feat:dodge" },
      { kind: "feat", featId: "feat:spring_attack" },
    ],
  },
  "feat:step_up_and_strike": {
    id: "feat:step_up_and_strike",
    name: "Step Up and Strike",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:step_up" },
      { kind: "feat", featId: "feat:following_step" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:step_up" },
    ],
  },
  "feat:cleave": {
    id: "feat:cleave",
    name: "Cleave",
    prerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 1 },
      { kind: "feat", featId: "feat:power_attack" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 1 },
    ],
  },
  "feat:furious_focus": {
    id: "feat:furious_focus",
    name: "Furious Focus",
    prerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 1 },
      { kind: "feat", featId: "feat:power_attack" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 1 },
    ],
  },
  "feat:deft_maneuvers": {
    id: "feat:deft_maneuvers",
    name: "Deft Maneuvers",
    prerequisites: [{ kind: "ability", ability: "dex", min: 13 }],
    eitrPrerequisites: [{ kind: "ability", ability: "dex", min: 13 }],
  },
  "feat:powerful_maneuvers": {
    id: "feat:powerful_maneuvers",
    name: "Powerful Maneuvers",
    prerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 1 },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 1 },
    ],
  },
  "feat:unarmed_combatant": {
    id: "feat:unarmed_combatant",
    name: "Unarmed Combatant",
    prerequisites: [{ kind: "ability", ability: "dex", min: 13 }],
    eitrPrerequisites: [{ kind: "ability", ability: "dex", min: 13 }],
  },
  "feat:scorpion_stance": {
    id: "feat:scorpion_stance",
    name: "Scorpion Stance",
    prerequisites: [
      { kind: "feat", featId: "feat:unarmed_combatant" },
      {
        kind: "any-of",
        clauses: [
          { kind: "feat", featId: "feat:deft_maneuvers" },
          { kind: "feat", featId: "feat:powerful_maneuvers" },
        ],
      },
    ],
  },
  "feat:greater_trip": {
    id: "feat:greater_trip",
    name: "Greater Trip",
    prerequisites: [
      { kind: "ability", ability: "int", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:combat_expertise" },
      { kind: "feat", featId: "feat:improved_trip" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:deft_maneuvers" },
    ],
  },
  "feat:greater_disarm": {
    id: "feat:greater_disarm",
    name: "Greater Disarm",
    prerequisites: [
      { kind: "ability", ability: "int", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:combat_expertise" },
      { kind: "feat", featId: "feat:improved_disarm" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:deft_maneuvers" },
    ],
  },
  "feat:greater_feint": {
    id: "feat:greater_feint",
    name: "Greater Feint",
    prerequisites: [
      { kind: "ability", ability: "int", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:combat_expertise" },
      { kind: "feat", featId: "feat:improved_feint" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:deft_maneuvers" },
    ],
  },
  "feat:greater_dirty_trick": {
    id: "feat:greater_dirty_trick",
    name: "Greater Dirty Trick",
    prerequisites: [
      { kind: "ability", ability: "int", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:combat_expertise" },
      { kind: "feat", featId: "feat:improved_dirty_trick" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:deft_maneuvers" },
    ],
  },
  "feat:greater_reposition": {
    id: "feat:greater_reposition",
    name: "Greater Reposition",
    prerequisites: [
      { kind: "ability", ability: "int", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:combat_expertise" },
      { kind: "feat", featId: "feat:improved_reposition" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:deft_maneuvers" },
    ],
  },
  "feat:greater_steal": {
    id: "feat:greater_steal",
    name: "Greater Steal",
    prerequisites: [
      { kind: "ability", ability: "int", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:combat_expertise" },
      { kind: "feat", featId: "feat:improved_steal" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:deft_maneuvers" },
    ],
  },
  "feat:greater_bull_rush": {
    id: "feat:greater_bull_rush",
    name: "Greater Bull Rush",
    prerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:power_attack" },
      { kind: "feat", featId: "feat:improved_bull_rush" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:powerful_maneuvers" },
    ],
  },
  "feat:greater_drag": {
    id: "feat:greater_drag",
    name: "Greater Drag",
    prerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:power_attack" },
      { kind: "feat", featId: "feat:improved_drag" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:powerful_maneuvers" },
    ],
  },
  "feat:greater_overrun": {
    id: "feat:greater_overrun",
    name: "Greater Overrun",
    prerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:power_attack" },
      { kind: "feat", featId: "feat:improved_overrun" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:powerful_maneuvers" },
    ],
  },
  "feat:greater_sunder": {
    id: "feat:greater_sunder",
    name: "Greater Sunder",
    prerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:power_attack" },
      { kind: "feat", featId: "feat:improved_sunder" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:powerful_maneuvers" },
    ],
  },
  "feat:greater_hamstring": {
    id: "feat:greater_hamstring",
    name: "Greater Hamstring",
    prerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:powerful_maneuvers" },
    ],
  },
  "feat:greater_grapple": {
    id: "feat:greater_grapple",
    name: "Greater Grapple",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:improved_unarmed_strike" },
      { kind: "feat", featId: "feat:improved_grapple" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:unarmed_combatant" },
    ],
  },
  "feat:two_weapon_fighting": {
    id: "feat:two_weapon_fighting",
    name: "Two-Weapon Fighting",
    prerequisites: [{ kind: "ability", ability: "dex", min: 15 }],
  },
  "feat:greater_two_weapon_fighting": {
    id: "feat:greater_two_weapon_fighting",
    name: "Greater Two-Weapon Fighting",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 19 },
      { kind: "bab", min: 11 },
      { kind: "feat", featId: "feat:two_weapon_fighting" },
      { kind: "feat", featId: "feat:improved_two_weapon_fighting" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 15 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:two_weapon_fighting" },
    ],
  },
  "feat:savage_charge": {
    id: "feat:savage_charge",
    name: "Savage Charge",
    prerequisites: [
      { kind: "ability", ability: "str", min: 15 },
      { kind: "bab", min: 8 },
      { kind: "feat", featId: "feat:spring_attack" },
      { kind: "feat", featId: "feat:vital_strike" },
    ],
  },
  "feat:spring_heeled_style": {
    id: "feat:spring_heeled_style",
    name: "Spring-Heeled Style",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 4 },
      { kind: "feat", featId: "feat:dodge" },
      { kind: "feat", featId: "feat:mobility" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "bab", min: 4 },
      { kind: "feat", featId: "feat:dodge" },
    ],
  },
  "feat:deflect_arrows": {
    id: "feat:deflect_arrows",
    name: "Deflect Arrows",
    prerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "feat", featId: "feat:improved_unarmed_strike" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "dex", min: 13 },
      {
        kind: "any-of",
        clauses: [
          { kind: "feat", featId: "feat:unarmed_combatant" },
          { kind: "feat", featId: "feat:shield_focus" },
        ],
      },
    ],
  },
  "feat:agile_combatant": {
    id: "feat:agile_combatant",
    name: "Agile Combatant",
    types: ["combat"],
    prerequisites: [],
    eitrPrerequisites: [],
  },
  "feat:agile_maneuvers": {
    id: "feat:agile_maneuvers",
    name: "Agile Maneuvers",
    types: ["combat"],
    prerequisites: [],
    eitrPrerequisites: [],
  },
  "feat:iron_guard": {
    id: "feat:iron_guard",
    name: "Iron Guard",
    types: ["combat"],
    prerequisites: [
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:shield_focus" },
      { kind: "proficiency", proficiency: "shield:standard" },
    ],
    eitrPrerequisites: [
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:shield_focus" },
      { kind: "proficiency", proficiency: "shield:standard" },
    ],
  },
  "feat:powerful_stride": {
    id: "feat:powerful_stride",
    name: "Powerful Stride",
    types: ["combat"],
    prerequisites: [
      { kind: "ability", ability: "str", min: 15 },
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "feat", featId: "feat:nimble_moves" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "str", min: 15 },
      { kind: "ability", ability: "dex", min: 13 },
      { kind: "feat", featId: "feat:nimble_moves" },
    ],
  },
  "feat:whirling_cleave": {
    id: "feat:whirling_cleave",
    name: "Whirling Cleave",
    types: ["combat"],
    prerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:cleave" },
      { kind: "feat", featId: "feat:great_cleave" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "str", min: 13 },
      { kind: "bab", min: 6 },
      { kind: "feat", featId: "feat:cleave" },
      { kind: "feat", featId: "feat:great_cleave" },
    ],
  },
  "feat:weapon_proficiency": {
    id: "feat:weapon_proficiency",
    name: "Weapon Proficiency",
    types: ["combat"],
    repeatable: true,
    requiresDistinctChoice: true,
    prerequisites: [],
    eitrPrerequisites: [],
  },
  "feat:rapid_reload": {
    id: "feat:rapid_reload",
    name: "Rapid Reload",
    types: ["combat"],
    prerequisites: [
      {
        kind: "any-of",
        clauses: [
          { kind: "proficiency", proficiency: "weapon:crossbow" },
          { kind: "proficiency", proficiency: "weapon:firearm" },
        ],
      },
    ],
    eitrPrerequisites: [
      {
        kind: "any-of",
        clauses: [
          { kind: "proficiency", proficiency: "weapon:weapon_from_selected_group_crossbows" },
          { kind: "proficiency", proficiency: "weapon:weapon_from_selected_group_thrown" },
        ],
      },
    ],
  },
  "feat:natural_spell": {
    id: "feat:natural_spell",
    name: "Natural Spell",
    types: ["general"],
    prerequisites: [
      { kind: "ability", ability: "wis", min: 13 },
      { kind: "class-feature", featureTag: "wild_shape" },
    ],
    eitrPrerequisites: [
      { kind: "ability", ability: "wis", min: 13 },
      {
        kind: "any-of",
        clauses: [
          { kind: "class-feature", featureTag: "change_shape" },
          { kind: "class-feature", featureTag: "wild_shape" },
        ],
      },
    ],
  },
});

/* -------------------------------------------------------------------------- */
/*  Weapon, Maneuver & ChoiceSet Helpers                                      */
/* -------------------------------------------------------------------------- */

export interface EitrWeaponDescriptor {
  readonly id?: string;
  readonly name?: string;
  readonly category?: "light" | "finesse" | "1h" | "2h" | "ranged" | "unarmed" | "natural";
  readonly properties?: readonly string[];
  readonly isMelee?: boolean;
}

export interface EitrActorState {
  readonly bab: number;
  readonly level?: number;
  readonly abilities?: Partial<Record<AbilityKey, number>>;
  readonly ownedFeats?: readonly string[];
  readonly classLevels?: Readonly<Record<string, number>>;
  readonly equippedWeapon?: EitrWeaponDescriptor;
  readonly activeManeuver?: string;
}

export interface EitrHamstringResolution {
  readonly allowed: boolean;
  readonly entangledRounds: number;
  readonly provokesAoo: boolean;
  readonly stopsMovementOnAoo: boolean;
  readonly blockedReason:
    | null
    | "requires-eitr-2021"
    | "target-immune-to-crits"
    | "target-magical-flight"
    | "target-too-large"
    | "failed-cmb";
}

export interface EitrActorCapabilities {
  readonly rulesetVariant: RulesetVariant;
  readonly eitrActive: boolean;
  // 1. Universal Risky Strike
  readonly riskyStrikeUnlocked: boolean;
  readonly riskyStrikeStep: number;
  readonly riskyStrikeReplaces: readonly string[];
  // 2. Universal Defensive Stance
  readonly defensiveStanceUnlocked: boolean;
  readonly defensiveStanceStep: number;
  readonly defensiveStanceReplaces: readonly string[];
  // 3. Universal Weapon Finesse + Agile weapons
  readonly universalWeaponFinesse: boolean;
  readonly agileWeapons: readonly string[];
  readonly weaponUsesDexToHit: boolean;
  // 4. Hamstring maneuver
  readonly hamstringUnlocked: boolean;
  // 5. Finesse weapon Dex-to-CMB substitution
  readonly finesseDexToCmbManeuvers: readonly string[];
  readonly weaponUsesDexToCmb: boolean;
  readonly agileCombatantActive: boolean;
  // 6. Dodge absorbs Mobility (+1 base +4 AoO = +5 total)
  readonly dodgeAbsorbsMobility: boolean;
  readonly dodgeBaseAcBonus: number;
  readonly dodgeMovementAooAcBonus: number;
  // 7. Consolidated maneuver feats (Deft / Powerful / Unarmed Combatant)
  readonly deftManeuversConsolidated: readonly string[];
  readonly powerfulManeuversConsolidated: readonly string[];
  readonly hasDeftManeuvers: boolean;
  readonly hasPowerfulManeuvers: boolean;
  readonly hasUnarmedCombatant: boolean;
  readonly maneuverNoAooAndBonus: readonly string[];
  // 8. Two-Weapon Fighting consolidated scaling
  readonly twfOffhandAttacks: number;
  readonly gtwfStrictPdfOffhandAttacks: number;
  readonly twfAutoGrantedTiers: readonly ("itwf" | "gtwf")[];
  // 9. Weapon-group ChoiceSet upgrade (13 Fighter Weapon Training feats)
  readonly weaponGroupScopedFeats: readonly string[];
  readonly choiceSetUpgradesToWeaponGroups: boolean;
  // 10-12. Prerequisite reductions & Savage Charge Vital Strike rules
  readonly removedFeats: readonly string[];
  readonly blockedOwnedRemovedFeats: readonly string[];
  readonly pointBlankShotPrereqRemovedForArchery: boolean;
  readonly combatExpertisePrereqRemovedForManeuvers: boolean;
  readonly vitalStrikeLegalOnCharge: boolean;
  readonly vitalStrikeLegalOnSpringAttack: boolean;
  readonly vitalStrikeLegalOnFullAttack: boolean;
  // 13-14. Synthetic validated rules (guaranteed [] when paizo_1pp!)
  readonly syntheticRules: readonly PF1RuleElementSource[];
}

function normalizeWeaponSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^weapon:/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function normalizeManeuverSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^maneuver:/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Returns true iff `weapon` is one of the 4 EitR 2021 Agile melee weapons
 * (elven curve blade, rapier, spiked chain, whip) or carries the `agile` property.
 */
export function isEitrAgileWeapon(weapon: string | EitrWeaponDescriptor): boolean {
  if (typeof weapon === "string") {
    return EITR_AGILE_WEAPON_SET.has(normalizeWeaponSlug(weapon));
  }
  if (weapon.id && EITR_AGILE_WEAPON_SET.has(normalizeWeaponSlug(weapon.id))) return true;
  if (weapon.name && EITR_AGILE_WEAPON_SET.has(normalizeWeaponSlug(weapon.name))) return true;
  if (weapon.properties?.some((p) => p.trim().toLowerCase() === "agile")) return true;
  return false;
}

/**
 * Returns true iff `weapon` automatically uses Dex-to-hit under EitR 2021 without needing
 * the removed `Weapon Finesse` feat (light/finesse melee, unarmed, natural, or Agile weapon).
 * Strictly returns `false` under `paizo_1pp`.
 */
export function isEitrFinesseWeapon(
  weapon: EitrWeaponDescriptor | undefined,
  variant: RulesetVariant,
): boolean {
  if (variant !== "eitr_2021" || !weapon) return false;
  if (weapon.isMelee === false || weapon.category === "ranged") return false;
  if (
    weapon.category === "light"
    || weapon.category === "finesse"
    || weapon.category === "unarmed"
    || weapon.category === "natural"
  ) {
    return true;
  }
  if (weapon.properties?.some((p) => {
    const lp = p.trim().toLowerCase();
    return lp === "finesse" || lp === "light" || lp === "agile";
  })) {
    return true;
  }
  return isEitrAgileWeapon(weapon);
}

/**
 * Returns true iff `featId` is one of the 13 Fighter Weapon Training weapon-group scoped feats
 * when `variant === "eitr_2021"`. Strictly returns `false` under `paizo_1pp`.
 */
export function isWeaponGroupScopedUnderEitr(
  featId: string,
  variant: RulesetVariant,
): boolean {
  if (variant !== "eitr_2021") return false;
  return EITR_WEAPON_GROUP_SET.has(normalizeFeatId(featId));
}

/**
 * Returns a ChoiceSet rule whose `choices.query` upgrades from `"weapons"` to `"weapon-groups"`
 * ONLY when `variant === "eitr_2021"` and `rule.eitrGroupUpgrade === true`.
 * Never mutates the input rule; strictly preserves `"weapons"` under `paizo_1pp`.
 */
export function upgradeChoiceSetForRuleset(
  rule: ChoiceSetRule,
  variant: RulesetVariant,
): ChoiceSetRule {
  if (
    variant === "eitr_2021"
    && rule.eitrGroupUpgrade === true
    && !Array.isArray(rule.choices)
    && rule.choices.query === "weapons"
  ) {
    return {
      ...rule,
      choices: {
        ...rule.choices,
        query: "weapon-groups",
      },
    };
  }
  if (
    variant === "paizo_1pp"
    && rule.eitrGroupUpgrade === true
    && !Array.isArray(rule.choices)
    && rule.choices.query === "weapon-groups"
  ) {
    return {
      ...rule,
      choices: {
        ...rule.choices,
        query: "weapons",
      },
    };
  }
  return rule;
}

/**
 * Resolve the EitR 2021 `Hamstring` combat maneuver (PDF p. 34).
 * Strictly blocked under `paizo_1pp`.
 */
export function resolveEitrHamstringManeuver(input: {
  readonly variant: RulesetVariant;
  readonly cmbTotal: number;
  readonly targetCmd: number;
  readonly attackerSizeStep?: number;
  readonly targetSizeStep?: number;
  readonly targetImmuneToCrits?: boolean;
  readonly targetMagicalFlight?: boolean;
  readonly hasPowerfulManeuvers?: boolean;
  readonly hasGreaterHamstring?: boolean;
  readonly hasScorpionStance?: boolean;
  readonly isAttackOfOpportunity?: boolean;
}): EitrHamstringResolution {
  if (input.variant !== "eitr_2021") {
    return {
      allowed: false,
      entangledRounds: 0,
      provokesAoo: true,
      stopsMovementOnAoo: false,
      blockedReason: "requires-eitr-2021",
    };
  }

  const provokesAoo = !input.hasPowerfulManeuvers;

  if (input.targetImmuneToCrits) {
    return {
      allowed: false,
      entangledRounds: 0,
      provokesAoo,
      stopsMovementOnAoo: false,
      blockedReason: "target-immune-to-crits",
    };
  }
  if (input.targetMagicalFlight) {
    return {
      allowed: false,
      entangledRounds: 0,
      provokesAoo,
      stopsMovementOnAoo: false,
      blockedReason: "target-magical-flight",
    };
  }

  const maxSizeDelta = input.hasScorpionStance ? 2 : 1;
  if (
    input.attackerSizeStep !== undefined
    && input.targetSizeStep !== undefined
    && input.targetSizeStep - input.attackerSizeStep > maxSizeDelta
  ) {
    return {
      allowed: false,
      entangledRounds: 0,
      provokesAoo,
      stopsMovementOnAoo: false,
      blockedReason: "target-too-large",
    };
  }

  const margin = input.cmbTotal - input.targetCmd;
  if (margin < 0) {
    return {
      allowed: true,
      entangledRounds: 0,
      provokesAoo,
      stopsMovementOnAoo: false,
      blockedReason: "failed-cmb",
    };
  }

  return {
    allowed: true,
    entangledRounds: 1 + Math.floor(margin / 5),
    provokesAoo,
    stopsMovementOnAoo: Boolean(input.hasGreaterHamstring && input.isAttackOfOpportunity),
    blockedReason: null,
  };
}

/* -------------------------------------------------------------------------- */
/*  Rule Filtering & Synthetic EitR Rule Emission                             */
/* -------------------------------------------------------------------------- */

/**
 * Pure non-mutating filter removing rules outside the active `rulesetVariant` scope
 * and any `ignored` rules. Guarantees ZERO `eitr_2021` rules fire under `paizo_1pp`,
 * and ZERO `paizo_1pp`-only feat-tax rules fire under `eitr_2021`.
 */
export function filterRulesByRulesetVariant<T extends PF1RuleElementSource>(
  rules: readonly T[],
  variant: RulesetVariant,
): T[] {
  const result: T[] = [];
  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]!;
    if (rule.ignored) continue;
    if (!matchesRulesetScope(rule.rulesetScope, variant)) continue;
    result.push(rule);
  }
  return result;
}

/**
 * Filter rules for `variant` AND apply EitR 2021 ChoiceSet weapon-group upgrades cleanly.
 */
export function adaptRulesForRulesetVariant(
  rules: readonly PF1RuleElementSource[],
  variant: RulesetVariant,
): PF1RuleElementSource[] {
  return filterRulesByRulesetVariant(rules, variant).map((rule) =>
    rule.key === "ChoiceSet" ? upgradeChoiceSetForRuleset(rule, variant) : rule,
  );
}

/**
 * Synthesize validated PF1e Rule Elements for all active EitR 2021 universal capabilities
 * and consolidated feats for `actorState`.
 *
 * Strictly returns an EMPTY array `[]` when `variant === "paizo_1pp"` (zero 1PP leakage!).
 */
export function buildEitrSyntheticRules(
  actorState: EitrActorState,
  variant: RulesetVariant,
): PF1RuleElementSource[] {
  if (variant !== "eitr_2021") {
    return [];
  }

  const bab = Math.max(0, Math.trunc(actorState.bab));
  const owned = new Set((actorState.ownedFeats ?? []).map(normalizeFeatId));
  const rules: PF1RuleElementSource[] = [];

  // 1 & 2. Universal Risky Strike & Defensive Stance at BAB >= 1
  if (bab >= 1) {
    rules.push(...instantiateCoreTemplate("risky-strike", { bab, rulesetScope: "eitr_2021" }));
    rules.push(...instantiateCoreTemplate("defensive-stance", { bab, rulesetScope: "eitr_2021" }));
  }

  // 3. Universal Finesse/Agile melee Dex-to-hit (replaces removed Weapon Finesse feat)
  const finesseAttack: StatReplacementRule = {
    key: "StatReplacement",
    id: "eitr-universal-finesse-attack",
    label: "EitR Universal Finesse Melee (Dex to Hit)",
    sourceTag: "eitr:universal-weapon-finesse",
    target: "attack:melee",
    replacesAbility: "str",
    withAbility: "dex",
    mode: "replace-if-higher",
    specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
    predicate: [{ or: ["item:light", "item:finesse", "item:agile", "item:unarmed", "item:natural"] }],
    rulesetScope: "eitr_2021",
    citation: CITE_EITR(36),
  };
  rules.push(finesseAttack);

  // 4. Hamstring combat maneuver unlock (EitR ONLY)
  const hamstringFlag: RollOptionRule = {
    key: "RollOption",
    id: "eitr-hamstring-unlock",
    label: "Hamstring Maneuver (EitR 2021)",
    sourceTag: "eitr:hamstring",
    domain: "cmb",
    option: "self:maneuver:hamstring-unlocked",
    toggleable: false,
    defaultValue: true,
    placement: "hidden",
    actionCost: "passive",
    rulesetScope: "eitr_2021",
    citation: CITE_EITR(34),
  };
  rules.push(hamstringFlag);

  // 5. Finesse weapon Dex-to-CMB substitution (disarm/sunder/trip by default; all maneuvers with Agile Combatant)
  const hasAgileCombatant = owned.has("feat:agile_combatant") || owned.has("feat:agile_maneuvers");
  const finesseCmb: StatReplacementRule = {
    key: "StatReplacement",
    id: "eitr-finesse-cmb",
    label: hasAgileCombatant
      ? "Agile Combatant (Dex to All CMB)"
      : "EitR Finesse Weapon Dex-to-CMB (Disarm/Sunder/Trip)",
    sourceTag: hasAgileCombatant ? "eitr:agile-combatant" : "eitr:finesse-cmb",
    target: "cmb",
    replacesAbility: "str",
    withAbility: "dex",
    mode: "replace-if-higher",
    specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
    predicate: hasAgileCombatant
      ? []
      : [
        { or: ["item:light", "item:finesse", "item:agile"] },
        { or: ["maneuver:disarm", "maneuver:sunder", "maneuver:trip"] },
      ],
    rulesetScope: "eitr_2021",
    citation: CITE_EITR(5),
  };
  rules.push(finesseCmb);

  // 6. Dodge absorbs Mobility (+4 additional dodge AC = +5 total vs movement AoOs)
  if (owned.has("feat:dodge")) {
    const dodgeAooBonus: FlatModifierRule = {
      key: "FlatModifier",
      id: "eitr-dodge-mobility-aoo",
      label: "Dodge (EitR Mobility vs Movement AoOs)",
      sourceTag: "feat:dodge:eitr-mobility",
      selector: "ac",
      value: 4,
      bonusType: "dodge",
      predicate: ["attack:aoo-movement"],
      rulesetScope: "eitr_2021",
      citation: CITE_EITR(15),
    };
    rules.push(dodgeAooBonus);
  }

  // 7. Consolidated Deft Maneuvers & Powerful Maneuvers (+2 CMB & CMD; Feint is move-action, NOT +2 CMB/CMD!)
  if (owned.has("feat:deft_maneuvers")) {
    const deftMod: FlatModifierRule = {
      key: "FlatModifier",
      id: "eitr-deft-maneuvers-bonus",
      label: "Deft Maneuvers (+2 CMB/CMD)",
      sourceTag: "eitr:deft-maneuvers",
      selector: ["cmb", "cmd"],
      value: 2,
      bonusType: "untyped",
      predicate: [
        {
          or: [
            "maneuver:trip",
            "maneuver:disarm",
            "maneuver:dirty-trick",
            "maneuver:reposition",
            "maneuver:steal",
          ],
        },
      ],
      rulesetScope: "eitr_2021",
      citation: CITE_EITR(15),
    };
    const deftMoveFeint: RollOptionRule = {
      key: "RollOption",
      id: "eitr-deft-maneuvers-move-feint",
      label: "Deft Maneuvers (Move-Action Feint)",
      sourceTag: "eitr:deft-maneuvers:move-feint",
      domain: "maneuver",
      option: "self:maneuver:feint-move-action",
      toggleable: false,
      defaultValue: true,
      placement: "hidden",
      actionCost: "move",
      rulesetScope: "eitr_2021",
      citation: CITE_EITR(15),
    };
    rules.push(deftMod, deftMoveFeint);
  }

  if (owned.has("feat:powerful_maneuvers")) {
    const powerfulMod: FlatModifierRule = {
      key: "FlatModifier",
      id: "eitr-powerful-maneuvers-bonus",
      label: "Powerful Maneuvers (+2 CMB/CMD)",
      sourceTag: "eitr:powerful-maneuvers",
      selector: ["cmb", "cmd"],
      value: 2,
      bonusType: "untyped",
      predicate: [
        {
          or: [
            "maneuver:bull-rush",
            "maneuver:drag",
            "maneuver:overrun",
            "maneuver:sunder",
            "maneuver:hamstring",
          ],
        },
      ],
      rulesetScope: "eitr_2021",
      citation: CITE_EITR(24),
    };
    rules.push(powerfulMod);
  }

  if (owned.has("feat:unarmed_combatant")) {
    const grappleMod: FlatModifierRule = {
      key: "FlatModifier",
      id: "eitr-unarmed-combatant-grapple",
      label: "Unarmed Combatant (+2 Grapple CMB/CMD)",
      sourceTag: "eitr:unarmed-combatant",
      selector: ["cmb", "cmd"],
      value: 2,
      bonusType: "untyped",
      predicate: ["maneuver:grapple"],
      rulesetScope: "eitr_2021",
      citation: CITE_EITR(30),
    };
    rules.push(grappleMod);
  }

  // 7b. Greater Maneuver feats (+2 untyped CMB stacking with Deft/Powerful/Unarmed Combatant)
  const greaterManeuverSpecs: ReadonlyArray<readonly [string, string, string]> = [
    ["feat:greater_trip", "maneuver:trip", "Greater Trip"],
    ["feat:greater_disarm", "maneuver:disarm", "Greater Disarm"],
    ["feat:greater_dirty_trick", "maneuver:dirty-trick", "Greater Dirty Trick"],
    ["feat:greater_reposition", "maneuver:reposition", "Greater Reposition"],
    ["feat:greater_steal", "maneuver:steal", "Greater Steal"],
    ["feat:greater_bull_rush", "maneuver:bull-rush", "Greater Bull Rush"],
    ["feat:greater_drag", "maneuver:drag", "Greater Drag"],
    ["feat:greater_overrun", "maneuver:overrun", "Greater Overrun"],
    ["feat:greater_sunder", "maneuver:sunder", "Greater Sunder"],
    ["feat:greater_hamstring", "maneuver:hamstring", "Greater Hamstring"],
    ["feat:greater_grapple", "maneuver:grapple", "Greater Grapple"],
  ];
  for (const [featId, maneuverPred, featLabel] of greaterManeuverSpecs) {
    if (!owned.has(featId)) continue;
    const greaterMod: FlatModifierRule = {
      key: "FlatModifier",
      id: `eitr-${featId.replace(/^feat:/, "").replace(/_/g, "-")}-cmb`,
      label: `${featLabel} (+2 CMB)`,
      sourceTag: `eitr:${featId.replace(/^feat:/, "").replace(/_/g, "-")}`,
      selector: "cmb",
      value: 2,
      bonusType: "untyped",
      predicate: [maneuverPred],
      rulesetScope: "eitr_2021",
      citation: CITE_EITR(18),
    };
    rules.push(greaterMod);
  }

  // 8. Two-Weapon Fighting / Greater Two-Weapon Fighting scaling (ElephantInTheRoom.lean:241, Master Spec v2.5 L3.3)
  // Requires BOTH TWF and GTWF for 2 (BAB 6..10) or 3 (BAB >= 11) off-hand attacks; TWF alone grants 1 off-hand attack.
  if (owned.has("feat:two_weapon_fighting")) {
    const hasGtwfOwned = owned.has("feat:greater_two_weapon_fighting");
    const twfScale: FlatModifierRule = {
      key: "FlatModifier",
      id: "eitr-twf-consolidated-scaling",
      label: hasGtwfOwned
        ? "Greater Two-Weapon Fighting (EitR Off-Hand Scaling)"
        : "Two-Weapon Fighting (1 Off-Hand Attack)",
      sourceTag: "eitr:twf-scaling",
      selector: "twf-offhand-attacks",
      value: hasGtwfOwned
        ? {
          field: "actor:bab",
          brackets: [
            { start: 0, end: 5, value: 1 },
            { start: 6, end: 10, value: 2 },
            { start: 11, value: 3 },
          ],
        }
        : 1,
      bonusType: "untyped",
      rulesetScope: "eitr_2021",
      citation: CITE_EITR(19),
    };
    rules.push(twfScale);
  }

  return rules;
}

/* -------------------------------------------------------------------------- */
/*  Complete EitR Capability & Prerequisite Evaluation API                    */
/* -------------------------------------------------------------------------- */

/**
 * Evaluates all 14 EitR 2021 runtime capabilities for an actor under `variant`.
 * Under `paizo_1pp`, every EitR override is cleanly disabled (`eitrActive: false`,
 * `syntheticRules: []`) with zero interference in strict 1PP RAW.
 */
export function evaluateEitrActorCapabilities(
  actorState: EitrActorState,
  variant: RulesetVariant,
): EitrActorCapabilities {
  const bab = Math.max(0, Math.trunc(actorState.bab));
  const ownedList = (actorState.ownedFeats ?? []).map(normalizeFeatId);
  const owned = new Set(ownedList);

  const hasDodge = owned.has("feat:dodge");
  const hasMobility = owned.has("feat:mobility");
  const hasTwf = owned.has("feat:two_weapon_fighting");
  const hasItwf = owned.has("feat:improved_two_weapon_fighting");
  const hasGtwf = owned.has("feat:greater_two_weapon_fighting");
  const hasWeaponFinesse = owned.has("feat:weapon_finesse");
  const hasAgileManeuvers = owned.has("feat:agile_maneuvers");
  const hasAgileCombatant = owned.has("feat:agile_combatant") || hasAgileManeuvers;
  const hasSavageCharge = owned.has("feat:savage_charge");

  if (variant === "paizo_1pp") {
    const onePpOffhand = !hasTwf ? 0 : hasItwf && hasGtwf ? 3 : hasItwf ? 2 : 1;
    const isLightOrNatural = Boolean(
      actorState.equippedWeapon
      && actorState.equippedWeapon.isMelee !== false
      && (
        actorState.equippedWeapon.category === "light"
        || actorState.equippedWeapon.category === "finesse"
        || actorState.equippedWeapon.category === "unarmed"
        || actorState.equippedWeapon.category === "natural"
        || isEitrAgileWeapon(actorState.equippedWeapon)
      ),
    );

    return Object.freeze({
      rulesetVariant: "paizo_1pp",
      eitrActive: false,
      riskyStrikeUnlocked: false,
      riskyStrikeStep: 0,
      riskyStrikeReplaces: Object.freeze([]),
      defensiveStanceUnlocked: false,
      defensiveStanceStep: 0,
      defensiveStanceReplaces: Object.freeze([]),
      universalWeaponFinesse: false,
      agileWeapons: Object.freeze([]),
      weaponUsesDexToHit: hasWeaponFinesse && isLightOrNatural,
      hamstringUnlocked: false,
      finesseDexToCmbManeuvers: Object.freeze([]),
      weaponUsesDexToCmb: hasAgileManeuvers,
      agileCombatantActive: false,
      dodgeAbsorbsMobility: false,
      dodgeBaseAcBonus: hasDodge ? 1 : 0,
      dodgeMovementAooAcBonus: (hasDodge ? 1 : 0) + (hasMobility ? 4 : 0),
      deftManeuversConsolidated: Object.freeze([]),
      powerfulManeuversConsolidated: Object.freeze([]),
      hasDeftManeuvers: false,
      hasPowerfulManeuvers: false,
      hasUnarmedCombatant: false,
      maneuverNoAooAndBonus: Object.freeze([]),
      twfOffhandAttacks: onePpOffhand,
      gtwfStrictPdfOffhandAttacks: onePpOffhand,
      twfAutoGrantedTiers: Object.freeze([]),
      weaponGroupScopedFeats: Object.freeze([]),
      choiceSetUpgradesToWeaponGroups: false,
      removedFeats: Object.freeze([]),
      blockedOwnedRemovedFeats: Object.freeze([]),
      pointBlankShotPrereqRemovedForArchery: false,
      combatExpertisePrereqRemovedForManeuvers: false,
      vitalStrikeLegalOnCharge: false,
      vitalStrikeLegalOnSpringAttack: false,
      vitalStrikeLegalOnFullAttack: false,
      syntheticRules: Object.freeze([]),
    });
  }

  // EitR 2021 active
  const step = bab >= 1 ? 1 + Math.floor(bab / 4) : 0;
  const weaponFinesseOk = isEitrFinesseWeapon(actorState.equippedWeapon, "eitr_2021");
  const maneuverNorm = actorState.activeManeuver ? normalizeManeuverSlug(actorState.activeManeuver) : null;
  const weaponUsesDexToCmb = hasAgileCombatant
    || (weaponFinesseOk && maneuverNorm !== null && EITR_FINESSE_CMB_SET.has(maneuverNorm));

  const hasDeft = owned.has("feat:deft_maneuvers");
  const hasPowerful = owned.has("feat:powerful_maneuvers");
  const hasUnarmed = owned.has("feat:unarmed_combatant");

  const maneuverNoAoo: string[] = [];
  if (hasDeft) maneuverNoAoo.push(...EITR_DEFT_MANEUVERS_CONSOLIDATED);
  if (hasPowerful) maneuverNoAoo.push(...EITR_POWERFUL_MANEUVERS_CONSOLIDATED);
  if (hasUnarmed) maneuverNoAoo.push("grapple");

  // Canonical EitR GTWF rule (formal/PF1e/ElephantInTheRoom.lean:241, Master Spec v2.5 L3.3):
  // TWF alone grants 1 off-hand attack; TWF + GTWF grants 2 at BAB 6..10 and 3 at BAB >= 11.
  const twfAutoGrantedTiers: ("itwf" | "gtwf")[] = [];
  if (hasTwf && hasGtwf && bab >= 6) twfAutoGrantedTiers.push("itwf");
  if (hasTwf && hasGtwf && bab >= 11) twfAutoGrantedTiers.push("gtwf");

  const gtwfStrictPdfOffhand = getEitrGtwfOffhandAttacks(bab, hasTwf, hasGtwf);
  const twfConsolidatedOffhand = gtwfStrictPdfOffhand;
  const blockedOwnedRemovedFeats = ownedList.filter((fid) => isEitrRemovedFeat(fid));

  return Object.freeze({
    rulesetVariant: "eitr_2021",
    eitrActive: true,
    riskyStrikeUnlocked: bab >= 1,
    riskyStrikeStep: step,
    riskyStrikeReplaces: Object.freeze(["feat:power_attack", "feat:deadly_aim", "feat:piranha_strike"]),
    defensiveStanceUnlocked: bab >= 1,
    defensiveStanceStep: step,
    defensiveStanceReplaces: Object.freeze(["feat:combat_expertise", "combat:fighting-defensively"]),
    universalWeaponFinesse: true,
    agileWeapons: EITR_AGILE_WEAPONS,
    weaponUsesDexToHit: weaponFinesseOk,
    hamstringUnlocked: true,
    finesseDexToCmbManeuvers: EITR_FINESSE_CMB_MANEUVERS,
    weaponUsesDexToCmb,
    agileCombatantActive: hasAgileCombatant,
    dodgeAbsorbsMobility: true,
    dodgeBaseAcBonus: hasDodge ? 1 : 0,
    dodgeMovementAooAcBonus: hasDodge ? 5 : 0,
    deftManeuversConsolidated: EITR_DEFT_MANEUVERS_CONSOLIDATED,
    powerfulManeuversConsolidated: EITR_POWERFUL_MANEUVERS_CONSOLIDATED,
    hasDeftManeuvers: hasDeft,
    hasPowerfulManeuvers: hasPowerful,
    hasUnarmedCombatant: hasUnarmed,
    maneuverNoAooAndBonus: Object.freeze(maneuverNoAoo),
    twfOffhandAttacks: twfConsolidatedOffhand,
    gtwfStrictPdfOffhandAttacks: gtwfStrictPdfOffhand,
    twfAutoGrantedTiers: Object.freeze(twfAutoGrantedTiers),
    weaponGroupScopedFeats: EITR_WEAPON_GROUP_SCOPED_FEATS,
    choiceSetUpgradesToWeaponGroups: true,
    removedFeats: EITR_REMOVED_FEAT_IDS,
    blockedOwnedRemovedFeats: Object.freeze(blockedOwnedRemovedFeats),
    pointBlankShotPrereqRemovedForArchery: true,
    combatExpertisePrereqRemovedForManeuvers: true,
    vitalStrikeLegalOnCharge: isVitalStrikeLegal("eitr_2021", hasSavageCharge, "charge"),
    vitalStrikeLegalOnSpringAttack: isVitalStrikeLegal("eitr_2021", hasSavageCharge, "springAttack"),
    vitalStrikeLegalOnFullAttack: isVitalStrikeLegal("eitr_2021", hasSavageCharge, "fullAttack"),
    syntheticRules: Object.freeze(buildEitrSyntheticRules(actorState, "eitr_2021")),
  });
}

/**
 * Check feat legality with full 1PP vs EitR 2021 isolation:
 * - Blocks all 19 removed 1PP feats under `eitr_2021`.
 * - Blocks all 11 EitR-exclusive feats (including `Agile Combatant`, `Savage Charge`, `Deft Maneuvers`, `Powerful Maneuvers`)
 *   under strict `paizo_1pp`.
 * - Resolves string feat IDs against `EITR_FEAT_CATALOG` and the loaded `CompiledRuleIndex`;
 *   fails closed on unknown feat IDs (never falls back to `prerequisites: []`).
 * - Expands extended EitR feat aliases (including APG Dirty Trick / Reposition / Steal / Drag).
 */
export function checkEitrFeatLegality(
  featOrId: string | FeatDefinition,
  state: ActorPrerequisiteState,
): PrerequisiteCheckResult {
  let feat: FeatDefinition | undefined;
  let normId: string;
  if (typeof featOrId === "string") {
    normId = normalizeFeatId(featOrId);
    feat = EITR_FEAT_CATALOG[normId];
    if (!feat) {
      const compiledNode = getCompiledFeatPrereq(normId);
      if (compiledNode) {
        feat = toFeatDefinition(compiledNode);
      }
    }
  } else {
    feat = featOrId;
    normId = normalizeFeatId(featOrId.id);
  }

  // Strict paizo_1pp isolation: reject EitR-exclusive feats!
  if (state.rulesetVariant === "paizo_1pp" && EITR_EXCLUSIVE_SET.has(normId)) {
    return {
      featId: normId,
      legal: false,
      rulesetVariant: "paizo_1pp",
      blockedByEitrRemoval: false,
      missingPrerequisites: [
        `Feat "${feat?.name ?? String(featOrId)}" (${normId}) is exclusive to optional Elephant in the Room (2021) and illegal under strict Paizo 1PP.`,
      ],
      satisfiedBy: [],
      archetypeConflicts: [],
    };
  }

  // EitR 2021 removed-feat check even if not found in compiled catalog
  if (state.rulesetVariant === "eitr_2021" && isEitrRemovedFeat(normId)) {
    return {
      featId: normId,
      legal: false,
      rulesetVariant: "eitr_2021",
      blockedByEitrRemoval: true,
      missingPrerequisites: [
        `Feat "${feat?.name ?? String(featOrId)}" (${normId}) is removed under Elephant in the Room (2021).`,
      ],
      satisfiedBy: [],
      archetypeConflicts: [],
    };
  }

  // Fail closed when string feat ID is absent from both EITR_FEAT_CATALOG and CompiledRuleIndex
  if (!feat) {
    return {
      featId: normId,
      legal: false,
      rulesetVariant: state.rulesetVariant,
      blockedByEitrRemoval: false,
      missingPrerequisites: [
        `Unknown feat "${String(featOrId)}" (${normId}) not found in EitR or compiled feat catalog.`,
      ],
      satisfiedBy: [],
      archetypeConflicts: [],
    };
  }

  // Lift extended EitR aliases (APG Dirty Trick / Reposition / Steal / Drag) when eitr_2021 is active
  if (state.rulesetVariant === "eitr_2021") {
    const expandedOwned = new Set<string>(state.ownedFeats.map(normalizeFeatId));
    for (const fid of [...expandedOwned]) {
      const aliases = EITR_EXTENDED_FEAT_ALIASES[fid];
      if (aliases) {
        for (const a of aliases) expandedOwned.add(a);
      }
    }
    return checkFeatPrerequisites(feat, { ...state, ownedFeats: [...expandedOwned] });
  }

  return checkFeatPrerequisites(feat, state);
}

/**
 * Validate a chronological level-by-level feat schedule under `paizo_1pp` or `eitr_2021`,
 * routing directly through hardened `validateFeatSchedule` (enforcing variant-aware DAG
 * acyclicity, `1 <= takenLevel <= 20`, `firstLevelOnly`, duplicate non-repeatable rejection,
 * distinct non-empty choice enforcement, Point-Blank Shot -> Precise Shot ordering flip,
 * removed feat bans, and strict 1PP isolation).
 */
export function validateEitrFeatSchedule(
  picks: readonly ScheduledFeatPick[],
  stateAtLevel: (level: number, priorFeats: readonly string[]) => ActorPrerequisiteState,
): ScheduleValidationResult {
  return validateFeatSchedule(picks, stateAtLevel, {
    checkFeat: (feat, st) => checkEitrFeatLegality(feat, st),
  });
}

export {
  EITR_FEAT_ALIASES,
  EITR_REMOVED_FEAT_IDS,
  EITR_WEAPON_GROUP_SCOPED_FEATS,
  getEitrGtwfOffhandAttacks,
  isEitrRemovedFeat,
  isEitrUniversalPrereqSatisfied,
  isVitalStrikeLegal,
};
