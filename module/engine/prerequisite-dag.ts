/**
 * Pure-TypeScript PF1e Prerequisite DAG & Ruleset Switcher (Paizo 1PP vs EitR 2021).
 *
 * Zero Foundry VTT globals. Mirrors:
 * - formal/PF1e/ElephantInTheRoom.lean (all 19 removed feats, 13 weapon-group feats, aliases,
 *   universal options, GTWF scaling, Savage Charge Vital Strike gating)
 * - pf1_sys/z3_legality_prover.py (class proficiencies, archetype feature replacement/delay,
 *   Unchained & Fighter class equivalences, alignment parser, DAG schedule checks)
 *
 * Provenance: original_book_verified: false.
 */

import type { AbilityKey, ArchetypeReplaceRule, RulesetVariant } from "./types";
import { normalizeClassTag } from "./class-tags";

export { normalizeClassTag };

export const PF1_ALIGNMENTS = [
  "LG",
  "NG",
  "CG",
  "LN",
  "N",
  "CN",
  "LE",
  "NE",
  "CE",
] as const;

export type PF1Alignment = (typeof PF1_ALIGNMENTS)[number];

/**
 * All 19 Appendix I removed 1PP feat IDs under Elephant in the Room (2021, v2.2).
 * Exact parity with formal/PF1e/ElephantInTheRoom.lean `eitrRemovedFeatIds`.
 */
export const EITR_REMOVED_FEAT_IDS: readonly string[] = Object.freeze([
  "feat:combat_expertise",
  "feat:deadly_aim",
  "feat:exotic_weapon_proficiency",
  "feat:improved_bull_rush",
  "feat:improved_disarm",
  "feat:improved_feint",
  "feat:improved_grapple",
  "feat:improved_overrun",
  "feat:improved_sunder",
  "feat:improved_trip",
  "feat:improved_two_weapon_fighting",
  "feat:improved_unarmed_strike",
  "feat:martial_weapon_proficiency",
  "feat:mobility",
  "feat:power_attack",
  "feat:scorpion_style",
  "feat:stand_still",
  "feat:throw_anything",
  "feat:weapon_finesse",
]);

const EITR_REMOVED_SET: ReadonlySet<string> = new Set<string>(EITR_REMOVED_FEAT_IDS);

/**
 * All 13 Fighter Weapon Training weapon-group scoped feats under EitR 2021.
 * Exact parity with formal/PF1e/ElephantInTheRoom.lean `eitrWeaponGroupScopedFeats`.
 */
export const EITR_WEAPON_GROUP_SCOPED_FEATS: readonly string[] = Object.freeze([
  "feat:weapon_proficiency",
  "feat:weapon_focus",
  "feat:greater_weapon_focus",
  "feat:weapon_specialization",
  "feat:greater_weapon_specialization",
  "feat:improved_critical",
  "feat:dazzling_display",
  "feat:shatter_defenses",
  "feat:deadly_stroke",
  "feat:penetrating_strike",
  "feat:greater_penetrating_strike",
  "feat:point_blank_master",
  "feat:rapid_reload",
]);

/**
 * Consolidated EitR 2021 feat aliases satisfying 1PP prerequisite chains.
 * Exact parity with formal/PF1e/ElephantInTheRoom.lean `eitrFeatAliases`.
 */
export const EITR_FEAT_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "feat:dodge": ["feat:dodge", "feat:mobility"],
  "feat:deft_maneuvers": [
    "feat:deft_maneuvers",
    "feat:improved_disarm",
    "feat:improved_trip",
    "feat:improved_feint",
    "feat:improved_dirty_trick",
    "feat:improved_reposition",
    "feat:improved_steal",
    "feat:combat_expertise",
  ],
  "feat:powerful_maneuvers": [
    "feat:powerful_maneuvers",
    "feat:improved_bull_rush",
    "feat:improved_drag",
    "feat:improved_overrun",
    "feat:improved_sunder",
    "feat:power_attack",
  ],
  "feat:unarmed_combatant": [
    "feat:unarmed_combatant",
    "feat:improved_unarmed_strike",
    "feat:improved_grapple",
  ],
  "feat:greater_two_weapon_fighting": [
    "feat:greater_two_weapon_fighting",
    "feat:improved_two_weapon_fighting",
  ],
  "feat:weapon_proficiency": [
    "feat:weapon_proficiency",
    "feat:martial_weapon_proficiency",
    "feat:exotic_weapon_proficiency",
  ],
  "feat:catch_off_guard": ["feat:catch_off_guard", "feat:throw_anything"],
  "feat:scorpion_stance": ["feat:scorpion_stance", "feat:scorpion_style"],
  "feat:agile_combatant": ["feat:agile_combatant", "feat:agile_maneuvers"],
});

export type ProficiencyKind =
  | "simple_weapons"
  | "martial_weapons"
  | "light_armor"
  | "medium_armor"
  | "heavy_armor"
  | "shield"
  | "tower_shield"
  | "buckler";

export type ProficiencyRequirementCode =
  | ProficiencyKind
  | "weapon:simple"
  | "weapon:martial"
  | "weapon:selected"
  | `weapon:${string}`
  | "armor:light"
  | "armor:medium"
  | "armor:heavy"
  | "armor:selected"
  | "shield:standard"
  | "shield:light"
  | "shield:heavy"
  | "shield:tower"
  | "shield:buckler"
  | "shield:selected";

const SIMPLE_WEAPONS_SET: ReadonlySet<string> = new Set([
  "unarmed_strike",
  "gauntlet",
  "dagger",
  "punching_dagger",
  "spiked_gauntlet",
  "light_mace",
  "sickle",
  "club",
  "heavy_mace",
  "morningstar",
  "shortspear",
  "longspear",
  "quarterstaff",
  "spear",
  "heavy_crossbow",
  "light_crossbow",
  "dart",
  "javelin",
  "sling",
  "blowgun",
]);

const MARTIAL_WEAPONS_SET: ReadonlySet<string> = new Set([
  "throwing_axe",
  "light_hammer",
  "handaxe",
  "kukri",
  "light_pick",
  "sap",
  "light_shield",
  "spiked_armor",
  "armor_spikes",
  "light_spiked_shield",
  "short_sword",
  "shortsword",
  "battleaxe",
  "flail",
  "longsword",
  "heavy_pick",
  "rapier",
  "scimitar",
  "heavy_shield",
  "heavy_spiked_shield",
  "trident",
  "warhammer",
  "falchion",
  "glaive",
  "greataxe",
  "greatclub",
  "heavy_flail",
  "greatsword",
  "guisarme",
  "halberd",
  "lance",
  "ranseur",
  "scythe",
  "shortbow",
  "composite_shortbow",
  "longbow",
  "composite_longbow",
  "starknife",
  "earth_breaker",
  "nodachi",
  "hammer",
]);

/** Specific non-simple/non-all-martial class weapon proficiencies (PF1e CRB / APG / ACG). */
const CLASS_SPECIFIC_WEAPON_PROFS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  bard: ["longsword", "rapier", "sap", "shortsword", "short_sword", "shortbow", "whip"],
  druid: ["club", "dagger", "dart", "quarterstaff", "scimitar", "scythe", "sickle", "shortspear", "sling", "spear"],
  monk: [
    "club",
    "light_crossbow",
    "heavy_crossbow",
    "dagger",
    "handaxe",
    "javelin",
    "kama",
    "nunchaku",
    "quarterstaff",
    "sai",
    "shortspear",
    "short_sword",
    "shortsword",
    "shuriken",
    "siangham",
    "sling",
    "spear",
    "temple_sword",
    "unarmed_strike",
  ],
  unchained_monk: [
    "club",
    "light_crossbow",
    "heavy_crossbow",
    "dagger",
    "handaxe",
    "javelin",
    "kama",
    "nunchaku",
    "quarterstaff",
    "sai",
    "shortspear",
    "short_sword",
    "shortsword",
    "shuriken",
    "siangham",
    "sling",
    "spear",
    "temple_sword",
    "unarmed_strike",
  ],
  rogue: ["hand_crossbow", "rapier", "sap", "shortbow", "shortsword", "short_sword"],
  unchained_rogue: ["hand_crossbow", "rapier", "sap", "shortbow", "shortsword", "short_sword"],
  wizard: ["club", "dagger", "heavy_crossbow", "light_crossbow", "quarterstaff"],
  witch: ["club", "dagger", "heavy_crossbow", "light_crossbow", "quarterstaff"],
  sorcerer: ["club", "dagger", "heavy_crossbow", "light_crossbow", "quarterstaff"],
  gunslinger: ["firearm", "firearms"],
});

const DEITY_FAVORED_WEAPON_CLASSES: ReadonlySet<string> = new Set([
  "cleric",
  "warpriest",
  "paladin",
  "antipaladin",
  "inquisitor",
]);

function normalizeWeaponSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^weapon:/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const FIREARM_WEAPONS_SET: ReadonlySet<string> = new Set([
  "firearm",
  "firearms",
  "musket",
  "pistol",
  "blunderbuss",
  "double_barreled_musket",
  "double_barreled_pistol",
  "pepperbox",
  "rifle",
  "shotgun",
  "coat_pistol",
  "dragoon_musket",
  "dragoon_pistol",
  "culverin",
]);

function normalizeArmorSelection(raw: string): ProficiencyRequirementCode {
  const s = raw.trim().toLowerCase().replace(/\s+/g, "_");
  if (s === "light" || s === "light_armor" || s === "armor:light") return "armor:light";
  if (s === "medium" || s === "medium_armor" || s === "armor:medium") return "armor:medium";
  if (s === "heavy" || s === "heavy_armor" || s === "armor:heavy") return "armor:heavy";
  if (s === "selected" || s === "armor:selected") return "armor:selected";
  return (s.startsWith("armor:") ? s : `armor:${s}`) as ProficiencyRequirementCode;
}

function normalizeShieldSelection(raw: string): ProficiencyRequirementCode {
  const s = raw.trim().toLowerCase().replace(/\s+/g, "_");
  if (s === "buckler" || s === "bucklers" || s === "shield:buckler") return "shield:buckler";
  if (s === "light" || s === "light_shield" || s === "shield:light") return "shield:light";
  if (s === "heavy" || s === "heavy_shield" || s === "shield:heavy") return "shield:heavy";
  if (s === "tower" || s === "tower_shield" || s === "shield:tower") return "shield:tower";
  if (s === "standard" || s === "shield" || s === "shield:standard") return "shield:standard";
  if (s === "selected" || s === "shield:selected") return "shield:selected";
  return (s.startsWith("shield:") ? s : `shield:${s}`) as ProficiencyRequirementCode;
}

/** Core PF1e Fighter Weapon Training group members for EitR 2021 group proficiency checks (CRB p. 56). */
const FIGHTER_WEAPON_GROUP_MEMBERS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  axes: ["battleaxe", "greataxe", "handaxe", "heavy_pick", "light_pick", "throwing_axe"],
  blades_heavy: ["bastard_sword", "elven_curve_blade", "falchion", "greatsword", "longsword", "nodachi", "scimitar", "scythe"],
  blades_light: ["dagger", "kukri", "rapier", "short_sword", "shortsword", "sickle", "starknife"],
  bows: ["composite_longbow", "composite_shortbow", "longbow", "shortbow"],
  close: ["gauntlet", "heavy_shield", "light_shield", "punching_dagger", "sap", "spiked_armor", "armor_spikes", "spiked_gauntlet", "light_spiked_shield", "heavy_spiked_shield", "unarmed_strike"],
  crossbows: ["hand_crossbow", "heavy_crossbow", "light_crossbow"],
  double: ["quarterstaff"],
  firearms: ["firearm", "firearms", "musket", "pistol", "blunderbuss", "double_barreled_musket", "double_barreled_pistol", "pepperbox", "rifle", "shotgun", "coat_pistol", "dragoon_musket", "dragoon_pistol", "culverin"],
  flails: ["flail", "heavy_flail", "morningstar", "nunchaku", "whip"],
  hammers: ["club", "earth_breaker", "greatclub", "hammer", "heavy_mace", "light_hammer", "light_mace", "warhammer"],
  monk: ["kama", "nunchaku", "quarterstaff", "sai", "shuriken", "siangham", "temple_sword", "unarmed_strike"],
  natural: ["unarmed_strike"],
  polearms: ["glaive", "guisarme", "halberd", "ranseur"],
  spears: ["javelin", "lance", "longspear", "shortspear", "spear", "trident"],
  thrown: ["blowgun", "club", "dagger", "dart", "javelin", "light_hammer", "shortspear", "shuriken", "sling", "spear", "starknife", "throwing_axe", "trident"],
});

function normalizeWeaponGroupSlug(raw: string): string {
  const slug = normalizeWeaponSlug(raw);
  if (slug === "heavy_blades") return "blades_heavy";
  if (slug === "light_blades") return "blades_light";
  return slug;
}

function hasAnyWeaponProficiency(
  state: ActorPrerequisiteState,
  profs: ReadonlySet<ProficiencyRequirementCode>,
  ownedFeats: ReadonlySet<string>,
): boolean {
  if (profs.has("simple_weapons") || profs.has("martial_weapons")) {
    return true;
  }
  for (const p of profs) {
    if (
      p.startsWith("weapon:") &&
      p !== "weapon:selected" &&
      p !== "weapon:weapon_from_selected_weapon_group"
    ) {
      return true;
    }
  }
  for (const [rawCls, lvl] of Object.entries(state.classLevels)) {
    if (lvl > 0 && CLASS_SPECIFIC_WEAPON_PROFS[normalizeClassTag(rawCls)]?.length) {
      return true;
    }
  }
  for (const fid of ownedFeats) {
    if (
      fid.startsWith("feat:simple_weapon_proficiency") ||
      fid.startsWith("feat:martial_weapon_proficiency") ||
      fid.startsWith("feat:exotic_weapon_proficiency") ||
      fid.startsWith("feat:weapon_proficiency")
    ) {
      return true;
    }
  }
  return false;
}

function hasWeaponGroupProficiency(
  rawGroupSlug: string,
  state: ActorPrerequisiteState,
  profs: ReadonlySet<ProficiencyRequirementCode>,
  ownedFeats: ReadonlySet<string>,
): boolean {
  const groupSlug = normalizeWeaponGroupSlug(rawGroupSlug);
  const members = FIGHTER_WEAPON_GROUP_MEMBERS[groupSlug];
  if (!members) return false;
  if (profs.has(`weapon:${groupSlug}` as ProficiencyRequirementCode)) {
    return true;
  }
  const { selectedWeapon: _omit, ...restState } = state;
  return members.some((weaponSlug) =>
    hasSpecificWeaponProficiency(weaponSlug, restState, profs, ownedFeats),
  );
}

function hasSpecificWeaponProficiency(
  rawSlug: string,
  state: ActorPrerequisiteState,
  profs: ReadonlySet<ProficiencyRequirementCode>,
  ownedFeats: ReadonlySet<string>,
): boolean {
  const slug = normalizeWeaponSlug(rawSlug);
  if (!slug || slug === "selected") return false;
  // CRB p. 142: All characters are proficient with unarmed strikes.
  if (slug === "unarmed_strike" || slug === "unarmed") {
    return true;
  }
  if (profs.has(`weapon:${slug}` as ProficiencyRequirementCode) || profs.has("weapon:all" as ProficiencyRequirementCode)) {
    return true;
  }

  // Handle simple pluralization / alias (e.g. firearm <-> firearms, short_sword <-> shortsword)
  const candidates = new Set<string>([slug]);
  if (slug.endsWith("s") && slug.length > 3) candidates.add(slug.slice(0, -1));
  else candidates.add(`${slug}s`);
  if (slug === "short_sword") candidates.add("shortsword");
  if (slug === "shortsword") candidates.add("short_sword");

  for (const c of candidates) {
    if (profs.has(`weapon:${c}` as ProficiencyRequirementCode)) return true;
    if (ownedFeats.has(`feat:exotic_weapon_proficiency_${c}`)) return true;
    if (ownedFeats.has(`feat:martial_weapon_proficiency_${c}`)) return true;
    if (ownedFeats.has(`feat:simple_weapon_proficiency_${c}`)) return true;
    if (ownedFeats.has(`feat:weapon_proficiency_${c}`)) return true;
  }

  // Generic crossbow prerequisite (e.g. Rapid Reload): satisfied by simple weapons or any crossbow prof/feat
  if (slug === "crossbow") {
    if (profs.has("simple_weapons") || profs.has("weapon:simple")) return true;
    for (const p of profs) {
      if (p.startsWith("weapon:") && p.includes("crossbow")) return true;
    }
    for (const fid of ownedFeats) {
      if (fid.includes("proficiency") && fid.includes("crossbow")) return true;
    }
    for (const [rawCls, lvl] of Object.entries(state.classLevels)) {
      if (lvl <= 0) continue;
      const list = CLASS_SPECIFIC_WEAPON_PROFS[normalizeClassTag(rawCls)];
      if (list && list.some((w) => w.includes("crossbow"))) return true;
    }
    return false;
  }

  // Specific firearm weapons (e.g. musket, pistol): satisfied by firearm proficiency (gunslinger or EWP firearms)
  if (slug !== "firearm" && slug !== "firearms" && FIREARM_WEAPONS_SET.has(slug)) {
    if (hasSpecificWeaponProficiency("firearm", state, profs, ownedFeats)) {
      return true;
    }
  }

  if (slug === "deity_favored") {
    for (const [rawCls, lvl] of Object.entries(state.classLevels)) {
      if (lvl > 0 && DEITY_FAVORED_WEAPON_CLASSES.has(normalizeClassTag(rawCls))) {
        return true;
      }
    }
    if (state.selectedWeapon) {
      const { selectedWeapon: _omit, ...restState } = state;
      return hasSpecificWeaponProficiency(state.selectedWeapon, restState, profs, ownedFeats);
    }
    return false;
  }

  for (const c of candidates) {
    if (SIMPLE_WEAPONS_SET.has(c) && (profs.has("simple_weapons") || profs.has("weapon:simple"))) {
      return true;
    }
    if (MARTIAL_WEAPONS_SET.has(c) && (profs.has("martial_weapons") || profs.has("weapon:martial"))) {
      return true;
    }
  }

  for (const [rawCls, lvl] of Object.entries(state.classLevels)) {
    if (lvl <= 0) continue;
    const cls = normalizeClassTag(rawCls);
    const list = CLASS_SPECIFIC_WEAPON_PROFS[cls];
    if (list && list.some((w) => candidates.has(w))) {
      return true;
    }
  }

  return false;
}

