/**
 * Pure-TypeScript PF1e Target, Bonus Type, Defense, and Condition Catalog
 * for Custom Item & Ability Authoring.
 *
 * Strictly aligned with `module/rules/stacking.ts`, `module/rules/formula.ts`,
 * `module/rules/pipeline.ts`, and `module/combat-next/action-resolver.ts`.
 *
 * Zero Foundry VTT globals, zero DOM dependencies.
 * Provenance: `original_book_verified: false`.
 */

import {
  ABILITY_KEYS,
  DEFAULT_PROVENANCE,
  type AbilityKey,
  type DamageDiceRule,
  type PF1BonusType,
  type PredicateStatement,
  type RuleModifierScope,
  type StatReplacementRule,
} from "../../engine/types";
import { predicateUsesRollTimeNamespace } from "../../rules/formula";

export { DEFAULT_PROVENANCE };

/* -------------------------------------------------------------------------- */
/*  Grouped PF1e Target Catalog (aligned with module/rules/stacking.ts)       */
/* -------------------------------------------------------------------------- */

export type TargetGroupId =
  | "defense"
  | "saves"
  | "offense"
  | "abilities"
  | "spellcasting"
  | "movement"
  | "skills";

export interface TargetCatalogEntry {
  readonly selector: string;
  readonly canonicalSelector?: string;
  readonly defaultScope?: RuleModifierScope;
  readonly label: string;
  readonly shortLabel: string;
  readonly group: TargetGroupId;
  readonly keywords: readonly string[];
  readonly hint?: string;
  readonly itemScoped?: boolean;
  readonly isAbilityTarget?: boolean;
}

export interface TargetCatalogGroup {
  readonly id: TargetGroupId;
  readonly label: string;
  readonly entries: readonly TargetCatalogEntry[];
}

export const PF1_STANDARD_SKILLS: readonly {
  readonly key: string;
  readonly label: string;
  readonly ability: AbilityKey;
  readonly aliases?: readonly string[];
}[] = Object.freeze([
  { key: "acrobatics", label: "Acrobatics", ability: "dex", aliases: ["acr"] },
  { key: "appraise", label: "Appraise", ability: "int", aliases: ["apr"] },
  { key: "bluff", label: "Bluff", ability: "cha", aliases: ["blf"] },
  { key: "climb", label: "Climb", ability: "str", aliases: ["clm"] },
  { key: "craft", label: "Craft", ability: "int", aliases: ["crf"] },
  { key: "diplomacy", label: "Diplomacy", ability: "cha", aliases: ["dip"] },
  { key: "disable-device", label: "Disable Device", ability: "dex", aliases: ["dev", "disableDevice"] },
  { key: "disguise", label: "Disguise", ability: "cha", aliases: ["dis"] },
  { key: "escape-artist", label: "Escape Artist", ability: "dex", aliases: ["esc", "escapeArtist"] },
  { key: "fly", label: "Fly", ability: "dex" },
  { key: "handle-animal", label: "Handle Animal", ability: "cha", aliases: ["han", "handleAnimal"] },
  { key: "heal", label: "Heal", ability: "wis", aliases: ["hea"] },
  { key: "intimidate", label: "Intimidate", ability: "cha", aliases: ["int"] },
  { key: "knowledge:arcana", label: "Knowledge (Arcana)", ability: "int", aliases: ["kar"] },
  { key: "knowledge:dungeoneering", label: "Knowledge (Dungeoneering)", ability: "int", aliases: ["kdu"] },
  { key: "knowledge:engineering", label: "Knowledge (Engineering)", ability: "int", aliases: ["ken"] },
  { key: "knowledge:geography", label: "Knowledge (Geography)", ability: "int", aliases: ["kge"] },
  { key: "knowledge:history", label: "Knowledge (History)", ability: "int", aliases: ["khi"] },
  { key: "knowledge:local", label: "Knowledge (Local)", ability: "int", aliases: ["klo"] },
  { key: "knowledge:nature", label: "Knowledge (Nature)", ability: "int", aliases: ["kna"] },
  { key: "knowledge:nobility", label: "Knowledge (Nobility)", ability: "int", aliases: ["kno"] },
  { key: "knowledge:planes", label: "Knowledge (Planes)", ability: "int", aliases: ["kpl"] },
  { key: "knowledge:religion", label: "Knowledge (Religion)", ability: "int", aliases: ["kre"] },
  { key: "linguistics", label: "Linguistics", ability: "int", aliases: ["lin"] },
  { key: "perception", label: "Perception", ability: "wis", aliases: ["per"] },
  { key: "perform", label: "Perform", ability: "cha", aliases: ["prf"] },
  { key: "profession", label: "Profession", ability: "wis", aliases: ["pro"] },
  { key: "ride", label: "Ride", ability: "dex", aliases: ["rid"] },
  { key: "sense-motive", label: "Sense Motive", ability: "wis", aliases: ["sen", "senseMotive"] },
  { key: "sleight-of-hand", label: "Sleight of Hand", ability: "dex", aliases: ["slt", "sleightOfHand"] },
  { key: "spellcraft", label: "Spellcraft", ability: "int", aliases: ["spl"] },
  { key: "stealth", label: "Stealth", ability: "dex", aliases: ["ste"] },
  { key: "survival", label: "Survival", ability: "wis", aliases: ["sur"] },
  { key: "swim", label: "Swim", ability: "str", aliases: ["swm"] },
  { key: "use-magic-device", label: "Use Magic Device", ability: "cha", aliases: ["umd", "useMagicDevice"] },
]);

const SKILL_TARGET_ENTRIES: readonly TargetCatalogEntry[] = Object.freeze([
  {
    selector: "all-skills",
    label: "All Skills",
    shortLabel: "All Skills",
    group: "skills",
    keywords: ["skills", "all skills", "skill checks"],
    hint: "Applies to every skill check",
  },
  ...PF1_STANDARD_SKILLS.map(
    (skill): TargetCatalogEntry => ({
      selector: `skill:${skill.key}`,
      label: skill.label,
      shortLabel: skill.label,
      group: "skills",
      keywords: [skill.label.toLowerCase(), skill.key, ...(skill.aliases ?? []), "skill"],
    }),
  ),
]);

