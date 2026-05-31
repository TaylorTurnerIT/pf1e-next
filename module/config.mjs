/**
 * Global Configuration
 *
 * Various configuration options for establishing house rules or homebrew.
 * These may be adjusted to influence the system's behaviour during runtime.
 *
 * Includes various formula, values, lookup tables, labels, etc.
 *
 * Translations keys are almost always replaced by their proper translation when the system is loaded.
 *
 * The values here are accessible via `pf1.config` at runtime.
 *
 * @module
 */

/**
 * The set of Ability Scores used within the system
 *
 * @enum {string}
 */
export const abilities = /** @type {const} */ ({
  str: "PF1.AbilityScores.str.Label",
  dex: "PF1.AbilityScores.dex.Label",
  con: "PF1.AbilityScores.con.Label",
  int: "PF1.AbilityScores.int.Label",
  wis: "PF1.AbilityScores.wis.Label",
  cha: "PF1.AbilityScores.cha.Label",
});

/**
 * The set of Ability Scores used within the system in short form
 */
export const abilitiesShort = /** @type {const} */ ({
  str: "PF1.AbilityScores.str.Short",
  dex: "PF1.AbilityScores.dex.Short",
  con: "PF1.AbilityScores.con.Short",
  int: "PF1.AbilityScores.int.Short",
  wis: "PF1.AbilityScores.wis.Short",
  cha: "PF1.AbilityScores.cha.Short",
});

/**
 * Physical ability scores
 */
export const physicalAbilityScores = new Set(/** @type {const} */ (["str", "dex", "con"]));

/**
 * Mental ability scores
 */
export const mentalAbilityScores = new Set(/** @type {const} */ (["int", "wis", "cha"]));

/**
 * The point cost to increase an ability score using Point Buy
 */
export const abilityCost = /** @type {const} */ ({
  7: -4,
  8: -2,
  9: -1,
  10: 0,
  11: 1,
  12: 2,
  13: 3,
  14: 5,
  15: 7,
  16: 10,
  17: 13,
  18: 17,
});

/**
 * Point buy calculator.
 */
export const pointBuy = /** @type {const} */ ({
  low: { label: "PF1.Application.PointBuy.Type.low", points: 10 },
  standard: { label: "PF1.Application.PointBuy.Type.standard", points: 15 },
  high: { label: "PF1.Application.PointBuy.Type.high", points: 20 },
  epic: { label: "PF1.Application.PointBuy.Type.epic", points: 25 },
});

/**
 * At which levels you receive how many new ability points.
 */
export const levelAbilityScores = /** @type {const} */ ({
  4: 1,
  8: 1,
  12: 1,
  16: 1,
  20: 1,
});

/**
 * How many points are assigned per choice.
 *
 * For homebrew support.
 *
 * @type {number}
 */
export const levelAbilityScoreMult = 1;

/**
 * At which mythic tiers you receive how many new ability points.
 */
export const tierAbilityScores = /** @type {const} */ ({
  2: 2,
  4: 2,
  6: 2,
  8: 2,
  10: 2,
});

/**
 * How many points are assigned per choice.
 *
 * @type {number}
 */
export const tierAbilityScoreMult = 2;

/**
 * Valid hit die sizes.
 */
export const hitDieSizes = /** @type {const} */ ([6, 8, 10, 12]);

/**
 * Item data for the feature associated with ability scores gained from leveling.
 */
export const levelAbilityScoreFeature = /** @type {const} */ ({
  img: "systems/pf1/icons/skills/affliction_10.jpg",
  name: "PF1.LevelUp.AbilityScore.Item.Name",
  system: {
    description: {
      value: "PF1.LevelUp.AbilityScore.Item.Desc",
    },
    subType: "misc",
  },
  type: "feat",
});

/**
 * The set of Saving Throws
 */
export const savingThrows = /** @type {const} */ ({
  fort: {
    label: "PF1.SavingThrow.fort",
    ability: "con",
  },
  ref: {
    label: "PF1.SavingThrow.ref",
    ability: "dex",
  },
  will: {
    label: "PF1.SavingThrow.will",
    ability: "wis",
  },
});

/**
 * The types of classes
 */
export const classTypes = /** @type {const} */ ({
  base: "PF1.Subtypes.Item.class.base.one",
  prestige: "PF1.Subtypes.Item.class.prestige.one",
  npc: "PF1.Subtypes.Item.class.npc.one",
  racial: "PF1.Subtypes.Item.class.racial.one",
  mythic: "PF1.Subtypes.Item.class.mythic.one",
});

/**
 * Valid options for a class's BAB progression
 */
export const classBAB = /** @type {const} */ ({
  low: "PF1.Low",
  med: "PF1.Medium",
  high: "PF1.High",
  custom: "PF1.Custom",
});

/**
 * Valid options for a class's saving throw bonus progression
 */
export const classSavingThrows = /** @type {const} */ ({
  low: "PF1.Poor",
  high: "PF1.Good",
  custom: "PF1.Custom",
});

/**
 * The formulae for BAB progressions
 */
export const classBABFormulas = /** @type {const} */ ({
  low: "floor(@hitDice * 0.5)",
  med: "floor(@hitDice * 0.75)",
  high: "@hitDice",
  custom: "0",
});

/**
 * Fractional Bonuses BAB Formulas
 */
export const classFractionalBABFormulas = /** @type {const} */ ({
  low: "@hitDice * 0.5", // 1/2
  med: "@hitDice * 0.75", // 3/4
  high: "@hitDice", // 1/1
  custom: "0",
});

/**
 * The formulae for saving throw progressions by class type
 *
 * Due to need to resolve these very early on, only special `@hitDice` and `@level` variables are available for these formulas, and these refer to the class item solely, not total.
 *
 * {@link pf1.models.item.ClassModel ClassModel} is responsible for calculating these and applying the results.
 */
export const classSavingThrowFormulas = /** @type {const} */ ({
  base: {
    low: "floor(@hitDice / 3)",
    high: "2 + floor(@hitDice / 2)",
  },
  prestige: {
    low: "floor((1 + @hitDice) / 3)",
    high: "floor((1 + @hitDice) / 2)",
  },
  npc: {
    low: "floor(@hitDice / 3)",
    high: "2 + floor(@hitDice / 2)",
  },
  racial: {
    low: "floor(@hitDice / 3)",
    high: "2 + floor(@hitDice / 2)",
  },
  mythic: {
    low: "0",
    high: "0",
  },
  custom: {
    low: "0",
    high: "0",
  },
});

/**
 * Saving throw formulae used with Fractional Base Bonuses.
 *
 * @see {@link classSavingThrowFormulas}
 */
export const classFractionalSavingThrowFormulas = /** @type {const} */ ({
  goodSaveBonus: "2",
  base: {
    low: "@hitDice / 3",
    high: "@hitDice / 2",
    goodSave: true,
  },
  prestige: {
    low: "@hitDice / 3",
    high: "@hitDice / 2",
    goodSave: true,
  },
  npc: {
    low: "@hitDice / 3",
    high: "@hitDice / 2",
    goodSave: true,
  },
  racial: {
    low: "@hitDice / 3",
    high: "@hitDice / 2",
    goodSave: true,
  },
  mythic: {
    low: "0",
    high: "0",
  },
  custom: {
    low: "0",
    high: "0",
  },
});

/**
 * The choices available for favoured class bonuses
 */
export const favouredClassBonuses = /** @type {const} */ ({
  hp: "PF1.FavouredClass.hp.many",
  skill: "PF1.FavouredClass.skill.many",
  alt: "PF1.FavouredClass.alt.many",
});

/**
 * Icons used for favoured class bonus choices
 */
export const favouredClassBonusIcons = /** @type {const} */ ({
  hp: "fa-solid fa-heartbeat",
  skill: "fa-solid fa-wrench",
  alt: "fa-solid fa-tag",
});

/**
 * The set of Armor Classes
 */
export const ac = /** @type {const} */ ({
  normal: "PF1.AC.Abbr",
  touch: "PF1.AC.Touch.Label",
  flatFooted: "PF1.AC.FF.Label",
});

/* -------------------------------------------- */

/**
 * Character alignment options
 */
export const alignments = /** @type {const} */ ({
  lg: "PF1.Alignments.lg",
  ng: "PF1.Alignments.ng",
  cg: "PF1.Alignments.cg",
  ln: "PF1.Alignments.ln",
  tn: "PF1.Alignments.tn",
  cn: "PF1.Alignments.cn",
  le: "PF1.Alignments.le",
  ne: "PF1.Alignments.ne",
  ce: "PF1.Alignments.ce",
});

/**
 * Character alignment options in their short form
 */
export const alignmentsShort = /** @type {const} */ ({
  lg: "PF1.Alignments.Short.lg",
  ng: "PF1.Alignments.Short.ng",
  cg: "PF1.Alignments.Short.cg",
  ln: "PF1.Alignments.Short.ln",
  tn: "PF1.Alignments.Short.tn",
  cn: "PF1.Alignments.Short.cn",
  le: "PF1.Alignments.Short.le",
  ne: "PF1.Alignments.Short.ne",
  ce: "PF1.Alignments.Short.ce",
});

/**
 * Extra damage reduction types
 *
 * @alpha
 */
export const damageResistances = /** @type {const} */ ({
  lawful: "PF1.Alignments.l",
  chaotic: "PF1.Alignments.c",
  good: "PF1.Alignments.g",
  evil: "PF1.Alignments.e",
});

/* -------------------------------------------- */

/**
 * The set of Armor Proficiencies which a character may have
 */
export const armorProficiencies = /** @type {const} */ ({
  lgt: "PF1.Proficiency.Armor.light",
  med: "PF1.Proficiency.Armor.medium",
  hvy: "PF1.Proficiency.Armor.heavy",
  shl: "PF1.Proficiency.Armor.shield",
  twr: "PF1.Proficiency.Armor.tower",
});

/**
 * The set of broad Weapon Proficiencies a character may have
 */
export const weaponProficiencies = /** @type {const} */ ({
  simple: "PF1.Proficiency.Weapon.simple",
  martial: "PF1.Proficiency.Weapon.martial",
  firearm: "PF1.Proficiency.Weapon.firearm",
  siege: "PF1.Proficiency.Weapon.siege",
  heavy: "PF1.Proficiency.Weapon.heavy",
});

/* -------------------------------------------- */

/**
 * This describes the ways that an ability can be activated.
 */
export const abilityActivationTypes = /** @type {const} */ ({
  nonaction: "PF1.Activation.Types.nonaction.one",
  passive: "PF1.Activation.Types.passive.one",
  free: "PF1.Activation.Types.free.one",
  swift: "PF1.Activation.Types.swift.one",
  immediate: "PF1.Activation.Types.immediate.one",
  move: "PF1.Activation.Types.move.one",
  standard: "PF1.Activation.Types.standard.one",
  full: "PF1.Activation.Types.fullRound.one",
  attack: "PF1.Activation.Types.attack.one",
  aoo: "PF1.Activation.Types.aoo.one",
  round: "PF1.Activation.Types.round.one",
  minute: "PF1.Activation.Types.minute.one",
  hour: "PF1.Activation.Types.hour.one",
  special: "PF1.Activation.Types.special.one",
});

/**
 * This describes plurals for activation types.
 */
export const abilityActivationTypesPlurals = /** @type {const} */ ({
  free: "PF1.Activation.Types.free.many",
  swift: "PF1.Activation.Types.swift.many",
  immediate: "PF1.Activation.Types.immediate.many",
  move: "PF1.Activation.Types.move.many",
  standard: "PF1.Activation.Types.standard.many",
  full: "PF1.Activation.Types.fullRound.many",
  attack: "PF1.Activation.Types.attack.many",
  round: "PF1.Activation.Types.round.many",
  minute: "PF1.Activation.Types.minute.many",
  hour: "PF1.Activation.Types.hour.many",
});

/**
 * This describes the ways that an ability can be activated when using
 * Unchained rules.
 */
export const abilityActivationTypes_unchained = /** @type {const} */ ({
  nonaction: "PF1.Activation.Types.nonaction.one",
  passive: "PF1.Activation.Types.passive.one",
  free: "PF1.Activation.Types.free.one",
  reaction: "PF1.Activation.Types.reaction.one",
  action: "PF1.Activation.Types.act.one",
  attack: "PF1.Activation.Types.attack.one",
  aoo: "PF1.Activation.Types.aoo.one",
  minute: "PF1.Activation.Types.minute.one",
  hour: "PF1.Activation.Types.hour.one",
  special: "PF1.Activation.Types.special.one",
});

/**
 * This describes plurals for the ways that an ability can be activated when
 * using Unchained rules.
 */
export const abilityActivationTypesPlurals_unchained = /** @type {const} */ ({
  passive: "PF1.Activation.Types.passive.many",
  free: "PF1.Activation.Types.free.many",
  reaction: "PF1.Activation.Types.reaction.many",
  action: "PF1.Activation.Types.act.many",
  minute: "PF1.Activation.Types.minute.many",
  hour: "PF1.Activation.Types.hour.many",
  special: "PF1.Activation.Types.special.many",
});

/**
 * Activation types that have no meaningful cost
 */
export const costlessActivation = /** @type {const} */ (
  new Set([
    "special",
    "free",
    "aoo",
    "attack",
    "move",
    "nonaction",
    "passive",
    "standard",
    "swift",
    "reaction",
    "immediate",
  ])
);

/**
 * The possible conditions when using Wound Threshold rules
 */
export const woundThresholdConditions = /** @type {const} */ ({
  0: "PF1.WoundLevel.healthy",
  1: "PF1.WoundLevel.grazed",
  2: "PF1.WoundLevel.wounded",
  3: "PF1.WoundLevel.critical",
});

/**
 * Change targets affected by Wound Thresholds.
 */
export const woundThresholdChangeTargets = /** @type {const} */ ([
  "~attackCore",
  "cl",
  "allSavingThrows",
  "ac",
  // "cmd", // valid target but is inherited from "ac"
  "skills",
  "allChecks",
  // "init", // inherited from allChecks
  // "abilityChecks", // inherited from allChecks
]);

/**
 * Divine Focus Choices
 */
export const divineFocus = /** @type {const} */ ({
  0: "",
  1: "PF1.SpellComponents.DFVariants.DF",
  2: "PF1.SpellComponents.DFVariants.MDF",
  3: "PF1.SpellComponents.DFVariants.FDF",
});

/* -------------------------------------------- */

/**
 * The possible creature sizes
 */
export const actorSizes = /** @type {const} */ ({
  fine: "PF1.ActorSize.fine",
  dim: "PF1.ActorSize.dim",
  tiny: "PF1.ActorSize.tiny",
  sm: "PF1.ActorSize.sm",
  med: "PF1.ActorSize.med",
  lg: "PF1.ActorSize.lg",
  huge: "PF1.ActorSize.huge",
  grg: "PF1.ActorSize.grg",
  col: "PF1.ActorSize.col",
});

/**
 * Possible creature age categories
 */
export const ageCategories = /** @type {const} */ ({
  young: {
    label: "PF1.AgeCategories.young",
    modifiers: { str: -2, dex: 2, con: -2, int: 0, wis: -2, cha: 0 },
  },
  adult: {
    label: "PF1.AgeCategories.adult",
    modifiers: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
  },
  middleAge: {
    label: "PF1.AgeCategories.middleAge",
    modifiers: { str: -1, dex: -1, con: -1, int: 1, wis: 1, cha: 1 },
  },
  old: {
    label: "PF1.AgeCategories.old",
    modifiers: { str: -3, dex: -3, con: -3, int: 2, wis: 2, cha: 2 },
  },
  venerable: {
    label: "PF1.AgeCategories.venerable",
    modifiers: { str: -6, dex: -6, con: -6, int: 3, wis: 3, cha: 3 },
  },
});

/**
 * Weapon cost multipliers for different creature sizes.
 *
 * The values are same for both humanoid and non-humanoid.
 *
 * @see https://aonprd.com/Rules.aspx?ID=110#:~:text=Cost
 */
export const weaponCost = /** @type {const} */ ({
  fine: 1,
  dim: 1,
  tiny: 1,
  sm: 1,
  med: 1,
  lg: 2,
  huge: 2,
  grg: 2,
  col: 2,
});

/**
 * Armor & shield cost multipliers for different creature sizes.
 *
 * @see https://aonprd.com/Rules.aspx?Name=Armor%20for%20Unusual%20Creatures&Category=Armor
 */
export const armorCost = /** @type {const} */ ({
  humanoid: {
    fine: 0.5,
    dim: 0.5,
    tiny: 0.5,
    sm: 1,
    med: 1,
    lg: 2,
    huge: 4,
    grg: 8,
    col: 16,
  },
  nonhumanoid: {
    fine: 1,
    dim: 1,
    tiny: 1,
    sm: 2,
    med: 2,
    lg: 4,
    huge: 8,
    grg: 16,
    col: 32,
  },
});

/**
 * Weapon weight multipliers for different creature sizes.
 *
 * The values are same for both humanoid and non-humanoid.
 *
 * @see https://aonprd.com/Rules.aspx?ID=110#:~:text=Weight
 */
export const weaponWeight = /** @type {const} */ ({
  fine: 0.5,
  dim: 0.5,
  tiny: 0.5,
  sm: 0.5,
  med: 1,
  lg: 2,
  huge: 2,
  grg: 2,
  col: 2,
});

/**
 * Armor weight multipliers for different creature sizes.
 *
 * The values are same for both humanoid and non-humanoid.
 *
 * @see https://aonprd.com/Rules.aspx?Name=Armor%20for%20Unusual%20Creatures&Category=Armor
 */
export const armorWeight = /** @type {const} */ ({
  fine: 0.1,
  dim: 0.1,
  tiny: 0.1,
  sm: 0.5,
  med: 1,
  lg: 2,
  huge: 5,
  grg: 8,
  col: 12,
});

/**
 * Item Cost Multipliers
 */
export const costMultipliers = /** @type {const} */ ({
  /** Broken */
  broken: 0.75,
  /** Regular timeworn item */
  timeworn: 0.5,
  /** Depleted timeworn item */
  depleted: 0.01,
});

/**
 * The possible creature sizes in their one-letter form
 */
export const sizeChart = /** @type {const} */ ({
  fine: "F",
  dim: "D",
  tiny: "T",
  sm: "S",
  med: "M",
  lg: "L",
  huge: "H",
  grg: "G",
  col: "C",
});

