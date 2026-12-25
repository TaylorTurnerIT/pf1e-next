#!/usr/bin/env node
/* eslint-disable unicorn/no-exports-in-scripts, unicorn/prefer-top-level-await, unicorn/numeric-separators-style */
/**
 * Stage 2B — Real-World Statblock & Build Replay Priority Heatmap Engine
 * (`tools/statblock-replay/replay.mjs`).
 *
 * Boots REAL Headless-Node Foundry VTT v14 ONCE and replays three real PF1e corpora
 * through real `ActorPF.create()` + real `packs/` YAML documents + real `prepareData()`:
 *   - Corpus 1: All 10 Z3+Lean Inventory Builds (`tools/foundry-harness/proof-oracle.json`)
 *   - Corpus 2: All 30 Standard PF1e Builds (via read-only Python `standard_builds_30.load_standard_30()`)
 *   - Corpus 3A: All 15 Basic Monsters (`packs/basic-monsters/*.yaml`)
 *   - Corpus 3B: Stratified sample of 60 Bestiary monsters (3 per CR band 1..20)
 *
 * Emits a table-frequency-weighted gap & defect heatmap JSON (`original_book_verified: false`).
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as yaml from "js-yaml";
import { bootHeadlessFoundry, createHeadlessActor, resetHeadlessWorld, getHeadlessStats } from "../foundry-headless/boot.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
export const DEFAULT_ORACLE_PATH = path.join(REPO_ROOT, "tools/foundry-harness/proof-oracle.json");
export const DEFAULT_TRACK_B_DIR = "/Users/taylor/.t3/scratch/2026-12-05-i-ve-got-two-zip-87f2a769";
export const DEFAULT_OUT_PATH = path.join(REPO_ROOT, "out/statblock_replay_heatmap.json");

const CLASS_KEY_TO_NAME = {
  "class:alchemist": "Alchemist",
  "class:antipaladin": "Antipaladin",
  "class:arcanist": "Arcanist",
  "class:barbarian": "Barbarian",
  "class:bard": "Bard",
  "class:bloodrager": "Bloodrager",
  "class:brawler": "Brawler",
  "class:cavalier": "Cavalier",
  "class:cleric": "Cleric",
  "class:druid": "Druid",
  "class:fighter": "Fighter",
  "class:gunslinger": "Gunslinger",
  "class:hunter": "Hunter",
  "class:inquisitor": "Inquisitor",
  "class:investigator": "Investigator",
  "class:kineticist": "Kineticist",
  "class:magus": "Magus",
  "class:medium": "Medium",
  "class:mesmerist": "Mesmerist",
  "class:monk": "Monk",
  "class:ninja": "Ninja",
  "class:occultist": "Occultist",
  "class:oracle": "Oracle",
  "class:paladin": "Paladin",
  "class:psychic": "Psychic",
  "class:ranger": "Ranger",
  "class:rogue": "Rogue",
  "class:samurai": "Samurai",
  "class:shaman": "Shaman",
  "class:shifter": "Shifter",
  "class:skald": "Skald",
  "class:slayer": "Slayer",
  "class:sorcerer": "Sorcerer",
  "class:spiritualist": "Spiritualist",
  "class:summoner": "Summoner",
  "class:swashbuckler": "Swashbuckler",
  "class:unchained_barbarian": "Barbarian (Unchained)",
  "class:unchained_monk": "Monk (Unchained)",
  "class:unchained_rogue": "Rogue (Unchained)",
  "class:unchained_summoner": "Summoner (Unchained)",
  "class:vigilante": "Vigilante",
  "class:warpriest": "Warpriest",
  "class:witch": "Witch",
  "class:wizard": "Wizard",
};

const ALIGN_MAP = {
  LG: "lg",
  NG: "ng",
  CG: "cg",
  LN: "ln",
  N: "tn",
  TN: "tn",
  CN: "cn",
  LE: "le",
  NE: "ne",
  CE: "ce",
};

const SIZE_MAP = {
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
};

const ENERGY_TYPES = new Set(["acid", "cold", "electricity", "fire", "sonic", "negative energy", "positive energy", "divine power", "divine", "force"]);

/**
 * Normalize a lookup key for case/punctuation-insensitive matching across packs.
 *
 * @param {string} raw - Input label or identifier.
 * @returns {string} Collapsed lowercase key.
 */