const TARGET_CATALOG_GROUPS_RAW: TargetCatalogGroup[] = [
  {
    id: "defense",
    label: "Defense",
    entries: Object.freeze([
      {
        selector: "ac",
        label: "Armor Class",
        shortLabel: "AC",
        group: "defense",
        keywords: ["ac", "armor class", "defense"],
        hint: "Projects to Normal AC, Touch AC, Flat-Footed AC, and CMD by bonus type",
      },
      {
        selector: "ac-touch",
        label: "Touch AC",
        shortLabel: "Touch AC",
        group: "defense",
        keywords: ["touch", "touch ac", "ac-touch"],
      },
      {
        selector: "ac-ff",
        label: "Flat-Footed AC",
        shortLabel: "FF AC",
        group: "defense",
        keywords: ["flat-footed", "ff", "ffac", "ac-ff"],
      },
      {
        selector: "cmd",
        label: "Combat Maneuver Defense (CMD)",
        shortLabel: "CMD",
        group: "defense",
        keywords: ["cmd", "maneuver defense"],
      },
      {
        selector: "cmd-ff",
        label: "Flat-Footed CMD",
        shortLabel: "FF CMD",
        group: "defense",
        keywords: ["cmd-ff", "flat-footed cmd", "ffcmd"],
      },
      {
        selector: "hp-max",
        label: "Maximum Hit Points",
        shortLabel: "Max HP",
        group: "defense",
        keywords: ["hp", "hit points", "max hp", "mhp"],
      },
      {
        selector: "sr",
        label: "Spell Resistance",
        shortLabel: "SR",
        group: "defense",
        keywords: ["sr", "spell resistance"],
      },
    ]),
  },
  {
    id: "saves",
    label: "Saving Throws",
    entries: Object.freeze([
      {
        selector: "all-saves",
        label: "All Saving Throws",
        shortLabel: "All Saves",
        group: "saves",
        keywords: ["saves", "saving throws", "all saves", "fort", "ref", "will"],
        hint: "Applies to Fortitude, Reflex, and Will saves",
      },
      {
        selector: "fort",
        label: "Fortitude Save",
        shortLabel: "Fort",
        group: "saves",
        keywords: ["fort", "fortitude", "save"],
      },
      {
        selector: "ref",
        label: "Reflex Save",
        shortLabel: "Ref",
        group: "saves",
        keywords: ["ref", "reflex", "save"],
      },
      {
        selector: "will",
        label: "Will Save",
        shortLabel: "Will",
        group: "saves",
        keywords: ["will", "willpower", "save"],
      },
    ]),
  },
  {
    id: "offense",
    label: "Offense & Initiative",
    entries: Object.freeze([
      {
        selector: "attack",
        label: "All Attack Rolls",
        shortLabel: "Attack",
        group: "offense",
        keywords: ["attack", "to hit", "all attacks", "atk"],
        hint: "Applies to melee attacks, ranged attacks, and CMB",
      },
      {
        selector: "melee-attack",
        label: "Melee Attack Rolls",
        shortLabel: "Melee Atk",
        group: "offense",
        keywords: ["melee", "melee attack", "mattack"],
      },
      {
        selector: "ranged-attack",
        label: "Ranged Attack Rolls",
        shortLabel: "Ranged Atk",
        group: "offense",
        keywords: ["ranged", "ranged attack", "rattack"],
      },
      {
        selector: "item:attack",
        canonicalSelector: "attack",
        defaultScope: "this-item",
        label: "This Weapon's Attack Rolls",
        shortLabel: "This Weapon Atk",
        group: "offense",
        keywords: ["this weapon", "weapon attack", "item attack", "local"],
        hint: "Applies only to attacks made with this item (compiles to selector \"attack\" with scope \"this-item\")",
        itemScoped: true,
      },
      {
        selector: "damage",
        label: "All Damage Rolls",
        shortLabel: "Damage",
        group: "offense",
        keywords: ["damage", "dmg", "all damage"],
        hint: "Applies to melee and ranged weapon damage",
      },
      {
        selector: "melee-damage",
        label: "Melee Damage Rolls",
        shortLabel: "Melee Dmg",
        group: "offense",
        keywords: ["melee damage", "mdamage"],
      },
      {
        selector: "ranged-damage",
        label: "Ranged Damage Rolls",
        shortLabel: "Ranged Dmg",
        group: "offense",
        keywords: ["ranged damage", "rdamage"],
      },
      {
        selector: "item:damage",
        canonicalSelector: "damage",
        defaultScope: "this-item",
        label: "This Weapon's Damage Rolls",
        shortLabel: "This Weapon Dmg",
        group: "offense",
        keywords: ["this weapon", "weapon damage", "item damage", "local"],
        hint: "Applies only to damage dealt by this item (compiles to selector \"damage\" with scope \"this-item\")",
        itemScoped: true,
      },
      {
        selector: "cmb",
        label: "Combat Maneuver Bonus (CMB)",
        shortLabel: "CMB",
        group: "offense",
        keywords: ["cmb", "maneuver", "grapple", "trip"],
      },
      {
        selector: "crit-confirm",
        label: "Critical Confirmation Rolls",
        shortLabel: "Crit Confirm",
        group: "offense",
        keywords: ["crit", "critical", "confirm"],
      },
      {
        selector: "init",
        label: "Initiative",
        shortLabel: "Init",
        group: "offense",
        keywords: ["init", "initiative"],
      },
    ]),
  },
  {
    id: "abilities",
    label: "Ability Scores",
    entries: Object.freeze([
      {
        selector: "str",
        label: "Strength",
        shortLabel: "STR",
        group: "abilities",
        keywords: ["str", "strength", "ability"],
        isAbilityTarget: true,
      },
      {
        selector: "dex",
        label: "Dexterity",
        shortLabel: "DEX",
        group: "abilities",
        keywords: ["dex", "dexterity", "ability"],
        isAbilityTarget: true,
      },
      {
        selector: "con",
        label: "Constitution",
        shortLabel: "CON",
        group: "abilities",
        keywords: ["con", "constitution", "ability"],
        isAbilityTarget: true,
      },
      {
        selector: "int",
        label: "Intelligence",
        shortLabel: "INT",
        group: "abilities",
        keywords: ["int", "intelligence", "ability"],
        isAbilityTarget: true,
      },
      {
        selector: "wis",
        label: "Wisdom",
        shortLabel: "WIS",
        group: "abilities",
        keywords: ["wis", "wisdom", "ability"],
        isAbilityTarget: true,
      },
      {
        selector: "cha",
        label: "Charisma",
        shortLabel: "CHA",
        group: "abilities",
        keywords: ["cha", "charisma", "ability"],
        isAbilityTarget: true,
      },
      {
        selector: "all-checks",
        label: "All Ability Checks",
        shortLabel: "Ability Checks",
        group: "abilities",
        keywords: ["ability checks", "all checks", "checks"],
      },
    ]),
  },
  {
    id: "spellcasting",
    label: "Spellcasting",
    entries: Object.freeze([
      {
        selector: "cl",
        label: "Caster Level",
        shortLabel: "CL",
        group: "spellcasting",
        keywords: ["cl", "caster level", "spellcasting"],
      },
      {
        selector: "concentration",
        label: "Concentration Checks",
        shortLabel: "Concentration",
        group: "spellcasting",
        keywords: ["concentration", "cast defensively", "spellcasting"],
      },
      {
        selector: "spell-dc",
        label: "Spell Save DCs",
        shortLabel: "Spell DC",
        group: "spellcasting",
        keywords: ["spell dc", "save dc", "dc"],
      },
    ]),
  },
  {
    id: "movement",
    label: "Movement Speeds",
    entries: Object.freeze([
      {
        selector: "speed:land",
        label: "Land Speed",
        shortLabel: "Land Speed",
        group: "movement",
        keywords: ["speed", "land", "movement", "walk"],
      },
      {
        selector: "speed:fly",
        label: "Fly Speed",
        shortLabel: "Fly Speed",
        group: "movement",
        keywords: ["speed", "fly", "flight", "movement"],
      },
      {
        selector: "speed:swim",
        label: "Swim Speed",
        shortLabel: "Swim Speed",
        group: "movement",
        keywords: ["speed", "swim", "movement"],
      },
      {
        selector: "speed:climb",
        label: "Climb Speed",
        shortLabel: "Climb Speed",
        group: "movement",
        keywords: ["speed", "climb", "movement"],
      },
      {
        selector: "speed:burrow",
        label: "Burrow Speed",
        shortLabel: "Burrow Speed",
        group: "movement",
        keywords: ["speed", "burrow", "movement"],
      },
      {
        selector: "speed:all",
        label: "All Movement Speeds",
        shortLabel: "All Speeds",
        group: "movement",
        keywords: ["speed", "all speeds", "movement"],
      },
    ]),
  },
  {
    id: "skills",
    label: "Skills",
    entries: SKILL_TARGET_ENTRIES,
  },
];

