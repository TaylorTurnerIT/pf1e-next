/**
 * Pure-TypeScript PF1e Ability-Type Lattice, Antimagic Field Suppression,
 * and State-Exclusivity Guards.
 *
 * Ported directly from Track B Lean 4 proofs (`formal/PF1e/AbilityTypes.lean`
 * and `formal/PF1e/CombatRules.lean`). Zero Foundry VTT globals.
 *
 * Provenance: original_book_verified: false.
 */

import type { AuraPowerType } from "../combat-next/aura-manager";

export type PF1AbilityType = "ex" | "su" | "sp" | "spell" | "natural" | "none";

export interface AntimagicSuppressionOptions {
  /** Whether the actor/target token is inside an Antimagic Field (defaults to `true`). */
  readonly inAntimagicField?: boolean;
  /** True for artifacts or deity-level effects exempt from AMF (CRB p. 242). */
  readonly artifactOrDeity?: boolean;
  /** True for instantaneous conjuration creations exempt from AMF (CRB p. 242). */
  readonly instantaneousConjurationCreation?: boolean;
  /** Generic AMF exemption flag (e.g. Wall of Force). */
  readonly amfExempt?: boolean;
}

const DEFAULT_RAGE_ALLOWED_SKILLS: readonly string[] = Object.freeze([
  "acrobatics",
  "fly",
  "intimidate",
  "ride",
]);

const DEFAULT_RAGE_ALLOWED_SKILL_SET: ReadonlySet<string> = new Set(DEFAULT_RAGE_ALLOWED_SKILLS);

/** Canonical CRB Table 4-2 default governing abilities for PF1e skills. */
const CANONICAL_SKILL_ABILITIES: Readonly<Record<string, AbilityStateSkillKey>> = Object.freeze({
  acrobatics: "dex",
  appraise: "int",
  bluff: "cha",
  climb: "str",
  craft: "int",
  diplomacy: "cha",
  "disable-device": "dex",
  disguise: "cha",
  "escape-artist": "dex",
  fly: "dex",
  "handle-animal": "cha",
  heal: "wis",
  intimidate: "cha",
  knowledge: "int",
  linguistics: "int",
  perception: "wis",
  perform: "cha",
  profession: "wis",
  ride: "dex",
  "sense-motive": "wis",
  "sleight-of-hand": "dex",
  spellcraft: "int",
  stealth: "dex",
  survival: "wis",
  swim: "str",
  "use-magic-device": "cha",
});

function inferCanonicalSkillAbility(rawSkill: string | undefined): AbilityStateSkillKey | undefined {
  if (!rawSkill) return undefined;
  const cleaned = rawSkill
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .trim()
    .replace(/[\s_]+/g, "-");
  if (!cleaned) return undefined;
  const exact = CANONICAL_SKILL_ABILITIES[cleaned];
  if (exact) return exact;
  if (cleaned.startsWith("knowledge-") || cleaned === "know") return "int";
  if (cleaned.startsWith("craft-")) return "int";
  if (cleaned.startsWith("perform-")) return "cha";
  if (cleaned.startsWith("profession-")) return "wis";
  return undefined;
}

/**
 * Normalize raw PF1e/Foundry ability type strings (e.g. `"Su"`, `"(Ex)"`, `"spell-like"`,
 * `"na"`, `"extraordinary"`, `"spellArcane"`) to canonical `PF1AbilityType`.
 */
export function normalizeAbilityType(raw: unknown): PF1AbilityType {
  if (typeof raw !== "string") return "none";
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^\((.*)\)$/, "$1")
    .trim();

  switch (cleaned) {
    case "ex":
    case "extraordinary":
    case "extraordinary ability":
      return "ex";
    case "su":
    case "supernatural":
    case "supernatural ability":
      return "su";
    case "sp":
    case "sla":
    case "spell-like":
    case "spelllike":
    case "spell-like ability":
      return "sp";
    case "spell":
    case "arcane":
    case "divine":
    case "psychic":
    case "spellarcane":
    case "spelldivine":
    case "spellpsychic":
      return "spell";
    case "na":
    case "natural":
    case "natural ability":
    case "naturalability":
      return "natural";
    case "none":
    case "mundane":
    case "":
    default:
      return "none";
  }
}