export function hasCanonicalProficiency(
  requested: ProficiencyRequirementCode,
  state: ActorPrerequisiteState,
  profs: ReadonlySet<ProficiencyRequirementCode>,
  ownedFeats: ReadonlySet<string>,
): boolean {
  if (profs.has(requested)) return true;

  switch (requested) {
    case "armor:light":
      return profs.has("light_armor");
    case "armor:medium":
      return profs.has("medium_armor");
    case "armor:heavy":
      return profs.has("heavy_armor");
    case "armor:selected":
      if (state.selectedArmor) {
        const target = normalizeArmorSelection(state.selectedArmor);
        if (target === "armor:selected") return false;
        const { selectedArmor: _omit, ...restState } = state;
        return hasCanonicalProficiency(target, restState, profs, ownedFeats);
      }
      return profs.has("light_armor") || profs.has("medium_armor") || profs.has("heavy_armor");
    case "shield:standard":
    case "shield:light":
    case "shield:heavy":
      return profs.has("shield") || profs.has(requested);
    case "shield:tower":
      return profs.has("tower_shield");
    case "shield:buckler":
      return profs.has("buckler") || profs.has("shield");
    case "shield:selected":
      if (state.selectedShield) {
        const target = normalizeShieldSelection(state.selectedShield);
        if (target === "shield:selected") return false;
        const { selectedShield: _omit, ...restState } = state;
        return hasCanonicalProficiency(target, restState, profs, ownedFeats);
      }
      return profs.has("shield") || profs.has("tower_shield") || profs.has("buckler");
    case "weapon:simple":
      return profs.has("simple_weapons");
    case "weapon:martial":
      return profs.has("martial_weapons");
    case "weapon:selected": {
      if (state.selectedWeapon) {
        const slug = normalizeWeaponSlug(state.selectedWeapon);
        if (!slug || slug === "selected") return false;
        const groupSlug = normalizeWeaponGroupSlug(slug);
        if (state.rulesetVariant === "eitr_2021" && FIGHTER_WEAPON_GROUP_MEMBERS[groupSlug]) {
          return hasWeaponGroupProficiency(groupSlug, state, profs, ownedFeats);
        }
        const { selectedWeapon: _omit, ...restState } = state;
        return hasSpecificWeaponProficiency(state.selectedWeapon, restState, profs, ownedFeats);
      }
      return hasAnyWeaponProficiency(state, profs, ownedFeats);
    }
    case "weapon:weapon_from_selected_weapon_group": {
      if (state.selectedWeapon) {
        const slug = normalizeWeaponSlug(state.selectedWeapon);
        if (!slug || slug === "selected") return false;
        const groupSlug = normalizeWeaponGroupSlug(slug);
        if (FIGHTER_WEAPON_GROUP_MEMBERS[groupSlug]) {
          return hasWeaponGroupProficiency(groupSlug, state, profs, ownedFeats);
        }
        const { selectedWeapon: _omit, ...restState } = state;
        return hasSpecificWeaponProficiency(state.selectedWeapon, restState, profs, ownedFeats);
      }
      return hasAnyWeaponProficiency(state, profs, ownedFeats);
    }
    default:
      break;
  }

  if (requested.startsWith("weapon:weapon_from_selected_group_")) {
    const groupSlug = requested.slice("weapon:weapon_from_selected_group_".length);
    return hasWeaponGroupProficiency(groupSlug, state, profs, ownedFeats);
  }

  if (requested.startsWith("weapon:")) {
    return hasSpecificWeaponProficiency(requested.slice("weapon:".length), state, profs, ownedFeats);
  }
  return false;
}

const HEAVY_ARMOR_CLASSES: ReadonlySet<string> = new Set([
  "fighter",
  "paladin",
  "antipaladin",
  "cavalier",
  "samurai",
  "warpriest",
  "hellknight",
  "stalwart_defender",
]);

const MEDIUM_ARMOR_CLASSES: ReadonlySet<string> = new Set([
  ...HEAVY_ARMOR_CLASSES,
  "barbarian",
  "unchained_barbarian",
  "cleric",
  "druid",
  "hunter",
  "inquisitor",
  "oracle",
  "ranger",
  "shaman",
  "skald",
  "slayer",
  "bloodrager",
  "medium",
  "occultist",
  "shifter",
]);

const LIGHT_ARMOR_CLASSES: ReadonlySet<string> = new Set([
  ...MEDIUM_ARMOR_CLASSES,
  "alchemist",
  "bard",
  "brawler",
  "gunslinger",
  "investigator",
  "kineticist",
  "magus",
  "mesmerist",
  "ninja",
  "rogue",
  "unchained_rogue",
  "spiritualist",
  "summoner",
  "unchained_summoner",
  "swashbuckler",
  "vigilante",
  "duelist",
  "shadowdancer",
  "assassin",
]);

const TOWER_SHIELD_CLASSES: ReadonlySet<string> = new Set([
  "fighter",
  "hellknight",
  "stalwart_defender",
]);

const SHIELD_CLASSES: ReadonlySet<string> = new Set([
  ...TOWER_SHIELD_CLASSES,
  "paladin",
  "antipaladin",
  "barbarian",
  "unchained_barbarian",
  "bard",
  "bloodrager",
  "brawler",
  "cavalier",
  "samurai",
  "cleric",
  "druid",
  "hunter",
  "inquisitor",
  "oracle",
  "ranger",
  "shaman",
  "skald",
  "slayer",
  "warpriest",
  "vigilante",
  "occultist",
  "shifter",
]);

const MARTIAL_ALL_CLASSES: ReadonlySet<string> = new Set([
  "fighter",
  "barbarian",
  "unchained_barbarian",
  "paladin",
  "antipaladin",
  "ranger",
  "cavalier",
  "samurai",
  "gunslinger",
  "swashbuckler",
  "slayer",
  "bloodrager",
  "magus",
  "hunter",
  "skald",
  "warpriest",
  "hellknight",
  "duelist",
  "stalwart_defender",
]);

const SIMPLE_WEAPON_CLASSES: ReadonlySet<string> = new Set([
  ...MARTIAL_ALL_CLASSES,
  "alchemist",
  "arcanist",
  "assassin",
  "bard",
  "brawler",
  "cleric",
  "inquisitor",
  "investigator",
  "kineticist",
  "medium",
  "mesmerist",
  "ninja",
  "occultist",
  "oracle",
  "psychic",
  "rogue",
  "shaman",
  "shifter",
  "sorcerer",
  "spiritualist",
  "summoner",
  "unchained_rogue",
  "unchained_summoner",
  "vigilante",
  "witch",
]);

/** Official Unchained-to-base class equivalences (PF1e Unchained p. 8). */
const UNCHAINED_CLASS_EQUIVALENCES: Readonly<Record<string, string>> = Object.freeze({
  unchained_barbarian: "barbarian",
  unchained_monk: "monk",
  unchained_rogue: "rogue",
  unchained_summoner: "summoner",
});

const BASE_TO_UNCHAINED_CLASS: Readonly<Record<string, string>> = Object.freeze({
  barbarian: "unchained_barbarian",
  monk: "unchained_monk",
  rogue: "unchained_rogue",
  summoner: "unchained_summoner",
});

/** Additional alternate-class equivalences for feat prerequisites (UC p. 13: Ninja -> Rogue). */
const PREREQ_CLASS_EQUIVALENCES: Readonly<Record<string, string>> = Object.freeze({
  ...UNCHAINED_CLASS_EQUIVALENCES,
  ninja: "rogue",
});

/**
 * Normalizes a feat name or ID into canonical `"feat:<snake_case>"` format.
 */
export function normalizeFeatId(raw: string): string {
  const lower = raw.trim().toLowerCase();
  const stripped = lower.startsWith("feat:") ? lower.slice(5) : lower;
  const snake = stripped
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  // Normalize PF1e "Armor Proficiency, Light" -> "light_armor_proficiency"
  if (snake === "armor_proficiency_light") return "feat:light_armor_proficiency";
  if (snake === "armor_proficiency_medium") return "feat:medium_armor_proficiency";
  if (snake === "armor_proficiency_heavy") return "feat:heavy_armor_proficiency";
  return `feat:${snake}`;
}

/**
 * Normalizes a feature tag (preserving namespaced `class_feature:druid:wild_shape` or simple `wild_shape`).
 */
export function normalizeFeatureTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

/**
 * Returns true iff `featId` is one of the 19 removed 1PP feats under EitR 2021.
 */
export function isEitrRemovedFeat(featId: string): boolean {
  return EITR_REMOVED_SET.has(normalizeFeatId(featId));
}

/**
 * Returns true iff `featId` is universally granted without a feat slot under EitR 2021 at `bab`.
 * Mirrors formal/PF1e/ElephantInTheRoom.lean `eitrUniversalPrereqsSatisfied`.
 */
export function isEitrUniversalPrereqSatisfied(bab: number, featId: string): boolean {
  const norm = normalizeFeatId(featId);
  if (norm === "feat:weapon_finesse") {
    return true;
  }
  if (
    norm === "feat:power_attack" ||
    norm === "feat:deadly_aim" ||
    norm === "feat:combat_expertise"
  ) {
    return bab >= 1;
  }
  return false;
}

/**
 * EitR 2021 Greater Two-Weapon Fighting off-hand attack scaling (ElephantInTheRoom.lean).
 */
export function getEitrGtwfOffhandAttacks(
  bab: number,
  hasTwf: boolean,
  hasGtwf: boolean,
): number {
  if (!hasTwf) return 0;
  if (hasGtwf && bab >= 11) return 3;
  if (hasGtwf && bab >= 6) return 2;
  return 1;
}

/**
 * Vital Strike action legality under Paizo 1PP vs optional EitR 2021 Savage Charge.
 * Mirrors formal/PF1e/ElephantInTheRoom.lean `eitrVitalStrikeLegal`.
 */
export function isVitalStrikeLegal(
  rulesetVariant: RulesetVariant,
  hasSavageCharge: boolean,
  action: "standardAttack" | "charge" | "springAttack" | "fullAttack" | "attackOfOpportunity",
): boolean {
  if (action === "standardAttack") return true;
  if (action === "charge" || action === "springAttack") {
    return rulesetVariant === "eitr_2021" && hasSavageCharge;
  }
  return false;
}

/**
 * Parses PF1e alignment prerequisite strings into the exact set of legal alignments.
 * Mirrors pf1_sys/z3_legality_prover.py `parse_alignment_req`.
 */
const ALIGN_ATOMIC_TOKENS: readonly (readonly [string, readonly PF1Alignment[]])[] = Object.freeze([
  ["lawful good", ["LG"]],
  ["neutral good", ["NG"]],
  ["chaotic good", ["CG"]],
  ["lawful neutral", ["LN"]],
  ["true neutral", ["N"]],
  ["chaotic neutral", ["CN"]],
  ["lawful evil", ["LE"]],
  ["neutral evil", ["NE"]],
  ["chaotic evil", ["CE"]],
  ["any non-neutral", ["LG", "CG", "LE", "CE"]],
  ["any nonneutral", ["LG", "CG", "LE", "CE"]],
  ["non-neutral", ["LG", "CG", "LE", "CE"]],
  ["nonneutral", ["LG", "CG", "LE", "CE"]],
  ["any non-lawful", ["NG", "CG", "N", "CN", "NE", "CE"]],
  ["any nonlawful", ["NG", "CG", "N", "CN", "NE", "CE"]],
  ["non-lawful", ["NG", "CG", "N", "CN", "NE", "CE"]],
  ["nonlawful", ["NG", "CG", "N", "CN", "NE", "CE"]],
  ["any non-chaotic", ["LG", "NG", "LN", "N", "LE", "NE"]],
  ["any nonchaotic", ["LG", "NG", "LN", "N", "LE", "NE"]],
  ["non-chaotic", ["LG", "NG", "LN", "N", "LE", "NE"]],
  ["nonchaotic", ["LG", "NG", "LN", "N", "LE", "NE"]],
  ["any non-good", ["LN", "N", "CN", "LE", "NE", "CE"]],
  ["any nongood", ["LN", "N", "CN", "LE", "NE", "CE"]],
  ["non-good", ["LN", "N", "CN", "LE", "NE", "CE"]],
  ["nongood", ["LN", "N", "CN", "LE", "NE", "CE"]],
  ["any non-evil", ["LG", "NG", "CG", "LN", "N", "CN"]],
  ["any nonevil", ["LG", "NG", "CG", "LN", "N", "CN"]],
  ["non-evil", ["LG", "NG", "CG", "LN", "N", "CN"]],
  ["nonevil", ["LG", "NG", "CG", "LN", "N", "CN"]],
  ["any lawful", ["LG", "LN", "LE"]],
  ["any chaotic", ["CG", "CN", "CE"]],
  ["any good", ["LG", "NG", "CG"]],
  ["any evil", ["LE", "NE", "CE"]],
  ["any_evil", ["LE", "NE", "CE"]],
  ["any neutral", ["NG", "LN", "N", "CN", "NE"]],
  ["lawful", ["LG", "LN", "LE"]],
  ["chaotic", ["CG", "CN", "CE"]],
  ["good", ["LG", "NG", "CG"]],
  ["evil", ["LE", "NE", "CE"]],
  ["neutral", ["NG", "LN", "N", "CN", "NE"]],
  ["lg", ["LG"]],
  ["ng", ["NG"]],
  ["cg", ["CG"]],
  ["ln", ["LN"]],
  ["tn", ["N"]],
  ["cn", ["CN"]],
  ["le", ["LE"]],
  ["ne", ["NE"]],
  ["ce", ["CE"]],
  ["n", ["N"]],
]);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseSingleAlignmentTerm(term: string, inOrList: boolean): Set<PF1Alignment> | null {
  const cleaned = term
    .trim()
    .toLowerCase()
    .replace(/\b(?:alignment|only|must|be|have|an|a|the)\b/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.,;:\s]+|[.,;:\s]+$/g, "");
  if (!cleaned) return null;
  if (cleaned === "any" || cleaned === "none" || cleaned === "no restriction") {
    return new Set(PF1_ALIGNMENTS);
  }
  if (inOrList && cleaned === "neutral") {
    return new Set<PF1Alignment>(["N"]);
  }

  const matchedSets: Set<PF1Alignment>[] = [];
  let masked = cleaned;
  for (const [tok, aset] of ALIGN_ATOMIC_TOKENS) {
    const pat = new RegExp(`(?<![a-z0-9_])${escapeRegExp(tok)}(?![a-z0-9_])`, "g");
    if (pat.test(masked)) {
      matchedSets.push(new Set(aset));
      masked = masked.replace(pat, " ");
    }
  }
  if (matchedSets.length === 0) return null;
  const leftover = masked.replace(/[^a-z0-9]+/g, "").trim();
  if (leftover.length > 0) return null;

  const acc = new Set<PF1Alignment>(PF1_ALIGNMENTS);
  for (const ms of matchedSets) {
    for (const a of [...acc]) {
      if (!ms.has(a)) acc.delete(a);
    }
  }
  return acc;
}

