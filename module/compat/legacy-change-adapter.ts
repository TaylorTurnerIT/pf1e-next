/**
 * Pure-TypeScript LegacyChangeAdapter for PF1e-Next.
 *
 * Lifts legacy official `pf1` item `system.changes`, `system.changeFlags`,
 * `system.contextNotes`, and `dr`/`eres`/`dv`/`di`/`ci` defenses into canonical
 * in-memory PF1e-Next Rule Elements (`FlatModifier`, `ResistanceDR`, `RollOption`)
 * WITHOUT mutating any original legacy document fields.
 *
 * Zero Foundry VTT globals, zero DOM/Node dependencies.
 * Provenance: `original_book_verified: false`.
 */

import {
  ABILITY_KEYS,
  PF1_BONUS_TYPES,
  type AbilityKey,
  type FlatModifierRule,
  type FormulaString,
  type PF1BonusType,
  type PF1RuleElementSource,
  type PredicateStatement,
  type ResistanceDRRule,
  type RollOptionRule,
} from "../engine/types";

export interface LegacyChangeInput {
  readonly id?: string;
  readonly _id?: string;
  readonly formula: string | number;
  readonly target: string;
  readonly type: string;
  readonly operator?: "add" | "set" | string;
  readonly priority?: number | null;
}

export interface LegacyContextNoteInput {
  readonly target?: string;
  readonly subTarget?: string;
  readonly text?: string;
}

export interface LegacyScriptCallInput {
  readonly _id?: string;
  readonly id?: string;
  readonly name?: string;
  readonly category?: string;
  readonly hidden?: boolean;
  readonly value?: string;
}

export interface LegacyResistanceEntryInput {
  readonly formula?: string | number;
  readonly amount?: number | string;
  readonly types?: readonly (string | null | undefined)[];
  readonly operator?: boolean | "and" | "or" | string;
}

export type LegacyResistanceFieldInput =
  | readonly LegacyResistanceEntryInput[]
  | {
    readonly value?: readonly LegacyResistanceEntryInput[] | readonly string[];
    readonly custom?: string;
  }
  | string
  | null
  | undefined;

export type LegacyTraitListInput =
  | readonly string[]
  | {
    readonly value?: readonly string[];
    readonly custom?: string;
  }
  | string
  | null
  | undefined;

export type LegacyChangeFlagsInput =
  | readonly string[]
  | Readonly<Record<string, boolean | unknown>>
  | null
  | undefined;

export interface LegacyItemSystemInput {
  readonly tag?: string;
  readonly subType?: string;
  readonly level?: number;
  readonly active?: boolean;
  readonly equipped?: boolean;
  readonly disabled?: boolean;
  readonly changes?:
    | readonly LegacyChangeInput[]
    | Readonly<Record<string, LegacyChangeInput>>;
  readonly changeFlags?: LegacyChangeFlagsInput;
  readonly contextNotes?:
    | readonly LegacyContextNoteInput[]
    | Readonly<Record<string, LegacyContextNoteInput>>;
  readonly scriptCalls?:
    | readonly LegacyScriptCallInput[]
    | Readonly<Record<string, LegacyScriptCallInput>>;
  readonly dr?: LegacyResistanceFieldInput;
  readonly eres?: LegacyResistanceFieldInput;
  readonly dv?: LegacyTraitListInput;
  readonly di?: LegacyTraitListInput;
  readonly ci?: LegacyTraitListInput;
  readonly rules?: readonly PF1RuleElementSource[];
}

export interface LegacyItemDocumentInput {
  readonly _id?: string;
  readonly id?: string;
  readonly name?: string;
  readonly type?: string;
  readonly system?: LegacyItemSystemInput;
}

export interface LegacyActorTraitsInput {
  readonly dr?: LegacyResistanceFieldInput;
  readonly eres?: LegacyResistanceFieldInput;
  readonly dv?: LegacyTraitListInput;
  readonly di?: LegacyTraitListInput;
  readonly ci?: LegacyTraitListInput;
}

export type LegacyDiagnosticSeverity = "info" | "warning" | "error";

export type LegacyDiagnosticCode =
  | "non-raw-haste-bonus-type"
  | "negative-modifier-promoted-to-penalty"
  | "lossy-legacy-bonus-type"
  | "unknown-bonus-type"
  | "legacy-set-operator"
  | "direct-ability-mod-target"
  | "unmapped-legacy-target"
  | "unmapped-change-flag"
  | "unmapped-script-call"
  | "unmapped-context-note"
  | "context-note-lifted"
  | "ambiguous-dr-bypass-logic"
  | "untyped-energy-resistance"
  | "empty-change-formula";

export interface LegacyAdapterDiagnostic {
  readonly code: LegacyDiagnosticCode;
  readonly severity: LegacyDiagnosticSeverity;
  readonly sourceKind:
    | "change"
    | "changeFlag"
    | "contextNote"
    | "scriptCall"
    | "dr"
    | "eres"
    | "dv"
    | "di"
    | "ci";
  readonly itemName: string;
  readonly itemTag: string;
  readonly message: string;
  readonly raw?: unknown;
}

export interface LegacyChangeAdapterResult {
  readonly rules: PF1RuleElementSource[];
  readonly warnings: string[];
  readonly diagnostics: LegacyAdapterDiagnostic[];
  readonly originalBookVerified: false;
  readonly original_book_verified: false;
}

export interface NormalizedBonusTypeResult {
  readonly bonusType: PF1BonusType;
  readonly isNegativePenalty: boolean;
  readonly diagnosticCode?: LegacyDiagnosticCode;
  readonly diagnosticSeverity?: LegacyDiagnosticSeverity;
  readonly diagnosticMessage?: string;
}

export interface NormalizedTargetResult {
  readonly selector: string;
  readonly mapped: boolean;
  readonly isPenaltyTarget?: boolean;
  readonly isAbilityModTarget?: boolean;
}

const CANONICAL_BONUS_TYPE_BY_LOWER: ReadonlyMap<string, PF1BonusType> = new Map(
  PF1_BONUS_TYPES.map((type) => [type.toLowerCase(), type]),
);

const ABILITY_SET: ReadonlySet<string> = new Set(ABILITY_KEYS);

const LEGACY_SKILL_ABBREVIATIONS: Readonly<Record<string, string>> = Object.freeze({
  acr: "acrobatics",
  apr: "appraise",
  art: "artistry",
  blf: "bluff",
  clm: "climb",
  crf: "craft",
  dip: "diplomacy",
  dev: "disableDevice",
  dis: "disguise",
  esc: "escapeArtist",
  fly: "fly",
  han: "handleAnimal",
  hea: "heal",
  int: "intimidate",
  kar: "knowledge.arcana",
  kdu: "knowledge.dungeoneering",
  ken: "knowledge.engineering",
  kge: "knowledge.geography",
  khi: "knowledge.history",
  klo: "knowledge.local",
  kna: "knowledge.nature",
  kno: "knowledge.nobility",
  kpl: "knowledge.planes",
  kre: "knowledge.religion",
  lin: "linguistics",
  lor: "lore",
  per: "perception",
  prf: "perform",
  pro: "profession",
  rid: "ride",
  sen: "senseMotive",
  slt: "sleightOfHand",
  spl: "spellcraft",
  ste: "stealth",
  sur: "survival",
  swm: "swim",
  umd: "useMagicDevice",
});