export function normalizeLookupKey(raw) {
  return String(raw ?? "")
    .toLowerCase()
    .replaceAll(/[’']/g, "")
    .replaceAll(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Strip enhancement bonus, quantity prefix, special materials, and parenthetical notes
 * to find a base item/equipment name for normalized compendium matching.
 *
 * @param {string} rawName - Item display name from a build entry.
 * @returns {string} Normalized base item name.
 */
export function extractBaseItemName(rawName) {
  let text = String(rawName ?? "").trim();
  // Normalize comma-inverted names ("Dusty Rose Prism Ioun Stone, cracked" -> "cracked Dusty Rose Prism Ioun Stone")
  const commaMatch = /^([^,]+),\s*(cracked|flawed|lesser|greater|minor|major|normal)\s*$/i.exec(text);
  if (commaMatch) {
    text = `${commaMatch[2]} ${commaMatch[1]}`;
  }
  // Normalize "Lesser/Greater Metamagic Rod of X" -> "Lesser/Greater X Metamagic Rod"
  text = text.replace(/^(lesser|greater)\s+metamagic\s+rod\s+of\s+(.+)$/i, "$1 $2 metamagic rod");
  const stripped = normalizeLookupKey(
    text
      .replace(/^\d+x\s+/i, "")
      .replaceAll(/\([^)]*\)/g, " ")
      .replaceAll(/(?:^|\s)\+\d+(?=\s|$)/g, " ")
      .replaceAll(
        /\b(?:masterwork|mwk|mithral|adamantine|cold iron|silver|darkwood|dragonhide|alchemical silver|composite|adaptive|furious|keen|wild|ghost touch|seeking|spell storing|flaming|frost|shock|holy|unholy|anarchic|axiomatic|bane|corrosive|vicious|courageous|menacing|defending)\b/gi,
        " ",
      )
      .replaceAll("#", " "),
  );
  const ALIASES = {
    "short sword": "shortsword",
    "heavy shield": "heavy wooden shield",
    "light shield": "light wooden shield",
  };
  return ALIASES[stripped] ?? stripped;
}

/**
 * Load all 30 standard PF1e builds via Track B's read-only `standard_builds_30.load_standard_30()`
 * with direct read-only JSON fallback if the Python venv is unavailable.
 *
 * @param {string} trackBDir - Path to Track B repository root.
 * @returns {{ builds: object[], loader: string }} Loaded builds and provenance tag.
 */
export function loadStandard30Builds(trackBDir) {
  const venvPy = path.join(trackBDir, ".venv/bin/python");
  const scriptPath = path.join(trackBDir, "pf1_sys/standard_builds_30.py");
  if (fs.existsSync(venvPy) && fs.existsSync(scriptPath)) {
    try {
      const stdout = execFileSync(
        venvPy,
        [
          "-c",
          "import json, sys; sys.path.insert(0, sys.argv[1]); from pf1_sys.standard_builds_30 import load_standard_30; print(json.dumps(load_standard_30()))",
          trackBDir,
        ],
        {
          cwd: trackBDir,
          env: { ...process.env, PYTHONPATH: trackBDir },
          maxBuffer: 32 * 1024 * 1024,
          timeout: 20_000,
          encoding: "utf8",
        },
      );
      const parsed = JSON.parse(stdout);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return { builds: parsed, loader: "python:pf1_sys.standard_builds_30.load_standard_30" };
      }
    }
    catch {
      // Fall through to direct read-only JSON entry read.
    }
  }
  const entriesDir = path.join(trackBDir, "builds/standard_30/entries");
  if (!fs.existsSync(entriesDir)) {
    throw new Error(`Standard 30 builds not found at ${entriesDir}`);
  }
  const files = fs.readdirSync(entriesDir).filter((f) => f.endsWith(".json")).sort((a, b) => a.localeCompare(b));
  return {
    builds: files.map((f) => JSON.parse(fs.readFileSync(path.join(entriesDir, f), "utf8"))),
    loader: "json:builds/standard_30/entries",
  };
}

/**
 * Parse PF1e Bestiary DR string (e.g. `"10/evil or silver"`, `"15/good and slashing"`, `"5/-"`)
 * into a Foundry `system.traits.dr` entry plus metadata on bypass logic.
 *
 * @param {string} raw - Raw DR string from Bestiary IR.
 * @returns {{ value: number, logic: "none"|"or"|"and", types: string[], raw: string } | null} Parsed DR spec.
 */
export function parseBestiaryDrString(raw) {
  const m = /^\s*(\d+)\s*\/\s*(.+?)\s*$/.exec(String(raw ?? ""));
  if (!m) return null;
  const value = Number(m[1]);
  const rhs = m[2].trim().toLowerCase();
  if (rhs === "-" || rhs === "—" || rhs === "none") {
    return { value, logic: "none", types: [], raw: String(raw) };
  }
  const hasAnd = /\band\b/.test(rhs);
  const hasOr = /\bor\b/.test(rhs);
  const logic = hasAnd ? "and" : (hasOr ? "or" : "none");
  const types = rhs
    .split(/\s*(?:,|\band\b|\bor\b)\s*/i)
    .map((t) => t.trim())
    .filter(Boolean);
  return { value, logic, types, raw: String(raw) };
}

/**
 * Parse PF1e Bestiary energy resistance strings (including compound strings such as
 * `"cold 10 and fire 10"`).
 *
 * @param {string} raw - Raw resistance string from Bestiary IR.
 * @returns {{ entries: { type: string, value: number }[], unparsed: boolean }} Parsed resistances.
 */
export function parseBestiaryResistanceString(raw) {
  const text = String(raw ?? "").toLowerCase();
  const entries = [];
  const re = /(acid|cold|electricity|fire|sonic|negative energy|positive energy|divine power|divine|force)\s+(\d+)/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    entries.push({ type: m[1].toLowerCase(), value: Number(m[2]) });
  }
  return { entries, unparsed: entries.length === 0 };
}

/**
 * Select a deterministic stratified sample of 60 Bestiary monsters (3 per CR band 1..20)
 * prioritizing swarms, incorporeal, regenerating, dragons/outsiders, spellcasters, and DR brutes.
 *
 * @param {object[]} allRows - Parsed JSONL rows from `artemis_bestiary_structured.jsonl`.
 * @param {number} [perCr] - Monsters per CR integer band.
 * @returns {{ sample: object[], stats: object }} Selected monsters and corpus metadata.
 */
export function selectStratifiedBestiary60(allRows, perCr = 3) {
  const byCr = new Map();
  let totalSwarms = 0;
  let totalIncorporeal = 0;
  let totalRegen = 0;

  for (const row of allRows) {
    const subtypes = new Set((row.subtypes ?? []).map((s) => String(s).toLowerCase()));
    if (subtypes.has("swarm")) totalSwarms++;
    if (subtypes.has("incorporeal")) totalIncorporeal++;
    if (JSON.stringify(row).toLowerCase().includes("regen")) totalRegen++;

    const crNum = Number(row.cr);
    if (!Number.isFinite(crNum) || crNum < 1 || crNum > 20) continue;
    const band = Math.round(crNum);
    if (Math.abs(crNum - band) > 0.01) continue;
    const list = byCr.get(band) ?? [];
    list.push(row);
    byCr.set(band, list);
  }

  const classify = (row) => {
    const st = new Set((row.subtypes ?? []).map((s) => String(s).toLowerCase()));
    if (st.has("swarm")) return "swarm";
    if (st.has("incorporeal")) return "incorporeal";
    const type = String(row.type ?? "").toLowerCase();
    const raw = JSON.stringify(row).toLowerCase();
    if (raw.includes("regen")) return "regeneration";
    if (type === "dragon" || type === "outsider") return "dragon_outsider";
    if (row.has_spellcasting) return "spellcaster";
    if ((row.dr_list ?? []).length > 0) return "dr_martial";
    return "martial_brute";
  };

  const priorityOrder = [
    "swarm",
    "incorporeal",
    "regeneration",
    "dragon_outsider",
    "spellcaster",
    "dr_martial",
    "martial_brute",
  ];

  const sample = [];
  const globalArchetypeCounts = {};
  for (let cr = 1; cr <= 20; cr++) {
    const candidates = (byCr.get(cr) ?? []).slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const picked = [];
    const pickedIds = new Set();
    const usedBuckets = new Set();

    // Pass 1: maximize global representation of rare archetypes (swarm/incorporeal/regen) first,
    // then ensure archetype diversity within each CR band.
    const sortedBuckets = priorityOrder.slice().sort((a, b) => {
      if (["swarm", "incorporeal", "regeneration"].includes(a) && !["swarm", "incorporeal", "regeneration"].includes(b)) return -1;
      if (!["swarm", "incorporeal", "regeneration"].includes(a) && ["swarm", "incorporeal", "regeneration"].includes(b)) return 1;
      return (globalArchetypeCounts[a] ?? 0) - (globalArchetypeCounts[b] ?? 0);
    });

    for (const bucket of sortedBuckets) {
      if (picked.length >= perCr) break;
      const match = candidates.find((c) => !pickedIds.has(c.id) && classify(c) === bucket);
      if (match) {
        picked.push({ ...match, _replayArchetype: bucket });
        pickedIds.add(match.id);
        usedBuckets.add(bucket);
        globalArchetypeCounts[bucket] = (globalArchetypeCounts[bucket] ?? 0) + 1;
      }
    }

    // Pass 2: fill any remaining slots deterministically.
    for (const c of candidates) {
      if (picked.length >= perCr) break;
      if (pickedIds.has(c.id)) continue;
      const bucket = classify(c);
      picked.push({ ...c, _replayArchetype: bucket });
      pickedIds.add(c.id);
      globalArchetypeCounts[bucket] = (globalArchetypeCounts[bucket] ?? 0) + 1;
    }

    sample.push(...picked);
  }

  return {
    sample,
    stats: {
      totalIrRows: allRows.length,
      totalSwarmsInIr: totalSwarms,
      totalIncorporealInIr: totalIncorporeal,
      totalRegenerationInIr: totalRegen,
      sampleSize: sample.length,
      archetypeCounts: globalArchetypeCounts,
    },
  };
}

/**
 * Create a gap/defect aggregator that ranks gaps by table frequency and severity weight.
 *
 * @returns {object} Gap tracker with `record`, `bumpFreq`, and `finalize`.
 */
function createHeatmapTracker() {
  const gaps = new Map();
  const corpusFrequency = new Map();

  const bumpFreq = (name, amount = 1) => {
    const key = normalizeLookupKey(name);
    if (!key) return;
    corpusFrequency.set(key, (corpusFrequency.get(key) ?? 0) + amount);
  };

  const record = ({ kind, key, label, severity = 1, corpus, entityId, detail = "" }) => {
    const mapKey = `${kind}::${normalizeLookupKey(key || label)}`;
    let entry = gaps.get(mapKey);
    if (!entry) {
      entry = {
        kind,
        key: String(key || label),
        label: String(label || key),
        severity,
        hitCount: 0,
        weightedScore: 0,
        corpora: new Set(),
        examples: [],
      };
      gaps.set(mapKey, entry);
    }
    entry.severity = Math.max(entry.severity, severity);
    entry.hitCount += 1;
    entry.weightedScore = Number((entry.hitCount * entry.severity).toFixed(2));
    entry.corpora.add(corpus);
    if (entry.examples.length < 6) {
      entry.examples.push({ corpus, entityId, detail });
    }
  };

  const finalize = () => {
    const rankedGaps = [...gaps.values()]
      .map((g) => ({
        kind: g.kind,
        key: g.key,
        label: g.label,
        severity: g.severity,
        hitCount: g.hitCount,
        weightedScore: g.weightedScore,
        corpora: [...g.corpora].sort((a, b) => a.localeCompare(b)),
        examples: g.examples,
      }))
      .sort((a, b) => (b.weightedScore - a.weightedScore) || (b.hitCount - a.hitCount) || a.key.localeCompare(b.key));

    const freqObj = Object.fromEntries(
      [...corpusFrequency].sort((a, b) => a[0].localeCompare(b[0])),
    );

    const byKind = {};
    for (const g of rankedGaps) {
      byKind[g.kind] = (byKind[g.kind] ?? 0) + g.hitCount;
    }

    return { rankedGaps, byKind, corpusFrequency: freqObj };
  };

  return { record, bumpFreq, finalize };
}

/**
 * Load compiled lookup indexes from `packs/next-overrides/` and real Foundry pack indexes.
 *
 * @returns {Promise<object>} Lookup tables across packs and compiled JSON overrides.
 */
async function buildPackLookupIndexes() {
  const { game } = globalThis;
  const overridesDir = path.join(REPO_ROOT, "packs/next-overrides");
  const readJson = (name) => JSON.parse(fs.readFileSync(path.join(overridesDir, name), "utf8"));

  const compiledFeats = readJson("compiled_feats_prereqs.json");
  const compiledArchs = readJson("compiled_archetype_rules.json");
  const compiledRaces = readJson("compiled_races_catalog.json");
  const compiledEquip = readJson("compiled_equipment_catalog.json");
  const compiledItems = readJson("compiled_item_rules.json");
  const compiledTraits = readJson("compiled_trait_rules.json");

  const classesPack = game.packs.get("pf1-next.classes");
  const classIndex = await classesPack.getIndex({ fields: ["name", "system.tag", "system.subType"] });
  const classDocCache = new Map();

  const loadClassDoc = async (classKey, level) => {
    let baseObj = classDocCache.get(classKey);
    if (!baseObj) {
      const wantName = CLASS_KEY_TO_NAME[classKey] ?? classKey.replace(/^class:/, "");
      const normWant = normalizeLookupKey(wantName);
      const entry = classIndex.find((e) => normalizeLookupKey(e.name) === normWant)
        ?? classIndex.find((e) => normalizeLookupKey(e.system?.tag ?? "") === normWant);
      if (!entry) return null;
      const doc = await classesPack.getDocument(entry._id);
      baseObj = doc.toObject();
      delete baseObj._id;
      classDocCache.set(classKey, baseObj);
    }
    const cloned = globalThis.foundry.utils.deepClone(baseObj);
    cloned.system.level = level;
    return cloned;
  };

  const featByKey = new Map();
  for (const f of compiledFeats.feats ?? []) {
    featByKey.set(normalizeLookupKey(f.name), f);
    if (f.featId) featByKey.set(normalizeLookupKey(f.featId.replace(/^feat:/, "").replaceAll("_", " ")), f);
  }

  const featPack = game.packs.get("pf1-next.feats");
  const featPackIndex = await featPack.getIndex({ fields: ["name", "system.subType"] });
  const featPackByKey = new Map();
  for (const e of featPackIndex) {
    featPackByKey.set(normalizeLookupKey(e.name), e);
  }
  const featDocCache = new Map();
  const loadFeatDoc = async (featName) => {
    const key = normalizeLookupKey(featName);
    if (!featDocCache.has(key)) {
      const entry = featPackByKey.get(key);
      if (entry) {
        const doc = await featPack.getDocument(entry._id);
        const obj = doc.toObject();
        delete obj._id;
        featDocCache.set(key, obj);
      }
      else {
        featDocCache.set(key, null);
      }
    }
    const cached = featDocCache.get(key);
    return cached ? structuredClone(cached) : null;
  };

  const racePack = game.packs.get("pf1-next.races");
  const racePackIndex = await racePack.getIndex({ fields: ["name"] });
  const racePackByKey = new Map();
  for (const e of racePackIndex) racePackByKey.set(normalizeLookupKey(e.name), e);

  const raceByKey = new Map();
  for (const r of compiledRaces.races ?? []) {
    raceByKey.set(normalizeLookupKey(r.name), r);
  }

  const archByKey = new Map();
  for (const a of compiledArchs.archetypes ?? []) {
    archByKey.set(normalizeLookupKey(a.name), a);
  }

  const traitByKey = new Map();
  for (const t of compiledTraits.traits ?? []) {
    traitByKey.set(normalizeLookupKey(t.name), t);
  }

  const itemPackIds = [
    "pf1-next.items",
    "pf1-next.armors-and-shields",
    "pf1-next.weapons-and-ammo",
    "pf1-next.ultimate-equipment",
  ];
  const itemPackByKey = new Map();
  const itemPackBaseByKey = new Map();
  for (const pid of itemPackIds) {
    const pack = game.packs.get(pid);
    if (!pack) continue;
    const idx = await pack.getIndex({ fields: ["name"] });
    for (const e of idx) {
      const k = normalizeLookupKey(e.name);
      if (!itemPackByKey.has(k)) itemPackByKey.set(k, { packId: pid, entry: e });
      const bk = extractBaseItemName(e.name);
      if (bk && !itemPackBaseByKey.has(bk)) itemPackBaseByKey.set(bk, { packId: pid, entry: e });
    }
  }

  const compiledEquipByKey = new Map();
  const compiledEquipBaseByKey = new Map();
  for (const eq of [...(compiledEquip.items ?? []), ...(compiledEquip.weapons ?? []), ...(compiledEquip.armors ?? []), ...(compiledEquip.equipment ?? []), ...(compiledEquip.entries ?? [])]) {
    if (!eq?.name) continue;
    const k = normalizeLookupKey(eq.name);
    if (!compiledEquipByKey.has(k)) compiledEquipByKey.set(k, eq);
    const bk = extractBaseItemName(eq.name);
    if (bk && !compiledEquipBaseByKey.has(bk)) compiledEquipBaseByKey.set(bk, eq);
  }
  for (const it of compiledItems.items ?? []) {
    if (it.kind !== "item" || !it.name) continue;
    const k = normalizeLookupKey(it.name);
    if (!compiledEquipByKey.has(k)) compiledEquipByKey.set(k, it);
    const bk = extractBaseItemName(it.name);
    if (bk && !compiledEquipBaseByKey.has(bk)) compiledEquipBaseByKey.set(bk, it);
  }

  return {
    loadClassDoc,
    loadFeatDoc,
    classIndex,
    featByKey,
    featPackByKey,
    featPack,
    raceByKey,
    racePackByKey,
    archByKey,
    traitByKey,
    itemPackByKey,
    itemPackBaseByKey,
    compiledEquipByKey,
    compiledEquipBaseByKey,
    rawCompiledCounts: {
      feats: (compiledFeats.feats ?? []).length,
      archetypes: (compiledArchs.archetypes ?? []).length,
      races: (compiledRaces.races ?? []).length,
      traits: (compiledTraits.traits ?? []).length,
      itemPackEntries: itemPackByKey.size,
      compiledEquipEntries: compiledEquipByKey.size,
    },
  };
}

/**
 * Parse a `combat_summary.saves` string like `"Fort +15, Ref +9 (+10 hasted), Will +11"`.
 *
 * @param {string} raw - Summary saves string.
 * @returns {{ fort?: number, ref?: number, will?: number } | null} Parsed base save values.
 */
function parseCombatSummarySaves(raw) {
  if (typeof raw !== "string") return null;
  const out = {};
  const fort = /Fort\s*([+-]?\d+)/i.exec(raw);
  const ref = /Ref\s*([+-]?\d+)/i.exec(raw);
  const will = /Will\s*([+-]?\d+)/i.exec(raw);
  if (fort) out.fort = Number(fort[1]);
  if (ref) out.ref = Number(ref[1]);
  if (will) out.will = Number(will[1]);
  return Object.keys(out).length === 3 ? out : null;
}

/**
 * Build structured Foundry embedded items for a character build (Corpus 1 or 2).
 *
 * @param {object} build - Build specification.
 * @param {object} indexes - Pack lookup indexes.
 * @param {boolean} [includeExpectedSaveBuffs] - Include explicit oracle gear/class save bonuses.
 * @returns {Promise<{ embeddedItems: object[], missingClasses: string[] }>} Embedded items and missing class keys.
 */
async function buildActorEmbeddedItems(build, indexes, includeExpectedSaveBuffs = false) {
  const embeddedItems = [];
  const missingClasses = [];

  for (const [clsKey, clsLvl] of Object.entries(build.class_levels ?? {})) {
    const doc = await indexes.loadClassDoc(clsKey, Number(clsLvl));
    if (!doc) {
      missingClasses.push(clsKey);
      continue;
    }
    embeddedItems.push(doc);
  }

  let chIdx = 1;
  const nextCid = () => `sr${String(chIdx++).padStart(6, "0")}`;

  for (const [ab, bonus] of Object.entries(build.gear_ability_bonuses ?? {})) {
    const val = Number(bonus);
    if (!(val > 0)) continue;
    const cid = nextCid();
    embeddedItems.push({
      name: `Gear +${val} ${ab.toUpperCase()}`,
      type: "equipment",
      system: {
        subType: "wondrous",
        equipped: true,
        carried: true,
        changes: { [cid]: { _id: cid, formula: String(val), target: ab, type: "enh" } },
      },
    });
  }
  for (const [ab, bonus] of Object.entries(build.inherent_bonuses ?? {})) {
    const val = Number(bonus);
    if (!(val > 0)) continue;
    const cid = nextCid();
    embeddedItems.push({
      name: `Inherent +${val} ${ab.toUpperCase()}`,
      type: "feat",
      system: {
        subType: "misc",
        changes: { [cid]: { _id: cid, formula: String(val), target: ab, type: "inherent" } },
      },
    });
  }

  if (includeExpectedSaveBuffs && build.expected) {
    if (build.expected.cloak_resistance > 0) {
      const cid = nextCid();
      embeddedItems.push({
        name: `Cloak of Resistance +${build.expected.cloak_resistance}`,
        type: "equipment",
        system: {
          subType: "wondrous",
          equipped: true,
          carried: true,
          changes: { [cid]: { _id: cid, formula: String(build.expected.cloak_resistance), target: "allSavingThrows", type: "resist" } },
        },
      });
    }
    if (build.expected.ring_deflection > 0) {
      const cid = nextCid();
      embeddedItems.push({
        name: `Ring of Protection +${build.expected.ring_deflection}`,
        type: "equipment",
        system: {
          subType: "wondrous",
          equipped: true,
          carried: true,
          changes: { [cid]: { _id: cid, formula: String(build.expected.ring_deflection), target: "ac", type: "deflection" } },
        },
      });
    }
    if (build.expected.amulet_natural_armor > 0) {
      const cid = nextCid();
      embeddedItems.push({
        name: `Amulet of Natural Armor +${build.expected.amulet_natural_armor}`,
        type: "equipment",
        system: {
          subType: "wondrous",
          equipped: true,
          carried: true,
          changes: { [cid]: { _id: cid, formula: String(build.expected.amulet_natural_armor), target: "nac", type: "enh" } },
        },
      });
    }
    if (build.expected.divine_grace > 0) {
      const cid = nextCid();
      embeddedItems.push({
        name: "Divine Grace",
        type: "feat",
        system: {
          subType: "classFeat",
          changes: { [cid]: { _id: cid, formula: "max(0, @abilities.cha.mod)", target: "allSavingThrows", type: "untyped" } },
        },
      });
    }
    if (build.expected.indomitable_faith > 0) {
      const cid = nextCid();
      embeddedItems.push({
        name: "Indomitable Faith",
        type: "feat",
        system: {
          subType: "trait",
          changes: { [cid]: { _id: cid, formula: "1", target: "will", type: "trait" } },
        },
      });
    }
    if (build.expected.luck_saves > 0) {
      const cid = nextCid();
      embeddedItems.push({
        name: "Sacred Tattoo (+ Fate's Favored)",
        type: "feat",
        system: {
          subType: "racial",
          changes: { [cid]: { _id: cid, formula: String(build.expected.luck_saves), target: "allSavingThrows", type: "luck" } },
        },
      });
    }
  }
  else {
    // Corpus 2: hydrate core Cloak of Resistance / Indomitable Faith when listed explicitly in build.items / traits.
    for (const item of build.items ?? []) {
      const cloakMatch = /^Cloak of Resistance \+(\d+)/i.exec(String(item.name ?? ""));
      if (cloakMatch) {
        const cid = nextCid();
        embeddedItems.push({
          name: item.name,
          type: "equipment",
          system: {
            subType: "wondrous",
            equipped: true,
            carried: true,
            changes: { [cid]: { _id: cid, formula: cloakMatch[1], target: "allSavingThrows", type: "resist" } },
          },
        });
      }
    }
    if ((build.traits ?? []).some((t) => normalizeLookupKey(t) === "indomitable faith")) {
      const cid = nextCid();
      embeddedItems.push({
        name: "Indomitable Faith",
        type: "feat",
        system: {
          subType: "trait",
          changes: { [cid]: { _id: cid, formula: "1", target: "will", type: "trait" } },
        },
      });
    }
  }

  for (const fRow of build.feats_by_level ?? []) {
    const featName = String(fRow.feat);
    const hydrated = includeExpectedSaveBuffs && indexes.loadFeatDoc
      ? await indexes.loadFeatDoc(featName)
      : null;
    embeddedItems.push(hydrated ?? {
      name: featName,
      type: "feat",
      system: { subType: "feat" },
    });
  }

  for (const tr of build.traits ?? []) {
    if (normalizeLookupKey(tr) === "indomitable faith") continue;
    embeddedItems.push({
      name: String(tr),
      type: "feat",
      system: { subType: "trait" },
    });
  }

  return { embeddedItems, missingClasses };
}

/**
 * Compute pre-gear ability scores from `base_abilities` (which already includes
 * racial ability modifiers in Track B's schema) plus `level_up_bumps`.
 * Matches `pf1_sys/export_foundry_oracle.py:63-70`.
 *
 * @param {object} build - Build specification.
 * @returns {Record<string, number>} Pre-gear ability scores.
 */
function computePreGearAbilities(build) {
  const out = {};
  for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
    out[ab] = Number(build.base_abilities?.[ab] ?? 10);
  }
  for (const targetAb of Object.values(build.level_up_bumps ?? {})) {
    if (targetAb in out) out[targetAb] += 1;
  }
  return out;
}