export function parseAlignmentRequirement(raw: string | undefined | null): Set<PF1Alignment> {
  if (raw === undefined || raw === null) {
    return new Set(PF1_ALIGNMENTS);
  }
  const trimmed = raw.trim().toLowerCase();
  if (
    !trimmed ||
    trimmed === "none" ||
    trimmed === "any" ||
    trimmed === "no restriction" ||
    trimmed === "any alignment" ||
    trimmed.startsWith("any (")
  ) {
    return new Set(PF1_ALIGNMENTS);
  }

  const stripped = trimmed
    .replace(/\balignment\b.*$/, "")
    .replace(/\s+/g, " ")
    .replace(/^[.,;:\s]+|[.,;:\s]+$/g, "");
  if (
    !stripped ||
    stripped === "none" ||
    stripped === "any" ||
    stripped === "no restriction" ||
    stripped.startsWith("any (")
  ) {
    return new Set(PF1_ALIGNMENTS);
  }

  const hasOr = /\bor\b/.test(stripped);
  let orBranches: string[];
  if (hasOr) {
    const rawOrParts = stripped
      .split(/(?:,\s*|\s+)or\s+/)
      .map((p) => p.replace(/^[\s,;]+|[\s,;]+$/g, ""))
      .filter((p) => p.length > 0);
    orBranches = [];
    for (const part of rawOrParts) {
      if (part.includes(",") && !/\bnon-?/.test(part)) {
        for (const sub of part.split(",")) {
          const s = sub.trim();
          if (s.length > 0) orBranches.push(s);
        }
      } else {
        orBranches.push(part);
      }
    }
  } else {
    orBranches = [stripped];
  }

  const unionAllowed = new Set<PF1Alignment>();
  let anyParsed = false;

  for (const branch of orBranches) {
    const conjParts = branch
      .split(/\s*,\s*|\s+and\s+/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    if (conjParts.length === 0) continue;

    let branchSet: Set<PF1Alignment> | null = null;
    let branchOk = true;
    for (const cp of conjParts) {
      const parsed = parseSingleAlignmentTerm(cp, hasOr && orBranches.length > 1);
      if (parsed === null) {
        branchOk = false;
        break;
      }
      if (branchSet === null) {
        branchSet = parsed;
      } else {
        for (const a of [...branchSet]) {
          if (!parsed.has(a)) branchSet.delete(a);
        }
      }
    }
    if (branchOk && branchSet !== null) {
      anyParsed = true;
      for (const a of branchSet) unionAllowed.add(a);
    }
  }

  // Fail closed on unparsed alignment clauses
  return anyParsed ? unionAllowed : new Set<PF1Alignment>();
}

export interface BaseClassFeatureUnlock {
  readonly classTag: string;
  readonly featureTag: string;
  readonly unlockLevel: number;
}

const u = (classTag: string, slug: string, unlockLevel: number): BaseClassFeatureUnlock =>
  Object.freeze({
    classTag,
    featureTag: `class_feature:${classTag}:${slug}`,
    unlockLevel,
  });

/**
 * Canonical PF1e base/hybrid/unchained/occult class feature unlock table.
 * Pure TypeScript source of truth shared by PrerequisiteDAG, Character Builder,
 * and headless statblock replay.
 *
 * Official RAW equivalences preserved:
 * - `bloodrager` grants `rage` (L1) alongside `bloodrage` (L1) per ACG p. 17.
 * - `oracle` does NOT unconditionally grant `channel_energy` (requires Life mystery revelation).
 * - `wizard` does NOT unconditionally grant `familiar` (Arcane Bond may be a bonded object).
 *
 * Provenance: original_book_verified: false.
 */
export const BASE_CLASS_FEATURE_UNLOCKS: Readonly<Record<string, readonly BaseClassFeatureUnlock[]>> =
  Object.freeze({
    barbarian: Object.freeze([
      u("barbarian", "fast_movement", 1),
      u("barbarian", "rage", 1),
      u("barbarian", "rage_powers", 2),
      u("barbarian", "uncanny_dodge", 2),
      u("barbarian", "trap_sense", 3),
      u("barbarian", "improved_uncanny_dodge", 5),
      u("barbarian", "damage_reduction", 7),
    ]),
    unchained_barbarian: Object.freeze([
      u("unchained_barbarian", "fast_movement", 1),
      u("unchained_barbarian", "rage", 1),
      u("unchained_barbarian", "rage_powers", 2),
      u("unchained_barbarian", "uncanny_dodge", 2),
      u("unchained_barbarian", "danger_sense", 3),
      u("unchained_barbarian", "trap_sense", 3),
      u("unchained_barbarian", "improved_uncanny_dodge", 5),
      u("unchained_barbarian", "damage_reduction", 7),
    ]),
    bard: Object.freeze([
      u("bard", "bardic_knowledge", 1),
      u("bard", "bardic_performance", 1),
      u("bard", "countersong", 1),
      u("bard", "distraction", 1),
      u("bard", "fascinate", 1),
      u("bard", "inspire_courage", 1),
      u("bard", "versatile_performance", 2),
      u("bard", "well_versed", 2),
      u("bard", "inspire_competence", 3),
      u("bard", "lore_master", 5),
      u("bard", "jack_of_all_trades", 10),
    ]),
    cleric: Object.freeze([
      u("cleric", "aura", 1),
      u("cleric", "channel_energy", 1),
      u("cleric", "domains", 1),
      u("cleric", "orisons", 1),
      u("cleric", "spontaneous_casting", 1),
    ]),
    druid: Object.freeze([
      u("druid", "nature_bond", 1),
      u("druid", "animal_companion", 1),
      u("druid", "nature_sense", 1),
      u("druid", "wild_empathy", 1),
      u("druid", "woodland_stride", 2),
      u("druid", "trackless_step", 3),
      u("druid", "resist_natures_lure", 4),
      u("druid", "wild_shape", 4),
      u("druid", "venom_immunity", 9),
      u("druid", "a_thousand_faces", 13),
      u("druid", "timeless_body", 15),
    ]),
    fighter: Object.freeze([
      u("fighter", "bonus_feats", 1),
      u("fighter", "bravery", 2),
      u("fighter", "armor_training", 3),
      u("fighter", "weapon_training", 5),
      u("fighter", "armor_mastery", 19),
      u("fighter", "weapon_mastery", 20),
    ]),
    monk: Object.freeze([
      u("monk", "flurry_of_blows", 1),
      u("monk", "stunning_fist", 1),
      u("monk", "unarmed_strike", 1),
      u("monk", "evasion", 2),
      u("monk", "fast_movement", 3),
      u("monk", "maneuver_training", 3),
      u("monk", "still_mind", 3),
      u("monk", "ki_pool", 4),
      u("monk", "slow_fall", 4),
      u("monk", "high_jump", 5),
      u("monk", "purity_of_body", 5),
      u("monk", "wholeness_of_body", 7),
      u("monk", "improved_evasion", 9),
      u("monk", "diamond_body", 11),
      u("monk", "abundant_step", 12),
      u("monk", "diamond_soul", 13),
      u("monk", "quivering_palm", 15),
    ]),
    unchained_monk: Object.freeze([
      u("unchained_monk", "flurry_of_blows", 1),
      u("unchained_monk", "stunning_fist", 1),
      u("unchained_monk", "unarmed_strike", 1),
      u("unchained_monk", "evasion", 2),
      u("unchained_monk", "fast_movement", 3),
      u("unchained_monk", "ki_pool", 3),
      u("unchained_monk", "ki_strike", 3),
      u("unchained_monk", "slow_fall", 4),
      u("unchained_monk", "still_mind", 4),
      u("unchained_monk", "purity_of_body", 5),
      u("unchained_monk", "style_strike", 5),
      u("unchained_monk", "abundant_step", 8),
      u("unchained_monk", "improved_evasion", 9),
      u("unchained_monk", "quivering_palm", 16),
    ]),
    paladin: Object.freeze([
      u("paladin", "aura_of_good", 1),
      u("paladin", "aura", 1),
      u("paladin", "detect_evil", 1),
      u("paladin", "smite_evil", 1),
      u("paladin", "divine_grace", 2),
      u("paladin", "lay_on_hands", 2),
      u("paladin", "aura_of_courage", 3),
      u("paladin", "divine_health", 3),
      u("paladin", "mercy", 3),
      u("paladin", "channel_energy", 4),
      u("paladin", "channel_positive_energy", 4),
      u("paladin", "divine_bond", 5),
      u("paladin", "aura_of_resolve", 8),
      u("paladin", "aura_of_justice", 11),
    ]),
    antipaladin: Object.freeze([
      u("antipaladin", "aura_of_evil", 1),
      u("antipaladin", "aura", 1),
      u("antipaladin", "detect_good", 1),
      u("antipaladin", "smite_good", 1),
      u("antipaladin", "touch_of_corruption", 2),
      u("antipaladin", "unholy_resilience", 2),
      u("antipaladin", "aura_of_cowardice", 3),
      u("antipaladin", "cruelty", 3),
      u("antipaladin", "plague_bringer", 3),
      u("antipaladin", "poison_use", 3),
      u("antipaladin", "channel_energy", 4),
      u("antipaladin", "channel_negative_energy", 4),
      u("antipaladin", "fiendish_boon", 5),
    ]),
    ranger: Object.freeze([
      u("ranger", "favored_enemy", 1),
      u("ranger", "track", 1),
      u("ranger", "wild_empathy", 1),
      u("ranger", "combat_style_feat", 2),
      u("ranger", "endurance", 3),
      u("ranger", "favored_terrain", 3),
      u("ranger", "animal_companion", 4),
      u("ranger", "hunters_bond", 4),
      u("ranger", "woodland_stride", 7),
      u("ranger", "swift_tracker", 8),
      u("ranger", "evasion", 9),
      u("ranger", "quarry", 11),
      u("ranger", "camouflage", 12),
      u("ranger", "improved_evasion", 16),
    ]),
    rogue: Object.freeze([
      u("rogue", "sneak_attack", 1),
      u("rogue", "trapfinding", 1),
      u("rogue", "evasion", 2),
      u("rogue", "rogue_talent", 2),
      u("rogue", "trap_sense", 3),
      u("rogue", "uncanny_dodge", 4),
      u("rogue", "improved_uncanny_dodge", 8),
      u("rogue", "advanced_talents", 10),
    ]),
    unchained_rogue: Object.freeze([
      u("unchained_rogue", "finesse_training", 1),
      u("unchained_rogue", "sneak_attack", 1),
      u("unchained_rogue", "trapfinding", 1),
      u("unchained_rogue", "evasion", 2),
      u("unchained_rogue", "rogue_talent", 2),
      u("unchained_rogue", "danger_sense", 3),
      u("unchained_rogue", "trap_sense", 3),
      u("unchained_rogue", "debilitating_injury", 4),
      u("unchained_rogue", "uncanny_dodge", 4),
      u("unchained_rogue", "rogues_edge", 5),
      u("unchained_rogue", "improved_uncanny_dodge", 8),
      u("unchained_rogue", "advanced_talents", 10),
    ]),
    sorcerer: Object.freeze([
      u("sorcerer", "bloodline", 1),
      u("sorcerer", "bloodline_power", 1),
      u("sorcerer", "eschew_materials", 1),
    ]),
    wizard: Object.freeze([
      u("wizard", "arcane_bond", 1),
      u("wizard", "arcane_school", 1),
      u("wizard", "scribe_scroll", 1),
    ]),
    alchemist: Object.freeze([
      u("alchemist", "alchemy", 1),
      u("alchemist", "bombs", 1),
      u("alchemist", "brew_potion", 1),
      u("alchemist", "mutagen", 1),
      u("alchemist", "throw_anything", 1),
      u("alchemist", "discovery", 2),
      u("alchemist", "poison_resistance", 2),
      u("alchemist", "poison_use", 2),
      u("alchemist", "swift_alchemy", 3),
      u("alchemist", "swift_poisoning", 6),
    ]),
    cavalier: Object.freeze([
      u("cavalier", "challenge", 1),
      u("cavalier", "mount", 1),
      u("cavalier", "order", 1),
      u("cavalier", "tactician", 1),
      u("cavalier", "cavaliers_charge", 3),
      u("cavalier", "expert_trainer", 4),
      u("cavalier", "banner", 5),
      u("cavalier", "demanding_challenge", 12),
    ]),
    samurai: Object.freeze([
      u("samurai", "challenge", 1),
      u("samurai", "mount", 1),
      u("samurai", "order", 1),
      u("samurai", "resolve", 1),
      u("samurai", "weapon_expertise", 3),
      u("samurai", "mounted_archer", 4),
      u("samurai", "banner", 5),
    ]),
    ninja: Object.freeze([
      u("ninja", "poison_use", 1),
      u("ninja", "sneak_attack", 1),
      u("ninja", "evasion", 2),
      u("ninja", "ki_pool", 2),
      u("ninja", "ninja_tricks", 2),
      u("ninja", "no_trace", 3),
      u("ninja", "uncanny_dodge", 4),
      u("ninja", "light_steps", 6),
      u("ninja", "improved_uncanny_dodge", 8),
      u("ninja", "master_tricks", 10),
    ]),
    shifter: Object.freeze([
      u("shifter", "shifter_aspect", 1),
      u("shifter", "shifter_claws", 1),
      u("shifter", "wild_empathy", 1),
      u("shifter", "defensive_instinct", 2),
      u("shifter", "track", 2),
      u("shifter", "woodland_stride", 3),
      u("shifter", "wild_shape", 4),
      u("shifter", "shifters_fury", 6),
      u("shifter", "chimeric_aspect", 9),
    ]),
    gunslinger: Object.freeze([
      u("gunslinger", "deeds", 1),
      u("gunslinger", "grit", 1),
      u("gunslinger", "gunsmith", 1),
      u("gunslinger", "nimble", 2),
      u("gunslinger", "bonus_feats", 4),
      u("gunslinger", "gun_training", 5),
    ]),
    inquisitor: Object.freeze([
      u("inquisitor", "domain", 1),
      u("inquisitor", "judgment", 1),
      u("inquisitor", "monster_lore", 1),
      u("inquisitor", "stern_gaze", 1),
      u("inquisitor", "cunning_initiative", 2),
      u("inquisitor", "detect_alignment", 2),
      u("inquisitor", "track", 2),
      u("inquisitor", "solo_tactics", 3),
      u("inquisitor", "teamwork_feat", 3),
      u("inquisitor", "bane", 5),
      u("inquisitor", "discern_lies", 5),
      u("inquisitor", "stalwart", 11),
      u("inquisitor", "greater_bane", 12),
    ]),
    magus: Object.freeze([
      u("magus", "arcane_pool", 1),
      u("magus", "spell_combat", 1),
      u("magus", "spellstrike", 2),
      u("magus", "magus_arcana", 3),
      u("magus", "spell_recall", 4),
      u("magus", "knowledge_pool", 7),
      u("magus", "medium_armor", 7),
      u("magus", "improved_spell_combat", 8),
      u("magus", "fighter_training", 10),
      u("magus", "improved_spell_recall", 11),
      u("magus", "heavy_armor", 13),
    ]),
    oracle: Object.freeze([
      u("oracle", "mystery", 1),
      u("oracle", "oracle_curse", 1),
      u("oracle", "revelation", 1),
    ]),
    summoner: Object.freeze([
      u("summoner", "eidolon", 1),
      u("summoner", "life_link", 1),
      u("summoner", "summon_monster", 1),
      u("summoner", "bond_senses", 2),
      u("summoner", "shield_ally", 4),
      u("summoner", "makers_call", 6),
      u("summoner", "transposition", 8),
      u("summoner", "aspect", 10),
      u("summoner", "greater_shield_ally", 12),
    ]),
    unchained_summoner: Object.freeze([
      u("unchained_summoner", "eidolon", 1),
      u("unchained_summoner", "life_link", 1),
      u("unchained_summoner", "summon_monster", 1),
      u("unchained_summoner", "bond_senses", 2),
      u("unchained_summoner", "shield_ally", 4),
      u("unchained_summoner", "makers_call", 6),
      u("unchained_summoner", "transposition", 8),
      u("unchained_summoner", "aspect", 10),
      u("unchained_summoner", "greater_shield_ally", 12),
    ]),
    witch: Object.freeze([
      u("witch", "familiar", 1),
      u("witch", "hex", 1),
      u("witch", "patron", 1),
      u("witch", "major_hex", 10),
    ]),
    arcanist: Object.freeze([
      u("arcanist", "arcane_reservoir", 1),
      u("arcanist", "arcanist_exploit", 1),
      u("arcanist", "consume_spells", 1),
      u("arcanist", "greater_exploits", 11),
    ]),
    bloodrager: Object.freeze([
      u("bloodrager", "bloodline", 1),
      u("bloodrager", "bloodrage", 1),
      u("bloodrager", "rage", 1),
      u("bloodrager", "fast_movement", 1),
      u("bloodrager", "uncanny_dodge", 2),
      u("bloodrager", "blood_sanctuary", 3),
      u("bloodrager", "blood_casting", 4),
      u("bloodrager", "improved_uncanny_dodge", 5),
      u("bloodrager", "damage_reduction", 7),
      u("bloodrager", "greater_bloodrage", 11),
    ]),
    brawler: Object.freeze([
      u("brawler", "brawlers_cunning", 1),
      u("brawler", "martial_flexibility", 1),
      u("brawler", "martial_training", 1),
      u("brawler", "unarmed_strike", 1),
      u("brawler", "brawlers_flurry", 2),
      u("brawler", "maneuver_training", 3),
      u("brawler", "ac_bonus", 4),
      u("brawler", "knockout", 4),
    ]),
    hunter: Object.freeze([
      u("hunter", "animal_companion", 1),
      u("hunter", "animal_focus", 1),
      u("hunter", "nature_training", 1),
      u("hunter", "wild_empathy", 1),
      u("hunter", "precise_companion", 2),
      u("hunter", "track", 2),
      u("hunter", "hunters_tactics", 3),
      u("hunter", "teamwork_feat", 3),
      u("hunter", "woodland_stride", 5),
      u("hunter", "second_animal_focus", 8),
      u("hunter", "raise_animal_companion", 10),
    ]),
    investigator: Object.freeze([
      u("investigator", "alchemy", 1),
      u("investigator", "inspiration", 1),
      u("investigator", "trapfinding", 1),
      u("investigator", "poison_lore", 2),
      u("investigator", "poison_resistance", 2),
      u("investigator", "poison_use", 2),
      u("investigator", "investigator_talent", 3),
      u("investigator", "keen_recollection", 3),
      u("investigator", "trap_sense", 3),
      u("investigator", "studied_combat", 4),
      u("investigator", "studied_strike", 4),
      u("investigator", "swift_alchemy", 4),
    ]),
    shaman: Object.freeze([
      u("shaman", "spirit", 1),
      u("shaman", "spirit_animal", 1),
      u("shaman", "hex", 2),
      u("shaman", "wandering_spirit", 4),
      u("shaman", "wandering_hex", 6),
    ]),
    skald: Object.freeze([
      u("skald", "bardic_knowledge", 1),
      u("skald", "raging_song", 1),
      u("skald", "scribe_scroll", 1),
      u("skald", "versatile_performance", 2),
      u("skald", "well_versed", 2),
      u("skald", "rage_powers", 3),
      u("skald", "uncanny_dodge", 4),
      u("skald", "spell_kenning", 5),
      u("skald", "improved_uncanny_dodge", 8),
      u("skald", "damage_reduction", 9),
    ]),
    slayer: Object.freeze([
      u("slayer", "studied_target", 1),
      u("slayer", "track", 1),
      u("slayer", "slayer_talent", 2),
      u("slayer", "sneak_attack", 3),
      u("slayer", "stalker", 7),
      u("slayer", "advanced_talents", 10),
      u("slayer", "evasion", 10),
      u("slayer", "swift_tracker", 11),
      u("slayer", "quarry", 14),
    ]),
    swashbuckler: Object.freeze([
      u("swashbuckler", "deeds", 1),
      u("swashbuckler", "panache", 1),
      u("swashbuckler", "swashbuckler_finesse", 1),
      u("swashbuckler", "charmed_life", 2),
      u("swashbuckler", "nimble", 3),
      u("swashbuckler", "swashbuckler_weapon_training", 5),
    ]),
    warpriest: Object.freeze([
      u("warpriest", "aura", 1),
      u("warpriest", "blessings", 1),
      u("warpriest", "focus_weapon", 1),
      u("warpriest", "sacred_weapon", 1),
      u("warpriest", "fervor", 2),
      u("warpriest", "channel_energy", 4),
      u("warpriest", "sacred_armor", 7),
    ]),
    kineticist: Object.freeze([
      u("kineticist", "burn", 1),
      u("kineticist", "elemental_focus", 1),
      u("kineticist", "gather_power", 1),
      u("kineticist", "infusion", 1),
      u("kineticist", "kinetic_blast", 1),
      u("kineticist", "wild_talent", 2),
      u("kineticist", "elemental_overflow", 3),
      u("kineticist", "infusion_specialization", 5),
      u("kineticist", "metakinesis", 5),
      u("kineticist", "internal_buffer", 6),
      u("kineticist", "composite_specialization", 7),
    ]),
    medium: Object.freeze([
      u("medium", "champion_spirit", 1),
      u("medium", "knacks", 1),
      u("medium", "seance", 1),
      u("medium", "spirit", 1),
      u("medium", "spirit_bonus", 1),
      u("medium", "spirit_power", 1),
      u("medium", "spirit_surge", 1),
      u("medium", "taboo", 1),
      u("medium", "haunt_channeler", 2),
      u("medium", "shared_seance", 2),
    ]),
    mesmerist: Object.freeze([
      u("mesmerist", "consummate_liar", 1),
      u("mesmerist", "hypnotic_stare", 1),
      u("mesmerist", "knacks", 1),
      u("mesmerist", "mesmerist_tricks", 1),
      u("mesmerist", "painful_stare", 1),
      u("mesmerist", "towering_ego", 2),
      u("mesmerist", "bold_stare", 3),
      u("mesmerist", "touch_treatment", 3),
      u("mesmerist", "manifold_tricks", 5),
    ]),
    occultist: Object.freeze([
      u("occultist", "focus_powers", 1),
      u("occultist", "implements", 1),
      u("occultist", "knacks", 1),
      u("occultist", "mental_focus", 1),
      u("occultist", "magic_item_skill", 2),
      u("occultist", "object_reading", 2),
      u("occultist", "shift_focus", 4),
      u("occultist", "aura_sight", 5),
    ]),
    psychic: Object.freeze([
      u("psychic", "knacks", 1),
      u("psychic", "phrenic_amplification", 1),
      u("psychic", "phrenic_pool", 1),
      u("psychic", "psychic_discipline", 1),
      u("psychic", "detect_thoughts", 2),
    ]),
    spiritualist: Object.freeze([
      u("spiritualist", "etheric_tether", 1),
      u("spiritualist", "knacks", 1),
      u("spiritualist", "phantom", 1),
      u("spiritualist", "shared_consciousness", 1),
      u("spiritualist", "bonded_senses", 2),
      u("spiritualist", "bonded_manifestation", 3),
      u("spiritualist", "spiritual_interference", 4),
      u("spiritualist", "detect_undead", 5),
    ]),
    vigilante: Object.freeze([
      u("vigilante", "dual_identity", 1),
      u("vigilante", "seamless_guise", 1),
      u("vigilante", "social_talent", 1),
      u("vigilante", "vigilante_specialization", 1),
      u("vigilante", "vigilante_talent", 2),
      u("vigilante", "unshakable", 3),
      u("vigilante", "startling_appearance", 5),
      u("vigilante", "frightening_appearance", 11),
    ]),
    // Core & iconic PF1e Prestige Class feature unlocks
    assassin: Object.freeze([
      u("assassin", "death_attack", 1),
      u("assassin", "poison_use", 1),
      u("assassin", "sneak_attack", 1),
      u("assassin", "uncanny_dodge", 2),
      u("assassin", "improved_uncanny_dodge", 5),
      u("assassin", "hide_in_plain_sight", 8),
    ]),
    arcane_trickster: Object.freeze([
      u("arcane_trickster", "ranged_legerdemain", 1),
      u("arcane_trickster", "sneak_attack", 2),
    ]),
    eldritch_knight: Object.freeze([
      u("eldritch_knight", "diverse_training", 1),
    ]),
    duelist: Object.freeze([
      u("duelist", "canny_defense", 1),
      u("duelist", "precise_strike", 1),
      u("duelist", "parry", 2),
    ]),
    shadowdancer: Object.freeze([
      u("shadowdancer", "hide_in_plain_sight", 1),
      u("shadowdancer", "evasion", 2),
      u("shadowdancer", "darkvision", 2),
      u("shadowdancer", "uncanny_dodge", 2),
      u("shadowdancer", "shadow_illusion", 3),
      u("shadowdancer", "summon_shadow", 3),
      u("shadowdancer", "shadow_jump", 4),
      u("shadowdancer", "improved_uncanny_dodge", 5),
      u("shadowdancer", "improved_evasion", 10),
    ]),
    dragon_disciple: Object.freeze([
      u("dragon_disciple", "blood_of_dragons", 1),
      u("dragon_disciple", "dragon_bite", 2),
      u("dragon_disciple", "breath_weapon", 3),
    ]),
    stalwart_defender: Object.freeze([
      u("stalwart_defender", "ac_bonus", 1),
      u("stalwart_defender", "defensive_stance", 1),
      u("stalwart_defender", "uncanny_dodge", 3),
      u("stalwart_defender", "improved_uncanny_dodge", 7),
    ]),
    hellknight: Object.freeze([
      u("hellknight", "aura_of_law", 1),
      u("hellknight", "detect_chaos", 1),
      u("hellknight", "smite_chaos", 1),
      u("hellknight", "armor_training", 2),
    ]),
    horizon_walker: Object.freeze([
      u("horizon_walker", "favored_terrain", 1),
    ]),
  });

/**
 * RAW cross-class feature equivalences & canonical singular/plural aliases
 * (synced with pf1_sys/z3_legality_prover.py GENERALIZED_CLASS_FEATURES).
 */
const CLASS_FEATURE_EQUIVALENCE_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  brawlers_flurry: ["flurry_of_blows"],
  // ACG p. 49: Skald Raging Song counts as Bardic Performance, NOT Barbarian Rage.
  raging_song: ["bardic_performance"],
  bloodrage: ["rage"],
  panache: ["grit"],
  grit: ["panache"],
  danger_sense: ["trap_sense"],
  mount: ["animal_companion"],
  spirit_animal: ["familiar"],
  witchs_familiar: ["familiar"],
  rogue_talent: ["rogue_talents"],
  rogue_talents: ["rogue_talent"],
  discovery: ["discoveries"],
  discoveries: ["discovery"],
  hex: ["hexes"],
  hexes: ["hex"],
  bomb: ["bombs"],
  bombs: ["bomb"],
  domain: ["domains"],
  domains: ["domain"],
  blessing: ["blessings"],
  blessings: ["blessing"],
  slayer_talent: ["slayer_talents"],
  slayer_talents: ["slayer_talent"],
  investigator_talent: ["investigator_talents"],
  investigator_talents: ["investigator_talent"],
  ninja_trick: ["ninja_tricks"],
  ninja_tricks: ["ninja_trick"],
  rage_power: ["rage_powers"],
  rage_powers: ["rage_power"],
  mesmerist_trick: ["mesmerist_tricks"],
  mesmerist_tricks: ["mesmerist_trick"],
  oracle_curse: ["oracles_curse"],
  oracles_curse: ["oracle_curse"],
  channel_positive_energy: ["channel_energy"],
  channel_negative_energy: ["channel_energy"],
});