const LEGACY_TARGET_MAP: Readonly<Record<string, string>> = Object.freeze({
  ac: "ac",
  aac: "ac",
  sac: "ac",
  nac: "ac",
  tac: "ac-touch",
  ffac: "ac-ff",
  allSavingThrows: "all-saves",
  fort: "fort",
  ref: "ref",
  will: "will",
  attack: "attack",
  wattack: "weapon-attack",
  mattack: "melee-attack",
  rattack: "ranged-attack",
  nattack: "natural-attack",
  tattack: "thrown-attack",
  sattack: "spell-attack",
  damage: "damage",
  wdamage: "weapon-damage",
  mdamage: "melee-damage",
  mwdamage: "melee-damage",
  rdamage: "ranged-damage",
  rwdamage: "ranged-damage",
  twdamage: "thrown-damage",
  ndamage: "natural-damage",
  sdamage: "spell-damage",
  critConfirm: "crit-confirm",
  bab: "bab",
  cmb: "cmb",
  cmd: "cmd",
  ffcmd: "cmd-ff",
  init: "init",
  str: "str",
  dex: "dex",
  con: "con",
  int: "int",
  wis: "wis",
  cha: "cha",
  mhp: "hp-max",
  wounds: "wounds",
  vigor: "vigor",
  spellResist: "sr",
  cl: "cl",
  dc: "spell-dc",
  concentration: "concentration",
  asf: "asf",
  reach: "reach",
  size: "size",
  landSpeed: "speed:land",
  flySpeed: "speed:fly",
  swimSpeed: "speed:swim",
  climbSpeed: "speed:climb",
  burrowSpeed: "speed:burrow",
  allSpeeds: "speed:all",
  flyManeuverability: "speed:fly-maneuverability",
  acpA: "armor-check-penalty:armor",
  acpS: "armor-check-penalty:shield",
  mDexA: "armor-max-dex:armor",
  mDexS: "armor-max-dex:shield",
  skills: "skill:all",
  unskills: "skill:untrained",
  strSkills: "skill:ability:str",
  dexSkills: "skill:ability:dex",
  conSkills: "skill:ability:con",
  intSkills: "skill:ability:int",
  wisSkills: "skill:ability:wis",
  chaSkills: "skill:ability:cha",
  allChecks: "ability-check:all",
  strChecks: "ability-check:str",
  dexChecks: "ability-check:dex",
  conChecks: "ability-check:con",
  intChecks: "ability-check:int",
  wisChecks: "ability-check:wis",
  chaChecks: "ability-check:cha",
  senselv: "sense:low-light",
  sensedv: "sense:darkvision",
  sensets: "sense:tremorsense",
  sensebse: "sense:blindsense",
  sensebs: "sense:blindsight",
  sensels: "sense:lifesense",
  sensesc: "sense:scent",
  sensetr: "sense:true-seeing",
  senseths: "sense:thoughtsense",
  bonusFeats: "bonus-feats",
  bonusSkillRanks: "bonus-skill-ranks",
  carryStr: "carry-str",
  carryMult: "carry-mult",
  ageCategory: "age-category",
  ageCategoryPhysical: "age-category:physical",
  ageCategoryMental: "age-category:mental",
  melee: "melee-attack",
  meleeWeapon: "melee-attack",
  meleeSpell: "spell-attack",
  ranged: "ranged-attack",
  rangedWeapon: "ranged-attack",
  rangedSpell: "spell-attack",
  critical: "crit-confirm",
});

interface ChangeFlagSpec {
  readonly domain: string;
  readonly option: string;
  readonly toggleable?: boolean;
  readonly defaultValue?: boolean;
  readonly placement: "combat-dock" | "sheet-actions" | "roll-dialog" | "hidden";
  readonly mutuallyExclusiveWith?: readonly string[];
}

const CHANGE_FLAG_SPECS: Readonly<Record<string, ChangeFlagSpec>> = Object.freeze({
  loseDexToAC: {
    domain: "ac",
    option: "self:condition:denied-dex",
    defaultValue: true,
    placement: "hidden",
  },
  noMediumEncumbrance: {
    domain: "all",
    option: "self:encumbrance:ignore-medium",
    defaultValue: true,
    placement: "hidden",
  },
  noHeavyEncumbrance: {
    domain: "all",
    option: "self:encumbrance:ignore-heavy",
    defaultValue: true,
    placement: "hidden",
  },
  mediumArmorFullSpeed: {
    domain: "all",
    option: "self:armor:medium-full-speed",
    defaultValue: true,
    placement: "hidden",
  },
  heavyArmorFullSpeed: {
    domain: "all",
    option: "self:armor:heavy-full-speed",
    defaultValue: true,
    placement: "hidden",
  },
  lowLightVision: {
    domain: "all",
    option: "self:sense:low-light-vision",
    defaultValue: true,
    placement: "hidden",
  },
  seeInDarkness: {
    domain: "all",
    option: "self:sense:see-in-darkness",
    defaultValue: true,
    placement: "hidden",
  },
  seeInvisibility: {
    domain: "all",
    option: "self:sense:see-invisibility",
    defaultValue: true,
    placement: "hidden",
  },
  immuneToMorale: {
    domain: "all",
    option: "self:immunity:morale",
    defaultValue: true,
    placement: "hidden",
  },
  powerAttack: {
    domain: "attack",
    option: "self:mode:power-attack",
    toggleable: true,
    defaultValue: false,
    placement: "combat-dock",
    mutuallyExclusiveWith: ["self:mode:piranha-strike"],
  },
  piranhaStrike: {
    domain: "attack",
    option: "self:mode:piranha-strike",
    toggleable: true,
    defaultValue: false,
    placement: "combat-dock",
    mutuallyExclusiveWith: ["self:mode:power-attack"],
  },
  deadlyAim: {
    domain: "attack",
    option: "self:mode:deadly-aim",
    toggleable: true,
    defaultValue: false,
    placement: "combat-dock",
  },
  haste: {
    domain: "attack",
    option: "self:mode:haste",
    toggleable: true,
    defaultValue: true,
    placement: "combat-dock",
  },
  pointBlankShot: {
    domain: "attack",
    option: "self:mode:point-blank-shot",
    toggleable: true,
    defaultValue: false,
    placement: "combat-dock",
  },
  rapidShot: {
    domain: "attack",
    option: "self:mode:rapid-shot",
    toggleable: true,
    defaultValue: false,
    placement: "combat-dock",
  },
  manyshot: {
    domain: "attack",
    option: "self:mode:manyshot",
    toggleable: true,
    defaultValue: false,
    placement: "combat-dock",
  },
  doubleSlice: {
    domain: "damage",
    option: "self:feature:double-slice",
    defaultValue: true,
    placement: "hidden",
  },
  weaponFinesse: {
    domain: "attack",
    option: "self:feature:weapon-finesse",
    defaultValue: true,
    placement: "hidden",
  },
});