export const TARGET_CATALOG_GROUPS: readonly TargetCatalogGroup[] = Object.freeze(
  TARGET_CATALOG_GROUPS_RAW,
);

export const TARGET_CATALOG: readonly TargetCatalogEntry[] = Object.freeze(
  TARGET_CATALOG_GROUPS.flatMap((group) => group.entries),
);

const TARGET_BY_SELECTOR = new Map<string, TargetCatalogEntry>(
  TARGET_CATALOG.map((entry) => [entry.selector, entry]),
);

const ABILITY_LABELS: Readonly<Record<AbilityKey, { readonly full: string; readonly abbr: string }>> = Object.freeze({
  str: { full: "Strength", abbr: "STR" },
  dex: { full: "Dexterity", abbr: "DEX" },
  con: { full: "Constitution", abbr: "CON" },
  int: { full: "Intelligence", abbr: "INT" },
  wis: { full: "Wisdom", abbr: "WIS" },
  cha: { full: "Charisma", abbr: "CHA" },
});

export function getAbilityLabel(ability: AbilityKey, format: "full" | "abbr" = "full"): string {
  return ABILITY_LABELS[ability][format];
}

export function isAbilitySelector(selector: string): boolean {
  return (ABILITY_KEYS as readonly string[]).includes(selector.trim().toLowerCase());
}

export function getTargetCatalogEntry(selector: string): TargetCatalogEntry | undefined {
  return TARGET_BY_SELECTOR.get(selector.trim());
}

export function searchTargetCatalog(
  query: string,
  group?: TargetGroupId,
): readonly TargetCatalogEntry[] {
  const pool = group
    ? TARGET_CATALOG.filter((entry) => entry.group === group)
    : TARGET_CATALOG;
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return pool;

  const terms = trimmed.split(/\s+/).filter(Boolean);
  return pool.filter((entry) => {
    const haystack = [
      entry.selector.toLowerCase(),
      entry.label.toLowerCase(),
      entry.shortLabel.toLowerCase(),
      ...entry.keywords.map((kw) => kw.toLowerCase()),
    ].join(" ");
    return terms.every((term) => haystack.includes(term));
  });
}

export const ITEM_SCOPED_SELECTOR_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  "item:attack": "attack",
  "item:damage": "damage",
});

/**
 * Resolves UI item-scoped selector shorthands (`"item:attack"` / `"item:damage"`) to
 * canonical pipeline selectors (`"attack"` / `"damage"`) plus `scope: "this-item"`.
 */
export function resolveCanonicalTargetSelector(
  selector: string,
  explicitScope?: RuleModifierScope,
): { readonly selector: string; readonly scope?: RuleModifierScope } {
  const trimmed = selector.trim();
  const mapped = ITEM_SCOPED_SELECTOR_ALIASES[trimmed];
  if (mapped) {
    return { selector: mapped, scope: "this-item" };
  }
  return explicitScope !== undefined
    ? { selector: trimmed, scope: explicitScope }
    : { selector: trimmed };
}

