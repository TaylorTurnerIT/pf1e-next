/**
 * Pure-TypeScript PF1e-Next Conditions Engine (Phase 2-3).
 *
 * Declarative Rule Element definitions for all 36 canonical PF1e conditions
 * (CRB Appendix 2, including `fascinated` omitted by upstream `pf1-core`, plus
 * `burning`, `squeezing`, `flat-footed`, `invisible`, and `incorporeal`).
 *
 * Zero Foundry VTT globals. Every emitted Rule Element passes `validateRuleElement`.
 *
 * Upstream `pf1-core` bugs explicitly fixed here:
 * - `pinned` denies Dexterity bonus to AC/CMD and applies `-4` AC/CMD penalty
 *   WITHOUT globally zeroing Dexterity score or Dex modifier (preserving Reflex
 *   saves, Escape Artist, Initiative, and Dex skill checks per CRB p. 568).
 * - `sleep` / `unconscious` alias typo (`["sleeping, asleep"]`) cleaned up into
 *   distinct aliases with exact `helpless` + `prone` coupling.
 * - `fascinated` added with `-4` reaction/Perception penalty and threat-break option.
 * - `sickened` penalizes all weapon AND natural-attack damage (`"damage"` selector).
 * - `blinded`, `cowering`, `stunned`, `squeezing`, `pinned`, `flat-footed`, and
 *   `helpless` propagate AC penalties and Dex loss cleanly to CMD via the algebraic
 *   stacking ledger (`RE-006`, `RE-015`).
 * - Fear track (`shaken` -> `frightened` -> `panicked`, with Paladin Aura of Courage
 *   and Antipaladin Aura of Cowardice immunity override) and Fatigue track
 *   (`fatigued` -> `exhausted`) escalations are handled deterministically.
 *
 * Provenance: original_book_verified: false.
 */

import {
  SpecificityTier,
  createRuleCitation,
  type ActionTriggerRule,
  type FlatModifierRule,
  type PF1RuleElementSource,
  type ResistanceDRRule,
  type RollOptionRule,
  type RuleCitation,
  type StatReplacementRule,
} from "../engine/types";

export const PF1_CONDITION_IDS = [
  "bleed",
  "blinded",
  "broken",
  "burning",
  "confused",
  "cowering",
  "dazed",
  "dazzled",
  "dead",
  "deafened",
  "disabled",
  "dying",
  "energy-drained",
  "entangled",
  "exhausted",
  "fascinated",
  "fatigued",
  "flat-footed",
  "frightened",
  "grappled",
  "helpless",
  "incorporeal",
  "invisible",
  "nauseated",
  "panicked",
  "paralyzed",
  "petrified",
  "pinned",
  "prone",
  "shaken",
  "sickened",
  "squeezing",
  "stable",
  "staggered",
  "stunned",
  "unconscious",
] as const;

export type PF1ConditionId = (typeof PF1_CONDITION_IDS)[number];

export type ConditionTrackId = "fear" | "fatigue" | "dying" | "grapple";

export type ActionRestrictionKind =
  | "unrestricted"
  | "single-move-or-standard"
  | "move-only"
  | "mental-only"
  | "none";

export interface ConditionConcentrationSpec {
  readonly dcFormula: string;
  readonly label: string;
}

export interface PF1ConditionDefinition {
  readonly id: PF1ConditionId;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly summary: string;
  readonly track?: ConditionTrackId;
  readonly trackRank?: number;
  readonly stackable?: boolean;
  readonly impliedConditions: readonly PF1ConditionId[];
  readonly supersedesConditions?: readonly PF1ConditionId[];
  readonly denyDexToAC: boolean;
  readonly effectiveDexZero: boolean;
  readonly effectiveStrZero: boolean;
  readonly hasNoStrScore?: boolean;
  readonly speedMultiplier: number;
  readonly immobile: boolean;
  readonly blocksRunOrCharge: boolean;
  readonly blocksAoO: boolean;
  readonly blocksImmediateActions?: boolean;
  readonly blocksSpellcasting: boolean;
  readonly blocksConcentration?: boolean;
  readonly blocksTwoHandedActions: boolean;
  readonly dropsHeldItems: boolean;
  readonly actionRestriction: ActionRestrictionKind;
  readonly concealmentMissChance?: number;
  readonly concealmentGranted?: number;
  readonly verbalSpellFailureChance?: number;
  readonly concentrationRequirement?: ConditionConcentrationSpec;
  readonly citation: RuleCitation;
  readonly rules: readonly PF1RuleElementSource[];
}

const CRB = (page: number): RuleCitation => createRuleCitation("Core Rulebook", { page });

function condOption(
  conditionId: PF1ConditionId,
  option: string,
  label: string,
  page: number,
): RollOptionRule {
  return {
    key: "RollOption",
    id: `cond:${conditionId}:opt:${option.replace(/[^a-z0-9-]+/gi, "-")}`,
    label,
    sourceTag: `condition:${conditionId}`,
    specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
    domain: "condition",
    option,
    toggleable: false,
    defaultValue: true,
    placement: "hidden",
    citation: CRB(page),
  };
}

function condPenalty(
  conditionId: PF1ConditionId,
  idSuffix: string,
  label: string,
  selector: string | string[],
  value: number | string,
  page: number,
  extra?: Pick<FlatModifierRule, "predicate" | "deferred">,
): FlatModifierRule {
  return {
    key: "FlatModifier",
    id: `cond:${conditionId}:${idSuffix}`,
    label,
    sourceTag: `condition:${conditionId}`,
    specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
    selector,
    value,
    bonusType: "penalty",
    citation: CRB(page),
    ...(extra?.predicate ? { predicate: extra.predicate } : {}),
    ...(extra?.deferred !== undefined ? { deferred: extra.deferred } : {}),
  };
}

function condBonus(
  conditionId: PF1ConditionId,
  idSuffix: string,
  label: string,
  selector: string | string[],
  value: number | string,
  bonusType: FlatModifierRule["bonusType"],
  page: number,
  extra?: Pick<FlatModifierRule, "predicate" | "deferred" | "abilitySource" | "abilityDerivation">,
): FlatModifierRule {
  return {
    key: "FlatModifier",
    id: `cond:${conditionId}:${idSuffix}`,
    label,
    sourceTag: `condition:${conditionId}`,
    specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
    selector,
    value,
    bonusType,
    citation: CRB(page),
    ...(extra?.predicate ? { predicate: extra.predicate } : {}),
    ...(extra?.deferred !== undefined ? { deferred: extra.deferred } : {}),
    ...(extra?.abilitySource !== undefined ? { abilitySource: extra.abilitySource } : {}),
    ...(extra?.abilityDerivation !== undefined ? { abilityDerivation: extra.abilityDerivation } : {}),
  };
}

function condTrigger(
  conditionId: PF1ConditionId,
  idSuffix: string,
  label: string,
  event: ActionTriggerRule["event"],
  outcome: ActionTriggerRule["outcome"],
  page: number,
): ActionTriggerRule {
  return {
    key: "ActionTrigger",
    id: `cond:${conditionId}:${idSuffix}`,
    label,
    sourceTag: `condition:${conditionId}`,
    specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
    event,
    actionCost: "none",
    outcome,
    citation: CRB(page),
  };
}

const STR_DEX_SKILL_SELECTORS: string[] = [
  "skill:str-based",
  "skill:dex-based",
  "skill:acrobatics",
  "skill:climb",
  "skill:disable-device",
  "skill:escape-artist",
  "skill:fly",
  "skill:ride",
  "skill:sleight-of-hand",
  "skill:stealth",
  "skill:swim",
];

function defineCondition(def: PF1ConditionDefinition): PF1ConditionDefinition {
  return Object.freeze(def);
}

/**
 * Complete declarative catalog of all 36 canonical PF1e conditions.
 */
export const PF1_NEXT_CONDITIONS: Readonly<Record<PF1ConditionId, PF1ConditionDefinition>> = Object.freeze<
  Record<PF1ConditionId, PF1ConditionDefinition>