const BYPASS_TRAIT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  silver: "alchemicalSilver",
  alchemicalsilver: "alchemicalSilver",
  "alchemical silver": "alchemicalSilver",
  coldiron: "coldIron",
  "cold iron": "coldIron",
  adamantine: "adamantine",
  magic: "magic",
  epic: "epic",
  good: "good",
  evil: "evil",
  lawful: "lawful",
  chaotic: "chaotic",
  bludgeoning: "bludgeoning",
  piercing: "piercing",
  slashing: "slashing",
  b: "bludgeoning",
  p: "piercing",
  s: "slashing",
});

const ENERGY_TYPE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  acid: "acid",
  cold: "cold",
  electric: "electricity",
  electricity: "electricity",
  fire: "fire",
  sonic: "sonic",
  force: "force",
  positive: "positive",
  negative: "negative",
  nonlethal: "nonlethal",
  bleed: "bleed",
});

const CONTEXT_TRIGGER_PREDICATES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bpoison(?:s)?\b/i, "source:poison"],
  [/\bfear(?:\s+effects?)?\b/i, "spell:descriptor:fear"],
  [/\benchantment(?:\s+(?:spells?|effects?))?\b/i, "spell:school:enchantment"],
  [/\billusion(?:\s+(?:spells?|effects?))?\b/i, "spell:school:illusion"],
  [/\bcharm(?:\s+(?:spells?|effects?))?\b/i, "spell:subschool:charm"],
  [/\bcompulsion(?:\s+(?:spells?|effects?))?\b/i, "spell:subschool:compulsion"],
  [/\bmind[- ]affecting(?:\s+effects?)?\b/i, "spell:descriptor:mind-affecting"],
  [/\bdisease(?:s)?\b/i, "source:disease"],
  [/\bspell[- ]like\s+abilities\b|\bsla(?:s)?\b/i, "source:sla"],
  [/\bspells?\b/i, "source:spell"],
  [/\btraps?\b/i, "source:trap"],
  [/\bincorporeal(?:\s+touch)?(?:\s+attacks?)?\b/i, "attack:incorporeal"],
  [/\bdeath(?:\s+effects?)?\b/i, "spell:descriptor:death"],
  [/\bcurse(?:s|d)?\b/i, "spell:descriptor:curse"],
  [/\bundead\b/i, "target:type:undead"],
  [/\bgiants?\b/i, "target:subtype:giant"],
  [/\bdragons?\b/i, "target:type:dragon"],
  [/\bevil\b/i, "target:alignment:evil"],
  [/\bgood\b/i, "target:alignment:good"],
  [/\blawful\b/i, "target:alignment:lawful"],
  [/\bchaotic\b/i, "target:alignment:chaotic"],
  [/\btrip\b/i, "action:maneuver:trip"],
  [/\bbull\s+rush\b/i, "action:maneuver:bull-rush"],
  [/\bgrapple\b/i, "action:maneuver:grapple"],
  [/\bdisarm\b/i, "action:maneuver:disarm"],
  [/\bsunder\b/i, "action:maneuver:sunder"],
  [/\boverrun\b/i, "action:maneuver:overrun"],
];

function toKebabCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

export function slugifyItemTag(name: string, fallback = "legacy-item"): string {
  const slug = toKebabCase(name);
  return slug.length > 0 ? slug : fallback;
}

function toRecordOrArrayValues<T>(
  input: readonly T[] | Readonly<Record<string, T>> | null | undefined,
): T[] {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input.filter((entry): entry is T => entry !== null && entry !== undefined);
  }
  if (typeof input === "object") {
    return Object.values(input).filter(
      (entry): entry is T => entry !== null && entry !== undefined,
    );
  }
  return [];
}

/**
 * Parses a formula into a finite number when it is a plain numeric literal
 * (e.g. "2", "-4", "+1", "-(2)"). Returns `null` for dynamic formulas.
 */