/**
 * Replay Corpus 1: All 10 Z3+Lean inventory builds from `proof-oracle.json`.
 *
 * @param {string} oraclePath - Path to `proof-oracle.json`.
 * @param {object} indexes - Pack lookup indexes.
 * @param {object} tracker - Heatmap tracker.
 * @returns {Promise<object>} Corpus 1 replay summary.
 */
async function replayCorpus1Inventory(oraclePath, indexes, tracker) {
  const oracle = JSON.parse(fs.readFileSync(oraclePath, "utf8"));
  const results = [];
  let passed = 0;

  for (const build of oracle.builds ?? []) {
    tracker.bumpFreq(build.race);
    for (const c of Object.keys(build.class_levels ?? {})) tracker.bumpFreq(CLASS_KEY_TO_NAME[c] ?? c);
    for (const a of build.archetypes ?? []) tracker.bumpFreq(a);
    for (const f of build.feats_by_level ?? []) tracker.bumpFreq(f.feat);
    for (const t of build.traits ?? []) tracker.bumpFreq(t);
    for (const it of build.items ?? []) tracker.bumpFreq(extractBaseItemName(it.name));

    const { embeddedItems, missingClasses } = await buildActorEmbeddedItems(build, indexes, true);
    const preGear = build.expected?.pre_gear_abilities ?? computePreGearAbilities(build);
    const actor = await createHeadlessActor({
      name: build.name,
      type: "character",
      system: {
        abilities: Object.fromEntries(Object.entries(preGear).map(([k, v]) => [k, { value: v }])),
        details: { alignment: ALIGN_MAP[build.alignment] ?? "tn" },
      },
      items: embeddedItems,
    });

    const mismatches = missingClasses.map((mc) => `missing_class:${mc}`);

    const exp = build.expected;
    for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
      const gotTot = actor.system.abilities[ab].total;
      const gotMod = actor.system.abilities[ab].mod;
      if (gotTot !== exp.final_abilities[ab]) mismatches.push(`ability_${ab}:got=${gotTot},exp=${exp.final_abilities[ab]}`);
      if (gotMod !== exp.ability_mods[ab]) mismatches.push(`mod_${ab}:got=${gotMod},exp=${exp.ability_mods[ab]}`);
    }
    const gotBab = actor.system.attributes.bab.total;
    if (gotBab !== exp.bab) mismatches.push(`bab:got=${gotBab},exp=${exp.bab}`);

    for (const sv of ["fort", "ref", "will"]) {
      const gotBase = actor.pf1eNext?.stage1?._inputSnapshot?.baseSaves?.[sv];
      const gotTot = actor.system.attributes.savingThrows[sv].total;
      if (gotBase !== exp.base_saves[sv]) mismatches.push(`base_${sv}:got=${gotBase},exp=${exp.base_saves[sv]}`);
      if (gotTot !== exp.total_saves[sv]) mismatches.push(`total_${sv}:got=${gotTot},exp=${exp.total_saves[sv]}`);
    }

    for (const m of mismatches) {
      const mKey = m.split(":", 1)[0];
      tracker.record({
        kind: "INVENTORY_STAT_MISMATCH",
        key: mKey,
        label: `Corpus 1 mismatch: ${mKey}`,
        severity: 5,
        corpus: "corpus1_inventory10",
        entityId: build.build_id,
        detail: m,
      });
    }

    if (mismatches.length === 0) passed++;
    results.push({
      buildId: build.build_id,
      ruleset: build.ruleset,
      ok: mismatches.length === 0,
      mismatches,
    });
  }

  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    builds: results,
  };
}