export interface ClassFeatureBuildOptions {
  readonly druidNatureBondChoice?: "animal_companion" | "domain";
  readonly rangerHuntersBondChoice?: "animal_companion" | "companions";
}

/**
 * Merges caller-supplied base class feature unlocks with canonical `BASE_CLASS_FEATURE_UNLOCKS`
 * for every class present in `classLevels`. Caller entries take precedence on duplicate
 * `(classTag, shortFeatureName)` pairs so tests and custom overlays remain authoritative.
 * Gates optional Druid/Ranger `animal_companion` on bond choice flags (defaulting safely to
 * `"animal_companion"` when unspecified for backward compatibility).
 */
function mergeBaseClassFeatures(
  classLevels: Readonly<Record<string, number>>,
  callerFeatures: readonly BaseClassFeatureUnlock[] = [],
  options: ClassFeatureBuildOptions = {},
): BaseClassFeatureUnlock[] {
  const merged: BaseClassFeatureUnlock[] = [];
  const seen = new Set<string>();
  const keyOf = (f: BaseClassFeatureUnlock): string => {
    const cls = normalizeClassTag(f.classTag);
    const fn = normalizeFeatureTag(f.featureTag);
    const shortName = fn.includes(":") ? fn.split(":").pop()! : fn;
    return `${cls}|${shortName}`;
  };

  for (const cf of callerFeatures) {
    const key = keyOf(cf);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(cf);
    }
  }

  for (const [rawCls, lvl] of Object.entries(classLevels)) {
    if (!(lvl > 0)) continue;
    const normCls = normalizeClassTag(rawCls);
    const canonical = BASE_CLASS_FEATURE_UNLOCKS[normCls];
    if (!canonical) continue;
    for (const bf of canonical) {
      const bfShort = normalizeFeatureTag(bf.featureTag).split(":").pop()!;
      if (
        normCls === "druid" &&
        bfShort === "animal_companion" &&
        options.druidNatureBondChoice === "domain"
      ) {
        continue;
      }
      if (
        normCls === "ranger" &&
        bfShort === "animal_companion" &&
        options.rangerHuntersBondChoice === "companions"
      ) {
        continue;
      }
      const key = keyOf(bf);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(bf);
      }
    }
    if (normCls === "druid" && options.druidNatureBondChoice === "domain") {
      const domainUnlock = u("druid", "domains", 1);
      const key = keyOf(domainUnlock);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(domainUnlock);
      }
    }
  }

  return merged;
}

/**
 * Hydrates active class features from `classLevels` + `activeArchetypes` using canonical
 * `BASE_CLASS_FEATURE_UNLOCKS` and `resolveClassFeaturesWithArchetypes()`.
 */
export function computeClassFeaturesForBuild(
  classLevels: Readonly<Record<string, number>>,
  activeArchetypes: readonly ArchetypeReplaceRule[] = [],
  callerBaseFeatures: readonly BaseClassFeatureUnlock[] = [],
  options: ClassFeatureBuildOptions = {},
): ResolvedClassFeaturesResult {
  return resolveClassFeaturesWithArchetypes(
    classLevels,
    mergeBaseClassFeatures(classLevels, callerBaseFeatures, options),
    activeArchetypes,
  );
}

export interface ArchetypeConflict {
  readonly baseClassTag: string;
  readonly featureTag: string;
  readonly archetypeIds: readonly string[];
}

export interface ResolvedClassFeaturesResult {
  readonly activeFeatures: ReadonlySet<string>;
  readonly featureUnlockLevels: ReadonlyMap<string, number>;
  readonly replacedFeatures: ReadonlySet<string>;
  readonly delayedFeatures: ReadonlyMap<string, { readonly fromLevel: number; readonly toLevel: number }>;
  readonly conflicts: readonly ArchetypeConflict[];
}