export function parseStaticNumericFormula(formula: string | number): number | null {
  if (typeof formula === "number") {
    return Number.isFinite(formula) ? formula : null;
  }
  const trimmed = formula.trim();
  if (trimmed.length === 0) return null;

  // Strip balanced outer parentheses such as "(-2)" or "+(-3)"
  const simpleNumber = /^[+-]?\d+(?:\.\d+)?$/;
  if (simpleNumber.test(trimmed)) {
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }

  const wrappedNeg = /^-\(\s*(\d+(?:\.\d+)?)\s*\)$/.exec(trimmed);
  if (wrappedNeg && wrappedNeg[1] !== undefined) {
    const parsed = -Number(wrappedNeg[1]);
    return Number.isFinite(parsed) ? parsed : null;
  }

  const wrappedPlain = /^\(\s*([+-]?\d+(?:\.\d+)?)\s*\)$/.exec(trimmed);
  if (wrappedPlain && wrappedPlain[1] !== undefined) {
    const parsed = Number(wrappedPlain[1]);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function isStaticallyNegativeFormula(formula: string | number): boolean {
  const numeric = parseStaticNumericFormula(formula);
  if (numeric !== null) {
    return numeric < 0;
  }
  if (typeof formula === "string") {
    const trimmed = formula.trim();
    return /^-\s*(?:@|\(|floor|ceil|max|min|clamp|\d)/i.test(trimmed);
  }
  return false;
}

function detectAbilitySource(formula: string | number): AbilityKey | null {
  if (typeof formula !== "string") return null;
  const match = /@abilities\.(str|dex|con|int|wis|cha)\.mod\b/i.exec(formula);
  if (!match || !match[1]) return null;
  const lowered = match[1].toLowerCase();
  return ABILITY_SET.has(lowered) ? (lowered as AbilityKey) : null;
}

function ownLookup<V>(record: Readonly<Record<string, V>>, key: string): V | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * Normalizes a legacy `pf1` `buffTargets` / `contextNoteTargets` key into a
 * canonical PF1e-Next selector string.
 */
export function normalizeLegacyTarget(rawTarget: string): NormalizedTargetResult {
  const target = rawTarget.trim();
  if (!target) {
    return { selector: "legacy:unknown", mapped: false };
  }

  const direct = ownLookup(LEGACY_TARGET_MAP, target);
  if (direct !== undefined) {
    return { selector: direct, mapped: true };
  }

  // Ability penalty targets: strPen..chaPen
  const penMatch = /^(str|dex|con|int|wis|cha)Pen$/.exec(target);
  if (penMatch && penMatch[1]) {
    return { selector: penMatch[1], mapped: true, isPenaltyTarget: true };
  }

  // Ability modifier direct targets: strMod..chaMod
  const modMatch = /^(str|dex|con|int|wis|cha)Mod$/.exec(target);
  if (modMatch && modMatch[1]) {
    return { selector: `${modMatch[1]}:mod`, mapped: true, isAbilityModTarget: true };
  }

  // Combat maneuver sub-targets: cmb.trip, cmb.bullRush, etc.
  if (target.startsWith("cmb.")) {
    const sub = target.slice("cmb.".length);
    return { selector: `cmb:${toKebabCase(sub)}`, mapped: true };
  }

  // Skill targets: skill.stealth, skill.per, skill.knowledge.arcana, skill.craft.crf1
  if (target.startsWith("skill.")) {
    const rest = target.slice("skill.".length);
    const segments = rest.split(".").filter((seg) => seg.length > 0);
    if (segments.length > 0) {
      const first = segments[0]!;
      const expandedFirst = ownLookup(LEGACY_SKILL_ABBREVIATIONS, first) ?? first;
      const expandedSegments = [
        ...expandedFirst.split("."),
        ...segments.slice(1),
      ].map((seg) => toKebabCase(seg));
      return { selector: `skill:${expandedSegments.join(":")}`, mapped: true };
    }
  }

  // Legacy bare 3-letter skill key
  const legacySkill = ownLookup(LEGACY_SKILL_ABBREVIATIONS, target);
  if (legacySkill !== undefined) {
    const expanded = legacySkill
      .split(".")
      .map((seg) => toKebabCase(seg))
      .join(":");
    return { selector: `skill:${expanded}`, mapped: true };
  }

  return { selector: `legacy:${target}`, mapped: false };
}

/**
 * Normalizes a legacy `pf1` bonus type alias (plus target & sign context)
 * into one of the canonical 23 PF1e bonus types or `"penalty"`.
 */
export function normalizeLegacyBonusType(
  rawType: string,
  options?: {
    readonly rawTarget?: string;
    readonly formula?: string | number;
    readonly isPenaltyTarget?: boolean;
  },
): NormalizedBonusTypeResult {
  const cleaned = (rawType ?? "").trim();
  const lowered = cleaned.toLowerCase();
  const rawTarget = (options?.rawTarget ?? "").trim();
  const negativeFormula =
    options?.formula !== undefined ? isStaticallyNegativeFormula(options.formula) : false;

  // Explicit penalty target or explicit "penalty" type
  if (options?.isPenaltyTarget || lowered === "penalty") {
    return { bonusType: "penalty", isNegativePenalty: true };
  }

  // Negative typed/untyped modifier -> normalize to canonical "penalty" (CRB p. 208 / RE-003 fix)
  if (negativeFormula) {
    const isTypedLegacy =
      lowered.length > 0 &&
      lowered !== "untyped" &&
      lowered !== "untypedperm" &&
      lowered !== "penalty";

    return {
      bonusType: "penalty",
      isNegativePenalty: true,
      ...(isTypedLegacy
        ? {
          diagnosticCode: "negative-modifier-promoted-to-penalty" as const,
          diagnosticSeverity: "warning" as const,
          diagnosticMessage:
            `Negative legacy modifier with type "${cleaned}" normalized to canonical "penalty" ` +
            `(PF1e CRB p. 208; fixes pf1-core order-dependent typed penalty bug RE-003).`,
        }
        : {}),
    };
  }

  // Legacy non-RAW "haste" bonus type -> canonical "dodge" with warning
  if (lowered === "haste") {
    return {
      bonusType: "dodge",
      isNegativePenalty: false,
      diagnosticCode: "non-raw-haste-bonus-type",
      diagnosticSeverity: "warning",
      diagnosticMessage:
        `Legacy non-RAW bonus type "haste" mapped to canonical "dodge" ` +
        `(PF1e CRB p. 293; same-source guard prevents stacking multiple haste effects).`,
    };
  }

  // Target-aware AC enhancement & base upgrades (e.g. Barkskin / Amulet of Natural Armor)
  if (lowered === "enh" || lowered === "enhancement") {
    if (rawTarget === "nac") {
      return { bonusType: "naturalArmorEnhancement", isNegativePenalty: false };
    }
    if (rawTarget === "aac") {
      return { bonusType: "armorEnhancement", isNegativePenalty: false };
    }
    if (rawTarget === "sac") {
      return { bonusType: "shieldEnhancement", isNegativePenalty: false };
    }
    return { bonusType: "enhancement", isNegativePenalty: false };
  }

  if (lowered === "base") {
    if (rawTarget === "nac") {
      return { bonusType: "naturalArmor", isNegativePenalty: false };
    }
    if (rawTarget === "aac") {
      return { bonusType: "armor", isNegativePenalty: false };
    }
    if (rawTarget === "sac") {
      return { bonusType: "shield", isNegativePenalty: false };
    }
    return {
      bonusType: "untyped",
      isNegativePenalty: false,
      diagnosticCode: "lossy-legacy-bonus-type",
      diagnosticSeverity: "info",
      diagnosticMessage:
        `Legacy bonus type "base" on target "${rawTarget || "unknown"}" mapped to "untyped".`,
    };
  }

  if (lowered === "untyped" || lowered === "untypedperm" || lowered === "untyped_perm" || lowered === "") {
    if (rawTarget === "nac") {
      return { bonusType: "naturalArmor", isNegativePenalty: false };
    }
    return { bonusType: "untyped", isNegativePenalty: false };
  }

  if (lowered === "nat" || lowered === "nac" || lowered === "natural" || lowered === "natural_armor") {
    return { bonusType: "naturalArmor", isNegativePenalty: false };
  }

  if (lowered === "def" || lowered === "deflect") {
    return { bonusType: "deflection", isNegativePenalty: false };
  }

  if (lowered === "res" || lowered === "resist") {
    return { bonusType: "resistance", isNegativePenalty: false };
  }

  if (lowered === "override" || lowered === "upgrade") {
    return {
      bonusType: "untyped",
      isNegativePenalty: false,
      diagnosticCode: "lossy-legacy-bonus-type",
      diagnosticSeverity: "warning",
      diagnosticMessage:
        `Lossy legacy bonus type "${cleaned}" mapped to "untyped"; review whether override/upgrade semantics require a dedicated Rule Element.`,
    };
  }

  const canonical = CANONICAL_BONUS_TYPE_BY_LOWER.get(lowered);
  if (canonical !== undefined) {
    return { bonusType: canonical, isNegativePenalty: false };
  }

  return {
    bonusType: "untyped",
    isNegativePenalty: false,
    diagnosticCode: "unknown-bonus-type",
    diagnosticSeverity: "warning",
    diagnosticMessage: `Unknown legacy bonus type "${cleaned}" mapped to "untyped".`,
  };
}

function normalizeBypassTrait(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "-" || trimmed === "—" || trimmed === "–" || trimmed.toLowerCase() === "none") {
    return null;
  }
  const lowered = trimmed.toLowerCase().replace(/\s+/g, " ");
  return ownLookup(BYPASS_TRAIT_ALIASES, lowered) ?? trimmed;
}

function normalizeEnergyType(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "-" || trimmed === "—") return null;
  const lowered = trimmed.toLowerCase().replace(/\s+/g, " ");
  return ownLookup(ENERGY_TYPE_ALIASES, lowered) ?? lowered;
}

function isReadonlyArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function parseTraitList(input: LegacyTraitListInput): string[] {
  if (!input) return [];
  const results: string[] = [];

  const pushSplit = (str: string): void => {
    for (const part of str.split(/[;,]/)) {
      const cleaned = part.trim();
      if (cleaned.length > 0 && cleaned !== "-" && cleaned !== "—") {
        results.push(cleaned);
      }
    }
  };

  if (typeof input === "string") {
    pushSplit(input);
  } else if (isReadonlyArray(input)) {
    for (const item of input) {
      if (typeof item === "string" && item.trim().length > 0) {
        results.push(item.trim());
      }
    }
  } else if (typeof input === "object") {
    if (isReadonlyArray(input.value)) {
      for (const item of input.value) {
        if (typeof item === "string" && item.trim().length > 0) {
          results.push(item.trim());
        }
      }
    }
    if (typeof input.custom === "string" && input.custom.trim().length > 0) {
      pushSplit(input.custom);
    }
  }

  return Array.from(new Set(results));
}

function parseDrStringEntries(raw: string): Array<{
  formula: string | number;
  traits: string[];
  logic: "none" | "or" | "and";
}> {
  const entries: Array<{ formula: string | number; traits: string[]; logic: "none" | "or" | "and" }> = [];
  for (const segment of raw.split(/[;,]/)) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const match = /^(?:DR\s+)?(\d+)\s*(?:\/\s*(.+))?$/i.exec(trimmed);
    if (!match || !match[1]) continue;
    const numeric = Number(match[1]);
    const bypassRaw = (match[2] ?? "").trim();
    if (!bypassRaw || bypassRaw === "-" || bypassRaw === "—" || bypassRaw === "–") {
      entries.push({ formula: numeric, traits: [], logic: "none" });
      continue;
    }
    const hasAnd = /\band\b/i.test(bypassRaw);
    const splitParts = bypassRaw.split(/\b(?:and|or)\b/i);
    const traits = splitParts
      .map((part) => normalizeBypassTrait(part))
      .filter((trait): trait is string => trait !== null);
    entries.push({
      formula: numeric,
      traits,
      logic: traits.length === 0 ? "none" : hasAnd && traits.length > 1 ? "and" : "or",
    });
  }
  return entries;
}

