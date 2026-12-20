/**
 * PF1e-Next Encounter-by-Encounter Adventure Path Automation Assembler.
 *
 * Local user-side pipeline operating strictly on local user-supplied or OGL/SRD
 * statblocks, local map image paths/wall definitions, and local/royalty-free
 * audio references. Never embeds or redistributes copyrighted Adventure Path
 * prose, commercial maps, or copyrighted audio.
 *
 * Produces a complete Foundry v14 Scene + Actor + Playlist Encounter Package:
 *   { scene, actors, playlist, journalNotes, preflightReport }
 *
 * Library exports:
 *   - assembleEncounterPackage(manifest, options)
 *   - validateEncounterManifest(manifest, options)
 *   - resolveEncounterMap(mapConfig)
 *   - EncounterManifestValidationError
 *
 * CLI usage:
 *   node tools/ap_encounter_assembler.mjs --input <manifest.json> --output <out.json>
 *
 * Provenance: original_book_verified: false.
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { MIGRATION_SCHEMA_VERSION, SYSTEM_ID } from "../module/const.mjs";

export const ASSEMBLER_VERSION = "1.0.0";
export const PF1_NEXT_SYSTEM_ID = SYSTEM_ID;
export const FOUNDRY_CORE_VERSION = "14.370";
export const PF1_NEXT_SYSTEM_VERSION = MIGRATION_SCHEMA_VERSION;

/**
 * Valid Foundry v14 WallDocument enum values.
 */
export const WALL_ENUMS = Object.freeze({
  move: new Set([0, 20]),
  sense: new Set([0, 10, 20, 30, 40]),
  door: new Set([0, 1, 2]),
  doorState: new Set([0, 1, 2]),
  dir: new Set([0, 1, 2]),
});

/**
 * Named Foundry v14 scene lighting and vision presets.
 */
export const LIGHTING_PRESETS = Object.freeze({
  "bright-daylight": {
    darknessLevel: 0,
    tokenVision: true,
    globalLightEnabled: true,
    globalLightBright: true,
    globalLightAlpha: 0.5,
  },
  twilight: {
    darknessLevel: 0.35,
    tokenVision: true,
    globalLightEnabled: true,
    globalLightBright: false,
    globalLightAlpha: 0.35,
  },
  "dim-cavern": {
    darknessLevel: 0.65,
    tokenVision: true,
    globalLightEnabled: false,
    globalLightBright: false,
    globalLightAlpha: 0.2,
  },
  "torchlit-dungeon": {
    darknessLevel: 0.85,
    tokenVision: true,
    globalLightEnabled: false,
    globalLightBright: false,
    globalLightAlpha: 0.15,
  },
  "pitch-dark": {
    darknessLevel: 1,
    tokenVision: true,
    globalLightEnabled: false,
    globalLightBright: false,
    globalLightAlpha: 0,
  },
  custom: {
    darknessLevel: 0.5,
    tokenVision: true,
    globalLightEnabled: false,
    globalLightBright: false,
    globalLightAlpha: 0.25,
  },
});

const PLAYLIST_CATEGORIES = new Set([
  "ambient",
  "combat",
  "boss",
  "tension",
  "exploration",
  "victory",
]);

const PLAYLIST_CHANNELS = new Set([
  "music",
  "environment",
  "interface",
]);