function shortFeatureSlug(raw: string): string {
  const norm = normalizeFeatureTag(raw);
  const idx = norm.lastIndexOf(":");
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

/**
 * Resolves active class features after applying all active ArchetypeReplace rules,
 * propagating replacements, level delays (e.g., Cave Druid delaying Wild Shape L4 -> L6),
 * Unchained class bridging, orphan archetype checks, optionalSwaps, added features,
 * and detecting overlapping archetype conflicts (A_ARCH_01..03).
 */
export function resolveClassFeaturesWithArchetypes(
  classLevels: Readonly<Record<string, number>>,
  baseFeatures: readonly BaseClassFeatureUnlock[],
  archetypes: readonly ArchetypeReplaceRule[] = [],
): ResolvedClassFeaturesResult {
  const normLevels = new Map<string, number>();
  for (const [k, v] of Object.entries(classLevels)) {
    const ck = normalizeClassTag(k);
    normLevels.set(ck, (normLevels.get(ck) ?? 0) + v);
  }

  // Track which archetypes touch each (effectiveClass, shortFeatureSlug) to detect illegal stacking.
  const touches = new Map<string, { baseClassTag: string; featureTag: string; ids: string[] }>();
  const explicitConflicts: ArchetypeConflict[] = [];
  const fullReplacements = new Map<string, Set<string>>();
  const partialReplacements = new Map<string, Set<number>>();
  const delays = new Map<string, number>();
  const addedFeatures: Array<{ baseClassTag: string; featureTag: string; level: number }> = [];

  for (let i = 0; i < archetypes.length; i += 1) {
    const arch = archetypes[i];
    if (!arch || arch.ignored) continue;
    const baseCls = normalizeClassTag(arch.baseClassTag);
    const archId = arch.id ?? arch.sourceTag ?? arch.label ?? `archetype_${i}`;
    const unchainedCls = BASE_TO_UNCHAINED_CLASS[baseCls];
    const hasBase = (normLevels.get(baseCls) ?? 0) > 0;
    const hasUnchained = unchainedCls !== undefined && (normLevels.get(unchainedCls) ?? 0) > 0;

    // A_ARCH_03: Monk archetypes marked unchainedMonkCompatible === false cannot apply to Unchained Monk
    if (baseCls === "monk" && hasUnchained && !hasBase && arch.unchainedMonkCompatible === false) {
      explicitConflicts.push({
        baseClassTag: "unchained_monk",
        featureTag: "class_chassis:unchained_monk",
        archetypeIds: [archId],
      });
      continue;
    }

    // Resolve target class(es) owned by actor (bridging base archetype -> Unchained counterpart)
    const targetClasses: string[] = [];
    if (hasBase) targetClasses.push(baseCls);
    if (hasUnchained && unchainedCls) targetClasses.push(unchainedCls);

    // Flag orphan archetypes (0 levels in base class and its Unchained counterpart)
    if (targetClasses.length === 0) {
      explicitConflicts.push({
        baseClassTag: baseCls,
        featureTag: "__orphan_archetype__",
        archetypeIds: [archId],
      });
      continue;
    }

    for (const effCls of targetClasses) {
      const recordTouch = (rawFeatNorm: string) => {
        const slug = shortFeatureSlug(rawFeatNorm);
        const k = `${effCls}|${slug}`;
        const existing = touches.get(k);
        if (existing) {
          if (!existing.ids.includes(archId)) {
            existing.ids.push(archId);
          }
        } else {
          touches.set(k, { baseClassTag: effCls, featureTag: rawFeatNorm, ids: [archId] });
        }
      };

      for (const rep of arch.replaces) {
        const fNorm = normalizeFeatureTag(rep.featureTag);
        const fSlug = shortFeatureSlug(fNorm);
        recordTouch(fNorm);
        if (!rep.atLevels || rep.atLevels.length === 0) {
          let set = fullReplacements.get(effCls);
          if (!set) {
            set = new Set<string>();
            fullReplacements.set(effCls, set);
          }
          set.add(fNorm);
          set.add(fSlug);
        } else {
          const pk = `${effCls}|${fSlug}`;
          let lvlSet = partialReplacements.get(pk);
          if (!lvlSet) {
            lvlSet = new Set<number>();
            partialReplacements.set(pk, lvlSet);
          }
          for (const lv of rep.atLevels) {
            lvlSet.add(lv);
          }
        }
      }

      for (const swap of arch.optionalSwaps ?? []) {
        if (swap.chosen === false) continue;
        const fNorm = normalizeFeatureTag(swap.featureTag);
        const fSlug = shortFeatureSlug(fNorm);
        recordTouch(fNorm);
        if (!swap.atLevels || swap.atLevels.length === 0) {
          let set = fullReplacements.get(effCls);
          if (!set) {
            set = new Set<string>();
            fullReplacements.set(effCls, set);
          }
          set.add(fNorm);
          set.add(fSlug);
        } else {
          const pk = `${effCls}|${fSlug}`;
          let lvlSet = partialReplacements.get(pk);
          if (!lvlSet) {
            lvlSet = new Set<number>();
            partialReplacements.set(pk, lvlSet);
          }
          for (const lv of swap.atLevels) {
            lvlSet.add(lv);
          }
        }
        addedFeatures.push({
          baseClassTag: effCls,
          featureTag: normalizeFeatureTag(swap.replacementFeatureTag),
          level: swap.level ?? swap.atLevels?.[0] ?? 1,
        });
      }

      for (const alt of arch.alters) {
        const fNorm = normalizeFeatureTag(alt.featureTag);
        const fSlug = shortFeatureSlug(fNorm);
        recordTouch(fNorm);
        if (alt.delayToLevel !== undefined) {
          const dk = `${effCls}|${fSlug}`;
          const prev = delays.get(dk);
          delays.set(dk, prev === undefined ? alt.delayToLevel : Math.max(prev, alt.delayToLevel));
        }
      }

      for (const add of arch.adds) {
        addedFeatures.push({
          baseClassTag: effCls,
          featureTag: normalizeFeatureTag(add.featureTag),
          level: add.level,
        });
      }
    }
  }

  const conflicts: ArchetypeConflict[] = [...explicitConflicts];
  for (const touch of touches.values()) {
    if (touch.ids.length > 1) {
      conflicts.push({
        baseClassTag: touch.baseClassTag,
        featureTag: touch.featureTag,
        archetypeIds: touch.ids,
      });
    }
  }

  const activeFeatures = new Set<string>();
  const featureUnlockLevels = new Map<string, number>();
  const replacedFeatures = new Set<string>();
  const delayedFeatures = new Map<string, { readonly fromLevel: number; readonly toLevel: number }>();

  const registerActive = (fTag: string, unlockLevel: number) => {
    const addTag = (tag: string) => {
      activeFeatures.add(tag);
      const prev = featureUnlockLevels.get(tag);
      if (prev === undefined || unlockLevel < prev) {
        featureUnlockLevels.set(tag, unlockLevel);
      }
    };
    addTag(fTag);
    const shortName = shortFeatureSlug(fTag);
    addTag(shortName);
    const aliases = CLASS_FEATURE_EQUIVALENCE_ALIASES[shortName];
    if (aliases) {
      for (const alias of aliases) {
        addTag(alias);
      }
    }
  };

  for (const bf of baseFeatures) {
    const cls = normalizeClassTag(bf.classTag);
    const earnedLvl = normLevels.get(cls) ?? 0;
    if (earnedLvl <= 0) continue;

    const fNorm = normalizeFeatureTag(bf.featureTag);
    const shortName = shortFeatureSlug(fNorm);
    const classFullRepl = fullReplacements.get(cls);

    if (classFullRepl && (classFullRepl.has(fNorm) || classFullRepl.has(shortName))) {
      replacedFeatures.add(fNorm);
      continue;
    }

    const partialSet = partialReplacements.get(`${cls}|${shortName}`);
    if (partialSet && partialSet.has(bf.unlockLevel)) {
      replacedFeatures.add(fNorm);
      continue;
    }

    const delayedTo = delays.get(`${cls}|${shortName}`);
    const effUnlock = delayedTo !== undefined ? Math.max(bf.unlockLevel, delayedTo) : bf.unlockLevel;
    if (delayedTo !== undefined && effUnlock > bf.unlockLevel) {
      delayedFeatures.set(fNorm, { fromLevel: bf.unlockLevel, toLevel: effUnlock });
    }

    if (earnedLvl >= effUnlock) {
      registerActive(fNorm, effUnlock);
    }
  }

  for (const added of addedFeatures) {
    const earnedLvl = normLevels.get(added.baseClassTag) ?? 0;
    if (earnedLvl >= added.level) {
      registerActive(added.featureTag, added.level);
    }
  }

  return {
    activeFeatures,
    featureUnlockLevels,
    replacedFeatures,
    delayedFeatures,
    conflicts,
  };
}

/**
 * Computes auto-granted class proficiencies and auto-granted class feats
 * (Shield, Tower Shield, Light/Medium/Heavy Armor, Simple/Martial Weapons,
 * Weapon Finesse / EitR Deft Maneuvers for Unchained Rogue, IUS / EitR Unarmed Combatant
 * for Monk / Brawler, plus Ranger Endurance, Monk Stunning Fist, Wizard Scribe Scroll,
 * Sorcerer Eschew Materials, Alchemist Brew Potion / Throw Anything),
 * accounting for archetype proficiency removals (Kensai, Ecclesitheurge, Lore Warden).
 */
export function computeAutoGrantedProficienciesAndFeats(
  classLevels: Readonly<Record<string, number>>,
  archetypeIds: readonly string[] = [],
  rulesetVariant: RulesetVariant = "paizo_1pp",
): {
  readonly proficiencies: ReadonlySet<ProficiencyKind>;
  readonly autoFeats: ReadonlySet<string>;
} {
  const normArchs = new Set(archetypeIds.map((a) => a.trim().toLowerCase()));
  const isKensai = [...normArchs].some((a) => a.includes("kensai"));
  const isEcclesitheurge = [...normArchs].some((a) => a.includes("ecclesitheurge"));
  const isLoreWarden = [...normArchs].some((a) => a.includes("lore-warden") || a.includes("lore_warden"));

  const profs = new Set<ProficiencyKind>();
  const autoFeats = new Set<string>();

  for (const [rawCls, lvl] of Object.entries(classLevels)) {
    if (lvl <= 0) continue;
    const cls = normalizeClassTag(rawCls);

    if (SIMPLE_WEAPON_CLASSES.has(cls)) {
      profs.add("simple_weapons");
      autoFeats.add("feat:simple_weapon_proficiency");
    }
    if (MARTIAL_ALL_CLASSES.has(cls)) {
      profs.add("martial_weapons");
      autoFeats.add("feat:martial_weapon_proficiency");
    }

    const armorBlocked =
      (cls === "magus" && isKensai) || (cls === "cleric" && isEcclesitheurge);
    if (!armorBlocked) {
      if (LIGHT_ARMOR_CLASSES.has(cls)) {
        profs.add("light_armor");
        autoFeats.add("feat:light_armor_proficiency");
      }
      if (
        (MEDIUM_ARMOR_CLASSES.has(cls) && !(cls === "fighter" && isLoreWarden)) ||
        (cls === "magus" && lvl >= 7)
      ) {
        profs.add("medium_armor");
        autoFeats.add("feat:medium_armor_proficiency");
      }
      if (
        (HEAVY_ARMOR_CLASSES.has(cls) && !(cls === "fighter" && isLoreWarden)) ||
        (cls === "magus" && lvl >= 13)
      ) {
        profs.add("heavy_armor");
        autoFeats.add("feat:heavy_armor_proficiency");
      }
    }

    const shieldBlocked =
      (cls === "cleric" && isEcclesitheurge) || (cls === "fighter" && isLoreWarden);
    if (!shieldBlocked) {
      if (SHIELD_CLASSES.has(cls)) {
        profs.add("shield");
        profs.add("buckler");
        autoFeats.add("feat:shield_proficiency");
      }
      if (TOWER_SHIELD_CLASSES.has(cls)) {
        profs.add("tower_shield");
        autoFeats.add("feat:tower_shield_proficiency");
      }
    }

    if (cls === "swashbuckler") {
      profs.add("buckler");
      if (rulesetVariant !== "eitr_2021") {
        autoFeats.add("feat:weapon_finesse");
      }
    }
    if (cls === "unchained_rogue") {
      if (rulesetVariant === "eitr_2021") {
        autoFeats.add("feat:deft_maneuvers");
      } else {
        autoFeats.add("feat:weapon_finesse");
      }
    }
    if (cls === "monk" || cls === "unchained_monk" || cls === "brawler") {
      if (rulesetVariant === "eitr_2021") {
        autoFeats.add("feat:unarmed_combatant");
      } else {
        autoFeats.add("feat:improved_unarmed_strike");
      }
    }
    if (cls === "monk" || cls === "unchained_monk") {
      autoFeats.add("feat:stunning_fist");
    }
    if (cls === "ranger" && lvl >= 3) {
      autoFeats.add("feat:endurance");
    }
    if (cls === "wizard") {
      autoFeats.add("feat:scribe_scroll");
    }
    if (cls === "sorcerer") {
      autoFeats.add("feat:eschew_materials");
    }
    if (cls === "alchemist") {
      autoFeats.add("feat:brew_potion");
      if (rulesetVariant === "eitr_2021") {
        autoFeats.add("feat:catch_off_guard");
      } else {
        autoFeats.add("feat:throw_anything");
      }
    }
  }

  return { proficiencies: profs, autoFeats };
}

export type PrerequisiteClause =
  | { readonly kind: "bab"; readonly min: number }
  | { readonly kind: "ability"; readonly ability: AbilityKey; readonly min: number }
  | { readonly kind: "skill"; readonly skill: string; readonly minRanks: number }
  | { readonly kind: "class-level"; readonly classTag: string; readonly minLevel: number }
  | { readonly kind: "character-level"; readonly minLevel: number }
  | { readonly kind: "feat"; readonly featId: string }
  | { readonly kind: "class-feature"; readonly featureTag: string }
  | { readonly kind: "not-class-feature"; readonly featureTag: string }
  | { readonly kind: "caster-level"; readonly min: number }
  | { readonly kind: "spell-access"; readonly spellName: string }
  | { readonly kind: "race"; readonly races: readonly string[] }
  | { readonly kind: "base-save"; readonly save: "fort" | "ref" | "will"; readonly min: number }
  | { readonly kind: "feature-dice"; readonly feature: string; readonly minDice: number }
  | { readonly kind: "feat-type-count"; readonly featType: string; readonly minCount: number }
  | { readonly kind: "proficiency"; readonly proficiency: ProficiencyRequirementCode }
  | { readonly kind: "alignment"; readonly requirement: string }
  | {
      readonly kind: "spell-level";
      readonly minSpellLevel: number;
      readonly tradition?: "any" | "arcane" | "divine" | "psychic";
    }
  | { readonly kind: "any-of"; readonly clauses: readonly PrerequisiteClause[] }
  | { readonly kind: "all-of"; readonly clauses: readonly PrerequisiteClause[] };

export interface FeatDefinition {
  readonly id: string;
  readonly name: string;
  readonly types?: readonly string[];
  readonly isCombatFeat?: boolean;
  readonly prerequisites: readonly PrerequisiteClause[];
  /** Optional EitR 2021 alternate prerequisites replacing 1PP prerequisites when EitR is active. */
  readonly eitrPrerequisites?: readonly PrerequisiteClause[];
  /** True when this feat can only be selected at character level 1 (FeatSchedule.lean). */
  readonly firstLevelOnly?: boolean;
  /** True when this feat may be taken multiple times. */
  readonly repeatable?: boolean;
  /** True when repeated picks must select distinct choice values (e.g. Weapon Focus). */
  readonly requiresDistinctChoice?: boolean;
  /** Optional minimum caster level prerequisite (CRB p. 113; excludes Alchemist extracts). */
  readonly casterLevelMin?: number;
}

export interface ActorPrerequisiteState {
  readonly rulesetVariant: RulesetVariant;
  readonly characterLevel: number;
  readonly bab: number;
  readonly alignment: PF1Alignment;
  readonly abilities: Readonly<Record<AbilityKey, number>>;
  readonly classLevels: Readonly<Record<string, number>>;
  /** Optional fighter-level / class-level overrides (e.g., Magus 10 => effective fighter 7). */
  readonly effectiveClassLevels?: Readonly<Record<string, number>>;
  readonly skillRanks: Readonly<Record<string, number>>;
  readonly ownedFeats: readonly string[];
  /**
   * Optional parameterized choice selections per base feat ID
   * (e.g., `{ "feat:spell_focus": ["conjuration"], "feat:weapon_focus": ["rapier"] }`).
   */
  readonly ownedFeatChoices?: Readonly<Record<string, readonly string[]>>;
  readonly baseClassFeatures?: readonly BaseClassFeatureUnlock[];
  readonly archetypes?: readonly ArchetypeReplaceRule[];
  readonly archetypeIds?: readonly string[];
  /** Explicit extra class features granted outside baseClassFeatures. */
  readonly extraClassFeatures?: readonly string[];
  /** Explicit extra proficiencies granted by race/feats. */
  readonly extraProficiencies?: readonly ProficiencyRequirementCode[];
  /** Optional weapon/armor/shield selected for feats requiring "proficiency with selected ...". */
  readonly selectedWeapon?: string;
  readonly selectedArmor?: string;
  readonly selectedShield?: string;
  /** Highest true spell level castable by tradition (excludes Alchemist extracts per Paizo FAQ 2013). */
  readonly maxSpellLevelByTradition?: Readonly<{
    readonly arcane?: number;
    readonly divine?: number;
    readonly psychic?: number;
  }>;
  /** Optional effective true caster level override (excludes Alchemist extracts). */
  readonly casterLevel?: number;
  /** Optional list of specific castable spell names (e.g. ["dimension door", "dispel magic"]). */
  readonly castableSpells?: readonly string[];
  /** Optional actor race slug or name (e.g. "elf", "half-elf", "dwarf"). */
  readonly race?: string;
  /** Optional explicit base saving throws (fort/ref/will); derived from classLevels when omitted. */
  readonly baseSaves?: Readonly<{
    readonly fort?: number;
    readonly ref?: number;
    readonly will?: number;
  }>;
  /** Optional explicit feature dice overrides (e.g. `{ sneak_attack: 5, channel_energy: 6 }`). */
  readonly featureDice?: Readonly<Record<string, number>>;
  /** Optional feat type counts (e.g. `{ critical: 2, "item creation": 1 }`). */
  readonly featTypeCounts?: Readonly<Record<string, number>>;
  /** Optional map of owned feat ID -> feat types for counting feat-type-count prerequisites. */
  readonly ownedFeatTypes?: Readonly<Record<string, readonly string[]>>;
  /** Druid Nature Bond selection; defaults to `"animal_companion"` when unspecified for backward compat. */
  readonly druidNatureBondChoice?: "animal_companion" | "domain";
  /** Ranger Hunter's Bond selection; defaults to `"animal_companion"` when unspecified for backward compat. */
  readonly rangerHuntersBondChoice?: "animal_companion" | "companions";
  /** Optional explicit channel polarity for Neutral Cleric/Warpriest. */
  readonly channelEnergyPolarity?: "positive" | "negative";
  /**
   * Optional feat slot kind (e.g., `"general"`, `"combat"`, `"warpriest_bonus"`).
   * Warpriest Fighter-level equivalence (ACG p. 60) applies strictly inside `"warpriest_bonus"` slots.
   */
  readonly featSlotKind?: string;
}

export interface PrerequisiteCheckResult {
  readonly featId: string;
  readonly legal: boolean;
  readonly rulesetVariant: RulesetVariant;
  readonly blockedByEitrRemoval: boolean;
  readonly missingPrerequisites: readonly string[];
  readonly satisfiedBy: readonly string[];
  readonly archetypeConflicts: readonly ArchetypeConflict[];
}

/**
 * Official PF1e mutually exclusive class groups (UC p. 13, PU p. 8):
 * a character cannot take levels in two classes from the same group.
 */
export const CLASS_MUTUAL_EXCLUSION_GROUPS: readonly (readonly string[])[] = Object.freeze([
  Object.freeze(["rogue", "unchained_rogue", "ninja"]),
  Object.freeze(["barbarian", "unchained_barbarian"]),
  Object.freeze(["monk", "unchained_monk"]),
  Object.freeze(["summoner", "unchained_summoner"]),
]);

export interface ClassMutualExclusionConflict {
  readonly group: readonly string[];
  readonly presentClasses: readonly string[];
  readonly message: string;
}

/**
 * Detects mutually exclusive class multiclass violations (Rogue/Unchained Rogue/Ninja,
 * Barbarian/Unchained Barbarian, Monk/Unchained Monk, Summoner/Unchained Summoner).
 */
export function checkClassMutualExclusions(
  classLevels: Readonly<Record<string, number>>,
): readonly ClassMutualExclusionConflict[] {
  const active = new Set<string>();
  for (const [rawCls, lvl] of Object.entries(classLevels)) {
    if (lvl > 0) active.add(normalizeClassTag(rawCls));
  }
  const conflicts: ClassMutualExclusionConflict[] = [];
  for (const group of CLASS_MUTUAL_EXCLUSION_GROUPS) {
    const present = group.filter((c) => active.has(c));
    if (present.length > 1) {
      conflicts.push({
        group,
        presentClasses: present,
        message: `Mutually exclusive classes cannot be combined on the same character: ${present.join(" + ")} (UC p. 13 / PU p. 8).`,
      });
    }
  }
  return conflicts;
}

/**
 * Canonical PF1e effective Fighter-level calculation for combat feat prerequisites:
 * - `fighter`: full level
 * - `brawler` (Martial Training, ACG p. 23): full level
 * - `swashbuckler` (Swashbuckler Finesse, ACG p. 56): full level
 * - `warpriest` (Bonus Feats, ACG p. 60): full level STRICTLY inside `warpriest_bonus` feat slots
 * - `eldritch_knight` (Diverse Training, CRB p. 381): full level
 * - `magus` (Fighter Training, UM p. 11): floor(magusLevel / 2) starting at L10;
 *   Kensai Magus (UC p. 55) & Myrmidarch Magus (UC p. 56): max(0, magusLevel - 3) starting at L7
 * Non-fighter classes (`cleric`, `wizard`, `rogue`, `cavalier`, `gunslinger`, `samurai`, etc.)
 * strictly contribute `0`.
 */
export function computeEffectiveFighterLevel(
  classLevels: Readonly<Record<string, number>>,
  archetypeIds: readonly string[] = [],
  options?: { readonly featSlotKind?: string },
): number {
  let fighter = 0;
  let brawler = 0;
  let swash = 0;
  let warpriest = 0;
  let eldritchKnight = 0;
  let magus = 0;
  for (const [rawCls, lvl] of Object.entries(classLevels)) {
    if (!(lvl > 0)) continue;
    const norm = normalizeClassTag(rawCls);
    if (norm === "fighter") fighter += lvl;
    else if (norm === "brawler") brawler += lvl;
    else if (norm === "swashbuckler") swash += lvl;
    else if (norm === "warpriest") warpriest += lvl;
    else if (norm === "eldritch_knight") eldritchKnight += lvl;
    else if (norm === "magus") magus += lvl;
  }
  const hasEarlyFighterTrainingMagus = archetypeIds.some((a) => {
    const low = a.trim().toLowerCase();
    return low.includes("kensai") || low.includes("myrmidarch");
  });
  const magusFighterEq =
    hasEarlyFighterTrainingMagus && magus >= 7
      ? Math.max(0, magus - 3)
      : magus >= 10
        ? Math.floor(magus / 2)
        : 0;
  const warpriestFighterEq = options?.featSlotKind === "warpriest_bonus" ? warpriest : 0;
  return fighter + brawler + swash + warpriestFighterEq + eldritchKnight + magusFighterEq;
}

const PARAMETERIZED_FEAT_PREFIXES: readonly string[] = Object.freeze([
  "feat:greater_weapon_specialization_",
  "feat:greater_weapon_focus_",
  "feat:greater_spell_focus_",
  "feat:weapon_specialization_",
  "feat:weapon_focus_",
  "feat:spell_focus_",
  "feat:improved_critical_",
  "feat:exotic_weapon_proficiency_",
  "feat:martial_weapon_proficiency_",
  "feat:weapon_proficiency_",
]);

const KNOWN_RACE_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  human: ["human", "half-elf", "half-orc"],
  elf: ["elf", "half-elf"],
  orc: ["orc", "half-orc"],
  dwarf: ["dwarf"],
  halfling: ["halfling"],
  gnome: ["gnome"],
  "half-elf": ["half-elf"],
  "half-orc": ["half-orc"],
  tiefling: ["tiefling"],
  aasimar: ["aasimar"],
  tengu: ["tengu"],
  goblin: ["goblin"],
  hobgoblin: ["hobgoblin"],
  kobold: ["kobold"],
  catfolk: ["catfolk"],
  drow: ["drow"],
  ratfolk: ["ratfolk"],
  sylph: ["sylph"],
  undine: ["undine"],
  ifrit: ["ifrit"],
  oread: ["oread"],
  fetchling: ["fetchling"],
  dhampir: ["dhampir"],
  kitsune: ["kitsune"],
  nagaji: ["nagaji"],
  samsaran: ["samsaran"],
  strix: ["strix"],
  suli: ["suli"],
  vanara: ["vanara"],
  vishkanya: ["vishkanya"],
  wayang: ["wayang"],
  grippli: ["grippli"],
  changeling: ["changeling"],
  duergar: ["duergar"],
  gillman: ["gillman"],
  merfolk: ["merfolk"],
  svirfneblin: ["svirfneblin"],
  android: ["android"],
  ganzi: ["ganzi"],
  aphorite: ["aphorite"],
  duskwalker: ["duskwalker"],
  lashunta: ["lashunta"],
  kasatha: ["kasatha"],
  skinwalker: ["skinwalker"],
  wyrwood: ["wyrwood"],
  wyvaran: ["wyvaran"],
  shabti: ["shabti"],
});