function parseEnergyResistanceStringEntries(raw: string): Array<{
  formula: string | number;
  energyTypes: string[];
}> {
  const entries: Array<{ formula: string | number; energyTypes: string[] }> = [];
  for (const segment of raw.split(/[;,]/)) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    // Matches "fire 10" or "10 fire" or "resist fire 10"
    const typeFirst = /^(?:resist(?:ance)?\s+)?([a-zA-Z ]+?)\s+(\d+)$/i.exec(trimmed);
    const numFirst = /^(\d+)\s+([a-zA-Z ]+)$/i.exec(trimmed);
    if (typeFirst && typeFirst[1] && typeFirst[2]) {
      const normalized = normalizeEnergyType(typeFirst[1]);
      entries.push({
        formula: Number(typeFirst[2]),
        energyTypes: normalized ? [normalized] : [],
      });
    } else if (numFirst && numFirst[1] && numFirst[2]) {
      const normalized = normalizeEnergyType(numFirst[2]);
      entries.push({
        formula: Number(numFirst[1]),
        energyTypes: normalized ? [normalized] : [],
      });
    }
  }
  return entries;
}

function stripHtmlToLines(text: string): string[] {
  const withNewlines = text
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(?:p|div|li)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return withNewlines
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);
}

/**
 * Pure-TypeScript LegacyChangeAdapter implementation.
 *
 * Implements the Wave 0A `LegacyChangeAdapter` contract (`adaptItemChanges`)
 * while providing full item and actor defense/flag/contextNote/scriptCall lifting.
 */
export class LegacyChangeAdapter {
  /**
   * Lifts an array or keyed map of legacy `pf1` `system.changes` into canonical
   * in-memory `FlatModifier` Rule Elements without mutating input objects.
   */
  public adaptItemChanges(
    itemTag: string,
    itemName: string,
    changes: readonly LegacyChangeInput[] | Readonly<Record<string, LegacyChangeInput>>,
  ): LegacyChangeAdapterResult {
    const sourceTag = itemTag.trim().length > 0 ? itemTag.trim() : slugifyItemTag(itemName);
    const changeList = toRecordOrArrayValues(changes);
    const rules: PF1RuleElementSource[] = [];
    const diagnostics: LegacyAdapterDiagnostic[] = [];

    for (let index = 0; index < changeList.length; index += 1) {
      const change = changeList[index];
      if (!change) continue;

      const rawFormula =
        typeof change.formula === "number" ? String(change.formula) : (change.formula ?? "").trim();

      if (rawFormula.length === 0) {
        diagnostics.push({
          code: "empty-change-formula",
          severity: "warning",
          sourceKind: "change",
          itemName,
          itemTag: sourceTag,
          message: `Skipped legacy change on "${itemName}" targeting "${change.target}" because formula is empty.`,
          raw: { ...change },
        });
        continue;
      }

      const targetInfo = normalizeLegacyTarget(change.target);
      if (!targetInfo.mapped) {
        diagnostics.push({
          code: "unmapped-legacy-target",
          severity: "warning",
          sourceKind: "change",
          itemName,
          itemTag: sourceTag,
          message: `Unmapped legacy change target "${change.target}" preserved as "${targetInfo.selector}".`,
          raw: { ...change },
        });
      }

      if (targetInfo.isAbilityModTarget) {
        diagnostics.push({
          code: "direct-ability-mod-target",
          severity: "warning",
          sourceKind: "change",
          itemName,
          itemTag: sourceTag,
          message:
            `Legacy change targets direct ability modifier "${change.target}"; verify RAW behavior in PF1e-Next.`,
          raw: { ...change },
        });
      }

      const bonusInfo = normalizeLegacyBonusType(change.type, {
        rawTarget: change.target,
        formula: rawFormula,
        ...(targetInfo.isPenaltyTarget ? { isPenaltyTarget: true } : {}),
      });

      if (bonusInfo.diagnosticCode && bonusInfo.diagnosticMessage) {
        diagnostics.push({
          code: bonusInfo.diagnosticCode,
          severity: bonusInfo.diagnosticSeverity ?? "warning",
          sourceKind: "change",
          itemName,
          itemTag: sourceTag,
          message: bonusInfo.diagnosticMessage,
          raw: { ...change },
        });
      }

      if (change.operator === "set") {
        diagnostics.push({
          code: "legacy-set-operator",
          severity: "warning",
          sourceKind: "change",
          itemName,
          itemTag: sourceTag,
          message:
            `Legacy change on "${itemName}" uses operator "set" for target "${change.target}" ` +
            `(formula "${rawFormula}"); lifted as FlatModifier with priority metadata for Stage 1 review.`,
          raw: { ...change },
        });
      }

      const staticNumeric = parseStaticNumericFormula(rawFormula);
      const value: number | FormulaString = staticNumeric !== null ? staticNumeric : rawFormula;
      const abilitySource = detectAbilitySource(rawFormula);

      const ruleId = change.id ?? change._id ?? `${sourceTag}-chg-${index + 1}`;
      const flatRule: FlatModifierRule = {
        key: "FlatModifier",
        id: ruleId,
        label: itemName,
        sourceTag,
        selector: targetInfo.selector,
        value,
        bonusType: bonusInfo.bonusType,
        ...(typeof change.priority === "number" && Number.isFinite(change.priority)
          ? { priority: change.priority }
          : {}),
        ...(abilitySource !== null
          ? {
            abilitySource,
            abilityDerivation:
              bonusInfo.bonusType === "untyped" ? "untypedAbilityMod" : "typedFromAbility",
          }
          : {}),
      };

      rules.push(flatRule);
    }

    return {
      rules,
      warnings: diagnostics
        .filter((diag) => diag.severity !== "info")
        .map((diag) => diag.message),
      diagnostics,
      originalBookVerified: false,
      original_book_verified: false,
    };
  }