>({
  bleed: defineCondition({
    id: "bleed",
    name: "Bleed",
    aliases: ["bleeding"],
    summary: "Takes listed bleed damage at the start of its turn until healed (DC 15 Heal or magical healing).",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(565),
    rules: [
      condOption("bleed", "self:condition:bleed", "Bleed", 565),
      condTrigger(
        "bleed",
        "turn-start-damage",
        "Bleed Turn-Start Damage",
        "on-turn-start",
        { kind: "apply-damage", formula: "@condition:bleed:damage", damageType: "bleed" },
        565,
      ),
    ],
  }),

  blinded: defineCondition({
    id: "blinded",
    name: "Blinded",
    aliases: ["blind", "blinding"],
    summary: "-2 AC, denied Dex to AC, 50% miss chance, -4 Str/Dex and opposed Perception checks, half speed.",
    impliedConditions: [],
    denyDexToAC: true,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 0.5,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    concealmentMissChance: 50,
    citation: CRB(565),
    rules: [
      condOption("blinded", "self:condition:blinded", "Blinded", 565),
      condOption("blinded", "self:lose-dex-to-ac", "Blinded: Denied Dex to AC", 565),
      condOption("blinded", "self:blinded:miss-chance-50", "Blinded: 50% Concealment Miss Chance", 565),
      condOption("blinded", "self:blinded:half-speed", "Blinded: Half Speed (DC 10 Acrobatics)", 565),
      condPenalty("blinded", "ac", "Blinded (-2 AC)", "ac", -2, 565),
      condPenalty("blinded", "str-dex-skills", "Blinded (-4 Str/Dex Skills)", STR_DEX_SKILL_SELECTORS, -4, 565),
      condPenalty("blinded", "perception", "Blinded (-4 Opposed Perception)", "skill:perception", -4, 565, {
        predicate: ["check:perception:opposed"],
        deferred: true,
      }),
    ],
  }),

  broken: defineCondition({
    id: "broken",
    name: "Broken",
    aliases: ["break"],
    summary: "Damaged gear imposes -2 attack/damage (crit 20/x2), halves armor AC and doubles ACP, or -2 tool skills.",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(565),
    rules: [
      condOption("broken", "self:condition:broken", "Broken", 565),
      condOption("broken", "item:broken:half-ac-double-acp", "Broken Armor/Shield (Half AC, Double ACP)", 565),
      condPenalty("broken", "weapon-atk-dmg", "Broken Weapon (-2 Attack & Damage)", ["attack", "damage"], -2, 565, {
        predicate: ["item:weapon:broken"],
        deferred: true,
      }),
      condPenalty("broken", "tool-skills", "Broken Tool (-2 Skill Checks)", "skill:tool-check", -2, 565, {
        predicate: ["item:tool:broken"],
        deferred: true,
      }),
    ],
  }),

  burning: defineCondition({
    id: "burning",
    name: "Burning",
    aliases: ["burn", "burned", "on-fire"],
    summary: "On fire: takes 1d6 fire damage each round until extinguished (DC 15 Reflex save).",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(444),
    rules: [
      condOption("burning", "self:condition:burning", "Burning", 444),
      condTrigger(
        "burning",
        "fire-damage",
        "Burning Fire Damage",
        "on-turn-start",
        { kind: "apply-damage", formula: "1d6", damageType: "fire" },
        444,
      ),
      condTrigger(
        "burning",
        "extinguish-save",
        "Burning Extinguish Reflex Save (DC 15)",
        "on-turn-end",
        {
          kind: "prompt-reaction",
          promptLabel: "DC 15 Reflex save to extinguish flames (+4 if rolling on ground)",
          opposedRoll: "save",
          onSuccess: "remove-condition:burning",
        },
        444,
      ),
    ],
  }),

  confused: defineCondition({
    id: "confused",
    name: "Confused",
    aliases: ["confuse", "confusing"],
    summary: "Rolls d% at start of turn for behavior; cannot make AoOs except against creatures that attacked it.",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: true,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(566),
    rules: [
      condOption("confused", "self:condition:confused", "Confused", 566),
      condOption("confused", "self:confused:behavior-table", "Confused: Roll d% Behavior Table", 566),
      condTrigger(
        "confused",
        "behavior-roll",
        "Confused Behavior Roll (d%)",
        "on-turn-start",
        {
          kind: "prompt-reaction",
          promptLabel: "Roll d% on Confusion table (01-25 act normally, 26-50 babble, 51-75 self 1d8+Str, 76-100 attack nearest)",
          opposedRoll: "skill",
          onSuccess: "resolve-confusion-action",
        },
        566,
      ),
    ],
  }),

  cowering: defineCondition({
    id: "cowering",
    name: "Cowering",
    aliases: ["cower"],
    summary: "Frozen in fear: can take no actions, takes -2 penalty to AC, and loses Dexterity bonus to AC.",
    impliedConditions: [],
    denyDexToAC: true,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksSpellcasting: true,
    blocksTwoHandedActions: true,
    dropsHeldItems: false,
    actionRestriction: "none",
    citation: CRB(566),
    rules: [
      condOption("cowering", "self:condition:cowering", "Cowering", 566),
      condOption("cowering", "self:lose-dex-to-ac", "Cowering: Denied Dex to AC", 566),
      condOption("cowering", "self:cannot-act", "Cowering: Cannot Take Actions", 566),
      condPenalty("cowering", "ac", "Cowering (-2 AC)", "ac", -2, 566),
    ],
  }),

  dazed: defineCondition({
    id: "dazed",
    name: "Dazed",
    aliases: ["daze", "dazing"],
    summary: "Unable to act normally; takes no actions but suffers no penalty to AC.",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksSpellcasting: true,
    blocksTwoHandedActions: true,
    dropsHeldItems: false,
    actionRestriction: "none",
    citation: CRB(566),
    rules: [
      condOption("dazed", "self:condition:dazed", "Dazed", 566),
      condOption("dazed", "self:cannot-act", "Dazed: Cannot Take Actions", 566),
    ],
  }),

  dazzled: defineCondition({
    id: "dazzled",
    name: "Dazzled",
    aliases: ["dazzle", "dazzling"],
    summary: "-1 penalty on attack rolls and sight-based Perception checks.",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(566),
    rules: [
      condOption("dazzled", "self:condition:dazzled", "Dazzled", 566),
      condPenalty("dazzled", "attack", "Dazzled (-1 Attack)", "attack", -1, 566),
      condPenalty("dazzled", "perception-sight", "Dazzled (-1 Sight-Based Perception)", "skill:perception", -1, 566, {
        predicate: ["check:sight-based"],
        deferred: true,
      }),
    ],
  }),

  dead: defineCondition({
    id: "dead",
    name: "Dead",
    aliases: ["slain"],
    summary: "HP at or below -Constitution (or killed outright); cannot act or take reactions.",
    track: "dying",
    trackRank: 4,
    impliedConditions: [],
    denyDexToAC: true,
    effectiveDexZero: true,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksImmediateActions: true,
    blocksSpellcasting: true,
    blocksConcentration: true,
    blocksTwoHandedActions: true,
    dropsHeldItems: true,
    actionRestriction: "none",
    citation: CRB(566),
    rules: [
      condOption("dead", "self:condition:dead", "Dead", 566),
      condOption("dead", "self:cannot-act", "Dead: Cannot Act", 566),
      condOption("dead", "self:lose-dex-to-ac", "Dead: Denied Dex to AC", 566),
    ],
  }),

  deafened: defineCondition({
    id: "deafened",
    name: "Deafened",
    aliases: ["deaf", "deafen", "deafening"],
    summary: "-4 initiative, automatically fails sound-based Perception (-4 opposed), 20% verbal spell failure.",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    verbalSpellFailureChance: 20,
    citation: CRB(566),
    rules: [
      condOption("deafened", "self:condition:deafened", "Deafened", 566),
      condOption("deafened", "self:deafened:verbal-spell-failure-20", "Deafened: 20% Verbal Spell Failure", 566),
      condPenalty("deafened", "init", "Deafened (-4 Initiative)", "init", -4, 566),
      condPenalty("deafened", "perception", "Deafened (-4 Opposed Perception)", "skill:perception", -4, 566, {
        predicate: ["check:perception:opposed"],
        deferred: true,
      }),
    ],
  }),

  disabled: defineCondition({
    id: "disabled",
    name: "Disabled",
    aliases: ["disable", "disabling"],
    summary: "At 0 HP: automatically staggered; performing a standard/strenuous action causes 1 HP loss and dying.",
    track: "dying",
    trackRank: 1,
    impliedConditions: ["staggered"],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: true,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "single-move-or-standard",
    citation: CRB(566),
    rules: [
      condOption("disabled", "self:condition:disabled", "Disabled", 566),
      condOption("disabled", "self:disabled:strenuous-causes-dying", "Disabled: Strenuous Action Triggers Dying", 566),
    ],
  }),

  dying: defineCondition({
    id: "dying",
    name: "Dying",
    aliases: ["bleeding-out"],
    summary: "Unconscious and helpless at negative HP; must make DC 10 Con check (penalized by negative HP) or lose 1 HP.",
    track: "dying",
    trackRank: 3,
    impliedConditions: ["unconscious", "helpless", "prone"],
    denyDexToAC: true,
    effectiveDexZero: true,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksImmediateActions: true,
    blocksSpellcasting: true,
    blocksConcentration: true,
    blocksTwoHandedActions: true,
    dropsHeldItems: true,
    actionRestriction: "none",
    citation: CRB(566),
    rules: [
      condOption("dying", "self:condition:dying", "Dying", 566),
      condOption("dying", "self:lose-dex-to-ac", "Dying: Denied Dex to AC", 566),
      condOption("dying", "self:cannot-act", "Dying: Cannot Act", 566),
      condTrigger(
        "dying",
        "stabilize-check",
        "Dying Stabilization Check (DC 10 Con)",
        "on-turn-start",
        {
          kind: "prompt-reaction",
          promptLabel: "DC 10 Constitution check (penalty equal to negative HP) to stabilize or lose 1 HP",
          opposedRoll: "save",
          onSuccess: "transition-condition:stable",
        },
        566,
      ),
    ],
  }),

  "energy-drained": defineCondition({
    id: "energy-drained",
    name: "Energy Drained",
    aliases: ["energyDrain", "energy_drained", "negative-level", "negative-levels"],
    summary: "Each negative level imposes -1 to attacks, saves, skills, ability checks, CMB, CMD, CL, and -5 max HP.",
    stackable: true,
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(566),
    rules: [
      condOption("energy-drained", "self:condition:energy-drained", "Energy Drained", 566),
      condPenalty(
        "energy-drained",
        "rolls",
        "Energy Drained (-1 per Negative Level)",
        ["attack", "cmb", "cmd", "all-saves", "all-skills", "all-checks", "cl"],
        "-@condition:energy-drained:stacks",
        566,
      ),
      condPenalty(
        "energy-drained",
        "max-hp",
        "Energy Drained (-5 Max HP per Negative Level)",
        "hp:max",
        "-5 * @condition:energy-drained:stacks",
        566,
      ),
    ],
  }),

  entangled: defineCondition({
    id: "entangled",
    name: "Entangled",
    aliases: ["entangle", "entangling"],
    summary: "-2 attack, -4 Dexterity, half speed, cannot run or charge, spellcasting requires DC 15 + SL Concentration.",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 0.5,
    immobile: false,
    blocksRunOrCharge: true,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    concentrationRequirement: {
      dcFormula: "15 + @sl",
      label: "Entangled Concentration (DC 15 + SL)",
    },
    citation: CRB(566),
    rules: [
      condOption("entangled", "self:condition:entangled", "Entangled", 566),
      condOption("entangled", "self:entangled:half-speed", "Entangled: Half Speed", 566),
      condOption("entangled", "self:entangled:no-run-charge", "Entangled: Cannot Run or Charge", 566),
      condOption("entangled", "self:concentration-required:entangled", "Entangled: Concentration Check Required", 566),
      condPenalty("entangled", "attack", "Entangled (-2 Attack)", "attack", -2, 566),
      condPenalty("entangled", "dex", "Entangled (-4 Dexterity)", "dex", -4, 566),
    ],
  }),

  exhausted: defineCondition({
    id: "exhausted",
    name: "Exhausted",
    aliases: ["exhaust", "exhausting"],
    summary: "-6 Strength and Dexterity, half speed, cannot run or charge.",
    track: "fatigue",
    trackRank: 2,
    impliedConditions: [],
    supersedesConditions: ["fatigued"],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 0.5,
    immobile: false,
    blocksRunOrCharge: true,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(567),
    rules: [
      condOption("exhausted", "self:condition:exhausted", "Exhausted", 567),
      condOption("exhausted", "self:exhausted:half-speed", "Exhausted: Half Speed", 567),
      condOption("exhausted", "self:exhausted:no-run-charge", "Exhausted: Cannot Run or Charge", 567),
      condPenalty("exhausted", "str-dex", "Exhausted (-6 Str & Dex)", ["str", "dex"], -6, 567),
    ],
  }),

  fascinated: defineCondition({
    id: "fascinated",
    name: "Fascinated",
    aliases: ["fascinate", "fascinating"],
    summary: "Entranced: takes no actions except observing, -4 penalty on Perception and reaction skill checks; threat breaks.",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksSpellcasting: true,
    blocksTwoHandedActions: true,
    dropsHeldItems: false,
    actionRestriction: "none",
    citation: CRB(567),
    rules: [
      condOption("fascinated", "self:condition:fascinated", "Fascinated", 567),
      condOption("fascinated", "self:fascinated:breaks-on-threat", "Fascinated: Breaks Automatically on Obvious Threat", 567),
      condOption("fascinated", "self:cannot-act", "Fascinated: Stands Quietly Observing", 567),
      condPenalty(
        "fascinated",
        "reaction-skills",
        "Fascinated (-4 Perception & Reaction Skill Checks)",
        ["skill:perception", "skill:reaction"],
        -4,
        567,
      ),
    ],
  }),

  fatigued: defineCondition({
    id: "fatigued",
    name: "Fatigued",
    aliases: ["fatigue", "fatiguing"],
    summary: "-2 Strength and Dexterity, cannot run or charge; further fatigue escalates to Exhausted.",
    track: "fatigue",
    trackRank: 1,
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: true,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(567),
    rules: [
      condOption("fatigued", "self:condition:fatigued", "Fatigued", 567),
      condOption("fatigued", "self:fatigued:no-run-charge", "Fatigued: Cannot Run or Charge", 567),
      condPenalty("fatigued", "str-dex", "Fatigued (-2 Str & Dex)", ["str", "dex"], -2, 567),
    ],
  }),

  "flat-footed": defineCondition({
    id: "flat-footed",
    name: "Flat-Footed",
    aliases: ["flatFooted", "flatfooted", "flat_footed"],
    summary: "Denied Dexterity bonus to AC and CMD (unless Uncanny Dodge); cannot make AoOs or immediate actions.",
    impliedConditions: [],
    denyDexToAC: true,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: true,
    blocksImmediateActions: true,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(567),
    rules: [
      condOption("flat-footed", "self:condition:flat-footed", "Flat-Footed", 567),
      condOption("flat-footed", "self:lose-dex-to-ac", "Flat-Footed: Denied Dex to AC", 567),
      condOption("flat-footed", "self:cannot-aoo", "Flat-Footed: Cannot Make AoOs", 567),
    ],
  }),

  frightened: defineCondition({
    id: "frightened",
    name: "Frightened",
    aliases: ["frighten", "frightening"],
    summary: "-2 on attacks, saves, skills, and ability checks; must flee source of fear; further fear escalates to Panicked.",
    track: "fear",
    trackRank: 2,
    impliedConditions: [],
    supersedesConditions: ["shaken"],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(567),
    rules: [
      condOption("frightened", "self:condition:frightened", "Frightened", 567),
      condOption("frightened", "self:fear:must-flee", "Frightened: Must Flee Source of Fear", 567),
      condPenalty(
        "frightened",
        "penalties",
        "Frightened (-2 Attacks, Saves, Skills, Checks)",
        ["attack", "all-saves", "all-skills", "all-checks"],
        -2,
        567,
      ),
    ],
  }),

  grappled: defineCondition({
    id: "grappled",
    name: "Grappled",
    aliases: ["grapple", "grappling"],
    summary: "Cannot move, -4 Dex, -2 attacks/CMB (except grapple/escape), no 2H actions or AoOs, Concentration 10 + CMB + SL.",
    track: "grapple",
    trackRank: 1,
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksSpellcasting: false,
    blocksTwoHandedActions: true,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    concentrationRequirement: {
      dcFormula: "10 + @grappler.cmb + @sl",
      label: "Grappled Concentration (DC 10 + Grappler CMB + SL)",
    },
    citation: CRB(567),
    rules: [
      condOption("grappled", "self:condition:grappled", "Grappled", 567),
      condOption("grappled", "self:immobile", "Grappled: Cannot Move", 567),
      condOption("grappled", "self:cannot-aoo", "Grappled: Cannot Make AoOs", 567),
      condOption("grappled", "self:cannot-two-handed", "Grappled: Cannot Use Two-Handed Actions", 567),
      condOption("grappled", "self:concentration-required:grappled", "Grappled: Concentration Check Required", 567),
      condPenalty("grappled", "dex", "Grappled (-4 Dexterity)", "dex", -4, 567),
      condPenalty(
        "grappled",
        "attack-cmb",
        "Grappled (-2 Attacks & CMB except Grapple)",
        ["attack", "cmb"],
        -2,
        567,
        {
          predicate: [
            { not: "action:maneuver:grapple" },
            { not: "action:escape-grapple" },
          ],
          deferred: true,
        },
      ),
    ],
  }),

  helpless: defineCondition({
    id: "helpless",
    name: "Helpless",
    aliases: ["bound"],
    summary: "Effective Dex 0 (-5 mod), denied Dex to AC, -4 AC vs melee attacks, vulnerable to coup de grace.",
    impliedConditions: [],
    denyDexToAC: true,
    effectiveDexZero: true,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksImmediateActions: true,
    blocksSpellcasting: true,
    blocksConcentration: true,
    blocksTwoHandedActions: true,
    dropsHeldItems: false,
    actionRestriction: "none",
    citation: CRB(567),
    rules: [
      condOption("helpless", "self:condition:helpless", "Helpless", 567),
      condOption("helpless", "self:lose-dex-to-ac", "Helpless: Denied Dex to AC", 567),
      condOption("helpless", "self:effective-dex-zero", "Helpless: Effective Dex 0 (-5 Modifier)", 567),
      condOption("helpless", "self:vulnerable:coup-de-grace", "Helpless: Vulnerable to Coup de Grace", 567),
      condPenalty("helpless", "ac-vs-melee", "Helpless (-4 AC vs Melee)", "ac", -4, 567, {
        predicate: ["attack:melee"],
        deferred: true,
      }),
    ],
  }),

  incorporeal: defineCondition({
    id: "incorporeal",
    name: "Incorporeal",
    aliases: [],
    summary: "No Str score (uses Dex for melee/CMB), Cha deflection AC (min +1), immune nonmagical, half magic damage (except force/ghost touch).",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    hasNoStrScore: true,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(567),
    rules: [
      condOption("incorporeal", "self:condition:incorporeal", "Incorporeal", 567),
      condOption("incorporeal", "self:incorporeal:half-magic-damage", "Incorporeal: Half Damage from Magic (Full from Force/Ghost Touch)", 567),
      condBonus(
        "incorporeal",
        "cha-deflection-ac",
        "Incorporeal Deflection AC (Cha, min +1)",
        "ac",
        "max(1, @abilities.cha.mod)",
        "deflection",
        567,
        {
          abilitySource: "cha",
          abilityDerivation: "typedFromAbility",
        },
      ),
      {
        key: "StatReplacement",
        id: "cond:incorporeal:melee-dex",
        label: "Incorporeal Melee Attack (Dex replaces Str)",
        sourceTag: "condition:incorporeal",
        specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
        target: "attack:melee",
        replacesAbility: "str",
        withAbility: "dex",
        mode: "replace",
        citation: CRB(567),
      } satisfies StatReplacementRule,
      {
        key: "StatReplacement",
        id: "cond:incorporeal:cmb-dex",
        label: "Incorporeal CMB (Dex replaces Str)",
        sourceTag: "condition:incorporeal",
        specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
        target: "cmb",
        replacesAbility: "str",
        withAbility: "dex",
        mode: "replace",
        citation: CRB(567),
      } satisfies StatReplacementRule,
      {
        key: "ResistanceDR",
        id: "cond:incorporeal:nonmagical-immunity",
        label: "Incorporeal Immunity to Nonmagical Attacks",
        sourceTag: "condition:incorporeal",
        specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
        kind: "immunity",
        energyTypes: ["nonmagical"],
        citation: CRB(567),
      } satisfies ResistanceDRRule,
    ],
  }),

  invisible: defineCondition({
    id: "invisible",
    name: "Invisible",
    aliases: ["invisibility"],
    summary: "+2 attack vs sighted targets (denied Dex), 50% total concealment, +20 Stealth moving (+40 immobile).",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    concealmentGranted: 50,
    citation: CRB(567),
    rules: [
      condOption("invisible", "self:condition:invisible", "Invisible", 567),
      condOption("invisible", "self:invisible:denies-target-dex", "Invisible: Targets Denied Dex to AC", 567),
      condBonus(
        "invisible",
        "attack-vs-unseeing",
        "Invisible (+2 Attack vs Sighted Opponent)",
        "attack",
        2,
        "untyped",
        567,
        {
          predicate: [{ not: "target:can-see-invisible" }],
          deferred: true,
        },
      ),
      condBonus(
        "invisible",
        "stealth-moving",
        "Invisible (+20 Stealth Moving)",
        "skill:stealth",
        20,
        "untyped",
        567,
        {
          predicate: [{ not: "self:immobile" }],
        },
      ),
      condBonus(
        "invisible",
        "stealth-immobile",
        "Invisible (+40 Stealth Immobile)",
        "skill:stealth",
        40,
        "untyped",
        567,
        {
          predicate: ["self:immobile"],
        },
      ),
    ],
  }),

  nauseated: defineCondition({
    id: "nauseated",
    name: "Nauseated",
    aliases: ["nausea", "nauseating"],
    summary: "Unable to attack, cast spells, or concentrate; limited to a single move action per turn.",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksSpellcasting: true,
    blocksConcentration: true,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "move-only",
    citation: CRB(567),
    rules: [
      condOption("nauseated", "self:condition:nauseated", "Nauseated", 567),
      condOption("nauseated", "self:action:move-only", "Nauseated: Single Move Action Only", 567),
      condOption("nauseated", "self:cannot-spellcast", "Nauseated: Cannot Cast or Concentrate", 567),
    ],
  }),

  panicked: defineCondition({
    id: "panicked",
    name: "Panicked",
    aliases: ["panic", "panicking"],
    summary: "Drops held items and flees at top speed; -2 on saving throws, skill checks, ability checks, and attacks.",
    track: "fear",
    trackRank: 3,
    impliedConditions: [],
    supersedesConditions: ["shaken", "frightened"],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: true,
    blocksSpellcasting: true,
    blocksTwoHandedActions: false,
    dropsHeldItems: true,
    actionRestriction: "unrestricted",
    citation: CRB(567),
    rules: [
      condOption("panicked", "self:condition:panicked", "Panicked", 567),
      condOption("panicked", "self:fear:must-flee", "Panicked: Must Flee at Top Speed", 567),
      condOption("panicked", "self:drops-held-items", "Panicked: Drops Held Items", 567),
      condPenalty(
        "panicked",
        "penalties",
        "Panicked (-2 Saves, Skills, Checks, Attacks)",
        ["attack", "all-saves", "all-skills", "all-checks"],
        -2,
        567,
      ),
    ],
  }),

  paralyzed: defineCondition({
    id: "paralyzed",
    name: "Paralyzed",
    aliases: ["paralyze", "paralyzing"],
    summary: "Effective Str 0 and Dex 0, helpless, immobile; may take purely mental actions only.",
    impliedConditions: ["helpless"],
    denyDexToAC: true,
    effectiveDexZero: true,
    effectiveStrZero: true,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksImmediateActions: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: true,
    dropsHeldItems: false,
    actionRestriction: "mental-only",
    citation: CRB(568),
    rules: [
      condOption("paralyzed", "self:condition:paralyzed", "Paralyzed", 568),
      condOption("paralyzed", "self:effective-str-zero", "Paralyzed: Effective Str 0", 568),
      condOption("paralyzed", "self:effective-dex-zero", "Paralyzed: Effective Dex 0", 568),
      condOption("paralyzed", "self:lose-dex-to-ac", "Paralyzed: Denied Dex to AC", 568),
      condOption("paralyzed", "self:immobile", "Paralyzed: Frozen in Place", 568),
      condOption("paralyzed", "self:action:mental-only", "Paralyzed: Purely Mental Actions Only", 568),
    ],
  }),

  petrified: defineCondition({
    id: "petrified",
    name: "Petrified",
    aliases: ["petrify", "petrifying"],
    summary: "Turned to stone: considered unconscious and helpless, gains Hardness 8.",
    impliedConditions: ["unconscious", "helpless"],
    denyDexToAC: true,
    effectiveDexZero: true,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksImmediateActions: true,
    blocksSpellcasting: true,
    blocksConcentration: true,
    blocksTwoHandedActions: true,
    dropsHeldItems: false,
    actionRestriction: "none",
    citation: CRB(568),
    rules: [
      condOption("petrified", "self:condition:petrified", "Petrified", 568),
      condOption("petrified", "self:lose-dex-to-ac", "Petrified: Denied Dex to AC", 568),
      condOption("petrified", "self:immobile", "Petrified: Turned to Stone", 568),
      {
        key: "ResistanceDR",
        id: "cond:petrified:hardness-8",
        label: "Petrified Hardness 8",
        sourceTag: "condition:petrified",
        specificityTier: SpecificityTier.SUBSYSTEM_DEFAULT,
        kind: "hardness",
        value: 8,
        citation: CRB(568),
      } satisfies ResistanceDRRule,
    ],
  }),

  /**
   * CRITICAL UPSTREAM FIX (RE-012):
   * Denies Dexterity bonus to AC/CMD (`denyDexToAC: true`) and imposes `-4` AC penalty
   * (automatically projected to CMD via stacking ledger) WITHOUT setting Dexterity score
   * or Dexterity modifier to 0! Reflex saves, Escape Artist, and Dex checks remain intact.
   * Per CRB p. 568, Pinned supersedes Grappled and their penalties do not stack.
   */
  pinned: defineCondition({
    id: "pinned",
    name: "Pinned",
    aliases: ["pin", "pinning"],
    summary: "Tightly bound: immobile, denied Dex to AC/CMD, -4 AC/CMD penalty (Dex score NOT zeroed), supersedes grappled.",
    track: "grapple",
    trackRank: 2,
    impliedConditions: [],
    supersedesConditions: ["grappled"],
    denyDexToAC: true,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksSpellcasting: false,
    blocksTwoHandedActions: true,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    concentrationRequirement: {
      dcFormula: "10 + @grappler.cmb + @sl",
      label: "Pinned Concentration (DC 10 + Grappler CMB + SL, no somatic spells)",
    },
    citation: CRB(568),
    rules: [
      condOption("pinned", "self:condition:pinned", "Pinned", 568),
      condOption("pinned", "self:lose-dex-to-ac", "Pinned: Denied Dex to AC & CMD", 568),
      condOption("pinned", "self:immobile", "Pinned: Immobile", 568),
      condOption("pinned", "self:bound", "Pinned: Tightly Bound", 568),
      condOption("pinned", "self:cannot-aoo", "Pinned: Cannot Make AoOs", 568),
      condOption("pinned", "self:cannot-somatic-spells", "Pinned: Cannot Cast Somatic Spells", 568),
      condPenalty("pinned", "ac", "Pinned (-4 AC & CMD)", "ac", -4, 568),
    ],
  }),

  prone: defineCondition({
    id: "prone",
    name: "Prone",
    aliases: ["knocked-down"],
    summary: "-4 melee attack rolls, -4 AC vs melee attacks, +4 AC vs ranged attacks, limited ranged weapons.",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: true,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(568),
    rules: [
      condOption("prone", "self:condition:prone", "Prone", 568),
      condOption("prone", "self:prone:limited-ranged", "Prone: Only Crossbows & Shuriken for Ranged", 568),
      condPenalty("prone", "melee-attack", "Prone (-4 Melee Attack)", "melee-attack", -4, 568),
      condPenalty("prone", "ac-vs-melee", "Prone (-4 AC vs Melee)", "ac", -4, 568, {
        predicate: ["attack:melee"],
        deferred: true,
      }),
      condBonus("prone", "ac-vs-ranged", "Prone (+4 AC vs Ranged)", "ac", 4, "untyped", 568, {
        predicate: ["attack:ranged"],
        deferred: true,
      }),
    ],
  }),

  shaken: defineCondition({
    id: "shaken",
    name: "Shaken",
    aliases: ["shaking"],
    summary: "-2 penalty on attacks, saves, skills, and ability checks; further fear escalates to Frightened.",
    track: "fear",
    trackRank: 1,
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(568),
    rules: [
      condOption("shaken", "self:condition:shaken", "Shaken", 568),
      condPenalty(
        "shaken",
        "penalties",
        "Shaken (-2 Attacks, Saves, Skills, Checks)",
        ["attack", "all-saves", "all-skills", "all-checks"],
        -2,
        568,
      ),
    ],
  }),

  sickened: defineCondition({
    id: "sickened",
    name: "Sickened",
    aliases: ["sick", "sickening"],
    summary: "-2 penalty on attacks, weapon and natural damage rolls, saves, skills, and ability checks.",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: false,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(568),
    rules: [
      condOption("sickened", "self:condition:sickened", "Sickened", 568),
      condPenalty(
        "sickened",
        "penalties",
        "Sickened (-2 Attacks, Damage, Saves, Skills, Checks)",
        ["attack", "damage", "all-saves", "all-skills", "all-checks"],
        -2,
        568,
      ),
    ],
  }),

  squeezing: defineCondition({
    id: "squeezing",
    name: "Squeezing",
    aliases: ["squeeze"],
    summary: "Moving through narrow space: -4 attack rolls, -4 AC, each square counts as 2 squares (half speed).",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 0.5,
    immobile: false,
    blocksRunOrCharge: true,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "unrestricted",
    citation: CRB(193),
    rules: [
      condOption("squeezing", "self:condition:squeezing", "Squeezing", 193),
      condOption("squeezing", "self:squeezing:half-speed", "Squeezing: Half Speed", 193),
      condPenalty("squeezing", "attack-ac", "Squeezing (-4 Attack & AC)", ["attack", "ac"], -4, 193),
    ],
  }),

  stable: defineCondition({
    id: "stable",
    name: "Stable",
    aliases: ["stabilize", "stabilized"],
    summary: "Negative HP and no longer dying, but remains unconscious, helpless, and prone.",
    track: "dying",
    trackRank: 2,
    impliedConditions: ["unconscious", "helpless", "prone"],
    denyDexToAC: true,
    effectiveDexZero: true,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksImmediateActions: true,
    blocksSpellcasting: true,
    blocksConcentration: true,
    blocksTwoHandedActions: true,
    dropsHeldItems: false,
    actionRestriction: "none",
    citation: CRB(568),
    rules: [
      condOption("stable", "self:condition:stable", "Stable", 568),
      condOption("stable", "self:lose-dex-to-ac", "Stable: Denied Dex to AC", 568),
    ],
  }),

  staggered: defineCondition({
    id: "staggered",
    name: "Staggered",
    aliases: ["stagger", "staggering"],
    summary: "May take only a single move action or standard action each round (plus free, swift, and immediate actions).",
    impliedConditions: [],
    denyDexToAC: false,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 1,
    immobile: false,
    blocksRunOrCharge: true,
    blocksAoO: false,
    blocksSpellcasting: false,
    blocksTwoHandedActions: false,
    dropsHeldItems: false,
    actionRestriction: "single-move-or-standard",
    citation: CRB(568),
    rules: [
      condOption("staggered", "self:condition:staggered", "Staggered", 568),
      condOption("staggered", "self:action:single-move-or-standard", "Staggered: Single Move or Standard Action", 568),
      condOption("staggered", "self:cannot-full-round", "Staggered: Cannot Take Full-Round Actions", 568),
    ],
  }),

  stunned: defineCondition({
    id: "stunned",
    name: "Stunned",
    aliases: ["stun", "stunning"],
    summary: "Drops everything held, cannot take actions, takes -2 penalty to AC, and loses Dexterity bonus to AC.",
    impliedConditions: [],
    denyDexToAC: true,
    effectiveDexZero: false,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksImmediateActions: true,
    blocksSpellcasting: true,
    blocksConcentration: true,
    blocksTwoHandedActions: true,
    dropsHeldItems: true,
    actionRestriction: "none",
    citation: CRB(569),
    rules: [
      condOption("stunned", "self:condition:stunned", "Stunned", 569),
      condOption("stunned", "self:lose-dex-to-ac", "Stunned: Denied Dex to AC", 569),
      condOption("stunned", "self:cannot-act", "Stunned: Cannot Take Actions", 569),
      condOption("stunned", "self:drops-held-items", "Stunned: Drops Held Items", 569),
      condPenalty("stunned", "ac", "Stunned (-2 AC)", "ac", -2, 569),
    ],
  }),

  /**
   * Fixes upstream `sleep` alias typo (`["sleeping, asleep"]` -> `["sleep", "sleeping", "asleep"]`)
   * with exact `helpless` + `prone` coupling per CRB p. 569.
   */
  unconscious: defineCondition({
    id: "unconscious",
    name: "Unconscious",
    aliases: ["sleep", "sleeping", "asleep"],
    summary: "Knocked out or asleep: automatically helpless and prone, denied Dex to AC, effective Dex 0.",
    impliedConditions: ["helpless", "prone"],
    denyDexToAC: true,
    effectiveDexZero: true,
    effectiveStrZero: false,
    speedMultiplier: 0,
    immobile: true,
    blocksRunOrCharge: true,
    blocksAoO: true,
    blocksImmediateActions: true,
    blocksSpellcasting: true,
    blocksConcentration: true,
    blocksTwoHandedActions: true,
    dropsHeldItems: true,
    actionRestriction: "none",
    citation: CRB(569),
    rules: [
      condOption("unconscious", "self:condition:unconscious", "Unconscious", 569),
      condOption("unconscious", "self:lose-dex-to-ac", "Unconscious: Denied Dex to AC", 569),
      condOption("unconscious", "self:effective-dex-zero", "Unconscious: Effective Dex 0", 569),
      condOption("unconscious", "self:cannot-act", "Unconscious: Cannot Act", 569),
    ],
  }),
});