/**
 * Extract an explicit parameterized choice from a build feat row (name or purpose),
 * returning null when no choice is declared. Strictly honest — never invents choices.
 *
 * @param {string} featName - Feat display name (e.g. `"Weapon Focus (Kinetic Blast)"` or `"Spell Focus"`).
 * @param {string} [purpose] - Optional build feat purpose string.
 * @returns {{ baseName: string, baseIdSlug: string, choice: string | null }} Parsed feat info.
 */
function parseParameterizedFeatRow(featName, purpose = "") {
  const rawName = String(featName ?? "").trim();
  const parenMatch = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(rawName);
  const baseName = parenMatch ? parenMatch[1].trim() : rawName;
  const baseKey = normalizeLookupKey(baseName);
  const baseIdSlug = baseKey.replaceAll(/\s+/g, "_");
  if (parenMatch) {
    return { baseName, baseIdSlug, choice: parenMatch[2].trim() };
  }

  const pText = String(purpose ?? "");
  if (baseKey === "spell focus" || baseKey === "greater spell focus") {
    const schoolMatch = /\b(abjuration|conjuration|divination|enchantment|evocation|illusion|necromancy|transmutation)\b/i.exec(pText);
    if (schoolMatch) {
      return { baseName, baseIdSlug, choice: schoolMatch[1].toLowerCase() };
    }
  }
  if (
    baseKey === "weapon focus"
    || baseKey === "greater weapon focus"
    || baseKey === "weapon specialization"
    || baseKey === "greater weapon specialization"
    || baseKey === "improved critical"
  ) {
    const wfParen = new RegExp(`${baseName.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\(([^)]+)\\)`, "i").exec(pText);
    if (wfParen) {
      return { baseName, baseIdSlug, choice: wfParen[1].trim() };
    }
    const withMatch = /\bwith\s+([a-z][a-z\s'-]{1,28}?)(?:\s+(?:for|to|and|when|in|on|against|while)\b|[.,;:()]|$)/i.exec(pText);
    if (withMatch) {
      return { baseName, baseIdSlug, choice: withMatch[1].trim() };
    }
  }
  return { baseName, baseIdSlug, choice: null };
}

/**
 * Derive explicit extra class features declared by a build (e.g. Oracle Life mystery
 * granting `channel_energy` via the Channel revelation).
 *
 * @param {object} build - Standard-30 build entry.
 * @returns {string[]} Extra active class feature tags.
 */
function deriveBuildDeclaredClassFeatures(build) {
  const extras = [];
  const hasOracle = Object.keys(build.class_levels ?? {}).some((k) => k.replace(/^class:/, "") === "oracle");
  if (hasOracle) {
    const metaText = [
      String(build.mystery ?? ""),
      String(build.oracle_mystery ?? ""),
      String(build.name ?? ""),
      String(build.summary ?? ""),
      ...(Array.isArray(build.raw_notes) ? build.raw_notes.map(String) : []),
    ].join(" ");
    if (/\blife\b/i.test(metaText) && /\bchannel\b/i.test(metaText)) {
      extras.push("channel_energy");
    }
  }
  return extras;
}

/**
 * Compute permanent worn ability enhancement bonuses from `gear_ability_bonuses`
 * plus any explicit worn Headband/Belt item `ability_bonuses` (never double-counting).
 *
 * @param {object} build - Build specification.
 * @returns {Record<string, number>} Effective permanent gear enhancement bonus per ability.
 */
function computePermanentGearAbilityBonuses(build) {
  const out = {};
  for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
    let best = Number(build.gear_ability_bonuses?.[ab] ?? 0);
    for (const item of build.items ?? []) {
      const slot = String(item?.slot ?? "").toLowerCase();
      if (slot === "headband" || slot === "belt" || /\b(?:headband|belt)\b/i.test(String(item?.name ?? ""))) {
        const itemBonus = Number(item?.ability_bonuses?.[ab] ?? 0);
        if (itemBonus > best) best = itemBonus;
      }
    }
    out[ab] = Number.isFinite(best) && best > 0 ? best : 0;
  }
  return out;
}

/**
 * Convert raw build alignment string (e.g. `"NG"`, `"TN"`) to canonical `PF1Alignment`.
 *
 * @param {string} raw - Build alignment string.
 * @returns {string} Canonical uppercase alignment code (`LG`..`CE`, `N`).
 */
function toCanonicalDagAlignment(raw) {
  const up = String(raw ?? "N").trim().toUpperCase();
  if (up === "TN" || up === "TRUE NEUTRAL") return "N";
  if (["LG", "NG", "CG", "LN", "N", "CN", "LE", "NE", "CE"].includes(up)) return up;
  return "N";
}

/**
 * Replay Corpus 2: All 30 Standard PF1e Builds through real Headless Foundry `ActorPF`
 * and `PrerequisiteDAG.validateSchedule`, logging every missing pack doc and stat mismatch.
 *
 * @param {string} trackBDir - Track B repository root.
 * @param {object} indexes - Pack lookup indexes.
 * @param {object} tracker - Heatmap tracker.
 * @returns {Promise<object>} Corpus 2 replay summary.
 */
async function replayCorpus2Standard30(trackBDir, indexes, tracker) {
  const { builds, loader } = loadStandard30Builds(trackBDir);
  const { PrerequisiteDAG, normalizeFeatId } = globalThis.pf1.next.engine;
  const resolveBuilderContentItem = globalThis.pf1.next.ux?.resolveBuilderContentItem;
  const dag = new PrerequisiteDAG();

  const results = [];
  let coreStatsMatched = 0;
  let totalFeatsChecked = 0;
  let featsInCompiledPrereqs = 0;
  let featsInPack = 0;
  let totalItemsChecked = 0;
  let itemsExactInPack = 0;
  let itemsBaseInPack = 0;
  let itemsInCompiledEquip = 0;
  let dagLegalBuilds = 0;
  let archetypesTotal = 0;
  let archetypesResolved = 0;
  let racesMatched = 0;
  let totalTraits = 0;
  let traitsResolved = 0;
  let contentMaterializedTotal = 0;
  let contentMaterializedOk = 0;
  let contentMaterializationBuildsOk = 0;

  for (const build of builds) {
    const preGear = computePreGearAbilities(build);
    tracker.bumpFreq(build.race);
    const raceKey = normalizeLookupKey(build.race);
    const raceInPack = indexes.racePackByKey.has(raceKey);
    const raceInCompiled = indexes.raceByKey.has(raceKey);
    if (raceInPack || raceInCompiled) {
      racesMatched++;
    }
    else {
      tracker.record({
        kind: "MISSING_RACE",
        key: build.race,
        label: `Missing race: ${build.race}`,
        severity: 3,
        corpus: "corpus2_standard30",
        entityId: build.build_id,
      });
    }

    for (const arch of build.archetypes ?? []) {
      archetypesTotal++;
      tracker.bumpFreq(arch);
      if (indexes.archByKey.has(normalizeLookupKey(arch))) {
        archetypesResolved++;
      }
      else {
        tracker.record({
          kind: "MISSING_ARCHETYPE",
          key: arch,
          label: `Missing archetype: ${arch}`,
          severity: 4,
          corpus: "corpus2_standard30",
          entityId: build.build_id,
        });
      }
    }

    for (const tr of build.traits ?? []) {
      totalTraits++;
      tracker.bumpFreq(tr);
      if (indexes.traitByKey.has(normalizeLookupKey(tr))) {
        traitsResolved++;
      }
      else {
        tracker.record({
          kind: "MISSING_TRAIT",
          key: tr,
          label: `Missing trait: ${tr}`,
          severity: 2,
          corpus: "corpus2_standard30",
          entityId: build.build_id,
        });
      }
    }

    for (const c of Object.keys(build.class_levels ?? {})) {
      tracker.bumpFreq(CLASS_KEY_TO_NAME[c] ?? c);
    }

    const { embeddedItems, missingClasses } = await buildActorEmbeddedItems(build, indexes, false);
    for (const mc of missingClasses) {
      tracker.record({
        kind: "MISSING_CLASS",
        key: mc,
        label: `Missing class: ${mc}`,
        severity: 5,
        corpus: "corpus2_standard30",
        entityId: build.build_id,
      });
    }

    const actor = await createHeadlessActor({
      name: build.name,
      type: "character",
      system: {
        abilities: Object.fromEntries(Object.entries(preGear).map(([k, v]) => [k, { value: v }])),
        details: { alignment: ALIGN_MAP[build.alignment] ?? "tn" },
      },
      items: embeddedItems,
    });

    const mismatches = [];
    const expBab = build.verification?.computed_bab;
    const gotBab = actor.system.attributes.bab.total;
    if (typeof expBab === "number" && gotBab !== expBab) {
      mismatches.push(`bab:got=${gotBab},exp=${expBab}`);
    }

    const expBaseSaves = build.verification?.computed_saves ?? {};
    for (const sv of ["fort", "ref", "will"]) {
      const gotBase = actor.pf1eNext?.stage1?._inputSnapshot?.baseSaves?.[sv];
      if (typeof expBaseSaves[sv] === "number" && gotBase !== expBaseSaves[sv]) {
        mismatches.push(`base_${sv}:got=${gotBase},exp=${expBaseSaves[sv]}`);
      }
    }

    for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
      const expTotal = preGear[ab] + Number(build.gear_ability_bonuses?.[ab] ?? 0) + Number(build.inherent_bonuses?.[ab] ?? 0);
      const expMod = Math.floor((expTotal - 10) / 2);
      if (actor.system.abilities[ab].total !== expTotal) {
        mismatches.push(`ability_${ab}:got=${actor.system.abilities[ab].total},exp=${expTotal}`);
      }
      if (actor.system.abilities[ab].mod !== expMod) {
        mismatches.push(`mod_${ab}:got=${actor.system.abilities[ab].mod},exp=${expMod}`);
      }
    }

    // Check total saves vs combat_summary.saves (informational delta — reflects unhydrated feats/class abilities/buffs).
    const parsedSummarySaves = parseCombatSummarySaves(build.combat_summary?.saves);
    const totalSaveDeltas = {};
    if (parsedSummarySaves) {
      for (const sv of ["fort", "ref", "will"]) {
        const got = actor.system.attributes.savingThrows[sv].total;
        if (got !== parsedSummarySaves[sv]) {
          totalSaveDeltas[sv] = { got, summary: parsedSummarySaves[sv], delta: got - parsedSummarySaves[sv] };
        }
      }
    }

    for (const m of mismatches) {
      const mKey = m.split(":", 1)[0];
      tracker.record({
        kind: "STANDARD30_STAT_MISMATCH",
        key: mKey,
        label: `Standard 30 stat mismatch: ${mKey}`,
        severity: 5,
        corpus: "corpus2_standard30",
        entityId: build.build_id,
        detail: m,
      });
    }

    // Feat resolution + PrerequisiteDAG schedule validation.
    const scheduledPicks = [];
    const missingFeats = [];
    const featChoicesByLevel = [];
    let buildContentOk = true;
    const materializationErrors = [];
    for (const fRow of build.feats_by_level ?? []) {
      totalFeatsChecked++;
      const fName = String(fRow.feat);
      const parsedFeat = parseParameterizedFeatRow(fName, fRow.purpose);
      tracker.bumpFreq(fName);
      const fKey = normalizeLookupKey(fName);
      const baseKey = normalizeLookupKey(parsedFeat.baseName);
      const inPack = indexes.featPackByKey.has(fKey) || (baseKey !== fKey && indexes.featPackByKey.has(baseKey));
      const compiledFeat = indexes.featByKey.get(fKey) ?? (baseKey === fKey ? undefined : indexes.featByKey.get(baseKey));
      if (inPack) {
        featsInPack++;
      }
      else {
        tracker.record({
          kind: "MISSING_FEAT_PACK_DOC",
          key: fName,
          label: `Feat missing from pf1-next.feats pack: ${fName}`,
          severity: 1.5,
          corpus: "corpus2_standard30",
          entityId: build.build_id,
        });
      }
      if (compiledFeat) {
        featsInCompiledPrereqs++;
        const pickLevel = Number(fRow.level ?? 1);
        const canonicalId = normalizeFeatId(compiledFeat.featId ?? parsedFeat.baseName);
        if (parsedFeat.choice) {
          featChoicesByLevel.push({ level: pickLevel, featId: canonicalId, choice: parsedFeat.choice });
        }
        scheduledPicks.push({
          takenLevel: pickLevel,
          feat: {
            id: canonicalId,
            name: compiledFeat.name,
            prerequisites: compiledFeat.prerequisites ?? [],
            eitrStatus: compiledFeat.eitrStatus,
            eitrPrerequisites: compiledFeat.eitrPrerequisites,
          },
        });
      }
      else {
        missingFeats.push(fName);
        tracker.record({
          kind: "MISSING_FEAT_PREREQ_NODE",
          key: fName,
          label: `Feat missing from compiled_feats_prereqs: ${fName}`,
          severity: 3,
          corpus: "corpus2_standard30",
          entityId: build.build_id,
        });
      }

      if (typeof resolveBuilderContentItem === "function") {
        contentMaterializedTotal++;
        try {
          const mat = await resolveBuilderContentItem({
            kind: "feat",
            name: parsedFeat.baseName,
            id: compiledFeat?.featId ?? normalizeFeatId(parsedFeat.baseName),
            ...(parsedFeat.choice ? { choices: { selection: parsedFeat.choice } } : {}),
          });
          if (mat?.itemData.type && mat.itemData.name) {
            contentMaterializedOk++;
          }
          else {
            buildContentOk = false;
            materializationErrors.push(`feat:${fName}:invalid_payload`);
          }
        }
        catch (err) {
          buildContentOk = false;
          materializationErrors.push(`feat:${fName}:${err.message}`);
        }
      }
    }

    if (typeof resolveBuilderContentItem === "function") {
      for (const tr of build.traits ?? []) {
        contentMaterializedTotal++;
        try {
          const mat = await resolveBuilderContentItem({ kind: "trait", name: String(tr) });
          if (mat?.itemData.type && mat.itemData.name) {
            contentMaterializedOk++;
          }
          else {
            buildContentOk = false;
            materializationErrors.push(`trait:${tr}:invalid_payload`);
          }
        }
        catch (err) {
          buildContentOk = false;
          materializationErrors.push(`trait:${tr}:${err.message}`);
        }
      }
    }

    const totalBuildLevel = Number(build.level ?? 12);
    const gearAbilityBonuses = computePermanentGearAbilityBonuses(build);
    const extraClassFeatures = deriveBuildDeclaredClassFeatures(build);
    const dagAlignment = toCanonicalDagAlignment(build.alignment);
    let dagOk = false;
    let dagFailures = [];
    try {
      const dagRes = dag.validateSchedule(scheduledPicks, (lvl, priorFeats) => {
        const ratio = totalBuildLevel > 0 ? Math.min(1, lvl / totalBuildLevel) : 1;
        const scaledBab = Math.floor(gotBab * ratio);
        const classLevelsAtLvl = {};
        for (const [ck, cl] of Object.entries(build.class_levels ?? {})) {
          classLevelsAtLvl[ck.replace(/^class:/, "")] = Math.max(1, Math.round(Number(cl) * ratio));
        }
        const abilitiesAtLvl = {};
        let gearScale = 0;
        if (lvl >= 12) gearScale = 1;
        else if (lvl >= 8) gearScale = 0.67;
        else if (lvl >= 5) gearScale = 0.34;
        for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
          const rawBonus = gearAbilityBonuses[ab] ?? 0;
          const scaledGear = rawBonus > 0 ? Math.min(rawBonus, Math.floor((rawBonus * gearScale) / 2) * 2) : 0;
          abilitiesAtLvl[ab] = preGear[ab] + scaledGear;
        }
        const maxSpellLevelByTradition = {};
        const ARCANE_FULL = new Set(["wizard", "sorcerer", "arcanist", "witch"]);
        const DIVINE_FULL = new Set(["cleric", "druid", "oracle", "shaman"]);
        const PSYCHIC_FULL = new Set(["psychic"]);
        const ARCANE_6 = new Set(["bard", "magus", "summoner", "unchained_summoner", "skald", "bloodrager"]);
        const DIVINE_6 = new Set(["inquisitor", "warpriest", "hunter", "paladin", "ranger", "antipaladin"]);
        const PSYCHIC_6 = new Set(["mesmerist", "occultist", "spiritualist"]);
        for (const [ck, cLvl] of Object.entries(classLevelsAtLvl)) {
          const key = ck.toLowerCase();
          if (ARCANE_FULL.has(key)) maxSpellLevelByTradition.arcane = Math.max(maxSpellLevelByTradition.arcane ?? 0, Math.min(9, Math.ceil(cLvl / 2)));
          else if (ARCANE_6.has(key)) maxSpellLevelByTradition.arcane = Math.max(maxSpellLevelByTradition.arcane ?? 0, Math.min(6, Math.ceil(cLvl / 3)));
          if (DIVINE_FULL.has(key)) maxSpellLevelByTradition.divine = Math.max(maxSpellLevelByTradition.divine ?? 0, Math.min(9, Math.ceil(cLvl / 2)));
          else if (DIVINE_6.has(key)) maxSpellLevelByTradition.divine = Math.max(maxSpellLevelByTradition.divine ?? 0, Math.min(6, Math.ceil(cLvl / 3)));
          if (PSYCHIC_FULL.has(key)) maxSpellLevelByTradition.psychic = Math.max(maxSpellLevelByTradition.psychic ?? 0, Math.min(9, Math.ceil(cLvl / 2)));
          else if (PSYCHIC_6.has(key)) maxSpellLevelByTradition.psychic = Math.max(maxSpellLevelByTradition.psychic ?? 0, Math.min(6, Math.ceil(cLvl / 3)));
        }
        const ownedFeatChoices = {};
        for (const fc of featChoicesByLevel) {
          if (fc.level <= lvl) {
            ownedFeatChoices[fc.featId] ??= [];
            if (!ownedFeatChoices[fc.featId].includes(fc.choice)) {
              ownedFeatChoices[fc.featId].push(fc.choice);
            }
          }
        }
        return {
          rulesetVariant: "paizo_1pp",
          characterLevel: lvl,
          bab: scaledBab,
          abilities: abilitiesAtLvl,
          classLevels: classLevelsAtLvl,
          ownedFeats: priorFeats,
          ownedFeatChoices,
          extraClassFeatures,
          alignment: dagAlignment,
          maxSpellLevelByTradition,
          skillRanks: build.skill_ranks ?? {},
        };
      });
      dagOk = Boolean(dagRes.legal);
      if (!dagOk) {
        dagFailures = (dagRes.results ?? [])
          .filter((r) => !r.legal)
          .slice(0, 5)
          .map((r) => `${r.featName ?? r.featId ?? "feat"}: ${(r.missingPrerequisites ?? []).join("; ")}`);
        if (dagRes.hasCycle) {
          dagFailures.unshift(`cycle:${(dagRes.cycleNodes ?? []).join(",")}`);
        }
      }
    }
    catch (err) {
      dagFailures = [`dag_exception:${err.message}`];
    }
    if (dagOk) dagLegalBuilds++;

    // Item resolution across real packs + compiled equipment catalog.
    const missingItems = [];
    for (const item of build.items ?? []) {
      totalItemsChecked++;
      const rawName = String(item.name ?? "");
      const baseKey = extractBaseItemName(rawName);
      tracker.bumpFreq(baseKey || rawName);
      const exactKey = normalizeLookupKey(rawName);
      const exactPack = indexes.itemPackByKey.has(exactKey);
      const basePack = baseKey ? indexes.itemPackBaseByKey.has(baseKey) : false;
      const inCompiled = indexes.compiledEquipByKey.has(exactKey) || (baseKey ? indexes.compiledEquipBaseByKey.has(baseKey) : false);
      if (exactPack) itemsExactInPack++;
      if (basePack || exactPack) itemsBaseInPack++;
      if (inCompiled) itemsInCompiledEquip++;
      if (!exactPack && !basePack && !inCompiled) {
        missingItems.push(rawName);
        tracker.record({
          kind: "MISSING_ITEM",
          key: baseKey || rawName,
          label: `Missing item: ${rawName}`,
          severity: 2.5,
          corpus: "corpus2_standard30",
          entityId: build.build_id,
          detail: `slot=${item.slot ?? "unknown"}`,
        });
      }

      if (typeof resolveBuilderContentItem === "function") {
        contentMaterializedTotal++;
        try {
          const mat = await resolveBuilderContentItem({ kind: "item", name: rawName });
          if (mat?.itemData.type && mat.itemData.name) {
            contentMaterializedOk++;
          }
          else {
            buildContentOk = false;
            materializationErrors.push(`item:${rawName}:invalid_payload`);
          }
        }
        catch (err) {
          buildContentOk = false;
          materializationErrors.push(`item:${rawName}:${err.message}`);
        }
      }
    }
    if (buildContentOk) contentMaterializationBuildsOk++;

    const coreOk = mismatches.length === 0 && missingClasses.length === 0;
    if (coreOk) coreStatsMatched++;

    results.push({
      buildId: build.build_id,
      name: build.name,
      classLevels: build.class_levels,
      coreOk,
      mismatches,
      missingClasses,
      totalSaveDeltasVsSummary: totalSaveDeltas,
      dagValid: dagOk,
      dagFailures,
      contentMaterializedOk: buildContentOk,
      materializationErrors,
      missingFeats,
      missingItems,
    });
  }

  return {
    loader,
    total: results.length,
    coreStatsMatched,
    coreStatsFailed: results.length - coreStatsMatched,
    dagLegalBuilds,
    contentMaterialization: {
      buildsOk: contentMaterializationBuildsOk,
      buildsTotal: results.length,
      entriesOk: contentMaterializedOk,
      entriesTotal: contentMaterializedTotal,
    },
    racesMatched,
    archetypes: { total: archetypesTotal, resolved: archetypesResolved },
    traits: { total: totalTraits, resolved: traitsResolved },
    feats: { total: totalFeatsChecked, inCompiledPrereqs: featsInCompiledPrereqs, inPack: featsInPack },
    items: {
      total: totalItemsChecked,
      exactInPack: itemsExactInPack,
      baseOrExactInPack: itemsBaseInPack,
      inCompiledEquip: itemsInCompiledEquip,
    },
    builds: results,
  };
}