const FULL_AND_SIX_CASTER_CLASSES: ReadonlySet<string> = new Set([
  "wizard",
  "sorcerer",
  "cleric",
  "druid",
  "oracle",
  "witch",
  "arcanist",
  "shaman",
  "psychic",
  "bard",
  "inquisitor",
  "magus",
  "summoner",
  "unchained_summoner",
  "hunter",
  "skald",
  "warpriest",
  "mesmerist",
  "occultist",
  "spiritualist",
  "medium",
]);

const FOUR_LEVEL_DELAYED_CL_CLASSES: ReadonlySet<string> = new Set([
  "paladin",
  "antipaladin",
  "ranger",
]);

const GOOD_FORT_CLASSES: ReadonlySet<string> = new Set([
  "barbarian", "unchained_barbarian", "fighter", "monk", "unchained_monk", "paladin", "antipaladin",
  "ranger", "cleric", "druid", "alchemist", "cavalier", "samurai", "gunslinger", "inquisitor",
  "magus", "bloodrager", "brawler", "hunter", "shaman", "skald", "slayer", "warpriest",
  "kineticist", "occultist", "shifter", "spiritualist",
]);
const GOOD_REF_CLASSES: ReadonlySet<string> = new Set([
  "bard", "monk", "unchained_monk", "ranger", "rogue", "unchained_rogue", "ninja", "alchemist",
  "gunslinger", "brawler", "hunter", "investigator", "slayer", "swashbuckler", "kineticist",
  "mesmerist", "shifter", "vigilante",
]);
const GOOD_WILL_CLASSES: ReadonlySet<string> = new Set([
  "bard", "cleric", "druid", "monk", "paladin", "antipaladin", "sorcerer", "wizard", "inquisitor",
  "magus", "oracle", "summoner", "unchained_summoner", "witch", "arcanist", "investigator",
  "shaman", "skald", "warpriest", "medium", "mesmerist", "occultist", "psychic", "spiritualist",
  "vigilante",
]);

const WELL_KNOWN_CRITICAL_FEATS: ReadonlySet<string> = new Set([
  "feat:bleeding_critical",
  "feat:blinding_critical",
  "feat:deafening_critical",
  "feat:exhausting_critical",
  "feat:sickening_critical",
  "feat:staggering_critical",
  "feat:stunning_critical",
  "feat:tiring_critical",
  "feat:blistering_critical",
  "feat:bouncing_critical",
  "feat:burning_critical",
  "feat:crippling_critical",
  "feat:dispelling_critical",
  "feat:entangling_critical",
  "feat:flaying_critical",
  "feat:imperial_critical",
  "feat:nauseating_critical",
  "feat:pinpoint_critical",
]);

const WELL_KNOWN_ITEM_CREATION_FEATS: ReadonlySet<string> = new Set([
  "feat:brew_potion",
  "feat:craft_construct",
  "feat:craft_magic_arms_and_armor",
  "feat:craft_ooze",
  "feat:craft_poppet",
  "feat:craft_rod",
  "feat:craft_shadow_piercing",
  "feat:craft_staff",
  "feat:craft_wand",
  "feat:craft_wondrous_item",
  "feat:forge_ring",
  "feat:inscribe_magical_tattoo",
  "feat:scribe_scroll",
]);

function normalizeRaceToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeChoiceSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function computeDerivedCasterLevel(state: ActorPrerequisiteState): number {
  if (state.casterLevel !== undefined && Number.isFinite(state.casterLevel)) {
    return Math.max(0, Math.trunc(state.casterLevel));
  }
  let best = 0;
  for (const [rawCls, lvl] of Object.entries(state.classLevels)) {
    if (!(lvl > 0)) continue;
    const cls = normalizeClassTag(rawCls);
    // Paizo FAQ 2013: Alchemist/Investigator extracts do NOT grant caster level for spell/crafting prereqs
    if (cls === "alchemist" || cls === "investigator") continue;
    if (FULL_AND_SIX_CASTER_CLASSES.has(cls)) {
      best = Math.max(best, lvl);
    } else if (cls === "bloodrager" && lvl >= 4) {
      best = Math.max(best, lvl);
    } else if (FOUR_LEVEL_DELAYED_CL_CLASSES.has(cls) && lvl >= 4) {
      best = Math.max(best, lvl - 3);
    }
  }
  return best;
}

function computeDerivedBaseSave(
  state: ActorPrerequisiteState,
  save: "fort" | "ref" | "will",
): number {
  const explicit = state.baseSaves?.[save];
  if (explicit !== undefined && Number.isFinite(explicit)) {
    return Math.trunc(explicit);
  }
  const goodSet =
    save === "fort" ? GOOD_FORT_CLASSES : save === "ref" ? GOOD_REF_CLASSES : GOOD_WILL_CLASSES;
  let total = 0;
  for (const [rawCls, lvl] of Object.entries(state.classLevels)) {
    if (!(lvl > 0)) continue;
    const cls = normalizeClassTag(rawCls);
    if (goodSet.has(cls)) {
      total += 2 + Math.floor(lvl / 2);
    } else {
      total += Math.floor(lvl / 3);
    }
  }
  return total;
}

function computeDerivedFeatureDice(
  feature: string,
  state: ActorPrerequisiteState,
  activeFeatures: ReadonlySet<string>,
  ownedFeats: ReadonlySet<string>,
): number {
  const fNorm = normalizeFeatureTag(feature);
  if (state.featureDice) {
    for (const [k, v] of Object.entries(state.featureDice)) {
      if (normalizeFeatureTag(k) === fNorm && Number.isFinite(v)) {
        return Math.max(0, Math.trunc(v));
      }
    }
  }

  if (fNorm === "sneak_attack") {
    const allArchIds = [
      ...(state.archetypeIds ?? []),
      ...(state.archetypes ?? []).map((a) => a.id ?? a.sourceTag ?? a.label ?? ""),
    ].map((x) => x.trim().toLowerCase());
    const isVivisectionist = allArchIds.some((a) => a.includes("vivisectionist"));

    // UC p. 13 / PU p. 8: Rogue, Unchained Rogue, and Ninja are mutually exclusive;
    // never sum mutually exclusive classes together.
    // UM p. 20: Vivisectionist Alchemist levels stack with Rogue levels for Sneak Attack
    // (`ceil((rogueLike + vivi) / 2)`), rather than adding two separate `ceil(L/2)` pools.
    let rogueLikeMax = 0;
    let viviAlchemist = 0;
    let assassin = 0;
    let slayer = 0;
    let arcaneTrickster = 0;
    for (const [rawCls, lvl] of Object.entries(state.classLevels)) {
      if (!(lvl > 0)) continue;
      const cls = normalizeClassTag(rawCls);
      if (cls === "rogue" || cls === "unchained_rogue" || cls === "ninja") {
        rogueLikeMax = Math.max(rogueLikeMax, lvl);
      } else if (cls === "alchemist" && isVivisectionist) {
        viviAlchemist += lvl;
      } else if (cls === "assassin") {
        assassin += lvl;
      } else if (cls === "slayer") {
        slayer += lvl;
      } else if (cls === "arcane_trickster") {
        arcaneTrickster += lvl;
      }
    }
    let dice =
      Math.ceil((rogueLikeMax + viviAlchemist) / 2)
      + Math.ceil(assassin / 2)
      + Math.floor(slayer / 3)
      + Math.floor(arcaneTrickster / 2);
    if (dice >= 1 && ownedFeats.has("feat:accomplished_sneak_attacker")) {
      dice = Math.min(Math.ceil(Math.max(1, state.characterLevel) / 2), dice + 1);
    }
    return dice;
  }

  if (
    fNorm === "channel_energy" ||
    fNorm === "channel_positive_energy" ||
    fNorm === "channel_negative_energy"
  ) {
    const reqPol =
      fNorm === "channel_positive_energy"
        ? "positive"
        : fNorm === "channel_negative_energy"
          ? "negative"
          : null;
    if (reqPol === "positive" && !activeFeatures.has("channel_positive_energy")) return 0;
    if (reqPol === "negative" && !activeFeatures.has("channel_negative_energy")) return 0;
    if (reqPol === null && !activeFeatures.has("channel_energy")) return 0;

    let best = 0;
    for (const [rawCls, lvl] of Object.entries(state.classLevels)) {
      if (!(lvl > 0)) continue;
      const cls = normalizeClassTag(rawCls);
      if (cls === "cleric") {
        best = Math.max(best, Math.ceil(lvl / 2));
      } else if (cls === "paladin" && lvl >= 4 && reqPol !== "negative") {
        best = Math.max(best, Math.floor(lvl / 2));
      } else if (cls === "antipaladin" && lvl >= 4 && reqPol !== "positive") {
        best = Math.max(best, Math.floor(lvl / 2));
      } else if (cls === "warpriest" && lvl >= 4) {
        best = Math.max(best, 1 + Math.floor(Math.max(0, lvl - 2) / 3));
      }
    }
    return best;
  }

  return 0;
}

function countOwnedFeatsOfType(
  featType: string,
  state: ActorPrerequisiteState,
  ownedFeats: ReadonlySet<string>,
): number {
  const targetType = featType.trim().toLowerCase();
  if (state.featTypeCounts) {
    for (const [k, v] of Object.entries(state.featTypeCounts)) {
      if (k.trim().toLowerCase() === targetType && Number.isFinite(v)) {
        return Math.max(0, Math.trunc(v));
      }
    }
  }
  if (state.ownedFeatTypes) {
    let count = 0;
    for (const [rawFid, types] of Object.entries(state.ownedFeatTypes)) {
      if (!ownedFeats.has(normalizeFeatId(rawFid))) continue;
      if (types.some((t) => t.trim().toLowerCase() === targetType)) {
        count += 1;
      }
    }
    return count;
  }
  if (targetType === "critical") {
    let count = 0;
    for (const fid of ownedFeats) {
      if (WELL_KNOWN_CRITICAL_FEATS.has(fid)) count += 1;
    }
    return count;
  }
  if (targetType === "item creation") {
    let count = 0;
    for (const fid of ownedFeats) {
      if (WELL_KNOWN_ITEM_CREATION_FEATS.has(fid)) count += 1;
    }
    return count;
  }
  return 0;
}

function matchesParameterizedFeatPrereq(
  requestedNormFeatId: string,
  state: ActorPrerequisiteState,
  ownedFeats: ReadonlySet<string>,
): boolean {
  const choices = state.ownedFeatChoices;
  if (!choices) return false;

  for (const prefix of PARAMETERIZED_FEAT_PREFIXES) {
    if (!requestedNormFeatId.startsWith(prefix)) continue;
    const baseFeatId = prefix.slice(0, -1);
    if (!ownedFeats.has(baseFeatId)) return false;
    const requiredChoice = normalizeChoiceSlug(requestedNormFeatId.slice(prefix.length));
    if (!requiredChoice) return false;
    const requiredGroupSlug = normalizeWeaponGroupSlug(requiredChoice);
    for (const [rawFeatKey, rawValues] of Object.entries(choices)) {
      const normKey = normalizeFeatId(rawFeatKey);
      const keyMatches =
        normKey === baseFeatId ||
        (state.rulesetVariant === "eitr_2021" &&
          normKey === "feat:weapon_proficiency" &&
          (baseFeatId === "feat:martial_weapon_proficiency" ||
            baseFeatId === "feat:exotic_weapon_proficiency"));
      if (!keyMatches) continue;
      for (const v of rawValues) {
        const choiceSlug = normalizeChoiceSlug(v);
        if (choiceSlug === requiredChoice) return true;
        if (state.rulesetVariant === "eitr_2021") {
          const choiceGroup = normalizeWeaponGroupSlug(choiceSlug);
          if (choiceGroup === requiredGroupSlug) return true;
          const members = FIGHTER_WEAPON_GROUP_MEMBERS[choiceGroup];
          if (members && members.includes(requiredChoice)) {
            return true;
          }
        }
      }
    }
    return false;
  }
  return false;
}

function getEffectiveClassLevel(
  state: ActorPrerequisiteState,
  requestedClass: string,
  archIds: readonly string[] = [],
): number {
  const reqNorm = normalizeClassTag(requestedClass);
  let total = 0;

  if (reqNorm === "fighter") {
    total = computeEffectiveFighterLevel(state.classLevels, archIds, {
      ...(state.featSlotKind !== undefined ? { featSlotKind: state.featSlotKind } : {}),
    });
  } else {
    for (const [rawCls, lvl] of Object.entries(state.classLevels)) {
      const norm = normalizeClassTag(rawCls);
      if (norm === reqNorm || PREREQ_CLASS_EQUIVALENCES[norm] === reqNorm) {
        total += lvl;
      }
    }
    if (reqNorm === "monk") {
      // Brawler Martial Training counts Brawler levels as Monk levels for feat prerequisites (stacking with Monk).
      for (const [rawCls, lvl] of Object.entries(state.classLevels)) {
        if (normalizeClassTag(rawCls) === "brawler") total += lvl;
      }
    }
  }

  if (state.effectiveClassLevels) {
    for (const [rawCls, lvl] of Object.entries(state.effectiveClassLevels)) {
      if (normalizeClassTag(rawCls) === reqNorm) {
        total = Math.max(total, lvl);
      }
    }
  }

  return total;
}