/** @import { TokenSize } from "./config"; */

/**
 * The size values for Tokens according to the creature's size
 *
 * @type {Record<string,TokenSize>}
 */
export const tokenSizes = /** @type {const} */ ({
  fine: { w: 1, h: 1, scale: 0.25 },
  dim: { w: 1, h: 1, scale: 0.4 },
  tiny: { w: 1, h: 1, scale: 0.55 },
  sm: { w: 1, h: 1, scale: 0.75 },
  med: { w: 1, h: 1, scale: 1 },
  lg: { w: 2, h: 2, scale: 1 },
  huge: { w: 3, h: 3, scale: 1 },
  grg: { w: 4, h: 4, scale: 1 },
  col: { w: 6, h: 6, scale: 1 },
});

/**
 * The size modifier applied to creatures not of medium size
 */
export const sizeMods = /** @type {const} */ ({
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

/**
 * The size modifier applied to creatures not of medium size
 */
export const sizeSpecialMods = /** @type {const} */ ({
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

/**
 * The size modifier applied to fly checks of creatures not of medium size
 */
export const sizeFlyMods = /** @type {const} */ ({
  fine: 8,
  dim: 6,
  tiny: 4,
  sm: 2,
  med: 0,
  lg: -2,
  huge: -4,
  grg: -6,
  col: -8,
});

/**
 * The size modifier applied to stealth checks of creatures not of medium size
 */
export const sizeStealthMods = /** @type {const} */ ({
  fine: 16,
  dim: 12,
  tiny: 8,
  sm: 4,
  med: 0,
  lg: -4,
  huge: -8,
  grg: -12,
  col: -16,
});

/**
 * Vehicle properties based on size and type
 */
export const vehicles = /** @type {const} */ ({
  size: {
    lg: {
      label: "PF1.ActorSize.lg",
      space: "PF1.Vehicles.Space.lg",
    },
    huge: {
      label: "PF1.ActorSize.huge",
      space: "PF1.Vehicles.Space.huge",
    },
    grg: {
      label: "PF1.ActorSize.grg",
      space: "PF1.Vehicles.Space.grg",
    },
    col: {
      label: "PF1.ActorSize.col",
      space: "PF1.Vehicles.Space.col",
    },
  },
  type: {
    land: "PF1.Vehicles.Types.Land",
    sea: "PF1.Vehicles.Types.Sea",
    air: "PF1.Vehicles.Types.Air",
  },
});

/**
 * Vehicle Materials
 */
export const vehicleMaterials = /** @type {const} */ ({
  leather: {
    label: "PF1.Materials.Types.leather",
    hp: 10,
    hardness: 0,
  },
  wood: {
    label: "PF1.Materials.Types.wood",
    hp: 15,
    hardness: 5,
  },
  stone: {
    label: "PF1.Materials.Types.stone",
    hp: 20,
    hardness: 8,
  },
  metal: {
    label: "PF1.Vehicles.Metal",
    hp: 20,
    hardness: 10,
  },
});

/**
 * Haunt templates with CR and journal link
 */
export const hauntTemplates = /** @type {const} */ ({
  belligerent: {
    cr: 3,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.ViD7x7D2AEIUp2dQ",
  },
  itemBound: {
    cr: -1,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.GgK76mqrJm8iPitI",
  },
  chained: {
    cr: -1,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.xRk4w3d0k9a3XfoR",
  },
  elusive: {
    cr: 1,
    crBonus: 1,
    crBonusTag: "persistent",
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.FeZDtjPSyxxqtvSP",
  },
  fast: {
    cr: 2,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.gOUBR4eNOqKZrQbe",
  },
  freeRoaming: {
    cr: 1,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.70TeCwEEWNTqet9j",
  },
  increasedArea: {
    cr: 1,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.7bujYFyTIngbWcC7",
  },
  latent: {
    cr: 0,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.LBvgVviZKigP49TT",
  },
  persistent: {
    cr: 2,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.UJplPnsAXORwc0wG",
  },
  possessing: {
    cr: 1,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.POoYy22lWnkNtlrG",
  },
  spiteful: {
    cr: 1,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.bt61t3hOagcnoXzF",
  },
  tenacious: {
    cr: 1,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.NQsW2HGccyOeVFt0",
  },
  unyielding: {
    cr: 2,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.F9mLugVUBaIUtU0g",
  },
  vaporous: {
    cr: 1,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.eEur8JYjiDBCcpv6",
  },
  variant: {
    cr: 0,
    uuid: "Compendium.pf1.rules.JournalEntry.LLIvEvZp2mWlJi72.JournalEntryPage.wo4WlQIj0hd4zYgn",
  },
});

/**
 * Haunt template labels
 */
export const hauntTemplateLabels = /** @type {const} */ ({
  belligerent: "PF1.Haunt.Template.belligerent",
  itemBound: "PF1.Haunt.Template.itemBound",
  chained: "PF1.Haunt.Template.chained",
  elusive: "PF1.Haunt.Template.elusive",
  fast: "PF1.Haunt.Template.fast",
  freeRoaming: "PF1.Haunt.Template.freeRoaming",
  increasedArea: "PF1.Haunt.Template.increasedArea",
  latent: "PF1.Haunt.Template.latent",
  persistent: "PF1.Haunt.Template.persistent",
  possessing: "PF1.Haunt.Template.possessing",
  spiteful: "PF1.Haunt.Template.spiteful",
  tenacious: "PF1.Haunt.Template.tenacious",
  unyielding: "PF1.Haunt.Template.unyielding",
  vaporous: "PF1.Haunt.Template.vaporous",
  variant: "PF1.Haunt.Template.variant",
});

/**
 * Trap properties with labels
 */
export const traps = /** @type {const} */ ({
  bypass: {
    lock: "PF1.Trap.Bypass.Lock",
    hiddenSwitch: "PF1.Trap.Bypass.HiddenSwitch",
    hiddenLock: "PF1.Trap.Bypass.HiddenLock",
  },
  reset: {
    automatic: "PF1.Trap.Reset.Automatic",
    manual: "PF1.Trap.Reset.Manual",
    repair: "PF1.Trap.Reset.Repair",
  },
  trigger: {
    electricEyes: "PF1.Trap.Triggers.ElectricEyes",
    genetic: "PF1.Trap.Triggers.Genetic",
    location: "PF1.Trap.Triggers.Location",
    manual: "PF1.Trap.Triggers.Manual",
    proximity: "PF1.Trap.Triggers.Proximity",
    sound: "PF1.Trap.Triggers.Sound",
    spell: "PF1.Trap.Triggers.Spell",
    timed: "PF1.Trap.Triggers.Timed",
    touch: "PF1.Trap.Triggers.Touch",
    visual: "PF1.Trap.Triggers.Visual",
  },
  types: {
    magic: "PF1.Trap.Types.Magic",
    mechanical: "PF1.Trap.Types.Mechanical",
  },
  vision: {
    arcaneEye: "PF1.Trap.Vision.ArcaneEye",
    clairvoyance: "PF1.Trap.Vision.Clairvoyance",
    darkvision: "PF1.Sense.darkvision",
    seeInDarkness: "PF1.Sense.seeInDark",
    trueSeeing: "PF1.Trap.Vision.TrueSeeing",
  },
});

/**
 * Perception Modifiers for Trap's trigger detections
 */
export const trapPerceptionModifiers = /** @type {const} */ ({
  electricEyes: 15,
  sound: 15,
  vision: {
    arcaneEye: 20,
    clairvoyance: 15,
    trueSeeing: 30,
  },
});

/**
 * The possible options for a creature's flight maneuverability
 */
export const flyManeuverabilities = /** @type {const} */ ({
  clumsy: "PF1.Movement.FlyManeuverability.Quality.clumsy",
  poor: "PF1.Movement.FlyManeuverability.Quality.poor",
  average: "PF1.Movement.FlyManeuverability.Quality.average",
  good: "PF1.Movement.FlyManeuverability.Quality.good",
  perfect: "PF1.Movement.FlyManeuverability.Quality.perfect",
});

/**
 * The bonus values for a creature's maneuverability
 */
export const flyManeuverabilityValues = /** @type {const} */ ({
  clumsy: -8,
  poor: -4,
  average: 0,
  good: 4,
  perfect: 8,
});

/**
 * Overland speeds
 */
export const overlandSpeed = /** @type {const} */ ({
  imperial: {
    // Default
    // 1 mi per 10 ft
    default: {
      per: 10,
      out: 1,
      unit: "mi",
    },
  },
  metric: {
    // Metric system, used by German translation
    // 1.5 km per 3 m
    rounded: {
      per: 3,
      out: 1.5,
      unit: "km",
    },
    // Exact metric system, used by Spanish translation
    // 1.6 km per 3 m
    exact: {
      per: 3,
      out: 1.6,
      unit: "km",
    },
  },
});

/* -------------------------------------------- */

/**
 * An array of maximum carry capacities, where the index is the ability/strength score.
 */
// biome-ignore format: keep this expanded
export const encumbranceLoads = /** @type {const} */ ([
  0,
  10,
  20,
  30,
  40,
  50,
  60,
  70,
  80,
  90,
  100,
  115,
  130,
  150,
  175,
  200,
  230,
  260,
  300,
  350,
  400,
  460,
  520,
  600,
  700,
  800,
  920,
  1_040,
  1_200,
  1_400,
  1_600,
]);

/**
 * Encumbrance levels for light, medium, and heavy loads.
 *
 * @see {@link pf1.models.actor.abstract.BaseCharacterModel._computeEncumbrance}
 * @readonly
 * @enum {number}
 */
export const encumbranceLevels = /** @type {const} */ ({
  light: 0,
  medium: 1,
  heavy: 2,
});

/**
 * Encumbrance multipliers applied due to a creature's size for bi- and
 * quadrupedal creatures.
 */
export const encumbranceMultipliers = /** @type {const} */ ({
  normal: {
    fine: 0.125,
    dim: 0.25,
    tiny: 0.5,
    sm: 0.75,
    med: 1,
    lg: 2,
    huge: 4,
    grg: 8,
    col: 16,
  },
  quadruped: {
    fine: 0.25,
    dim: 0.5,
    tiny: 0.75,
    sm: 1,
    med: 1.5,
    lg: 3,
    huge: 6,
    grg: 12,
    col: 24,
  },
});

/**
 * Item Modifiers based on their enhancement bonus
 */
export const itemEnhancementMods = /** @type {const} */ ({
  hp: 10,
  hardness: 2,
});

/**
 * Material equivalency of enhancement bonuses
 *
 * @todo
 * - Merge this info to material registry?
 *
 * @experimental
 */
export const enhancementMaterialPenetration = /** @type {const} */ ({
  1: ["magic"],
  3: ["coldIron", "alchemicalSilver"],
  4: ["adamantine"],
  5: ["evil", "good", "lawful", "chaotic"],
});

/**
 * Group Resting information
 *
 * Hours declares how many hours total rest are needed with single person watching.
 *
 * Double is for same as hours, but with two people watching at the same time.
 */
export const partyRest = /** @type {const} */ ({
  1: {
    hours: 8, // No watches
    double: null,
  },
  2: {
    hours: 16,
    double: null,
  },
  3: {
    hours: 12,
    double: null,
  },
  4: {
    hours: 10.667,
    double: 16,
  },
  5: {
    hours: 10,
    double: 16,
  },
  6: {
    hours: 9.6,
    double: 12,
  },
  7: {
    hours: 9.332,
    double: 12,
  },
  8: {
    hours: 9,
    double: 10.667,
  },
  // Higher party numbers do not reduce total rest time but can reduce watch time or allow more people to watch
});

/**
 * Damage multipliers from ability score.
 */
export const abilityDamageMultipliers = /** @type {const} */ ([
  { value: 0.5, label: "×0.5" },
  { value: 1, label: "×1" },
  { value: 1.5, label: "×1.5" },
  { value: 2, label: "×2" },
  { value: 2.5, label: "×2.5" },
]);

/**
 * Ability damage multipliers inherited from held options
 */
export const abilityDamageHeldMultipliers = /** @type {const} */ ({
  oh: 0.5,
  "1h": 1,
  "2h": 1.5,
});

/**
 * Weapon hold types
 */
export const weaponHoldTypes = /** @type {const} */ ({
  "1h": "PF1.Held.Types.1h",
  "2h": "PF1.Held.Types.2h",
  oh: "PF1.Held.Types.oh",
});

/* -------------------------------------------- */

/**
 * Classification types for item action types
 */
export const itemActionTypes = /** @type {const} */ ({
  mwak: "PF1.ActionTypes.mwak",
  rwak: "PF1.ActionTypes.rwak",
  twak: "PF1.ActionTypes.twak",
  msak: "PF1.ActionTypes.msak",
  rsak: "PF1.ActionTypes.rsak",
  mcman: "PF1.ActionTypes.mcman",
  rcman: "PF1.ActionTypes.rcman",
  spellsave: "PF1.ActionTypes.spellSave",
  save: "PF1.ActionTypes.save",
  heal: "PF1.ActionTypes.heal",
  other: "PF1.ActionTypes.other",
});

/**
 * Maneuver action types
 */
export const maneuverActionTypes = new Set(/** @type {const} */ (["mcman", "rcman"]));

/**
 * Action types that include attack roll.
 */
export const attackActionTypes = new Set(
  /** @type {const} */ (["mwak", "rwak", "twak", "msak", "rsak", "mcman", "rcman"])
);

/**
 * Action types that inherently identify the action as a spell or spell-like.
 */
export const spellActionTypes = new Set(/** @type {const} */ (["rsak", "msak", "spellsave"]));

/**
 * Actions that are inherently ranged.
 */
export const rangedActionTypes = new Set(/** @type {const} */ (["rwak", "twak", "rsak", "rcman"]));

/* -------------------------------------------- */

/**
 * Enumerate the lengths of time over which an item can have limited use ability
 */
export const limitedUsePeriods = /** @type {const} */ ({
  single: "PF1.LimitedUses.Periods.single",
  round: "PF1.LimitedUses.Periods.round",
  minute: "PF1.LimitedUses.Periods.minute",
  hour: "PF1.LimitedUses.Periods.hour",
  day: "PF1.LimitedUses.Periods.day",
  week: "PF1.LimitedUses.Periods.week",
  charges: "PF1.LimitedUses.Periods.charges",
  combat: "PF1.LimitedUses.Periods.combat",
});

/**
 * Order of limited use periods from smallest to biggest, omitting periods with no relation to time.
 */
export const limitedUsePeriodOrder = /** @type {const} */ (["round", "minute", "hour", "day", "week"]);

/* -------------------------------------------- */

/**
 * The various equipment types and their subtypes
 */
export const equipmentTypes = /** @type {const} */ ({
  armor: {
    _label: "PF1.Subtypes.Item.equipment.armor.one",
    lightArmor: "PF1.Subtypes.Item.equipment.armor.Types.light",
    mediumArmor: "PF1.Subtypes.Item.equipment.armor.Types.medium",
    heavyArmor: "PF1.Subtypes.Item.equipment.armor.Types.heavy",
  },
  shield: {
    _label: "PF1.Subtypes.Item.equipment.shield.one",
    lightShield: "PF1.Subtypes.Item.equipment.shield.Types.light",
    heavyShield: "PF1.Subtypes.Item.equipment.shield.Types.heavy",
    towerShield: "PF1.Subtypes.Item.equipment.shield.Types.tower",
    other: "PF1.Subtypes.Item.equipment.shield.Types.misc",
  },
  wondrous: {
    _label: "PF1.Subtypes.Item.equipment.wondrous.one",
  },
  clothing: {
    _label: "PF1.Subtypes.Item.equipment.clothing.one",
  },
  other: {
    _label: "PF1.Other",
  },
});

/**
 * The slots equipment can occupy, sorted by category
 */
export const equipmentSlots = /** @type {const} */ ({
  armor: {
    armor: "PF1.EquipSlots.armor",
  },
  shield: {
    shield: "PF1.EquipSlots.shield",
  },
  wondrous: {
    slotless: "PF1.EquipSlots.none",
    head: "PF1.EquipSlots.head",
    headband: "PF1.EquipSlots.headband",
    eyes: "PF1.EquipSlots.eyes",
    shoulders: "PF1.EquipSlots.shoulders",
    neck: "PF1.EquipSlots.neck",
    chest: "PF1.EquipSlots.chest",
    body: "PF1.EquipSlots.body",
    belt: "PF1.EquipSlots.belt",
    wrists: "PF1.EquipSlots.wrists",
    hands: "PF1.EquipSlots.hands",
    ring: "PF1.EquipSlots.ring",
    feet: "PF1.EquipSlots.feet",
  },
  clothing: {
    clothing: "PF1.EquipSlots.clothing",
  },
  other: {
    other: "PF1.Other",
  },
});

/**
 * Equipment Types with Slots
 */
export const slottedEquipmentTypes = new Set(/** @type {const} */ (["wondrous", "clothing", "other"]));

/**
 * Implant Types
 */
export const implantTypes = /** @type {const} */ ({
  cybertech: "PF1.Subtypes.Item.implant.cybertech.one",
});

/**
 * The slots implants can occupy.
 */
export const implantSlots = /** @type {const} */ ({
  cybertech: {
    none: "PF1.Cybertech.Slots.none",
    arm: "PF1.Cybertech.Slots.arm",
    body: "PF1.Cybertech.Slots.body",
    brain: "PF1.Cybertech.Slots.brain",
    ears: "PF1.Cybertech.Slots.ears",
    eyes: "PF1.Cybertech.Slots.eyes",
    head: "PF1.Cybertech.Slots.head",
    legs: "PF1.Cybertech.Slots.legs",
  },
});

/**
 * The subtypes for loot items
 */
export const lootTypes = /** @type {const} */ ({
  gear: "PF1.Subtypes.Item.loot.gear.many",
  tool: "PF1.Subtypes.Item.loot.tool.many",
  food: "PF1.Subtypes.Item.loot.food.many",
  herb: "PF1.Subtypes.Item.loot.herb.many",
  adventuring: "PF1.Subtypes.Item.loot.adventuring.many",
  animal: "PF1.Subtypes.Item.loot.animal.many",
  animalGear: "PF1.Subtypes.Item.loot.animalGear.many",
  reagent: "PF1.Subtypes.Item.loot.reagent.many",
  remedy: "PF1.Subtypes.Item.loot.remedy.many",
  treasure: "PF1.Subtypes.Item.loot.treasure.many",
  tradeGoods: "PF1.Subtypes.Item.loot.tradeGoods.many",
  vehicle: "PF1.Subtypes.Item.loot.vehicle.many",
  entertainment: "PF1.Subtypes.Item.loot.entertainment.many",
  misc: "PF1.Subtypes.Item.loot.misc.many",
});

/**
 * Loot subtypes that should not be equippable.
 */
export const unequippableLoot = new Set(
  /** @type {const} */ (["food", "herb", "reagent", "treasure", "tradeGoods", "vehicle", "entertainment"])
);

/**
 * Default sale ratios when .getValue() is called with type:"resale".
 *
 * Anything with ratio of 1 will also be ignored by loot sheet sale rate configuration.
 */
export const saleRatios = /** @type {const} */ ({
  default: 0.5,
  loot: {
    tradeGoods: 1,
    treasure: 1,
  },
});

/**
 * The subtypes for ammo type loot items
 */
export const ammoTypes = /** @type {const} */ ({
  arrow: "PF1.Subtypes.Item.ammo.arrow.one",
  bolt: "PF1.Subtypes.Item.ammo.bolt.one",
  repeatingBolt: "PF1.Subtypes.Item.ammo.repeatingBolt.one",
  slingBullet: "PF1.Subtypes.Item.ammo.slingBullet.one",
  gunBullet: "PF1.Subtypes.Item.ammo.gunBullet.one",
  dragoonBullet: "PF1.Subtypes.Item.ammo.dragoonBullet.one",
  dart: "PF1.Subtypes.Item.ammo.dart.one",
  siege: "PF1.Subtypes.Item.ammo.siege.one",
});

/* -------------------------------------------- */

/**
 * Enumerate the valid consumable types which are recognized by the system
 */
export const consumableTypes = /** @type {const} */ ({
  potion: "PF1.Subtypes.Item.consumable.potion.one",
  poison: "PF1.Subtypes.Item.consumable.poison.one",
  drug: "PF1.Subtypes.Item.consumable.drug.one",
  scroll: "PF1.Subtypes.Item.consumable.scroll.one",
  wand: "PF1.Subtypes.Item.consumable.wand.one",
  rod: "PF1.Subtypes.Item.consumable.rod.one",
  staff: "PF1.Subtypes.Item.consumable.staff.one",
  pharmaceutical: "PF1.Subtypes.Item.consumable.pharmaceutical.one",
  misc: "PF1.Misc.Label",
});

/**
 * Spell costs when crafting consumables or scribing
 *
 * @todo i18n for human readable references
 */
export const spellCosts = /** @type {const} */ ({
  // Create potion
  potion: {
    formula: "50 * max(0.5, @sl) * @cl",
    hint: "PF1.Create.Item.potion.Hint",
  },
  // Create wand
  wand: {
    formula: "750 * max(0.5, @sl) * @cl",
    hint: "PF1.Create.Item.wand.Hint",
  },
  // Create scroll
  scroll: {
    formula: "25 * max(0.5, @sl) * @cl",
    hint: "PF1.Create.Item.scroll.Hint",
  },
  // Scribe spell
  scribe: {
    formula: "max(5, pow(@sl, 2) * 10)",
    hint: "PF1.Create.Item.spell.ScribeHint",
  },
});

/**
 * Restricted Spell Slot Multiplier
 *
 * For opposition schools and similar.
 *
 * @group Homebrew
 */
export const restrictedSpellSlotMultiplier = 2;

/**
 * Attack Item Types
 */
export const attackTypes = /** @type {const} */ ({
  weapon: "PF1.Subtypes.Item.attack.weapon.one",
  natural: "PF1.Subtypes.Item.attack.natural.one",
  ability: "PF1.Subtypes.Item.attack.ability.one",
  racialAbility: "PF1.Subtypes.Item.attack.racialAbility.one",
  item: "PF1.Item",
  misc: "PF1.Misc.Label",
});

/**
 * Feature Types
 */
export const featTypes = /** @type {const} */ ({
  feat: "PF1.Subtypes.Item.feat.feat.one",
  classFeat: "PF1.Subtypes.Item.feat.classFeat.one",
  trait: "PF1.Subtypes.Item.feat.trait.one",
  racial: "PF1.Subtypes.Item.feat.racial.one",
  misc: "PF1.Misc.Label",
  template: "PF1.Subtypes.Item.feat.template.one",
});

/**
 * Feature Types, plurals
 */
export const featTypesPlurals = /** @type {const} */ ({
  feat: "PF1.Subtypes.Item.feat.feat.many",
  classFeat: "PF1.Subtypes.Item.feat.classFeat.many",
  trait: "PF1.Subtypes.Item.feat.trait.many",
  racial: "PF1.Subtypes.Item.feat.racial.many",
  template: "PF1.Subtypes.Item.feat.template.many",
});

/**
 * Trait Types
 */
export const traitTypes = /** @type {const} */ ({
  combat: "PF1.Trait.combat",
  magic: "PF1.Trait.magic",
  faith: "PF1.Trait.faith",
  social: "PF1.Trait.social",
  campaign: "PF1.Trait.campaign",
  cosmic: "PF1.Trait.cosmic",
  equipment: "PF1.Trait.equipment",
  exemplar: "PF1.Trait.exemplar",
  faction: "PF1.Trait.faction",
  family: "PF1.Trait.family",
  mount: "PF1.Trait.mount",
  race: "PF1.Trait.race",
  region: "PF1.Trait.region",
  religion: "PF1.Trait.religion",
  drawback: "PF1.Trait.drawback",
});

/**
 * Race Builder Trait Categories
 */
export const racialTraitCategories = /** @type {const} */ ({
  defense: "PF1.RacialTraitCategories.defense",
  featSkills: "PF1.RacialTraitCategories.featSkills",
  magical: "PF1.RacialTraitCategories.magical",
  movement: "PF1.RacialTraitCategories.movement",
  senses: "PF1.RacialTraitCategories.senses",
  offense: "PF1.RacialTraitCategories.offense",
  other: "PF1.RacialTraitCategories.other",
  weakness: "PF1.RacialTraitCategories.weakness",
});

/**
 * Race Builder Race Types
 */
export const raceTypes = /** @type {const} */ ({
  standard: "PF1.RaceTypes.standard",
  advanced: "PF1.RaceTypes.advanced",
  monstrous: "PF1.RaceTypes.monstrous",
});

/**
 * Ability types, each with their short and their long form
 */
export const abilityTypes = /** @type {const} */ ({
  na: {
    long: "PF1.AbilityTypes.na.Label",
    short: "PF1.AbilityTypes.na.Short",
  },
  ex: {
    long: "PF1.AbilityTypes.ex.Label",
    short: "PF1.AbilityTypes.ex.Short",
  },
  su: {
    long: "PF1.AbilityTypes.su.Label",
    short: "PF1.AbilityTypes.su.Short",
  },
  sp: {
    long: "PF1.AbilityTypes.sp.Label",
    short: "PF1.AbilityTypes.sp.Short",
  },
});

/* -------------------------------------------- */

/**
 * The valid currency denominations supported by the game system
 */
export const currencies = /** @type {const} */ ({
  pp: "PF1.Currency.Abbr.pp",
  gp: "PF1.Currency.Abbr.gp",
  sp: "PF1.Currency.Abbr.sp",
  cp: "PF1.Currency.Abbr.cp",
});

/**
 * Currency
 *
 * Alters how {@link pf1.utils.currency} functions behave.
 */
export const currency = /** @type {const} */ ({
  /**
   * Conversion rates in relation to {@link currency.base base currency}.
   */
  rate: {
    pp: 1_000,
    gp: 100,
    sp: 10,
  },

  /**
   * Standard currency.
   *
   * Most things are valued in this unit.
   */
  standard: "gp",

  /**
   * Baseline currency.
   *
   * This should always be the lowest valued and most compatible currency, as otherwise rounding errors are likely to occur.
   */
  base: "cp",

  /**
   * Standard rate.
   *
   * @remarks
   * - Equivalent of `rate[standard] || 1`
   *
   * @type {number}
   */
  get standardRate() {
    return this.rate[this.standard] || 1;
  },
});

/**
 * Masterworking details
 */
export const masterwork = /** @type {const} */ ({
  cost: {
    default: 0,
    weapon: {
      default: 30_0,
    },
    equipment: {
      armor: 15_0,
      shield: 15_0,
    },
  },
});

/**
 * Item enhancement details
 */
export const itemEnhancement = /** @type {const} */ ({
  cost: {
    weapon: {
      default: [2_000, 8_000, 18_000, 32_000, 50_000, 72_000, 98_000, 128_000, 162_000, 200_000],
    },
    equipment: {
      default: [1_000, 4_000, 9_000, 16_000, 25_000, 36_000, 49_000, 64_000, 81_000, 100_000],
    },
  },
});

/**
 * Resultant armor types for an actor's worn armor as per their roll data
 *
 * @see {@link ActorPF.getRollData ActorRollData.armor.type}
 * @readonly
 * @enum {number}
 */
export const armorTypes = /** @type {const} */ ({
  none: 0,
  light: 1,
  medium: 2,
  heavy: 3,
});

/**
 * Resultant shield types for an actor's worn shield
 *
 * @see {@link ActorPF.getRollData ActorRollData.shield.type}
 * @readonly
 * @enum {number}
 */
export const shieldTypes = /** @type {const} */ ({
  none: 0,
  other: 1, // buckler
  light: 2,
  heavy: 3,
  tower: 4,
});

/**
 * The types of bonus modifiers
 */
export const bonusTypes = /** @type {const} */ ({
  base: "PF1.ModifierType.base",
  untyped: "PF1.ModifierType.untyped",
  untypedPerm: "PF1.ModifierType.untypedPerm",
  enh: "PF1.ModifierType.enhancement",
  dodge: "PF1.ModifierType.dodge",
  haste: "PF1.ModifierType.haste",
  inherent: "PF1.ModifierType.inherent",
  deflection: "PF1.ModifierType.deflection",
  morale: "PF1.ModifierType.morale",
  luck: "PF1.ModifierType.luck",
  sacred: "PF1.ModifierType.sacred",
  insight: "PF1.ModifierType.insight",
  resist: "PF1.ModifierType.resistance",
  profane: "PF1.ModifierType.profane",
  trait: "PF1.ModifierType.trait",
  racial: "PF1.ModifierType.racial",
  size: "PF1.ModifierType.size",
  competence: "PF1.ModifierType.competence",
  circumstance: "PF1.ModifierType.circumstance",
  alchemical: "PF1.ModifierType.alchemical",
});

/**
 * An array of stacking bonus types by their keys for {@link bonusTypes}
 */
export const stackingBonusTypes = new Set(
  /** @type {const} */ (["untyped", "untypedPerm", "dodge", "racial", "circumstance"])
);

/* -------------------------------------------- */

/**
 * Action Distance Unit Choices
 *
 * Valid options for the range of abilities and spells
 */
export const distanceUnits = /** @type {const} */ ({
  none: "PF1.None",
  personal: "PF1.Distance.personal",
  touch: "PF1.Distance.touch",
  melee: "PF1.Distance.melee",
  reach: "PF1.Distance.reach",
  close: "PF1.Distance.close",
  medium: "PF1.Distance.medium",
  long: "PF1.Distance.long",
  ft: "PF1.Distance.ft",
  mi: "PF1.Distance.mi",
  spec: "PF1.Special",
  seeText: "PF1.SeeText",
  unlimited: "PF1.Unlimited",
});

/**
 * Distance Units
 */
export const measureUnits = /** @type {const} */ ({
  ft: "PF1.Distance.ft",
  mi: "PF1.Distance.mi",
  m: "PF1.Distance.m",
  km: "PF1.Distance.km",
  in: "PF1.Distance.in",
  cm: "PF1.Distance.cm",
});

/**
 * Distance Units, short form
 */
export const measureUnitsShort = /** @type {const} */ ({
  ft: "PF1.Distance.ftShort",
  mi: "PF1.Distance.miShort",
  m: "PF1.Distance.mShort",
  km: "PF1.Distance.kmShort",
  in: "PF1.Distance.inShort",
  cm: "PF1.Distance.cmShort",
});

/**
 * Area Expansion
 */
export const areaExpansion = /** @type {const} */ ({
  burst: "PF1.Area.Expansion.burst",
  emanation: "PF1.Area.Expansion.emanation",
  spread: "PF1.Area.Expansion.spread",
});

/**
 * Target Dispositions
 */
export const targetDisposition = /** @type {const} */ ({
  friendly: "PF1.Application.Action.Targets.disposition.friendly",
  hostile: "PF1.Application.Action.Targets.disposition.hostile",
});

/**
 * Speed Units
 */
export const speedUnits = /** @type {const} */ ({
  mph: "PF1.Speed.mph",
  kmh: "PF1.Speed.kmh",
});

/**
 * Speed Units, short form
 */
export const speedUnitsShort = /** @type {const} */ ({
  mph: "PF1.Speed.mphShort",
  kmh: "PF1.Speed.kmhShort",
});

/**
 * Weight units
 */
export const weightUnitsShort = {
  kg: "PF1.Kgs",
  lbs: "PF1.Lbs",
};

/**
 * Actor Stature
 */
export const actorStatures = /** @type {const} */ ({
  tall: "PF1.Stature.tall",
  long: "PF1.Stature.long",
});

/* -------------------------------------------- */

/**
 * This Object defines the various lengths of time which can occur in PF1
 */
export const timePeriods = /** @type {const} */ ({
  inst: "PF1.Time.Period.inst.Label",
  turn: "PF1.Time.Period.turn.Label",
  round: "PF1.Time.Period.round.Label",
  minute: "PF1.Time.Period.minute.Label",
  hour: "PF1.Time.Period.hour.Label",
  day: "PF1.Time.Period.day.Label",
  month: "PF1.Time.Period.month.Label",
  year: "PF1.Time.Period.year.Label",
  perm: "PF1.Time.Period.perm.Label",
  seeText: "PF1.SeeText",
  spec: "PF1.Special",
});

/**
 * Short form labels for time periods, and valid options for buff durations.
 */
export const effectDurations = /** @type {const} */ ({
  turn: "PF1.Time.Period.turn.Short",
  round: "PF1.Time.Period.round.Short",
  minute: "PF1.Time.Period.minute.Short",
  hour: "PF1.Time.Period.hour.Short",
  combat: "PF1.Time.Period.combat.Short",
});

/**
 * Duration end events
 *
 * Used by buffs to decide when exactly their duration ends.
 */
export const durationEndEvents = /** @type {const} */ ({
  turnStart: "PF1.Time.Turn.Start",
  initiative: "PF1.Initiative.Label",
  turnEnd: "PF1.Time.Turn.End",
});

/* -------------------------------------------- */

/**
 * Caster types.
 *
 * Keys match options in {@link casterProgression}
 */
export const caster = /** @type {const} */ ({
  /**
   * Preparation types.
   */
  type: {
    prepared: {
      label: "PF1.SpellPrepPrepared",
      spontaneous: false,
      prepared: true,
    },
    spontaneous: {
      label: "PF1.SpellPrepSpontaneous",
      spontaneous: true,
      prepared: false,
    },
    hybrid: {
      label: "PF1.Arcanist",
      spontaneous: true,
      prepared: true,
    },
    prestige: {
      label: "PF1.RedMantisAssassin",
      spontaneous: true,
      prepared: false,
    },
  },
  /**
   * Progression choices.
   */
  progression: {
    high: {
      label: "PF1.High",
    },
    med: {
      label: "PF1.Medium",
    },
    low: {
      label: "PF1.Low",
    },
  },
});

/**
 * This Object determines spells gained and cast per level
 */
export const casterProgression = /** @type {const} */ ({
  castsPerDay: {
    prepared: {
      low: [
        [Number.POSITIVE_INFINITY],
        [Number.POSITIVE_INFINITY],
        [Number.POSITIVE_INFINITY],
        [Number.POSITIVE_INFINITY, 0],
        [Number.POSITIVE_INFINITY, 1],
        [Number.POSITIVE_INFINITY, 1],
        [Number.POSITIVE_INFINITY, 1, 0],
        [Number.POSITIVE_INFINITY, 1, 1],
        [Number.POSITIVE_INFINITY, 2, 1],
        [Number.POSITIVE_INFINITY, 2, 1, 0],
        [Number.POSITIVE_INFINITY, 2, 1, 1],
        [Number.POSITIVE_INFINITY, 2, 2, 1],
        [Number.POSITIVE_INFINITY, 3, 2, 1, 0],
        [Number.POSITIVE_INFINITY, 3, 2, 1, 1],
        [Number.POSITIVE_INFINITY, 3, 2, 2, 1],
        [Number.POSITIVE_INFINITY, 3, 3, 2, 1],
        [Number.POSITIVE_INFINITY, 4, 3, 2, 1],
        [Number.POSITIVE_INFINITY, 4, 3, 2, 2],
        [Number.POSITIVE_INFINITY, 4, 3, 3, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 3, 3],
      ],
      med: [
        [Number.POSITIVE_INFINITY, 1],
        [Number.POSITIVE_INFINITY, 2],
        [Number.POSITIVE_INFINITY, 3],
        [Number.POSITIVE_INFINITY, 3, 1],
        [Number.POSITIVE_INFINITY, 4, 2],
        [Number.POSITIVE_INFINITY, 4, 3],
        [Number.POSITIVE_INFINITY, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 5, 4, 3],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 5, 5, 4, 3],
        [Number.POSITIVE_INFINITY, 5, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 5, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 4, 3],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 5, 4, 3],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 5, 5, 4],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 5, 5, 5],
      ],
      high: [
        [Number.POSITIVE_INFINITY, 1],
        [Number.POSITIVE_INFINITY, 2],
        [Number.POSITIVE_INFINITY, 2, 1],
        [Number.POSITIVE_INFINITY, 3, 2],
        [Number.POSITIVE_INFINITY, 3, 2, 1],
        [Number.POSITIVE_INFINITY, 3, 3, 2],
        [Number.POSITIVE_INFINITY, 4, 3, 2, 1],
        [Number.POSITIVE_INFINITY, 4, 3, 3, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 3, 2, 1],
        [Number.POSITIVE_INFINITY, 4, 4, 3, 3, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 3, 2, 1],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 3, 3, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 3, 2, 1],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 3, 3, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 3, 2, 1],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 3, 3, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 4, 3, 2, 1],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 4, 3, 3, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 4, 4, 3, 3],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 4, 4, 4, 4],
      ],
    },
    spontaneous: {
      low: [
        [Number.POSITIVE_INFINITY],
        [Number.POSITIVE_INFINITY],
        [Number.POSITIVE_INFINITY],
        [Number.POSITIVE_INFINITY, 1],
        [Number.POSITIVE_INFINITY, 1],
        [Number.POSITIVE_INFINITY, 1],
        [Number.POSITIVE_INFINITY, 1, 1],
        [Number.POSITIVE_INFINITY, 1, 1],
        [Number.POSITIVE_INFINITY, 2, 1],
        [Number.POSITIVE_INFINITY, 2, 1, 1],
        [Number.POSITIVE_INFINITY, 2, 1, 1],
        [Number.POSITIVE_INFINITY, 2, 2, 1],
        [Number.POSITIVE_INFINITY, 3, 2, 1, 1],
        [Number.POSITIVE_INFINITY, 3, 2, 1, 1],
        [Number.POSITIVE_INFINITY, 3, 2, 2, 1],
        [Number.POSITIVE_INFINITY, 3, 3, 2, 1],
        [Number.POSITIVE_INFINITY, 4, 3, 2, 1],
        [Number.POSITIVE_INFINITY, 4, 3, 2, 2],
        [Number.POSITIVE_INFINITY, 4, 3, 3, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 3, 2],
      ],
      med: [
        [Number.POSITIVE_INFINITY, 1],
        [Number.POSITIVE_INFINITY, 2],
        [Number.POSITIVE_INFINITY, 3],
        [Number.POSITIVE_INFINITY, 3, 1],
        [Number.POSITIVE_INFINITY, 4, 2],
        [Number.POSITIVE_INFINITY, 4, 3],
        [Number.POSITIVE_INFINITY, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 5, 4, 3],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 5, 5, 4, 3],
        [Number.POSITIVE_INFINITY, 5, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 5, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 4, 3],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 5, 4, 3],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 5, 5, 4],
        [Number.POSITIVE_INFINITY, 5, 5, 5, 5, 5, 5],
      ],
      high: [
        [Number.POSITIVE_INFINITY, 3],
        [Number.POSITIVE_INFINITY, 4],
        [Number.POSITIVE_INFINITY, 5],
        [Number.POSITIVE_INFINITY, 6, 3],
        [Number.POSITIVE_INFINITY, 6, 4],
        [Number.POSITIVE_INFINITY, 6, 5, 3],
        [Number.POSITIVE_INFINITY, 6, 6, 4],
        [Number.POSITIVE_INFINITY, 6, 6, 5, 3],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 4],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 5, 3],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 6, 4],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 6, 5, 3],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 6, 6, 4],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 6, 6, 5, 3],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 6, 6, 6, 4],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 6, 6, 6, 5, 3],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 6, 6, 6, 6, 4],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 6, 6, 6, 6, 5, 3],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 6, 6, 6, 6, 6, 4],
        [Number.POSITIVE_INFINITY, 6, 6, 6, 6, 6, 6, 6, 6, 6],
      ],
    },
    hybrid: {
      high: [
        [Number.POSITIVE_INFINITY, 2],
        [Number.POSITIVE_INFINITY, 3],
        [Number.POSITIVE_INFINITY, 4],
        [Number.POSITIVE_INFINITY, 4, 2],
        [Number.POSITIVE_INFINITY, 4, 3],
        [Number.POSITIVE_INFINITY, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 3],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 3],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 3],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 3],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 4, 3],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 4, 4, 3],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 4, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 4, 4, 4, 3],
        [Number.POSITIVE_INFINITY, 4, 4, 4, 4, 4, 4, 4, 4, 4],
      ],
    },
    prestige: {
      low: [
        [Number.POSITIVE_INFINITY, 1],
        [Number.POSITIVE_INFINITY, 2],
        [Number.POSITIVE_INFINITY, 3],
        [Number.POSITIVE_INFINITY, 3, 1],
        [Number.POSITIVE_INFINITY, 4, 2],
        [Number.POSITIVE_INFINITY, 4, 3],
        [Number.POSITIVE_INFINITY, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 4, 4, 2],
        [Number.POSITIVE_INFINITY, 5, 4, 3],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
        [Number.POSITIVE_INFINITY, 5, 4, 3, 1],
      ],
    },
  },
  spellsPreparedPerDay: {
    prepared: {
      low: [
        [null],
        [null],
        [null],
        [null, 0],
        [null, 1],
        [null, 1],
        [null, 1, 0],
        [null, 1, 1],
        [null, 2, 1],
        [null, 2, 1, 0],
        [null, 2, 1, 1],
        [null, 2, 2, 1],
        [null, 3, 2, 1, 0],
        [null, 3, 2, 1, 1],
        [null, 3, 2, 2, 1],
        [null, 3, 3, 2, 1],
        [null, 4, 3, 2, 1],
        [null, 4, 3, 2, 2],
        [null, 4, 3, 3, 2],
        [null, 4, 4, 3, 3],
      ],
      med: [
        [3, 1],
        [4, 2],
        [4, 3],
        [4, 3, 1],
        [4, 4, 2],
        [5, 4, 3],
        [5, 4, 3, 1],
        [5, 4, 4, 2],
        [5, 5, 4, 3],
        [5, 5, 4, 3, 1],
        [5, 5, 4, 4, 2],
        [5, 5, 5, 4, 3],
        [5, 5, 5, 4, 3, 1],
        [5, 5, 5, 4, 4, 2],
        [5, 5, 5, 5, 4, 3],
        [5, 5, 5, 5, 4, 3, 1],
        [5, 5, 5, 5, 4, 4, 2],
        [5, 5, 5, 5, 5, 4, 3],
        [5, 5, 5, 5, 5, 5, 4],
        [5, 5, 5, 5, 5, 5, 5],
      ],
      high: [
        [3, 1],
        [4, 2],
        [4, 2, 1],
        [4, 3, 2],
        [4, 3, 2, 1],
        [4, 3, 3, 2],
        [4, 4, 3, 2, 1],
        [4, 4, 3, 3, 2],
        [4, 4, 4, 3, 2, 1],
        [4, 4, 4, 3, 3, 2],
        [4, 4, 4, 4, 3, 2, 1],
        [4, 4, 4, 4, 3, 3, 2],
        [4, 4, 4, 4, 4, 3, 2, 1],
        [4, 4, 4, 4, 4, 3, 3, 2],
        [4, 4, 4, 4, 4, 4, 3, 2, 1],
        [4, 4, 4, 4, 4, 4, 3, 3, 2],
        [4, 4, 4, 4, 4, 4, 4, 3, 2, 1],
        [4, 4, 4, 4, 4, 4, 4, 3, 3, 2],
        [4, 4, 4, 4, 4, 4, 4, 4, 3, 3],
        [4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
      ],
    },
    spontaneous: {
      low: [
        [2],
        [3],
        [4],
        [4, 2],
        [5, 3],
        [5, 4],
        [6, 4, 2],
        [6, 4, 3],
        [6, 5, 4],
        [6, 5, 4, 2],
        [6, 5, 4, 3],
        [6, 6, 5, 4],
        [6, 6, 5, 4, 2],
        [6, 6, 5, 4, 3],
        [6, 6, 6, 5, 4],
        [6, 6, 6, 5, 4],
        [6, 6, 6, 5, 4],
        [6, 6, 6, 6, 5],
        [6, 6, 6, 6, 5],
        [6, 6, 6, 6, 5],
      ],
      med: [
        [4, 2],
        [5, 3],
        [6, 4],
        [6, 4, 2],
        [6, 4, 3],
        [6, 4, 4],
        [6, 5, 4, 2],
        [6, 5, 4, 3],
        [6, 5, 4, 4],
        [6, 5, 5, 4, 2],
        [6, 6, 5, 4, 3],
        [6, 6, 5, 4, 4],
        [6, 6, 5, 5, 4, 2],
        [6, 6, 6, 5, 4, 3],
        [6, 6, 6, 5, 4, 4],
        [6, 6, 6, 5, 5, 4, 2],
        [6, 6, 6, 6, 5, 4, 3],
        [6, 6, 6, 6, 5, 4, 4],
        [6, 6, 6, 6, 5, 5, 4],
        [6, 6, 6, 6, 6, 5, 5],
      ],
      high: [
        [4, 2],
        [5, 2],
        [5, 3],
        [6, 3, 1],
        [6, 4, 2],
        [7, 4, 2, 1],
        [7, 5, 3, 2],
        [8, 5, 3, 2, 1],
        [8, 5, 4, 3, 2],
        [9, 5, 4, 3, 2, 1],
        [9, 5, 5, 4, 3, 2],
        [9, 5, 5, 4, 3, 2, 1],
        [9, 5, 5, 4, 4, 3, 2],
        [9, 5, 5, 4, 4, 3, 2, 1],
        [9, 5, 5, 4, 4, 4, 3, 2],
        [9, 5, 5, 4, 4, 4, 3, 2, 1],
        [9, 5, 5, 4, 4, 4, 3, 3, 2],
        [9, 5, 5, 4, 4, 4, 3, 3, 2, 1],
        [9, 5, 5, 4, 4, 4, 3, 3, 3, 2],
        [9, 5, 5, 4, 4, 4, 3, 3, 3, 3],
      ],
    },
    hybrid: {
      high: [
        [4, 2],
        [5, 2],
        [5, 3],
        [6, 3, 1],
        [6, 4, 2],
        [7, 4, 2, 1],
        [7, 5, 3, 2],
        [8, 5, 3, 2, 1],
        [8, 5, 4, 3, 2],
        [9, 5, 4, 3, 2, 1],
        [9, 5, 5, 4, 3, 2],
        [9, 5, 5, 4, 3, 2, 1],
        [9, 5, 5, 4, 4, 3, 2],
        [9, 5, 5, 4, 4, 3, 2, 1],
        [9, 5, 5, 4, 4, 4, 3, 2],
        [9, 5, 5, 4, 4, 4, 3, 2, 1],
        [9, 5, 5, 4, 4, 4, 3, 3, 2],
        [9, 5, 5, 4, 4, 4, 3, 3, 2, 1],
        [9, 5, 5, 4, 4, 4, 3, 3, 3, 2],
        [9, 5, 5, 4, 4, 4, 3, 3, 3, 3],
      ],
    },
    prestige: {
      low: [
        [null, 2],
        [null, 3],
        [null, 4],
        [null, 4, 2],
        [null, 4, 3],
        [null, 4, 4],
        [null, 5, 4, 2],
        [null, 5, 4, 3],
        [null, 5, 4, 4],
        [null, 5, 5, 4, 2],
        [null, 5, 5, 4, 2],
        [null, 5, 5, 4, 2],
        [null, 5, 5, 4, 2],
        [null, 5, 5, 4, 2],
        [null, 5, 5, 4, 2],
        [null, 5, 5, 4, 2],
        [null, 5, 5, 4, 2],
        [null, 5, 5, 4, 2],
        [null, 5, 5, 4, 2],
        [null, 5, 5, 4, 2],
      ],
    },
  },
});