/* -------------------------------------------------------------------------- */
/*  Alias Resolution & Track Ordering                                         */
/* -------------------------------------------------------------------------- */

const ALIAS_LOOKUP: ReadonlyMap<string, PF1ConditionId> = (() => {
  const map = new Map<string, PF1ConditionId>();
  for (const id of PF1_CONDITION_IDS) {
    const def = PF1_NEXT_CONDITIONS[id];
    map.set(id.toLowerCase(), id);
    map.set(def.name.toLowerCase(), id);
    for (const alias of def.aliases) {
      map.set(alias.trim().toLowerCase(), id);
    }
  }
  return map;
})();

const FEAR_TRACK: readonly PF1ConditionId[] = Object.freeze(["shaken", "frightened", "panicked"]);
const FATIGUE_TRACK: readonly PF1ConditionId[] = Object.freeze(["fatigued", "exhausted"]);
const DYING_TRACK: readonly PF1ConditionId[] = Object.freeze(["disabled", "stable", "dying", "dead"]);
const GRAPPLE_TRACK: readonly PF1ConditionId[] = Object.freeze(["grappled", "pinned"]);

const ACTION_RESTRICTION_SEVERITY: Readonly<Record<ActionRestrictionKind, number>> = Object.freeze({
  unrestricted: 0,
  "single-move-or-standard": 1,
  "move-only": 2,
  "mental-only": 3,
  none: 4,
});

