/**
 * PF1e-Next Core Mechanics Rule Element Template Registry (Phase 2-2).
 *
 * Pure TypeScript — zero Foundry VTT globals, zero DOM dependencies.
 * Provides 65 validated, reusable, parametric PF1e Rule Element templates covering
 * all Tier-B combat stances, feat taxes, class modes, reactions, scaling pools,
 * core buffs/defenses, and the full metamagic suite.
 *
 * Every emitted Rule Element passes `validateRuleElement()` and executes cleanly
 * through the 5-stage acyclic `PF1eActorPreparationPipeline`.
 *
 * Provenance: original_book_verified: false (derived from pf1-core v11.11,
 * pf1-content v11.4.0, dataset/pf1_ir_v1/, and formal/PF1e/).
 */

import {
  SpecificityTier,
  createRuleCitation,
  type ActionTriggerRule,
  type AuraRule,
  type ChoiceSetRule,
  type DamageDiceRule,
  type FlatModifierRule,
  type MetamagicModifierRule,
  type PF1RuleElementSource,
  type PredicateStatement,
  type ResistanceDRRule,
  type RollOptionRule,
  type RuleCitation,
  type RulesetScope,
  type SaveKey,
  type SpellEffectLinkRule,
} from "../../engine/types";

export type CoreTemplateCategory =
  | "combat-stance"
  | "feat"
  | "class-mode"
  | "reaction"
  | "scaling-pool"
  | "core-buff"
  | "metamagic";

export type EnergyDamageType = "acid" | "cold" | "electricity" | "fire" | "sonic";

export type JudgmentMode =
  | "destruction"
  | "healing"
  | "justice"
  | "piercing"
  | "protection"
  | "purity"
  | "resiliency"
  | "resistance"
  | "smiting";

export interface CoreTemplateParams {
  readonly sourceTag?: string;
  readonly label?: string;
  readonly casterLevel?: number;
  readonly classLevel?: number;
  readonly bab?: number;
  readonly tier?: "base" | "improved" | "greater";
  readonly toggleable?: boolean;
  readonly defaultActive?: boolean;
  readonly rulesetScope?: RulesetScope;
  readonly weaponTag?: string;
  readonly weaponGroup?: string;
  readonly energyType?: EnergyDamageType;
  readonly saveType?: SaveKey;
  readonly baneCreatureType?: string;
  readonly favoredEnemyType?: string;
  readonly favoredEnemyBonus?: number;
  readonly weaponTrainingBonus?: number;
  readonly inspireCourageBonus?: number;
  readonly studiedTargetBonus?: number;
  readonly judgmentMode?: JudgmentMode;
  readonly alignment?: string;
  readonly hasGlovesOfDueling?: boolean;
  readonly rageVariant?: "base" | "greater" | "mighty";
  readonly acrobaticsRanks?: number;
  readonly sneakAttackDice?: number;
  readonly bombDice?: number;
  readonly channelDice?: number;
  readonly channelMode?: "positive" | "negative";
  readonly burn?: number;
  readonly blastKind?: "physical" | "energy";
  readonly blastDamageType?: string;
  readonly layOnHandsDice?: number;
  readonly heightenIncrease?: number;
  readonly reachSteps?: 1 | 2 | 3;
  readonly selectiveTargets?: number;
  readonly enhancementBonus?: number;
  readonly flurryStyle?: "unchained" | "chained";
}

export const CORE_TEMPLATE_IDS = [
  // Combat Stances & Feat Taxes (20)
  "power-attack",
  "deadly-aim",
  "piranha-strike",
  "risky-strike",
  "defensive-stance",
  "fighting-defensively",
  "combat-expertise",
  "furious-focus",
  "point-blank-shot",
  "rapid-shot",
  "manyshot",
  "two-weapon-fighting",
  "clustered-shots",
  "vital-strike",
  "arcane-strike",
  "weapon-focus",
  "weapon-specialization",
  "dodge",
  "iron-will-great-fortitude-lightning-reflexes",
  "dwarven-hardy",
  // Class Modes & Reactions (15)
  "smite-evil",
  "smite-good",
  "rage-chained",
  "rage-unchained",
  "bloodrage",
  "inspire-courage",
  "studied-target",
  "favored-enemy",
  "inquisitor-bane",
  "inquisitor-judgment",
  "cavalier-challenge",
  "weapon-training",
  "spell-combat",
  "flurry-of-blows",
  "opportune-parry-riposte",
  // Scaling Dice & Resource Pools (5)
  "sneak-attack",
  "alchemist-bombs",
  "channel-energy",
  "kinetic-blast",
  "lay-on-hands",
  // Core Buffs & Defenses (12)
  "haste",
  "barkskin",
  "stoneskin",
  "heroism",
  "bless",
  "prayer",
  "good-hope",
  "divine-favor",
  "shield-of-faith",
  "mage-armor",
  "greater-magic-weapon",
  "protection-from-energy",
  // Full Metamagic Suite (13)
  "metamagic-empower",
  "metamagic-maximize",
  "metamagic-quicken",
  "metamagic-extend",
  "metamagic-persistent",
  "metamagic-dazing",
  "metamagic-rime",
  "metamagic-solid-shadows",
  "metamagic-fleeting",
  "metamagic-conceal",
  "metamagic-heighten",
  "metamagic-selective",
  "metamagic-reach",
] as const;

export type CoreTemplateId = (typeof CORE_TEMPLATE_IDS)[number];

export interface CoreRuleTemplateDefinition {
  readonly id: CoreTemplateId;
  readonly name: string;
  readonly category: CoreTemplateCategory;
  readonly summary: string;
  readonly rulesetScope: RulesetScope;
  readonly citation: RuleCitation;
  readonly fixesAuditIds?: readonly string[];
  readonly build: (params?: CoreTemplateParams) => PF1RuleElementSource[];
}

/* -------------------------------------------------------------------------- */
/*  Internal Helpers                                                          */
/* -------------------------------------------------------------------------- */

function clFormula(params?: CoreTemplateParams): string {
  if (params?.casterLevel !== undefined && Number.isFinite(params.casterLevel)) {
    return String(Math.max(1, Math.trunc(params.casterLevel)));
  }
  return "max(1, @details.level.value)";
}

function classLevelExpr(classTag: string, params?: CoreTemplateParams): string {
  if (params?.classLevel !== undefined && Number.isFinite(params.classLevel)) {
    return String(Math.max(0, Math.trunc(params.classLevel)));
  }
  return `@classes.${classTag}.level`;
}

function powerStepExpr(params?: CoreTemplateParams): string {
  if (params?.bab !== undefined && Number.isFinite(params.bab)) {
    const bab = Math.max(0, Math.trunc(params.bab));
    return String(bab >= 1 ? 1 + Math.floor(bab / 4) : 0);
  }
  return "1 + floor(@attributes.bab.total / 4)";
}

function optionalWeaponPredicates(params?: CoreTemplateParams): PredicateStatement[] {
  const preds: PredicateStatement[] = [];
  if (params?.weaponTag) {
    preds.push(`item:weapon:${params.weaponTag}`);
  } else if (params?.weaponGroup) {
    preds.push(`item:weapon-group:${params.weaponGroup}`);
  }
  return preds;
}

function buffPredicate(toggleOption: string, params?: CoreTemplateParams): PredicateStatement[] {
  return params?.toggleable ? [toggleOption] : [];
}

function maybeBuffToggle(
  toggleOption: string,
  label: string,
  citation: RuleCitation,
  params?: CoreTemplateParams,
): RollOptionRule[] {
  if (!params?.toggleable) return [];
  return [
    {
      key: "RollOption",
      id: `${toggleOption}-toggle`,
      label,
      domain: "all",
      option: toggleOption,
      toggleable: true,
      defaultValue: params.defaultActive ?? false,
      placement: "combat-dock",
      actionCost: "passive",
      citation,
    },
  ];
}

function buildRageTemplate(
  config: {
    readonly id: "rage-chained" | "bloodrage";
    readonly name: string;
    readonly option: string;
    readonly endedOption: string;
    readonly poolTag: string;
    readonly sourcePrefix: string;
    readonly citation: RuleCitation;
  },
  params?: CoreTemplateParams,
): PF1RuleElementSource[] {
  const variant = params?.rageVariant ?? "base";
  const strConBonus = variant === "mighty" ? 8 : variant === "greater" ? 6 : 4;
  const willBonus = variant === "mighty" ? 4 : variant === "greater" ? 3 : 2;
  const sourceBase = params?.sourceTag ?? config.sourcePrefix;
  const label = params?.label ?? config.name;
  const scope = params?.rulesetScope ?? "always";

  const opposingRageOption =
    config.option === "self:mode:rage"
      ? ["self:mode:bloodrage"]
      : config.option === "self:mode:bloodrage"
        ? ["self:mode:rage"]
        : [];
  const toggle: RollOptionRule = {
    key: "RollOption",
    id: `${config.id}-toggle`,
    label,
    sourceTag: sourceBase,
    domain: "all",
    option: config.option,
    toggleable: true,
    defaultValue: params?.defaultActive ?? false,
    placement: "combat-dock",
    actionCost: "free",
    mutuallyExclusiveWith: ["self:mode:combat-expertise", "self:mode:defensive-stance", ...opposingRageOption],
    resourceCost: { poolTag: config.poolTag, amount: 1, per: "round" },
    rulesetScope: scope,
    citation: config.citation,
  };

  const strConMod: FlatModifierRule = {
    key: "FlatModifier",
    id: `${config.id}-str-con`,
    label: `${label} (Str/Con)`,
    sourceTag: `${sourceBase}:abilities`,
    selector: ["str", "con"],
    value: strConBonus,
    bonusType: "morale",
    predicate: [config.option],
    rulesetScope: scope,
    citation: config.citation,
  };

  const willMod: FlatModifierRule = {
    key: "FlatModifier",
    id: `${config.id}-will`,
    label: `${label} (Will)`,
    sourceTag: `${sourceBase}:will`,
    selector: "will",
    value: willBonus,
    bonusType: "morale",
    predicate: [config.option],
    rulesetScope: scope,
    citation: config.citation,
  };

  const acPen: FlatModifierRule = {
    key: "FlatModifier",
    id: `${config.id}-ac`,
    label: `${label} (AC Penalty)`,
    sourceTag: `${sourceBase}:ac-penalty`,
    selector: "ac",
    value: -2,
    bonusType: "penalty",
    predicate: [config.option],
    rulesetScope: scope,
    citation: config.citation,
  };

  const fatigueTrigger: ActionTriggerRule = {
    key: "ActionTrigger",
    id: `${config.id}-post-fatigue`,
    label: `${label} (Post-Rage Fatigue)`,
    sourceTag: `${sourceBase}:fatigue`,
    event: "on-turn-end",
    actionCost: "none",
    predicate: [config.endedOption, { not: "self:feature:tireless_rage" }],
    outcome: {
      kind: "apply-condition",
      conditionId: "fatigued",
      duration: "2 * rounds-raged",
    },
    rulesetScope: scope,
    citation: config.citation,
  };

  return [toggle, strConMod, willMod, acPen, fatigueTrigger];
}

/* -------------------------------------------------------------------------- */
/*  Canonical 65-Template Registry                                            */
/* -------------------------------------------------------------------------- */

const CITE_CRB = (page?: number) => createRuleCitation("Pathfinder RPG Core Rulebook", page ? { page } : undefined);
const CITE_APG = (page?: number) => createRuleCitation("Advanced Player's Guide", page ? { page } : undefined);
const CITE_UM = (page?: number) => createRuleCitation("Ultimate Magic", page ? { page } : undefined);
const CITE_UC = (page?: number) => createRuleCitation("Ultimate Combat", page ? { page } : undefined);
const CITE_ACG = (page?: number) => createRuleCitation("Advanced Class Guide", page ? { page } : undefined);
const CITE_OA = (page?: number) => createRuleCitation("Occult Adventures", page ? { page } : undefined);
const CITE_UI = (page?: number) => createRuleCitation("Ultimate Intrigue", page ? { page } : undefined);
const CITE_UNCHAINED = (page?: number) => createRuleCitation("Pathfinder Unchained", page ? { page } : undefined);
const CITE_EITR = (page?: number) =>
  createRuleCitation("The Elephant in the Room: Feat Taxes in Pathfinder (2021, v2.2)", page ? { page } : undefined);