function getSkillRanks(state: ActorPrerequisiteState, skill: string): number {
  const target = skill.trim().toLowerCase();
  const hasSubtype = target.includes("(");
  let best = 0;
  for (const [k, v] of Object.entries(state.skillRanks)) {
    const kl = k.trim().toLowerCase();
    if (kl === target || (!hasSubtype && kl.startsWith(`${target} (`))) {
      best = Math.max(best, v);
    }
  }
  return best;
}

function buildOwnedFeatLookup(
  state: ActorPrerequisiteState,
  autoFeats: ReadonlySet<string>,
): ReadonlySet<string> {
  const owned = new Set<string>();
  for (const raw of state.ownedFeats) {
    const norm = normalizeFeatId(raw);
    owned.add(norm);
    if (state.rulesetVariant === "eitr_2021") {
      const aliases = EITR_FEAT_ALIASES[norm];
      if (aliases) {
        for (const alias of aliases) {
          owned.add(alias);
        }
      }
    }
  }
  for (const af of autoFeats) {
    owned.add(af);
    if (state.rulesetVariant === "eitr_2021") {
      const aliases = EITR_FEAT_ALIASES[af];
      if (aliases) {
        for (const alias of aliases) {
          owned.add(alias);
        }
      }
    }
  }
  return owned;
}

function addWeaponOrGroupProficiency(
  rawChoice: string,
  rulesetVariant: RulesetVariant,
  profs: Set<ProficiencyRequirementCode>,
): void {
  const slug = normalizeWeaponSlug(rawChoice);
  if (!slug || slug === "selected") return;
  const groupSlug = normalizeWeaponGroupSlug(slug);
  if (rulesetVariant === "eitr_2021" && FIGHTER_WEAPON_GROUP_MEMBERS[groupSlug]) {
    profs.add(`weapon:${groupSlug}` as ProficiencyRequirementCode);
    for (const member of FIGHTER_WEAPON_GROUP_MEMBERS[groupSlug]!) {
      profs.add(`weapon:${member}` as ProficiencyRequirementCode);
    }
    return;
  }
  profs.add(`weapon:${slug}` as ProficiencyRequirementCode);
}

function evaluateClause(
  clause: PrerequisiteClause,
  state: ActorPrerequisiteState,
  ownedFeats: ReadonlySet<string>,
  activeFeatures: ReadonlySet<string>,
  proficiencies: ReadonlySet<ProficiencyRequirementCode>,
  featContext: { readonly featId: string; readonly featName: string; readonly isCombatFeat: boolean; readonly archIds: readonly string[] },
): { readonly ok: boolean; readonly summary: string; readonly detail: string } {
  switch (clause.kind) {
    case "bab": {
      const ok = state.bab >= clause.min;
      return {
        ok,
        summary: `BAB +${clause.min}`,
        detail: ok ? `BAB +${state.bab} >= +${clause.min}` : `Requires BAB +${clause.min} (has +${state.bab})`,
      };
    }
    case "ability": {
      const val = state.abilities[clause.ability];
      // ACG p. 23 Brawler's Cunning: counts as Int 13 for combat feat prerequisites
      if (
        clause.ability === "int" &&
        clause.min <= 13 &&
        featContext.isCombatFeat &&
        activeFeatures.has("brawlers_cunning")
      ) {
        return {
          ok: true,
          summary: `INT ${clause.min}`,
          detail: `INT ${clause.min} satisfied by Brawler's Cunning (ACG p. 23)`,
        };
      }
      // ACG p. 56 Swashbuckler Finesse: Cha counts as Int for combat feat prerequisites
      if (
        clause.ability === "int" &&
        featContext.isCombatFeat &&
        activeFeatures.has("swashbuckler_finesse") &&
        state.abilities.cha >= clause.min
      ) {
        return {
          ok: true,
          summary: `INT ${clause.min}`,
          detail: `INT ${clause.min} satisfied by Swashbuckler Finesse (CHA ${state.abilities.cha} >= ${clause.min})`,
        };
      }
      const ok = val >= clause.min;
      const abUpper = clause.ability.toUpperCase();
      return {
        ok,
        summary: `${abUpper} ${clause.min}`,
        detail: ok
          ? `${abUpper} ${val} >= ${clause.min}`
          : `Requires ${abUpper} ${clause.min} (has ${val})`,
      };
    }
    case "skill": {
      const ranks = getSkillRanks(state, clause.skill);
      const ok = ranks >= clause.minRanks;
      return {
        ok,
        summary: `${clause.skill} ${clause.minRanks} ranks`,
        detail: ok
          ? `${clause.skill} ${ranks} >= ${clause.minRanks}`
          : `Requires ${clause.skill} ${clause.minRanks} ranks (has ${ranks})`,
      };
    }
    case "class-level": {
      const eff = getEffectiveClassLevel(state, clause.classTag, featContext.archIds);
      const ok = eff >= clause.minLevel;
      return {
        ok,
        summary: `${clause.classTag} level ${clause.minLevel}`,
        detail: ok
          ? `${clause.classTag} level ${eff} >= ${clause.minLevel}`
          : `Requires ${clause.classTag} level ${clause.minLevel} (has ${eff})`,
      };
    }
    case "character-level": {
      const ok = state.characterLevel >= clause.minLevel;
      return {
        ok,
        summary: `Character level ${clause.minLevel}`,
        detail: ok
          ? `Character level ${state.characterLevel} >= ${clause.minLevel}`
          : `Requires character level ${clause.minLevel} (has ${state.characterLevel})`,
      };
    }
    case "feat": {
      const normFeat = normalizeFeatId(clause.featId);
      if (ownedFeats.has(normFeat)) {
        return {
          ok: true,
          summary: normFeat,
          detail: `Satisfied by owned/auto-granted feat (${normFeat})`,
        };
      }
      if (matchesParameterizedFeatPrereq(normFeat, state, ownedFeats)) {
        return {
          ok: true,
          summary: normFeat,
          detail: `Satisfied by parameterized feat choice (${normFeat})`,
        };
      }
      if (
        normFeat === "feat:evasion" &&
        (activeFeatures.has("evasion") || activeFeatures.has("improved_evasion"))
      ) {
        return {
          ok: true,
          summary: normFeat,
          detail: "Satisfied by active class feature evasion",
        };
      }
      if (
        normFeat === "feat:improved_evasion" &&
        activeFeatures.has("improved_evasion")
      ) {
        return {
          ok: true,
          summary: normFeat,
          detail: "Satisfied by active class feature improved_evasion",
        };
      }
      if (
        normFeat === "feat:weapon_proficiency_crossbow_type_chosen" &&
        hasSpecificWeaponProficiency("crossbow", state, proficiencies, ownedFeats)
      ) {
        return {
          ok: true,
          summary: normFeat,
          detail: "Satisfied by crossbow proficiency (simple weapons or crossbow feat)",
        };
      }
      if (
        (normFeat === "feat:exotic_weapon_proficiency_firearm" ||
          normFeat === "feat:exotic_weapon_proficiency_firearms") &&
        hasSpecificWeaponProficiency("firearm", state, proficiencies, ownedFeats)
      ) {
        return {
          ok: true,
          summary: normFeat,
          detail: "Satisfied by firearm proficiency",
        };
      }
      if (
        state.rulesetVariant === "eitr_2021" &&
        isEitrUniversalPrereqSatisfied(state.bab, normFeat)
      ) {
        return {
          ok: true,
          summary: normFeat,
          detail: `Satisfied universally under EitR 2021 at BAB +${state.bab} (${normFeat})`,
        };
      }
      return {
        ok: false,
        summary: normFeat,
        detail: `Missing prerequisite feat ${normFeat}`,
      };
    }
    case "class-feature": {
      const norm = normalizeFeatureTag(clause.featureTag);
      const shortName = shortFeatureSlug(norm);
      const ok = activeFeatures.has(norm) || activeFeatures.has(shortName);
      return {
        ok,
        summary: `class feature ${clause.featureTag}`,
        detail: ok
          ? `Has active class feature ${clause.featureTag}`
          : `Missing active class feature ${clause.featureTag}`,
      };
    }
    case "not-class-feature": {
      const norm = normalizeFeatureTag(clause.featureTag);
      const shortName = shortFeatureSlug(norm);
      const hasForbidden = activeFeatures.has(norm) || activeFeatures.has(shortName);
      const ok = !hasForbidden;
      return {
        ok,
        summary: `no ${clause.featureTag} class feature`,
        detail: ok
          ? `Does not possess forbidden class feature ${clause.featureTag}`
          : `Forbids levels in a class granting ${clause.featureTag}`,
      };
    }
    case "caster-level": {
      const effCl = computeDerivedCasterLevel(state);
      // CRB p. 130 Master Craftsman: 5+ ranks in Craft/Profession count as CL for CWI & CMAA only
      const fnLower = featContext.featName.trim().toLowerCase();
      const mcRanks = Math.max(getSkillRanks(state, "craft"), getSkillRanks(state, "profession"));
      const mcOk =
        (fnLower === "craft wondrous item" || fnLower === "craft magic arms and armor") &&
        ownedFeats.has("feat:master_craftsman") &&
        mcRanks >= Math.max(5, clause.min);
      const ok = effCl >= clause.min || mcOk;
      return {
        ok,
        summary: `Caster level ${clause.min}`,
        detail: ok
          ? mcOk && effCl < clause.min
            ? `Caster level ${clause.min} satisfied by Master Craftsman (${mcRanks} ranks)`
            : `Caster level ${effCl} >= ${clause.min}`
          : `Requires caster level ${clause.min} (has ${effCl})`,
      };
    }
    case "spell-access": {
      const targetSpell = clause.spellName.trim().toLowerCase();
      const known = (state.castableSpells ?? []).some((s) => s.trim().toLowerCase() === targetSpell);
      return {
        ok: known,
        summary: `ability to cast ${clause.spellName}`,
        detail: known
          ? `Can cast ${clause.spellName}`
          : `Requires ability to cast ${clause.spellName}`,
      };
    }
    case "race": {
      const hasRacialHeritage = [...ownedFeats].some(
        (f) => f === "feat:racial_heritage" || f.startsWith("feat:racial_heritage_"),
      );
      const allowed = new Set<string>();
      for (const r of clause.races) {
        const rn = normalizeRaceToken(r);
        allowed.add(rn);
        const expanded = KNOWN_RACE_ALIASES[rn];
        if (expanded) {
          for (const ex of expanded) allowed.add(ex);
        }
      }
      const actorRace = state.race ? normalizeRaceToken(state.race) : "";
      const ok = (actorRace.length > 0 && allowed.has(actorRace)) || hasRacialHeritage;
      return {
        ok,
        summary: `race (${clause.races.join(" or ")})`,
        detail: ok
          ? hasRacialHeritage && !allowed.has(actorRace)
            ? `Satisfied by Racial Heritage`
            : `Race "${state.race}" satisfies (${clause.races.join(" or ")})`
          : `Requires race ${clause.races.join(" or ")} (has "${state.race ?? "unspecified"}")`,
      };
    }
    case "base-save": {
      const val = computeDerivedBaseSave(state, clause.save);
      const ok = val >= clause.min;
      const saveLabel = clause.save === "fort" ? "Fortitude" : clause.save === "ref" ? "Reflex" : "Will";
      return {
        ok,
        summary: `base ${saveLabel} save +${clause.min}`,
        detail: ok
          ? `Base ${saveLabel} save +${val} >= +${clause.min}`
          : `Requires base ${saveLabel} save +${clause.min} (has +${val})`,
      };
    }
    case "feature-dice": {
      const dice = computeDerivedFeatureDice(clause.feature, state, activeFeatures, ownedFeats);
      const ok = dice >= clause.minDice;
      return {
        ok,
        summary: `${clause.feature} ${clause.minDice}d6`,
        detail: ok
          ? `${clause.feature} ${dice}d6 >= ${clause.minDice}d6`
          : `Requires ${clause.feature} ${clause.minDice}d6 (has ${dice}d6)`,
      };
    }
    case "feat-type-count": {
      const count = countOwnedFeatsOfType(clause.featType, state, ownedFeats);
      const ok = count >= clause.minCount;
      return {
        ok,
        summary: `${clause.minCount} ${clause.featType} feat(s)`,
        detail: ok
          ? `Has ${count} ${clause.featType} feat(s) (>= ${clause.minCount})`
          : `Requires ${clause.minCount} ${clause.featType} feat(s) (has ${count})`,
      };
    }
    case "proficiency": {
      const ok = hasCanonicalProficiency(clause.proficiency, state, proficiencies, ownedFeats);
      return {
        ok,
        summary: `proficiency ${clause.proficiency}`,
        detail: ok
          ? `Has proficiency ${clause.proficiency}`
          : `Missing proficiency ${clause.proficiency}`,
      };
    }
    case "alignment": {
      const allowed = parseAlignmentRequirement(clause.requirement);
      const ok = allowed.has(state.alignment);
      return {
        ok,
        summary: `alignment ${clause.requirement}`,
        detail: ok
          ? `Alignment ${state.alignment} satisfies "${clause.requirement}"`
          : `Alignment ${state.alignment} violates "${clause.requirement}" (allowed: ${[...allowed].join("/") || "none"})`,
      };
    }
    case "spell-level": {
      const maxMap = state.maxSpellLevelByTradition ?? {};
      const trad = clause.tradition ?? "any";
      const best =
        trad === "any"
          ? Math.max(maxMap.arcane ?? 0, maxMap.divine ?? 0, maxMap.psychic ?? 0)
          : (maxMap[trad] ?? 0);
      const ok = best >= clause.minSpellLevel;
      return {
        ok,
        summary: `cast ${clause.minSpellLevel}th-level ${trad} spells`,
        detail: ok
          ? `Can cast ${best}th-level ${trad} spells (>= ${clause.minSpellLevel})`
          : `Requires ability to cast ${clause.minSpellLevel}th-level ${trad} spells (has ${best})`,
      };
    }
    case "any-of": {
      const subResults = clause.clauses.map((c) =>
        evaluateClause(c, state, ownedFeats, activeFeatures, proficiencies, featContext),
      );
      const winner = subResults.find((r) => r.ok);
      if (winner) {
        return {
          ok: true,
          summary: subResults.map((r) => r.summary).join(" OR "),
          detail: winner.detail,
        };
      }
      return {
        ok: false,
        summary: subResults.map((r) => r.summary).join(" OR "),
        detail: `Requires one of: ${subResults.map((r) => r.summary).join(" OR ")}`,
      };
    }
    case "all-of": {
      const subResults = clause.clauses.map((c) =>
        evaluateClause(c, state, ownedFeats, activeFeatures, proficiencies, featContext),
      );
      const failed = subResults.filter((r) => !r.ok);
      if (failed.length === 0) {
        return {
          ok: true,
          summary: subResults.map((r) => r.summary).join(" AND "),
          detail: subResults.map((r) => r.detail).join("; "),
        };
      }
      return {
        ok: false,
        summary: subResults.map((r) => r.summary).join(" AND "),
        detail: failed.map((r) => r.detail).join("; "),
      };
    }
  }
}

/**
 * Checks whether an actor currently satisfies all prerequisites for `feat` under
 * either strict `paizo_1pp` or optional `eitr_2021`.
 */