/**
 * Resolves a canonical condition ID or legacy alias (e.g. `"blind"`, `"flatFooted"`, `"sleep"`, `"asleep"`)
 * into its canonical `PF1ConditionId`, or `null` if unknown.
 */
export function resolveConditionId(idOrAlias: string): PF1ConditionId | null {
  const key = idOrAlias.trim().toLowerCase();
  if (!key) return null;
  return ALIAS_LOOKUP.get(key) ?? null;
}

/**
 * Returns the declarative PF1e-Next Rule Elements for a single condition (canonical ID or alias).
 */
export function getConditionRules(conditionId: string): readonly PF1RuleElementSource[] {
  const canonical = resolveConditionId(conditionId);
  if (!canonical) return [];
  return PF1_NEXT_CONDITIONS[canonical].rules;
}

/* -------------------------------------------------------------------------- */
/*  Condition Escalation & Immunity Engine                                    */
/* -------------------------------------------------------------------------- */

export interface EscalateConditionOptions {
  /** Condition or trait immunities (e.g. `"fear"`, `"fatigue"`, `"paralyzed"`, `"mind-affecting"`). */
  readonly immunities?: Iterable<string>;
  /** Paladin Aura of Courage (3rd-level Su): grants immunity to fear unless suppressed. */
  readonly hasPaladinAuraOfCourage?: boolean;
  /** Antipaladin Aura of Cowardice (3rd-level Su): strips fear immunity within 10 ft. */
  readonly fearImmunitySuppressed?: boolean;
  /**
   * When false (e.g. Demoralize or Bardic Dirge of Doom), fear effects cannot escalate
   * beyond the incoming fear tier. Default: `true` (standard CRB p. 567 cumulative fear).
   */
  readonly allowFearEscalation?: boolean;
}