export function formatTargetLabel(selector: string): string {
  const trimmed = selector.trim();
  const known = TARGET_BY_SELECTOR.get(trimmed);
  if (known) return known.label;

  if (trimmed.startsWith("skill:")) {
    const raw = trimmed.slice("skill:".length);
    const parts = raw.split(":").map((part) =>
      part
        .split("-")
        .map((word) => (word.length > 0 ? word[0]!.toUpperCase() + word.slice(1) : ""))
        .join(" "),
    );
    if (parts.length > 1) {
      return `${parts[0]} (${parts.slice(1).join(": ")})`;
    }
    return parts[0] ?? trimmed;
  }

  return trimmed
    .replaceAll(/[:_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Formats a target selector with optional item-local scope context without
 * breaking unary `.map(formatTargetLabel)` callers.
 */
export function formatScopedTargetLabel(selector: string, scope?: RuleModifierScope): string {
  const trimmed = selector.trim();
  if (scope === "this-item") {
    if (trimmed === "attack") return "This Weapon's Attack Rolls";
    if (trimmed === "damage") return "This Weapon's Damage Rolls";
    const known = TARGET_BY_SELECTOR.get(trimmed);
    if (known) return known.itemScoped ? known.label : `${known.label} (This Item)`;
  }
  return formatTargetLabel(trimmed);
}

/* -------------------------------------------------------------------------- */
/*  Stat Replacement Targets                                                  */
/* -------------------------------------------------------------------------- */

export interface StatReplacementTargetDef {
  readonly target: StatReplacementRule["target"];
  readonly label: string;
  readonly defaultReplacesAbility: AbilityKey;
  readonly defaultRespectsArmorMaxDex: boolean;
  readonly defaultDenyWhenFlatFooted: boolean;
}

export const STAT_REPLACEMENT_TARGETS: readonly StatReplacementTargetDef[] = Object.freeze([
  {
    target: "ac:dex",
    label: "Armor Class (replaces Dexterity)",
    defaultReplacesAbility: "dex",
    defaultRespectsArmorMaxDex: true,
    defaultDenyWhenFlatFooted: true,
  },
  {
    target: "cmd:dex",
    label: "CMD (replaces Dexterity)",
    defaultReplacesAbility: "dex",
    defaultRespectsArmorMaxDex: false,
    defaultDenyWhenFlatFooted: true,
  },
  {
    target: "attack:melee",
    label: "Melee Attack Rolls",
    defaultReplacesAbility: "str",
    defaultRespectsArmorMaxDex: false,
    defaultDenyWhenFlatFooted: false,
  },
  {
    target: "attack:ranged",
    label: "Ranged Attack Rolls",
    defaultReplacesAbility: "dex",
    defaultRespectsArmorMaxDex: false,
    defaultDenyWhenFlatFooted: false,
  },
  {
    target: "damage:melee",
    label: "Melee Damage Rolls",
    defaultReplacesAbility: "str",
    defaultRespectsArmorMaxDex: false,
    defaultDenyWhenFlatFooted: false,
  },
  {
    target: "damage:ranged",
    label: "Ranged Damage Rolls",
    defaultReplacesAbility: "str",
    defaultRespectsArmorMaxDex: false,
    defaultDenyWhenFlatFooted: false,
  },
  {
    target: "init",
    label: "Initiative",
    defaultReplacesAbility: "dex",
    defaultRespectsArmorMaxDex: false,
    defaultDenyWhenFlatFooted: false,
  },
  {
    target: "cmb",
    label: "Combat Maneuver Bonus (CMB)",
    defaultReplacesAbility: "str",
    defaultRespectsArmorMaxDex: false,
    defaultDenyWhenFlatFooted: false,
  },
  {
    target: "save:fort",
    label: "Fortitude Save",
    defaultReplacesAbility: "con",
    defaultRespectsArmorMaxDex: false,
    defaultDenyWhenFlatFooted: false,
  },
  {
    target: "save:ref",
    label: "Reflex Save",
    defaultReplacesAbility: "dex",
    defaultRespectsArmorMaxDex: false,
    defaultDenyWhenFlatFooted: false,
  },
  {
    target: "save:will",
    label: "Will Save",
    defaultReplacesAbility: "wis",
    defaultRespectsArmorMaxDex: false,
    defaultDenyWhenFlatFooted: false,
  },
  {
    target: "hp:con",
    label: "Bonus Hit Points per Level",
    defaultReplacesAbility: "con",
    defaultRespectsArmorMaxDex: false,
    defaultDenyWhenFlatFooted: false,
  },
  ...PF1_STANDARD_SKILLS.map(
    (skill): StatReplacementTargetDef => ({
      target: `skill:${skill.key}`,
      label: `${skill.label} (Skill)`,
      defaultReplacesAbility: skill.ability,
      defaultRespectsArmorMaxDex: false,
      defaultDenyWhenFlatFooted: false,
    }),
  ),
]);

const STAT_REPLACEMENT_TARGET_MAP = new Map<string, StatReplacementTargetDef>(
  STAT_REPLACEMENT_TARGETS.map((entry) => [entry.target, entry]),
);

export function getStatReplacementTargetDef(
  target: StatReplacementRule["target"],
): StatReplacementTargetDef | undefined {
  return STAT_REPLACEMENT_TARGET_MAP.get(target);
}

export function formatStatReplacementTargetLabel(target: StatReplacementRule["target"]): string {
  const found = STAT_REPLACEMENT_TARGET_MAP.get(target);
  if (found) return found.label;
  return formatTargetLabel(target);
}

/* -------------------------------------------------------------------------- */
/*  Canonical 23 Bonus Types + Penalty (CRB p. 208 / BonusAlgebra.lean)       */
/* -------------------------------------------------------------------------- */

export interface BonusTypeCatalogEntry {
  readonly id: PF1BonusType;
  readonly label: string;
  readonly stacks: boolean;
  readonly stackingRule: "stacks" | "highest-only" | "penalty";
  readonly hint: string;
  readonly maxCap?: number;
  readonly abilityTargetsOnly?: boolean;
}

export const BONUS_TYPE_CATALOG: readonly BonusTypeCatalogEntry[] = Object.freeze([
  {
    id: "untyped",
    label: "Untyped",
    stacks: true,
    stackingRule: "stacks",
    hint: "Stacks from distinct sources; same-ability untyped additions do not stack (June 2013 FAQ)",
  },
  {
    id: "enhancement",
    label: "Enhancement",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies (weapons, ability belts/headbands)",
  },
  {
    id: "deflection",
    label: "Deflection",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies; applies to Touch AC and CMD",
  },
  {
    id: "resistance",
    label: "Resistance",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies (Cloak of Resistance)",
  },
  {
    id: "dodge",
    label: "Dodge",
    stacks: true,
    stackingRule: "stacks",
    hint: "Stacks from distinct sources; lost when denied Dexterity to AC",
  },
  {
    id: "morale",
    label: "Morale",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies; suppressed by immunity to mind-affecting/morale",
  },
  {
    id: "sacred",
    label: "Sacred",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies; applies to Touch AC and CMD when on AC",
  },
  {
    id: "profane",
    label: "Profane",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies; applies to Touch AC and CMD when on AC",
  },
  {
    id: "luck",
    label: "Luck",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies",
  },
  {
    id: "insight",
    label: "Insight",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies; applies to Touch AC and CMD when on AC",
  },
  {
    id: "competence",
    label: "Competence",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies (common on skill items)",
  },
  {
    id: "circumstance",
    label: "Circumstance",
    stacks: true,
    stackingRule: "stacks",
    hint: "Stacks when arising from different circumstances",
  },
  {
    id: "alchemical",
    label: "Alchemical",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies (mutagens, alchemical items)",
  },
  {
    id: "racial",
    label: "Racial",
    stacks: true,
    stackingRule: "stacks",
    hint: "Stacks from distinct racial sources",
  },
  {
    id: "trait",
    label: "Trait",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies (character traits)",
  },
  {
    id: "size",
    label: "Size",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies; negative size AC modifiers do not reduce CMD",
  },
  {
    id: "armor",
    label: "Armor",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies; excluded from Touch AC and CMD",
  },
  {
    id: "armorEnhancement",
    label: "Armor Enhancement",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Enhances an existing Armor bonus to AC (e.g. Magic Vestment); excluded from Touch AC",
  },
  {
    id: "shield",
    label: "Shield",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest bonus applies; excluded from Touch AC and CMD",
  },
  {
    id: "shieldEnhancement",
    label: "Shield Enhancement",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Enhances an existing Shield bonus to AC; excluded from Touch AC",
  },
  {
    id: "naturalArmor",
    label: "Natural Armor",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Highest base natural armor applies; excluded from Touch AC",
  },
  {
    id: "naturalArmorEnhancement",
    label: "Natural Armor Enhancement",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Enhances natural armor (e.g. Barkskin, Amulet of Natural Armor); stacks with base Natural Armor",
  },
  {
    id: "inherent",
    label: "Inherent",
    stacks: false,
    stackingRule: "highest-only",
    hint: "Ability scores only; capped at +5 total (Wish, Manual/Tome)",
    maxCap: 5,
    abilityTargetsOnly: true,
  },
  {
    id: "penalty",
    label: "Penalty",
    stacks: true,
    stackingRule: "penalty",
    hint: "Penalties always stack from distinct sources and are automatically negative",
  },
]);

const BONUS_TYPE_BY_ID = new Map<PF1BonusType, BonusTypeCatalogEntry>(
  BONUS_TYPE_CATALOG.map((entry) => [entry.id, entry]),
);

export function getBonusTypeEntry(bonusType: PF1BonusType): BonusTypeCatalogEntry {
  return BONUS_TYPE_BY_ID.get(bonusType) ?? BONUS_TYPE_CATALOG[0]!;
}

export function formatBonusTypeLabel(bonusType: PF1BonusType): string {
  return getBonusTypeEntry(bonusType).label;
}

/* -------------------------------------------------------------------------- */
/*  DR Bypass Traits, Energy Types, Damage Dice Selectors & Resource Pools    */
/* -------------------------------------------------------------------------- */

export interface CatalogChoiceOption {
  readonly value: string;
  readonly label: string;
  readonly group?: string;
}

export const DR_BYPASS_TRAITS: readonly CatalogChoiceOption[] = Object.freeze([
  { value: "magic", label: "Magic", group: "Special" },
  { value: "epic", label: "Epic", group: "Special" },
  { value: "coldIron", label: "Cold Iron", group: "Material" },
  { value: "alchemicalSilver", label: "Silver", group: "Material" },
  { value: "adamantine", label: "Adamantine", group: "Material" },
  { value: "good", label: "Good", group: "Alignment" },
  { value: "evil", label: "Evil", group: "Alignment" },
  { value: "lawful", label: "Lawful", group: "Alignment" },
  { value: "chaotic", label: "Chaotic", group: "Alignment" },
  { value: "bludgeoning", label: "Bludgeoning", group: "Weapon Type" },
  { value: "piercing", label: "Piercing", group: "Weapon Type" },
  { value: "slashing", label: "Slashing", group: "Weapon Type" },
]);

const DR_BYPASS_LABEL_MAP = new Map<string, string>(
  DR_BYPASS_TRAITS.map((item) => [item.value.toLowerCase(), item.label]),
);

export function formatBypassTraitLabel(trait: string): string {
  return DR_BYPASS_LABEL_MAP.get(trait.trim().toLowerCase()) ?? formatTargetLabel(trait);
}

export const ENERGY_TYPES: readonly CatalogChoiceOption[] = Object.freeze([
  { value: "fire", label: "Fire", group: "Elemental" },
  { value: "cold", label: "Cold", group: "Elemental" },
  { value: "electricity", label: "Electricity", group: "Elemental" },
  { value: "acid", label: "Acid", group: "Elemental" },
  { value: "sonic", label: "Sonic", group: "Elemental" },
  { value: "force", label: "Force", group: "Special" },
  { value: "positive", label: "Positive", group: "Special" },
  { value: "negative", label: "Negative", group: "Special" },
  { value: "bleed", label: "Bleed", group: "Other" },
  { value: "nonlethal", label: "Nonlethal", group: "Other" },
]);

const ENERGY_LABEL_MAP = new Map<string, string>(
  ENERGY_TYPES.map((item) => [item.value.toLowerCase(), item.label]),
);

export function formatEnergyTypeLabel(energyType: string): string {
  const trimmed = energyType.trim();
  const choiceMatch = /^\{choice:([a-zA-Z0-9_.-]+)\}$/.exec(trimmed);
  if (choiceMatch && choiceMatch[1]) {
    return `Chosen ${formatTargetLabel(choiceMatch[1])}`;
  }
  return ENERGY_LABEL_MAP.get(trimmed.toLowerCase()) ?? formatTargetLabel(trimmed);
}

export const COMMON_CONDITIONS: readonly CatalogChoiceOption[] = Object.freeze([
  { value: "bleed", label: "Bleed" },
  { value: "blinded", label: "Blinded" },
  { value: "confused", label: "Confused" },
  { value: "dazed", label: "Dazed" },
  { value: "dazzled", label: "Dazzled" },
  { value: "deafened", label: "Deafened" },
  { value: "death", label: "Death Effects" },
  { value: "disease", label: "Disease" },
  { value: "entangled", label: "Entangled" },
  { value: "exhausted", label: "Exhausted" },
  { value: "fatigued", label: "Fatigued" },
  { value: "fear", label: "Fear" },
  { value: "frightened", label: "Frightened" },
  { value: "mind-affecting", label: "Mind-Affecting" },
  { value: "nauseated", label: "Nauseated" },
  { value: "panicked", label: "Panicked" },
  { value: "paralyzed", label: "Paralyzed" },
  { value: "poison", label: "Poison" },
  { value: "prone", label: "Prone" },
  { value: "shaken", label: "Shaken" },
  { value: "sickened", label: "Sickened" },
  { value: "sleep", label: "Sleep" },
  { value: "staggered", label: "Staggered" },
  { value: "stunned", label: "Stunned" },
]);

export interface DamageDiceSelectorOption extends CatalogChoiceOption {
  readonly canonicalSelector: string;
  readonly defaultScope?: RuleModifierScope;
}

export const DAMAGE_DICE_SELECTORS: readonly DamageDiceSelectorOption[] = Object.freeze([
  { value: "item:damage", canonicalSelector: "damage", defaultScope: "this-item", label: "This Weapon Only" },
  { value: "damage", canonicalSelector: "damage", defaultScope: "actor", label: "All Weapon Attacks" },
  { value: "melee-damage", canonicalSelector: "melee-damage", defaultScope: "actor", label: "Melee Attacks" },
  { value: "ranged-damage", canonicalSelector: "ranged-damage", defaultScope: "actor", label: "Ranged Attacks" },
  { value: "natural-damage", canonicalSelector: "natural-damage", defaultScope: "actor", label: "Natural Attacks" },
]);

export const DAMAGE_DICE_CATEGORIES: readonly {
  readonly value: DamageDiceRule["category"];
  readonly label: string;
  readonly defaultMultiplyOnCrit: boolean;
}[] = Object.freeze([
  { value: "elemental", label: "Elemental", defaultMultiplyOnCrit: false },
  { value: "energy", label: "Energy", defaultMultiplyOnCrit: false },
  { value: "weapon-extra", label: "Weapon Extra (Bane, Vicious)", defaultMultiplyOnCrit: false },
  { value: "precision", label: "Precision", defaultMultiplyOnCrit: false },
  { value: "bleed", label: "Bleed", defaultMultiplyOnCrit: false },
  { value: "vital-strike", label: "Vital Strike", defaultMultiplyOnCrit: false },
  { value: "weapon-base", label: "Weapon Damage", defaultMultiplyOnCrit: true },
]);

export const RULE_MODIFIER_SCOPES: readonly {
  readonly value: RuleModifierScope;
  readonly label: string;
}[] = Object.freeze([
  { value: "actor", label: "Character-Wide" },
  { value: "this-item", label: "This Weapon / Item Only" },
]);

export const COMMON_RESOURCE_POOLS: readonly CatalogChoiceOption[] = Object.freeze([
  { value: "rage-rounds", label: "Rage Rounds" },
  { value: "ki-pool", label: "Ki Pool" },
  { value: "panache", label: "Panache" },
  { value: "grit", label: "Grit" },
  { value: "bardic-performance", label: "Bardic Performance" },
  { value: "arcane-pool", label: "Arcane Pool" },
  { value: "smite-evil", label: "Smite Evil" },
  { value: "channel-energy", label: "Channel Energy" },
  { value: "lay-on-hands", label: "Lay on Hands" },
  { value: "item-uses", label: "This Item's Uses" },
]);

/* -------------------------------------------------------------------------- */
/*  ChoiceSet Queries & Bane Foe Presets                                      */
/* -------------------------------------------------------------------------- */

export const CHOICE_SET_QUERY_CATALOG: readonly {
  readonly value: "energy-types" | "weapons" | "weapon-groups" | "skills" | "creature-types" | "spell-schools" | "compendium";
  readonly label: string;
}[] = Object.freeze([
  { value: "energy-types", label: "Energy Type" },
  { value: "weapons", label: "Weapon" },
  { value: "weapon-groups", label: "Weapon Group" },
  { value: "skills", label: "Skill" },
  { value: "creature-types", label: "Creature Type" },
  { value: "spell-schools", label: "Spell School" },
  { value: "compendium", label: "Compendium Pack" },
]);

export const BANE_FOE_CHOICES: readonly CatalogChoiceOption[] = Object.freeze([
  { value: "aberration", label: "Aberrations" },
  { value: "animal", label: "Animals" },
  { value: "construct", label: "Constructs" },
  { value: "dragon", label: "Dragons" },
  { value: "fey", label: "Fey" },
  { value: "humanoid_dwarf", label: "Humanoids (Dwarf)" },
  { value: "humanoid_elf", label: "Humanoids (Elf)" },
  { value: "humanoid_giant", label: "Humanoids (Giant)" },
  { value: "humanoid_goblinoid", label: "Humanoids (Goblinoid)" },
  { value: "humanoid_human", label: "Humanoids (Human)" },
  { value: "humanoid_orc", label: "Humanoids (Orc)" },
  { value: "humanoid_reptilian", label: "Humanoids (Reptilian)" },
  { value: "magical_beast", label: "Magical Beasts" },
  { value: "monstrous_humanoid", label: "Monstrous Humanoids" },
  { value: "ooze", label: "Oozes" },
  { value: "outsider_chaotic", label: "Outsiders (Chaotic)" },
  { value: "outsider_evil", label: "Outsiders (Evil)" },
  { value: "outsider_good", label: "Outsiders (Good)" },
  { value: "outsider_lawful", label: "Outsiders (Lawful)" },
  { value: "outsider_native", label: "Outsiders (Native)" },
  { value: "plant", label: "Plants" },
  { value: "undead", label: "Undead" },
  { value: "vermin", label: "Vermin" },
]);

/* -------------------------------------------------------------------------- */
/*  Canonical Condition Builder Presets (exact engine predicates)             */
/* -------------------------------------------------------------------------- */

export type ConditionPresetGroupId =
  | "actor-state"
  | "target-marked"
  | "target-alignment-type"
  | "against"
  | "attack-type"
  | "armor";

export interface ConditionPresetDef {
  readonly id: string;
  readonly group: ConditionPresetGroupId;
  readonly label: string;
  readonly phrase: string;
  readonly predicate: PredicateStatement;
  readonly requiresDeferred: boolean;
}

export const CONDITION_PRESETS: readonly ConditionPresetDef[] = Object.freeze([
  // Actor State
  {
    id: "state-power-attack",
    group: "actor-state",
    label: "Using Power Attack",
    phrase: "while using Power Attack",
    predicate: "self:mode:power-attack",
    requiresDeferred: false,
  },
  {
    id: "state-deadly-aim",
    group: "actor-state",
    label: "Using Deadly Aim",
    phrase: "while using Deadly Aim",
    predicate: "self:mode:deadly-aim",
    requiresDeferred: false,
  },
  {
    id: "state-flanking",
    group: "actor-state",
    label: "Flanking Target",
    phrase: "while flanking",
    predicate: "attack:flanking",
    requiresDeferred: true,
  },
  {
    id: "state-charging",
    group: "actor-state",
    label: "Charging",
    phrase: "while charging",
    predicate: "attack:charge",
    requiresDeferred: true,
  },
  {
    id: "state-raging",
    group: "actor-state",
    label: "Raging",
    phrase: "while raging",
    predicate: "self:mode:rage",
    requiresDeferred: false,
  },
  {
    id: "state-flat-footed",
    group: "actor-state",
    label: "Flat-Footed",
    phrase: "while flat-footed",
    predicate: "self:condition:flat-footed",
    requiresDeferred: false,
  },
  {
    id: "state-fighting-defensively",
    group: "actor-state",
    label: "Fighting Defensively",
    phrase: "while fighting defensively",
    predicate: "self:mode:fighting-defensively",
    requiresDeferred: false,
  },

  // Target is Marked
  {
    id: "marked-smite-evil",
    group: "target-marked",
    label: "Target is Smite Target",
    phrase: "against Smite target",
    predicate: "target:marked:smite-evil",
    requiresDeferred: true,
  },
  {
    id: "marked-quarry",
    group: "target-marked",
    label: "Target is Quarry",
    phrase: "against Quarry",
    predicate: "target:marked:quarry",
    requiresDeferred: true,
  },
  {
    id: "marked-studied-target",
    group: "target-marked",
    label: "Target is Studied Target",
    phrase: "against Studied Target",
    predicate: "target:marked:studied-target",
    requiresDeferred: true,
  },
  {
    id: "marked-challenge",
    group: "target-marked",
    label: "Target is Challenged",
    phrase: "against Challenged target",
    predicate: "target:marked:challenge",
    requiresDeferred: true,
  },

  // Target Alignment / Type
  {
    id: "target-evil",
    group: "target-alignment-type",
    label: "Target is Evil",
    phrase: "against Evil foes",
    predicate: "target:alignment:evil",
    requiresDeferred: true,
  },
  {
    id: "target-good",
    group: "target-alignment-type",
    label: "Target is Good",
    phrase: "against Good foes",
    predicate: "target:alignment:good",
    requiresDeferred: true,
  },
  {
    id: "target-chaotic",
    group: "target-alignment-type",
    label: "Target is Chaotic",
    phrase: "against Chaotic foes",
    predicate: "target:alignment:chaotic",
    requiresDeferred: true,
  },
  {
    id: "target-lawful",
    group: "target-alignment-type",
    label: "Target is Lawful",
    phrase: "against Lawful foes",
    predicate: "target:alignment:lawful",
    requiresDeferred: true,
  },
  {
    id: "target-undead",
    group: "target-alignment-type",
    label: "Target is Undead",
    phrase: "against Undead",
    predicate: "target:type:undead",
    requiresDeferred: true,
  },
  {
    id: "target-dragon",
    group: "target-alignment-type",
    label: "Target is a Dragon",
    phrase: "against Dragons",
    predicate: "target:type:dragon",
    requiresDeferred: true,
  },
  {
    id: "target-outsider",
    group: "target-alignment-type",
    label: "Target is an Outsider",
    phrase: "against Outsiders",
    predicate: "target:type:outsider",
    requiresDeferred: true,
  },
  {
    id: "target-construct",
    group: "target-alignment-type",
    label: "Target is a Construct",
    phrase: "against Constructs",
    predicate: "target:type:construct",
    requiresDeferred: true,
  },
  {
    id: "target-evil-outsider",
    group: "target-alignment-type",
    label: "Target is an Evil Outsider",
    phrase: "against Evil Outsiders",
    predicate: { and: ["target:alignment:evil", "target:type:outsider"] },
    requiresDeferred: true,
  },

  // Against... (Save / Defensive sources — strictly deferred)
  {
    id: "against-spells",
    group: "against",
    label: "Against Spells",
    phrase: "against spells",
    predicate: "source:spell",
    requiresDeferred: true,
  },
  {
    id: "against-poison",
    group: "against",
    label: "Against Poison",
    phrase: "against poison",
    predicate: "source:poison",
    requiresDeferred: true,
  },
  {
    id: "against-fear",
    group: "against",
    label: "Against Fear",
    phrase: "against fear",
    predicate: "spell:descriptor:fear",
    requiresDeferred: true,
  },
  {
    id: "against-enchantment",
    group: "against",
    label: "Against Enchantment",
    phrase: "against enchantment",
    predicate: "spell:school:enchantment",
    requiresDeferred: true,
  },
  {
    id: "against-mind-affecting",
    group: "against",
    label: "Against Mind-Affecting",
    phrase: "against mind-affecting effects",
    predicate: "spell:descriptor:mind-affecting",
    requiresDeferred: true,
  },
  {
    id: "against-traps",
    group: "against",
    label: "Against Traps",
    phrase: "against traps",
    predicate: "source:trap",
    requiresDeferred: true,
  },
  {
    id: "against-disease",
    group: "against",
    label: "Against Disease",
    phrase: "against disease",
    predicate: "source:disease",
    requiresDeferred: true,
  },
  {
    id: "against-death",
    group: "against",
    label: "Against Death Effects",
    phrase: "against death effects",
    predicate: "spell:descriptor:death",
    requiresDeferred: true,
  },
  {
    id: "against-illusion",
    group: "against",
    label: "Against Illusion",
    phrase: "against illusions",
    predicate: "spell:school:illusion",
    requiresDeferred: true,
  },

  // Attack Type
  {
    id: "attack-melee",
    group: "attack-type",
    label: "Melee Attacks",
    phrase: "on melee attacks",
    predicate: "attack:melee",
    requiresDeferred: true,
  },
  {
    id: "attack-ranged",
    group: "attack-type",
    label: "Ranged Attacks",
    phrase: "on ranged attacks",
    predicate: "attack:ranged",
    requiresDeferred: true,
  },
  {
    id: "attack-natural",
    group: "attack-type",
    label: "Natural Attacks",
    phrase: "on natural attacks",
    predicate: "attack:natural",
    requiresDeferred: true,
  },
  {
    id: "attack-touch",
    group: "attack-type",
    label: "Touch Attacks",
    phrase: "on touch attacks",
    predicate: "attack:touch",
    requiresDeferred: true,
  },
  {
    id: "attack-critical",
    group: "attack-type",
    label: "Critical Hits",
    phrase: "on critical hits",
    predicate: "attack:critical",
    requiresDeferred: true,
  },
  {
    id: "attack-cmb",
    group: "attack-type",
    label: "Combat Maneuvers",
    phrase: "on combat maneuvers",
    predicate: "action:maneuver",
    requiresDeferred: true,
  },

  // Wearing Armor
  {
    id: "armor-unarmored",
    group: "armor",
    label: "Wearing No Armor",
    phrase: "while unarmored",
    predicate: "self:unarmored",
    requiresDeferred: false,
  },
  {
    id: "armor-light-or-none",
    group: "armor",
    label: "Wearing Light or No Armor",
    phrase: "while wearing light or no armor",
    predicate: { or: ["self:unarmored", "self:armor:light"] },
    requiresDeferred: false,
  },
  {
    id: "armor-light",
    group: "armor",
    label: "Wearing Light Armor",
    phrase: "while wearing light armor",
    predicate: "self:armor:light",
    requiresDeferred: false,
  },
  {
    id: "armor-medium",
    group: "armor",
    label: "Wearing Medium Armor",
    phrase: "while wearing medium armor",
    predicate: "self:armor:medium",
    requiresDeferred: false,
  },
  {
    id: "armor-heavy",
    group: "armor",
    label: "Wearing Heavy Armor",
    phrase: "while wearing heavy armor",
    predicate: "self:armor:heavy",
    requiresDeferred: false,
  },
  {
    id: "shield-equipped",
    group: "armor",
    label: "Wielding a Shield",
    phrase: "while wielding a shield",
    predicate: "self:shield:equipped",
    requiresDeferred: false,
  },
]);

export const CONDITION_PRESET_GROUPS: readonly {
  readonly id: ConditionPresetGroupId;
  readonly label: string;
  readonly presets: readonly ConditionPresetDef[];
}[] = Object.freeze([
  {
    id: "actor-state",
    label: "Character State",
    presets: Object.freeze(CONDITION_PRESETS.filter((p) => p.group === "actor-state")),
  },
  {
    id: "target-marked",
    label: "Marked Target",
    presets: Object.freeze(CONDITION_PRESETS.filter((p) => p.group === "target-marked")),
  },
  {
    id: "target-alignment-type",
    label: "Target Alignment or Type",
    presets: Object.freeze(CONDITION_PRESETS.filter((p) => p.group === "target-alignment-type")),
  },
  {
    id: "against",
    label: "Against Specific Threats",
    presets: Object.freeze(CONDITION_PRESETS.filter((p) => p.group === "against")),
  },
  {
    id: "attack-type",
    label: "Attack Type",
    presets: Object.freeze(CONDITION_PRESETS.filter((p) => p.group === "attack-type")),
  },
  {
    id: "armor",
    label: "Armor & Shield",
    presets: Object.freeze(CONDITION_PRESETS.filter((p) => p.group === "armor")),
  },
]);

const CONDITION_PRESET_BY_ID = new Map<string, ConditionPresetDef>(
  CONDITION_PRESETS.map((preset) => [preset.id, preset]),
);

const CONDITION_PRESET_BY_SIGNATURE = new Map<string, ConditionPresetDef>(
  CONDITION_PRESETS.map((preset) => [JSON.stringify(preset.predicate), preset]),
);

export function getConditionPreset(id: string): ConditionPresetDef | undefined {
  return CONDITION_PRESET_BY_ID.get(id);
}

export function findConditionPresetByPredicate(
  statement: PredicateStatement,
): ConditionPresetDef | undefined {
  return CONDITION_PRESET_BY_SIGNATURE.get(JSON.stringify(statement));
}

export function buildTogglePredicate(
  optionSlug: string,
  state: "on" | "off" = "on",
): PredicateStatement {
  const normalized = optionSlug.includes(":")
    ? optionSlug.trim()
    : `self:option:${optionSlug.trim()}`;
  return state === "off" ? { not: normalized } : normalized;
}

export function buildTargetMarkedPredicate(markSlug: string): PredicateStatement {
  const trimmed = markSlug.trim();
  return trimmed.startsWith("target:marked:") ? trimmed : `target:marked:${trimmed}`;
}

export function buildTargetChoicePredicate(choiceFlag: string): PredicateStatement {
  const trimmed = choiceFlag.trim();
  return `target:type:{choice:${trimmed}}`;
}

export function buildSaveAgainstPredicate(descriptor: string): PredicateStatement {
  const trimmed = descriptor.trim().toLowerCase().replace(/\s+/g, "-");
  return trimmed.startsWith("save:against:") ? trimmed : `save:against:${trimmed}`;
}

function statementUsesSaveNamespace(stmt: PredicateStatement): boolean {
  if (typeof stmt === "string") {
    return stmt.startsWith("save:") || stmt.startsWith("source:");
  }
  if ("and" in stmt) return stmt.and.some(statementUsesSaveNamespace);
  if ("or" in stmt) return stmt.or.some(statementUsesSaveNamespace);
  if ("nor" in stmt) return stmt.nor.some(statementUsesSaveNamespace);
  if ("not" in stmt) return statementUsesSaveNamespace(stmt.not);
  if ("eq" in stmt) return stmt.eq[0].startsWith("save:") || stmt.eq[0].startsWith("source:");
  if ("gt" in stmt) return stmt.gt[0].startsWith("save:") || stmt.gt[0].startsWith("source:");
  if ("gte" in stmt) return stmt.gte[0].startsWith("save:") || stmt.gte[0].startsWith("source:");
  if ("lt" in stmt) return stmt.lt[0].startsWith("save:") || stmt.lt[0].startsWith("source:");
  if ("lte" in stmt) return stmt.lte[0].startsWith("save:") || stmt.lte[0].startsWith("source:");
  return false;
}

/**
 * Returns true if any predicate requires Stage-5 roll-time deferral (`target:*`,
 * `attack:*`, `action:*`, `item:*`, `source:*`, `spell:*`, `domain:*`, or `save:*`).
 */
export function predicateRequiresDeferred(
  predicates: readonly PredicateStatement[] | undefined,
): boolean {
  if (!predicates || predicates.length === 0) return false;
  if (predicateUsesRollTimeNamespace(predicates)) return true;
  return predicates.some(statementUsesSaveNamespace);
}