export function checkFeatPrerequisites(
  feat: FeatDefinition,
  state: ActorPrerequisiteState,
): PrerequisiteCheckResult {
  const normId = normalizeFeatId(feat.id);

  // Archetype feature resolution + auto-granted class proficiencies.
  const archIds = [
    ...(state.archetypeIds ?? []),
    ...(state.archetypes ?? []).map((a) => a.id ?? a.sourceTag ?? a.label ?? ""),
  ].filter((x) => x.length > 0);

  const featureRes = computeClassFeaturesForBuild(
    state.classLevels,
    state.archetypes ?? [],
    state.baseClassFeatures ?? [],
    {
      ...(state.druidNatureBondChoice !== undefined ? { druidNatureBondChoice: state.druidNatureBondChoice } : {}),
      ...(state.rangerHuntersBondChoice !== undefined ? { rangerHuntersBondChoice: state.rangerHuntersBondChoice } : {}),
    },
  );

  const activeFeatures = new Set<string>(featureRes.activeFeatures);
  // Alignment-scoped Cleric/Warpriest channel_positive_energy / channel_negative_energy
  const hasClericOrWpChannel =
    activeFeatures.has("class_feature:cleric:channel_energy") ||
    activeFeatures.has("class_feature:warpriest:channel_energy");
  if (hasClericOrWpChannel) {
    const isGood = state.alignment === "LG" || state.alignment === "NG" || state.alignment === "CG";
    const isEvil = state.alignment === "LE" || state.alignment === "NE" || state.alignment === "CE";
    if (isGood) {
      activeFeatures.add("channel_positive_energy");
    } else if (isEvil) {
      activeFeatures.add("channel_negative_energy");
    } else if (state.channelEnergyPolarity === "positive") {
      activeFeatures.add("channel_positive_energy");
    } else if (state.channelEnergyPolarity === "negative") {
      activeFeatures.add("channel_negative_energy");
    } else {
      activeFeatures.add("channel_positive_energy");
      activeFeatures.add("channel_negative_energy");
    }
  }

  for (const extra of state.extraClassFeatures ?? []) {
    const nf = normalizeFeatureTag(extra);
    activeFeatures.add(nf);
    const shortName = shortFeatureSlug(nf);
    activeFeatures.add(shortName);
    const aliases = CLASS_FEATURE_EQUIVALENCE_ALIASES[shortName];
    if (aliases) {
      for (const al of aliases) activeFeatures.add(al);
    }
  }

  const autoGrant = computeAutoGrantedProficienciesAndFeats(
    state.classLevels,
    archIds,
    state.rulesetVariant,
  );
  const profs = new Set<ProficiencyRequirementCode>(autoGrant.proficiencies);
  for (const ep of state.extraProficiencies ?? []) {
    profs.add(ep);
  }

  // Lift explicit proficiency feats into the proficiency set.
  // IMPORTANT: Never grant ALL martial weapons from taking the single-weapon feat
  // `feat:martial_weapon_proficiency` or EitR `feat:weapon_proficiency` — scope strictly
  // to chosen weapon(s) or weapon group(s)!
  const ownedFeats = buildOwnedFeatLookup(state, autoGrant.autoFeats);
  if (ownedFeats.has("feat:heavy_armor_proficiency")) {
    profs.add("heavy_armor");
    profs.add("medium_armor");
    profs.add("light_armor");
  } else if (ownedFeats.has("feat:medium_armor_proficiency")) {
    profs.add("medium_armor");
    profs.add("light_armor");
  } else if (ownedFeats.has("feat:light_armor_proficiency")) {
    profs.add("light_armor");
  }
  if (ownedFeats.has("feat:tower_shield_proficiency")) {
    profs.add("tower_shield");
    profs.add("shield");
    profs.add("buckler");
  } else if (ownedFeats.has("feat:shield_proficiency")) {
    profs.add("shield");
    profs.add("buckler");
  } else if (ownedFeats.has("feat:shield_proficiency_buckler")) {
    profs.add("buckler");
  }
  if (ownedFeats.has("feat:simple_weapon_proficiency")) {
    profs.add("simple_weapons");
  }

  // Lift weapon-specific / EitR weapon-group proficiency choices from ownedFeatChoices
  if (state.ownedFeatChoices) {
    for (const [rawKey, choices] of Object.entries(state.ownedFeatChoices)) {
      const kNorm = normalizeFeatId(rawKey);
      if (
        kNorm === "feat:martial_weapon_proficiency" ||
        kNorm === "feat:exotic_weapon_proficiency" ||
        kNorm === "feat:weapon_proficiency"
      ) {
        for (const ch of choices) {
          addWeaponOrGroupProficiency(ch, state.rulesetVariant, profs);
        }
      }
    }
  }
  // Lift explicit parameterized proficiency feat IDs (e.g. feat:weapon_proficiency_heavy_blades)
  for (const fid of ownedFeats) {
    for (const pfx of [
      "feat:martial_weapon_proficiency_",
      "feat:exotic_weapon_proficiency_",
      "feat:weapon_proficiency_",
    ]) {
      if (fid.startsWith(pfx) && fid.length > pfx.length) {
        addWeaponOrGroupProficiency(fid.slice(pfx.length), state.rulesetVariant, profs);
      }
    }
  }

  // EitR 2021 blocks taking any of the 19 removed 1PP feats.
  if (state.rulesetVariant === "eitr_2021" && isEitrRemovedFeat(normId)) {
    return {
      featId: normId,
      legal: false,
      rulesetVariant: state.rulesetVariant,
      blockedByEitrRemoval: true,
      missingPrerequisites: [
        `Feat "${feat.name}" (${normId}) is removed under Elephant in the Room (2021).`,
      ],
      satisfiedBy: [],
      archetypeConflicts: featureRes.conflicts,
    };
  }

  const baseClauses =
    state.rulesetVariant === "eitr_2021" && feat.eitrPrerequisites !== undefined
      ? feat.eitrPrerequisites
      : feat.prerequisites;

  const clauses: PrerequisiteClause[] = [...baseClauses];
  if (
    feat.casterLevelMin !== undefined &&
    feat.casterLevelMin > 0 &&
    !clauses.some((c) => c.kind === "caster-level")
  ) {
    clauses.push({ kind: "caster-level", min: feat.casterLevelMin });
  }

  const isCombatFeat =
    feat.isCombatFeat === true ||
    (feat.isCombatFeat !== false &&
      Boolean(feat.types?.some((t) => t.trim().toLowerCase() === "combat")));

  const featContext = {
    featId: normId,
    featName: feat.name,
    isCombatFeat,
    archIds,
  };

  const missingPrerequisites: string[] = [];
  const satisfiedBy: string[] = [];

  for (const clause of clauses) {
    const res = evaluateClause(clause, state, ownedFeats, activeFeatures, profs, featContext);
    if (res.ok) {
      satisfiedBy.push(res.detail);
    } else {
      missingPrerequisites.push(res.detail);
    }
  }

  return {
    featId: normId,
    legal: missingPrerequisites.length === 0 && featureRes.conflicts.length === 0,
    rulesetVariant: state.rulesetVariant,
    blockedByEitrRemoval: false,
    missingPrerequisites,
    satisfiedBy,
    archetypeConflicts: featureRes.conflicts,
  };
}

export interface ScheduledFeatPick {
  readonly feat: FeatDefinition;
  readonly takenLevel: number;
  readonly selectionOrder?: number;
  readonly choiceValue?: string;
}

export interface ScheduleValidationOptions {
  readonly checkFeat?: (
    feat: FeatDefinition,
    state: ActorPrerequisiteState,
  ) => PrerequisiteCheckResult;
}

export interface ScheduleValidationResult {
  readonly legal: boolean;
  readonly hasCycle: boolean;
  readonly cycleNodes: readonly string[];
  readonly results: readonly PrerequisiteCheckResult[];
}

function getActivePrerequisiteClauses(
  feat: FeatDefinition,
  variant: RulesetVariant,
): readonly PrerequisiteClause[] {
  return variant === "eitr_2021" && feat.eitrPrerequisites !== undefined
    ? feat.eitrPrerequisites
    : feat.prerequisites;
}

function extractRequiredFeatIds(clauses: readonly PrerequisiteClause[]): string[] {
  const out: string[] = [];
  for (const c of clauses) {
    if (c.kind === "feat") {
      out.push(normalizeFeatId(c.featId));
    } else if (c.kind === "all-of" || c.kind === "any-of") {
      out.push(...extractRequiredFeatIds(c.clauses));
    }
  }
  return out;
}

/**
 * Validates an entire level-by-level feat schedule for DAG acyclicity, chronological
 * prerequisite ordering, `1 <= takenLevel <= 20` bounds, duplicate non-repeatable rejection,
 * distinct non-empty choice enforcement (`requiresDistinctChoice`), archetype conflicts,
 * and strict ruleset-scoped edge extraction (1PP vs EitR 2021).
 */
export function validateFeatSchedule(
  picks: readonly ScheduledFeatPick[],
  stateAtLevel: (level: number, priorFeats: readonly string[]) => ActorPrerequisiteState,
  options: ScheduleValidationOptions = {},
): ScheduleValidationResult {
  const checkFeatFn = options.checkFeat ?? checkFeatPrerequisites;

  // Determine ruleset variant per pick for strict ruleset-scoped edge extraction
  const variantForPick = (pick: ScheduledFeatPick): RulesetVariant => {
    const safeLvl = Number.isInteger(pick.takenLevel)
      ? Math.max(1, Math.min(20, pick.takenLevel))
      : 1;
    return stateAtLevel(safeLvl, []).rulesetVariant;
  };

  // 1. Check feat dependency graph for cycles (DFS using ruleset-scoped edges ONLY).
  const adj = new Map<string, string[]>();
  const allNodes = new Set<string>();
  for (const pick of picks) {
    const id = normalizeFeatId(pick.feat.id);
    allNodes.add(id);
    const activeClauses = getActivePrerequisiteClauses(pick.feat, variantForPick(pick));
    const deps = extractRequiredFeatIds(activeClauses);
    const prev = adj.get(id);
    if (prev) {
      for (const d of deps) {
        if (!prev.includes(d)) prev.push(d);
      }
    } else {
      adj.set(id, deps);
    }
  }

  const visitState = new Map<string, 0 | 1 | 2>();
  const cycleNodes: string[] = [];
  let hasCycle = false;

  const dfs = (node: string, stack: string[]) => {
    visitState.set(node, 1);
    stack.push(node);
    for (const dep of adj.get(node) ?? []) {
      if (!allNodes.has(dep)) continue;
      const st = visitState.get(dep) ?? 0;
      if (st === 1) {
        hasCycle = true;
        const idx = stack.indexOf(dep);
        if (idx >= 0) {
          for (const cyc of stack.slice(idx)) {
            if (!cycleNodes.includes(cyc)) cycleNodes.push(cyc);
          }
        }
      } else if (st === 0) {
        dfs(dep, stack);
      }
    }
    stack.pop();
    visitState.set(node, 2);
  };

  for (const node of allNodes) {
    if ((visitState.get(node) ?? 0) === 0) {
      dfs(node, []);
    }
  }

  // 2. Group picks by takenLevel (strict ascending chronological order).
  // Within the same level:
  // - If explicit distinct selectionOrder values are given, preserve exact selectionOrder.
  // - Otherwise, topologically sort same-level picks using ONLY active ruleset-scoped dependencies.
  const indexedPicks = picks.map((pick, idx) => ({ pick, idx }));
  const byLevel = new Map<number, Array<{ pick: ScheduledFeatPick; idx: number }>>();
  for (const item of indexedPicks) {
    const list = byLevel.get(item.pick.takenLevel);
    if (list) list.push(item);
    else byLevel.set(item.pick.takenLevel, [item]);
  }

  const ordered: ScheduledFeatPick[] = [];
  const sortedLevels = [...byLevel.keys()].sort((a, b) => a - b);
  for (const lvl of sortedLevels) {
    const group = byLevel.get(lvl)!;
    const hasExplicitOrdering =
      group.length > 1 &&
      group.every((g) => g.pick.selectionOrder !== undefined) &&
      new Set(group.map((g) => g.pick.selectionOrder)).size === group.length;

    if (hasExplicitOrdering) {
      group.sort((a, b) => (a.pick.selectionOrder ?? 0) - (b.pick.selectionOrder ?? 0));
      for (const g of group) ordered.push(g.pick);
      continue;
    }

    // Topological sort within the same takenLevel (Kahn's algorithm, ruleset-scoped edges ONLY)
    const sameLevelIds = new Set(group.map((g) => normalizeFeatId(g.pick.feat.id)));
    const inDegree = new Map<number, number>();
    const dependentsByFeatId = new Map<string, number[]>();

    for (const item of group) {
      const id = normalizeFeatId(item.pick.feat.id);
      const activeDeps = extractRequiredFeatIds(
        getActivePrerequisiteClauses(item.pick.feat, variantForPick(item.pick)),
      );
      const uniqueSameLevelDeps = new Set(
        activeDeps.filter((d) => d !== id && sameLevelIds.has(d)),
      );
      inDegree.set(item.idx, uniqueSameLevelDeps.size);
      for (const depId of uniqueSameLevelDeps) {
        const list = dependentsByFeatId.get(depId);
        if (list) list.push(item.idx);
        else dependentsByFeatId.set(depId, [item.idx]);
      }
    }

    const ready = group
      .filter((item) => (inDegree.get(item.idx) ?? 0) === 0)
      .sort((a, b) => {
        const ordDiff = (a.pick.selectionOrder ?? 0) - (b.pick.selectionOrder ?? 0);
        return ordDiff !== 0 ? ordDiff : a.idx - b.idx;
      });
    const emittedIdx = new Set<number>();

    while (ready.length > 0) {
      const next = ready.shift()!;
      if (emittedIdx.has(next.idx)) continue;
      emittedIdx.add(next.idx);
      ordered.push(next.pick);
      const nextId = normalizeFeatId(next.pick.feat.id);
      for (const depIdx of dependentsByFeatId.get(nextId) ?? []) {
        const deg = (inDegree.get(depIdx) ?? 1) - 1;
        inDegree.set(depIdx, deg);
        if (deg === 0) {
          const depItem = group.find((g) => g.idx === depIdx);
          if (depItem && !emittedIdx.has(depItem.idx)) {
            ready.push(depItem);
            ready.sort((a, b) => {
              const ordDiff = (a.pick.selectionOrder ?? 0) - (b.pick.selectionOrder ?? 0);
              return ordDiff !== 0 ? ordDiff : a.idx - b.idx;
            });
          }
        }
      }
    }

    // Append any remaining cyclic picks in deterministic order so their missing prereqs are reported.
    for (const item of group) {
      if (!emittedIdx.has(item.idx)) {
        ordered.push(item.pick);
      }
    }
  }

  const priorFeats: string[] = [];
  const results: PrerequisiteCheckResult[] = [];
  const seenFeatCounts = new Map<string, number>();
  const seenDistinctChoices = new Map<string, Set<string>>();

  for (const pick of ordered) {
    const normId = normalizeFeatId(pick.feat.id);
    const prevCount = seenFeatCounts.get(normId) ?? 0;
    const state = stateAtLevel(pick.takenLevel, priorFeats);
    const baseRes = checkFeatFn(pick.feat, state);
    const extraErrors: string[] = [];

    // 1. Taken level bounds: 1 <= takenLevel <= 20 (FeatSchedule.lean)
    if (!Number.isInteger(pick.takenLevel) || pick.takenLevel < 1 || pick.takenLevel > 20) {
      extraErrors.push(
        `Feat "${pick.feat.name}" takenLevel must be an integer between 1 and 20 (got ${pick.takenLevel}).`,
      );
    }

    // 2. firstLevelOnly check
    if (pick.feat.firstLevelOnly && pick.takenLevel > 1) {
      extraErrors.push(
        `${pick.feat.name} can only be taken at 1st level (taken at level ${pick.takenLevel}).`,
      );
    }

    // 3. Duplicate non-repeatable feat rejection (CRB p. 112; FeatSchedule.lean noDuplicateNonRepeatable)
    if (prevCount >= 1 && pick.feat.repeatable !== true) {
      extraErrors.push(
        `Duplicate non-repeatable feat "${pick.feat.name}" (${normId}) cannot be taken multiple times.`,
      );
    }

    // 4. Distinct non-empty choice enforcement for requiresDistinctChoice feats
    if (pick.feat.requiresDistinctChoice === true) {
      const stateFallbackChoice = state.ownedFeatChoices?.[normId]?.[prevCount];
      const rawChoice = pick.choiceValue !== undefined ? pick.choiceValue : stateFallbackChoice;
      const normChoice = rawChoice !== undefined ? normalizeChoiceSlug(rawChoice) : "";
      if (!normChoice) {
        extraErrors.push(
          `Feat "${pick.feat.name}" (${normId}) requires a non-empty distinct choice selection.`,
        );
      } else {
        let choiceSet = seenDistinctChoices.get(normId);
        if (!choiceSet) {
          choiceSet = new Set<string>();
          seenDistinctChoices.set(normId, choiceSet);
        }
        if (choiceSet.has(normChoice)) {
          extraErrors.push(
            `Duplicate choice "${rawChoice}" for feat "${pick.feat.name}" (${normId}); each pick requires a distinct choice.`,
          );
        } else {
          choiceSet.add(normChoice);
        }
      }
    }

    if (extraErrors.length > 0) {
      results.push({
        ...baseRes,
        legal: false,
        missingPrerequisites: [...baseRes.missingPrerequisites, ...extraErrors],
      });
    } else {
      results.push(baseRes);
    }

    seenFeatCounts.set(normId, prevCount + 1);
    priorFeats.push(normId);
  }

  return {
    legal: !hasCycle && results.every((r) => r.legal),
    hasCycle,
    cycleNodes,
    results,
  };
}

/**
 * OO facade over the pure PF1e PrerequisiteDAG engine.
 */
export class PrerequisiteDAG {
  static readonly EITR_REMOVED_FEAT_IDS = EITR_REMOVED_FEAT_IDS;
  static readonly EITR_WEAPON_GROUP_SCOPED_FEATS = EITR_WEAPON_GROUP_SCOPED_FEATS;
  static readonly EITR_FEAT_ALIASES = EITR_FEAT_ALIASES;
  static readonly BASE_CLASS_FEATURE_UNLOCKS = BASE_CLASS_FEATURE_UNLOCKS;

  static normalizeFeatId = normalizeFeatId;
  static normalizeClassTag = normalizeClassTag;
  static isEitrRemovedFeat = isEitrRemovedFeat;
  static isEitrUniversalPrereqSatisfied = isEitrUniversalPrereqSatisfied;
  static parseAlignmentRequirement = parseAlignmentRequirement;
  static resolveClassFeaturesWithArchetypes = resolveClassFeaturesWithArchetypes;
  static computeClassFeaturesForBuild = computeClassFeaturesForBuild;
  static computeEffectiveFighterLevel = computeEffectiveFighterLevel;
  static computeAutoGrantedProficienciesAndFeats = computeAutoGrantedProficienciesAndFeats;
  static check = checkFeatPrerequisites;
  static validateSchedule = validateFeatSchedule;

  check(feat: FeatDefinition, state: ActorPrerequisiteState): PrerequisiteCheckResult {
    return checkFeatPrerequisites(feat, state);
  }

  validateSchedule(
    picks: readonly ScheduledFeatPick[],
    stateAtLevel: (level: number, priorFeats: readonly string[]) => ActorPrerequisiteState,
  ): ScheduleValidationResult {
    return validateFeatSchedule(picks, stateAtLevel);
  }
}