/**
 * Map a canonical `PF1AbilityType` to the spatial aura/pipeline `AuraPowerType`.
 * Returns `null` for `"none"` so callers can fall back to other heuristics.
 */
export function abilityTypeToAuraPowerType(abilityType: PF1AbilityType): AuraPowerType | null {
  switch (abilityType) {
    case "ex":
      return "Ex";
    case "su":
      return "Su";
    case "sp":
      return "Sp";
    case "spell":
      return "spell";
    case "natural":
      return "mundane";
    case "none":
      return null;
  }
}

/**
 * Exact PF1e RAW Antimagic Field suppression check (CRB Table: Special Abilities, pp. 221-222, 242):
 * - `"ex"`, `"natural"`, and `"none"`: NEVER suppressed by Antimagic Field.
 * - `"su"`, `"sp"`, and `"spell"`: SUPPRESSED inside Antimagic Field unless explicitly marked
 *   `artifactOrDeity: true`, `instantaneousConjurationCreation: true`, or `amfExempt: true`.
 */
export function isSuppressedByAntimagicField(
  abilityType: PF1AbilityType | string | null | undefined,
  options: AntimagicSuppressionOptions = {},
): boolean {
  if (options.inAntimagicField === false) return false;
  if (
    options.artifactOrDeity === true
    || options.instantaneousConjurationCreation === true
    || options.amfExempt === true
  ) {
    return false;
  }

  const normalized = normalizeAbilityType(abilityType);
  return normalized === "su" || normalized === "sp" || normalized === "spell";
}

export type AbilityStateSkillKey = "str" | "dex" | "con" | "int" | "wis" | "cha";
export type EncumbranceLoad = "light" | "medium" | "heavy" | "overloaded";
export type ParryWeaponHandedness = "light" | "one-handed" | "two-handed" | "1h" | "2h" | "ranged" | "none";

export interface ParryWeaponInfo {
  readonly isMelee: boolean;
  readonly isPiercing: boolean;
  readonly handedness: ParryWeaponHandedness;
}

export interface AbilityStateExclusivityInput {
  /** Active barbarian/bloodrager Rage (or equivalent state blocking spells & mental/dex skills). */
  readonly rage?: boolean;
  /** True when an exception like *Moment of Clarity* waives Rage's spell/skill restrictions. */
  readonly rageAllowsSpellcastingAndSkills?: boolean;
  readonly fatigued?: boolean;
  readonly exhausted?: boolean;
  readonly wearingArmor?: boolean;
  readonly usingShield?: boolean;
  readonly encumbranceLoad?: EncumbranceLoad;
  /** Optional specific skill check being attempted under Rage (e.g. `"acrobatics"`, `"spellcraft"`). */
  readonly requestedSkill?: string;
  /** Optional governing ability for `requestedSkill` (e.g. `"dex"`, `"int"`, `"cha"`). */
  readonly requestedSkillAbility?: AbilityStateSkillKey;
  /** Optional override for allowed Rage skills (defaults to Acrobatics, Fly, Intimidate, Ride). */
  readonly rageAllowedSkills?: readonly string[];
  /** Weapon wielded when attempting Swashbuckler *Opportune Parry & Riposte*. */
  readonly parryWeapon?: ParryWeaponInfo | null;
}

export interface AbilityStateExclusivityResult {
  readonly canCastSpells: boolean;
  readonly canMakeConcentrationChecks: boolean;
  readonly blockedSkillAbilities: readonly ("cha" | "dex" | "int")[];
  readonly rageAllowedSkills: readonly string[];
  readonly requestedSkillAllowed: boolean;
  readonly canEnterRage: boolean;
  readonly canCharge: boolean;
  readonly unarmoredACActive: boolean;
  readonly fastMovementActive: boolean;
  readonly canOpportuneParryAndRiposte: boolean;
  readonly reasons: readonly string[];
}

/**
 * Evaluate Track B state-exclusivity locks across Rage, Fatigue/Exhaustion,
 * Monk/Brawler/Kensai unarmored AC & Fast Movement, and Swashbuckler Opportune Parry & Riposte.
 */