/**
 * Replay Corpus 3A: All 15 Basic Monsters from `packs/basic-monsters/*.yaml`
 * directly into real Headless Foundry `ActorPF` NPCs and verify derived stats.
 *
 * @param {object} tracker - Heatmap tracker.
 * @returns {Promise<object>} Corpus 3A replay summary.
 */
async function replayCorpus3aBasicMonsters(tracker) {
  const { extractActorDefenses, evaluateSwarmDefenses } = globalThis.pf1.next.combat;
  const dir = path.join(REPO_ROOT, "packs/basic-monsters");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".yaml")).sort((a, b) => a.localeCompare(b));
  const results = [];
  let hydratedCleanly = 0;

  for (const file of files) {
    const rawDoc = yaml.load(fs.readFileSync(path.join(dir, file), "utf8"));
    const clone = globalThis.foundry.utils.deepClone(rawDoc);
    delete clone._id;
    delete clone._key;
    if (Array.isArray(clone.items)) {
      clone.items = clone.items.map((it) => {
        const ic = { ...it };
        delete ic._key;
        if (ic.name) tracker.bumpFreq(ic.name);
        return ic;
      });
    }

    const warnings = [];
    const origWarn = console.warn;
    const origErr = console.error;
    console.warn = (...args) => warnings.push(`WARN: ${args.map(String).join(" ")}`);
    console.error = (...args) => warnings.push(`ERROR: ${args.map(String).join(" ")}`);

    let actor = null;
    let crashError = null;
    try {
      actor = await createHeadlessActor(clone);
    }
    catch (err) {
      crashError = String(err?.stack ?? err?.message ?? err);
    }
    finally {
      console.warn = origWarn;
      console.error = origErr;
    }

    if (!actor || crashError) {
      tracker.record({
        kind: "BASIC_MONSTER_CRASH",
        key: rawDoc.name ?? file,
        label: `Basic monster failed ActorPF.create: ${rawDoc.name ?? file}`,
        severity: 6,
        corpus: "corpus3a_basic_monsters",
        entityId: file,
        detail: crashError ?? "null actor",
      });
      results.push({ file, name: rawDoc.name, ok: false, crashError, warnings });
      continue;
    }

    const ac = actor.system.attributes?.ac ?? {};
    const hp = actor.system.attributes?.hp ?? {};
    const saves = actor.system.attributes?.savingThrows ?? {};
    const speed = actor.system.attributes?.speed ?? {};
    const senses = actor.system.traits?.senses ?? {};
    const defenses = extractActorDefenses(actor);

    const mismatches = [];
    const checks = [
      ["ac.normal", ac.normal?.total],
      ["ac.touch", ac.touch?.total],
      ["ac.flatFooted", ac.flatFooted?.total],
      ["hp.max", hp.max],
      ["fort", saves.fort?.total],
      ["ref", saves.ref?.total],
      ["will", saves.will?.total],
      ["bab", actor.system.attributes?.bab?.total],
      ["cmb", actor.system.attributes?.cmb?.total],
      ["cmd", actor.system.attributes?.cmd?.total],
    ];
    for (const [k, v] of checks) {
      if (typeof v !== "number" || !Number.isFinite(v)) {
        mismatches.push(`non_finite:${k}=${String(v)}`);
      }
    }

    // Verify YAML source DR/DI/CI/senses survive prepareData() & extractActorDefenses().
    const srcDr = rawDoc.system?.traits?.dr ?? [];
    if (Array.isArray(srcDr) && srcDr.length > 0 && defenses.dr.length < srcDr.length) {
      mismatches.push(`dr_dropped:src=${srcDr.length},extracted=${defenses.dr.length}`);
    }
    const srcDv = Number(rawDoc.system?.traits?.senses?.dv?.value ?? 0);
    const gotDv = Number(senses.dv?.total ?? senses.dv?.value ?? 0);
    if (srcDv > 0 && gotDv < srcDv) {
      mismatches.push(`darkvision_mismatch:src=${srcDv},got=${gotDv}`);
    }
    if (String(rawDoc.name).toLowerCase().includes("swarm")) {
      const swarmEval = evaluateSwarmDefenses({ constituentSize: rawDoc.system?.traits?.size ?? "" });
      if (!swarmEval || !swarmEval.immuneToWeaponDamage) {
        mismatches.push(`swarm_defense_check_failed:size=${rawDoc.system?.traits?.size}`);
      }
    }

    const attackItems = actor.items.filter((i) => i.type === "attack" || i.type === "weapon").length;
    const anySpeedPositive = Object.values(speed).some((s) => Number(s?.total ?? 0) > 0);
    if (!anySpeedPositive) {
      mismatches.push("zero_all_speeds");
    }
    // Tightened RAW stat assertion for Wolf (Bestiary 1 p. 278 / CRB p. 134):
    // 2 HD Animal with 1 rank in Perception + Wis(+1) + Class Skill(+3) + Skill Focus(+3, NOT +6) = +8.
    if (String(rawDoc.name) === "Wolf") {
      const perMod = actor.system.skills?.per?.mod;
      if (typeof perMod === "number" && perMod !== 8) {
        mismatches.push(`wolf_perception_raw_mismatch:expected=8,got=${perMod}`);
      }
    }

    for (const m of mismatches) {
      const mKey = m.split(":", 1)[0];
      tracker.record({
        kind: "BASIC_MONSTER_DERIVED_MISMATCH",
        key: mKey,
        label: `Basic monster mismatch: ${mKey}`,
        severity: 3.5,
        corpus: "corpus3a_basic_monsters",
        entityId: rawDoc.name ?? file,
        detail: m,
      });
    }
    const uniqueWarningCounts = new Map();
    for (const w of warnings) {
      const key = w.slice(0, 140);
      uniqueWarningCounts.set(key, (uniqueWarningCounts.get(key) ?? 0) + 1);
    }
    const warningSummary = Array.from(uniqueWarningCounts, ([message, count]) => ({ message, count }));

    if (warnings.length > 0) {
      for (const ws of warningSummary.slice(0, 3)) {
        tracker.record({
          kind: "BASIC_MONSTER_VALIDATION_WARNING",
          key: ws.message,
          label: `Runtime warning on basic monsters: ${ws.message}`,
          severity: 2,
          corpus: "corpus3a_basic_monsters",
          entityId: rawDoc.name ?? file,
          detail: `count=${ws.count}`,
        });
      }
    }

    hydratedCleanly++;
    results.push({
      file,
      name: rawDoc.name,
      ok: true,
      cr: actor.system.details?.cr?.total ?? null,
      size: actor.system.traits?.size?.base ?? null,
      ac: { normal: ac.normal?.total, touch: ac.touch?.total, flatFooted: ac.flatFooted?.total },
      hpMax: hp.max,
      saves: { fort: saves.fort?.total, ref: saves.ref?.total, will: saves.will?.total },
      bab: actor.system.attributes?.bab?.total,
      cmb: actor.system.attributes?.cmb?.total,
      cmd: actor.system.attributes?.cmd?.total,
      speeds: Object.fromEntries(Object.entries(speed).map(([k, v]) => [k, v?.total ?? 0]).filter(([, v]) => v > 0)),
      senses: { dv: gotDv, ll: Boolean(senses.ll?.enabled) },
      defenses: {
        drCount: defenses.dr.length,
        erCount: defenses.energyResistance.length,
        diCount: defenses.energyImmunity.length,
        ciCount: defenses.conditionImmunity.length,
        incorporeal: defenses.incorporeal,
        swarmSize: defenses.swarmSize ?? null,
      },
      attackItems,
      totalWarnings: warnings.length,
      warnings: warningSummary,
      mismatches,
    });
  }

  return {
    total: files.length,
    hydratedCleanly,
    crashed: files.length - hydratedCleanly,
    withMismatches: results.filter((r) => (r.mismatches?.length ?? 0) > 0).length,
    withWarnings: results.filter((r) => (r.totalWarnings ?? 0) > 0).length,
    monsters: results,
  };
}