/* -------------------------------------------- */

/**
 * Character senses options
 */
export const senses = /** @type {const} */ ({
  lv: "PF1.Sense.vision",
  bs: "PF1.Sense.blindsight",
  bse: "PF1.Sense.blindsense",
  dv: "PF1.Sense.darkvision",
  ts: "PF1.Sense.tremorsense",
  tr: "PF1.Sense.trueseeing",
  ll: "PF1.Sense.lowlight",
  ls: "PF1.Sense.lifesense",
  si: "PF1.Sense.seeInvis",
  sid: "PF1.Sense.seeInDark",
  sc: "PF1.Sense.scent",
  ths: "PF1.Sense.thoughtsense",
});

/* -------------------------------------------- */

/**
 * All Skills
 */
export const skills = /** @type {const} */ ({
  acr: {
    label: "PF1.Skills.acr",
    ability: "dex",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.gGfJO90ZuRT4sZ9X",
    acp: true,
  },
  apr: {
    label: "PF1.Skills.apr",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.QGxoGsSIAOoe5dTW",
    background: true,
  },
  art: {
    label: "PF1.Skills.art",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.vH2PLto0QPzkG4io",
    background: true,
    subskills: true,
  },
  blf: {
    label: "PF1.Skills.blf",
    ability: "cha",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.kRK5XwVBvcMi35w2",
  },
  clm: {
    label: "PF1.Skills.clm",
    ability: "str",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.ZAwjVOTwsBpZRgw4",
    acp: true,
  },
  crf: {
    label: "PF1.Skills.crf",
    ability: "crf",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.3E8pxbjI8MD3JbfQ",
    background: true,
    subskills: true,
  },
  dip: {
    label: "PF1.Skills.dip",
    ability: "cha",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.uB9Fy36RUjibxqvt",
  },
  dev: {
    label: "PF1.Skills.dev",
    ability: "dex",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.cSdUATLHBFfw3v4s",
    rt: true,
    acp: true,
  },
  dis: {
    label: "PF1.Skills.dis",
    ability: "cha",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.xg25z3GIpS590NDW",
  },
  esc: {
    label: "PF1.Skills.esc",
    ability: "dex",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.DTNlXXg77s3178WJ",
    acp: true,
  },
  fly: {
    label: "PF1.Skills.fly",
    ability: "dex",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.iH69GIwm8BjecrPN",
    acp: true,
  },
  han: {
    label: "PF1.Skills.han",
    ability: "cha",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.IrVgSeMcAM8rAh2B",
    background: true,
    rt: true,
  },
  hea: {
    label: "PF1.Skills.hea",
    ability: "wis",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.nHbYSOoe1SzqEO9w",
  },
  int: {
    label: "PF1.Skills.int",
    ability: "cha",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.KNn8uxHu23phKC0y",
  },
  kar: {
    label: "PF1.Skills.kar",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.BWeqgXSZvUQl68vt",
    rt: true,
  },
  kdu: {
    label: "PF1.Skills.kdu",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.BWeqgXSZvUQl68vt",
    rt: true,
  },
  ken: {
    label: "PF1.Skills.ken",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.BWeqgXSZvUQl68vt",
    background: true,
    rt: true,
  },
  kge: {
    label: "PF1.Skills.kge",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.BWeqgXSZvUQl68vt",
    background: true,
    rt: true,
  },
  khi: {
    label: "PF1.Skills.khi",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.BWeqgXSZvUQl68vt",
    background: true,
    rt: true,
  },
  klo: {
    label: "PF1.Skills.klo",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.BWeqgXSZvUQl68vt",
    rt: true,
  },
  kna: {
    label: "PF1.Skills.kna",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.BWeqgXSZvUQl68vt",
    rt: true,
  },
  kno: {
    label: "PF1.Skills.kno",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.BWeqgXSZvUQl68vt",
    background: true,
    rt: true,
  },
  kpl: {
    label: "PF1.Skills.kpl",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.BWeqgXSZvUQl68vt",
    rt: true,
  },
  kre: {
    label: "PF1.Skills.kre",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.BWeqgXSZvUQl68vt",
    rt: true,
  },
  lin: {
    label: "PF1.Skills.lin",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.SqLm3Deag2FpP8ty",
    background: true,
    rt: true,
  },
  lor: {
    label: "PF1.Skills.lor",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.rExcBHs5GTiWLlo8",
    background: true,
    subskills: true,
    rt: true,
  },
  per: {
    label: "PF1.Skills.per",
    ability: "wis",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.2h6hz5AkTDxKPFxr",
  },
  prf: {
    label: "PF1.Skills.prf",
    ability: "cha",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.emzBKDFNkNnC7N8u",
    background: true,
    subskills: true,
  },
  pro: {
    label: "PF1.Skills.pro",
    ability: "wis",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.224EaK0K72NhCeRi",
    background: true,
    subskills: true,
    rt: true,
  },
  rid: {
    label: "PF1.Skills.rid",
    ability: "dex",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.xQbTtefpEfEaOYo7",
    acp: true,
  },
  sen: {
    label: "PF1.Skills.sen",
    ability: "cha",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.ka0VQGItdrWw3paO",
  },
  slt: {
    label: "PF1.Skills.slt",
    ability: "dex",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.joza8kAIiImrPft7",
    background: true,
    rt: true,
    acp: true,
  },
  spl: {
    label: "PF1.Skills.spl",
    ability: "int",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.VRD7jxiIAxKPt6EF",
    rt: true,
  },
  ste: {
    label: "PF1.Skills.ste",
    ability: "dex",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.wRWHk7tCUHR99PzD",
    acp: true,
  },
  sur: {
    label: "PF1.Skills.sur",
    ability: "wis",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.pLdYavy4nssLEoGV",
  },
  swm: {
    label: "PF1.Skills.swm",
    ability: "str",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.xhmDhOXuBbfVcD0Q",
    acp: true,
  },
  umd: {
    label: "PF1.Skills.umd",
    ability: "cha",
    journal: "Compendium.pf1.rules.JournalEntry.x175kVqUfLGPt8tC.JournalEntryPage.A8j7nF6qHwuGEC2E",
  },
});