  /**
   * Lifts legacy `item.system.changeFlags` (either v14 `string[]` or v9-v11
   * `Record<string, boolean>`) into canonical `RollOption` Rule Elements.
   */
  public adaptChangeFlags(
    itemTag: string,
    itemName: string,
    changeFlags: LegacyChangeFlagsInput,
  ): LegacyChangeAdapterResult {
    const sourceTag = itemTag.trim().length > 0 ? itemTag.trim() : slugifyItemTag(itemName);
    const rules: PF1RuleElementSource[] = [];
    const diagnostics: LegacyAdapterDiagnostic[] = [];

    const activeFlags: string[] = [];
    if (Array.isArray(changeFlags)) {
      for (const flag of changeFlags) {
        if (typeof flag === "string" && flag.trim().length > 0) {
          activeFlags.push(flag.trim());
        }
      }
    } else if (changeFlags && typeof changeFlags === "object") {
      for (const [key, enabled] of Object.entries(changeFlags)) {
        if (enabled === true) {
          activeFlags.push(key);
        }
      }
    }

    const seen = new Set<string>();
    for (const flag of activeFlags) {
      if (seen.has(flag)) continue;
      seen.add(flag);

      // Handle noAblScore.<ability>
      const noAblMatch = /^noAblScore\.(str|dex|con|int|wis|cha)$/i.exec(flag);
      if (noAblMatch && noAblMatch[1]) {
        const ability = noAblMatch[1].toLowerCase();
        const rule: RollOptionRule = {
          key: "RollOption",
          id: `${sourceTag}-flag-no-abl-${ability}`,
          label: `${itemName} (No ${ability.toUpperCase()} Score)`,
          sourceTag,
          domain: "all",
          option: `self:no-ability-score:${ability}`,
          defaultValue: true,
          placement: "hidden",
        };
        rules.push(rule);
        continue;
      }

      const spec = ownLookup(CHANGE_FLAG_SPECS, flag);
      if (spec) {
        const rule: RollOptionRule = {
          key: "RollOption",
          id: `${sourceTag}-flag-${toKebabCase(flag)}`,
          label: itemName,
          sourceTag,
          domain: spec.domain,
          option: spec.option,
          placement: spec.placement,
          ...(spec.toggleable !== undefined ? { toggleable: spec.toggleable } : {}),
          ...(spec.defaultValue !== undefined ? { defaultValue: spec.defaultValue } : {}),
          ...(spec.mutuallyExclusiveWith
            ? { mutuallyExclusiveWith: [...spec.mutuallyExclusiveWith] }
            : {}),
        };
        rules.push(rule);
      } else {
        diagnostics.push({
          code: "unmapped-change-flag",
          severity: "warning",
          sourceKind: "changeFlag",
          itemName,
          itemTag: sourceTag,
          message: `Unrecognized legacy changeFlag "${flag}" on "${itemName}" lifted as legacy RollOption.`,
          raw: flag,
        });
        const rule: RollOptionRule = {
          key: "RollOption",
          id: `${sourceTag}-flag-${toKebabCase(flag)}`,
          label: itemName,
          sourceTag,
          domain: "all",
          option: `self:legacy-flag:${toKebabCase(flag)}`,
          defaultValue: true,
          placement: "hidden",
        };
        rules.push(rule);
      }
    }

    return {
      rules,
      warnings: diagnostics
        .filter((diag) => diag.severity !== "info")
        .map((diag) => diag.message),
      diagnostics,
      originalBookVerified: false,
      original_book_verified: false,
    };
  }