/**
 * Replay Corpus 3B: Stratified sample of 60 Bestiary monsters (3 per CR 1..20)
 * through real Headless Foundry `ActorPF` + `extractActorDefenses` + `evaluateSwarmDefenses`
 * + `resolveDamage` defense probes.
 *
 * @param {string} trackBDir - Track B repository root.
 * @param {object} tracker - Heatmap tracker.
 * @returns {Promise<object>} Corpus 3B replay summary.
 */
async function replayCorpus3bBestiary60(trackBDir, tracker) {
  const { extractActorDefenses, evaluateSwarmDefenses } = globalThis.pf1.next.combat;
  const { resolveDamage } = globalThis.pf1.next.engine;
  const irPath = path.join(trackBDir, "dataset/pf1_ir_v1/artemis_bestiary_structured.jsonl");
  const allRows = fs.readFileSync(irPath, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l));

  const { sample, stats } = selectStratifiedBestiary60(allRows, 3);
  const results = [];
  let drMismatches = 0;
  let erMismatches = 0;
  let swarmChecksOk = 0;
  let swarmTotal = 0;
  let incorpChecksOk = 0;
  let incorpTotal = 0;
  let unparsedDrCount = 0;
  let unparsedErCount = 0;
  let drAndLogicCount = 0;

  for (const row of sample) {
    const subtypes = (row.subtypes ?? []).map((s) => String(s).toLowerCase());
    const drEntries = [];
    const expectedDrSpecs = [];
    for (const rawDr of row.dr_list ?? []) {
      const parsed = parseBestiaryDrString(rawDr);
      if (!parsed) {
        unparsedDrCount++;
        tracker.record({
          kind: "BESTIARY_DR_UNPARSED",
          key: rawDr,
          label: `Unparsed Bestiary DR: ${rawDr}`,
          severity: 3,
          corpus: "corpus3b_bestiary60",
          entityId: row.name,
        });
        continue;
      }
      if (parsed.logic === "and") drAndLogicCount++;
      expectedDrSpecs.push(parsed);
      drEntries.push({
        formula: String(parsed.value),
        types: parsed.types,
        operator: parsed.logic === "and" ? "and" : "or",
      });
    }

    const eresEntries = [];
    const expectedErSpecs = [];
    for (const rawEr of row.resistances ?? []) {
      const parsed = parseBestiaryResistanceString(rawEr);
      if (parsed.unparsed) {
        unparsedErCount++;
        tracker.record({
          kind: "BESTIARY_ER_UNPARSED",
          key: rawEr,
          label: `Unparsed Bestiary resistance: ${rawEr}`,
          severity: 2.5,
          corpus: "corpus3b_bestiary60",
          entityId: row.name,
        });
        continue;
      }
      for (const e of parsed.entries) {
        expectedErSpecs.push(e);
        eresEntries.push({ formula: String(e.value), types: [e.type] });
      }
    }

    const diList = [];
    const ciList = [];
    for (const rawImm of row.immunities ?? []) {
      const lower = String(rawImm).toLowerCase().trim();
      if (ENERGY_TYPES.has(lower)) diList.push(lower);
      else ciList.push(lower);
    }

    const actor = await createHeadlessActor({
      name: row.name,
      type: "npc",
      system: {
        details: {
          alignment: ALIGN_MAP[row.alignment] ?? "tn",
          cr: { base: Number(row.cr) },
        },
        traits: {
          size: SIZE_MAP[String(row.size ?? "med").toLowerCase()] ?? "med",
          dr: drEntries,
          eres: eresEntries,
          di: { custom: diList },
          ci: { custom: ciList },
        },
        attributes: {
          sr: { formula: Number(row.sr ?? 0) > 0 ? String(row.sr) : "" },
        },
      },
      items: [
        {
          name: String(row.type ?? "Creature"),
          type: "class",
          system: {
            subType: "racial",
            level: Math.max(1, Math.round(Number(row.cr ?? 1))),
            creatureTypes: [String(row.type ?? "").toLowerCase()].filter(Boolean),
            creatureSubtypes: subtypes,
          },
        },
      ],
    });

    const extracted = extractActorDefenses(actor);
    const mismatches = [];

    if (extracted.dr.length < expectedDrSpecs.length) {
      drMismatches++;
      mismatches.push(`dr_count:exp=${expectedDrSpecs.length},got=${extracted.dr.length}`);
      tracker.record({
        kind: "BESTIARY_DR_EXTRACTION_MISMATCH",
        key: "dr_count",
        label: "Bestiary DR lost in extractActorDefenses",
        severity: 4,
        corpus: "corpus3b_bestiary60",
        entityId: row.name,
        detail: `exp=${expectedDrSpecs.length},got=${extracted.dr.length}`,
      });
    }

    if (extracted.energyResistance.length < expectedErSpecs.length) {
      erMismatches++;
      mismatches.push(`er_count:exp=${expectedErSpecs.length},got=${extracted.energyResistance.length}`);
      tracker.record({
        kind: "BESTIARY_ER_EXTRACTION_MISMATCH",
        key: "er_count",
        label: "Bestiary ER lost in extractActorDefenses",
        severity: 4,
        corpus: "corpus3b_bestiary60",
        entityId: row.name,
        detail: `exp=${expectedErSpecs.length},got=${extracted.energyResistance.length}`,
      });
    }

    // Swarm replay probe (accounts for combined incorporeal + DR stacking per PF1e RAW).
    let swarmOk = null;
    const isIncorporeal = subtypes.includes("incorporeal");
    const nonMagicSlashingDr = expectedDrSpecs
      .filter((d) => d.logic === "none" || (d.types.length > 0 && !d.types.includes("slashing")))
      .reduce((max, d) => Math.max(max, d.value), 0);
    if (subtypes.includes("swarm")) {
      swarmTotal++;
      const umrSwarm = evaluateSwarmDefenses({ constituentSize: row.size });
      const dmgRes = resolveDamage(
        { parts: [{ amount: 20, damageType: "slashing" }], isMagical: false, isWeaponAttack: true },
        extracted,
      );
      const sizeMult = String(row.size).toLowerCase() === "tiny" ? 0.5 : 0;
      const expectedAfterTraits = isIncorporeal ? 0 : Math.floor(20 * sizeMult);
      const expectedHp = Math.max(0, expectedAfterTraits - nonMagicSlashingDr);
      swarmOk = Boolean(umrSwarm) && extracted.swarmSize !== undefined && dmgRes.finalHpDamage === expectedHp;
      if (swarmOk) {
        swarmChecksOk++;
      }
      else {
        mismatches.push(`swarm_probe_failed:size=${row.size},extractedSwarm=${extracted.swarmSize},dmg20->${dmgRes.finalHpDamage},exp=${expectedHp}`);
        tracker.record({
          kind: "BESTIARY_SWARM_MISMATCH",
          key: `swarm_${String(row.size).toLowerCase()}`,
          label: `Swarm damage/trait mismatch for size ${row.size}`,
          severity: 5,
          corpus: "corpus3b_bestiary60",
          entityId: row.name,
          detail: `extractedSwarm=${extracted.swarmSize},dmg20->${dmgRes.finalHpDamage},exp=${expectedHp}`,
        });
      }
    }

    // Incorporeal replay probe: nonmagical slashing = 0, magic slashing = floor(20 * 0.5 * swarmMult) - DR, force = 20.
    let incorpOk = null;
    if (isIncorporeal) {
      incorpTotal++;
      const isSwarmTiny = subtypes.includes("swarm") && String(row.size).toLowerCase() === "tiny";
      const isSwarmZero = subtypes.includes("swarm") && !isSwarmTiny;
      const nonMagic = resolveDamage(
        { parts: [{ amount: 20, damageType: "slashing" }], isMagical: false, isWeaponAttack: true },
        extracted,
      );
      const magic = resolveDamage(
        { parts: [{ amount: 20, damageType: "slashing" }], isMagical: true, traits: ["magic"], isWeaponAttack: true },
        extracted,
      );
      const force = resolveDamage(
        { parts: [{ amount: 20, damageType: "force" }], isMagical: true, traits: ["force"] },
        extracted,
      );
      const magicDr = expectedDrSpecs
        .filter((d) => d.logic === "none" || d.logic === "and" || (d.types.length > 0 && !d.types.includes("magic") && !d.types.includes("slashing")))
        .reduce((max, d) => Math.max(max, d.value), 0);
      const swarmMult = isSwarmZero ? 0 : (isSwarmTiny ? 0.5 : 1);
      const expMagic = Math.max(0, Math.floor(20 * 0.5 * swarmMult) - magicDr);
      incorpOk = extracted.incorporeal && nonMagic.finalHpDamage === 0 && magic.finalHpDamage === expMagic && force.finalHpDamage === 20;
      if (incorpOk) {
        incorpChecksOk++;
      }
      else {
        mismatches.push(`incorporeal_probe_failed:flag=${extracted.incorporeal},nm=${nonMagic.finalHpDamage},mag=${magic.finalHpDamage},expMag=${expMagic},force=${force.finalHpDamage}`);
        tracker.record({
          kind: "BESTIARY_INCORPOREAL_MISMATCH",
          key: "incorporeal_damage_reduction",
          label: "Incorporeal damage rule mismatch",
          severity: 5,
          corpus: "corpus3b_bestiary60",
          entityId: row.name,
          detail: `flag=${extracted.incorporeal},nm=${nonMagic.finalHpDamage},mag=${magic.finalHpDamage},expMag=${expMagic},force=${force.finalHpDamage}`,
        });
      }
    }

    // Verify PF1e DR-AND logic preservation (`DR X/A and B` must NOT degrade to `DR X/A or B`).
    for (const drSpec of expectedDrSpecs) {
      if (drSpec.logic !== "and" || drSpec.types.length < 2) continue;
      const matchesAnd = extracted.dr.some((d) => d.value === drSpec.value && d.bypassLogic === "and");
      if (!matchesAnd) {
        mismatches.push(`dr_and_degraded_to_or:${drSpec.raw}`);
        tracker.record({
          kind: "BESTIARY_DR_AND_LOGIC_DROPPED",
          key: drSpec.raw,
          label: `Foundry v14 resistance-fields.mjs drops DR AND operator: ${drSpec.raw}`,
          severity: 5,
          corpus: "corpus3b_bestiary60",
          entityId: row.name,
          detail: `extracted=${extracted.dr.map((d) => `${d.value}/${d.bypassLogic}`).join(",")}`,
        });
      }
    }

    // Verify expected DR stops nonmagical slashing when creature has DR.
    if (expectedDrSpecs.length > 0 && !subtypes.includes("swarm") && !isIncorporeal) {
      const topDr = Math.max(...expectedDrSpecs.filter((d) => d.types.length > 0 || d.logic === "none").map((d) => d.value), 0);
      if (topDr > 0) {
        const probe = resolveDamage(
          { parts: [{ amount: 30, damageType: "slashing" }], isMagical: false },
          extracted,
        );
        if (probe.finalHpDamage === 30) {
          mismatches.push(`dr_did_not_mitigate:topDr=${topDr},dmg30->30`);
          tracker.record({
            kind: "BESTIARY_DR_MITIGATION_FAILED",
            key: `dr_${expectedDrSpecs[0].raw}`,
            label: `DR did not mitigate nonmagical slashing: ${expectedDrSpecs[0].raw}`,
            severity: 4.5,
            corpus: "corpus3b_bestiary60",
            entityId: row.name,
            detail: `topDr=${topDr}`,
          });
        }
      }
    }

    results.push({
      id: row.id,
      name: row.name,
      cr: row.cr,
      type: row.type,
      subtypes,
      size: row.size,
      archetype: row._replayArchetype,
      ac: row.ac,
      acTouchGap: row.ac_touch_gap,
      expectedDr: row.dr_list ?? [],
      extractedDrCount: extracted.dr.length,
      expectedEr: row.resistances ?? [],
      extractedErCount: extracted.energyResistance.length,
      swarmOk,
      incorpOk,
      mismatches,
    });
  }

  return {
    irStats: stats,
    total: results.length,
    cleanPassCount: results.filter((r) => r.mismatches.length === 0).length,
    drMismatches,
    erMismatches,
    unparsedDrCount,
    unparsedErCount,
    drAndLogicCount,
    swarm: { total: swarmTotal, passed: swarmChecksOk },
    incorporeal: { total: incorpTotal, passed: incorpChecksOk },
    regenerationNote: stats.totalRegenerationInIr === 0
      ? "artemis_bestiary_structured.jsonl contains 0 regeneration fields; regeneration ticks are covered in UMR unit tests."
      : null,
    monsters: results,
  };
}