const TEMPLATE_ENTRIES: readonly CoreRuleTemplateDefinition[] = [
  /* ======================================================================== */
  /*  GROUP 1: Combat Stances & Feat Taxes (20 Templates)                     */
  /* ======================================================================== */

  // 1. Power Attack (Paizo 1PP)
  {
    id: "power-attack",
    name: "Power Attack",
    category: "combat-stance",
    summary: "Trade melee attack/CMB for scaling melee damage (1x off-hand, 2x 1H, 3x 2H; excludes touch & light weapons).",
    rulesetScope: "paizo_1pp",
    citation: CITE_CRB(131),
    build: (params) => {
      const scope = params?.rulesetScope ?? "paizo_1pp";
      const src = params?.sourceTag ?? "stance:power-attack";
      const label = params?.label ?? "Power Attack";
      const step = powerStepExpr(params);
      const cite = CITE_CRB(131);

      return [
        {
          key: "RollOption",
          id: "power-attack-toggle",
          label,
          sourceTag: src,
          domain: "melee-attack",
          option: "self:mode:power-attack",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          mutuallyExclusiveWith: ["self:mode:piranha-strike", "self:mode:risky-strike"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "power-attack-penalty",
          label: `${label} (Attack Penalty)`,
          sourceTag: `${src}:atk`,
          selector: ["melee-attack", "cmb"],
          value: `-(${step})`,
          bonusType: "penalty",
          predicate: ["self:mode:power-attack", { gte: ["actor:bab", 1] }, { not: "attack:touch" }],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "power-attack-dmg-1h",
          label: `${label} (1H / Light / Primary Damage)`,
          sourceTag: `${src}:dmg`,
          selector: "melee-damage",
          value: `(${step}) * 2`,
          bonusType: "untyped",
          predicate: [
            "self:mode:power-attack",
            { gte: ["actor:bab", 1] },
            { not: "item:held:2h" },
            { not: "item:offhand" },
            { not: "item:natural:primary-1.5x" },
            { not: "item:natural:secondary" },
            { not: "attack:touch" },
          ],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "power-attack-dmg-2h",
          label: `${label} (2H / 1.5x Natural Damage)`,
          sourceTag: `${src}:dmg`,
          selector: "melee-damage",
          value: `(${step}) * 3`,
          bonusType: "untyped",
          predicate: [
            "self:mode:power-attack",
            { gte: ["actor:bab", 1] },
            { or: ["item:held:2h", "item:natural:primary-1.5x"] },
            { not: "attack:touch" },
          ],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "power-attack-dmg-offhand",
          label: `${label} (Off-Hand / Secondary Damage)`,
          sourceTag: `${src}:dmg`,
          selector: "melee-damage",
          value: step,
          bonusType: "untyped",
          predicate: [
            "self:mode:power-attack",
            { gte: ["actor:bab", 1] },
            { or: ["item:offhand", "item:natural:secondary"] },
            { not: "attack:touch" },
          ],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 2. Deadly Aim (Paizo 1PP)
  {
    id: "deadly-aim",
    name: "Deadly Aim",
    category: "combat-stance",
    summary: "Trade ranged attack for scaling ranged damage (+2 per step; strictly excludes touch attacks/rays).",
    rulesetScope: "paizo_1pp",
    citation: CITE_CRB(121),
    build: (params) => {
      const scope = params?.rulesetScope ?? "paizo_1pp";
      const src = params?.sourceTag ?? "stance:deadly-aim";
      const label = params?.label ?? "Deadly Aim";
      const step = powerStepExpr(params);
      const cite = CITE_CRB(121);

      return [
        {
          key: "RollOption",
          id: "deadly-aim-toggle",
          label,
          sourceTag: src,
          domain: "ranged-attack",
          option: "self:mode:deadly-aim",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          mutuallyExclusiveWith: ["self:mode:risky-strike"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "deadly-aim-penalty",
          label: `${label} (Ranged Attack Penalty)`,
          sourceTag: `${src}:atk`,
          selector: "ranged-attack",
          value: `-(${step})`,
          bonusType: "penalty",
          predicate: [
            "self:mode:deadly-aim",
            { gte: ["actor:bab", 1] },
            { not: "item:splash" },
            { or: [{ not: "attack:touch" }, "attack:firearm-touch"] },
          ],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "deadly-aim-damage",
          label: `${label} (Ranged Damage)`,
          sourceTag: `${src}:dmg`,
          selector: "ranged-damage",
          value: `(${step}) * 2`,
          bonusType: "untyped",
          predicate: [
            "self:mode:deadly-aim",
            { gte: ["actor:bab", 1] },
            { not: "item:splash" },
            { or: [{ not: "attack:touch" }, "attack:firearm-touch"] },
          ],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 3. Piranha Strike (Paizo 1PP)
  {
    id: "piranha-strike",
    name: "Piranha Strike",
    category: "combat-stance",
    summary: "Light/finesse melee attack-for-damage trade (+2 primary, +1 off-hand per step; mutually exclusive with Power Attack).",
    rulesetScope: "paizo_1pp",
    citation: createRuleCitation("Pathfinder Companion: Sargava, the Lost Colony", { page: 25 }),
    build: (params) => {
      const scope = params?.rulesetScope ?? "paizo_1pp";
      const src = params?.sourceTag ?? "stance:piranha-strike";
      const label = params?.label ?? "Piranha Strike";
      const step = powerStepExpr(params);
      const cite = createRuleCitation("Pathfinder Companion: Sargava, the Lost Colony", { page: 25 });

      return [
        {
          key: "RollOption",
          id: "piranha-strike-toggle",
          label,
          sourceTag: src,
          domain: "melee-attack",
          option: "self:mode:piranha-strike",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          mutuallyExclusiveWith: ["self:mode:power-attack", "self:mode:risky-strike"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "piranha-strike-penalty",
          label: `${label} (Attack Penalty)`,
          sourceTag: `${src}:atk`,
          selector: "melee-attack",
          value: `-(${step})`,
          bonusType: "penalty",
          predicate: [
            "self:mode:piranha-strike",
            { gte: ["actor:bab", 1] },
            { or: ["item:light", "attack:unarmed", "attack:natural"] },
            { not: "attack:touch" },
          ],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "piranha-strike-damage-primary",
          label: `${label} (Primary Light/Natural Damage)`,
          sourceTag: `${src}:dmg`,
          selector: "melee-damage",
          value: `(${step}) * 2`,
          bonusType: "untyped",
          predicate: [
            "self:mode:piranha-strike",
            { gte: ["actor:bab", 1] },
            { or: ["item:light", "attack:unarmed", "attack:natural"] },
            { not: "item:offhand" },
            { not: "item:natural:secondary" },
            { not: "attack:touch" },
          ],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "piranha-strike-damage-offhand",
          label: `${label} (Off-Hand / Secondary Damage)`,
          sourceTag: `${src}:dmg`,
          selector: "melee-damage",
          value: step,
          bonusType: "untyped",
          predicate: [
            "self:mode:piranha-strike",
            { gte: ["actor:bab", 1] },
            { or: ["item:light", "attack:unarmed", "attack:natural"] },
            { or: ["item:offhand", "item:natural:secondary"] },
            { not: "attack:touch" },
          ],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 4. Risky Strike (EitR 2021 universal BAB +1 combat option)
  {
    id: "risky-strike",
    name: "Risky Strike",
    category: "combat-stance",
    summary: "EitR 2021 universal BAB +1 combat option replacing Power Attack, Deadly Aim, and Piranha Strike (includes light/finesse & ranged weapons).",
    rulesetScope: "eitr_2021",
    citation: CITE_EITR(33),
    build: (params) => {
      const scope = params?.rulesetScope ?? "eitr_2021";
      const src = params?.sourceTag ?? "stance:risky-strike";
      const label = params?.label ?? "Risky Strike";
      const step = powerStepExpr(params);
      const cite = CITE_EITR(33);

      return [
        {
          key: "RollOption",
          id: "risky-strike-toggle",
          label,
          sourceTag: src,
          domain: "attack",
          option: "self:mode:risky-strike",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          predicate: [{ gte: ["actor:bab", 1] }],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "risky-strike-penalty",
          label: `${label} (Attack/CMB Penalty)`,
          sourceTag: `${src}:atk`,
          selector: ["attack", "cmb"],
          value: `-(${step})`,
          bonusType: "penalty",
          predicate: [
            "self:mode:risky-strike",
            { gte: ["actor:bab", 1] },
            { not: "item:splash" },
            { or: [{ not: "attack:touch" }, "attack:firearm-touch"] },
          ],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "risky-strike-dmg-standard",
          label: `${label} (1H/Light/Ranged Damage)`,
          sourceTag: `${src}:dmg`,
          selector: ["melee-damage", "ranged-damage"],
          value: `(${step}) * 2`,
          bonusType: "untyped",
          predicate: [
            "self:mode:risky-strike",
            { gte: ["actor:bab", 1] },
            { not: "item:held:2h" },
            { not: "item:offhand" },
            { not: "item:natural:primary-1.5x" },
            { not: "item:natural:secondary" },
            { not: "item:splash" },
            { or: [{ not: "attack:touch" }, "attack:firearm-touch"] },
          ],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "risky-strike-dmg-2h",
          label: `${label} (2H / 1.5x Natural Damage)`,
          sourceTag: `${src}:dmg`,
          selector: "melee-damage",
          value: `(${step}) * 3`,
          bonusType: "untyped",
          predicate: [
            "self:mode:risky-strike",
            { gte: ["actor:bab", 1] },
            { or: ["item:held:2h", "item:natural:primary-1.5x"] },
            { not: "attack:touch" },
          ],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "risky-strike-dmg-offhand",
          label: `${label} (Off-Hand / Secondary Damage)`,
          sourceTag: `${src}:dmg`,
          selector: "melee-damage",
          value: step,
          bonusType: "untyped",
          predicate: [
            "self:mode:risky-strike",
            { gte: ["actor:bab", 1] },
            { or: ["item:offhand", "item:natural:secondary"] },
            { not: "attack:touch" },
          ],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 5. Defensive Stance (EitR 2021 universal BAB +1 combat option)
  {
    id: "defensive-stance",
    name: "Defensive Stance",
    category: "combat-stance",
    summary: "EitR 2021 universal BAB +1 option replacing Combat Expertise & Fighting Defensively (-1 melee atk/CMB for +1 dodge AC per step).",
    rulesetScope: "eitr_2021",
    citation: CITE_EITR(33),
    build: (params) => {
      const scope = params?.rulesetScope ?? "eitr_2021";
      const src = params?.sourceTag ?? "stance:defensive-stance";
      const label = params?.label ?? "Defensive Stance";
      const step = powerStepExpr(params);
      const cite = CITE_EITR(33);

      return [
        {
          key: "RollOption",
          id: "defensive-stance-toggle",
          label,
          sourceTag: src,
          domain: "attack",
          option: "self:mode:defensive-stance",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          mutuallyExclusiveWith: ["self:mode:rage", "self:mode:bloodrage"],
          predicate: [{ gte: ["actor:bab", 1] }],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "defensive-stance-penalty",
          label: `${label} (Melee Attack/CMB Penalty)`,
          sourceTag: `${src}:atk`,
          selector: ["melee-attack", "cmb"],
          value: `-(${step})`,
          bonusType: "penalty",
          predicate: ["self:mode:defensive-stance", { gte: ["actor:bab", 1] }],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "defensive-stance-ac",
          label: `${label} (Dodge AC)`,
          sourceTag: `${src}:ac`,
          selector: "ac",
          value: step,
          bonusType: "dodge",
          predicate: ["self:mode:defensive-stance", { gte: ["actor:bab", 1] }],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 6. Fighting Defensively (Paizo 1PP)
  {
    id: "fighting-defensively",
    name: "Fighting Defensively",
    category: "combat-stance",
    summary: "Take -4 penalty on all attacks for +2 dodge AC (+3 dodge AC with 3+ ranks in Acrobatics).",
    rulesetScope: "paizo_1pp",
    citation: CITE_CRB(184),
    build: (params) => {
      const scope = params?.rulesetScope ?? "paizo_1pp";
      const src = params?.sourceTag ?? "stance:fighting-defensively";
      const label = params?.label ?? "Fighting Defensively";
      const baseAc = (params?.acrobaticsRanks ?? 0) >= 3 ? 3 : 2;
      const cite = CITE_CRB(184);

      return [
        {
          key: "RollOption",
          id: "fighting-defensively-toggle",
          label,
          sourceTag: src,
          domain: "all",
          option: "self:mode:fighting-defensively",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "fighting-defensively-penalty",
          label: `${label} (Attack Penalty)`,
          sourceTag: `${src}:atk`,
          selector: "attack",
          value: -4,
          bonusType: "penalty",
          predicate: ["self:mode:fighting-defensively"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "fighting-defensively-ac-base",
          label: `${label} (Dodge AC)`,
          sourceTag: `${src}:ac`,
          selector: "ac",
          value: baseAc,
          bonusType: "dodge",
          predicate: ["self:mode:fighting-defensively"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "fighting-defensively-ac-acrobatics",
          label: `${label} (Acrobatics 3+ Ranks Dodge AC)`,
          sourceTag: `${src}:ac`,
          selector: "ac",
          value: 3,
          bonusType: "dodge",
          predicate: ["self:mode:fighting-defensively", { gte: ["skill:acr:ranks", 3] }],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 7. Combat Expertise (Paizo 1PP)
  {
    id: "combat-expertise",
    name: "Combat Expertise",
    category: "combat-stance",
    summary: "Trade -1 melee attack/CMB for +1 dodge AC per step (1 + floor(BAB/4)); blocked while raging.",
    rulesetScope: "paizo_1pp",
    citation: CITE_CRB(119),
    build: (params) => {
      const scope = params?.rulesetScope ?? "paizo_1pp";
      const src = params?.sourceTag ?? "stance:combat-expertise";
      const label = params?.label ?? "Combat Expertise";
      const step = powerStepExpr(params);
      const cite = CITE_CRB(119);

      return [
        {
          key: "RollOption",
          id: "combat-expertise-toggle",
          label,
          sourceTag: src,
          domain: "attack",
          option: "self:mode:combat-expertise",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          mutuallyExclusiveWith: ["self:mode:rage", "self:mode:bloodrage", "self:mode:defensive-stance"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "combat-expertise-penalty",
          label: `${label} (Attack/CMB Penalty)`,
          sourceTag: `${src}:atk`,
          selector: ["melee-attack", "cmb"],
          value: `-(${step})`,
          bonusType: "penalty",
          predicate: ["self:mode:combat-expertise"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "combat-expertise-ac",
          label: `${label} (Dodge AC)`,
          sourceTag: `${src}:ac`,
          selector: "ac",
          value: step,
          bonusType: "dodge",
          predicate: ["self:mode:combat-expertise"],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 8. Furious Focus
  {
    id: "furious-focus",
    name: "Furious Focus",
    category: "feat",
    summary: "Negates Power Attack / Risky Strike attack penalty on the first two-handed melee attack each round.",
    rulesetScope: "always",
    citation: CITE_APG(161),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "feat:furious-focus";
      const label = params?.label ?? "Furious Focus";
      const step = powerStepExpr(params);

      return [
        {
          key: "FlatModifier",
          id: "furious-focus-offset",
          label,
          sourceTag: src,
          selector: "melee-attack",
          value: step,
          bonusType: "untyped",
          predicate: [
            { or: ["self:mode:power-attack", "self:mode:risky-strike"] },
            "item:held:2h",
            "attack:first-attack",
          ],
          rulesetScope: scope,
          citation: CITE_APG(161),
        },
      ];
    },
  },

  // 9. Point-Blank Shot
  {
    id: "point-blank-shot",
    name: "Point-Blank Shot",
    category: "feat",
    summary: "+1 untyped bonus to ranged attack and damage rolls against targets within 30 feet.",
    rulesetScope: "always",
    citation: CITE_CRB(131),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "feat:point-blank-shot";
      const label = params?.label ?? "Point-Blank Shot";
      const cite = CITE_CRB(131);

      return [
        {
          key: "RollOption",
          id: "point-blank-shot-toggle",
          label,
          sourceTag: src,
          domain: "ranged-attack",
          option: "self:mode:point-blank-shot",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "passive",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "point-blank-shot-bonus",
          label,
          sourceTag: src,
          selector: ["ranged-attack", "ranged-damage"],
          value: 1,
          bonusType: "untyped",
          predicate: [{ or: ["self:mode:point-blank-shot", "attack:range:lte-30"] }],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 10. Rapid Shot
  {
    id: "rapid-shot",
    name: "Rapid Shot",
    category: "combat-stance",
    summary: "Take -2 penalty to all ranged full-attack rolls to make one extra ranged attack at full BAB.",
    rulesetScope: "always",
    citation: CITE_CRB(132),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "stance:rapid-shot";
      const label = params?.label ?? "Rapid Shot";
      const cite = CITE_CRB(132);

      return [
        {
          key: "RollOption",
          id: "rapid-shot-toggle",
          label,
          sourceTag: src,
          domain: "ranged-attack",
          option: "self:mode:rapid-shot",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "rapid-shot-penalty",
          label: `${label} (Ranged Penalty)`,
          sourceTag: `${src}:atk`,
          selector: "ranged-attack",
          value: -2,
          bonusType: "penalty",
          predicate: ["self:mode:rapid-shot"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "rapid-shot-extra-attack",
          label: `${label} (Extra Ranged Attack)`,
          sourceTag: `${src}:extra-attack`,
          selector: "full-attack-extra-ranged-attacks",
          value: 1,
          bonusType: "untyped",
          predicate: ["self:mode:rapid-shot"],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 11. Manyshot
  {
    id: "manyshot",
    name: "Manyshot",
    category: "combat-stance",
    summary: "Fire two arrows on the first attack of a full attack (bows in 1PP; bows/crossbows/slings in EitR 2021).",
    rulesetScope: "always",
    citation: CITE_CRB(130),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "feat:manyshot";
      const label = params?.label ?? "Manyshot";
      const cite = CITE_CRB(130);

      return [
        {
          key: "RollOption",
          id: "manyshot-toggle",
          label,
          sourceTag: src,
          domain: "ranged-attack",
          option: "self:mode:manyshot",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "manyshot-extra-arrow",
          label: `${label} (Extra First-Attack Arrow)`,
          sourceTag: `${src}:arrow`,
          selector: "first-attack-extra-arrows",
          value: 1,
          bonusType: "untyped",
          critical: false,
          predicate: ["self:mode:manyshot", "action:full-attack", "attack:first-attack"],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 12. Two-Weapon Fighting
  {
    id: "two-weapon-fighting",
    name: "Two-Weapon Fighting",
    category: "combat-stance",
    summary: "Reduces dual-wielding penalties to -2/-2 (light/finesse off-hand) or -4/-4, with 1PP tier and EitR BAB-scaling off-hand attacks.",
    rulesetScope: "always",
    citation: CITE_CRB(136),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "stance:twf";
      const label = params?.label ?? "Two-Weapon Fighting";
      const tier = params?.tier ?? "base";
      const onePpOffhandCount = tier === "greater" ? 3 : tier === "improved" ? 2 : 1;
      const cite = CITE_CRB(136);

      return [
        {
          key: "RollOption",
          id: "twf-toggle",
          label,
          sourceTag: src,
          domain: "melee-attack",
          option: "self:mode:twf",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "twf-penalty-light",
          label: `${label} (Light/Finesse Off-Hand Penalty)`,
          sourceTag: `${src}:atk`,
          selector: "melee-attack",
          value: -2,
          bonusType: "penalty",
          predicate: ["self:mode:twf", { or: ["item:offhand:light", "item:offhand:finesse"] }],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "twf-penalty-standard",
          label: `${label} (Standard Off-Hand Penalty)`,
          sourceTag: `${src}:atk`,
          selector: "melee-attack",
          value: -4,
          bonusType: "penalty",
          predicate: ["self:mode:twf", { nor: ["item:offhand:light", "item:offhand:finesse"] }],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "twf-offhand-count-1pp",
          label: `${label} (1PP Off-Hand Attacks)`,
          sourceTag: `${src}:offhand-attacks`,
          selector: "twf-offhand-attacks",
          value: onePpOffhandCount,
          bonusType: "untyped",
          predicate: ["self:mode:twf"],
          rulesetScope: "paizo_1pp",
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "twf-offhand-count-eitr",
          label: `${label} (EitR Consolidated Scaling Off-Hand Attacks)`,
          sourceTag: `${src}:offhand-attacks`,
          selector: "twf-offhand-attacks",
          value: {
            field: "actor:bab",
            brackets: [
              { start: 0, end: 5, value: 1 },
              { start: 6, end: 10, value: 2 },
              { start: 11, value: 3 },
            ],
          },
          bonusType: "untyped",
          predicate: ["self:mode:twf"],
          rulesetScope: "eitr_2021",
          citation: CITE_EITR(19),
        },
      ];
    },
  },

  // 13. Clustered Shots
  {
    id: "clustered-shots",
    name: "Clustered Shots",
    category: "feat",
    summary: "Sums ranged full-attack damage before applying target Damage Reduction once.",
    rulesetScope: "always",
    citation: CITE_UC(92),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "feat:clustered-shots";
      const label = params?.label ?? "Clustered Shots";
      const cite = CITE_UC(92);

      return [
        {
          key: "RollOption",
          id: "clustered-shots-flag",
          label,
          sourceTag: src,
          domain: "ranged-damage",
          option: "self:feat:clustered-shots",
          toggleable: false,
          defaultValue: true,
          placement: "hidden",
          actionCost: "passive",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "clustered-shots-dr-pool",
          label,
          sourceTag: src,
          selector: "ranged-dr-apply-once",
          value: 1,
          bonusType: "untyped",
          predicate: ["action:full-attack", "attack:ranged"],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 14. Vital Strike (Base / Improved / Greater)
  {
    id: "vital-strike",
    name: "Vital Strike",
    category: "combat-stance",
    summary: "Standard Attack action adds 1/2/3 extra weapon damage dice rolls (never multiplied on crit; EitR Savage Charge allows Charge/Spring Attack).",
    rulesetScope: "always",
    citation: CITE_CRB(136),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const tier = params?.tier ?? "base";
      const extraRolls = tier === "greater" ? 3 : tier === "improved" ? 2 : 1;
      const tierLabel = tier === "greater"
        ? "Greater Vital Strike"
        : tier === "improved"
          ? "Improved Vital Strike"
          : "Vital Strike";
      const src = params?.sourceTag ?? `feat:vital-strike:${tier}`;
      const label = params?.label ?? tierLabel;
      const cite = CITE_CRB(136);
      const legalActionPred: PredicateStatement = {
        or: [
          "action:standard-attack",
          {
            and: [
              "self:ruleset:eitr_2021",
              "self:feat:savage-charge",
              { or: ["action:charge", "action:spring-attack"] },
            ],
          },
        ],
      };

      const higherTierExclusions: PredicateStatement[] =
        tier === "base"
          ? [{ not: "self:feat:improved-vital-strike" }, { not: "self:feat:greater-vital-strike" }]
          : tier === "improved"
            ? [{ not: "self:feat:greater-vital-strike" }]
            : [];

      return [
        {
          key: "RollOption",
          id: `vital-strike-${tier}-toggle`,
          label,
          sourceTag: src,
          domain: "attack",
          option: "self:mode:vital-strike",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "standard",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: `vital-strike-${tier}-rolls`,
          label: `${label} (Extra Weapon Dice Rolls)`,
          // Shared sourceTag ensures Vital / Improved / Greater collapse via BonusLedger max instead of stacking to 6.
          sourceTag: "feat:vital-strike:rolls",
          selector: "vital-strike-extra-weapon-dice-rolls",
          value: extraRolls,
          bonusType: "untyped",
          critical: false,
          predicate: ["self:mode:vital-strike", { not: "self:action:full-attack" }, legalActionPred],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "DamageDice",
          id: `vital-strike-${tier}-dice`,
          label,
          sourceTag: "feat:vital-strike:dice",
          selector: "weapon-damage",
          diceNumber: extraRolls,
          dieSize: "d8",
          damageType: "weapon",
          category: "vital-strike",
          multiplyOnCrit: false,
          predicate: ["self:mode:vital-strike", { not: "self:action:full-attack" }, legalActionPred, ...higherTierExclusions],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 15. Arcane Strike
  {
    id: "arcane-strike",
    name: "Arcane Strike",
    category: "combat-stance",
    summary: "Swift action: +1 untyped weapon damage (+1 per 5 caster levels, cap +5) and weapons count as magic for DR.",
    rulesetScope: "always",
    citation: CITE_CRB(118),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "feat:arcane-strike";
      const label = params?.label ?? "Arcane Strike";
      const dmgValue = params?.casterLevel !== undefined
        ? Math.min(5, Math.max(1, 1 + Math.floor(params.casterLevel / 5)))
        : "min(5, 1 + floor(@details.level.value / 5))";
      const cite = CITE_CRB(118);

      return [
        {
          key: "RollOption",
          id: "arcane-strike-toggle",
          label,
          sourceTag: src,
          domain: "damage",
          option: "self:mode:arcane-strike",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "swift",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "arcane-strike-damage",
          label: `${label} (Damage)`,
          sourceTag: `${src}:damage`,
          selector: "damage",
          value: dmgValue,
          bonusType: "untyped",
          minFloor: 1,
          maxCap: 5,
          predicate: ["self:mode:arcane-strike"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "arcane-strike-magic-trait",
          label: `${label} (Magic DR Bypass)`,
          sourceTag: `${src}:magic`,
          selector: "attack-trait-magic",
          value: 1,
          bonusType: "untyped",
          predicate: ["self:mode:arcane-strike"],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 16. Weapon Focus
  {
    id: "weapon-focus",
    name: "Weapon Focus",
    category: "feat",
    summary: "+1 untyped attack bonus with chosen weapon (auto-upgrades ChoiceSet to Fighter Weapon Group under EitR 2021).",
    rulesetScope: "always",
    citation: CITE_CRB(136),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "feat:weapon-focus";
      const label = params?.label ?? "Weapon Focus";
      const cite = CITE_CRB(136);
      const weaponPreds = optionalWeaponPredicates(params);

      const choice: ChoiceSetRule = {
        key: "ChoiceSet",
        id: "weapon-focus-choice",
        label,
        sourceTag: src,
        flag: "weaponFocus",
        prompt: "PF1.Choice.WeaponFocus",
        choices: { query: "weapons" },
        adjustName: true,
        rollOptionPrefix: "self:weapon-focus",
        eitrGroupUpgrade: true,
        rulesetScope: scope,
        citation: cite,
      };

      const mod: FlatModifierRule = {
        key: "FlatModifier",
        id: "weapon-focus-attack",
        label,
        sourceTag: src,
        selector: "attack",
        value: 1,
        bonusType: "untyped",
        predicate: weaponPreds,
        rulesetScope: scope,
        citation: cite,
      };

      return [choice, mod];
    },
  },

  // 17. Weapon Specialization
  {
    id: "weapon-specialization",
    name: "Weapon Specialization",
    category: "feat",
    summary: "+2 untyped damage bonus with chosen weapon (auto-upgrades ChoiceSet to Fighter Weapon Group under EitR 2021).",
    rulesetScope: "always",
    citation: CITE_CRB(137),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "feat:weapon-specialization";
      const label = params?.label ?? "Weapon Specialization";
      const cite = CITE_CRB(137);
      const weaponPreds = optionalWeaponPredicates(params);

      const choice: ChoiceSetRule = {
        key: "ChoiceSet",
        id: "weapon-spec-choice",
        label,
        sourceTag: src,
        flag: "weaponSpecialization",
        prompt: "PF1.Choice.WeaponSpecialization",
        choices: { query: "weapons" },
        adjustName: true,
        rollOptionPrefix: "self:weapon-specialization",
        eitrGroupUpgrade: true,
        rulesetScope: scope,
        citation: cite,
      };

      const mod: FlatModifierRule = {
        key: "FlatModifier",
        id: "weapon-spec-damage",
        label,
        sourceTag: src,
        selector: "damage",
        value: 2,
        bonusType: "untyped",
        predicate: weaponPreds,
        rulesetScope: scope,
        citation: cite,
      };

      return [choice, mod];
    },
  },

  // 18. Dodge (+ EitR Mobility absorption: +1 base + 4 = +5 vs movement AoOs)
  {
    id: "dodge",
    name: "Dodge",
    category: "feat",
    summary: "+1 dodge bonus to AC (stripped when denied Dex); under EitR 2021 absorbs Mobility (+4 additional = +5 total vs movement AoOs).",
    rulesetScope: "always",
    citation: CITE_CRB(122),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "feat:dodge";
      const label = params?.label ?? "Dodge";
      const cite = CITE_CRB(122);

      return [
        {
          key: "FlatModifier",
          id: "dodge-base-ac",
          label,
          sourceTag: src,
          selector: "ac",
          value: 1,
          bonusType: "dodge",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "dodge-eitr-mobility-aoo",
          label: `${label} (EitR Mobility vs Movement AoOs)`,
          sourceTag: `${src}:eitr-mobility`,
          selector: "ac",
          value: 4,
          bonusType: "dodge",
          predicate: ["attack:aoo-movement"],
          rulesetScope: "eitr_2021",
          citation: CITE_EITR(15),
        },
      ];
    },
  },

  // 19. Iron Will / Great Fortitude / Lightning Reflexes
  {
    id: "iron-will-great-fortitude-lightning-reflexes",
    name: "Iron Will / Great Fortitude / Lightning Reflexes",
    category: "feat",
    summary: "+2 untyped bonus to the selected saving throw (Fortitude, Reflex, or Will).",
    rulesetScope: "always",
    citation: CITE_CRB(129),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const saveType: SaveKey = params?.saveType ?? "will";
      const defaultMeta: Readonly<Record<SaveKey, { name: string; tag: string; page: number }>> = {
        fort: { name: "Great Fortitude", tag: "feat:great-fortitude", page: 124 },
        ref: { name: "Lightning Reflexes", tag: "feat:lightning-reflexes", page: 130 },
        will: { name: "Iron Will", tag: "feat:iron-will", page: 129 },
      };
      const meta = defaultMeta[saveType];

      return [
        {
          key: "FlatModifier",
          id: `save-feat-${saveType}`,
          label: params?.label ?? meta.name,
          sourceTag: params?.sourceTag ?? meta.tag,
          selector: saveType,
          value: 2,
          bonusType: "untyped",
          rulesetScope: scope,
          citation: CITE_CRB(meta.page),
        },
      ];
    },
  },

  // 20. Dwarven Hardy
  {
    id: "dwarven-hardy",
    name: "Dwarven Hardy",
    category: "feat",
    summary: "+2 racial bonus on saving throws against poison, spells, and spell-like abilities.",
    rulesetScope: "always",
    citation: CITE_CRB(21),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "racial:dwarven-hardy";
      const label = params?.label ?? "Hardy (Dwarf)";

      return [
        {
          key: "FlatModifier",
          id: "dwarven-hardy-saves",
          label,
          sourceTag: src,
          selector: "all-saves",
          value: 2,
          bonusType: "racial",
          predicate: [{ or: ["source:poison", "source:spell", "source:sla"] }],
          rulesetScope: scope,
          citation: CITE_CRB(21),
        },
      ];
    },
  },

  /* ======================================================================== */
  /*  GROUP 2: Class Modes & Reactions (15 Templates)                         */
  /* ======================================================================== */

  // 21. Smite Evil (Explicitly fixes RE-011 double-level / HD bug!)
  {
    id: "smite-evil",
    name: "Smite Evil",
    category: "class-mode",
    summary: "+Cha to hit, +PaladinLevel to damage (+2x PaladinLevel on first hit vs evil dragon/outsider/undead, never total HD), +Cha deflection AC, bypasses all DR; zero effect vs non-evil.",
    rulesetScope: "always",
    citation: CITE_CRB(60),
    fixesAuditIds: ["RE-011"],
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:smite-evil";
      const label = params?.label ?? "Smite Evil";
      const palLvl = classLevelExpr("paladin", params);
      const cite = CITE_CRB(60);
      const basePred: PredicateStatement[] = [
        "self:mode:smite-evil",
        "target:smited-by-self",
        "target:alignment:evil",
      ];

      return [
        {
          key: "RollOption",
          id: "smite-evil-toggle",
          label,
          sourceTag: src,
          domain: "all",
          option: "self:mode:smite-evil",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "swift",
          resourceCost: { poolTag: "smite-evil", amount: 1, per: "use" },
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "smite-evil-attack",
          label: `${label} (Attack +Cha)`,
          sourceTag: `${src}:attack`,
          selector: "attack",
          value: "max(0, @abilities.cha.mod)",
          bonusType: "untyped",
          abilitySource: "cha",
          abilityDerivation: "untypedAbilityMod",
          predicate: basePred,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "smite-evil-damage-base",
          label: `${label} (Damage +Paladin Level)`,
          sourceTag: `${src}:damage`,
          selector: "damage",
          value: palLvl,
          bonusType: "untyped",
          predicate: basePred,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "smite-evil-damage-first-hit",
          label: `${label} (First Hit 2x Paladin Level vs Evil Outsider/Dragon/Undead)`,
          sourceTag: `${src}:damage`,
          selector: "damage",
          value: `2 * (${palLvl})`,
          bonusType: "untyped",
          predicate: [
            ...basePred,
            "attack:first-hit",
            { or: ["target:type:outsider", "target:type:dragon", "target:type:undead"] },
          ],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "smite-evil-ac",
          label: `${label} (Deflection AC +Cha)`,
          sourceTag: `${src}:ac`,
          selector: "ac",
          value: "max(0, @abilities.cha.mod)",
          bonusType: "deflection",
          abilitySource: "cha",
          abilityDerivation: "typedFromAbility",
          predicate: basePred,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "smite-evil-dr-bypass",
          label: `${label} (Bypass All DR)`,
          sourceTag: `${src}:dr-bypass`,
          selector: "attack-bypass-dr-all",
          value: 1,
          bonusType: "untyped",
          predicate: basePred,
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 22. Smite Good (Antipaladin)
  {
    id: "smite-good",
    name: "Smite Good",
    category: "class-mode",
    summary: "+Cha to hit, +AntipaladinLevel damage (+2x on first hit vs good outsider/dragon/paladin/cleric), +Cha deflection AC, bypasses all DR; zero effect vs non-good.",
    rulesetScope: "always",
    citation: CITE_APG(119),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:smite-good";
      const label = params?.label ?? "Smite Good";
      const antiLvl = classLevelExpr("antipaladin", params);
      const cite = CITE_APG(119);
      const basePred: PredicateStatement[] = [
        "self:mode:smite-good",
        "target:smited-by-self",
        "target:alignment:good",
      ];

      return [
        {
          key: "RollOption",
          id: "smite-good-toggle",
          label,
          sourceTag: src,
          domain: "all",
          option: "self:mode:smite-good",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "swift",
          resourceCost: { poolTag: "smite-good", amount: 1, per: "use" },
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "smite-good-attack",
          label: `${label} (Attack +Cha)`,
          sourceTag: `${src}:attack`,
          selector: "attack",
          value: "max(0, @abilities.cha.mod)",
          bonusType: "untyped",
          abilitySource: "cha",
          abilityDerivation: "untypedAbilityMod",
          predicate: basePred,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "smite-good-damage-base",
          label: `${label} (Damage +Antipaladin Level)`,
          sourceTag: `${src}:damage`,
          selector: "damage",
          value: antiLvl,
          bonusType: "untyped",
          predicate: basePred,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "smite-good-damage-first-hit",
          label: `${label} (First Hit 2x Level vs Good Outsider/Dragon/Paladin/Cleric)`,
          sourceTag: `${src}:damage`,
          selector: "damage",
          value: `2 * (${antiLvl})`,
          bonusType: "untyped",
          predicate: [
            ...basePred,
            "attack:first-hit",
            {
              or: [
                "target:type:outsider",
                "target:type:dragon",
                "target:class:paladin",
                "target:class:cleric",
              ],
            },
          ],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "smite-good-ac",
          label: `${label} (Deflection AC +Cha)`,
          sourceTag: `${src}:ac`,
          selector: "ac",
          value: "max(0, @abilities.cha.mod)",
          bonusType: "deflection",
          abilitySource: "cha",
          abilityDerivation: "typedFromAbility",
          predicate: basePred,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "smite-good-dr-bypass",
          label: `${label} (Bypass All DR)`,
          sourceTag: `${src}:dr-bypass`,
          selector: "attack-bypass-dr-all",
          value: 1,
          bonusType: "untyped",
          predicate: basePred,
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 23. Rage (Chained Core Barbarian)
  {
    id: "rage-chained",
    name: "Rage (Chained Barbarian)",
    category: "class-mode",
    summary: "+4/+6/+8 morale Str & Con, +2/+3/+4 morale Will, -2 AC penalty, post-rage Fatigue trigger.",
    rulesetScope: "always",
    citation: CITE_CRB(32),
    build: (params) =>
      buildRageTemplate(
        {
          id: "rage-chained",
          name: "Rage",
          option: "self:mode:rage",
          endedOption: "self:mode:rage-ended",
          poolTag: "rage-rounds",
          sourcePrefix: "class-feature:rage",
          citation: CITE_CRB(32),
        },
        params,
      ),
  },

  // 24. Rage (Unchained Barbarian)
  {
    id: "rage-unchained",
    name: "Rage (Unchained Barbarian)",
    category: "class-mode",
    summary: "+2/+3/+4 untyped melee attack, melee/thrown damage, and Will saves; 2/3/4 temp HP per Barbarian level (no Con spike); -2 AC; post-rage Fatigue.",
    rulesetScope: "always",
    citation: CITE_UNCHAINED(10),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const variant = params?.rageVariant ?? "base";
      const bonus = variant === "mighty" ? 4 : variant === "greater" ? 3 : 2;
      const src = params?.sourceTag ?? "class-feature:rage-unchained";
      const label = params?.label ?? "Rage (Unchained)";
      const lvlExpr = params?.classLevel !== undefined
        ? String(Math.max(0, Math.trunc(params.classLevel)))
        : "max(@classes.unchained_barbarian.level, @classes.barbarian.level)";
      const cite = CITE_UNCHAINED(10);

      return [
        {
          key: "RollOption",
          id: "rage-unchained-toggle",
          label,
          sourceTag: src,
          domain: "all",
          option: "self:mode:rage",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          mutuallyExclusiveWith: ["self:mode:combat-expertise", "self:mode:defensive-stance", "self:mode:bloodrage"],
          resourceCost: { poolTag: "rage-rounds", amount: 1, per: "round" },
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "rage-unchained-combat",
          label: `${label} (Melee Attack/Damage & Will)`,
          sourceTag: `${src}:combat`,
          selector: ["melee-attack", "melee-damage", "thrown-damage", "will"],
          value: bonus,
          bonusType: "untyped",
          predicate: ["self:mode:rage"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "rage-unchained-temp-hp",
          label: `${label} (Temporary HP)`,
          sourceTag: `${src}:temp-hp`,
          selector: "temp-hp",
          value: `${bonus} * (${lvlExpr})`,
          bonusType: "untyped",
          predicate: ["self:mode:rage"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "rage-unchained-ac",
          label: `${label} (AC Penalty)`,
          sourceTag: `${src}:ac-penalty`,
          selector: "ac",
          value: -2,
          bonusType: "penalty",
          predicate: ["self:mode:rage"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "ActionTrigger",
          id: "rage-unchained-fatigue-trigger",
          label: `${label} (Post-Rage Fatigue)`,
          sourceTag: `${src}:fatigue`,
          event: "on-turn-end",
          actionCost: "none",
          predicate: ["self:mode:rage-ended", { not: "self:feature:tireless_rage" }],
          outcome: {
            kind: "apply-condition",
            conditionId: "fatigued",
            duration: "2 * rounds-raged",
          },
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "rage-unchained-fatigued-penalty",
          label: "Fatigued (Post-Rage Str/Dex Penalty)",
          sourceTag: "condition:fatigued",
          selector: ["str", "dex"],
          value: -2,
          bonusType: "penalty",
          predicate: ["self:condition:fatigued"],
          rulesetScope: scope,
          citation: CITE_CRB(567),
        },
      ];
    },
  },

  // 25. Bloodrage (Bloodrager)
  {
    id: "bloodrage",
    name: "Bloodrage",
    category: "class-mode",
    summary: "+4/+6/+8 morale Str & Con, +2/+3/+4 morale Will, -2 AC penalty, post-bloodrage Fatigue trigger.",
    rulesetScope: "always",
    citation: CITE_ACG(16),
    build: (params) =>
      buildRageTemplate(
        {
          id: "bloodrage",
          name: "Bloodrage",
          option: "self:mode:bloodrage",
          endedOption: "self:mode:bloodrage-ended",
          poolTag: "bloodrage-rounds",
          sourcePrefix: "class-feature:bloodrage",
          citation: CITE_ACG(16),
        },
        params,
      ),
  },

  // 26. Inspire Courage (Bardic Performance + Aura)
  {
    id: "inspire-courage",
    name: "Inspire Courage",
    category: "class-mode",
    summary: "Scaling +1/+2/+3/+4 competence attack & weapon damage and morale saves vs charm/fear, emanated as a 30-ft Aura.",
    rulesetScope: "always",
    citation: CITE_CRB(37),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:inspire-courage";
      const label = params?.label ?? "Inspire Courage";
      const cite = CITE_CRB(37);
      const bonusValue: FlatModifierRule["value"] = params?.inspireCourageBonus !== undefined
        ? params.inspireCourageBonus
        : params?.classLevel !== undefined
          ? (params.classLevel >= 17 ? 4 : params.classLevel >= 11 ? 3 : params.classLevel >= 5 ? 2 : 1)
          : {
            field: "class:bard:level",
            brackets: [
              { start: 1, end: 4, value: 1 },
              { start: 5, end: 10, value: 2 },
              { start: 11, end: 16, value: 3 },
              { start: 17, value: 4 },
            ],
          };

      const atkDmgRule: FlatModifierRule = {
        key: "FlatModifier",
        id: "inspire-courage-atk-dmg",
        label: `${label} (Attack & Damage)`,
        sourceTag: `${src}:combat`,
        selector: ["attack", "damage"],
        value: bonusValue,
        bonusType: "competence",
        predicate: ["self:mode:inspire-courage"],
        rulesetScope: scope,
        citation: cite,
      };

      const saveRule: FlatModifierRule = {
        key: "FlatModifier",
        id: "inspire-courage-saves",
        label: `${label} (Saves vs Charm/Fear)`,
        sourceTag: `${src}:saves`,
        selector: "all-saves",
        value: bonusValue,
        bonusType: "morale",
        predicate: ["self:mode:inspire-courage", { or: ["source:charm", "source:fear"] }],
        rulesetScope: scope,
        citation: cite,
      };

      const aura: AuraRule = {
        key: "Aura",
        id: "inspire-courage-aura",
        label: `${label} Aura`,
        sourceTag: `${src}:aura`,
        slug: "inspire-courage",
        radiusFt: 30,
        shape: "emanation",
        affects: "self-and-allies",
        requiresLineOfEffect: false,
        predicate: ["self:mode:inspire-courage"],
        effects: [
          {
            inlineRules: [
              {
                key: "FlatModifier",
                label: `${label} (Aura Attack & Damage)`,
                sourceTag: `${src}:combat`,
                selector: ["attack", "damage"],
                value: bonusValue,
                bonusType: "competence",
                citation: cite,
              },
              {
                key: "FlatModifier",
                label: `${label} (Aura Charm/Fear Saves)`,
                sourceTag: `${src}:saves`,
                selector: "all-saves",
                value: bonusValue,
                bonusType: "morale",
                predicate: [{ or: ["source:charm", "source:fear"] }],
                citation: cite,
              },
            ],
          },
        ],
        rulesetScope: scope,
        citation: cite,
      };

      return [
        {
          key: "RollOption",
          id: "inspire-courage-toggle",
          label,
          sourceTag: src,
          domain: "all",
          option: "self:mode:inspire-courage",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "standard",
          resourceCost: { poolTag: "bardic-performance", amount: 1, per: "round" },
          rulesetScope: scope,
          citation: cite,
        },
        atkDmgRule,
        saveRule,
        aura,
      ];
    },
  },

  // 27. Studied Target (Slayer)
  {
    id: "studied-target",
    name: "Studied Target",
    category: "class-mode",
    summary: "Scaling +1..+5 untyped bonus to attack, weapon damage, and Bluff/Knowledge/Perception/Sense Motive/Survival vs studied target.",
    rulesetScope: "always",
    citation: CITE_ACG(53),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:studied-target";
      const label = params?.label ?? "Studied Target";
      const cite = CITE_ACG(53);
      const bonusValue: FlatModifierRule["value"] = params?.studiedTargetBonus !== undefined
        ? params.studiedTargetBonus
        : params?.classLevel !== undefined
          ? Math.min(5, 1 + Math.floor(params.classLevel / 5))
          : {
            field: "class:slayer:level",
            brackets: [
              { start: 1, end: 4, value: 1 },
              { start: 5, end: 9, value: 2 },
              { start: 10, end: 14, value: 3 },
              { start: 15, end: 19, value: 4 },
              { start: 20, value: 5 },
            ],
          };

      return [
        {
          key: "RollOption",
          id: "studied-target-toggle",
          label,
          sourceTag: src,
          domain: "all",
          option: "self:mode:studied-target",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "move",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "studied-target-bonus",
          label,
          sourceTag: src,
          selector: ["attack", "damage", "skill:blf", "skill:knw", "skill:per", "skill:sen", "skill:sur"],
          value: bonusValue,
          bonusType: "untyped",
          predicate: ["self:mode:studied-target", "target:studied-by-self"],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 28. Favored Enemy (Ranger)
  {
    id: "favored-enemy",
    name: "Favored Enemy",
    category: "class-mode",
    summary: "+2 (+2 increments) untyped attack, damage, and Bluff/Knowledge/Perception/Sense Motive/Survival bonus vs chosen creature type.",
    rulesetScope: "always",
    citation: CITE_CRB(64),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:favored-enemy";
      const label = params?.label ?? "Favored Enemy";
      const bonus = params?.favoredEnemyBonus ?? 2;
      const targetPred = params?.favoredEnemyType
        ? `target:type:${params.favoredEnemyType}`
        : "target:favored-enemy";
      const cite = CITE_CRB(64);

      return [
        {
          key: "ChoiceSet",
          id: "favored-enemy-choice",
          label,
          sourceTag: src,
          flag: "favoredEnemy",
          prompt: "PF1.Choice.FavoredEnemy",
          choices: { query: "creature-types" },
          adjustName: true,
          rollOptionPrefix: "self:favored-enemy",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "favored-enemy-bonus",
          label,
          sourceTag: src,
          selector: ["attack", "damage", "skill:blf", "skill:knw", "skill:per", "skill:sen", "skill:sur"],
          value: bonus,
          bonusType: "untyped",
          predicate: [targetPred],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 29. Inquisitor Bane
  {
    id: "inquisitor-bane",
    name: "Inquisitor Bane",
    category: "class-mode",
    summary: "Swift action: weapon gains +2 effective enhancement to attack/damage and +2d6 untyped damage dice (not multiplied on crit) vs chosen creature type.",
    rulesetScope: "always",
    citation: CITE_APG(39),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:inquisitor-bane";
      const label = params?.label ?? "Inquisitor Bane";
      const targetPred = params?.baneCreatureType
        ? `target:type:${params.baneCreatureType}`
        : "target:bane-matched";
      const cite = CITE_APG(39);

      // APG p. 39: Inquisitor Bane elevates weapon effective enhancement by +2 (lifting DR bypass tier
      // and preventing double-stacking on an already-matching Bane weapon) and upgrades to Greater Bane (4d6) at L12.
      const inqLvl = classLevelExpr("inquisitor", params);
      const baneDice: DamageDiceRule["diceNumber"] = params?.classLevel !== undefined
        ? (params.classLevel >= 12 ? 4 : 2)
        : `2 + 2 * floor(min(${inqLvl}, 12) / 12)`;
      const baneDiceLabel = params?.classLevel !== undefined && params.classLevel >= 12 ? "+4d6" : "+2d6/+4d6";

      return [
        {
          key: "RollOption",
          id: "inquisitor-bane-toggle",
          label,
          sourceTag: src,
          domain: "attack",
          option: "self:mode:inquisitor-bane",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "swift",
          resourceCost: { poolTag: "inquisitor-bane", amount: 1, per: "round" },
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "ChoiceSet",
          id: "inquisitor-bane-choice",
          label: `${label} Creature Type`,
          sourceTag: src,
          flag: "baneCreatureType",
          prompt: "PF1.Choice.BaneType",
          choices: { query: "creature-types" },
          rollOptionPrefix: "self:bane-type",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "inquisitor-bane-bonus",
          label: `${label} (+2 Effective Enhancement)`,
          sourceTag: "weapon-effective-enh-bane",
          selector: "weapon-effective-enh-bane",
          value: 2,
          bonusType: "enhancement",
          predicate: ["self:mode:inquisitor-bane", targetPred],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "DamageDice",
          id: "inquisitor-bane-dice",
          label: `${label} (${baneDiceLabel})`,
          sourceTag: `${src}:dice`,
          selector: "weapon-damage",
          diceNumber: baneDice,
          dieSize: "d6",
          damageType: "untyped",
          category: "weapon-base",
          multiplyOnCrit: false,
          predicate: ["self:mode:inquisitor-bane", targetPred],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 30. Inquisitor Judgment
  {
    id: "inquisitor-judgment",
    name: "Inquisitor Judgment",
    category: "class-mode",
    summary: "Swift action multi-mode sacred/profane Judgment (all 9: Destruction, Healing, Justice, Piercing, Protection, Purity, Resiliency, Resistance, Smiting) with L10+ scaling and Second/Third Judgment support.",
    rulesetScope: "always",
    citation: CITE_APG(39),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:inquisitor-judgment";
      const label = params?.label ?? "Judgment";
      const inqLvl = classLevelExpr("inquisitor", params);
      const energy = params?.energyType ?? "fire";
      const alignRaw = String(params?.alignment ?? "").trim().toLowerCase();
      const isEvil = alignRaw === "le" || alignRaw === "ne" || alignRaw === "ce" || alignRaw.includes("evil");
      const isGood = alignRaw === "lg" || alignRaw === "ng" || alignRaw === "cg" || alignRaw.includes("good");
      const isLawful = alignRaw === "lg" || alignRaw === "ln" || alignRaw === "le" || alignRaw.includes("lawful");
      const isChaotic = alignRaw === "cg" || alignRaw === "cn" || alignRaw === "ce" || alignRaw.includes("chaotic");
      const bonusType: "sacred" | "profane" = isEvil ? "profane" : "sacred";
      const oppositeDrTrait = isGood ? "evil" : (isEvil ? "good" : (isLawful ? "chaotic" : (isChaotic ? "lawful" : "magic")));
      const cite = CITE_APG(39);
      const scale3 = `1 + floor((${inqLvl}) / 3)`;
      const scale5 = `1 + floor((${inqLvl}) / 5)`;

      return [
        {
          key: "RollOption",
          id: "inquisitor-judgment-toggle",
          label,
          sourceTag: src,
          domain: "all",
          option: "self:mode:judgment",
          toggleable: true,
          defaultValue: params?.judgmentMode ?? (params?.defaultActive ? "destruction" : false),
          placement: "combat-dock",
          actionCost: "swift",
          suboptions: [
            { value: "destruction", label: "Destruction (+Damage)" },
            { value: "healing", label: "Healing (Fast Healing)" },
            { value: "justice", label: "Justice (+Attack)" },
            { value: "piercing", label: "Piercing (+Concentration/SR)" },
            { value: "protection", label: "Protection (+AC)" },
            { value: "purity", label: "Purity (+Saves)" },
            { value: "resiliency", label: "Resiliency (DR)" },
            { value: "resistance", label: "Resistance (Energy)" },
            { value: "smiting", label: "Smiting (DR Bypass)" },
          ],
          resourceCost: { poolTag: "inquisitor-judgment", amount: 1, per: "use" },
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "judgment-destruction",
          label: `${label}: Destruction`,
          sourceTag: `${src}:destruction`,
          selector: "damage",
          value: scale3,
          bonusType,
          predicate: ["self:mode:judgment:destruction"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "judgment-healing",
          label: `${label}: Healing (Fast Healing)`,
          sourceTag: `${src}:healing`,
          selector: "fast-healing",
          value: scale3,
          bonusType: "untyped",
          predicate: ["self:mode:judgment:healing"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "judgment-justice",
          label: `${label}: Justice`,
          sourceTag: `${src}:justice`,
          selector: "attack",
          value: scale5,
          bonusType,
          predicate: ["self:mode:judgment:justice"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "judgment-justice-crit-confirm",
          label: `${label}: Justice (L10+ Crit Confirm Bonus)`,
          sourceTag: `${src}:justice:crit`,
          selector: "crit-confirm",
          value: scale5,
          bonusType,
          predicate: ["self:mode:judgment:justice", { gte: ["class:inquisitor:level", 10] }],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "judgment-protection",
          label: `${label}: Protection`,
          sourceTag: `${src}:protection`,
          selector: "ac",
          value: scale5,
          bonusType,
          predicate: ["self:mode:judgment:protection"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "judgment-protection-vs-crit",
          label: `${label}: Protection (L10+ vs Crit Confirm)`,
          sourceTag: `${src}:protection:crit`,
          selector: "ac-vs-crit-confirm",
          value: scale5,
          bonusType,
          predicate: ["self:mode:judgment:protection", { gte: ["class:inquisitor:level", 10] }],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "judgment-purity",
          label: `${label}: Purity`,
          sourceTag: `${src}:purity`,
          selector: "all-saves",
          value: scale5,
          bonusType,
          predicate: ["self:mode:judgment:purity"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "judgment-purity-afflictions",
          label: `${label}: Purity (L10+ vs Curses/Diseases/Poisons)`,
          sourceTag: `${src}:purity:affliction`,
          selector: "all-saves",
          value: scale5,
          bonusType,
          predicate: [
            "self:mode:judgment:purity",
            { gte: ["class:inquisitor:level", 10] },
            { or: ["source:curse", "source:disease", "source:poison"] },
          ],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "judgment-piercing",
          label: `${label}: Piercing`,
          sourceTag: `${src}:piercing`,
          selector: ["concentration", "spell-penetration"],
          value: scale3,
          bonusType,
          predicate: ["self:mode:judgment:piercing"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "ResistanceDR",
          id: "judgment-resiliency",
          label: `${label}: Resiliency`,
          sourceTag: `${src}:resiliency`,
          kind: "dr",
          value: scale5,
          bypass: { logic: "or", traits: ["magic"] },
          predicate: ["self:mode:judgment:resiliency", { lt: ["class:inquisitor:level", 10] }],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "ResistanceDR",
          id: "judgment-resiliency-l10",
          label: `${label}: Resiliency (L10+ Alignment DR)`,
          sourceTag: `${src}:resiliency:l10`,
          kind: "dr",
          value: scale5,
          bypass: { logic: "or", traits: [oppositeDrTrait] },
          predicate: ["self:mode:judgment:resiliency", { gte: ["class:inquisitor:level", 10] }],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "ResistanceDR",
          id: "judgment-resistance",
          label: `${label}: Resistance`,
          sourceTag: `${src}:resistance`,
          kind: "energy-resistance",
          value: `2 * (${scale3})`,
          energyTypes: [energy],
          predicate: ["self:mode:judgment:resistance"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "judgment-smiting",
          label: `${label}: Smiting (DR Bypass magic/alignment/adamantine)`,
          sourceTag: `${src}:smiting`,
          selector: "attack-dr-bypass-smiting",
          value: 1,
          bonusType: "untyped",
          predicate: ["self:mode:judgment:smiting"],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 31. Cavalier Challenge
  {
    id: "cavalier-challenge",
    name: "Cavalier Challenge",
    category: "class-mode",
    summary: "Swift action: +CavalierLevel untyped melee damage against challenged foe; -2 AC penalty against attacks from non-challenged foes.",
    rulesetScope: "always",
    citation: CITE_APG(33),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:cavalier-challenge";
      const label = params?.label ?? "Challenge";
      const cavLvl = classLevelExpr("cavalier", params);
      const cite = CITE_APG(33);

      return [
        {
          key: "RollOption",
          id: "cavalier-challenge-toggle",
          label,
          sourceTag: src,
          domain: "all",
          option: "self:mode:challenge",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "swift",
          resourceCost: { poolTag: "cavalier-challenge", amount: 1, per: "use" },
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "cavalier-challenge-damage",
          label: `${label} (Melee Damage)`,
          sourceTag: `${src}:damage`,
          selector: "melee-damage",
          value: cavLvl,
          bonusType: "untyped",
          predicate: ["self:mode:challenge", "target:challenged-by-self"],
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "cavalier-challenge-ac-penalty",
          label: `${label} (AC Penalty vs Non-Challenged)`,
          sourceTag: `${src}:ac-penalty`,
          selector: "ac",
          value: -2,
          bonusType: "penalty",
          predicate: ["self:mode:challenge", { not: "target:challenged-by-self" }],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 32. Weapon Training (Fighter)
  {
    id: "weapon-training",
    name: "Weapon Training",
    category: "class-mode",
    summary: "Fighter Weapon Training scaling +1..+4 untyped attack, damage, and CMB with chosen Fighter Weapon Group.",
    rulesetScope: "always",
    citation: CITE_CRB(56),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:weapon-training";
      const label = params?.label ?? "Weapon Training";
      const cite = CITE_CRB(56);
      const weaponPreds = optionalWeaponPredicates(params);
      const bonusValue: FlatModifierRule["value"] = params?.weaponTrainingBonus !== undefined
        ? params.weaponTrainingBonus
        : params?.classLevel !== undefined
          ? (params.classLevel >= 17 ? 4 : params.classLevel >= 13 ? 3 : params.classLevel >= 9 ? 2 : params.classLevel >= 5 ? 1 : 0)
          : {
            field: "class:fighter:level",
            brackets: [
              { start: 5, end: 8, value: 1 },
              { start: 9, end: 12, value: 2 },
              { start: 13, end: 16, value: 3 },
              { start: 17, value: 4 },
            ],
          };

      return [
        {
          key: "ChoiceSet",
          id: "weapon-training-choice",
          label,
          sourceTag: src,
          flag: "weaponTrainingGroup",
          prompt: "PF1.Choice.WeaponGroup",
          choices: { query: "weapon-groups" },
          adjustName: true,
          rollOptionPrefix: "self:weapon-training",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "weapon-training-bonus",
          label,
          sourceTag: src,
          selector: ["attack", "damage", "cmb", "cmd-disarm", "cmd-sunder"],
          value: params?.hasGlovesOfDueling
            ? (typeof bonusValue === "number" ? bonusValue + 2 : bonusValue)
            : bonusValue,
          bonusType: "untyped",
          predicate: weaponPreds,
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 33. Spell Combat (Magus)
  {
    id: "spell-combat",
    name: "Spell Combat",
    category: "class-mode",
    summary: "Full-round action to cast a spell and full-attack with a light/1H melee weapon at -2 to all melee attack rolls.",
    rulesetScope: "always",
    citation: CITE_UM(10),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:spell-combat";
      const label = params?.label ?? "Spell Combat";
      const cite = CITE_UM(10);

      return [
        {
          key: "RollOption",
          id: "spell-combat-toggle",
          label,
          sourceTag: src,
          domain: "attack",
          option: "self:mode:spell-combat",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "spell-combat-penalty",
          label: `${label} (Attack Penalty)`,
          sourceTag: `${src}:penalty`,
          selector: "melee-attack",
          value: -2,
          bonusType: "penalty",
          predicate: ["self:mode:spell-combat"],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 34. Flurry of Blows (Monk / Unchained Monk)
  {
    id: "flurry-of-blows",
    name: "Flurry of Blows",
    category: "class-mode",
    summary: "Grants extra full-BAB melee attacks (+1 at L1, +2 at L11 for Unchained Monk; -2 penalty for Chained Monk).",
    rulesetScope: "always",
    citation: CITE_UNCHAINED(15),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:flurry-of-blows";
      const label = params?.label ?? "Flurry of Blows";
      const style = params?.flurryStyle ?? "unchained";
      const cite = style === "chained" ? CITE_CRB(57) : CITE_UNCHAINED(15);

      const extraAttacksValue: FlatModifierRule["value"] = params?.classLevel !== undefined
        ? (params.classLevel >= 11 ? 2 : 1)
        : {
          field: "class:monk:level",
          brackets: [
            { start: 1, end: 10, value: 1 },
            { start: 11, value: 2 },
          ],
        };

      const rules: PF1RuleElementSource[] = [
        {
          key: "RollOption",
          id: "flurry-of-blows-toggle",
          label,
          sourceTag: src,
          domain: "melee-attack",
          option: "self:mode:flurry-of-blows",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "free",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "flurry-of-blows-extra-attacks",
          label: `${label} (Extra Attacks)`,
          sourceTag: `${src}:extra-attacks`,
          selector: "full-attack-extra-attacks",
          value: extraAttacksValue,
          bonusType: "untyped",
          predicate: ["self:mode:flurry-of-blows"],
          rulesetScope: scope,
          citation: cite,
        },
      ];

      if (style === "chained") {
        const monkLvl = classLevelExpr("monk", params);
        rules.push(
          {
            key: "FlatModifier",
            id: "flurry-of-blows-chained-bab-sub",
            label: `${label} (Chained Monk Full-Level BAB Substitution)`,
            sourceTag: `${src}:bab-sub`,
            selector: "melee-attack",
            value: `max(0, (${monkLvl}) - floor((${monkLvl}) * 3 / 4))`,
            bonusType: "untyped",
            predicate: ["self:mode:flurry-of-blows"],
            rulesetScope: scope,
            citation: CITE_CRB(57),
          },
          {
            key: "FlatModifier",
            id: "flurry-of-blows-chained-penalty",
            label: `${label} (Chained Penalty)`,
            sourceTag: `${src}:penalty`,
            selector: "melee-attack",
            value: -2,
            bonusType: "penalty",
            predicate: ["self:mode:flurry-of-blows"],
            rulesetScope: scope,
            citation: CITE_CRB(57),
          },
        );
      }

      return rules;
    },
  },

  // 35. Opportune Parry and Riposte (Swashbuckler — strict light/1H piercing melee weapon gate!)
  {
    id: "opportune-parry-riposte",
    name: "Opportune Parry and Riposte",
    category: "reaction",
    summary: "Spend 1 Panache to parry an incoming melee attack with a light or one-handed piercing melee weapon (strictly blocks Longbows/2H/slashing) and riposte as an immediate action.",
    rulesetScope: "always",
    citation: CITE_ACG(56),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:opportune-parry-riposte";
      const label = params?.label ?? "Opportune Parry and Riposte";
      const cite = CITE_ACG(56);

      const parryTrigger: ActionTriggerRule = {
        key: "ActionTrigger",
        id: "opportune-parry-trigger",
        label: `${label} (Parry)`,
        sourceTag: `${src}:parry`,
        event: "on-attack-roll",
        actionCost: "free",
        weaponPreconditions: {
          meleeOnly: true,
          handedness: ["light", "1h"],
          damageTypes: ["piercing"],
        },
        resourceCost: { poolTag: "panache", amount: 1 },
        outcome: {
          kind: "prompt-reaction",
          promptLabel: "Opportune Parry",
          opposedRoll: "attack",
          onSuccess: "negate-attack-and-enable-riposte",
        },
        rulesetScope: scope,
        citation: cite,
      };

      const riposteTrigger: ActionTriggerRule = {
        key: "ActionTrigger",
        id: "opportune-riposte-trigger",
        label: `${label} (Riposte)`,
        sourceTag: `${src}:riposte`,
        event: "on-attack-roll",
        actionCost: "immediate",
        weaponPreconditions: {
          meleeOnly: true,
          handedness: ["light", "1h"],
          damageTypes: ["piercing"],
        },
        predicate: ["self:parry-succeeded"],
        outcome: {
          kind: "prompt-reaction",
          promptLabel: "Opportune Riposte",
          opposedRoll: "attack",
          onSuccess: "counter-attack",
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [parryTrigger, riposteTrigger];
    },
  },

  /* ======================================================================== */
  /*  GROUP 3: Scaling Dice & Resource Pools (5 Templates)                    */
  /* ======================================================================== */

  // 36. Sneak Attack
  {
    id: "sneak-attack",
    name: "Sneak Attack",
    category: "scaling-pool",
    summary: "Scaling ceil(RogueLevel / 2) d6 precision damage (never multiplied on crit) when target is flanked or denied Dex to AC.",
    rulesetScope: "always",
    citation: CITE_CRB(68),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:sneak-attack";
      const label = params?.label ?? "Sneak Attack";
      const cite = CITE_CRB(68);
      const diceNumber: DamageDiceRule["diceNumber"] = params?.sneakAttackDice !== undefined
        ? params.sneakAttackDice
        : params?.classLevel !== undefined
          ? Math.max(1, Math.ceil(params.classLevel / 2))
          : "ceil(max(@classes.rogue.level, @classes.unchained_rogue.level, @classes.slayer.level) / 2)";

      return [
        {
          key: "RollOption",
          id: "sneak-attack-toggle",
          label,
          sourceTag: src,
          domain: "damage",
          option: "self:mode:sneak-attack",
          toggleable: true,
          defaultValue: params?.defaultActive ?? false,
          placement: "combat-dock",
          actionCost: "passive",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "DamageDice",
          id: "sneak-attack-dice",
          label,
          sourceTag: src,
          selector: "weapon-damage",
          diceNumber,
          dieSize: "d6",
          damageType: "precision",
          category: "precision",
          multiplyOnCrit: false,
          predicate: [{ or: ["self:mode:sneak-attack", "target:flanked", "target:denied-dex"] }],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 37. Alchemist Bombs
  {
    id: "alchemist-bombs",
    name: "Alchemist Bombs",
    category: "scaling-pool",
    summary: "Base 1d6 + Int mod (multiplied on crit) plus scaling (ceil(AlchemistLevel / 2) - 1)d6 extra energy dice (not multiplied on crit), splash damage, and daily bomb pool.",
    rulesetScope: "always",
    citation: CITE_APG(27),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:alchemist-bombs";
      const label = params?.label ?? "Alchemist Bombs";
      const alchLvl = classLevelExpr("alchemist", params);
      const dmgType = params?.energyType ?? "fire";
      const cite = CITE_APG(27);
      const extraDiceNumber: DamageDiceRule["diceNumber"] = params?.bombDice !== undefined
        ? Math.max(0, Math.floor(params.bombDice) - 1)
        : `max(0, ceil((${alchLvl}) / 2) - 1)`;

      const rules: PF1RuleElementSource[] = [
        {
          key: "DamageDice",
          id: "alchemist-bombs-base-dice",
          label: `${label} (${dmgType}, base)`,
          sourceTag: `${src}:dice:base`,
          selector: "bomb-damage",
          diceNumber: 1,
          dieSize: "d6",
          damageType: dmgType,
          category: "energy",
          multiplyOnCrit: true,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "DamageDice",
          id: "alchemist-bombs-dice",
          label: `${label} (${dmgType}, extra)`,
          sourceTag: `${src}:dice`,
          selector: "bomb-damage",
          diceNumber: extraDiceNumber,
          dieSize: "d6",
          damageType: dmgType,
          category: "energy",
          multiplyOnCrit: false,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "alchemist-bombs-int-dmg",
          label: `${label} (+Int Damage)`,
          sourceTag: `${src}:int-damage`,
          selector: "bomb-damage",
          value: "max(0, @abilities.int.mod)",
          bonusType: "untyped",
          abilitySource: "int",
          abilityDerivation: "untypedAbilityMod",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "alchemist-bombs-pool",
          label: `${label} (Daily Uses)`,
          sourceTag: `${src}:pool`,
          selector: "pool:alchemist-bombs",
          value: `(${alchLvl}) + max(0, @abilities.int.mod)`,
          bonusType: "untyped",
          rulesetScope: scope,
          citation: cite,
        },
      ];
      return rules;
    },
  },

  // 38. Channel Energy
  {
    id: "channel-energy",
    name: "Channel Energy",
    category: "scaling-pool",
    summary: "Scaling ceil(ClericLevel / 2) d6 positive/negative energy burst in a 30-ft Aura (Will half DC 10 + 1/2 Cleric + Cha) and 3 + Cha daily uses.",
    rulesetScope: "always",
    citation: CITE_CRB(40),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:channel-energy";
      const mode = params?.channelMode ?? "positive";
      const label = params?.label ?? `Channel Energy (${mode === "negative" ? "Negative" : "Positive"})`;
      const clericLvl = classLevelExpr("cleric", params);
      const cite = CITE_CRB(40);
      const diceNumber: DamageDiceRule["diceNumber"] = params?.channelDice !== undefined
        ? params.channelDice
        : `ceil((${clericLvl}) / 2)`;

      return [
        {
          key: "DamageDice",
          id: "channel-energy-dice",
          label,
          sourceTag: `${src}:dice`,
          selector: "channel-energy",
          diceNumber,
          dieSize: "d6",
          damageType: mode,
          category: "energy",
          multiplyOnCrit: false,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "channel-energy-pool",
          label: `${label} (Daily Uses)`,
          sourceTag: `${src}:pool`,
          selector: "pool:channel-energy",
          value: "max(0, 3 + @abilities.cha.mod)",
          bonusType: "untyped",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "Aura",
          id: "channel-energy-burst",
          label: `${label} (30-ft Burst)`,
          sourceTag: `${src}:aura`,
          slug: "channel-energy",
          radiusFt: 30,
          shape: "emanation",
          affects: "all",
          requiresLineOfEffect: true,
          effects: [
            {
              save: {
                type: "will",
                dc: `10 + floor((${clericLvl}) / 2) + @abilities.cha.mod`,
              },
            },
          ],
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  // 39. Kinetic Blast (with Elemental Overflow Burn Scaling)
  {
    id: "kinetic-blast",
    name: "Kinetic Blast",
    category: "scaling-pool",
    summary: "Scaling ceil(KineticistLevel / 2) d6 physical/energy blast with Con scaling and Elemental Overflow Burn attack/damage bonuses.",
    rulesetScope: "always",
    citation: CITE_OA(11),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:kinetic-blast";
      const kind = params?.blastKind ?? "physical";
      const dmgType = params?.blastDamageType ?? (kind === "energy" ? "fire" : "bludgeoning");
      const label = params?.label ?? `Kinetic Blast (${dmgType})`;
      const kinLvl = classLevelExpr("kineticist", params);
      const cite = CITE_OA(11);

      const overflowCap = `floor((${kinLvl}) / 3)`;
      const burnExpr = params?.burn !== undefined ? String(Math.max(0, Math.trunc(params.burn))) : "@self:burn";
      const overflowPred: PredicateStatement[] = params?.burn !== undefined
        ? []
        : [{ gte: ["self:burn", 1] }];

      return [
        {
          key: "DamageDice",
          id: "kinetic-blast-dice",
          label,
          sourceTag: `${src}:dice`,
          selector: "kinetic-blast-damage",
          diceNumber: `ceil((${kinLvl}) / 2)`,
          dieSize: "d6",
          damageType: dmgType,
          category: kind === "energy" ? "energy" : "weapon-base",
          multiplyOnCrit: true,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "kinetic-blast-con-damage",
          label: `${label} (Base Con Scaling)`,
          sourceTag: `${src}:con-damage`,
          selector: "kinetic-blast-damage",
          value: kind === "energy"
            ? "floor(@abilities.con.mod / 2)"
            : `@abilities.con.mod + ceil((${kinLvl}) / 2)`,
          bonusType: "untyped",
          abilitySource: "con",
          abilityDerivation: "untypedAbilityMod",
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "kinetic-blast-overflow-attack",
          label: "Elemental Overflow (Burn Attack)",
          sourceTag: `${src}:overflow-attack`,
          selector: "kinetic-blast-attack",
          value: `min(${burnExpr}, ${overflowCap})`,
          bonusType: "untyped",
          predicate: overflowPred,
          rulesetScope: scope,
          citation: CITE_OA(12),
        },
        {
          key: "FlatModifier",
          id: "kinetic-blast-overflow-damage",
          label: "Elemental Overflow (Burn Damage)",
          sourceTag: `${src}:overflow-damage`,
          selector: "kinetic-blast-damage",
          value: `2 * min(${burnExpr}, ${overflowCap})`,
          bonusType: "untyped",
          predicate: overflowPred,
          rulesetScope: scope,
          citation: CITE_OA(12),
        },
        {
          key: "FlatModifier",
          id: "kinetic-blast-burn-nonlethal",
          label: "Kineticist Burn (Nonlethal HP Cost)",
          sourceTag: `${src}:burn-nonlethal`,
          selector: "burn-nonlethal-damage",
          // OA p. 10: Burn deals 1 point of nonlethal damage per total CHARACTER level (not Kineticist class level).
          value: `(${burnExpr}) * (@details.level.value)`,
          bonusType: "untyped",
          predicate: overflowPred,
          rulesetScope: scope,
          citation: CITE_OA(11),
        },
      ];
    },
  },

  // 40. Lay on Hands
  {
    id: "lay-on-hands",
    name: "Lay on Hands",
    category: "scaling-pool",
    summary: "Scaling floor(PaladinLevel / 2) d6 positive healing (swift self, standard touch) with floor(PaladinLevel / 2) + Cha daily uses.",
    rulesetScope: "always",
    citation: CITE_CRB(61),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "class-feature:lay-on-hands";
      const label = params?.label ?? "Lay on Hands";
      const palLvl = classLevelExpr("paladin", params);
      const cite = CITE_CRB(61);
      const diceNumber: DamageDiceRule["diceNumber"] = params?.layOnHandsDice !== undefined
        ? params.layOnHandsDice
        : `floor((${palLvl}) / 2)`;

      return [
        {
          key: "DamageDice",
          id: "lay-on-hands-dice",
          label,
          sourceTag: `${src}:dice`,
          selector: "lay-on-hands",
          diceNumber,
          dieSize: "d6",
          damageType: "positive",
          category: "energy",
          multiplyOnCrit: false,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "lay-on-hands-pool",
          label: `${label} (Daily Uses)`,
          sourceTag: `${src}:pool`,
          selector: "pool:lay-on-hands",
          value: `max(1, floor((${palLvl}) / 2) + @abilities.cha.mod)`,
          bonusType: "untyped",
          rulesetScope: scope,
          citation: cite,
        },
      ];
    },
  },

  /* ======================================================================== */
  /*  GROUP 4: Core Buffs & Defenses (12 Templates)                           */
  /* ======================================================================== */

  // 41. Haste (Explicitly fixes RE-012 untyped vs dodge AC + attack + Reflex + extra full-BAB attack!)
  {
    id: "haste",
    name: "Haste",
    category: "core-buff",
    summary: "+1 untyped attack, +1 dodge AC, +1 dodge Reflex, +1 extra full-BAB attack on full attack, +30 ft enhancement land speed.",
    rulesetScope: "always",
    citation: CITE_CRB(293),
    fixesAuditIds: ["RE-012"],
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "spell:haste";
      const label = params?.label ?? "Haste";
      const cite = CITE_CRB(293);
      const pred = buffPredicate("self:buff:haste", params);

      const coreRules: FlatModifierRule[] = [
        {
          key: "FlatModifier",
          id: "haste-attack",
          label: `${label} (Attack)`,
          sourceTag: `${src}:attack`,
          selector: "attack",
          value: 1,
          bonusType: "untyped",
          predicate: pred,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "haste-ac",
          label: `${label} (Dodge AC)`,
          sourceTag: `${src}:ac`,
          selector: "ac",
          value: 1,
          bonusType: "dodge",
          predicate: pred,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "haste-ref",
          label: `${label} (Dodge Reflex)`,
          sourceTag: `${src}:ref`,
          selector: "ref",
          value: 1,
          bonusType: "dodge",
          predicate: pred,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "haste-extra-attack",
          label: `${label} (Extra Full-BAB Attack)`,
          sourceTag: `${src}:extra-attack`,
          selector: "full-attack-extra-attacks",
          value: 1,
          bonusType: "untyped",
          predicate: pred,
          rulesetScope: scope,
          citation: cite,
        },
        {
          key: "FlatModifier",
          id: "haste-speed",
          label: `${label} (Land Speed)`,
          sourceTag: `${src}:speed`,
          selector: "speed-land",
          value: 30,
          bonusType: "enhancement",
          predicate: pred,
          rulesetScope: scope,
          citation: cite,
        },
      ];

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "haste-effect-link",
        label,
        sourceTag: src,
        targetScope: "allies-in-template",
        applyOn: "cast",
        duration: { formula: clFormula(params), units: "round" },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: coreRules.map((r) => ({ ...r, predicate: [] })),
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:haste", label, cite, params), ...coreRules, link];
    },
  },

  // 42. Barkskin (naturalArmorEnhancement — cleanly shadows Amulet of Natural Armor!)
  {
    id: "barkskin",
    name: "Barkskin",
    category: "core-buff",
    summary: "+2 to +5 naturalArmorEnhancement bonus to AC (CL scaling; cleanly shadows Amulet of Natural Armor while stacking with racial naturalArmor).",
    rulesetScope: "always",
    citation: CITE_CRB(246),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "spell:barkskin";
      const label = params?.label ?? "Barkskin";
      const cite = CITE_CRB(246);
      const pred = buffPredicate("self:buff:barkskin", params);
      const cl = params?.casterLevel;
      const value: FlatModifierRule["value"] = cl !== undefined
        ? Math.min(5, 2 + Math.floor(Math.max(0, cl - 3) / 3))
        : "min(5, 2 + floor(max(0, @details.level.value - 3) / 3))";

      const mod: FlatModifierRule = {
        key: "FlatModifier",
        id: "barkskin-ac",
        label,
        sourceTag: src,
        selector: "ac",
        value,
        bonusType: "naturalArmorEnhancement",
        minFloor: 2,
        maxCap: 5,
        predicate: pred,
        rulesetScope: scope,
        citation: cite,
      };

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "barkskin-effect-link",
        label,
        sourceTag: src,
        targetScope: "target",
        applyOn: "cast",
        duration: { formula: `10 * (${clFormula(params)})`, units: "minute" },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: [{ ...mod, predicate: [] }],
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:barkskin", label, cite, params), mod, link];
    },
  },

  // 43. Stoneskin (DR 10/adamantine, min(150, 10*CL) pool)
  {
    id: "stoneskin",
    name: "Stoneskin",
    category: "core-buff",
    summary: "Grants DR 10/adamantine with a finite absorption pool of min(150, 10 * CL) HP.",
    rulesetScope: "always",
    citation: CITE_CRB(350),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "spell:stoneskin";
      const label = params?.label ?? "Stoneskin";
      const cite = CITE_CRB(350);
      const pred = buffPredicate("self:buff:stoneskin", params);
      const poolMax: ResistanceDRRule["poolMax"] = params?.casterLevel !== undefined
        ? Math.min(150, Math.max(10, 10 * Math.trunc(params.casterLevel)))
        : "min(150, 10 * @details.level.value)";

      const dr: ResistanceDRRule = {
        key: "ResistanceDR",
        id: "stoneskin-dr",
        label,
        sourceTag: src,
        kind: "dr",
        value: 10,
        bypass: { logic: "and", traits: ["adamantine"] },
        poolMax,
        stackingMode: "highest-only",
        predicate: pred,
        rulesetScope: scope,
        citation: cite,
      };

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "stoneskin-effect-link",
        label,
        sourceTag: src,
        targetScope: "target",
        applyOn: "cast",
        duration: { formula: `10 * (${clFormula(params)})`, units: "minute" },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: [{ ...dr, predicate: [] }],
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:stoneskin", label, cite, params), dr, link];
    },
  },

  // 44. Heroism (Base +2 morale / Greater +4 morale + fear immunity + CL temp HP)
  {
    id: "heroism",
    name: "Heroism",
    category: "core-buff",
    summary: "+2 morale bonus (+4 for Greater Heroism, plus fear immunity and CL temp HP) on attacks, saves, and skills.",
    rulesetScope: "always",
    citation: CITE_CRB(295),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const isGreater = params?.tier === "greater";
      const src = params?.sourceTag ?? (isGreater ? "spell:greater-heroism" : "spell:heroism");
      const label = params?.label ?? (isGreater ? "Heroism, Greater" : "Heroism");
      const cite = CITE_CRB(295);
      const pred = buffPredicate("self:buff:heroism", params);
      const bonus = isGreater ? 4 : 2;

      const buffRules: PF1RuleElementSource[] = [
        {
          key: "FlatModifier",
          id: "heroism-morale",
          label,
          sourceTag: src,
          selector: ["attack", "all-saves", "all-skills"],
          value: bonus,
          bonusType: "morale",
          predicate: pred,
          rulesetScope: scope,
          citation: cite,
        },
      ];

      if (isGreater) {
        buffRules.push(
          {
            key: "ResistanceDR",
            id: "greater-heroism-fear-immunity",
            label: `${label} (Fear Immunity)`,
            sourceTag: `${src}:fear-immunity`,
            kind: "immunity",
            conditionOrTraitImmunities: ["fear"],
            predicate: pred,
            rulesetScope: scope,
            citation: cite,
          },
          {
            key: "FlatModifier",
            id: "greater-heroism-temp-hp",
            label: `${label} (Temporary HP)`,
            sourceTag: `${src}:temp-hp`,
            selector: "temp-hp",
            value: `min(20, ${clFormula(params)})`,
            bonusType: "untyped",
            maxCap: 20,
            predicate: pred,
            rulesetScope: scope,
            citation: cite,
          },
        );
      }

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "heroism-effect-link",
        label,
        sourceTag: src,
        targetScope: "target",
        applyOn: "cast",
        duration: {
          formula: isGreater ? clFormula(params) : `10 * (${clFormula(params)})`,
          units: "minute",
        },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: buffRules.map((r) => ({ ...r, predicate: [] })),
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:heroism", label, cite, params), ...buffRules, link];
    },
  },

  // 45. Bless
  {
    id: "bless",
    name: "Bless",
    category: "core-buff",
    summary: "+1 morale bonus on attack rolls and saving throws against fear effects for all allies.",
    rulesetScope: "always",
    citation: CITE_CRB(249),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "spell:bless";
      const label = params?.label ?? "Bless";
      const cite = CITE_CRB(249);
      const pred = buffPredicate("self:buff:bless", params);

      const atkRule: FlatModifierRule = {
        key: "FlatModifier",
        id: "bless-attack",
        label: `${label} (Attack)`,
        sourceTag: `${src}:attack`,
        selector: "attack",
        value: 1,
        bonusType: "morale",
        predicate: pred,
        rulesetScope: scope,
        citation: cite,
      };

      const fearSaveRule: FlatModifierRule = {
        key: "FlatModifier",
        id: "bless-fear-saves",
        label: `${label} (Saves vs Fear)`,
        sourceTag: `${src}:saves`,
        selector: "all-saves",
        value: 1,
        bonusType: "morale",
        predicate: [...pred, "source:fear"],
        rulesetScope: scope,
        citation: cite,
      };

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "bless-effect-link",
        label,
        sourceTag: src,
        targetScope: "allies-in-template",
        applyOn: "cast",
        duration: { formula: clFormula(params), units: "minute" },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: [
            { ...atkRule, predicate: [] },
            { ...fearSaveRule, predicate: ["source:fear"] },
          ],
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:bless", label, cite, params), atkRule, fearSaveRule, link];
    },
  },

  // 46. Prayer
  {
    id: "prayer",
    name: "Prayer",
    category: "core-buff",
    summary: "+1 luck bonus on attack rolls, weapon damage rolls, saving throws, and skill checks.",
    rulesetScope: "always",
    citation: CITE_CRB(324),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "spell:prayer";
      const label = params?.label ?? "Prayer";
      const cite = CITE_CRB(324);
      const pred = buffPredicate("self:buff:prayer", params);

      const mod: FlatModifierRule = {
        key: "FlatModifier",
        id: "prayer-luck",
        label,
        sourceTag: src,
        selector: ["attack", "damage", "all-saves", "all-skills"],
        value: 1,
        bonusType: "luck",
        predicate: pred,
        rulesetScope: scope,
        citation: cite,
      };

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "prayer-effect-link",
        label,
        sourceTag: src,
        targetScope: "allies-in-template",
        applyOn: "cast",
        duration: { formula: clFormula(params), units: "round" },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: [{ ...mod, predicate: [] }],
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:prayer", label, cite, params), mod, link];
    },
  },

  // 47. Good Hope
  {
    id: "good-hope",
    name: "Good Hope",
    category: "core-buff",
    summary: "+2 morale bonus on saving throws, attack rolls, ability checks, skill checks, and weapon damage rolls.",
    rulesetScope: "always",
    citation: CITE_CRB(291),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "spell:good-hope";
      const label = params?.label ?? "Good Hope";
      const cite = CITE_CRB(291);
      const pred = buffPredicate("self:buff:good-hope", params);

      const mod: FlatModifierRule = {
        key: "FlatModifier",
        id: "good-hope-morale",
        label,
        sourceTag: src,
        selector: ["attack", "damage", "all-saves", "all-skills"],
        value: 2,
        bonusType: "morale",
        predicate: pred,
        rulesetScope: scope,
        citation: cite,
      };

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "good-hope-effect-link",
        label,
        sourceTag: src,
        targetScope: "allies-in-template",
        applyOn: "cast",
        duration: { formula: clFormula(params), units: "minute" },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: [{ ...mod, predicate: [] }],
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:good-hope", label, cite, params), mod, link];
    },
  },

  // 48. Divine Favor (Personal-range luck bonus)
  {
    id: "divine-favor",
    name: "Divine Favor",
    category: "core-buff",
    summary: "Personal-range +1 per 3 CL (min +1, max +3) luck bonus on attack and weapon damage rolls.",
    rulesetScope: "always",
    citation: CITE_CRB(272),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "spell:divine-favor";
      const label = params?.label ?? "Divine Favor";
      const cite = CITE_CRB(272);
      const pred = buffPredicate("self:buff:divine-favor", params);
      const value: FlatModifierRule["value"] = params?.casterLevel !== undefined
        ? Math.min(3, Math.max(1, Math.floor(params.casterLevel / 3)))
        : "clamp(floor(@details.level.value / 3), 1, 3)";

      const mod: FlatModifierRule = {
        key: "FlatModifier",
        id: "divine-favor-luck",
        label,
        sourceTag: src,
        selector: ["attack", "damage"],
        value,
        bonusType: "luck",
        minFloor: 1,
        maxCap: 3,
        predicate: pred,
        rulesetScope: scope,
        citation: cite,
      };

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "divine-favor-effect-link",
        label,
        sourceTag: src,
        targetScope: "self",
        personalRangeGuard: true,
        applyOn: "cast",
        duration: { formula: "1", units: "minute" },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: [{ ...mod, predicate: [] }],
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:divine-favor", label, cite, params), mod, link];
    },
  },

  // 49. Shield of Faith
  {
    id: "shield-of-faith",
    name: "Shield of Faith",
    category: "core-buff",
    summary: "+2 deflection bonus to AC (+1 per 6 CL, cap +5 at CL 18).",
    rulesetScope: "always",
    citation: CITE_CRB(342),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "spell:shield-of-faith";
      const label = params?.label ?? "Shield of Faith";
      const cite = CITE_CRB(342);
      const pred = buffPredicate("self:buff:shield-of-faith", params);
      const value: FlatModifierRule["value"] = params?.casterLevel !== undefined
        ? Math.min(5, 2 + Math.floor(Math.max(0, params.casterLevel) / 6))
        : "min(5, 2 + floor(@details.level.value / 6))";

      const mod: FlatModifierRule = {
        key: "FlatModifier",
        id: "shield-of-faith-ac",
        label,
        sourceTag: src,
        selector: "ac",
        value,
        bonusType: "deflection",
        minFloor: 2,
        maxCap: 5,
        predicate: pred,
        rulesetScope: scope,
        citation: cite,
      };

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "shield-of-faith-effect-link",
        label,
        sourceTag: src,
        targetScope: "target",
        applyOn: "cast",
        duration: { formula: clFormula(params), units: "minute" },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: [{ ...mod, predicate: [] }],
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:shield-of-faith", label, cite, params), mod, link];
    },
  },

  // 50. Mage Armor
  {
    id: "mage-armor",
    name: "Mage Armor",
    category: "core-buff",
    summary: "+4 armor bonus to AC (force effect, 1 hour/CL; non-stacking with worn armor).",
    rulesetScope: "always",
    citation: CITE_CRB(308),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "spell:mage-armor";
      const label = params?.label ?? "Mage Armor";
      const cite = CITE_CRB(308);
      const pred = buffPredicate("self:buff:mage-armor", params);

      const mod: FlatModifierRule = {
        key: "FlatModifier",
        id: "mage-armor-ac",
        label,
        sourceTag: src,
        selector: "ac",
        value: 4,
        bonusType: "armor",
        predicate: pred,
        rulesetScope: scope,
        citation: cite,
      };

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "mage-armor-effect-link",
        label,
        sourceTag: src,
        targetScope: "target",
        applyOn: "cast",
        duration: { formula: clFormula(params), units: "hour" },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: [{ ...mod, predicate: [] }],
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:mage-armor", label, cite, params), mod, link];
    },
  },

  // 51. Greater Magic Weapon
  {
    id: "greater-magic-weapon",
    name: "Greater Magic Weapon",
    category: "core-buff",
    summary: "+1 per 4 CL (min +1, max +5) enhancement bonus to weapon attack and damage (non-stacking with existing enhancement).",
    rulesetScope: "always",
    citation: CITE_CRB(309),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "spell:greater-magic-weapon";
      const label = params?.label ?? "Greater Magic Weapon";
      const cite = CITE_CRB(309);
      const pred = [...buffPredicate("self:buff:greater-magic-weapon", params), ...optionalWeaponPredicates(params)];
      const value: FlatModifierRule["value"] = params?.enhancementBonus !== undefined
        ? Math.min(5, Math.max(1, Math.trunc(params.enhancementBonus)))
        : params?.casterLevel !== undefined
          ? Math.min(5, Math.max(1, Math.floor(params.casterLevel / 4)))
          : "clamp(floor(@details.level.value / 4), 1, 5)";

      const mod: FlatModifierRule = {
        key: "FlatModifier",
        id: "greater-magic-weapon-enh",
        label,
        sourceTag: src,
        selector: ["attack", "damage"],
        value,
        bonusType: "enhancement",
        minFloor: 1,
        maxCap: 5,
        predicate: pred,
        rulesetScope: scope,
        citation: cite,
      };

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "greater-magic-weapon-effect-link",
        label,
        sourceTag: src,
        targetScope: "target",
        applyOn: "cast",
        duration: { formula: clFormula(params), units: "hour" },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: [{ ...mod, predicate: [] }],
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:greater-magic-weapon", label, cite, params), mod, link];
    },
  },

  // 52. Protection from Energy
  {
    id: "protection-from-energy",
    name: "Protection from Energy",
    category: "core-buff",
    summary: "Absorbs chosen energy damage up to a finite pool of min(120, 12 * CL) HP.",
    rulesetScope: "always",
    citation: CITE_CRB(327),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "spell:protection-from-energy";
      const energy: EnergyDamageType = params?.energyType ?? "fire";
      const label = params?.label ?? `Protection from Energy (${energy})`;
      const cite = CITE_CRB(327);
      const pred = buffPredicate("self:buff:protection-from-energy", params);
      const pool: ResistanceDRRule["poolMax"] = params?.casterLevel !== undefined
        ? Math.min(120, Math.max(12, 12 * Math.trunc(params.casterLevel)))
        : "min(120, 12 * @details.level.value)";

      const choice: ChoiceSetRule = {
        key: "ChoiceSet",
        id: "protection-from-energy-choice",
        label: "Energy Type",
        sourceTag: src,
        flag: "protectionEnergyType",
        prompt: "PF1.Choice.EnergyType",
        choices: { query: "energy-types" },
        rollOptionPrefix: "self:protection-energy",
        rulesetScope: scope,
        citation: cite,
      };

      const resist: ResistanceDRRule = {
        key: "ResistanceDR",
        id: "protection-from-energy-pool",
        label,
        sourceTag: src,
        kind: "energy-resistance",
        value: pool,
        energyTypes: [energy],
        poolMax: pool,
        stackingMode: "highest-only",
        predicate: pred,
        rulesetScope: scope,
        citation: cite,
      };

      const link: SpellEffectLinkRule = {
        key: "SpellEffectLink",
        id: "protection-from-energy-effect-link",
        label,
        sourceTag: src,
        targetScope: "target",
        applyOn: "cast",
        duration: { formula: `10 * (${clFormula(params)})`, units: "minute" },
        inlineEffect: {
          name: label,
          subType: "spell",
          rules: [{ ...resist, predicate: [] }],
        },
        rulesetScope: scope,
        citation: cite,
      };

      return [...maybeBuffToggle("self:buff:protection-from-energy", label, cite, params), choice, resist, link];
    },
  },

  /* ======================================================================== */
  /*  GROUP 5: Full Metamagic Suite (13 Templates)                            */
  /* ======================================================================== */

  // 53. Empower Spell
  {
    id: "metamagic-empower",
    name: "Empower Spell",
    category: "metamagic",
    summary: "+2 slot level; increases variable numeric spell effects by 50% (1.5x).",
    rulesetScope: "always",
    citation: CITE_CRB(122),
    build: (params) => {
      const rule: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-empower",
        label: params?.label ?? "Empower Spell",
        sourceTag: params?.sourceTag ?? "feat:empower-spell",
        metamagicId: "empower",
        slotLevelAdjust: 2,
        spontaneousCastingTime: "full-round",
        effects: { damageDiceMultiplier: 1.5 },
        rulesetScope: params?.rulesetScope ?? "always",
        citation: CITE_CRB(122),
      };
      return [rule];
    },
  },

  // 54. Maximize Spell
  {
    id: "metamagic-maximize",
    name: "Maximize Spell",
    category: "metamagic",
    summary: "+3 slot level; maximizes all variable numeric dice of the spell.",
    rulesetScope: "always",
    citation: CITE_CRB(130),
    build: (params) => {
      const rule: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-maximize",
        label: params?.label ?? "Maximize Spell",
        sourceTag: params?.sourceTag ?? "feat:maximize-spell",
        metamagicId: "maximize",
        slotLevelAdjust: 3,
        spontaneousCastingTime: "full-round",
        effects: { maximizeVariableDice: true },
        rulesetScope: params?.rulesetScope ?? "always",
        citation: CITE_CRB(130),
      };
      return [rule];
    },
  },

  // 55. Quicken Spell (Spontaneous Swift override!)
  {
    id: "metamagic-quicken",
    name: "Quicken Spell",
    category: "metamagic",
    summary: "+4 slot level; casts spell as a swift action (overrides spontaneous full-round metamagic rule).",
    rulesetScope: "always",
    citation: CITE_CRB(132),
    build: (params) => {
      const rule: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-quicken",
        label: params?.label ?? "Quicken Spell",
        sourceTag: params?.sourceTag ?? "feat:quicken-spell",
        metamagicId: "quicken",
        slotLevelAdjust: 4,
        spontaneousCastingTime: "swift",
        specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
        effects: {},
        rulesetScope: params?.rulesetScope ?? "always",
        citation: CITE_CRB(132),
      };
      return [rule];
    },
  },

  // 56. Extend Spell
  {
    id: "metamagic-extend",
    name: "Extend Spell",
    category: "metamagic",
    summary: "+1 slot level; doubles spell duration (2x).",
    rulesetScope: "always",
    citation: CITE_CRB(123),
    build: (params) => {
      const rule: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-extend",
        label: params?.label ?? "Extend Spell",
        sourceTag: params?.sourceTag ?? "feat:extend-spell",
        metamagicId: "extend",
        slotLevelAdjust: 1,
        spontaneousCastingTime: "full-round",
        effects: { durationMultiplier: 2 },
        rulesetScope: params?.rulesetScope ?? "always",
        citation: CITE_CRB(123),
      };
      return [rule];
    },
  },

  // 57. Persistent Spell
  {
    id: "metamagic-persistent",
    name: "Persistent Spell",
    category: "metamagic",
    summary: "+2 slot level; targets that succeed on their initial saving throw must roll a second save.",
    rulesetScope: "always",
    citation: CITE_APG(167),
    build: (params) => {
      const rule: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-persistent",
        label: params?.label ?? "Persistent Spell",
        sourceTag: params?.sourceTag ?? "feat:persistent-spell",
        metamagicId: "persistent",
        slotLevelAdjust: 2,
        spontaneousCastingTime: "full-round",
        effects: { saveRerollOnPass: true },
        rulesetScope: params?.rulesetScope ?? "always",
        citation: CITE_APG(167),
      };
      return [rule];
    },
  },

  // 58. Dazing Spell
  {
    id: "metamagic-dazing",
    name: "Dazing Spell",
    category: "metamagic",
    summary: "+3 slot level; creatures taking damage from the spell are dazed for rounds equal to the spell's original level on a failed save.",
    rulesetScope: "always",
    citation: CITE_APG(155),
    build: (params) => {
      const rule: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-dazing",
        label: params?.label ?? "Dazing Spell",
        sourceTag: params?.sourceTag ?? "feat:dazing-spell",
        metamagicId: "dazing",
        slotLevelAdjust: 3,
        spontaneousCastingTime: "full-round",
        effects: {
          addConditionOnFail: {
            conditionId: "dazed",
            durationFormula: "@spell.level",
          },
        },
        rulesetScope: params?.rulesetScope ?? "always",
        citation: CITE_APG(155),
      };
      return [rule];
    },
  },

  // 59. Rime Spell
  {
    id: "metamagic-rime",
    name: "Rime Spell",
    category: "metamagic",
    summary: "+1 slot level (cold spells only); creatures damaged by the cold spell are entangled for rounds equal to original spell level.",
    rulesetScope: "always",
    citation: CITE_UM(153),
    build: (params) => {
      const rule: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-rime",
        label: params?.label ?? "Rime Spell",
        sourceTag: params?.sourceTag ?? "feat:rime-spell",
        metamagicId: "rime",
        slotLevelAdjust: 1,
        spontaneousCastingTime: "full-round",
        predicate: ["spell:descriptor:cold"],
        effects: {
          addConditionOnFail: {
            conditionId: "entangled",
            durationFormula: "@spell.level",
          },
        },
        rulesetScope: params?.rulesetScope ?? "always",
        citation: CITE_UM(153),
      };
      return [rule];
    },
  },

  // 60. Solid Shadows
  {
    id: "metamagic-solid-shadows",
    name: "Solid Shadows",
    category: "metamagic",
    summary: "+1 slot level (shadow spells only); increases shadow spell reality by +20% (+0.2).",
    rulesetScope: "always",
    citation: CITE_UM(155),
    build: (params) => {
      const rule: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-solid-shadows",
        label: params?.label ?? "Solid Shadows",
        sourceTag: params?.sourceTag ?? "feat:solid-shadows",
        metamagicId: "solid-shadows",
        slotLevelAdjust: 1,
        spontaneousCastingTime: "full-round",
        predicate: ["spell:subschool:shadow"],
        effects: { realityBonus: 0.2 },
        rulesetScope: params?.rulesetScope ?? "always",
        citation: CITE_UM(155),
      };
      return [rule];
    },
  },

  // 61. Fleeting Spell
  {
    id: "metamagic-fleeting",
    name: "Fleeting Spell",
    category: "metamagic",
    summary: "+0 slot level; halves duration (0.5x) and allows dismissing the spell as a swift action.",
    rulesetScope: "always",
    citation: CITE_UI(153),
    build: (params) => {
      const rule: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-fleeting",
        label: params?.label ?? "Fleeting Spell",
        sourceTag: params?.sourceTag ?? "feat:fleeting-spell",
        metamagicId: "fleeting",
        slotLevelAdjust: 0,
        spontaneousCastingTime: "unchanged",
        effects: { durationMultiplier: 0.5, dismissAsSwift: true },
        rulesetScope: params?.rulesetScope ?? "always",
        citation: CITE_UI(153),
      };
      return [rule];
    },
  },

  // 62. Conceal Spell
  {
    id: "metamagic-conceal",
    name: "Conceal Spell",
    category: "metamagic",
    summary: "+0 slot level; conceals spellcasting via Bluff/Sleight of Hand/Disguise vs observer Perception/Sense Motive/Spellcraft.",
    rulesetScope: "always",
    citation: CITE_UI(146),
    build: (params) => {
      const rule: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-conceal",
        label: params?.label ?? "Conceal Spell",
        sourceTag: params?.sourceTag ?? "feat:conceal-spell",
        metamagicId: "conceal",
        slotLevelAdjust: 0,
        spontaneousCastingTime: "unchanged",
        effects: {
          concealOpposedCheck: {
            casterSkills: ["blf", "slt", "dis"],
            observerSkills: ["per", "sen", "spl"],
          },
        },
        rulesetScope: params?.rulesetScope ?? "always",
        citation: CITE_UI(146),
      };
      return [rule];
    },
  },

  // 63. Heighten Spell
  {
    id: "metamagic-heighten",
    name: "Heighten Spell",
    category: "metamagic",
    summary: "+N slot level (1..8); raises the spell's actual effective level and save DC by +N.",
    rulesetScope: "always",
    citation: CITE_CRB(126),
    build: (params) => {
      const increase = Math.min(8, Math.max(1, Math.trunc(params?.heightenIncrease ?? 1)));
      const rule: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-heighten",
        label: params?.label ?? `Heighten Spell (+${increase})`,
        sourceTag: params?.sourceTag ?? "feat:heighten-spell",
        metamagicId: "heighten",
        slotLevelAdjust: increase,
        spontaneousCastingTime: "full-round",
        effects: { dcDelta: increase },
        rulesetScope: params?.rulesetScope ?? "always",
        citation: CITE_CRB(126),
      };
      return [rule];
    },
  },

  // 64. Selective Spell
  {
    id: "metamagic-selective",
    name: "Selective Spell",
    category: "metamagic",
    summary: "+1 slot level; excludes up to casting-ability-modifier targets from an instantaneous area-of-effect spell.",
    rulesetScope: "always",
    citation: CITE_APG(169),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const src = params?.sourceTag ?? "feat:selective-spell";
      const label = params?.label ?? "Selective Spell";
      const cite = CITE_APG(169);

      const meta: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-selective",
        label,
        sourceTag: src,
        metamagicId: "selective",
        slotLevelAdjust: 1,
        spontaneousCastingTime: "full-round",
        effects: {},
        rulesetScope: scope,
        citation: cite,
      };

      const excluded: FlatModifierRule = {
        key: "FlatModifier",
        id: "metamagic-selective-targets",
        label: `${label} (Excluded Targets)`,
        sourceTag: `${src}:excluded`,
        selector: "spell-selective-excluded-targets",
        value: params?.selectiveTargets !== undefined
          ? Math.max(1, Math.trunc(params.selectiveTargets))
          : "max(1, @abilities.int.mod)",
        bonusType: "untyped",
        rulesetScope: scope,
        citation: cite,
      };

      return [meta, excluded];
    },
  },

  // 65. Reach Spell
  {
    id: "metamagic-reach",
    name: "Reach Spell",
    category: "metamagic",
    summary: "+1 to +3 slot level; steps spell range category up by 1 to 3 bands (Touch -> Close -> Medium -> Long).",
    rulesetScope: "always",
    citation: CITE_APG(168),
    build: (params) => {
      const scope = params?.rulesetScope ?? "always";
      const steps = Math.min(3, Math.max(1, Math.trunc(params?.reachSteps ?? 1))) as 1 | 2 | 3;
      const src = params?.sourceTag ?? "feat:reach-spell";
      const label = params?.label ?? `Reach Spell (+${steps})`;
      const cite = CITE_APG(168);

      const meta: MetamagicModifierRule = {
        key: "MetamagicModifier",
        id: "metamagic-reach",
        label,
        sourceTag: src,
        metamagicId: "reach",
        slotLevelAdjust: steps,
        spontaneousCastingTime: "full-round",
        effects: {},
        rulesetScope: scope,
        citation: cite,
      };

      const rangeStep: FlatModifierRule = {
        key: "FlatModifier",
        id: "metamagic-reach-steps",
        label: `${label} (Range Category Steps)`,
        sourceTag: `${src}:steps`,
        selector: "spell-range-steps",
        value: steps,
        bonusType: "untyped",
        rulesetScope: scope,
        citation: cite,
      };

      return [meta, rangeStep];
    },
  },
];

const REGISTRY_RECORD = {} as Record<CoreTemplateId, CoreRuleTemplateDefinition>;
for (let i = 0; i < TEMPLATE_ENTRIES.length; i += 1) {
  const entry = TEMPLATE_ENTRIES[i]!;
  REGISTRY_RECORD[entry.id] = Object.freeze(entry);
}

/**
 * Frozen canonical registry of all 65 core PF1e Rule Element templates.
 */
export const CORE_MECHANICS_TEMPLATES: Readonly<Record<CoreTemplateId, CoreRuleTemplateDefinition>> =
  Object.freeze(REGISTRY_RECORD);

/**
 * List all registered core template IDs in canonical declaration order.
 */
export function listCoreTemplateIds(): readonly CoreTemplateId[] {
  return CORE_TEMPLATE_IDS;
}

/**
 * Retrieve metadata and factory definition for a core template ID, or `undefined` if unknown.
 */
export function getCoreTemplate(id: string): CoreRuleTemplateDefinition | undefined {
  if (!Object.prototype.hasOwnProperty.call(CORE_MECHANICS_TEMPLATES, id)) {
    return undefined;
  }
  return CORE_MECHANICS_TEMPLATES[id as CoreTemplateId];
}

/**
 * Instantiate a validated array of PF1e Rule Elements from a core template ID and optional parameters.
 */
export function instantiateCoreTemplate(
  id: CoreTemplateId | string,
  params?: CoreTemplateParams,
): PF1RuleElementSource[] {
  const definition = getCoreTemplate(id);
  if (!definition) {
    throw new Error(`Unknown PF1e-Next core template ID: "${id}"`);
  }
  return definition.build(params);
}