export interface ConditionEscalationResult {
  readonly conditions: readonly PF1ConditionId[];
  readonly applied: PF1ConditionId | null;
  readonly blockedByImmunity: boolean;
  readonly escalatedFrom: PF1ConditionId | null;
  readonly escalatedTo: PF1ConditionId | null;
  readonly reason:
    | "applied"
    | "escalated"
    | "superseded-lower-tier"
    | "already-at-higher-tier"
    | "already-active"
    | "blocked-by-immunity"
    | "unknown-condition";
}

function normalizeConditionSet(activeConditions: Iterable<string>): PF1ConditionId[] {
  const seen = new Set<PF1ConditionId>();
  for (const raw of activeConditions) {
    const resolved = resolveConditionId(raw);
    if (resolved) seen.add(resolved);
  }
  return [...seen];
}

export function hasImmunityToCondition(
  target: PF1ConditionId,
  options: EscalateConditionOptions,
  rawIncoming?: string,
): boolean {
  const immSet = new Set<string>();
  if (options.immunities) {
    for (const imm of options.immunities) {
      immSet.add(imm.trim().toLowerCase());
    }
  }
  const rawLower = typeof rawIncoming === "string" ? rawIncoming.trim().toLowerCase() : "";
  if (rawLower && immSet.has(rawLower)) {
    return true;
  }

  const def = PF1_NEXT_CONDITIONS[target];
  if (def.track === "fear") {
    if (options.fearImmunitySuppressed) {
      return false;
    }
    if (options.hasPaladinAuraOfCourage) {
      return true;
    }
    return immSet.has("fear") || immSet.has("mindaffecting") || immSet.has("mind-affecting") || immSet.has(target);
  }

  if (def.track === "fatigue") {
    return immSet.has("fatigue") || immSet.has("fatigued") || immSet.has("exhausted") || immSet.has(target);
  }

  return immSet.has(target);
}