export function evaluateAbilityStateExclusivity(
  state: AbilityStateExclusivityInput,
): AbilityStateExclusivityResult {
  const reasons: string[] = [];

  const rageActive = state.rage === true;
  const rageWaived = state.rageAllowsSpellcastingAndSkills === true;
  const rageRestricted = rageActive && !rageWaived;

  const allowedSkillsSource = state.rageAllowedSkills ?? DEFAULT_RAGE_ALLOWED_SKILLS;
  const normalizedAllowedSkills = allowedSkillsSource.map((s) => s.trim().toLowerCase());
  const allowedSkillSet = state.rageAllowedSkills
    ? new Set(normalizedAllowedSkills)
    : DEFAULT_RAGE_ALLOWED_SKILL_SET;

  const canCastSpells = !rageRestricted;
  const canMakeConcentrationChecks = !rageRestricted;
  const blockedSkillAbilities: readonly ("cha" | "dex" | "int")[] = rageRestricted
    ? Object.freeze(["cha", "dex", "int"])
    : Object.freeze([]);

  let requestedSkillAllowed = true;
  if (rageRestricted) {
    reasons.push("rage-blocks-spellcasting-concentration-and-mental-dex-skills");
    const reqSkill = state.requestedSkill?.trim().toLowerCase();
    const reqAbility = state.requestedSkillAbility ?? inferCanonicalSkillAbility(state.requestedSkill);
    if (reqSkill && allowedSkillSet.has(reqSkill)) {
      requestedSkillAllowed = true;
    } else if (reqAbility === "cha" || reqAbility === "dex" || reqAbility === "int") {
      requestedSkillAllowed = false;
      reasons.push(`rage-blocks-${reqAbility}-skill${reqSkill ? `:${reqSkill}` : ""}`);
    } else if (reqSkill && !allowedSkillSet.has(reqSkill) && reqAbility === undefined) {
      // Unknown ability without explicit exception remains allowed unless ability is CHA/DEX/INT.
      requestedSkillAllowed = true;
    }
  }

  const isFatiguedOrExhausted = state.fatigued === true || state.exhausted === true;
  const canEnterRage = !isFatiguedOrExhausted;
  const canCharge = !isFatiguedOrExhausted;
  if (isFatiguedOrExhausted) {
    reasons.push(state.exhausted === true ? "exhausted-blocks-rage-and-charge" : "fatigued-blocks-rage-and-charge");
  }

  const encumbranceLoad: EncumbranceLoad = state.encumbranceLoad ?? "light";
  const wearingArmor = state.wearingArmor === true;
  const usingShield = state.usingShield === true;
  const unarmoredACActive = !wearingArmor && !usingShield && encumbranceLoad === "light";
  const fastMovementActive = unarmoredACActive;
  if (!unarmoredACActive) {
    const blocks: string[] = [];
    if (wearingArmor) blocks.push("armor");
    if (usingShield) blocks.push("shield");
    if (encumbranceLoad !== "light") blocks.push(`load:${encumbranceLoad}`);
    reasons.push(`unarmored-ac-and-fast-movement-disabled:${blocks.join(",")}`);
  }

  let canOpportuneParryAndRiposte = false;
  if (state.parryWeapon) {
    const w = state.parryWeapon;
    const validHandedness =
      w.handedness === "light" || w.handedness === "one-handed" || w.handedness === "1h";
    if (w.isMelee === true && w.isPiercing === true && validHandedness) {
      canOpportuneParryAndRiposte = true;
    } else {
      const fails: string[] = [];
      if (w.isMelee !== true) fails.push("not-melee");
      if (w.isPiercing !== true) fails.push("not-piercing");
      if (!validHandedness) fails.push(`handedness:${w.handedness}`);
      reasons.push(`parry-rejected:${fails.join(",")}`);
    }
  } else if (state.parryWeapon === null) {
    reasons.push("parry-rejected:no-weapon");
  }

  return Object.freeze({
    canCastSpells,
    canMakeConcentrationChecks,
    blockedSkillAbilities,
    rageAllowedSkills: Object.freeze(normalizedAllowedSkills),
    requestedSkillAllowed,
    canEnterRage,
    canCharge,
    unarmoredACActive,
    fastMovementActive,
    canOpportuneParryAndRiposte,
    reasons: Object.freeze(reasons),
  });
}