const SIZE_FOOTPRINT_MAP = Object.freeze({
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

/**
 * PF1e CRB Table 12-1 XP Awards by CR (OGL v1.0a SRD math).
 */
const CR_TO_XP_TABLE = Object.freeze([
  { cr: 0.125, xp: 50 },
  { cr: 0.1667, xp: 65 },
  { cr: 0.25, xp: 100 },
  { cr: 0.3333, xp: 135 },
  { cr: 0.5, xp: 200 },
  { cr: 1, xp: 400 },
  { cr: 2, xp: 600 },
  { cr: 3, xp: 800 },
  { cr: 4, xp: 1_200 },
  { cr: 5, xp: 1_600 },
  { cr: 6, xp: 2_400 },
  { cr: 7, xp: 3_200 },
  { cr: 8, xp: 4_800 },
  { cr: 9, xp: 6_400 },
  { cr: 10, xp: 9_600 },
  { cr: 11, xp: 12_800 },
  { cr: 12, xp: 19_200 },
  { cr: 13, xp: 25_600 },
  { cr: 14, xp: 38_400 },
  { cr: 15, xp: 51_200 },
  { cr: 16, xp: 76_800 },
  { cr: 17, xp: 102_400 },
  { cr: 18, xp: 153_600 },
  { cr: 19, xp: 204_800 },
  { cr: 20, xp: 307_200 },
  { cr: 21, xp: 409_600 },
  { cr: 22, xp: 614_400 },
  { cr: 23, xp: 819_200 },
  { cr: 24, xp: 1_228_800 },
  { cr: 25, xp: 1_638_400 },
]);

/**
 * Built-in OGL v1.0a SRD Bestiary statblock seeds (strictly OGL mechanics, zero Paizo PI).
 */
export const OGL_BESTIARY_CATALOG = Object.freeze({
  goblin: {
    name: "Goblin Warrior",
    cr: 0.3333,
    size: "sm",
    ctype: "humanoid",
    alignment: "NE",
    hp: 6,
    ac: 16,
    touchAc: 13,
    flatFootedAc: 14,
    bab: 1,
    init: 6,
    speed: { land: 30, fly: 0 },
    senses: { dv: 60 },
    abilities: { str: 11, dex: 15, con: 12, int: 10, wis: 9, cha: 6 },
    saves: { fort: 3, ref: 2, will: -1 },
    attacks: [
      { name: "Short Sword", atk: 2, damageDice: "1d4", damageType: "piercing", critRangeMin: 19, critMult: 2, isRanged: false },
      { name: "Shortbow", atk: 4, damageDice: "1d4", damageType: "piercing", critRangeMin: 20, critMult: 3, isRanged: true },
    ],
    feats: ["Improved Initiative"],
    tactics: "Uses Stealth and cover to ambush targets before closing with flanking allies.",
    license: "OGL-1.0a",
    original_book_verified: false,
  },
  "goblin-commando": {
    name: "Goblin Commando",
    cr: 1,
    size: "sm",
    ctype: "humanoid",
    alignment: "NE",
    hp: 12,
    ac: 17,
    touchAc: 14,
    flatFootedAc: 14,
    bab: 1,
    init: 3,
    speed: { land: 30, fly: 0 },
    senses: { dv: 60 },
    abilities: { str: 12, dex: 17, con: 13, int: 8, wis: 10, cha: 8 },
    saves: { fort: 3, ref: 5, will: 0 },
    attacks: [
      { name: "Horsechopper", atk: 3, damageDice: "1d8+1", damageType: "piercing", critRangeMin: 20, critMult: 3, isRanged: false, isReach: true },
      { name: "Shortbow", atk: 5, damageDice: "1d4", damageType: "piercing", critRangeMin: 20, critMult: 3, isRanged: true },
    ],
    feats: ["Mounted Combat"],
    tactics: "Holds choke points with reach weapon while covering allied skirmishers.",
    license: "OGL-1.0a",
    original_book_verified: false,
  },
  "goblin-alchemist": {
    name: "Goblin Alchemist",
    cr: 2,
    size: "sm",
    ctype: "humanoid",
    alignment: "NE",
    hp: 21,
    ac: 18,
    touchAc: 15,
    flatFootedAc: 14,
    bab: 2,
    init: 4,
    speed: { land: 30, fly: 0 },
    senses: { dv: 60 },
    abilities: { str: 8, dex: 18, con: 13, int: 14, wis: 10, cha: 6 },
    saves: { fort: 4, ref: 7, will: 1 },
    attacks: [
      { name: "Fire Bomb", atk: 8, damageDice: "2d6+2", damageType: "fire", critRangeMin: 20, critMult: 2, isRanged: true, isTouch: true, saveDc: 13, saveType: "ref" },
      { name: "Dagger", atk: 2, damageDice: "1d3-1", damageType: "piercing", critRangeMin: 19, critMult: 2, isRanged: false },
    ],
    spells: [
      { name: "Shield Extract", level: 1, category: "buff", dc: 13, saveType: "none" },
      { name: "Bomber's Eye", level: 1, category: "buff", dc: 13, saveType: "none" },
    ],
    feats: ["Point-Blank Shot", "Throw Anything"],
    tactics: "Lob fire bombs from elevated terrain at clustered frontliners.",
    license: "OGL-1.0a",
    original_book_verified: false,
  },
  "goblin-warchief": {
    name: "Goblin Warchief",
    cr: 4,
    size: "sm",
    ctype: "humanoid",
    alignment: "NE",
    hp: 49,
    ac: 20,
    touchAc: 14,
    flatFootedAc: 17,
    bab: 5,
    init: 7,
    speed: { land: 30, fly: 0 },
    senses: { dv: 60 },
    abilities: { str: 16, dex: 16, con: 16, int: 10, wis: 12, cha: 10 },
    saves: { fort: 7, ref: 4, will: 2 },
    attacks: [
      { name: "+1 Dogslicer", atk: 10, damageDice: "1d4+6", damageType: "slashing", critRangeMin: 19, critMult: 2, isRanged: false, enh: 1 },
    ],
    dr: [{ value: 2, bypassLogic: "none", bypassTraits: [] }],
    feats: ["Power Attack", "Weapon Focus", "Improved Initiative", "Toughness"],
    tactics: "Leads the boss sanctum defense, focusing casters who break formation.",
    license: "OGL-1.0a",
    original_book_verified: false,
  },
  orc: {
    name: "Orc Warrior",
    cr: 0.3333,
    size: "med",
    ctype: "humanoid",
    alignment: "CE",
    hp: 6,
    ac: 13,
    touchAc: 10,
    flatFootedAc: 13,
    bab: 1,
    init: 0,
    speed: { land: 30, fly: 0 },
    senses: { dv: 60 },
    abilities: { str: 17, dex: 11, con: 12, int: 7, wis: 8, cha: 6 },
    saves: { fort: 3, ref: 0, will: -1 },
    attacks: [
      { name: "Falchion", atk: 5, damageDice: "2d4+4", damageType: "slashing", critRangeMin: 18, critMult: 2, isRanged: false },
    ],
    feats: ["Weapon Focus"],
    tactics: "Charges nearest foe immediately and fights through ferocity.",
    license: "OGL-1.0a",
    original_book_verified: false,
  },
  wolf: {
    name: "Wolf",
    cr: 1,
    size: "med",
    ctype: "animal",
    alignment: "N",
    hp: 13,
    ac: 14,
    touchAc: 12,
    flatFootedAc: 12,
    bab: 1,
    init: 2,
    speed: { land: 50, fly: 0 },
    senses: { ll: true, scent: true },
    abilities: { str: 13, dex: 15, con: 15, int: 2, wis: 12, cha: 6 },
    saves: { fort: 5, ref: 5, will: 1 },
    attacks: [
      { name: "Bite", atk: 2, damageDice: "1d6+1", damageType: "piercing", critRangeMin: 20, critMult: 2, isRanged: false, hasTrip: true },
    ],
    feats: ["Skill Focus (Perception)"],
    tactics: "Flanks with pack allies and attempts free Trip on bite hits.",
    license: "OGL-1.0a",
    original_book_verified: false,
  },
  skeleton: {
    name: "Human Skeleton",
    cr: 0.3333,
    size: "med",
    ctype: "undead",
    alignment: "NE",
    hp: 4,
    ac: 16,
    touchAc: 12,
    flatFootedAc: 14,
    bab: 0,
    init: 6,
    speed: { land: 30, fly: 0 },
    senses: { dv: 60 },
    abilities: { str: 15, dex: 14, con: 10, int: 0, wis: 10, cha: 10 },
    saves: { fort: 0, ref: 2, will: 2 },
    dr: [{ value: 5, bypassLogic: "or", bypassTraits: ["bludgeoning"] }],
    immunities: ["cold", "mind_affecting"],
    attacks: [
      { name: "Broken Scimitar", atk: 0, damageDice: "1d6", damageType: "slashing", critRangeMin: 18, critMult: 2, isRanged: false },
    ],
    feats: ["Improved Initiative"],
    tactics: "Mindless guardian advancing toward the nearest living intruder.",
    license: "OGL-1.0a",
    original_book_verified: false,
  },
  ogre: {
    name: "Ogre",
    cr: 3,
    size: "lg",
    ctype: "humanoid",
    alignment: "CE",
    hp: 30,
    ac: 17,
    touchAc: 8,
    flatFootedAc: 17,
    bab: 3,
    init: -1,
    speed: { land: 40, fly: 0 },
    senses: { dv: 60, ll: true },
    abilities: { str: 21, dex: 8, con: 15, int: 6, wis: 10, cha: 7 },
    saves: { fort: 6, ref: 0, will: 3 },
    attacks: [
      { name: "Greatclub", atk: 7, damageDice: "2d8+7", damageType: "bludgeoning", critRangeMin: 20, critMult: 2, isRanged: false, isReach: true },
    ],
    feats: ["Iron Will", "Toughness"],
    tactics: "Uses 10-foot reach to punish approaching melee combatants.",
    license: "OGL-1.0a",
    original_book_verified: false,
  },
});

/**
 * Error thrown by `assembleEncounterPackage` when the input manifest fails validation.
 */
export class EncounterManifestValidationError extends Error {
  /**
   * Constructs a structured validation error for invalid encounter manifests.
   *
   * @param {string} message
   * @param {object} validation
   */
  constructor(message, validation) {
    super(message);
    this.name = "EncounterManifestValidationError";
    this.validation = validation;
    this.errors = validation.errors;
  }
}

/* -------------------------------------------------------------------------- */
/*  Deterministic Utility Functions                                           */
/* -------------------------------------------------------------------------- */

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deterministicId(seed) {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  let h1 = 0x811c_9dc5;
  let h2 = 0x9e37_79b9;
  for (let i = 0; i < seed.length; i += 1) {
    const ch = seed.codePointAt(i) ?? 0;
    h1 = Math.imul(h1 ^ ch, 0x0100_0193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i * 31), 0x85eb_ca6b) >>> 0;
  }
  let out = "";
  for (let i = 0; i < 16; i += 1) {
    h1 = (Math.imul(h1, 1_664_525) + 1_013_904_223) >>> 0;
    h2 = (Math.imul(h2, 22_695_477) + 1) >>> 0;
    const idx = ((h1 ^ (h2 >>> (i % 13))) >>> 0) % alphabet.length;
    out += alphabet.charAt(idx);
  }
  return out;
}

function slugify(value) {
  return String(value ?? "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "") || "encounter";
}

function isRemoteUrl(src) {
  return typeof src === "string" && /^https?:\/\//i.test(src.trim());
}

function parseCrValue(rawCr) {
  if (typeof rawCr === "number" && Number.isFinite(rawCr) && rawCr >= 0) {
    return rawCr;
  }
  if (typeof rawCr === "string") {
    const trimmed = rawCr.trim();
    if (trimmed.includes("/")) {
      const [numStr, denStr] = trimmed.split("/");
      const num = Number.parseFloat(numStr);
      const den = Number.parseFloat(denStr);
      if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
        return num / den;
      }
    }
    const parsed = Number.parseFloat(trimmed);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return 1;
}

function crToXp(crValue) {
  const cr = parseCrValue(crValue);
  let best = CR_TO_XP_TABLE[0];
  let bestDiff = Math.abs(cr - best.cr);
  for (const row of CR_TO_XP_TABLE) {
    const diff = Math.abs(cr - row.cr);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = row;
    }
  }
  return best.xp;
}

function xpToEffectiveCr(totalXp) {
  if (totalXp <= 0) return 0;
  let matched = CR_TO_XP_TABLE[0];
  for (const row of CR_TO_XP_TABLE) {
    if (totalXp >= row.xp) {
      matched = row;
    }
    else {
      const prevXp = matched.xp;
      const frac = (totalXp - prevXp) / Math.max(1, row.xp - prevXp);
      return Math.round((matched.cr + frac * (row.cr - matched.cr)) * 10) / 10;
    }
  }
  return matched.cr;
}

function normalizeWallInput(rawWall) {
  const kind = typeof rawWall.kind === "string" ? rawWall.kind.trim().toLowerCase() : null;
  let move = rawWall.move;
  let sight = rawWall.sight ?? rawWall.sense;
  let light = rawWall.light ?? rawWall.sense;
  let sound = rawWall.sound ?? rawWall.sense;
  let door = rawWall.door;
  let ds = rawWall.ds;
  const dir = rawWall.dir;

  switch (kind) {
    case "door":
      move = move ?? 20;
      sight = sight ?? 20;
      light = light ?? 20;
      sound = sound ?? 20;
      door = door ?? 1;
      ds = ds ?? 0;
      break;
    case "secret-door":
      move = move ?? 20;
      sight = sight ?? 20;
      light = light ?? 20;
      sound = sound ?? 20;
      door = door ?? 2;
      ds = ds ?? 0;
      break;
    case "terrain":
      move = move ?? 20;
      sight = sight ?? 10;
      light = light ?? 10;
      sound = sound ?? 0;
      door = door ?? 0;
      ds = ds ?? 0;
      break;
    case "window":
      move = move ?? 20;
      sight = sight ?? 0;
      light = light ?? 0;
      sound = sound ?? 20;
      door = door ?? 0;
      ds = ds ?? 0;
      break;
    case "ethereal":
      move = move ?? 0;
      sight = sight ?? 20;
      light = light ?? 20;
      sound = sound ?? 0;
      door = door ?? 0;
      ds = ds ?? 0;
      break;
    default:
      break;
  }

  return {
    c: rawWall.c,
    move: move ?? 20,
    sight: sight ?? 20,
    light: light ?? 20,
    sound: sound ?? 20,
    door: door ?? 0,
    ds: ds ?? 0,
    dir: dir ?? 0,
    kind,
  };
}

function resolveSpawnPixelCoords(spawn, gridSize) {
  const hasPixelX = typeof spawn.x === "number" && Number.isFinite(spawn.x);
  const hasPixelY = typeof spawn.y === "number" && Number.isFinite(spawn.y);
  if (hasPixelX && hasPixelY) {
    return { x: spawn.x, y: spawn.y };
  }
  const hasGridX = typeof spawn.gridX === "number" && Number.isFinite(spawn.gridX);
  const hasGridY = typeof spawn.gridY === "number" && Number.isFinite(spawn.gridY);
  if (hasGridX && hasGridY) {
    return { x: spawn.gridX * gridSize, y: spawn.gridY * gridSize };
  }
  return { x: NaN, y: NaN };
}

/* -------------------------------------------------------------------------- */
/*  Map Official-vs-Community Upgrade Resolver                                */
/* -------------------------------------------------------------------------- */

/**
 * Resolves official-vs-community map preference for a local encounter manifest.
 * When `preferCommunityUpgrade` is true (default), prefers a grid-aligned,
 * higher-DPI (or higher-resolution) local community map when both references
 * exist, falling back cleanly to the official map or a generated tactical grid.
 *
 * @param {object} mapConfig
 * @returns {object}
 */
export function resolveEncounterMap(mapConfig) {
  const cfg = isPlainObject(mapConfig) ? mapConfig : {};
  const preferCommunity = cfg.preferCommunityUpgrade !== false;
  const defaultWidth = typeof cfg.width === "number" && cfg.width > 0 ? cfg.width : 2_400;
  const defaultHeight = typeof cfg.height === "number" && cfg.height > 0 ? cfg.height : 1_800;
  const defaultGridSize = typeof cfg.gridSize === "number" && cfg.gridSize > 0 ? cfg.gridSize : 100;

  const normalizeCandidate = (raw, variant) => {
    if (!isPlainObject(raw)) return null;
    if (raw.available === false) return null;
    const src = typeof raw.src === "string" ? raw.src.trim() : "";
    if (!src) return null;
    const gridSize = typeof raw.gridSize === "number" && raw.gridSize > 0 ? raw.gridSize : defaultGridSize;
    const width = typeof raw.width === "number" && raw.width > 0 ? raw.width : defaultWidth;
    const height = typeof raw.height === "number" && raw.height > 0 ? raw.height : defaultHeight;
    const dpi = typeof raw.dpi === "number" && raw.dpi > 0 ? raw.dpi : gridSize;
    const gridAligned = raw.gridAligned !== false;
    return {
      variant,
      src,
      width,
      height,
      gridSize,
      dpi,
      gridAligned,
      padding: typeof raw.padding === "number" && raw.padding >= 0 ? raw.padding : 0,
      creator: typeof raw.creator === "string" ? raw.creator : null,
      license: typeof raw.license === "string" ? raw.license : "local-user-asset",
      preferred: Boolean(raw.preferred),
    };
  };

  const officialCandidate = normalizeCandidate(cfg.official, "official");
  const communityList = [];
  const primaryCommunity = normalizeCandidate(cfg.community, "community");
  if (primaryCommunity) communityList.push(primaryCommunity);
  if (Array.isArray(cfg.communityCandidates)) {
    for (const item of cfg.communityCandidates) {
      const normalized = normalizeCandidate(item, "community");
      if (normalized) communityList.push(normalized);
    }
  }

  // Pick best grid-aligned community candidate by DPI, then total pixels
  communityList.sort((a, b) => {
    if (a.gridAligned !== b.gridAligned) return a.gridAligned ? -1 : 1;
    if (b.dpi !== a.dpi) return b.dpi - a.dpi;
    return (b.width * b.height) - (a.width * a.height);
  });
  const bestCommunity = communityList[0] ?? null;

  let chosen = null;
  let fallbackUsed = false;
  let reason = "";

  if (preferCommunity && bestCommunity) {
    if (!officialCandidate) {
      chosen = bestCommunity;
      reason = "Selected local community map (no official map provided).";
    }
    else if (
      bestCommunity.gridAligned
      && (
        bestCommunity.dpi > officialCandidate.dpi
        || bestCommunity.gridSize > officialCandidate.gridSize
        || (bestCommunity.width * bestCommunity.height) > (officialCandidate.width * officialCandidate.height)
        || bestCommunity.preferred
      )
    ) {
      chosen = bestCommunity;
      reason = `Selected higher-quality grid-aligned community map (${bestCommunity.dpi} DPI vs official ${officialCandidate.dpi} DPI).`;
    }
    else {
      chosen = officialCandidate;
      fallbackUsed = true;
      reason = bestCommunity.gridAligned
        ? `Kept official map (${officialCandidate.dpi} DPI >= community ${bestCommunity.dpi} DPI).`
        : "Kept official map because community map is not grid-aligned.";
    }
  }
  else if (officialCandidate) {
    chosen = officialCandidate;
    reason = preferCommunity
      ? "Selected official map (no local community upgrade available)."
      : "Selected official map per preferCommunityUpgrade=false.";
  }
  else if (bestCommunity) {
    chosen = bestCommunity;
    fallbackUsed = true;
    reason = "Fell back to local community map because official map was unavailable.";
  }

  if (!chosen) {
    return {
      selectedVariant: "generated-tactical-grid",
      src: null,
      width: defaultWidth,
      height: defaultHeight,
      gridSize: defaultGridSize,
      dpi: defaultGridSize,
      gridAligned: true,
      padding: 0,
      fallbackUsed: true,
      reason: "No local official or community map image available; generated clean tactical grid fallback.",
      officialCandidate: null,
      communityCandidate: null,
      original_book_verified: false,
    };
  }

  return {
    selectedVariant: chosen.variant,
    src: chosen.src,
    width: chosen.width,
    height: chosen.height,
    gridSize: chosen.gridSize,
    dpi: chosen.dpi,
    gridAligned: chosen.gridAligned,
    padding: chosen.padding,
    fallbackUsed,
    reason,
    officialCandidate,
    communityCandidate: bestCommunity,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  Manifest Validator                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Validates an Encounter Manifest JSON before assembly: checks top-level fields,
 * actors/statblocks, map bounds, wall geometry & Foundry v14 enums, lighting and
 * vision presets, elevation regions, token spawn references & grid alignment,
 * and playlist track schemas.
 *
 * @param {object} manifest
 * @param {object} [options]
 * @returns {object}
 */
export function validateEncounterManifest(manifest, options = {}) {
  const errors = [];
  const warnings = [];
  const strictGridAlignment = Boolean(options.strictGridAlignment);

  const addError = (code, pathStr, message) => {
    errors.push({ code, path: pathStr, severity: "error", message });
  };
  const addWarning = (code, pathStr, message) => {
    warnings.push({ code, path: pathStr, severity: "warning", message });
  };

  if (!isPlainObject(manifest)) {
    addError("manifest-not-object", "$", "Encounter manifest must be a JSON object.");
    return {
      valid: false,
      errors,
      warnings,
      original_book_verified: false,
      originalBookVerified: false,
    };
  }

  if (typeof manifest.id !== "string" || manifest.id.trim().length === 0) {
    addError("missing-id", "$.id", "Manifest requires a non-empty string 'id'.");
  }
  if (typeof manifest.title !== "string" || manifest.title.trim().length === 0) {
    addError("missing-title", "$.title", "Manifest requires a non-empty string 'title'.");
  }

  // Validate Actors
  const actorDefs = Array.isArray(manifest.actors) ? manifest.actors : null;
  const actorIdSet = new Set();
  if (!actorDefs || actorDefs.length === 0) {
    addError("missing-actors", "$.actors", "Manifest must define at least one encounter actor.");
  }
  else {
    for (let i = 0; i < actorDefs.length; i += 1) {
      const def = actorDefs[i];
      const basePath = `$.actors[${i}]`;
      if (!isPlainObject(def)) {
        addError("actor-not-object", basePath, "Actor definition must be an object.");
        continue;
      }
      const actorRef = typeof def.id === "string" ? def.id.trim() : "";
      if (!actorRef) {
        addError("actor-missing-id", `${basePath}.id`, "Actor definition requires a non-empty 'id'.");
      }
      else if (actorIdSet.has(actorRef)) {
        addError("actor-duplicate-id", `${basePath}.id`, `Duplicate actor id '${actorRef}'.`);
      }
      else {
        actorIdSet.add(actorRef);
      }

      const bestiaryKey = typeof def.bestiaryKey === "string" ? def.bestiaryKey.trim().toLowerCase() : "";
      const hasInlineStatblock = isPlainObject(def.statblock);
      if (!bestiaryKey && !hasInlineStatblock) {
        addError(
          "actor-missing-source",
          basePath,
          `Actor '${actorRef || i}' must provide either a 'bestiaryKey' or an inline 'statblock'.`,
        );
      }
      else if (bestiaryKey && !hasInlineStatblock && !(bestiaryKey in OGL_BESTIARY_CATALOG)) {
        addError(
          "unknown-bestiary-key",
          `${basePath}.bestiaryKey`,
          `Unknown OGL bestiaryKey '${bestiaryKey}' and no inline statblock fallback provided.`,
        );
      }

      if (hasInlineStatblock) {
        const sb = def.statblock;
        if (sb.hp !== undefined && (typeof sb.hp !== "number" || !Number.isFinite(sb.hp) || sb.hp <= 0)) {
          addError("invalid-statblock-hp", `${basePath}.statblock.hp`, "Statblock HP must be a positive finite number.");
        }
        if (sb.ac !== undefined && (typeof sb.ac !== "number" || !Number.isFinite(sb.ac) || sb.ac < 1)) {
          addError("invalid-statblock-ac", `${basePath}.statblock.ac`, "Statblock AC must be >= 1.");
        }
      }
    }
  }

  // Validate Map, Walls, Lights, Regions, Spawns
  if (isPlainObject(manifest.map)) {
    const mapCfg = manifest.map;
    const resolvedMap = resolveEncounterMap(mapCfg);
    const width = typeof mapCfg.width === "number" ? mapCfg.width : resolvedMap.width;
    const height = typeof mapCfg.height === "number" ? mapCfg.height : resolvedMap.height;
    const gridSize = typeof mapCfg.gridSize === "number" ? mapCfg.gridSize : resolvedMap.gridSize;

    if (!Number.isFinite(width) || width <= 0) {
      addError("invalid-map-width", "$.map.width", "Map width must be a positive finite number.");
    }
    if (!Number.isFinite(height) || height <= 0) {
      addError("invalid-map-height", "$.map.height", "Map height must be a positive finite number.");
    }
    if (!Number.isFinite(gridSize) || gridSize < 16) {
      addError("invalid-grid-size", "$.map.gridSize", "Map gridSize must be a finite number >= 16 pixels.");
    }

    // Check remote URL copyright hygiene warnings on map images
    if (isPlainObject(mapCfg.official) && isRemoteUrl(mapCfg.official.src)) {
      addWarning("remote-asset-url", "$.map.official.src", "Official map uses a remote HTTP(S) URL; keep AP map assets strictly local.");
    }
    if (isPlainObject(mapCfg.community) && isRemoteUrl(mapCfg.community.src)) {
      addWarning("remote-asset-url", "$.map.community.src", "Community map uses a remote HTTP(S) URL; prefer local verified map files.");
    }

    // Lighting preset validation
    const preset = mapCfg.lightingPreset ?? "torchlit-dungeon";
    if (typeof preset !== "string" || !(preset in LIGHTING_PRESETS)) {
      addError(
        "invalid-lighting-preset",
        "$.map.lightingPreset",
        `Unknown lightingPreset '${String(preset)}'. Valid presets: ${Object.keys(LIGHTING_PRESETS).join(", ")}.`,
      );
    }

    // Wall geometry & enum validation
    const validBoundsWidth = Number.isFinite(width) && width > 0 ? Math.max(width, resolvedMap.width) : resolvedMap.width;
    const validBoundsHeight = Number.isFinite(height) && height > 0 ? Math.max(height, resolvedMap.height) : resolvedMap.height;
    const walls = Array.isArray(mapCfg.walls) ? mapCfg.walls : [];
    for (let i = 0; i < walls.length; i += 1) {
      const rawWall = walls[i];
      const wPath = `$.map.walls[${i}]`;
      if (!isPlainObject(rawWall)) {
        addError("wall-not-object", wPath, "Wall definition must be an object.");
        continue;
      }
      const w = normalizeWallInput(rawWall);
      if (!Array.isArray(w.c) || w.c.length !== 4 || w.c.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
        addError("wall-invalid-coords", `${wPath}.c`, "Wall coordinates 'c' must be [x1, y1, x2, y2] of finite numbers.");
        continue;
      }
      const [x1, y1, x2, y2] = w.c;
      if (x1 === x2 && y1 === y2) {
        addError("wall-zero-length", `${wPath}.c`, "Wall segment has zero length.");
      }
      if (x1 < 0 || x2 < 0 || x1 > validBoundsWidth || x2 > validBoundsWidth || y1 < 0 || y2 < 0 || y1 > validBoundsHeight || y2 > validBoundsHeight) {
        addError(
          "wall-out-of-bounds",
          `${wPath}.c`,
          `Wall segment [${w.c.join(", ")}] exceeds map bounds ${validBoundsWidth}x${validBoundsHeight}.`,
        );
      }
      if (!WALL_ENUMS.move.has(w.move)) {
        addError("wall-invalid-move", `${wPath}.move`, `Invalid wall move enum '${String(w.move)}'.`);
      }
      if (!WALL_ENUMS.sense.has(w.sight)) {
        addError("wall-invalid-sight", `${wPath}.sight`, `Invalid wall sight enum '${String(w.sight)}'.`);
      }
      if (!WALL_ENUMS.sense.has(w.light)) {
        addError("wall-invalid-light", `${wPath}.light`, `Invalid wall light enum '${String(w.light)}'.`);
      }
      if (!WALL_ENUMS.sense.has(w.sound)) {
        addError("wall-invalid-sound", `${wPath}.sound`, `Invalid wall sound enum '${String(w.sound)}'.`);
      }
      if (!WALL_ENUMS.door.has(w.door)) {
        addError("wall-invalid-door", `${wPath}.door`, `Invalid wall door enum '${String(w.door)}'.`);
      }
      if (!WALL_ENUMS.doorState.has(w.ds)) {
        addError("wall-invalid-door-state", `${wPath}.ds`, `Invalid wall door state enum '${String(w.ds)}'.`);
      }
      if (w.door === 0 && w.ds !== 0) {
        addError("wall-door-state-on-non-door", `${wPath}.ds`, "Non-door wall (door=0) cannot have non-zero door state (ds).");
      }
      if (!WALL_ENUMS.dir.has(w.dir)) {
        addError("wall-invalid-dir", `${wPath}.dir`, `Invalid wall direction enum '${String(w.dir)}'.`);
      }
    }

    // Light validation
    const lights = Array.isArray(mapCfg.lights) ? mapCfg.lights : [];
    for (let i = 0; i < lights.length; i += 1) {
      const light = lights[i];
      const lPath = `$.map.lights[${i}]`;
      if (!isPlainObject(light)) {
        addError("light-not-object", lPath, "Light definition must be an object.");
        continue;
      }
      if (typeof light.x !== "number" || !Number.isFinite(light.x) || light.x < 0 || light.x > validBoundsWidth) {
        addError("light-out-of-bounds-x", `${lPath}.x`, `Light x=${String(light.x)} is outside [0, ${validBoundsWidth}].`);
      }
      if (typeof light.y !== "number" || !Number.isFinite(light.y) || light.y < 0 || light.y > validBoundsHeight) {
        addError("light-out-of-bounds-y", `${lPath}.y`, `Light y=${String(light.y)} is outside [0, ${validBoundsHeight}].`);
      }
      const dim = Number(light.dim ?? 0);
      const bright = Number(light.bright ?? 0);
      if (!Number.isFinite(dim) || dim < 0) {
        addError("light-invalid-dim", `${lPath}.dim`, "Light dim radius must be >= 0.");
      }
      if (!Number.isFinite(bright) || bright < 0) {
        addError("light-invalid-bright", `${lPath}.bright`, "Light bright radius must be >= 0.");
      }
      if (Number.isFinite(dim) && Number.isFinite(bright) && bright > dim) {
        addError("light-bright-exceeds-dim", lPath, `Light bright radius (${bright}) cannot exceed dim radius (${dim}).`);
      }
      if (light.alpha !== undefined && (typeof light.alpha !== "number" || light.alpha < 0 || light.alpha > 1)) {
        addError("light-invalid-alpha", `${lPath}.alpha`, "Light alpha must be between 0 and 1.");
      }
      if (light.angle !== undefined && (typeof light.angle !== "number" || light.angle <= 0 || light.angle > 360)) {
        addError("light-invalid-angle", `${lPath}.angle`, "Light angle must be in (0, 360].");
      }
    }

    // Elevation / Region validation
    let regions = [];
    if (Array.isArray(mapCfg.elevationZones)) {
      regions = mapCfg.elevationZones;
    }
    else if (Array.isArray(mapCfg.regions)) {
      regions = mapCfg.regions;
    }
    for (let i = 0; i < regions.length; i += 1) {
      const reg = regions[i];
      const rPath = `$.map.elevationZones[${i}]`;
      if (!isPlainObject(reg)) {
        addError("region-not-object", rPath, "Elevation zone must be an object.");
        continue;
      }
      if (reg.elevation !== undefined && (typeof reg.elevation !== "number" || !Number.isFinite(reg.elevation))) {
        addError("region-invalid-elevation", `${rPath}.elevation`, "Elevation must be a finite number.");
      }
      if (typeof reg.x === "number" && (reg.x < 0 || reg.x > validBoundsWidth)) {
        addError("region-out-of-bounds", `${rPath}.x`, "Elevation zone x coordinate is out of map bounds.");
      }
      if (typeof reg.y === "number" && (reg.y < 0 || reg.y > validBoundsHeight)) {
        addError("region-out-of-bounds", `${rPath}.y`, "Elevation zone y coordinate is out of map bounds.");
      }
    }

    // Token Spawn & Grid Alignment validation
    const spawns = Array.isArray(mapCfg.spawns) ? mapCfg.spawns : [];
    for (let i = 0; i < spawns.length; i += 1) {
      const sp = spawns[i];
      const sPath = `$.map.spawns[${i}]`;
      if (!isPlainObject(sp)) {
        addError("spawn-not-object", sPath, "Token spawn must be an object.");
        continue;
      }
      const actorRef = typeof sp.actorRef === "string" ? sp.actorRef.trim() : "";
      if (!actorRef) {
        addError("spawn-missing-actor-ref", `${sPath}.actorRef`, "Token spawn requires 'actorRef'.");
      }
      else if (!actorIdSet.has(actorRef)) {
        addError("spawn-unknown-actor-ref", `${sPath}.actorRef`, `Token spawn references unknown actorRef '${actorRef}'.`);
      }
      const { x, y } = resolveSpawnPixelCoords(sp, gridSize);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        if (x < 0 || y < 0 || x >= validBoundsWidth || y >= validBoundsHeight) {
          addError(
            "spawn-out-of-bounds",
            sPath,
            `Token spawn (${x}, ${y}) is outside map bounds ${validBoundsWidth}x${validBoundsHeight}.`,
          );
        }
        if (Number.isFinite(gridSize) && gridSize > 0 && (x % gridSize !== 0 || y % gridSize !== 0)) {
          const msg = `Token spawn '${sp.name ?? actorRef}' at (${x}, ${y}) is not aligned to ${gridSize}px grid.`;
          if (strictGridAlignment) {
            addError("token-off-grid", sPath, msg);
          }
          else {
            addWarning("token-off-grid", sPath, msg);
          }
        }
      }
      else {
        addError("spawn-missing-coords", sPath, "Token spawn requires finite (x, y) or (gridX, gridY) coordinates.");
      }
    }
  }
  else {
    addError("missing-map", "$.map", "Manifest requires a 'map' configuration object.");
  }

  // Validate Playlist & Track Schemas
  if (manifest.playlist !== undefined) {
    if (isPlainObject(manifest.playlist)) {
      const pl = manifest.playlist;
      if (typeof pl.name !== "string" || pl.name.trim().length === 0) {
        addError("playlist-missing-name", "$.playlist.name", "Playlist requires a non-empty 'name'.");
      }
      const tracks = Array.isArray(pl.tracks) ? pl.tracks : [];
      if (tracks.length === 0) {
        addWarning("playlist-empty", "$.playlist.tracks", "Playlist has no tracks configured.");
      }
      for (let i = 0; i < tracks.length; i += 1) {
        const track = tracks[i];
        const tPath = `$.playlist.tracks[${i}]`;
        if (!isPlainObject(track)) {
          addError("track-not-object", tPath, "Playlist track must be an object.");
          continue;
        }
        if (typeof track.name !== "string" || track.name.trim().length === 0) {
          addError("track-missing-name", `${tPath}.name`, "Playlist track requires a non-empty 'name'.");
        }
        let trackSrc = "";
        if (typeof track.path === "string") {
          trackSrc = track.path.trim();
        }
        else if (typeof track.src === "string") {
          trackSrc = track.src.trim();
        }
        if (!trackSrc) {
          addError("track-missing-path", `${tPath}.path`, "Playlist track requires a non-empty local 'path' or 'src'.");
        }
        else if (isRemoteUrl(trackSrc)) {
          addWarning("remote-audio-url", `${tPath}.path`, `Track '${track.name ?? i}' uses a remote URL; prefer local/royalty-free audio files.`);
        }
        const category = typeof track.category === "string" ? track.category.trim().toLowerCase() : "ambient";
        if (!PLAYLIST_CATEGORIES.has(category)) {
          addError(
            "track-invalid-category",
            `${tPath}.category`,
            `Invalid playlist track category '${category}'. Valid: ${[...PLAYLIST_CATEGORIES].join(", ")}.`,
          );
        }
        if (track.channel !== undefined && (typeof track.channel !== "string" || !PLAYLIST_CHANNELS.has(track.channel))) {
          addError(
            "track-invalid-channel",
            `${tPath}.channel`,
            `Invalid playlist channel '${String(track.channel)}'. Valid: ${[...PLAYLIST_CHANNELS].join(", ")}.`,
          );
        }
        if (track.volume !== undefined && (typeof track.volume !== "number" || !Number.isFinite(track.volume) || track.volume < 0 || track.volume > 1)) {
          addError("track-invalid-volume", `${tPath}.volume`, "Track volume must be a finite number in [0, 1].");
        }
        if (track.fade !== undefined && (typeof track.fade !== "number" || !Number.isFinite(track.fade) || track.fade < 0)) {
          addError("track-invalid-fade", `${tPath}.fade`, "Track fade duration (ms) must be >= 0.");
        }
        if (track.repeat !== undefined && typeof track.repeat !== "boolean") {
          addError("track-invalid-repeat", `${tPath}.repeat`, "Track repeat must be a boolean.");
        }
      }
    }
    else {
      addError("playlist-not-object", "$.playlist", "Playlist must be an object.");
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    original_book_verified: false,
    originalBookVerified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  Actor, Scene, Playlist, Journal & Pre-Flight Builders                     */
/* -------------------------------------------------------------------------- */

function buildEncounterActorDocument(encounterId, actorDef) {
  const bestiaryKey = typeof actorDef.bestiaryKey === "string"
    ? actorDef.bestiaryKey.trim().toLowerCase()
    : null;
  const seed = bestiaryKey && bestiaryKey in OGL_BESTIARY_CATALOG
    ? OGL_BESTIARY_CATALOG[bestiaryKey]
    : null;
  const inline = isPlainObject(actorDef.statblock) ? actorDef.statblock : {};

  const name = String(actorDef.name ?? inline.name ?? seed?.name ?? actorDef.id);
  const cr = parseCrValue(actorDef.cr ?? inline.cr ?? seed?.cr ?? 1);
  const xp = crToXp(cr);
  const size = String(inline.size ?? seed?.size ?? "med").toLowerCase();
  const footprint = SIZE_FOOTPRINT_MAP[size] ?? 1;
  const ctype = String(inline.ctype ?? seed?.ctype ?? "humanoid").toLowerCase();
  const alignment = String(inline.alignment ?? seed?.alignment ?? "NE");

  const abilitiesSrc = {
    str: 10,
    dex: 10,
    con: 10,
    int: 10,
    wis: 10,
    cha: 10,
    ...seed?.abilities,
    ...(isPlainObject(inline.abilities) ? inline.abilities : undefined),
  };
  const abilities = {};
  for (const key of ["str", "dex", "con", "int", "wis", "cha"]) {
    const val = Number(abilitiesSrc[key] ?? 10);
    abilities[key] = { value: val, total: val, mod: Math.floor((val - 10) / 2) };
  }

  const hp = Math.max(1, Math.round(Number(inline.hp ?? seed?.hp ?? 12)));
  const ac = Math.max(1, Math.round(Number(inline.ac ?? seed?.ac ?? 14)));
  const touchAc = Math.max(1, Math.round(Number(inline.touchAc ?? seed?.touchAc ?? Math.min(ac, 10 + abilities.dex.mod))));
  const flatFootedAc = Math.max(1, Math.round(Number(inline.flatFootedAc ?? seed?.flatFootedAc ?? Math.max(10, ac - Math.max(0, abilities.dex.mod)))));
  const bab = Math.round(Number(inline.bab ?? seed?.bab ?? Math.max(1, Math.floor(cr))));
  const init = Math.round(Number(inline.init ?? seed?.init ?? abilities.dex.mod));
  const saves = {
    fort: Math.round(Number(inline.saves?.fort ?? seed?.saves?.fort ?? abilities.con.mod + 2)),
    ref: Math.round(Number(inline.saves?.ref ?? seed?.saves?.ref ?? abilities.dex.mod + 1)),
    will: Math.round(Number(inline.saves?.will ?? seed?.saves?.will ?? abilities.wis.mod + 1)),
  };

  const landSpeed = Number(inline.speed?.land ?? seed?.speed?.land ?? 30);
  const flySpeed = Number(inline.speed?.fly ?? seed?.speed?.fly ?? 0);
  const senses = { ...seed?.senses, ...(isPlainObject(inline.senses) ? inline.senses : undefined) };
  const drList = Array.isArray(inline.dr) ? inline.dr : (seed?.dr ?? []);
  const eresList = Array.isArray(inline.energyResistance) ? inline.energyResistance : [];
  const immunities = Array.isArray(inline.immunities) ? inline.immunities : (seed?.immunities ?? []);
  const vulnerabilities = Array.isArray(inline.vulnerabilities) ? inline.vulnerabilities : [];
  const sr = Number(inline.sr ?? 0);

  // Build validated PF1e Rule Elements for defenses & traits
  const actorRules = [];
  for (let i = 0; i < drList.length; i += 1) {
    const entry = drList[i];
    if (!isPlainObject(entry) || Number(entry.value ?? 0) <= 0) continue;
    actorRules.push({
      key: "ResistanceDR",
      label: `${name} DR`,
      sourceTag: `npc-${slugify(actorDef.id)}-dr-${i}`,
      kind: "dr",
      value: Number(entry.value),
      bypass: {
        logic: entry.bypassLogic ?? "none",
        traits: Array.isArray(entry.bypassTraits) ? [...entry.bypassTraits] : [],
      },
      citation: { book: "PF1e SRD / OGL", originalBookVerified: false },
    });
  }
  for (let i = 0; i < eresList.length; i += 1) {
    const entry = eresList[i];
    if (!isPlainObject(entry) || Number(entry.value ?? 0) <= 0 || !entry.type) continue;
    actorRules.push({
      key: "ResistanceDR",
      label: `${name} Energy Resistance (${entry.type})`,
      sourceTag: `npc-${slugify(actorDef.id)}-er-${i}`,
      kind: "energy-resistance",
      value: Number(entry.value),
      energyTypes: [String(entry.type).toLowerCase()],
      citation: { book: "PF1e SRD / OGL", originalBookVerified: false },
    });
  }
  if (immunities.length > 0) {
    actorRules.push({
      key: "ResistanceDR",
      label: `${name} Immunities`,
      sourceTag: `npc-${slugify(actorDef.id)}-imm`,
      kind: "immunity",
      conditionOrTraitImmunities: immunities.map((im) => String(im).toLowerCase()),
      citation: { book: "PF1e SRD / OGL", originalBookVerified: false },
    });
  }
  if (vulnerabilities.length > 0) {
    actorRules.push({
      key: "ResistanceDR",
      label: `${name} Vulnerabilities`,
      sourceTag: `npc-${slugify(actorDef.id)}-vuln`,
      kind: "vulnerability",
      energyTypes: vulnerabilities.map((v) => String(v).toLowerCase()),
      citation: { book: "PF1e SRD / OGL", originalBookVerified: false },
    });
  }
  if (Array.isArray(inline.rules)) {
    actorRules.push(...inline.rules);
  }

  // Build embedded items (weapons, feats, spells)
  const items = [];
  const attacks = Array.isArray(inline.attacks) ? inline.attacks : (seed?.attacks ?? []);
  for (let i = 0; i < attacks.length; i += 1) {
    const atk = attacks[i];
    items.push({
      _id: deterministicId(`${encounterId}:${actorDef.id}:wpn:${i}:${atk.name}`),
      name: String(atk.name),
      type: "weapon",
      img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/weapons/${atk.isRanged ? "bow" : "sword"}.png`,
      system: {
        equipped: true,
        enh: Number(atk.enh ?? 0),
        attackBonus: Number(atk.atk ?? bab),
        damageDice: String(atk.damageDice ?? "1d6"),
        damageType: String(atk.damageType ?? "slashing"),
        critRangeMin: Number(atk.critRangeMin ?? 20),
        critMult: Number(atk.critMult ?? 2),
        isRanged: Boolean(atk.isRanged),
        isReach: Boolean(atk.isReach),
        isTouch: Boolean(atk.isTouch),
        hasTrip: Boolean(atk.hasTrip),
        ...(atk.saveDc ? { saveDc: Number(atk.saveDc), saveType: String(atk.saveType ?? "ref") } : {}),
        rules: [],
      },
    });
  }

  const feats = Array.isArray(inline.feats) ? inline.feats : (seed?.feats ?? []);
  for (let i = 0; i < feats.length; i += 1) {
    const featName = String(feats[i]);
    items.push({
      _id: deterministicId(`${encounterId}:${actorDef.id}:feat:${i}:${featName}`),
      name: featName,
      type: "feat",
      img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/feats/feat.png`,
      system: {
        subType: "feat",
        tag: slugify(featName),
        rules: [],
      },
    });
  }

  const spells = Array.isArray(inline.spells) ? inline.spells : (seed?.spells ?? []);
  for (let i = 0; i < spells.length; i += 1) {
    const sp = spells[i];
    items.push({
      _id: deterministicId(`${encounterId}:${actorDef.id}:spell:${i}:${sp.name}`),
      name: String(sp.name),
      type: "spell",
      img: `systems/${PF1_NEXT_SYSTEM_ID}/icons/spells/${sp.category ?? "control"}.png`,
      system: {
        level: Number(sp.level ?? 1),
        spellCategory: String(sp.category ?? "control"),
        dc: Number(sp.dc ?? 12),
        saveType: String(sp.saveType ?? "will"),
        rules: [],
      },
    });
  }

  const actorId = deterministicId(`${encounterId}:actor:${actorDef.id}`);
  const tokenImg = typeof actorDef.tokenImg === "string" && actorDef.tokenImg.trim()
    ? actorDef.tokenImg.trim()
    : `systems/${PF1_NEXT_SYSTEM_ID}/icons/races/${slugify(bestiaryKey ?? ctype)}.png`;
  const tactics = String(actorDef.tactics ?? inline.tactics ?? seed?.tactics ?? "Standard encounter tactics.");

  return {
    _id: actorId,
    name,
    type: "npc",
    img: tokenImg,
    _stats: {
      systemId: PF1_NEXT_SYSTEM_ID,
      systemVersion: PF1_NEXT_SYSTEM_VERSION,
      coreVersion: FOUNDRY_CORE_VERSION,
    },
    system: {
      abilities,
      attributes: {
        hp: { value: hp, max: hp, temp: 0 },
        ac: {
          normal: { total: ac },
          touch: { total: touchAc },
          flatFooted: { total: flatFootedAc },
        },
        bab: { total: bab },
        cmb: { total: bab + abilities.str.mod },
        cmd: { total: 10 + bab + abilities.str.mod + abilities.dex.mod },
        init: { total: init },
        speed: {
          land: { base: landSpeed, total: landSpeed },
          fly: { base: flySpeed, total: flySpeed },
        },
        reach: { melee: size === "lg" ? 10 : 5, reachWeapon: size === "lg" ? 10 : 5 },
        sr: { total: sr },
        conditions: {},
      },
      saves: {
        fort: { total: saves.fort },
        ref: { total: saves.ref },
        will: { total: saves.will },
      },
      details: {
        cr: { base: cr, total: cr },
        xp: { value: xp },
        alignment,
        role: String(actorDef.role ?? (cr >= 3 ? "boss" : "skirmisher")),
        tactics,
      },
      traits: {
        size,
        stature: "tall",
        ctype,
        senses,
        dr: drList,
        eres: eresList,
        di: [],
        dv: vulnerabilities,
        ci: immunities,
      },
      rules: actorRules,
    },
    items,
    prototypeToken: {
      name,
      width: footprint,
      height: footprint,
      disposition: -1,
      sight: {
        enabled: true,
        range: Number(senses.dv ?? 0),
        visionMode: Number(senses.dv ?? 0) > 0 ? "darkvision" : "basic",
      },
      texture: { src: tokenImg, scaleX: 1, scaleY: 1 },
    },
    flags: {
      [PF1_NEXT_SYSTEM_ID]: {
        encounterId,
        actorRef: actorDef.id,
        bestiaryKey,
        sourceLicense: String(inline.license ?? seed?.license ?? "local-user-supplied"),
        original_book_verified: false,
        originalBookVerified: false,
      },
    },
    original_book_verified: false,
    originalBookVerified: false,
  };
}

function buildPlaylistDocument(encounterId, title, playlistConfig) {
  const plCfg = isPlainObject(playlistConfig) ? playlistConfig : { name: `${title} Audio`, tracks: [] };
  const playlistId = deterministicId(`${encounterId}:playlist:${plCfg.name ?? title}`);
  const rawTracks = Array.isArray(plCfg.tracks) ? plCfg.tracks : [];

  const sounds = rawTracks.map((track, idx) => {
    const category = String(track.category ?? "ambient").trim().toLowerCase();
    let defaultTrigger = "on-scene-load";
    switch (category) {
      case "combat":
        defaultTrigger = "on-combat-start";
        break;
      case "boss":
        defaultTrigger = "on-boss-phase";
        break;
      case "victory":
        defaultTrigger = "on-victory";
        break;
      default:
        break;
    }

    const trackPath = String(track.path ?? track.src ?? "").trim();
    const repeat = track.repeat === undefined ? category !== "victory" : Boolean(track.repeat);
    let volume = category === "ambient" ? 0.55 : 0.75;
    if (track.volume !== undefined) volume = Number(track.volume);
    const fade = track.fade === undefined ? 1_500 : Number(track.fade);
    return {
      _id: deterministicId(`${encounterId}:sound:${idx}:${track.name}`),
      name: String(track.name),
      path: trackPath,
      playing: false,
      repeat,
      volume,
      fade,
      channel: String(track.channel ?? (category === "ambient" ? "environment" : "music")),
      description: String(track.description ?? ""),
      flags: {
        [PF1_NEXT_SYSTEM_ID]: {
          category,
          mood: String(track.mood ?? category),
          trigger: String(track.trigger ?? defaultTrigger),
          phase: track.phase ?? null,
          license: String(track.license ?? "local-or-royalty-free"),
          original_book_verified: false,
        },
      },
    };
  });

  const modeMap = { soundboard: 0, sequential: 1, shuffle: 2 };
  const mode = typeof plCfg.mode === "number"
    ? plCfg.mode
    : (modeMap[String(plCfg.mode ?? "soundboard").toLowerCase()] ?? 0);

  return {
    _id: playlistId,
    name: String(plCfg.name ?? `${title} Audio`),
    description: String(plCfg.description ?? "Encounter ambient and combat audio cues (local user-side tracks)."),
    mode,
    fade: Number(plCfg.fade ?? 1_500),
    sorting: "a",
    channel: "music",
    playing: false,
    sounds,
    flags: {
      [PF1_NEXT_SYSTEM_ID]: {
        encounterId,
        original_book_verified: false,
        originalBookVerified: false,
      },
    },
    original_book_verified: false,
  };
}

function buildSceneDocument(encounterId, title, mapConfig, mapSelection, actorByRef, playlist) {
  const presetName = String(mapConfig.lightingPreset ?? "torchlit-dungeon");
  const preset = LIGHTING_PRESETS[presetName] ?? LIGHTING_PRESETS["torchlit-dungeon"];
  const darknessLevel = typeof mapConfig.darknessLevel === "number"
    ? mapConfig.darknessLevel
    : preset.darknessLevel;
  const globalLightEnabled = typeof mapConfig.globalLight === "boolean"
    ? mapConfig.globalLight
    : preset.globalLightEnabled;
  const gridSize = mapSelection.gridSize;
  const width = mapSelection.width;
  const height = mapSelection.height;
  const gridDistance = Number(mapConfig.gridDistance ?? 5);
  const gridUnits = String(mapConfig.gridUnits ?? "ft");

  const walls = (Array.isArray(mapConfig.walls) ? mapConfig.walls : []).map((rawWall, idx) => {
    const w = normalizeWallInput(rawWall);
    let wallKind = w.kind ?? "wall";
    if (!w.kind) {
      if (w.door === 2) wallKind = "secret-door";
      else if (w.door === 1) wallKind = "door";
      else if (w.sight === 10) wallKind = "terrain";
    }
    return {
      _id: deterministicId(`${encounterId}:wall:${idx}:${w.c.join(",")}`),
      c: [...w.c],
      move: w.move,
      sight: w.sight,
      light: w.light,
      sound: w.sound,
      door: w.door,
      ds: w.ds,
      dir: w.dir,
      threshold: isPlainObject(rawWall.threshold) ? { ...rawWall.threshold } : { light: null, sight: null, sound: null, attenuation: false },
      flags: {
        [PF1_NEXT_SYSTEM_ID]: {
          kind: wallKind,
        },
      },
    };
  });

  const lights = (Array.isArray(mapConfig.lights) ? mapConfig.lights : []).map((rawLight, idx) => ({
    _id: deterministicId(`${encounterId}:light:${idx}:${rawLight.x},${rawLight.y}`),
    x: Number(rawLight.x),
    y: Number(rawLight.y),
    rotation: Number(rawLight.rotation ?? 0),
    walls: rawLight.walls !== false,
    vision: Boolean(rawLight.vision),
    hidden: Boolean(rawLight.hidden),
    config: {
      dim: Number(rawLight.dim ?? 40),
      bright: Number(rawLight.bright ?? 20),
      angle: Number(rawLight.angle ?? 360),
      color: String(rawLight.color ?? "#ffaa55"),
      alpha: Number(rawLight.alpha ?? 0.5),
      coloration: 1,
      luminosity: 0.5,
      animation: isPlainObject(rawLight.animation)
        ? { ...rawLight.animation }
        : { type: "torch", speed: 4, intensity: 4 },
    },
  }));

  const rawRegions = Array.isArray(mapConfig.elevationZones)
    ? mapConfig.elevationZones
    : (Array.isArray(mapConfig.regions)
        ? mapConfig.regions
        : []);
  const regions = rawRegions.map((reg, idx) => ({
    _id: deterministicId(`${encounterId}:region:${idx}:${reg.name ?? idx}`),
    name: String(reg.name ?? `Elevation Zone ${idx + 1}`),
    color: String(reg.color ?? "#5b8def"),
    elevation: {
      bottom: Number(reg.elevation ?? 0),
      top: Number(reg.topElevation ?? Number(reg.elevation ?? 0) + 10),
    },
    shapes: [
      {
        type: "rectangle",
        x: Number(reg.x ?? 0),
        y: Number(reg.y ?? 0),
        width: Number(reg.width ?? gridSize * 2),
        height: Number(reg.height ?? gridSize * 2),
      },
    ],
    flags: {
      [PF1_NEXT_SYSTEM_ID]: {
        elevationFt: Number(reg.elevation ?? 0),
        terrainType: String(reg.terrainType ?? "elevated"),
        difficultTerrain: Boolean(reg.difficultTerrain),
        hazard: reg.hazard ?? null,
      },
    },
  }));

  const tokens = (Array.isArray(mapConfig.spawns) ? mapConfig.spawns : []).map((spawn, idx) => {
    const actor = actorByRef.get(spawn.actorRef);
    const { x, y } = resolveSpawnPixelCoords(spawn, gridSize);
    const tokenName = String(spawn.name ?? actor?.name ?? spawn.actorRef);
    const footprint = actor?.prototypeToken?.width ?? 1;
    return {
      _id: deterministicId(`${encounterId}:token:${idx}:${spawn.actorRef}:${x},${y}`),
      name: tokenName,
      actorId: actor?._id ?? null,
      actorLink: false,
      x,
      y,
      elevation: Number(spawn.elevation ?? 0),
      width: footprint,
      height: footprint,
      rotation: Number(spawn.rotation ?? 0),
      hidden: Boolean(spawn.hidden),
      disposition: Number(spawn.disposition ?? -1),
      bar1: { attribute: "attributes.hp" },
      sight: actor?.prototypeToken?.sight ?? { enabled: true, range: 0, visionMode: "basic" },
      texture: actor?.prototypeToken?.texture ?? { src: `systems/${PF1_NEXT_SYSTEM_ID}/icons/races/humanoid.png`, scaleX: 1, scaleY: 1 },
      flags: {
        [PF1_NEXT_SYSTEM_ID]: {
          actorRef: spawn.actorRef,
          gridAligned: x % gridSize === 0 && y % gridSize === 0,
        },
      },
    };
  });

  const ambientTrack = playlist.sounds.find((s) => s.flags[PF1_NEXT_SYSTEM_ID].category === "ambient") ?? playlist.sounds[0] ?? null;

  return {
    _id: deterministicId(`${encounterId}:scene:${mapConfig.name ?? title}`),
    name: String(mapConfig.name ?? title),
    active: false,
    navigation: true,
    navName: String(mapConfig.navName ?? title),
    width,
    height,
    padding: mapSelection.padding,
    backgroundColor: String(mapConfig.backgroundColor ?? "#1a1a1f"),
    background: {
      src: mapSelection.src,
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      tint: "#ffffff",
    },
    grid: {
      type: 1,
      size: gridSize,
      style: "solidLines",
      thickness: 1,
      color: "#000000",
      alpha: mapSelection.selectedVariant === "generated-tactical-grid" ? 0.35 : 0.2,
      distance: gridDistance,
      units: gridUnits,
    },
    tokenVision: preset.tokenVision,
    fog: {
      exploration: true,
      reset: null,
    },
    environment: {
      darknessLevel,
      globalLight: {
        enabled: globalLightEnabled,
        bright: preset.globalLightBright,
        alpha: preset.globalLightAlpha,
      },
    },
    walls,
    lights,
    regions,
    tokens,
    playlist: playlist._id,
    playlistSound: ambientTrack?._id ?? null,
    flags: {
      [PF1_NEXT_SYSTEM_ID]: {
        encounterId,
        lightingPreset: presetName,
        mapSelection,
        original_book_verified: false,
        originalBookVerified: false,
      },
    },
    original_book_verified: false,
  };
}

function computePreflightReport(manifest, scene, actors, actorByRef, playlist, mapSelection, validation) {
  const encounterId = String(manifest.id);
  const title = String(manifest.title);
  const gridSize = scene.grid.size;
  const gridDistance = scene.grid.distance || 5;

  // 1. CR / XP Budget across all spawned hostile tokens (or actor templates if zero spawns)
  const spawnedActorRefs = new Set();
  let totalXp = 0;
  let hostileCount = 0;
  for (const tok of scene.tokens) {
    const ref = tok.flags[PF1_NEXT_SYSTEM_ID].actorRef;
    spawnedActorRefs.add(ref);
    if (tok.disposition <= 0) {
      const actor = actorByRef.get(ref);
      const cr = actor?.system?.details?.cr?.total ?? 1;
      totalXp += crToXp(cr);
      hostileCount += 1;
    }
  }

  const partyCfg = isPlainObject(manifest.party) ? manifest.party : {};
  const partySize = Math.max(1, Math.round(Number(partyCfg.size ?? manifest.partySize ?? 4)));
  const rawPartyLevel = Number(partyCfg.apl ?? partyCfg.level ?? manifest.partyLevel ?? 2);
  let aplAdjustment = 0;
  if (partySize <= 3) aplAdjustment = -1;
  else if (partySize >= 6) aplAdjustment = 1;
  const effectiveApl = Math.max(1, rawPartyLevel + aplAdjustment);
  const effectiveEncounterCr = xpToEffectiveCr(totalXp);
  const crDelta = Math.round((effectiveEncounterCr - effectiveApl) * 10) / 10;

  let difficultyBand;
  if (crDelta <= -2) difficultyBand = "trivial";
  else if (crDelta <= -0.5) difficultyBand = "easy";
  else if (crDelta <= 0.5) difficultyBand = "average";
  else if (crDelta <= 1.5) difficultyBand = "challenging";
  else if (crDelta <= 2.5) difficultyBand = "hard";
  else if (crDelta <= 3.5) difficultyBand = "epic";
  else difficultyBand = "deadly-tpk-risk";

  // 2. Missing Tokens & Token Alignment Issues
  const missingTokens = [];
  for (const def of manifest.actors ?? []) {
    if (!spawnedActorRefs.has(def.id)) {
      missingTokens.push({
        actorRef: def.id,
        name: actorByRef.get(def.id)?.name ?? def.id,
        reason: "Actor is defined in manifest.actors but has no spawned token on the scene.",
      });
    }
  }

  const tokenAlignmentIssues = [];
  const occupiedCells = new Map();
  for (const tok of scene.tokens) {
    if (!tok.flags[PF1_NEXT_SYSTEM_ID].gridAligned) {
      tokenAlignmentIssues.push({
        tokenId: tok._id,
        name: tok.name,
        x: tok.x,
        y: tok.y,
        issue: `Off-grid placement (not divisible by ${gridSize}px grid).`,
      });
    }
    const cellKey = `${tok.x},${tok.y},${tok.elevation}`;
    const existing = occupiedCells.get(cellKey);
    if (existing) {
      tokenAlignmentIssues.push({
        tokenId: tok._id,
        name: tok.name,
        x: tok.x,
        y: tok.y,
        issue: `Overlaps existing token '${existing}' at (${tok.x}, ${tok.y}, elev ${tok.elevation}).`,
      });
    }
    else {
      occupiedCells.set(cellKey, tok.name);
    }
  }

  // 3. Unlit Dark Zones spatial analysis
  const darknessLevel = scene.environment.darknessLevel;
  const globalLightOn = scene.environment.globalLight.enabled;
  const unlitDarkZones = [];
  let litSamples = 0;
  let totalSamples = 0;

  const isPointLit = (px, py) => {
    if (globalLightOn || darknessLevel < 0.5) return true;
    for (const light of scene.lights) {
      if (light.hidden) continue;
      const dimPx = (light.config.dim / gridDistance) * gridSize;
      const dx = px - light.x;
      const dy = py - light.y;
      if ((dx * dx + dy * dy) <= (dimPx * dimPx)) {
        return true;
      }
    }
    return false;
  };

  if (!globalLightOn && darknessLevel >= 0.5) {
    // Sample a coarse 4x4 grid of quadrants across the map
    const cols = 4;
    const rows = 4;
    const cellW = scene.width / cols;
    const cellH = scene.height / rows;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        totalSamples += 1;
        const cx = Math.round((c + 0.5) * cellW);
        const cy = Math.round((r + 0.5) * cellH);
        if (isPointLit(cx, cy)) {
          litSamples += 1;
        }
        else {
          unlitDarkZones.push({
            zone: `Q${r + 1}C${c + 1}`,
            centerX: cx,
            centerY: cy,
            severity: darknessLevel >= 0.8 ? "pitch-dark" : "dim-dark",
          });
        }
      }
    }
  }
  else {
    totalSamples = 16;
    litSamples = 16;
  }

  const tokensInDarkness = [];
  if (!globalLightOn && darknessLevel >= 0.5) {
    for (const tok of scene.tokens) {
      const centerX = tok.x + (tok.width * gridSize) / 2;
      const centerY = tok.y + (tok.height * gridSize) / 2;
      if (!isPointLit(centerX, centerY)) {
        const hasDarkvision = Number(tok.sight?.range ?? 0) > 0;
        tokensInDarkness.push({
          tokenId: tok._id,
          name: tok.name,
          hasDarkvision,
        });
      }
    }
  }

  const unlitCoveragePct = totalSamples > 0
    ? Math.round(((totalSamples - litSamples) / totalSamples) * 100)
    : 0;

  // 4. Weak-Save Alert Summary (both monster weak saves & party weak saves against encounter threats)
  const weakSaveAlerts = [];
  for (const actor of actors) {
    const cr = actor.system.details.cr.total;
    const saves = actor.system.saves;
    const expectedPoorSave = Math.floor(cr * 0.5);
    for (const saveKey of ["fort", "ref", "will"]) {
      const val = saves[saveKey].total;
      if (val <= expectedPoorSave) {
        weakSaveAlerts.push({
          scope: "enemy-vulnerability",
          subject: actor.name,
          save: saveKey,
          bonus: val,
          threshold: expectedPoorSave,
          message: `${actor.name} (CR ${cr}) has a low ${saveKey.toUpperCase()} save (${val >= 0 ? "+" : ""}${val}).`,
        });
      }
    }
  }

  // Check highest enemy save DCs against party member saves (when manifest.party.members supplied)
  const highestDcBySave = { fort: 0, ref: 0, will: 0 };
  for (const actor of actors) {
    for (const item of actor.items) {
      const dc = Number(item.system?.saveDc ?? item.system?.dc ?? 0);
      const st = String(item.system?.saveType ?? "").toLowerCase();
      if (dc > 0 && (st === "fort" || st === "ref" || st === "will")) {
        highestDcBySave[st] = Math.max(highestDcBySave[st], dc);
      }
    }
  }

  const partyMembers = Array.isArray(partyCfg.members) ? partyCfg.members : [];
  for (const member of partyMembers) {
    if (!isPlainObject(member) || !isPlainObject(member.saves)) continue;
    for (const saveKey of ["fort", "ref", "will"]) {
      const bonus = Number(member.saves[saveKey]);
      if (!Number.isFinite(bonus)) continue;
      const threatDc = highestDcBySave[saveKey] > 0
        ? highestDcBySave[saveKey]
        : 10 + Math.ceil(effectiveEncounterCr) + 2;
      const neededRoll = threatDc - bonus;
      if (neededRoll >= 14) {
        weakSaveAlerts.push({
          scope: "party-risk",
          subject: String(member.name ?? "Party Member"),
          save: saveKey,
          bonus,
          threatDc,
          failChancePct: Math.min(95, Math.max(5, (neededRoll - 1) * 5)),
          message: `${member.name ?? "Party Member"} needs ${neededRoll}+ on ${saveKey.toUpperCase()} (+${bonus}) vs DC ${threatDc}.`,
        });
      }
    }
  }

  // 5. Audio & Map Readiness
  const trackCategories = new Set(playlist.sounds.map((s) => s.flags[PF1_NEXT_SYSTEM_ID].category));
  const audioReadiness = {
    trackCount: playlist.sounds.length,
    hasAmbient: trackCategories.has("ambient") || trackCategories.has("exploration"),
    hasCombat: trackCategories.has("combat") || trackCategories.has("boss"),
    categories: [...trackCategories].sort((a, b) => a.localeCompare(b)),
  };

  const doorCount = scene.walls.filter((w) => w.door > 0).length;
  const mapReadiness = {
    selectedVariant: mapSelection.selectedVariant,
    fallbackUsed: mapSelection.fallbackUsed,
    width: scene.width,
    height: scene.height,
    gridSize: scene.grid.size,
    wallCount: scene.walls.length,
    doorCount,
    lightCount: scene.lights.length,
    regionCount: scene.regions.length,
    tokenCount: scene.tokens.length,
  };

  // 6. Copyright Hygiene Check
  const externalUrlsDetected = [];
  if (isRemoteUrl(mapSelection.src)) externalUrlsDetected.push(mapSelection.src);
  for (const s of playlist.sounds) {
    if (isRemoteUrl(s.path)) externalUrlsDetected.push(s.path);
  }
  const copyrightHygiene = {
    localOnly: externalUrlsDetected.length === 0,
    externalUrlsDetected,
    redistributable: false,
    original_book_verified: false,
  };

  const preflightWarnings = [...validation.warnings.map((w) => w.message)];
  if (missingTokens.length > 0) {
    preflightWarnings.push(`${missingTokens.length} defined actor(s) have no placed tokens on the scene.`);
  }
  if (unlitDarkZones.length > 0) {
    preflightWarnings.push(`${unlitCoveragePct}% of the scene (${unlitDarkZones.length}/16 sectors) lies in unlit darkness.`);
  }
  if (!audioReadiness.hasAmbient || !audioReadiness.hasCombat) {
    preflightWarnings.push("Playlist is missing either an ambient or a combat track.");
  }
  if (difficultyBand === "deadly-tpk-risk") {
    preflightWarnings.push(`Encounter CR ${effectiveEncounterCr} exceeds APL ${effectiveApl} by +${crDelta} (TPK risk).`);
  }

  const ready = validation.valid && missingTokens.length === 0 && hostileCount > 0;

  return {
    encounterId,
    title,
    ready,
    crBudget: {
      hostileTokenCount: hostileCount,
      totalXp,
      xpPerPlayer: Math.floor(totalXp / partySize),
      effectiveEncounterCr,
      partySize,
      partyApl: effectiveApl,
      crDelta,
      difficultyBand,
    },
    missingTokens,
    tokenAlignmentIssues,
    unlitDarkZones: {
      darknessLevel,
      globalLightEnabled: globalLightOn,
      unlitCoveragePct,
      zones: unlitDarkZones,
      tokensInDarkness,
    },
    weakSaveAlerts,
    audioReadiness,
    mapReadiness,
    copyrightHygiene,
    warnings: preflightWarnings,
    original_book_verified: false,
    originalBookVerified: false,
  };
}

function buildJournalNotesDocument(encounterId, title, manifest, scene, actors, playlist, preflightReport, mapSelection) {
  const actorLines = actors
    .map((a) => `<li><strong>${a.name}</strong> (CR ${a.system.details.cr.total}, HP ${a.system.attributes.hp.max}, AC ${a.system.attributes.ac.normal.total}, Fort +${a.system.saves.fort.total} / Ref +${a.system.saves.ref.total} / Will +${a.system.saves.will.total}) — ${a.system.details.tactics}</li>`)
    .join("");
  const trackLines = playlist.sounds
    .map((s) => `<li><strong>${s.name}</strong> [${s.flags[PF1_NEXT_SYSTEM_ID].category}] — trigger: ${s.flags[PF1_NEXT_SYSTEM_ID].trigger}, vol ${s.volume}, fade ${s.fade}ms</li>`)
    .join("");
  const warningLines = preflightReport.warnings.length > 0
    ? `<ul>${preflightReport.warnings.map((w) => `<li>${w}</li>`).join("")}</ul>`
    : "<p>No pre-flight warnings.</p>";

  return {
    _id: deterministicId(`${encounterId}:journal:${title}`),
    name: `GM Prep: ${title}`,
    pages: [
      {
        _id: deterministicId(`${encounterId}:journal-page:overview`),
        name: "Encounter Overview & Pre-Flight",
        type: "text",
        text: {
          format: 1,
          content: [
            `<h1>${title}</h1>`,
            `<p>${String(manifest.gmNotes ?? manifest.summary ?? "Local user-assembled PF1e-Next encounter package.")}</p>`,
            `<p><strong>Budget:</strong> CR ${preflightReport.crBudget.effectiveEncounterCr} (${preflightReport.crBudget.totalXp} XP, ${preflightReport.crBudget.difficultyBand} vs APL ${preflightReport.crBudget.partyApl})</p>`,
            `<p><strong>Map Selected:</strong> ${mapSelection.selectedVariant} (${scene.width}x${scene.height}, ${scene.grid.size}px grid) — ${mapSelection.reason}</p>`,
            `<h2>Pre-Flight Warnings</h2>${warningLines}`,
          ].join("\n"),
        },
      },
      {
        _id: deterministicId(`${encounterId}:journal-page:roster`),
        name: "Monster Roster & Audio Cues",
        type: "text",
        text: {
          format: 1,
          content: [
            `<h2>Actors (${actors.length})</h2><ul>${actorLines}</ul>`,
            `<h2>Audio Cues (${playlist.sounds.length})</h2><ul>${trackLines}</ul>`,
          ].join("\n"),
        },
      },
    ],
    flags: {
      [PF1_NEXT_SYSTEM_ID]: {
        encounterId,
        localOnly: true,
        original_book_verified: false,
        originalBookVerified: false,
      },
    },
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  Main Package Assembler                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Assembles a complete Foundry v14 Scene + Actor + Playlist Encounter Package
 * from a local encounter manifest. Throws `EncounterManifestValidationError`
 * when manifest validation fails.
 *
 * @param {object} manifest
 * @param {object} [options]
 * @returns {object}
 */
export function assembleEncounterPackage(manifest, options = {}) {
  const validation = validateEncounterManifest(manifest, options);
  if (!validation.valid) {
    const summary = validation.errors.map((e) => `${e.path}: ${e.message}`).join("; ");
    throw new EncounterManifestValidationError(
      `Invalid encounter manifest (${validation.errors.length} error(s)): ${summary}`,
      validation,
    );
  }

  const encounterId = String(manifest.id).trim();
  const title = String(manifest.title).trim();
  const mapSelection = resolveEncounterMap(manifest.map);

  const actors = [];
  const actorByRef = new Map();
  for (const actorDef of manifest.actors) {
    const actorDoc = buildEncounterActorDocument(encounterId, actorDef);
    actors.push(actorDoc);
    actorByRef.set(actorDef.id, actorDoc);
  }

  const playlist = buildPlaylistDocument(encounterId, title, manifest.playlist);
  const scene = buildSceneDocument(encounterId, title, manifest.map, mapSelection, actorByRef, playlist);
  const preflightReport = computePreflightReport(
    manifest,
    scene,
    actors,
    actorByRef,
    playlist,
    mapSelection,
    validation,
  );
  const journalNotes = buildJournalNotesDocument(
    encounterId,
    title,
    manifest,
    scene,
    actors,
    playlist,
    preflightReport,
    mapSelection,
  );

  return {
    schemaVersion: ASSEMBLER_VERSION,
    systemId: PF1_NEXT_SYSTEM_ID,
    foundryCoreVersion: FOUNDRY_CORE_VERSION,
    encounterId,
    title,
    scene,
    actors,
    playlist,
    journalNotes,
    preflightReport,
    mapSelection,
    validation,
    original_book_verified: false,
    originalBookVerified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  CLI Entrypoint                                                            */
/* -------------------------------------------------------------------------- */

function parseCliArgs(argv) {
  const args = {
    input: null,
    output: null,
    validateOnly: false,
    strictGridAlignment: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    switch (token) {
      case "--input":
      case "-i":
        args.input = argv[i + 1] ?? null;
        i += 1;
        break;
      case "--output":
      case "-o":
        args.output = argv[i + 1] ?? null;
        i += 1;
        break;
      case "--validate-only":
        args.validateOnly = true;
        break;
      case "--strict-grid":
        args.strictGridAlignment = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        break;
    }
  }
  return args;
}

function runCli(argv) {
  const args = parseCliArgs(argv);
  if (args.help || !args.input) {
    const usage = [
      "PF1e-Next Encounter-by-Encounter AP Assembler (local user-side pipeline)",
      "Usage:",
      "  node tools/ap_encounter_assembler.mjs --input <manifest.json> [--output <out.json>] [--validate-only] [--strict-grid]",
    ].join("\n");
    process.stdout.write(`${usage}\n`);
    return args.help ? 0 : 1;
  }

  const inputPath = path.resolve(args.input);
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(inputPath, "utf8"));
  }
  catch (err) {
    process.stderr.write(`Failed to read manifest '${inputPath}': ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }

  if (args.validateOnly) {
    const validation = validateEncounterManifest(manifest, { strictGridAlignment: args.strictGridAlignment });
    process.stdout.write(`${JSON.stringify(validation, null, 2)}\n`);
    return validation.valid ? 0 : 1;
  }

  try {
    const pkg = assembleEncounterPackage(manifest, { strictGridAlignment: args.strictGridAlignment });
    const serialized = `${JSON.stringify(pkg, null, 2)}\n`;
    if (args.output) {
      const outPath = path.resolve(args.output);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, serialized, "utf8");
      const summary = {
        encounterId: pkg.encounterId,
        outputPath: outPath,
        mapSelected: pkg.mapSelection.selectedVariant,
        actors: pkg.actors.length,
        tokens: pkg.scene.tokens.length,
        walls: pkg.scene.walls.length,
        lights: pkg.scene.lights.length,
        tracks: pkg.playlist.sounds.length,
        ready: pkg.preflightReport.ready,
        effectiveEncounterCr: pkg.preflightReport.crBudget.effectiveEncounterCr,
        original_book_verified: false,
      };
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    }
    else {
      process.stdout.write(serialized);
    }
    return 0;
  }
  catch (err) {
    if (err instanceof EncounterManifestValidationError) {
      process.stderr.write(`${err.message}\n${JSON.stringify(err.validation, null, 2)}\n`);
      return 1;
    }
    process.stderr.write(`Assembly failed: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  process.exitCode = runCli(process.argv.slice(2));
}