/**
 * Skills relating to movement
 */
export const movementSkills = new Set(/** @type {const} */ (["acr", "swm", "clm", "fly"]));

/**
 * Skill to movement mode mapping.
 */
export const movementSkillMap = /** @type {const} */ ({
  swm: "swim",
  clm: "climb",
  fly: "fly",
});

/**
 * Array of skills that are only shown with background skills optional rule enabled.
 */
export const backgroundOnlySkills = new Set(/** @type {const} */ (["lor", "art"]));

/**
 * Number of background skills per level gained from valid classes.
 *
 * @type {number}
 */
export const backgroundSkillsPerLevel = 2;

/**
 * Valid class types to grant background skills.
 */
export const backgroundSkillClasses = new Set(/** @type {const} */ (["base", "prestige"]));

/**
 * Valid class types to grant favored class bonuses.
 *
 * @see https://www.aonprd.com/Rules.aspx?ID=344
 *
 * @remarks
 * - Prestige is included due to Favored Prestige Class feat.
 * - NPC is also valid as it is not omitted by any rules about favored class.
 * - Only mythic paths and racial HD are omitted.
 */
export const favoredClassTypes = new Set(/** @type {const} */ (["base", "prestige", "npc"]));

/**
 * Bonus modifier granted to class skills.
 *
 * @type {number}
 */
export const classSkillBonus = 3;