/**
 * Checks whether a target with `immunities` is immune to an arbitrary incoming condition or
 * spell descriptor string (such as `"sleep"`, `"mind-affecting"`, `"poison"`, or `"shaken"`).
 */
export function isConditionOrTraitImmune(
  incomingId: string,
  immunities: readonly string[] | undefined,
): boolean {
  if (!immunities || immunities.length === 0) return false;
  const rawLower = String(incomingId ?? "").trim().toLowerCase();
  if (!rawLower) return false;
  const immSet = new Set(immunities.map((s) => String(s ?? "").trim().toLowerCase()).filter(Boolean));
  if (immSet.has(rawLower)) return true;
  if (rawLower === "mind-affecting" || rawLower === "mindaffecting") {
    if (immSet.has("mind-affecting") || immSet.has("mindaffecting") || immSet.has("mind affecting")) {
      return true;
    }
  }
  const resolved = resolveConditionId(rawLower);
  if (resolved) {
    return hasImmunityToCondition(resolved, { immunities }, rawLower);
  }
  return false;
}

/**
 * Applies an incoming condition to an active condition set using PF1e RAW track escalation:
 * - Fear track: `shaken` + `shaken` -> `frightened`; `frightened` + fear -> `panicked`; respects
 *   immunity and Paladin Aura of Courage (unless stripped by Antipaladin Aura of Cowardice).
 * - Fatigue track: `fatigued` + `fatigued` -> `exhausted`.
 * - Grapple track: `pinned` supersedes `grappled` (CRB p. 568 non-stacking).
 * - Dying track: replaces lower dying state (`disabled` -> `stable` -> `dying` -> `dead`).
 */