  /**
   * Lifts legacy `dr`, `eres`, `dv`, `di`, and `ci` fields (on either an Item
   * or an Actor's `system.traits`) into canonical `ResistanceDR` Rule Elements.
   */
  public adaptResistances(
    sourceTagInput: string,
    sourceName: string,
    fields: LegacyActorTraitsInput,
  ): LegacyChangeAdapterResult {
    const sourceTag =
      sourceTagInput.trim().length > 0 ? sourceTagInput.trim() : slugifyItemTag(sourceName);
    const rules: PF1RuleElementSource[] = [];
    const diagnostics: LegacyAdapterDiagnostic[] = [];

    // 1. Damage Reduction (DR)
    const drRaw = fields.dr;
    let drIndex = 0;
    const emitDrRule = (
      rawFormula: string | number,
      traits: string[],
      logic: "none" | "or" | "and",
      ambiguousMultiTrait: boolean,
      rawEntry: unknown,
    ): void => {
      const staticVal = parseStaticNumericFormula(rawFormula);
      const value: number | FormulaString =
        staticVal !== null ? staticVal : String(rawFormula).trim();
      if (typeof value === "string" && value.length === 0) return;
      if (typeof value === "number" && value <= 0) return;

      drIndex += 1;
      const rule: ResistanceDRRule = {
        key: "ResistanceDR",
        id: `${sourceTag}-dr-${drIndex}`,
        label: sourceName,
        sourceTag,
        kind: "dr",
        value,
        bypass: {
          logic: traits.length === 0 ? "none" : logic,
          traits,
        },
        stackingMode: "highest-only",
      };
      rules.push(rule);

      if (ambiguousMultiTrait) {
        diagnostics.push({
          code: "ambiguous-dr-bypass-logic",
          severity: "warning",
          sourceKind: "dr",
          itemName: sourceName,
          itemTag: sourceTag,
          message:
            `DR entry on "${sourceName}" has multiple bypass traits (${traits.join(", ")}) without an explicit AND/OR operator ` +
            `(pf1-core defect RE-008); defaulted to "or" — verify whether RAW requires "and".`,
          raw: rawEntry,
        });
      }
    };

    const processDrEntry = (rawEntry: unknown): void => {
      if (typeof rawEntry === "string") {
        for (const parsed of parseDrStringEntries(rawEntry)) {
          emitDrRule(parsed.formula, parsed.traits, parsed.logic, false, rawEntry);
        }
        return;
      }
      if (!rawEntry || typeof rawEntry !== "object") return;
      const entry = rawEntry as LegacyResistanceEntryInput;
      const formula = entry.formula ?? entry.amount ?? "";
      const traits = (entry.types ?? [])
        .filter((t): t is string => typeof t === "string")
        .map((t) => normalizeBypassTrait(t))
        .filter((t): t is string => t !== null);
      const explicitAnd = entry.operator === false || entry.operator === "and";
      const explicitOr = entry.operator === true || entry.operator === "or";
      const logic: "none" | "or" | "and" =
        traits.length === 0 ? "none" : explicitAnd ? "and" : "or";
      const ambiguous = traits.length > 1 && !explicitAnd && !explicitOr;
      emitDrRule(formula, traits, logic, ambiguous, entry);
    };

    if (typeof drRaw === "string") {
      for (const parsed of parseDrStringEntries(drRaw)) {
        emitDrRule(parsed.formula, parsed.traits, parsed.logic, false, drRaw);
      }
    } else if (isReadonlyArray(drRaw)) {
      for (const entry of drRaw) {
        processDrEntry(entry);
      }
    } else if (drRaw && typeof drRaw === "object") {
      if (isReadonlyArray(drRaw.value)) {
        for (const entry of drRaw.value) {
          processDrEntry(entry);
        }
      }
      if (typeof drRaw.custom === "string" && drRaw.custom.trim().length > 0) {
        for (const parsed of parseDrStringEntries(drRaw.custom)) {
          emitDrRule(parsed.formula, parsed.traits, parsed.logic, false, drRaw.custom);
        }
      }
    }

    // 2. Energy Resistance (eres)
    const eresRaw = fields.eres;
    let erIndex = 0;
    const emitErRule = (
      rawFormula: string | number,
      energyTypes: string[],
      rawEntry: unknown,
    ): void => {
      const staticVal = parseStaticNumericFormula(rawFormula);
      const value: number | FormulaString =
        staticVal !== null ? staticVal : String(rawFormula).trim();
      if (typeof value === "string" && value.length === 0) return;
      if (typeof value === "number" && value <= 0) return;

      erIndex += 1;
      const rule: ResistanceDRRule = {
        key: "ResistanceDR",
        id: `${sourceTag}-er-${erIndex}`,
        label: sourceName,
        sourceTag,
        kind: "energy-resistance",
        value,
        energyTypes,
        stackingMode: "highest-only",
      };
      rules.push(rule);

      if (energyTypes.length === 0) {
        diagnostics.push({
          code: "untyped-energy-resistance",
          severity: "warning",
          sourceKind: "eres",
          itemName: sourceName,
          itemTag: sourceTag,
          message: `Energy resistance entry on "${sourceName}" specifies no energy type; configure ChoiceSet or energyTypes.`,
          raw: rawEntry,
        });
      }
    };

    const processErEntry = (rawEntry: unknown): void => {
      if (typeof rawEntry === "string") {
        for (const parsed of parseEnergyResistanceStringEntries(rawEntry)) {
          emitErRule(parsed.formula, parsed.energyTypes, rawEntry);
        }
        return;
      }
      if (!rawEntry || typeof rawEntry !== "object") return;
      const entry = rawEntry as LegacyResistanceEntryInput;
      const formula = entry.formula ?? entry.amount ?? "";
      const energyTypes = (entry.types ?? [])
        .filter((t): t is string => typeof t === "string")
        .map((t) => normalizeEnergyType(t))
        .filter((t): t is string => t !== null);
      emitErRule(formula, energyTypes, entry);
    };

    if (typeof eresRaw === "string") {
      for (const parsed of parseEnergyResistanceStringEntries(eresRaw)) {
        emitErRule(parsed.formula, parsed.energyTypes, eresRaw);
      }
    } else if (isReadonlyArray(eresRaw)) {
      for (const entry of eresRaw) {
        processErEntry(entry);
      }
    } else if (eresRaw && typeof eresRaw === "object") {
      if (isReadonlyArray(eresRaw.value)) {
        for (const entry of eresRaw.value) {
          processErEntry(entry);
        }
      }
      if (typeof eresRaw.custom === "string" && eresRaw.custom.trim().length > 0) {
        for (const parsed of parseEnergyResistanceStringEntries(eresRaw.custom)) {
          emitErRule(parsed.formula, parsed.energyTypes, eresRaw.custom);
        }
      }
    }

    // 3. Damage Vulnerabilities (dv)
    const dvTypes = parseTraitList(fields.dv)
      .map((entry) => normalizeEnergyType(entry))
      .filter((entry): entry is string => entry !== null);
    if (dvTypes.length > 0) {
      rules.push({
        key: "ResistanceDR",
        id: `${sourceTag}-dv`,
        label: `${sourceName} (Vulnerability)`,
        sourceTag,
        kind: "vulnerability",
        energyTypes: dvTypes,
      });
    }

    // 4. Damage Immunities (di)
    const diTypes = parseTraitList(fields.di)
      .map((entry) => normalizeEnergyType(entry))
      .filter((entry): entry is string => entry !== null);
    if (diTypes.length > 0) {
      rules.push({
        key: "ResistanceDR",
        id: `${sourceTag}-di`,
        label: `${sourceName} (Damage Immunity)`,
        sourceTag,
        kind: "immunity",
        energyTypes: diTypes,
      });
    }

    // 5. Condition Immunities (ci)
    const ciTraits = parseTraitList(fields.ci);
    if (ciTraits.length > 0) {
      rules.push({
        key: "ResistanceDR",
        id: `${sourceTag}-ci`,
        label: `${sourceName} (Condition Immunity)`,
        sourceTag,
        kind: "immunity",
        conditionOrTraitImmunities: ciTraits,
      });
    }

    return {
      rules,
      warnings: diagnostics
        .filter((diag) => diag.severity !== "info")
        .map((diag) => diag.message),
      diagnostics,
      originalBookVerified: false,
      original_book_verified: false,
    };
  }