/**
 * Hit Die Progressions
 *
 * Does not include the default full progression or custom.
 *
 * `custom` is reserved ID.
 */
export const hitDieProgression = /** @type {const} */ ({
  animal: {
    label: "PF1.HDProgression.Types.animal",
    formula: "round(@level * 0.75) + 1",
  },
  eidolon: {
    label: "PF1.HDProgression.Types.eidolon",
    // Note: pure level * 3/4 causes incorrect progression, the -1+1 is to cause minor rounding shift
    formula: "round((@level - 1) * 0.75) + 1",
  },
});

/* -------------------------------------------- */

/**
 * Class Caster Progression
 *
 * This is a static cache of compendium content and thus may be out of sync with customizations.
 *
 * Used by {@link pf1.models.item.SpellModel.getMinCLFromData}
 *
 * @todo Generate this from indexes.
 */
export const classCasterType = /** @type {const} */ ({
  sorcerer: "high",
  wizard: "high",
  cleric: "high",
  oracle: "high",
  druid: "high",
  psychic: "high",
  shaman: "high",
  witch: "high",
  alchemist: "med",
  bard: "med",
  hunter: "med",
  inquisitor: "med",
  investigator: "med",
  magus: "med",
  mesmerist: "med",
  occultist: "med",
  skald: "med",
  spiritualist: "med",
  summoner: "med",
  summonerUnchained: "med",
  antipaladin: "low",
  bloodrager: "low",
  medium: "low",
  paladin: "low",
  ranger: "low",
});

/**
 * Spellcasting
 *
 * Caster types and kinds of spells
 */
export const spellcasting = /** @type {const} */ ({
  type: {
    spontaneous: "PF1.SpellPrepSpontaneous",
    prepared: "PF1.SpellPrepPrepared",
    hybrid: "PF1.Arcanist",
  },
  spells: {
    arcane: "PF1.Spellcasting.Type.Arcane",
    divine: "PF1.Spellcasting.Type.Divine",
    psychic: "PF1.Spellcasting.Type.Psychic",
    alchemy: "PF1.Spellcasting.Type.Alchemy",
  },
});

/**
 * Spell Descriptors
 */
export const spellDescriptors = /** @type {const} */ ({
  acid: "PF1.SpellDescriptors.acid",
  air: "PF1.SpellDescriptors.air",
  chaotic: "PF1.SpellDescriptors.chaotic",
  cold: "PF1.SpellDescriptors.cold",
  curse: "PF1.SpellDescriptors.curse",
  darkness: "PF1.SpellDescriptors.darkness",
  death: "PF1.SpellDescriptors.death",
  disease: "PF1.SpellDescriptors.disease",
  draconic: "PF1.SpellDescriptors.draconic",
  earth: "PF1.SpellDescriptors.earth",
  electricity: "PF1.SpellDescriptors.electricity",
  emotion: "PF1.SpellDescriptors.emotion",
  evil: "PF1.SpellDescriptors.evil",
  fear: "PF1.SpellDescriptors.fear",
  fire: "PF1.SpellDescriptors.fire",
  force: "PF1.SpellDescriptors.force",
  good: "PF1.SpellDescriptors.good",
  languageDependent: "PF1.SpellDescriptors.languageDependent",
  lawful: "PF1.SpellDescriptors.lawful",
  light: "PF1.SpellDescriptors.light",
  meditative: "PF1.SpellDescriptors.meditative",
  mindAffecting: "PF1.SpellDescriptors.mindAffecting",
  pain: "PF1.SpellDescriptors.pain",
  poison: "PF1.SpellDescriptors.poison",
  ruse: "PF1.SpellDescriptors.ruse",
  shadow: "PF1.SpellDescriptors.shadow",
  sonic: "PF1.SpellDescriptors.sonic",
  water: "PF1.SpellDescriptors.water",
});

/**
 * @deprecated May be removed in the future without warning.
 * @category Deprecated
 */
export const magicAuraByLevel = /** @type {const} */ ({
  spell: [
    { power: "faint", level: 1 },
    { power: "moderate", level: 4 },
    { power: "strong", level: 7 },
    { power: "overwhelming", level: 10 },
  ],
  item: [
    { power: "faint", level: 1 },
    { power: "moderate", level: 6 },
    { power: "strong", level: 12 },
    { power: "overwhelming", level: 21 },
  ],
});

/**
 * Aura Strengths
 *
 * @readonly
 * @enum {string}
 */
export const auraStrengths = /** @type {const} */ ({
  1: "PF1.Aura.Strength.faint",
  2: "PF1.Aura.Strength.moderate",
  3: "PF1.Aura.Strength.strong",
  4: "PF1.Aura.Strength.overwhelming",
});

/**
 * Weapon Types
 */
export const weaponTypes = /** @type {const} */ ({
  simple: {
    _label: "PF1.Subtypes.Item.weapon.simple.one",
    light: "PF1.WeaponSubtypes.light",
    "1h": "PF1.WeaponSubtypes.1h",
    "2h": "PF1.WeaponSubtypes.2h",
    ranged: "PF1.WeaponSubtypes.ranged",
  },
  martial: {
    _label: "PF1.Subtypes.Item.weapon.martial.one",
    light: "PF1.WeaponSubtypes.light",
    "1h": "PF1.WeaponSubtypes.1h",
    "2h": "PF1.WeaponSubtypes.2h",
    ranged: "PF1.WeaponSubtypes.ranged",
  },
  exotic: {
    _label: "PF1.Subtypes.Item.weapon.exotic.one",
    light: "PF1.WeaponSubtypes.light",
    "1h": "PF1.WeaponSubtypes.1h",
    "2h": "PF1.WeaponSubtypes.2h",
    ranged: "PF1.WeaponSubtypes.ranged",
  },
  firearm: {
    _label: "PF1.Subtypes.Item.weapon.firearm.one",
    ranged: "PF1.WeaponSubtypes.ranged",
  },
  siege: {
    _label: "PF1.Subtypes.Item.weapon.siege.one",
    assault: "PF1.WeaponSubtypes.assault",
    indirect: "PF1.WeaponSubtypes.indirect",
    direct: "PF1.WeaponSubtypes.direct",
  },
  heavy: {
    _label: "PF1.Subtypes.Item.weapon.heavy.one",
    ranged: "PF1.WeaponSubtypes.ranged",
  },
  misc: {
    _label: "PF1.Subtypes.Item.weapon.misc.one",
    splash: "PF1.WeaponSubtypes.splash",
    other: "PF1.Other",
  },
});

/**
 * Weapon groups that a weapon can belong to
 */
export const weaponGroups = /** @type {const} */ ({
  axes: "PF1.WeaponGroup.axes",
  bladesHeavy: "PF1.WeaponGroup.bladesHeavy",
  bladesLight: "PF1.WeaponGroup.bladesLight",
  bows: "PF1.WeaponGroup.bows",
  close: "PF1.WeaponGroup.close",
  crossbows: "PF1.WeaponGroup.crossbows",
  double: "PF1.WeaponGroup.double",
  firearms: "PF1.WeaponGroup.firearms",
  flails: "PF1.WeaponGroup.flails",
  hammers: "PF1.WeaponGroup.hammers",
  monk: "PF1.WeaponGroup.monk",
  natural: "PF1.WeaponGroup.natural",
  polearms: "PF1.WeaponGroup.polearms",
  siegeEngines: "PF1.WeaponGroup.siegeEngines",
  spears: "PF1.WeaponGroup.spears",
  thrown: "PF1.WeaponGroup.thrown",
  tribal: "PF1.WeaponGroup.tribal",
});

/* -------------------------------------------- */

/**
 * Define the set of weapon property flags which can exist on a weapon
 */
export const weaponProperties = /** @type {const} */ ({
  ato: "PF1.WeaponProperty.Automatic",
  blc: "PF1.WeaponProperty.Blocking",
  brc: "PF1.WeaponProperty.Brace",
  dea: "PF1.WeaponProperty.Deadly",
  dst: "PF1.WeaponProperty.Distracting",
  dbl: "PF1.WeaponProperty.Double",
  dis: "PF1.WeaponProperty.Disarm",
  fin: "PF1.WeaponProperty.Finesse",
  frg: "PF1.WeaponProperty.Fragile",
  grp: "PF1.WeaponProperty.Grapple",
  imp: "PF1.WeaponProperty.Improvised",
  mnk: "PF1.WeaponProperty.Monk",
  nnl: "PF1.WeaponProperty.NonLethal",
  prf: "PF1.WeaponProperty.Performance",
  rch: "PF1.WeaponProperty.Reach",
  sct: "PF1.WeaponProperty.Scatter",
  sma: "PF1.WeaponProperty.SemiAutomatic",
  slf: "PF1.WeaponProperty.SlowFiring",
  snd: "PF1.WeaponProperty.Sunder",
  spc: "PF1.WeaponProperty.Special",
  thr: "PF1.WeaponProperty.Thrown",
  trp: "PF1.WeaponProperty.Trip",
});

/**
 * The components required for casting a spell
 */
export const spellComponents = /** @type {const} */ ({
  verbal: "PF1.SpellComponents.Type.verbal.Abbr",
  somatic: "PF1.SpellComponents.Type.somatic.Abbr",
  thought: "PF1.SpellComponents.Type.thought.Abbr",
  emotion: "PF1.SpellComponents.Type.emotion.Abbr",
  material: "PF1.SpellComponents.Type.material.Abbr",
  focus: "PF1.SpellComponents.Type.focus.Abbr",
  divineFocus: "PF1.SpellComponents.Type.divineFocus.Abbr",
});

/**
 * Spell schools
 */
export const spellSchools = /** @type {const} */ ({
  abj: "PF1.SpellSchools.abj",
  con: "PF1.SpellSchools.con",
  div: "PF1.SpellSchools.div",
  enc: "PF1.SpellSchools.enc",
  evo: "PF1.SpellSchools.evo",
  ill: "PF1.SpellSchools.ill",
  nec: "PF1.SpellSchools.nec",
  trs: "PF1.SpellSchools.tra",
  uni: "PF1.SpellSchools.uni",
  misc: "PF1.Misc.Label",
});

/**
 * Spell subschools
 */
export const spellSubschools = /** @type {const} */ ({
  calling: "PF1.SpellSubschools.calling",
  charm: "PF1.SpellSubschools.charm",
  compulsion: "PF1.SpellSubschools.compulsion",
  creation: "PF1.SpellSubschools.creation",
  figment: "PF1.SpellSubschools.figment",
  glamer: "PF1.SpellSubschools.glamer",
  haunted: "PF1.SpellSubschools.haunted",
  healing: "PF1.SpellSubschools.healing",
  pattern: "PF1.SpellSubschools.pattern",
  phantasm: "PF1.SpellSubschools.phantasm",
  polymorph: "PF1.SpellSubschools.polymorph",
  scrying: "PF1.SpellSubschools.scrying",
  shadow: "PF1.SpellSubschools.shadow",
  summoning: "PF1.SpellSubschools.summoning",
  teleportation: "PF1.SpellSubschools.teleportation",
});

/**
 * Dictionary of subschools per shool
 *
 * @satisfies {Record<keyof typeof spellSchools, Array<keyof typeof spellSubschools>>}
 */
export const spellSubschoolsMap = /** @type {const} */ ({
  abj: [],
  con: ["calling", "creation", "healing", "summoning", "teleportation"],
  div: ["scrying"],
  enc: ["charm", "compulsion"],
  evo: [],
  ill: ["figment", "glamer", "pattern", "phantasm", "shadow"],
  nec: ["haunted"],
  trs: ["polymorph"],
  uni: [],
  misc: Object.keys(spellSubschools),
});

/**
 * Spell levels
 */
export const spellLevels = /** @type {const} */ ({
  0: "PF1.SpellLevels.0",
  1: "PF1.SpellLevels.1",
  2: "PF1.SpellLevels.2",
  3: "PF1.SpellLevels.3",
  4: "PF1.SpellLevels.4",
  5: "PF1.SpellLevels.5",
  6: "PF1.SpellLevels.6",
  7: "PF1.SpellLevels.7",
  8: "PF1.SpellLevels.8",
  9: "PF1.SpellLevels.9",
});

/* -------------------------------------------- */

/**
 * Condition types for condition immunities and resistances selection
 */
export const conditionTypes = /** @type {const} */ ({
  bleed: "PF1.Condition.bleed",
  blind: "PF1.Condition.blind",
  confuse: "PF1.Condition.confused",
  curse: "PF1.Condition.curse",
  daze: "PF1.Condition.dazed",
  dazzle: "PF1.Condition.dazzled",
  deaf: "PF1.Condition.deaf",
  deathEffects: "PF1.Condition.deathEffects",
  disease: "PF1.Condition.disease",
  energyDrain: "PF1.Condition.energyDrain",
  exhausted: "PF1.Condition.exhausted",
  fatigue: "PF1.Condition.fatigued",
  fear: "PF1.Condition.fear",
  moraleEffects: "PF1.Condition.moraleEffects",
  mindAffecting: "PF1.Condition.mindAffecting",
  poison: "PF1.Condition.poison",
  sicken: "PF1.Condition.sickened",
  paralyze: "PF1.Condition.paralyzed",
  petrify: "PF1.Condition.petrified",
  polymorph: "PF1.Condition.polymorph",
  stun: "PF1.Condition.stunned",
  sleep: "PF1.Condition.sleep",
});

export const buffTypes = /** @type {const} */ ({
  temp: "PF1.Subtypes.Item.buff.temp.one",
  spell: "PF1.Subtypes.Item.buff.spell.one",
  feat: "PF1.Subtypes.Item.buff.feat.one",
  perm: "PF1.Subtypes.Item.buff.perm.one",
  item: "PF1.Subtypes.Item.buff.item.one",
  misc: "PF1.Subtypes.Item.buff.misc.one",
});

/**
 * Formula for determining extra attacks for BAB iteratives
 *
 * @type {string}
 */
export const iterativeExtraAttacks = "min(3, ceil(@bab / 5) - 1)";

/**
 * Formula for determining attack modifier for BAB iteratives
 *
 * @type {string}
 */
export const iterativeAttackModifier = "@attackCount * -5";

/**
 * Natural attack configuration.
 *
 * @todo Move more hardcoded definitions here.
 */
export const naturalAttacks = /** @type {const} */ ({
  secondary: {
    penalty: "-5",
  },
});

/**
 * Extra Attacks configurations
 *
 * @example
 * Custom additional option
 * ```js
 * pf1.config.extraAttacks.turboMonk = {
 *   label: "Turbo Monk",
 *   iteratives: true,
 *   count: "floor(@bab / 3)",
 *   bonus: "@attackCount * -2",
 *   manual: true,
 * };
 * ```
 */
export const extraAttacks = /** @type {const} */ ({
  // Standard: BAB iteratives
  standard: {
    label: "PF1.ExtraAttacks.Standard",
    iteratives: true,
    manual: false,
    formula: false,
  },
  // Advanced: BAB iteratives + manual extra attacks and custom formula
  advanced: {
    label: "PF1.ExtraAttacks.Types.advanced",
    iteratives: true,
    manual: true,
    formula: true,
  },
  // Chained Monk's Flurry of Blows
  // Requires BAB override and class association
  flurry: {
    label: "PF1.ExtraAttacks.Types.flurry",
    count: "ceil(@class.level / 7)",
    bonus: "-(@attackSetCount * 5)",
    bonusLabel: "PF1.ExtraAttacks.FlurryBonus",
    attackLabel: "PF1.ExtraAttacks.FlurryAttack",
    flavor: "PF1.ExtraAttacks.FlurryFlavor",
    modToAll: "-(@fullAttack * 2)",
    iteratives: true,
    manual: false,
    formula: false,
  },
  // Unchained Monk's Flurry of Blows
  // Requires class association
  unflurry: {
    label: "PF1.ExtraAttacks.Types.unflurry",
    count: "floor((@class.level + 9) / 10)",
    // bonus: "0",
    flavor: "PF1.ExtraAttacks.FlurryFlavor",
    attackLabel: "PF1.ExtraAttacks.FlurryAttack",
    iteratives: true,
    manual: false,
    formula: false,
  },
  // Custom: No BAB iteratives but with manual extra attacks and custom formula
  custom: {
    label: "PF1.ExtraAttacks.Custom",
    iteratives: false,
    manual: true,
    formula: true,
  },
});

/**
 * Conditional modifier targets
 *
 * Dictionaries of conditional modifier targets, each with a label and sub-categories
 */
export const conditionalTargets = /** @type {const} */ ({
  attack: {
    _label: "PF1.Context.Attack.All",
    allAttack: "PF1.All",
    hasteAttack: "PF1.ChangeFlags.haste",
    rapidShotAttack: "PF1.ChangeFlags.rapidShot",
  },
  damage: {
    _label: "PF1.Damage.Label",
    allDamage: "PF1.All",
    hasteDamage: "PF1.ChangeFlags.haste",
    rapidShotDamage: "PF1.ChangeFlags.rapidShot",
  },
  enhancement: {
    _label: "PF1.Enhancement.Label",
  },
  size: {
    _label: "PF1.Size",
  },
  critMult: {
    _label: "PF1.Critical.Multiplier",
  },
  effect: {
    _label: "PF1.Effect.many",
  },
  misc: {
    _label: "PF1.Misc.Short",
  },
});

// Default filters to exclude secondary actors
const baseActorFilters = () => ({ actor: { exclude: ["haunt", "vehicle", "trap"] } });
const baseTypeFilters = () => ({ exclude: ["dodge", "deflection", "resist", "haste"] });

/**
 * Change targets
 *
 * Dictionaries of change/buff targets, each with a label and a category it belongs to,
 * as well as a sort value that determines this buffTarget's priority when Changes are applied.
 */