export function escalateCondition(
  activeConditions: Iterable<string>,
  incomingId: string,
  options: EscalateConditionOptions = {},
): ConditionEscalationResult {
  const current = normalizeConditionSet(activeConditions);
  const incoming = resolveConditionId(incomingId);

  if (!incoming) {
    return {
      conditions: current,
      applied: null,
      blockedByImmunity: false,
      escalatedFrom: null,
      escalatedTo: null,
      reason: "unknown-condition",
    };
  }

  if (hasImmunityToCondition(incoming, options, incomingId)) {
    return {
      conditions: current,
      applied: null,
      blockedByImmunity: true,
      escalatedFrom: null,
      escalatedTo: null,
      reason: "blocked-by-immunity",
    };
  }

  const nextSet = new Set<PF1ConditionId>(current);
  const incomingDef = PF1_NEXT_CONDITIONS[incoming];

  // 1. Fear Track (CRB p. 567): cumulative escalation shaken -> frightened -> panicked
  if (incomingDef.track === "fear") {
    let highestExistingRank = 0;
    let highestExistingId: PF1ConditionId | null = null;
    for (const id of current) {
      const rank = FEAR_TRACK.indexOf(id) + 1;
      if (rank > highestExistingRank) {
        highestExistingRank = rank;
        highestExistingId = id;
      }
    }
    const incomingRank = FEAR_TRACK.indexOf(incoming) + 1;

    if (highestExistingRank === 0) {
      nextSet.add(incoming);
      return {
        conditions: [...nextSet],
        applied: incoming,
        blockedByImmunity: false,
        escalatedFrom: null,
        escalatedTo: null,
        reason: "applied",
      };
    }

    const allowEscalation = options.allowFearEscalation !== false;
    const targetRank = allowEscalation
      ? Math.min(FEAR_TRACK.length, highestExistingRank + incomingRank)
      : Math.max(highestExistingRank, incomingRank);
    const targetId = FEAR_TRACK[targetRank - 1]!;

    for (const fearId of FEAR_TRACK) {
      nextSet.delete(fearId);
    }
    nextSet.add(targetId);

    if (targetRank > highestExistingRank) {
      return {
        conditions: [...nextSet],
        applied: targetId,
        blockedByImmunity: false,
        escalatedFrom: highestExistingId,
        escalatedTo: targetId,
        reason: "escalated",
      };
    }

    return {
      conditions: [...nextSet],
      applied: targetId,
      blockedByImmunity: false,
      escalatedFrom: null,
      escalatedTo: null,
      reason: highestExistingRank > incomingRank ? "already-at-higher-tier" : "already-active",
    };
  }

  // 2. Fatigue Track (CRB p. 567): fatigued + fatigued -> exhausted
  if (incomingDef.track === "fatigue") {
    const hasFatigued = nextSet.has("fatigued");
    const hasExhausted = nextSet.has("exhausted");

    if (hasExhausted) {
      nextSet.delete("fatigued");
      return {
        conditions: [...nextSet],
        applied: "exhausted",
        blockedByImmunity: false,
        escalatedFrom: null,
        escalatedTo: null,
        reason: incoming === "fatigued" ? "already-at-higher-tier" : "already-active",
      };
    }

    if (hasFatigued) {
      nextSet.delete("fatigued");
      nextSet.add("exhausted");
      return {
        conditions: [...nextSet],
        applied: "exhausted",
        blockedByImmunity: false,
        escalatedFrom: "fatigued",
        escalatedTo: "exhausted",
        reason: "escalated",
      };
    }

    nextSet.add(incoming);
    return {
      conditions: [...nextSet],
      applied: incoming,
      blockedByImmunity: false,
      escalatedFrom: null,
      escalatedTo: null,
      reason: "applied",
    };
  }

  // 3. Grapple Track (CRB p. 568): pinned supersedes grappled (never stack)
  if (incomingDef.track === "grapple") {
    if (incoming === "pinned") {
      const hadGrappled = nextSet.delete("grappled");
      nextSet.add("pinned");
      return {
        conditions: [...nextSet],
        applied: "pinned",
        blockedByImmunity: false,
        escalatedFrom: hadGrappled ? "grappled" : null,
        escalatedTo: hadGrappled ? "pinned" : null,
        reason: hadGrappled ? "superseded-lower-tier" : "applied",
      };
    }
    if (nextSet.has("pinned")) {
      return {
        conditions: [...nextSet],
        applied: "pinned",
        blockedByImmunity: false,
        escalatedFrom: null,
        escalatedTo: null,
        reason: "already-at-higher-tier",
      };
    }
    const alreadyHad = nextSet.has("grappled");
    nextSet.add("grappled");
    return {
      conditions: [...nextSet],
      applied: "grappled",
      blockedByImmunity: false,
      escalatedFrom: null,
      escalatedTo: null,
      reason: alreadyHad ? "already-active" : "applied",
    };
  }

  // 4. Dying Track: disabled (1) -> stable (2) -> dying (3) -> dead (4)
  if (incomingDef.track === "dying") {
    if (nextSet.has("dead") && incoming !== "dead") {
      return {
        conditions: [...nextSet],
        applied: "dead",
        blockedByImmunity: false,
        escalatedFrom: null,
        escalatedTo: null,
        reason: "already-at-higher-tier",
      };
    }
    let previous: PF1ConditionId | null = null;
    for (const dyingId of DYING_TRACK) {
      if (nextSet.has(dyingId)) {
        previous = dyingId;
        nextSet.delete(dyingId);
      }
    }
    nextSet.add(incoming);
    return {
      conditions: [...nextSet],
      applied: incoming,
      blockedByImmunity: false,
      escalatedFrom: previous && previous !== incoming ? previous : null,
      escalatedTo: previous && previous !== incoming ? incoming : null,
      reason: previous === incoming ? "already-active" : (previous ? "superseded-lower-tier" : "applied"),
    };
  }

  // 5. Standalone condition
  const alreadyPresent = nextSet.has(incoming);
  nextSet.add(incoming);
  return {
    conditions: [...nextSet],
    applied: incoming,
    blockedByImmunity: false,
    escalatedFrom: null,
    escalatedTo: null,
    reason: alreadyPresent ? "already-active" : "applied",
  };
}

/* -------------------------------------------------------------------------- */
/*  Active Condition Compiler (Pipeline-Ready Output)                         */
/* -------------------------------------------------------------------------- */

export interface CompiledConditionState {
  /** Normalized explicit active conditions (deduplicated across non-stacking tracks). */
  readonly canonicalConditions: readonly PF1ConditionId[];
  /** Effective conditions including RAW coupled conditions (e.g. unconscious -> helpless + prone). */
  readonly effectiveConditions: readonly PF1ConditionId[];
  /** All declarative Rule Elements ready to feed into ActorPreparationPipeline. */
  readonly rules: readonly PF1RuleElementSource[];
  /** Active condition roll options (e.g. `self:condition:pinned`, `self:lose-dex-to-ac`). */
  readonly rollOptions: ReadonlySet<string>;
  readonly denyDexToAC: boolean;
  /** True ONLY for helpless/paralyzed/petrified/unconscious/dying/stable/dead — NEVER for pinned! */
  readonly effectiveDexZero: boolean;
  readonly effectiveStrZero: boolean;
  readonly hasNoStrScore: boolean;
  readonly speedMultiplier: number;
  readonly immobile: boolean;
  readonly blocksRunOrCharge: boolean;
  readonly blocksAoO: boolean;
  readonly blocksImmediateActions: boolean;
  readonly blocksSpellcasting: boolean;
  readonly blocksConcentration: boolean;
  readonly blocksTwoHandedActions: boolean;
  readonly dropsHeldItems: boolean;
  readonly actionRestriction: ActionRestrictionKind;
  readonly concealmentMissChance: number;
  readonly concealmentGranted: number;
  readonly verbalSpellFailureChance: number;
  readonly concentrationRequirements: readonly {
    readonly conditionId: PF1ConditionId;
    readonly dcFormula: string;
    readonly label: string;
  }[];
}

function collapseExclusiveTrack(
  set: Set<PF1ConditionId>,
  track: readonly PF1ConditionId[],
): void {
  let highestIdx = -1;
  for (let i = 0; i < track.length; i += 1) {
    if (set.has(track[i]!)) {
      highestIdx = i;
    }
  }
  if (highestIdx < 0) return;
  for (let i = 0; i < track.length; i += 1) {
    if (i !== highestIdx) {
      set.delete(track[i]!);
    }
  }
}

/**
 * Compiles an iterable of active condition IDs (or aliases) into a deduplicated,
 * pipeline-ready set of Rule Elements and aggregate mechanical state flags.
 */