  /**
   * Lifts structured conditional numeric `contextNotes` into predicated
   * `FlatModifier` rules when safe and deterministic, and flags all freeform
   * notes in `diagnostics[]`.
   */
  public adaptContextNotes(
    itemTag: string,
    itemName: string,
    contextNotes:
      | readonly LegacyContextNoteInput[]
      | Readonly<Record<string, LegacyContextNoteInput>>
      | null
      | undefined,
  ): LegacyChangeAdapterResult {
    const sourceTag = itemTag.trim().length > 0 ? itemTag.trim() : slugifyItemTag(itemName);
    const noteList = toRecordOrArrayValues(contextNotes);
    const rules: PF1RuleElementSource[] = [];
    const diagnostics: LegacyAdapterDiagnostic[] = [];

    let liftedIndex = 0;

    for (const note of noteList) {
      const rawTarget = (note.target ?? note.subTarget ?? "").trim();
      const rawText = (note.text ?? "").trim();
      if (rawText.length === 0) continue;

      const lines = stripHtmlToLines(rawText);
      for (const line of lines) {
        // Match deterministic patterns like:
        // "+[[2]] Racial vs Enchantment Effects"
        // "+2 morale bonus on saving throws against fear"
        // "+2 racial bonus against poison, spells, and spell-like abilities"
        // "-2 penalty vs fear"
        const bonusMatch =
          /^([+-])\s*(?:\[\[\s*)?(\d+)(?:\s*\]\])?\s*(?:(dodge|untyped|circumstance|racial|enhancement|enh|deflection|def|natural|resistance|resist|res|morale|luck|sacred|profane|insight|competence|alchemical|size|trait|inherent|penalty)\b)?[\w\s,'-]*?\b(?:vs\.?|against)\s+(.+?)\.?$/i.exec(
            line,
          );

        if (bonusMatch && bonusMatch[1] && bonusMatch[2] && bonusMatch[4]) {
          const sign = bonusMatch[1] === "-" ? -1 : 1;
          const magnitude = Number(bonusMatch[2]);
          const value = sign * magnitude;
          const rawBonusType = bonusMatch[3] ?? (sign < 0 ? "penalty" : "untyped");
          const conditionText = bonusMatch[4];

          const matchedPredicates: string[] = [];
          for (const [pattern, predicateTag] of CONTEXT_TRIGGER_PREDICATES) {
            if (pattern.test(conditionText)) {
              if (!matchedPredicates.includes(predicateTag)) {
                matchedPredicates.push(predicateTag);
              }
            }
          }

          const targetInfo = normalizeLegacyTarget(rawTarget || "allSavingThrows");

          if (matchedPredicates.length > 0 && targetInfo.mapped) {
            liftedIndex += 1;
            const bonusInfo = normalizeLegacyBonusType(rawBonusType, {
              rawTarget,
              formula: value,
            });
            const predicate: PredicateStatement[] =
              matchedPredicates.length === 1
                ? [matchedPredicates[0]!]
                : [{ or: matchedPredicates }];

            const rule: FlatModifierRule = {
              key: "FlatModifier",
              id: `${sourceTag}-ctx-${liftedIndex}`,
              label: `${itemName} (${conditionText.trim()})`,
              sourceTag,
              selector: targetInfo.selector,
              value,
              bonusType: bonusInfo.bonusType,
              predicate,
              deferred: true,
            };
            rules.push(rule);

            diagnostics.push({
              code: "context-note-lifted",
              severity: "info",
              sourceKind: "contextNote",
              itemName,
              itemTag: sourceTag,
              message: `Structured contextNote on "${itemName}" lifted to predicated FlatModifier (${targetInfo.selector}: ${value >= 0 ? "+" : ""}${value} ${bonusInfo.bonusType}).`,
              raw: { target: rawTarget, text: line },
            });
            continue;
          }
        }

        // Freeform or non-deterministic context note -> flag without fabricating predicates
        diagnostics.push({
          code: "unmapped-context-note",
          severity: "warning",
          sourceKind: "contextNote",
          itemName,
          itemTag: sourceTag,
          message: `Freeform contextNote on "${itemName}" (target: "${rawTarget || "unspecified"}") requires manual Rule Element review: "${line}".`,
          raw: { target: rawTarget, text: line },
        });
      }
    }

    return {
      rules,
      warnings: diagnostics
        .filter((diag) => diag.severity !== "info")
        .map((diag) => diag.message),
      diagnostics,
      originalBookVerified: false,
      original_book_verified: false,
    };
  }

  /**
   * Inspects legacy `scriptCalls` without executing any script code, flagging
   * every entry in `diagnostics[]` for declarative Rule Element migration.
   */
  public inspectScriptCalls(
    itemTag: string,
    itemName: string,
    scriptCalls:
      | readonly LegacyScriptCallInput[]
      | Readonly<Record<string, LegacyScriptCallInput>>
      | null
      | undefined,
  ): LegacyAdapterDiagnostic[] {
    const sourceTag = itemTag.trim().length > 0 ? itemTag.trim() : slugifyItemTag(itemName);
    const callList = toRecordOrArrayValues(scriptCalls);
    const diagnostics: LegacyAdapterDiagnostic[] = [];

    for (const call of callList) {
      const scriptName = (call.name ?? call._id ?? call.id ?? "unnamed-script").trim();
      const category = (call.category ?? "unknown").trim();
      const preview = (call.value ?? "").trim().slice(0, 140);
      diagnostics.push({
        code: "unmapped-script-call",
        severity: "warning",
        sourceKind: "scriptCall",
        itemName,
        itemTag: sourceTag,
        message:
          `Unmapped legacy scriptCall "${scriptName}" (category: "${category}") on "${itemName}" cannot be auto-executed; replace with declarative Rule Elements (ActionTrigger / RollOption).`,
        raw: {
          id: call._id ?? call.id,
          name: scriptName,
          category,
          preview,
        },
      });
    }

    return diagnostics;
  }

  /**
   * Lifts all supported legacy fields from a single `pf1` Item document into
   * ephemeral canonical PF1e-Next Rule Elements WITHOUT mutating the input item.
   */
  public adaptItem(item: LegacyItemDocumentInput): LegacyChangeAdapterResult {
    const itemName = (item.name ?? "Unnamed Item").trim() || "Unnamed Item";
    const system = item.system;
    const itemTag =
      system?.tag && system.tag.trim().length > 0
        ? system.tag.trim()
        : slugifyItemTag(itemName);

    const rules: PF1RuleElementSource[] = [];
    const diagnostics: LegacyAdapterDiagnostic[] = [];

    if (system) {
      if (system.changes) {
        const res = this.adaptItemChanges(itemTag, itemName, system.changes);
        rules.push(...res.rules);
        diagnostics.push(...res.diagnostics);
      }

      if (system.changeFlags) {
        const res = this.adaptChangeFlags(itemTag, itemName, system.changeFlags);
        rules.push(...res.rules);
        diagnostics.push(...res.diagnostics);
      }

      if (system.contextNotes) {
        const res = this.adaptContextNotes(itemTag, itemName, system.contextNotes);
        rules.push(...res.rules);
        diagnostics.push(...res.diagnostics);
      }

      if (system.dr || system.eres || system.dv || system.di || system.ci) {
        const res = this.adaptResistances(itemTag, itemName, {
          dr: system.dr,
          eres: system.eres,
          dv: system.dv,
          di: system.di,
          ci: system.ci,
        });
        rules.push(...res.rules);
        diagnostics.push(...res.diagnostics);
      }

      if (system.scriptCalls) {
        diagnostics.push(...this.inspectScriptCalls(itemTag, itemName, system.scriptCalls));
      }
    }

    return {
      rules,
      warnings: diagnostics
        .filter((diag) => diag.severity !== "info")
        .map((diag) => diag.message),
      diagnostics,
      originalBookVerified: false,
      original_book_verified: false,
    };
  }

  /**
   * Lifts Actor-level `system.traits` (`dr`, `eres`, `dv`, `di`, `ci`) into
   * canonical `ResistanceDR` Rule Elements without mutating the actor.
   */
  public adaptActorTraits(
    actorTag: string,
    actorName: string,
    traits: LegacyActorTraitsInput | null | undefined,
  ): LegacyChangeAdapterResult {
    if (!traits) {
      return {
        rules: [],
        warnings: [],
        diagnostics: [],
        originalBookVerified: false,
        original_book_verified: false,
      };
    }
    return this.adaptResistances(actorTag, actorName, traits);
  }
}

export const defaultLegacyChangeAdapter = new LegacyChangeAdapter();

export function adaptLegacyItem(item: LegacyItemDocumentInput): LegacyChangeAdapterResult {
  return defaultLegacyChangeAdapter.adaptItem(item);
}

export function adaptLegacyItemChanges(
  itemTag: string,
  itemName: string,
  changes: readonly LegacyChangeInput[] | Readonly<Record<string, LegacyChangeInput>>,
): LegacyChangeAdapterResult {
  return defaultLegacyChangeAdapter.adaptItemChanges(itemTag, itemName, changes);
}