export const buffTargets = /** @type {const} */ ({
  acpA: { label: "PF1.ACP.Armor", category: "misc", sort: 10_000, filters: { ...baseActorFilters() }, untyped: true },
  acpS: { label: "PF1.ACP.Shield", category: "misc", sort: 11_000, filters: { ...baseActorFilters() }, untyped: true },
  mDexA: { label: "PF1.MaxDex.Armor", category: "misc", sort: 20_000, untyped: true },
  mDexS: { label: "PF1.MaxDex.Shield", category: "misc", sort: 21_000, untyped: true },
  // Ability scores
  str: { label: "PF1.AbilityScores.str.Label", category: "ability", sort: 30_000, types: { ...baseTypeFilters() } },
  dex: { label: "PF1.AbilityScores.dex.Label", category: "ability", sort: 31_000, types: { ...baseTypeFilters() } },
  con: { label: "PF1.AbilityScores.con.Label", category: "ability", sort: 32_000, types: { ...baseTypeFilters() } },
  int: { label: "PF1.AbilityScores.int.Label", category: "ability", sort: 33_000, types: { ...baseTypeFilters() } },
  wis: { label: "PF1.AbilityScores.wis.Label", category: "ability", sort: 34_000, types: { ...baseTypeFilters() } },
  cha: { label: "PF1.AbilityScores.cha.Label", category: "ability", sort: 35_000, types: { ...baseTypeFilters() } },
  strMod: {
    label: "PF1.AbilityScores.str.Modifier",
    category: "ability",
    sort: 40_000,
    types: { ...baseTypeFilters() },
  },
  dexMod: {
    label: "PF1.AbilityScores.dex.Modifier",
    category: "ability",
    sort: 41_000,
    types: { ...baseTypeFilters() },
  },
  conMod: {
    label: "PF1.AbilityScores.con.Modifier",
    category: "ability",
    sort: 42_000,
    types: { ...baseTypeFilters() },
  },
  intMod: {
    label: "PF1.AbilityScores.int.Modifier",
    category: "ability",
    sort: 43_000,
    types: { ...baseTypeFilters() },
  },
  wisMod: {
    label: "PF1.AbilityScores.wis.Modifier",
    category: "ability",
    sort: 44_000,
    types: { ...baseTypeFilters() },
  },
  chaMod: {
    label: "PF1.AbilityScores.cha.Modifier",
    category: "ability",
    sort: 45_000,
    types: { ...baseTypeFilters() },
  },
  strPen: { label: "PF1.AbilityScores.str.Penalty", category: "ability", sort: 50_000, untyped: true },
  dexPen: { label: "PF1.AbilityScores.dex.Penalty", category: "ability", sort: 51_000, untyped: true },
  conPen: { label: "PF1.AbilityScores.con.Penalty", category: "ability", sort: 52_000, untyped: true },
  intPen: { label: "PF1.AbilityScores.int.Penalty", category: "ability", sort: 53_000, untyped: true },
  wisPen: { label: "PF1.AbilityScores.wis.Penalty", category: "ability", sort: 54_000, untyped: true },
  chaPen: { label: "PF1.AbilityScores.cha.Penalty", category: "ability", sort: 55_000, untyped: true },
  "~strDrain": { internal: true, sort: 56_100 },
  "~dexDrain": { internal: true, sort: 56_200 },
  "~conDrain": { internal: true, sort: 56_300 },
  "~intDrain": { internal: true, sort: 56_400 },
  "~wisDrain": { internal: true, sort: 56_500 },
  "~chaDrain": { internal: true, sort: 56_600 },
  // Carrying
  carryStr: { label: "PF1.Carry.Strength", category: "misc", sort: 60_000, filters: { ...baseActorFilters() } },
  carryMult: {
    label: "PF1.Carry.Multiplier",
    category: "misc",
    sort: 61_000,
    filters: { ...baseActorFilters() },
    untyped: true,
  },
  // Size
  size: {
    label: "PF1.Size",
    category: "misc",
    sort: 63_000,
    filters: { ...baseActorFilters() },
    simple: true,
    types: { ...baseTypeFilters() },
  },
  reach: { label: "PF1.Changes.Target.Reach", category: "misc", sort: 65_000, untyped: true },
  // Age
  ageCategory: {
    label: "PF1.AgeCategory.Base",
    category: "misc",
    sort: 62_000,
    filters: { ...baseActorFilters() },
    untyped: true,
  },
  ageCategoryPhysical: {
    label: "PF1.AgeCategory.physical",
    category: "misc",
    sort: 62_250,
    filters: { ...baseActorFilters() },
    untyped: true,
  },
  ageCategoryMental: {
    label: "PF1.AgeCategory.mental",
    category: "misc",
    sort: 62_500,
    filters: { ...baseActorFilters() },
    untyped: true,
  },
  // Skills
  skills: {
    label: "PF1.Changes.Target.Skill.All",
    category: "skills",
    sort: 75_000, // Specific skills inherit this number and go up from there
    deferred: true,
    filters: { ...baseActorFilters() },
    types: { ...baseTypeFilters() },
  },
  unskills: {
    label: "PF1.Changes.Target.Skill.Untrained",
    category: "skills",
    sort: 75_010,
    deferred: true,
    filters: { ...baseActorFilters() },
    types: { ...baseTypeFilters() },
  },
  skill: { internal: true, sort: 75_020 },
  // Ability skills
  strSkills: {
    label: "PF1.Changes.Target.Ability.str.Skill",
    category: "skills",
    sort: 80_100,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  dexSkills: {
    label: "PF1.Changes.Target.Ability.dex.Skill",
    category: "skills",
    sort: 80_200,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  conSkills: {
    label: "PF1.Changes.Target.Ability.con.Skill",
    category: "skills",
    sort: 80_300,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  intSkills: {
    label: "PF1.Changes.Target.Ability.int.Skill",
    category: "skills",
    sort: 80_400,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  wisSkills: {
    label: "PF1.Changes.Target.Ability.wis.Skill",
    category: "skills",
    sort: 80_500,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  chaSkills: {
    label: "PF1.Changes.Target.Ability.cha.Skill",
    category: "skills",
    sort: 80_600,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  "skill.knowledge": {
    label: "PF1.Skills.knowledge",
    category: "skill",
    sort: 80_000,
    types: { ...baseTypeFilters() },
  },
  // Ability checks
  allChecks: {
    label: "PF1.Changes.Target.Ability.all.Check",
    category: "abilityChecks",
    sort: 81_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  strChecks: {
    label: "PF1.Changes.Target.Ability.str.Check",
    category: "abilityChecks",
    sort: 81_100,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  dexChecks: {
    label: "PF1.Changes.Target.Ability.dex.Check",
    category: "abilityChecks",
    sort: 81_200,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  conChecks: {
    label: "PF1.Changes.Target.Ability.con.Check",
    category: "abilityChecks",
    sort: 81_300,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  intChecks: {
    label: "PF1.Changes.Target.Ability.int.Check",
    category: "abilityChecks",
    sort: 81_400,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  wisChecks: {
    label: "PF1.Changes.Target.Ability.wis.Check",
    category: "abilityChecks",
    sort: 81_500,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  chaChecks: {
    label: "PF1.Changes.Target.Ability.cha.Check",
    category: "abilityChecks",
    sort: 81_600,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  // Movement
  landSpeed: { label: "PF1.Movement.Mode.land", category: "speed", sort: 90_000, types: { ...baseTypeFilters() } },
  climbSpeed: { label: "PF1.Movement.Mode.climb", category: "speed", sort: 91_000, types: { ...baseTypeFilters() } },
  swimSpeed: { label: "PF1.Movement.Mode.swim", category: "speed", sort: 92_000, types: { ...baseTypeFilters() } },
  burrowSpeed: { label: "PF1.Movement.Mode.burrow", category: "speed", sort: 93_000, types: { ...baseTypeFilters() } },
  flySpeed: { label: "PF1.Movement.Mode.fly", category: "speed", sort: 94_000, types: { ...baseTypeFilters() } },
  allSpeeds: {
    label: "PF1.Changes.Target.Speed.All",
    category: "speed",
    sort: 95_000,
    types: { ...baseTypeFilters() },
  },
  // Defenses
  ac: { label: "PF1.Changes.Target.AC.All", category: "defense", sort: 100_000 },
  aac: { label: "PF1.Changes.Target.AC.Armor", category: "defense", sort: 101_000, types: { exclude: ["haste"] } },
  sac: { label: "PF1.Changes.Target.AC.Shield", category: "defense", sort: 102_000, types: { exclude: ["haste"] } },
  nac: { label: "PF1.Changes.Target.AC.Natural", category: "defense", sort: 103_000, types: { exclude: ["haste"] } },
  tac: { label: "PF1.Changes.Target.AC.Touch", category: "defense", sort: 104_000, types: { exclude: ["haste"] } },
  ffac: {
    label: "PF1.Changes.Target.AC.flatFooted",
    category: "defense",
    sort: 105_000,
    types: { exclude: ["haste"] },
  },
  // Offense
  bab: { label: "PF1.BAB.Label", category: "attack", sort: 111_000, untyped: true },
  "~attackCore": { label: "", category: "attack", sort: 112_000, types: { exclude: ["haste"] } },
  attack: {
    label: "PF1.Changes.Target.Attack.All",
    category: "attack",
    sort: 110_000,
    deferred: true,
    types: { exclude: ["deflect", "dodge", "resist"] },
  },
  wattack: {
    label: "PF1.Changes.Target.Attack.Weapon.All",
    category: "attack",
    sort: 111_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  sattack: {
    label: "PF1.Changes.Target.Attack.Spell.All",
    category: "attack",
    sort: 112_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  mattack: {
    label: "PF1.Changes.Target.Attack.Melee.All",
    category: "attack",
    sort: 113_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  nattack: {
    label: "PF1.Changes.Target.Attack.Natural",
    category: "attack",
    sort: 114_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  rattack: {
    label: "PF1.Changes.Target.Attack.Ranged",
    category: "attack",
    sort: 115_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  tattack: {
    label: "PF1.Changes.Target.Attack.Thrown",
    category: "attack",
    sort: 116_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  // Damage
  damage: {
    label: "PF1.Changes.Target.Damage.All",
    category: "damage",
    sort: 120_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  wdamage: {
    label: "PF1.Changes.Target.Damage.Weapon.All",
    category: "damage",
    sort: 121_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  mwdamage: {
    label: "PF1.Changes.Target.Damage.Weapon.Melee",
    category: "damage",
    sort: 121_100,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  rwdamage: {
    label: "PF1.Changes.Target.Damage.Weapon.Ranged",
    category: "damage",
    sort: 121_200,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  twdamage: {
    label: "PF1.Changes.Target.Damage.Weapon.Thrown",
    category: "damage",
    sort: 121_300,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  rdamage: {
    label: "PF1.Changes.Target.Damage.Ranged.All",
    category: "damage",
    sort: 122_100,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  mdamage: {
    label: "PF1.Changes.Target.Damage.Melee.All",
    category: "damage",
    sort: 122_200,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  ndamage: {
    label: "PF1.Changes.Target.Damage.Natural.All",
    category: "damage",
    sort: 123_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  sdamage: {
    label: "PF1.Changes.Target.Damage.Spell.All",
    category: "damage",
    sort: 124_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  critConfirm: {
    label: "PF1.Critical.Confirm",
    category: "attack",
    sort: 130_000,
    deferred: true,
    types: { ...baseTypeFilters() },
  },
  allSavingThrows: {
    label: "PF1.Changes.Target.Save.All",
    category: "savingThrows",
    sort: 140_000,
    deferred: true,
    types: { exclude: ["dodge", "deflection", "haste"] },
  },
  // Saves
  fort: {
    label: "PF1.SavingThrow.fort",
    category: "savingThrows",
    sort: 141_000,
    deferred: true,
    types: { exclude: ["dodge", "deflection", "haste"] },
  },
  ref: {
    label: "PF1.SavingThrow.ref",
    category: "savingThrows",
    sort: 142_000,
    deferred: true,
    types: { exclude: ["dodge", "deflection"] },
  },
  will: {
    label: "PF1.SavingThrow.will",
    category: "savingThrows",
    sort: 143_000,
    deferred: true,
    types: { exclude: ["dodge", "deflection", "haste"] },
  },
  vehicleSave: { internal: true, sort: 144_000 },
  // Misc
  cmb: { label: "PF1.CMB.Label", category: "combatManeuver", sort: 150_000, types: { ...baseTypeFilters() } },
  cmd: { label: "PF1.CMD.Label", category: "combatManeuver", sort: 151_000, types: { exclude: ["haste"] } },
  ffcmd: { label: "PF1.CMD.FF.Label", category: "combatManeuver", sort: 152_000, types: { exclude: ["haste"] } },
  init: { label: "PF1.Initiative.Label", category: "misc", sort: 160_000, types: { ...baseTypeFilters() } }, // TODO: Should be deferred
  mhp: { label: "PF1.Health.HitPoints.Label", category: "health", sort: 170_000, untyped: true },
  wounds: {
    label: "PF1.Health.Wounds",
    category: "health",
    sort: 180_000,
    filters: { ...baseActorFilters() },
    untyped: true,
  },
  vigor: {
    label: "PF1.Health.Vigor",
    category: "health",
    sort: 181_000,
    filters: { ...baseActorFilters() },
    untyped: true,
  },
  woundThreshold: { sort: 185_000, internal: true },
  spellResist: {
    label: "PF1.SpellResistance.Label",
    category: "defense",
    sort: 190_000,
    types: { ...baseTypeFilters() },
  },
  bonusFeats: {
    label: "PF1.Changes.Target.BonusFeats",
    category: "misc",
    sort: 200_000,
    filters: { ...baseActorFilters() },
    untyped: true,
  },
  bonusSkillRanks: {
    label: "PF1.Changes.Target.Skill.Ranks",
    category: "skills",
    sort: 210_000,
    filters: { ...baseActorFilters() },
    untyped: true,
  },
  cl: { label: "PF1.CasterLevel.Label", category: "spell", sort: 220_000, untyped: true },
  concentration: {
    label: "PF1.Concentration.Label",
    category: "spell",
    sort: 230_000,
    deferred: true,
    filters: { ...baseActorFilters() },
    types: { ...baseTypeFilters() },
  },
  dc: { label: "PF1.SpellDC", category: "spell", sort: 240_000, untyped: true },
  asf: { label: "PF1.ArcaneSpellFailure", category: "spell", sort: 250_000, untyped: true },
  // Senses
  senselv: { label: "PF1.Sense.vision", category: "senses", sort: 250_000, types: { ...baseTypeFilters() } },
  sensedv: { label: "PF1.Sense.darkvision", category: "senses", sort: 250_100, types: { ...baseTypeFilters() } },
  sensets: { label: "PF1.Sense.tremorsense", category: "senses", sort: 250_200, types: { ...baseTypeFilters() } },
  sensebse: { label: "PF1.Sense.blindsense", category: "senses", sort: 250_300, types: { ...baseTypeFilters() } },
  sensebs: { label: "PF1.Sense.blindsight", category: "senses", sort: 250_400, types: { ...baseTypeFilters() } },
  sensels: { label: "PF1.Sense.lifesense", category: "senses", sort: 250_500, types: { ...baseTypeFilters() } },
  sensesc: { label: "PF1.Sense.scent", category: "senses", sort: 250_600, types: { ...baseTypeFilters() } },
  sensetr: { label: "PF1.Sense.trueseeing", category: "senses", sort: 250_700, types: { ...baseTypeFilters() } },
  senseths: { label: "PF1.Sense.thoughtsense", category: "senses", sort: 250_800, types: { ...baseTypeFilters() } },
});

/**
 * Buff targets that alter AC
 */
export const acBuffTargets = new Set(/** @type {const} */ (["ac", "aac", "sac", "nac", "tac", "ffac"]));

/**
 * Ability scores affected by ACP.
 */
export const acpAbilityScores = new Set(/** @type {const} */ (["str", "dex"]));

/**
 * Change target categories
 *
 * Categories grouping related {@link BuffTarget change targets} in the selector UI.
 */
export const buffTargetCategories = /** @type {const} */ ({
  defense: { label: "PF1.Defense" },
  savingThrows: { label: "PF1.SavingThrow.many" },
  attack: { label: "PF1.Attack.one" },
  damage: { label: "PF1.Damage.Label" },
  combatManeuver: { label: "PF1.CMB.Short" },
  ability: { label: "PF1.AbilityScore.Long.one", filters: { ...baseActorFilters() } },
  abilityChecks: { label: "PF1.Changes.Target.Ability.all.Check", filters: { ...baseActorFilters() } },
  abilityAction: { label: "PF1.AbilityActions.Label", filters: { ...baseActorFilters() } },
  health: { label: "PF1.Health.Label", filters: { ...baseActorFilters() } },
  skills: { label: "PF1.Skill.many", filters: { ...baseActorFilters() } },
  skill: { label: "PF1.Changes.Category.SpecificSkill", filters: { ...baseActorFilters() } },
  skillAction: { label: "PF1.SkillActions.Label", filters: { ...baseActorFilters() } },
  speed: { label: "PF1.Movement.Speed" },
  spell: { label: "PF1.Changes.Category.Spells", filters: { ...baseActorFilters() } },
  misc: { label: "PF1.Misc.Label" },
  senses: { label: "PF1.Senses" },
});

/**
 * Context Note targets
 */
export const contextNoteTargets = /** @type {const} */ ({
  attack: { label: "PF1.Context.Attack.All", category: "attacks" },
  critical: { label: "PF1.Context.Attack.Critical", category: "attacks" },
  effect: { label: "PF1.Effect.many", category: "attacks" },
  melee: { label: "PF1.Melee", category: "attacks" },
  meleeWeapon: { label: "PF1.ContextNotes.Target.Weapon.Melee", category: "attacks" },
  meleeSpell: { label: "PF1.ContextNotes.Target.Spell.Melee", category: "attacks" },
  ranged: { label: "PF1.Ranged", category: "attacks" },
  rangedWeapon: { label: "PF1.ContextNotes.Target.Weapon.Ranged", category: "attacks" },
  rangedSpell: { label: "PF1.ContextNotes.Target.Spell.Ranged", category: "attacks" },
  cmb: { label: "PF1.CMB.Label", category: "combatManeuver" },
  allSavingThrows: { label: "PF1.Changes.Target.Save.All", category: "savingThrows" },
  fort: { label: "PF1.SavingThrow.fort", category: "savingThrows" },
  ref: { label: "PF1.SavingThrow.ref", category: "savingThrows" },
  will: { label: "PF1.SavingThrow.will", category: "savingThrows" },
  skills: { label: "PF1.Changes.Target.Skill.All", category: "skills" },
  strSkills: { label: "PF1.Changes.Target.Ability.str.Skill", category: "skills" },
  dexSkills: { label: "PF1.Changes.Target.Ability.dex.Skill", category: "skills" },
  conSkills: { label: "PF1.Changes.Target.Ability.con.Skill", category: "skills" },
  intSkills: { label: "PF1.Changes.Target.Ability.int.Skill", category: "skills" },
  wisSkills: { label: "PF1.Changes.Target.Ability.wis.Skill", category: "skills" },
  chaSkills: { label: "PF1.Changes.Target.Ability.cha.Skill", category: "skills" },
  allChecks: { label: "PF1.Changes.Target.Ability.all.Check", category: "abilityChecks" },
  strChecks: { label: "PF1.Changes.Target.Ability.str.Check", category: "abilityChecks" },
  dexChecks: { label: "PF1.Changes.Target.Ability.dex.Check", category: "abilityChecks" },
  conChecks: { label: "PF1.Changes.Target.Ability.con.Check", category: "abilityChecks" },
  intChecks: { label: "PF1.Changes.Target.Ability.int.Check", category: "abilityChecks" },
  wisChecks: { label: "PF1.Changes.Target.Ability.wis.Check", category: "abilityChecks" },
  chaChecks: { label: "PF1.Changes.Target.Ability.cha.Check", category: "abilityChecks" },
  spellEffect: { label: "PF1.ContextNotes.Target.Spell.Effect", category: "spell" },
  concentration: { label: "PF1.Concentration.Label", category: "spell" },
  cl: { label: "PF1.CasterLevel.Label", category: "spell" },
  ac: { label: "PF1.AC.Abbr", category: "defense" },
  cmd: { label: "PF1.CMD.Label", category: "combatManeuver" },
  sr: { label: "PF1.SpellResistance.Label", category: "defense" },
  init: { label: "PF1.Initiative.Label", category: "misc" },
  // Speeds
  landSpeed: { label: "PF1.Movement.Mode.land", category: "speed" },
  climbSpeed: { label: "PF1.Movement.Mode.climb", category: "speed" },
  swimSpeed: { label: "PF1.Movement.Mode.swim", category: "speed" },
  burrowSpeed: { label: "PF1.Movement.Mode.burrow", category: "speed" },
  flySpeed: { label: "PF1.Movement.Mode.fly", category: "speed" },
  allSpeeds: { label: "PF1.Changes.Target.Speed.All", category: "speed" },
});

/**
 * Context Note categories
 */
export const contextNoteCategories = /** @type {const} */ ({
  attacks: { label: "PF1.Attack.many" },
  savingThrows: { label: "PF1.SavingThrow.many" },
  skills: { label: "PF1.Skill.many", filters: { ...baseActorFilters() } },
  skill: { label: "PF1.Changes.Category.SpecificSkill", filters: { ...baseActorFilters() } },
  skillAction: { label: "PF1.SkillActions.Label", filters: { ...baseActorFilters() } },
  abilityChecks: { label: "PF1.Changes.Target.Ability.all.Check" },
  abilityAction: { label: "PF1.AbilityActions.Label", filters: { ...baseActorFilters() } },
  spell: { label: "PF1.Changes.Category.Spells", filters: { ...baseActorFilters() } },
  defense: { label: "PF1.Defense" },
  speed: { label: "PF1.Movement.Speed" },
  misc: { label: "PF1.Misc.Label" },
  combatManeuver: { label: "PF1.CMB.Short" },
});

/**
 * Change Flag labels
 */
export const changeFlags = /** @type {const} */ ({
  lowLightVision: "PF1.ChangeFlags.lowLightVision",
  seeInDarkness: "PF1.ChangeFlags.seeInDarkness",
  seeInvisibility: "PF1.ChangeFlags.seeInvisibility",
  immuneToMorale: "PF1.ChangeFlags.immuneToMorale",
  loseDexToAC: "PF1.ChangeFlags.loseDexToAC",
  noMediumEncumbrance: "PF1.ChangeFlags.noMediumEncumbrance",
  noHeavyEncumbrance: "PF1.ChangeFlags.noHeavyEncumbrance",
  mediumArmorFullSpeed: "PF1.ChangeFlags.mediumArmorFullSpeed",
  heavyArmorFullSpeed: "PF1.ChangeFlags.heavyArmorFullSpeed",
  "noAblScore.str": "PF1.ChangeFlags.noAblScore.str",
  "noAblScore.dex": "PF1.ChangeFlags.noAblScore.dex",
  "noAblScore.con": "PF1.ChangeFlags.noAblScore.con",
  "noAblScore.int": "PF1.ChangeFlags.noAblScore.int",
  "noAblScore.wis": "PF1.ChangeFlags.noAblScore.wis",
  "noAblScore.cha": "PF1.ChangeFlags.noAblScore.cha",
  // Attack handling flags
  powerAttack: "PF1.ChangeFlags.powerAttack",
  piranhaStrike: "PF1.ChangeFlags.piranhaStrike",
  deadlyAim: "PF1.ChangeFlags.deadlyAim",
  haste: "PF1.ChangeFlags.haste",
  pointBlankShot: "PF1.ChangeFlags.pointBlankShot",
  rapidShot: "PF1.ChangeFlags.rapidShot",
  manyshot: "PF1.ChangeFlags.manyshot",
  doubleSlice: "PF1.ChangeFlags.doubleSlice",
  weaponFinesse: "PF1.ChangeFlags.weaponFinesse",
});

/**
 * {@link changeFlags} used for controlling attack behaviour
 */
export const attackFlags = new Set([
  "powerAttack",
  "piranhaStrike",
  "deadlyAim",
  "haste",
  "doubleSlice",
  "weaponFinesse",
  "rapidShot",
  "manyshot",
  "pointBlankShot",
]);

/**
 * A list of Golarion's languages
 */
export const languages = /** @type {const} */ ({
  aboleth: "PF1.Language.aboleth",
  abyssal: "PF1.Language.abyssal",
  aklo: "PF1.Language.aklo",
  ancientosiriani: "PF1.Language.ancientosiriani",
  androffan: "PF1.Language.androffan",
  aquan: "PF1.Language.aquan",
  auran: "PF1.Language.auran",
  azlanti: "PF1.Language.azlanti",
  boggard: "PF1.Language.boggard",
  brethedan: "PF1.Language.brethedan",
  canto: "PF1.Language.canto",
  catfolk: "PF1.Language.catfolk",
  celestial: "PF1.Language.celestial",
  common: "PF1.Language.common",
  cyclops: "PF1.Language.cyclops",
  dark: "PF1.Language.dark",
  draconic: "PF1.Language.draconic",
  drowsign: "PF1.Language.drowsign",
  druidic: "PF1.Language.druidic",
  dtang: "PF1.Language.dtang",
  dwarven: "PF1.Language.dwarven",
  dziriak: "PF1.Language.dziriak",
  ekekeh: "PF1.Language.ekekeh",
  elderthing: "PF1.Language.elderthing",
  elven: "PF1.Language.elven",
  erutaki: "PF1.Language.erutaki",
  firstspeech: "PF1.Language.firstspeech",
  gholgan: "PF1.Language.gholgan",
  giant: "PF1.Language.giant",
  gnoll: "PF1.Language.gnoll",
  gnome: "PF1.Language.gnome",
  goblin: "PF1.Language.goblin",
  grippli: "PF1.Language.grippli",
  grioth: "PF1.Language.grioth",
  gug: "PF1.Language.gug",
  halfling: "PF1.Language.halfling",
  hallit: "PF1.Language.hallit",
  honla: "PF1.Language.honla",
  hwan: "PF1.Language.hwan",
  ib: "PF1.Language.ib",
  ignan: "PF1.Language.ignan",
  infernal: "PF1.Language.infernal",
  iobaran: "PF1.Language.iobaran",
  jandelayan: "PF1.Language.jandelayan",
  jistka: "PF1.Language.jistka",
  kasatha: "PF1.Language.kasatha",
  kelish: "PF1.Language.kelish",
  kuru: "PF1.Language.kuru",
  lashunta: "PF1.Language.lashunta",
  migo: "PF1.Language.migo",
  minatan: "PF1.Language.minatan",
  minkaian: "PF1.Language.minkaian",
  munavri: "PF1.Language.munavri",
  nagaji: "PF1.Language.nagaji",
  necril: "PF1.Language.necril",
  orc: "PF1.Language.orc",
  orvian: "PF1.Language.orvian",
  osiriani: "PF1.Language.osiriani",
  polyglot: "PF1.Language.polyglot",
  protean: "PF1.Language.protean",
  reptoid: "PF1.Language.reptoid",
  rougarou: "PF1.Language.rougarou",
  sakvroth: "PF1.Language.sakvroth",
  samsaran: "PF1.Language.samsaran",
  sasquatch: "PF1.Language.sasquatch",
  senzar: "PF1.Language.senzar",
  shadowtongue: "PF1.Language.shadowtongue",
  shae: "PF1.Language.shae",
  shoanti: "PF1.Language.shoanti",
  shobhad: "PF1.Language.shobhad",
  skald: "PF1.Language.skald",
  sphinx: "PF1.Language.sphinx",
  strix: "PF1.Language.strix",
  sylvan: "PF1.Language.sylvan",
  syrinx: "PF1.Language.syrinx",
  taldane: "PF1.Language.taldane",
  tekritanin: "PF1.Language.tekritanin",
  tengu: "PF1.Language.tengu",
  terran: "PF1.Language.terran",
  thassilonian: "PF1.Language.thassilonian",
  tien: "PF1.Language.tien",
  treant: "PF1.Language.treant",
  triaxian: "PF1.Language.triaxian",
  undercommon: "PF1.Language.undercommon",
  urdefhan: "PF1.Language.urdefhan",
  vanaran: "PF1.Language.vanaran",
  varisian: "PF1.Language.varisian",
  varki: "PF1.Language.varki",
  vegepygmy: "PF1.Language.vegepygmy",
  vishkanya: "PF1.Language.vishkanya",
  vudrani: "PF1.Language.vudrani",
  wayang: "PF1.Language.wayang",
  yaddithian: "PF1.Language.yaddithian",
  yithian: "PF1.Language.yithian",
});

/**
 * Creature types
 */
export const creatureTypes = /** @type {const} */ ({
  aberration: "PF1.CreatureTypes.aberration",
  animal: "PF1.CreatureTypes.animal",
  construct: "PF1.CreatureTypes.construct",
  dragon: "PF1.CreatureTypes.dragon",
  fey: "PF1.CreatureTypes.fey",
  humanoid: "PF1.CreatureTypes.humanoid",
  magicalBeast: "PF1.CreatureTypes.magicalBeast",
  monstrousHumanoid: "PF1.CreatureTypes.monstrousHumanoid",
  ooze: "PF1.CreatureTypes.ooze",
  outsider: "PF1.CreatureTypes.outsider",
  plant: "PF1.CreatureTypes.plant",
  undead: "PF1.CreatureTypes.undead",
  vermin: "PF1.CreatureTypes.vermin",
});

/**
 * Creature subtypes
 */
export const creatureSubtypes = /** @type {const} */ ({
  adlet: "PF1.CreatureSubtypes.adlet",
  aeon: "PF1.CreatureSubtypes.aeon",
  aether: "PF1.CreatureSubtypes.aether",
  agathion: "PF1.CreatureSubtypes.agathion",
  air: "PF1.CreatureSubtypes.air",
  android: "PF1.CreatureSubtypes.android",
  angel: "PF1.CreatureSubtypes.angel",
  aquatic: "PF1.CreatureSubtypes.aquatic",
  archon: "PF1.CreatureSubtypes.archon",
  astomoi: "PF1.CreatureSubtypes.astomoi",
  asura: "PF1.CreatureSubtypes.asura",
  augmented: "PF1.CreatureSubtypes.augmented",
  azata: "PF1.CreatureSubtypes.azata",
  behemoth: "PF1.CreatureSubtypes.behemoth",
  blight: "PF1.CreatureSubtypes.blight",
  catfolk: "PF1.CreatureSubtypes.catfolk",
  changeling: "PF1.CreatureSubtypes.changeling",
  chaotic: "PF1.CreatureSubtypes.chaotic",
  clockwork: "PF1.CreatureSubtypes.clockwork",
  cold: "PF1.CreatureSubtypes.cold",
  colossus: "PF1.CreatureSubtypes.colossus",
  daemon: "PF1.CreatureSubtypes.daemon",
  darkFolk: "PF1.CreatureSubtypes.darkFolk",
  deepOne: "PF1.CreatureSubtypes.deepOne",
  demodand: "PF1.CreatureSubtypes.demodand",
  demon: "PF1.CreatureSubtypes.demon",
  derro: "PF1.CreatureSubtypes.derro",
  devil: "PF1.CreatureSubtypes.devil",
  div: "PF1.CreatureSubtypes.div",
  dwarf: "PF1.CreatureSubtypes.dwarf",
  earth: "PF1.CreatureSubtypes.earth",
  elemental: "PF1.CreatureSubtypes.elemental",
  elf: "PF1.CreatureSubtypes.elf",
  evil: "PF1.CreatureSubtypes.evil",
  extraplanar: "PF1.CreatureSubtypes.extraplanar",
  fire: "PF1.CreatureSubtypes.fire",
  giant: "PF1.CreatureSubtypes.giant",
  gnome: "PF1.CreatureSubtypes.gnome",
  goblinoid: "PF1.CreatureSubtypes.goblinoid",
  good: "PF1.CreatureSubtypes.good",
  gray: "PF1.CreatureSubtypes.gray",
  greatOldOne: "PF1.CreatureSubtypes.greatOldOne",
  grippli: "PF1.CreatureSubtypes.grippli",
  halfling: "PF1.CreatureSubtypes.halfling",
  hive: "PF1.CreatureSubtypes.hive",
  herald: "PF1.CreatureSubtypes.herald",
  human: "PF1.CreatureSubtypes.human",
  incorporeal: "PF1.CreatureSubtypes.incorporeal",
  inevitable: "PF1.CreatureSubtypes.inevitable",
  kaiju: "PF1.CreatureSubtypes.kaiju",
  kami: "PF1.CreatureSubtypes.kami",
  kasatha: "PF1.CreatureSubtypes.kasatha",
  kitsune: "PF1.CreatureSubtypes.kitsune",
  kyton: "PF1.CreatureSubtypes.kyton",
  lawful: "PF1.CreatureSubtypes.lawful",
  leshy: "PF1.CreatureSubtypes.leshy",
  manasaputra: "PF1.CreatureSubtypes.manasaputra",
  mortic: "PF1.CreatureSubtypes.mortic",
  munavri: "PF1.CreatureSubtypes.munavri",
  mythic: "PF1.CreatureSubtypes.mythic",
  native: "PF1.CreatureSubtypes.native",
  nightshade: "PF1.CreatureSubtypes.nightshade",
  oni: "PF1.CreatureSubtypes.oni",
  orc: "PF1.CreatureSubtypes.orc",
  phantom: "PF1.CreatureSubtypes.phantom",
  protean: "PF1.CreatureSubtypes.protean",
  psychopomp: "PF1.CreatureSubtypes.psychopomp",
  qlippoth: "PF1.CreatureSubtypes.qlippoth",
  rakshasa: "PF1.CreatureSubtypes.rakshasa",
  ratfolk: "PF1.CreatureSubtypes.ratfolk",
  reptilian: "PF1.CreatureSubtypes.reptilian",
  robot: "PF1.CreatureSubtypes.robot",
  sahkil: "PF1.CreatureSubtypes.sahkil",
  samsaran: "PF1.CreatureSubtypes.samsaran",
  sasquatch: "PF1.CreatureSubtypes.sasquatch",
  shapechanger: "PF1.CreatureSubtypes.shapechanger",
  skinwalker: "PF1.CreatureSubtypes.skinwalker",
  spawnOfRovagug: "PF1.CreatureSubtypes.spawnOfRovagug",
  swarm: "PF1.CreatureSubtypes.swarm",
  troop: "PF1.CreatureSubtypes.troop",
  vanara: "PF1.CreatureSubtypes.vanara",
  vishkanya: "PF1.CreatureSubtypes.vishkanya",
  water: "PF1.CreatureSubtypes.water",
  wayang: "PF1.CreatureSubtypes.wayang",
  wildHunt: "PF1.CreatureSubtypes.wildHunt",
});

/**
 * Standard Spell Ranges
 */
export const spellRangeFormulas = /** @type {const} */ ({
  close: "25 + floor(@cl / 2) * 5",
  medium: "100 + @cl * 10",
  long: "400 + @cl * 40",
});

/**
 * An array containing the damage dice progression for size adjustments
 *
 * @see {@link pf1.utils.roll.sizeRoll sizeRoll} function.
 */
export const sizeDie = /** @type {const} */ ([
  "1",
  "1d2",
  "1d3",
  "1d4",
  "1d6",
  "1d8",
  "1d10",
  "2d6",
  "2d8",
  "3d6",
  "3d8",
  "4d6",
  "4d8",
  "6d6",
  "6d8",
  "8d6",
  "8d8",
  "12d6",
  "12d8",
  "16d6",
  "16d8",
]);

/**
 * Arrays of Character Level XP Requirements by XP track
 */
export const CHARACTER_EXP_LEVELS = /** @type {const} */ ({
  // biome-ignore format: keep this expanded
  slow: [
    0,
    3_000,
    7_500,
    14_000,
    23_000,
    35_000,
    53_000,
    77_000,
    115_000,
    160_000,
    235_000,
    330_000,
    475_000,
    665_000,
    955_000,
    1_350_000,
    1_900_000,
    2_700_000,
    3_850_000,
    5_350_000,
  ],
  // biome-ignore format: keep this expanded
  medium: [
    0,
    2_000,
    5_000,
    9_000,
    15_000,
    23_000,
    35_000,
    51_000,
    75_000,
    105_000,
    155_000,
    220_000,
    315_000,
    445_000,
    635_000,
    890_000,
    1_300_000,
    1_800_000,
    2_550_000,
    3_600_000,
  ],
  // biome-ignore format: keep this expanded
  fast: [
    0,
    1_300,
    3_300,
    6_000,
    10_000,
    15_000,
    23_000,
    34_000,
    50_000,
    71_000,
    105_000,
    145_000,
    210_000,
    295_000,
    425_000,
    600_000,
    850_000,
    1_200_000,
    1_700_000,
    2_400_000,
  ],
});

/**
 * An array of Challenge Rating XP Levels
 */
// biome-ignore format: keep this expanded
export const CR_EXP_LEVELS = /** @type {const} */ ([
  200,
  400,
  600,
  800,
  1_200,
  1_600,
  2_400,
  3_200,
  4_800,
  6_400,
  9_600,
  12_800,
  19_200,
  25_600,
  38_400,
  51_200,
  76_800,
  102_400,
  153_600,
  204_800,
  307_200,
  409_600,
  614_400,
  819_200,
  1_228_800,
  1_638_400,
  2_457_600,
  3_276_800,
  4_915_200,
  6_553_600,
  9_830_400,
]);

/**
 * Class types that do not use XP to level.
 *
 * These also do not contribute to the total class levels.
 */
export const xpUnboundClasses = new Set(/** @type {const} */ (["racial", "mythic"]));

export const temporaryRollDataFields = /** @type {const} */ ({
  actor: [
    "d20",
    "attackBonus",
    "attackCount",
    "formulaicAttack",
    "damageBonus",
    "pointBlankBonus",
    "rapidShotPenalty",
    "powerAttackBonus",
    "powerAttackPenalty",
    "conditionals",
    "concentrationBonus",
    "formulaBonus",
    "dcBonus",
    "chargeCostBonus",
    "chargeCost",
    "sizeBonus",
    "bonus",
    "critMult",
    "ablMult",
    "ablDamage",
    "cl",
    "sl",
    "class",
    "ablMod",
    "item",
    "action",
    "level",
    "mod",
  ],
});

export const traitSelector = /** @type {const} */ ({
  minChoicesForSearch: 6,
});

/**
 * Default Item and Actor icons
 *
 * These are returned by `Document.getDefaultArtwork()`
 */
export const defaultIcons = /** @type {const} */ ({
  items: {
    // TODO (#2107): change to a more appropriate icon
    ammo: "icons/svg/target.svg",
    attack: "icons/svg/explosion.svg",
    buff: "icons/svg/ice-aura.svg",
    class: "icons/svg/paralysis.svg",
    consumable: "icons/svg/tankard.svg",
    container: "icons/svg/barrel.svg",
    equipment: "icons/svg/combat.svg",
    feat: "icons/svg/book.svg",
    loot: "icons/svg/item-bag.svg",
    race: "icons/svg/wing.svg",
    spell: "icons/svg/daze.svg",
    weapon: "icons/svg/sword.svg",
  },
  actors: {
    character: "icons/svg/mystery-man.svg",
    npc: "icons/svg/terror.svg",
    haunt: "icons/svg/stoned.svg",
    basic: "icons/svg/castle.svg",
    trap: "icons/svg/net.svg",
    vehicle: "icons/svg/stone-path.svg",
  },
});

/**
 * Feedback configuration
 *
 * @todo Move this into an actual setting.
 */
export const feedback = /** @type {const} */ ({
  /**
   * Deltas
   */
  deltas: {
    // Hit Points
    hp: {
      positive: "#00FF00",
      negative: "#FF0000",
    },
    // Temporary HP and Temp. Vigor
    temp: {
      positive: "#55FF00",
      negative: "#FF3300",
    },
    // Nonlethal
    nonlethal: {
      positive: "#AA0077",
      negative: "#00AA33",
    },
    // Vigor
    vigor: {
      positive: "#00FF00",
      negative: "#FF0000",
    },
    // Wounds
    wounds: {
      positive: "#00FF00",
      negative: "#FF0000",
    },
    // Negative Levels
    energyDrain: {
      positive: "#00FF00",
      negative: "#FF0000",
    },
    // All ability score changes
    abilityScore: {
      positive: "#00FF00",
      negative: "#FF0000",
    },
  },
});

/**
 * Sheet item section configuration.
 */
export const sheetSections = /** @type {const} */ ({
  classes: {
    class: {
      label: "PF1.ClassPlural",
      filters: [{ type: "class" }],
      interface: {
        types: true,
        level: true,
        create: true,
      },
      browse: { category: "classes", classType: "base" },
      create: { type: "class", system: { subType: "base" } },
      sort: 1_000,
    },
  },
  combat: {
    weapon: {
      label: "PF1.Inventory.Category.weapon",
      sort: 1_000,
    },
    weaponLike: {
      label: "PF1.Subtypes.Item.attack.weapon.many",
      filters: [{ type: "attack", subTypes: ["weapon"] }],
      interface: {
        create: true,
      },
      create: { type: "attack", system: { subType: "weapon", proficient: true } },
      sort: 1_100,
    },
    natural: {
      label: "PF1.Subtypes.Item.attack.natural.many",
      filters: [{ type: "attack", subTypes: ["natural"] }],
      interface: {
        create: true,
      },
      create: { type: "attack", system: { subType: "natural" } },
      sort: 2_000,
    },
    classFeat: {
      label: "PF1.Subtypes.Item.feat.classFeat.many",
      sort: 3_000,
    },
    ability: {
      label: "PF1.Subtypes.Item.attack.ability.many",
      filters: [{ type: "attack", subTypes: ["ability"] }],
      interface: {
        create: true,
      },
      create: { type: "attack", system: { subType: "ability" } },
      sort: 3_100,
    },
    feat: {
      label: "PF1.Subtypes.Item.feat.feat.many",
      sort: 3_200,
    },
    racial: {
      label: "PF1.Subtypes.Item.feat.racial.many",
      sort: 4_000,
    },
    racialAbility: {
      label: "PF1.Subtypes.Item.attack.racialAbility.many",
      filters: [{ type: "attack", subTypes: ["racialAbility"] }],
      interface: {
        create: true,
      },
      create: { type: "attack", system: { subType: "racialAbility" } },
      sort: 4_100,
    },
    spell: {
      label: "PF1.Spells",
      sort: 8_000,
    },
    item: {
      label: "PF1.Subtypes.Item.attack.item.many",
      filters: [{ type: "attack", subTypes: ["item"] }],
      interface: {
        create: true,
      },
      create: { type: "attack", system: { subType: "item" } },
      sort: 10_000,
    },
    equipment: {
      label: "PF1.Inventory.Category.equipment",
      sort: 10_500,
    },
    consumable: {
      label: "PF1.Inventory.Category.consumable",
      sort: 10_700,
    },
    miscFeat: {
      label: "PF1.Feature.many", // "PF1.FeaturesSubtypes.Item.feat.misc.Plural", // BUG: Identical label with English to the following
      sort: 15_000,
    },
    misc: {
      label: "PF1.Subtypes.Item.attack.misc.many",
      filters: [{ type: "attack", subTypes: ["misc"] }],
      interface: {
        create: true,
      },
      create: { type: "attack", system: { subType: "misc" } },
      sort: 16_000,
    },
  },
  inventory: {
    weapon: {
      label: "PF1.Inventory.Category.weapon",
      filters: [{ type: "weapon" }],
      interface: {
        create: true,
        actions: true,
        equip: true,
      },
      browse: { category: "items", type: "weapon" },
      create: { type: "weapon", system: { subType: "simple" } },
      sort: 1_000,
    },
    armor: {
      label: "PF1.ArmorOrShield",
      filters: [{ type: "equipment", subTypes: ["armor", "shield"] }],
      interface: {
        create: true,
        actions: true,
        equip: true,
        slots: true,
      },
      browse: { category: "items", type: "equipment", equipmentType: ["armor", "shield"] },
      create: { type: "equipment", system: { subType: "armor", equipmentSubtype: "lightArmor", slot: "" } },
      sort: 2_000,
    },
    equipment: {
      label: "PF1.Inventory.Category.equipment",
      filters: [{ type: "equipment", subTypes: ["wondrous", "other", "clothing"] }],
      interface: {
        create: true,
        actions: true,
        equip: true,
        slots: true,
      },
      browse: { category: "items", type: "equipment", equipmentType: ["wondrous"] },
      create: { type: "equipment", system: { subType: "wondrous", slot: "slotless" } },
      sort: 3_000,
    },
    implants: {
      label: "PF1.Inventory.Category.implant",
      filters: [{ type: "implant" }],
      interface: {
        create: true,
        actions: true,
        equip: true,
        slots: true,
      },
      labels: {
        equip: "PF1.Implanted",
      },
      browse: { category: "items", type: "implant" },
      create: { type: "implant", system: { subType: "cybertech" } },
      sort: 4_000,
    },
    consumable: {
      label: "PF1.Inventory.Category.consumable",
      filters: [{ type: "consumable" }],
      interface: {
        create: true,
        actions: true,
        equip: false,
      },
      browse: { category: "items", type: "consumable" },
      create: { type: "consumable" },
      sort: 5_000,
    },
    gear: {
      label: "PF1.Subtypes.Item.loot.gear.many",
      filters: [
        {
          type: "loot",
          subTypes: ["gear", "adventuring", "tool", "reagent", "remedy", "herb", "animal", "animalGear"],
        },
      ],
      interface: {
        create: true,
        actions: true,
        equip: () => !pf1.config.unequippableLoot.has("gear"),
      },
      browse: { category: "items", type: "loot" },
      create: { type: "loot", system: { subType: "gear" } },
      sort: 6_000,
    },
    ammo: {
      label: "PF1.Inventory.Category.ammo",
      filters: [{ type: "ammo" }],
      interface: {
        create: true,
        actions: false,
        equip: false,
      },
      browse: { category: "items", type: "ammo" },
      create: { type: "ammo" },
      sort: 8_000,
    },
    misc: {
      label: "PF1.Subtypes.Item.loot.misc.many",
      filters: [{ type: "loot", subTypes: ["misc", "food", "entertainment", "vehicle"] }],
      interface: {
        create: true,
        actions: false,
        equip: true, // Misc covers more than just misc loot
      },
      browse: { category: "items", type: "loot" },
      create: { type: "loot", system: { subType: "misc" } },
      sort: 9_000,
    },
    tradeGoods: {
      label: "PF1.Subtypes.Item.loot.tradeGoods.many",
      filters: [{ type: "loot", subTypes: ["tradeGoods", "treasure"] }],
      interface: {
        create: true,
        actions: false,
        value: true,
        equip: () => !pf1.config.unequippableLoot.has("tradeGoods"),
      },
      browse: { category: "items", type: "loot", lootType: ["tradeGoods"] },
      create: { type: "loot", system: { subType: "tradeGoods" } },
      sort: 15_000,
    },
    container: {
      label: "PF1.Inventory.Category.container",
      filters: [{ type: "container" }],
      interface: {
        create: true,
        actions: false,
        equip: true,
      },
      browse: { category: "items", type: "container" },
      create: { type: "container" },
      sort: 20_000,
    },
  },
  features: {
    feat: {
      label: "PF1.Subtypes.Item.feat.feat.many",
      filters: [{ type: "feat", subTypes: ["feat"] }],
      interface: {
        create: true,
        actions: true,
        types: true,
      },
      browse: { category: "feats", featType: ["feat"] },
      create: { type: "feat", system: { subType: "feat" } },
      sort: 2_000,
    },
    classFeat: {
      label: "PF1.Subtypes.Item.feat.classFeat.many",
      filters: [{ type: "feat", subTypes: ["classFeat"] }],
      interface: {
        create: true,
        actions: true,
        types: true,
      },
      browse: { category: "feats", featType: ["classFeat"] },
      create: { type: "feat", system: { subType: "classFeat" } },
      sort: 1_000,
    },
    trait: {
      label: "PF1.Subtypes.Item.feat.trait.many",
      filters: [{ type: "feat", subTypes: ["trait"] }],
      interface: {
        create: true,
        actions: true,
        types: true,
      },
      browse: { category: "feats", featType: ["trait"] },
      create: { type: "feat", system: { subType: "trait" } },
      sort: 3_000,
    },
    racial: {
      label: "PF1.Subtypes.Item.feat.racial.many",
      filters: [{ type: "feat", subTypes: ["racial"] }],
      interface: {
        create: true,
        actions: true,
        types: true,
      },
      browse: { category: "feats", featType: ["racial"] },
      create: { type: "feat", system: { subType: "racial" } },
      sort: 4_000,
    },
    misc: {
      label: "PF1.Subtypes.Item.feat.misc.many",
      filters: [{ type: "feat", subTypes: ["misc"] }],
      interface: {
        create: true,
        actions: true,
        types: true,
      },
      browse: { category: "feats", featType: ["misc"] },
      create: { type: "feat", system: { subType: "misc" } },
      sort: 15_000,
    },
    template: {
      label: "PF1.Subtypes.Item.feat.template.many",
      filters: [{ type: "feat", subTypes: ["template"] }],
      interface: {
        create: true,
        actions: false,
      },
      browse: { category: "feats", featType: ["template"] },
      create: { type: "feat", system: { subType: "template" } },
      sort: 6_000,
    },
  },
  buffs: {
    feat: {
      label: "PF1.Subtypes.Item.buff.feat.many",
      filters: [{ type: "buff", subTypes: ["feat"] }],
      interface: {
        create: true,
        actions: true,
      },
      browse: { category: "buffs", buffType: ["feat"] },
      create: { type: "buff", system: { subType: "feat" } },
      sort: 5_000,
    },
    item: {
      label: "PF1.Subtypes.Item.buff.item.many",
      filters: [{ type: "buff", subTypes: ["item"] }],
      interface: {
        create: true,
        actions: true,
      },
      browse: { category: "buffs", buffType: ["item"] },
      create: { type: "buff", system: { subType: "item" } },
      sort: 4_000,
    },
    misc: {
      label: "PF1.Subtypes.Item.buff.misc.many",
      filters: [{ type: "buff", subTypes: ["misc"] }],
      interface: {
        create: true,
        actions: true,
      },
      browse: { category: "buffs", subTypes: ["misc"] },
      create: { type: "buff", system: { subType: "misc" } },
      sort: 10_000,
    },
    perm: {
      label: "PF1.Subtypes.Item.buff.perm.many",
      filters: [{ type: "buff", subTypes: ["perm"] }],
      interface: {
        create: true,
        actions: true,
      },
      browse: { category: "buffs", buffType: ["perm"] },
      create: { type: "buff", system: { subType: "perm" } },
      sort: 6_000,
    },
    spell: {
      label: "PF1.Subtypes.Item.buff.spell.many",
      filters: [{ type: "buff", subTypes: ["spell"] }],
      interface: {
        create: true,
        actions: true,
      },
      browse: { category: "buffs", buffType: ["spell"] },
      create: { type: "buff", system: { subType: "spell" } },
      sort: 2_000,
    },
    temp: {
      label: "PF1.Subtypes.Item.buff.temp.many",
      filters: [{ type: "buff", subTypes: ["temp"] }],
      interface: {
        create: true,
        actions: true,
      },
      browse: { category: "buffs", buffType: ["temp"] },
      create: { type: "buff", system: { subType: "temp" } },
      sort: 1_000,
    },
  },
  // Spells section is not used quite like the others
  spells: {
    spell: {
      interface: {
        create: true,
      },
      browse: { category: "spells", level: true },
      create: { type: "spell", system: { school: "abj" } },
    },
  },
  // Lite sheet and secondary sheet items
  combatlite: {
    attacks: {
      label: "PF1.Ability.many",
      filters: [{ type: "attack" }],
      interface: {
        create: true,
        types: true,
      },
      create: { type: "attack", system: { subType: "weapon", proficient: true } },
    },
  },
  // Misc section is only informal for sheet handling of special cases
  misc: {
    race: {
      create: { type: "race" },
    },
  },
});

/**
 * Strict feat counting. If disabled, issues will be ignored.
 *
 * @experimental
 */
export const featCount = true;

/**
 * Token ruler configuration.
 *
 * @see {@link pf1.canvas.TokenRulerPF}
 * @experimental
 */
export const tokenRuler = /** @type {const} */ ({
  grid: {
    forced: { color: 0x00ffff, alpha: 0.2 }, // Forced movement
    start: { color: 0x00ff00, alpha: 0.2 }, // Start square
    step: { color: 0x00aa00 }, // 5-foot step
    move: { color: 0x009900 }, // Single move
    move2: { color: 0x559900 }, // Double move
    move3: { color: 0x777700 }, // Triple move (run in heavy load/armor)
    run: { color: 0xaaaa00 }, // Normal run
    run2: { color: 0xbb5500 }, // Run feat
    exceed: { color: 0x990000 }, // Exceeding move limits
  },
  /**
   * Factors correspond to movement as follows
   * - 0 = 5-foot step
   * - 1 = Move
   * - 2 = Double Move
   * - 3 = Triple Move (run in heavy armor/load)
   * - 4 = Run
   * - 5 = Run with Run feat
   */
  movement: {
    default: {
      max: 5,
      run: true,
      step: true,
    },
    forced: {
      free: true,
    },
    // Special configuration for using swim skill instead of natural swim speed
    swimSkill: {
      factors: { 2: 4, 3: 5, 4: 5 },
      max: 2,
      run: false,
      step: false,
    },
    // Special configuration for using climb skill instead of natural climb speed
    climbSkill: {
      factors: { 2: 4, 3: 5, 4: 5 },
      max: 2,
      run: false,
      step: false,
    },
    crawl: {
      max: 1,
      run: false,
      step: false,
    },
  },
  /**
   * Autoreset movement type when using any of these types.
   */
  autoReset: new Set(["forced", "blink"]),
});

/**
 * Attack Reach handling
 */
export const attackReach = /** @type {const} */ ({
  colors: [
    { fill: Color.from("#FF0000"), border: Color.from("#FF0000").multiply(0.9) },
    { fill: Color.from("#FFFF00"), border: Color.from("#FFFF00").multiply(0.9) },
  ],
});

/**
 * An array of steps for the Challenge Rating progression below 1.
 */
export const crSteps = /** @type {const} */ ([0, 0.125, 0.1625, 0.25, 0.3375, 0.5]);

/**
 * Common note sections
 *
 * @experimental
 */
export const chatNotes = /** @type {const} */ ({
  generic: { label: "PF1.Notes", sort: 1_000 },
  action: { label: "PF1.Action.one", sort: 2_000 },
  conditions: { label: "PF1.ConRes", sort: 3_000 },
  immunities: { label: "PF1.ImmunityPlural", sort: 4_000 },
  misc: { label: "PF1.Misc.Short", sort: 5_000 },
});

// Prepare sheet sections with data available later
// ... allowing module modification also.
Hooks.once("setup", () => {
  for (const [catKey, category] of Object.entries(sheetSections)) {
    for (const [sectKey, section] of Object.entries(category)) {
      section.category = catKey;
      section.id = sectKey;
      section.path = `${catKey}.${sectKey}`;

      section.label = game.i18n.localize(section.label);

      const iface = section.interface;
      if (typeof iface?.equip === "function") {
        iface.equip = iface.equip();
      }
    }
  }
});