/**
 * Run the full Stage 2B real-world statblock & build replay suite on one shared
 * Headless-Node Foundry v14 instance and write the priority heatmap JSON.
 *
 * @param {object} [options] - Execution options.
 * @param {string} [options.oraclePath] - Path to `proof-oracle.json`.
 * @param {string} [options.trackBDir] - Path to Track B repository root.
 * @param {string} [options.outPath] - Optional output JSON path (if unset, no file is written).
 * @returns {Promise<object>} Complete replay report & priority heatmap.
 */
export async function runStatblockReplay(options = {}) {
  const oraclePath = options.oraclePath ?? DEFAULT_ORACLE_PATH;
  const trackBDir = options.trackBDir ?? DEFAULT_TRACK_B_DIR;

  const t0 = performance.now();
  await bootHeadlessFoundry();
  globalThis.CONFIG.compatibility.mode = globalThis.CONST.COMPATIBILITY_MODES.SILENT;
  await resetHeadlessWorld();

  const indexes = await buildPackLookupIndexes();
  const tracker = createHeatmapTracker();

  const corpus1 = await replayCorpus1Inventory(oraclePath, indexes, tracker);
  await resetHeadlessWorld();

  const corpus2 = await replayCorpus2Standard30(trackBDir, indexes, tracker);
  await resetHeadlessWorld();

  const corpus3a = await replayCorpus3aBasicMonsters(tracker);
  await resetHeadlessWorld();

  const corpus3b = await replayCorpus3bBestiary60(trackBDir, tracker);
  await resetHeadlessWorld();

  const { rankedGaps, byKind, corpusFrequency } = tracker.finalize();
  const elapsedMs = Math.round(performance.now() - t0);

  const report = {
    schemaVersion: "1.0.0",
    generatedAtUtc: new Date().toISOString(),
    original_book_verified: false,
    headlessRuntime: getHeadlessStats(),
    packIndexCounts: indexes.rawCompiledCounts,
    elapsedMs,
    summary: {
      corpus1Inventory10: `${corpus1.passed}/${corpus1.total}`,
      corpus2Standard30Core: `${corpus2.coreStatsMatched}/${corpus2.total}`,
      corpus2Standard30DagLegal: `${corpus2.dagLegalBuilds}/${corpus2.total}`,
      corpus3aBasicMonsters: `${corpus3a.hydratedCleanly}/${corpus3a.total}`,
      corpus3bBestiary60: `${corpus3b.cleanPassCount}/${corpus3b.total}`,
      totalUniqueGaps: rankedGaps.length,
      gapCountsByKind: byKind,
    },
    corpus1Inventory10: corpus1,
    corpus2Standard30: corpus2,
    corpus3aBasicMonsters: corpus3a,
    corpus3bBestiary60: corpus3b,
    heatmap: {
      topGaps: rankedGaps.slice(0, 60),
      allGapCount: rankedGaps.length,
      byKind,
    },
    corpusFrequency,
  };

  if (options.outPath) {
    fs.mkdirSync(path.dirname(options.outPath), { recursive: true });
    fs.writeFileSync(options.outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  return report;
}

/**
 * CLI entrypoint for `tools/statblock-replay/replay.mjs`.
 */
async function main() {
  const args = process.argv.slice(2);
  let outPath = DEFAULT_OUT_PATH;
  let oraclePath = DEFAULT_ORACLE_PATH;
  let trackBDir = DEFAULT_TRACK_B_DIR;
  let quiet = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--out" && args[i + 1]) outPath = path.resolve(args[++i]);
    else if (a === "--oracle" && args[i + 1]) oraclePath = path.resolve(args[++i]);
    else if (a === "--track-b" && args[i + 1]) trackBDir = path.resolve(args[++i]);
    else if (a === "--quiet") quiet = true;
  }

  const report = await runStatblockReplay({ oraclePath, trackBDir, outPath });
  if (!quiet) {
    console.log(JSON.stringify({
      outPath,
      elapsedMs: report.elapsedMs,
      summary: report.summary,
      top10Gaps: report.heatmap.topGaps.slice(0, 10),
    }, null, 2));
  }
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