export function compileActiveConditionRules(
  activeConditions: Iterable<string>,
): CompiledConditionState {
  const explicitSet = new Set<PF1ConditionId>();
  for (const raw of activeConditions) {
    const resolved = resolveConditionId(raw);
    if (resolved) explicitSet.add(resolved);
  }

  // Enforce non-stacking track hierarchies even if caller passed raw overlapping conditions
  collapseExclusiveTrack(explicitSet, FEAR_TRACK);
  collapseExclusiveTrack(explicitSet, FATIGUE_TRACK);
  collapseExclusiveTrack(explicitSet, GRAPPLE_TRACK);
  collapseExclusiveTrack(explicitSet, DYING_TRACK);

  const canonicalConditions = [...explicitSet];

  // Expand implied/coupled conditions transitively (e.g. dying -> unconscious -> helpless + prone)
  const effectiveSet = new Set<PF1ConditionId>(explicitSet);
  const queue: PF1ConditionId[] = [...explicitSet];
  while (queue.length > 0) {
    const id = queue.shift()!;
    const def = PF1_NEXT_CONDITIONS[id];
    for (const implied of def.impliedConditions) {
      if (!effectiveSet.has(implied)) {
        effectiveSet.add(implied);
        queue.push(implied);
      }
    }
  }

  const effectiveConditions = [...effectiveSet];
  const rules: PF1RuleElementSource[] = [];
  const seenRuleIds = new Set<string>();
  const rollOptions = new Set<string>();

  let denyDexToAC = false;
  let effectiveDexZero = false;
  let effectiveStrZero = false;
  let hasNoStrScore = false;
  let speedMultiplier = 1;
  let immobile = false;
  let blocksRunOrCharge = false;
  let blocksAoO = false;
  let blocksImmediateActions = false;
  let blocksSpellcasting = false;
  let blocksConcentration = false;
  let blocksTwoHandedActions = false;
  let dropsHeldItems = false;
  let actionRestriction: ActionRestrictionKind = "unrestricted";
  let concealmentMissChance = 0;
  let concealmentGranted = 0;
  let verbalSpellFailureChance = 0;
  const concentrationRequirements: Array<{
    readonly conditionId: PF1ConditionId;
    readonly dcFormula: string;
    readonly label: string;
  }> = [];

  for (const id of effectiveConditions) {
    const def = PF1_NEXT_CONDITIONS[id];
    rollOptions.add(`self:condition:${id}`);

    if (def.denyDexToAC) denyDexToAC = true;
    if (def.effectiveDexZero) effectiveDexZero = true;
    if (def.effectiveStrZero) effectiveStrZero = true;
    if (def.hasNoStrScore) hasNoStrScore = true;
    if (def.speedMultiplier < speedMultiplier) speedMultiplier = def.speedMultiplier;
    if (def.immobile) immobile = true;
    if (def.blocksRunOrCharge) blocksRunOrCharge = true;
    if (def.blocksAoO) blocksAoO = true;
    if (def.blocksImmediateActions) blocksImmediateActions = true;
    if (def.blocksSpellcasting) blocksSpellcasting = true;
    if (def.blocksConcentration) blocksConcentration = true;
    if (def.blocksTwoHandedActions) blocksTwoHandedActions = true;
    if (def.dropsHeldItems) dropsHeldItems = true;
    if (ACTION_RESTRICTION_SEVERITY[def.actionRestriction] > ACTION_RESTRICTION_SEVERITY[actionRestriction]) {
      actionRestriction = def.actionRestriction;
    }
    if (def.concealmentMissChance && def.concealmentMissChance > concealmentMissChance) {
      concealmentMissChance = def.concealmentMissChance;
    }
    if (def.concealmentGranted && def.concealmentGranted > concealmentGranted) {
      concealmentGranted = def.concealmentGranted;
    }
    if (def.verbalSpellFailureChance && def.verbalSpellFailureChance > verbalSpellFailureChance) {
      verbalSpellFailureChance = def.verbalSpellFailureChance;
    }
    if (def.concentrationRequirement) {
      concentrationRequirements.push({
        conditionId: id,
        dcFormula: def.concentrationRequirement.dcFormula,
        label: def.concentrationRequirement.label,
      });
    }

    for (const rule of def.rules) {
      if (rule.key === "RollOption") {
        rollOptions.add(rule.option);
      }
      const dedupeKey = rule.id ?? `${id}:${rule.key}:${rule.label ?? ""}`;
      if (!seenRuleIds.has(dedupeKey)) {
        seenRuleIds.add(dedupeKey);
        rules.push(rule);
      }
    }
  }

  return Object.freeze({
    canonicalConditions: Object.freeze(canonicalConditions),
    effectiveConditions: Object.freeze(effectiveConditions),
    rules: Object.freeze(rules),
    rollOptions,
    denyDexToAC,
    effectiveDexZero,
    effectiveStrZero,
    hasNoStrScore,
    speedMultiplier,
    immobile,
    blocksRunOrCharge,
    blocksAoO,
    blocksImmediateActions,
    blocksSpellcasting,
    blocksConcentration,
    blocksTwoHandedActions,
    dropsHeldItems,
    actionRestriction,
    concealmentMissChance,
    concealmentGranted,
    verbalSpellFailureChance,
    concentrationRequirements: Object.freeze(concentrationRequirements),
  });
}

export type CombatActionCategory =
  | "move"
  | "standard"
  | "full"
  | "swift"
  | "charge"
  | "spell-standard"
  | "spell-full"
  | "spell-swift";

export interface ActionConditionRestrictionResult {
  readonly allowed: boolean;
  readonly reason: "ok" | "nauseated-move-only" | "staggered-no-full-round" | "incapacitated";
  readonly message: string | null;
  /** True when Staggered permits a CRB p. 198 restricted standard-action Charge (half movement up to speed). */
  readonly restrictedChargeHalfMove: boolean;
}

/**
 * Evaluates PF1e RAW action-economy restrictions from active conditions (Master Spec v2.5 L2.5;
 * CegarHardening.lean:388-419):
 * - `nauseated` (`self:action:move-only`): blocks ALL attacks, ALL spells, ALL full-round actions,
 *   and ALL swift actions (permits 1 move action only).
 * - `staggered` (`self:cannot-full-round`): permits 1 move OR 1 standard action (including restricted
 *   standard-action Charge at half movement up to speed, CRB p. 198), and blocks ALL full-round
 *   actions (`"full"`, `"spell-full"`).
 */
export function evaluateActionConditionRestrictions(
  rawConditions: Iterable<string> | null | undefined,
  action: CombatActionCategory,
): ActionConditionRestrictionResult {
  const compiled = compileActiveConditionRules(rawConditions ? Array.from(rawConditions) : []);

  if (compiled.actionRestriction === "none") {
    return Object.freeze({
      allowed: false,
      reason: "incapacitated",
      message: "Incapacitated: cannot take actions.",
      restrictedChargeHalfMove: false,
    });
  }

  if (compiled.rollOptions.has("self:action:move-only") || compiled.actionRestriction === "move-only") {
    if (action === "move") {
      return Object.freeze({
        allowed: true,
        reason: "ok",
        message: null,
        restrictedChargeHalfMove: false,
      });
    }
    return Object.freeze({
      allowed: false,
      reason: "nauseated-move-only",
      message: "Nauseated: may only take a single move action (cannot attack, cast spells, or take swift/full-round actions).",
      restrictedChargeHalfMove: false,
    });
  }

  if (compiled.rollOptions.has("self:cannot-full-round") || compiled.actionRestriction === "single-move-or-standard") {
    if (action === "full" || action === "spell-full") {
      return Object.freeze({
        allowed: false,
        reason: "staggered-no-full-round",
        message: "Staggered: may only take a single move or standard action (cannot take full-round actions).",
        restrictedChargeHalfMove: false,
      });
    }
    if (action === "charge") {
      return Object.freeze({
        allowed: true,
        reason: "ok",
        message: "Staggered: restricted standard-action Charge permitted (up to your speed only; CRB p. 198).",
        restrictedChargeHalfMove: true,
      });
    }
  }

  return Object.freeze({
    allowed: true,
    reason: "ok",
    message: null,
    restrictedChargeHalfMove: false,
  });
}

export interface NonlethalThresholdEvaluation {
  readonly threshold: "none" | "staggered" | "unconscious";
  readonly conditionToApply: "staggered" | "unconscious" | null;
}

/**
 * Evaluates PF1e CRB p. 191 nonlethal damage thresholds:
 * - When `nonlethal === currentHp` (and both `> 0`): creature becomes **Staggered**.
 * - When `nonlethal > currentHp` (and `currentHp > 0`): creature falls **Unconscious**.
 */
export function evaluateNonlethalThresholds(
  currentHp: number,
  nonlethal: number,
): NonlethalThresholdEvaluation {
  const hp = Number.isFinite(currentHp) ? Math.trunc(currentHp) : 0;
  const nld = Number.isFinite(nonlethal) ? Math.max(0, Math.trunc(nonlethal)) : 0;
  if (nld > 0 && hp > 0) {
    if (nld > hp) {
      return Object.freeze({ threshold: "unconscious", conditionToApply: "unconscious" });
    }
    if (nld === hp) {
      return Object.freeze({ threshold: "staggered", conditionToApply: "staggered" });
    }
  }
  return Object.freeze({ threshold: "none", conditionToApply: null });
}

/**
 * Merges overlapping HP Bleed effects per PF1e CRB p. 565:
 * HP bleed effects do NOT stack — only the highest bleed value applies (`max`).
 */
export function mergeBleedAmounts(existingBleed: number, incomingBleed: number): number {
  const prev = Number.isFinite(existingBleed) ? Math.max(0, Math.floor(existingBleed)) : 0;
  const next = Number.isFinite(incomingBleed) ? Math.max(0, Math.floor(incomingBleed)) : 0;
  return Math.max(prev, next);
}
