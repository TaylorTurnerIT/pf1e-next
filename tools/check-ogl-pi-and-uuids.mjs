/**
 * CI Integrity Gate: Canonical UUIDs, Dead Doc Links, OGL v1.0a Product Identity (PI) Hygiene,
 * and Honest Provenance (`original_book_verified: false`).
 *
 * Usage:
 *   node tools/check-ogl-pi-and-uuids.mjs [--skip-compiled-packs] [--json]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LEGACY_PACK_RENAMES, rewriteCanonicalUuidString } from "./uuid-rewriter.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "..");

/**
 * Paizo Product Identity (Golarion deities, nations, regions, cities, and factions)
 * prohibited from public compendiums and runtime overlays under OGL v1.0a.
 * Mirrors `OGL_PI_REPLACEMENTS` in `tools/pf1_next_hygiene.py`.
 */
export const OGL_PI_TERMS = Object.freeze([
  // Deities / Demigods
  "Cayden Cailean",
  "Zon-Kuthon",
  "Abadar",
  "Achaekek",
  "Alseta",
  "Apsu",
  "Aroden",
  "Asmodeus",
  "Baphomet",
  "Besmara",
  "Brigh",
  "Calistria",
  "Dahak",
  "Deskari",
  "Desna",
  "Dispater",
  "Erastil",
  "Gorum",
  "Gozreh",
  "Groetus",
  "Hanspur",
  "Iomedae",
  "Irori",
  "Kostchtchie",
  "Kurgess",
  "Lamashtu",
  "Lissala",
  "Mephistopheles",
  "Milani",
  "Naderi",
  "Nethys",
  "Nocticula",
  "Norgorber",
  "Pazuzu",
  "Pharasma",
  "Razmir",
  "Rovagug",
  "Sarenrae",
  "Shelyn",
  "Sivanah",
  "Torag",
  "Urgathoa",
  "Zyphus",
  // Factions / Organizations
  "Pathfinder Society",
  "Aspis Consortium",
  "Bellflower Network",
  "Silver Crusade",
  "Eagle Knights",
  "Grand Lodge",
  "Scarab Sages",
  "Sovereign Court",
  "Dark Archive",
  "Liberty's Edge",
  "Red Mantis",
  "Hellknights",
  "Hellknight",
  "Firebrands",
  "Acadamae",
  "Aldori",
  "Whispering Tyrant",
  "Tar-Baphon",
  "Runelords",
  "Runelord",
  // World / Regions / Nations / Cities / Peoples
  "Lands of the Linnorm Kings",
  "Realm of the Mammoth Lords",
  "Crown of the World",
  "Eye of Abendego",
  "Hold of Belkzen",
  "River Kingdoms",
  "Sodden Lands",
  "Mana Wastes",
  "Shattered Star",
  "Linnorm Kings",
  "Inner Sea",
  "Tian Xia",
  "Kaer Maga",
  "Thassilonian",
  "Thassilon",
  "Golarion",
  "Absalom",
  "Andoran",
  "Andoren",
  "Brevoy",
  "Cheliax",
  "Chelaxian",
  "Druma",
  "Galt",
  "Galtan",
  "Geb",
  "Gebbite",
  "Irrisen",
  "Irriseni",
  "Isger",
  "Jalmeray",
  "Katapesh",
  "Kyonin",
  "Lastwall",
  "Mendev",
  "Mendevian",
  "Molthune",
  "Molthuni",
  "Nex",
  "Nexian",
  "Nidal",
  "Nidalese",
  "Nirmathas",
  "Nirmathi",
  "Numeria",
  "Numerian",
  "Osirion",
  "Osiriani",
  "Qadira",
  "Qadiran",
  "Rahadoum",
  "Razmiran",
  "Sargava",
  "Sargavan",
  "Shackles",
  "Taldor",
  "Taldane",
  "Taldan",
  "Thuvia",
  "Ustalav",
  "Ustalavic",
  "Varisia",
  "Varisian",
  "Worldwound",
  "Sarkoris",
  "Korvosa",
  "Magnimar",
  "Sandpoint",
  "Riddleport",
  "Kintargo",
  "Egorian",
  "Almas",
  "Oppara",
  "Sothis",
  "Katheer",
  "Quantium",
  "Caliphas",
  "Kassen",
  "Nerosyan",
  "Kelesh",
  "Keleshite",
  "Minkai",
  "Shenmen",
  "Mwangi",
  "Garund",
  "Garundi",
  "Avistan",
  "Casmaron",
  "Arcadia",
  "Azlant",
  "Ulfen",
  "Kellid",
  "Shoanti",
  "Vudrani",
  "Tian",
  "Aballon",
  "Castrovel",
  "Akiton",
  "Verces",
  "Eox",
  "Triaxus",
  "Bretheda",
  "Apostae",
  "Aucturn",
  "Abendego",
  "Okeno",
  "Alkenstar",
  "Jistka",
  "Shory",
  "Belkzen",
  "Mediogalti",
  "Hermea",
  "Lirgeni",
  "Mierani",
  "Cinderlands",
  "Storval",
  "Oprak",
]);

const OGL_PI_SORTED = [...OGL_PI_TERMS].sort((a, b) => b.length - a.length);
const OGL_PI_RE = new RegExp(
  `\\b(?:${OGL_PI_SORTED.map((t) => t.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
  "g",
);

const PRESERVED_SLUG_KEYS = new Set([
  "id",
  "_id",
  "_key",
  "uuid",
  "documentUuid",
  "documentId",
  "documentCollection",
  "compendiumSource",
  "traitId",
  "featId",
  "spellId",
  "spellDocId",
  "archetypeId",
  "entryId",
  "optionId",
  "classId",
  "baseClassTag",
  "featureTag",
  "tag",
  "slug",
  "raceSlug",
  "sourceTag",
  "option",
  "flag",
  "rollOptionPrefix",
  "poolTag",
  "metamagicId",
  "selector",
  "target",
  "field",
  "pack",
  "sourcePack",
  "img",
  "folder",
  "category",
  "subType",
  "type",
  "key",
  "bonusType",
  "rulesetScope",
  "abilityType",
  "compiler",
  "schemaVersion",
  "sha256",
  "buffId",
  "buffUuid",
]);

const RENAME_ALT = Object.keys(LEGACY_PACK_RENAMES)
  .map((k) => k.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|");
const LEGACY_UUID_RE = new RegExp(
  `(?:Compendium\\.pf1\\.|@Compendium\\[pf1\\.|systems/pf1/|Compendium\\.pf1-next\\.(?:${RENAME_ALT})(?=\\.|\\b)|@Compendium\\[pf1-next\\.(?:${RENAME_ALT})(?=\\.|\\b))`,
  "g",
);

/**
 * Scan plain text for Paizo Product Identity terms.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function scanOglPiInText(text) {
  if (typeof text !== "string" || !text) return [];
  return [...text.matchAll(OGL_PI_RE)].map((m) => m[0]);
}

/**
 * Recursively scan a parsed JSON tree for Paizo Product Identity terms in display/prose fields.
 *
 * @param {unknown} node
 * @param {string} [parentKey]
 * @param {string[]} [out]
 * @returns {string[]}
 */
export function scanOglPiInObject(node, parentKey = "", out = []) {
  if (typeof node === "string") {
    if (PRESERVED_SLUG_KEYS.has(parentKey)) return out;
    for (const hit of scanOglPiInText(node)) {
      out.push(`${parentKey || "<root>"}:${hit}`);
    }
    return out;
  }
  if (Array.isArray(node)) {
    if (parentKey === "predicate" || parentKey === "mutuallyExclusiveWith" || parentKey === "classes") {
      return out;
    }
    for (const item of node) scanOglPiInObject(item, parentKey, out);
    return out;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (PRESERVED_SLUG_KEYS.has(k)) continue;
      scanOglPiInObject(v, k, out);
    }
  }
  return out;
}

function walkFiles(dir, extFilter) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      results.push(...walkFiles(full, extFilter));
    }
    else if (ent.isFile() && (!extFilter || ent.name.endsWith(extFilter))) {
      results.push(full);
    }
  }
  return results;
}

/**
 * Run all Wave 14 pack hygiene checks (UUIDs, dead doc links, OGL PI, provenance).
 *
 * @param {object} [options]
 * @param {string} [options.repoRoot]
 * @param {boolean} [options.checkCompiledPacks]
 * @returns {{
 *   ok: boolean,
 *   original_book_verified: false,
 *   overrideLegacyUuids: string[],
 *   yamlExternalPfContentLinks: string[],
 *   yamlDeadDocLinks: string[],
 *   compiledPackIssues: string[],
 *   overrideOglPiHits: string[],
 *   yamlOglPiHits: string[],
 *   provenanceViolations: string[],
 * }}
 */
export function runPackHygieneChecks({ repoRoot = DEFAULT_REPO_ROOT, checkCompiledPacks = true } = {}) {
  const systemManifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "public/system.json"), "utf8"));
  const manifestPackNames = new Set((systemManifest.packs ?? []).map((p) => p.name));

  const overrideLegacyUuids = [];
  const yamlExternalPfContentLinks = [];
  const yamlDeadDocLinks = [];
  const compiledPackIssues = [];
  const overrideOglPiHits = [];
  const yamlOglPiHits = [];
  const provenanceViolations = [];

  // 1. Check runtime packs/next-overrides/*.json (all files listed in manifest.json + manifest.json)
  const overridesDir = path.join(repoRoot, "packs/next-overrides");
  const overridesManifestPath = path.join(overridesDir, "manifest.json");
  const runtimeOverrideFiles = [];
  if (fs.existsSync(overridesManifestPath)) {
    const om = JSON.parse(fs.readFileSync(overridesManifestPath, "utf8"));
    runtimeOverrideFiles.push("manifest.json", ...Object.keys(om.files ?? {}));
  }
  for (const fname of runtimeOverrideFiles) {
    const full = path.join(overridesDir, fname);
    if (!fs.existsSync(full)) {
      overrideLegacyUuids.push(`missing:${fname}`);
      continue;
    }
    const raw = fs.readFileSync(full, "utf8");
    const legacyHits = [...raw.matchAll(LEGACY_UUID_RE)].map((m) => m[0]);
    if (legacyHits.length > 0) {
      overrideLegacyUuids.push(`${fname}:${legacyHits.length} (${legacyHits[0]})`);
    }
    if (/"original_book_verified"\s*:\s*true\b|"originalBookVerified"\s*:\s*true\b/.test(raw)) {
      provenanceViolations.push(`packs/next-overrides/${fname}`);
    }
    const parsed = JSON.parse(raw);
    const piHits = scanOglPiInObject(parsed);
    if (piHits.length > 0) {
      overrideOglPiHits.push(`${fname}:${piHits.length} (${piHits.slice(0, 5).join(", ")})`);
    }
  }

  // 2. Build local pack doc ID index and scan packs/**/*.yaml
  const packsDir = path.join(repoRoot, "packs");
  const docIdsByPack = new Map();
  const yamlFilesByPack = new Map();
  for (const packName of manifestPackNames) {
    const pDir = path.join(packsDir, packName);
    const ids = new Set();
    const files = walkFiles(pDir, ".yaml");
    yamlFilesByPack.set(packName, files);
    for (const f of files) {
      const txt = fs.readFileSync(f, "utf8");
      const mId = /^_id:\s*['"]?([A-Za-z0-9_-]+)['"]?/m.exec(txt);
      if (mId) ids.add(mId[1]);
    }
    docIdsByPack.set(packName, ids);
  }

  const UUID_REF_RE = /Compendium\.pf1-next\.([a-z0-9-]+)\.(?:Item|Actor|JournalEntry|RollTable|Macro|ActiveEffect)\.([A-Za-z0-9_-]+)/g;
  const PF_CONTENT_RE = /Compendium\.pf-content\.[^\s\]}"']+/g;

  for (const [, files] of yamlFilesByPack) {
    for (const f of files) {
      const rel = path.relative(repoRoot, f);
      const txt = fs.readFileSync(f, "utf8");

      if (/original_book_verified:\s*true\b|originalBookVerified:\s*true\b/.test(txt)) {
        provenanceViolations.push(rel);
      }

      for (const m of txt.matchAll(PF_CONTENT_RE)) {
        yamlExternalPfContentLinks.push(`${rel}:${m[0]}`);
      }

      // Check every canonicalized Compendium.pf1-next.<pack>.<Type>.<id> resolves to a real pack doc
      const rewritten = rewriteCanonicalUuidString(txt, "pf1-next");
      for (const m of rewritten.matchAll(UUID_REF_RE)) {
        const targetPack = m[1];
        const targetId = m[2];
        if (manifestPackNames.has(targetPack)) {
          const validIds = docIdsByPack.get(targetPack);
          if (validIds && !validIds.has(targetId)) {
            yamlDeadDocLinks.push(`${rel}:missing-doc:${targetPack}.${targetId}`);
          }
        }
        else {
          yamlDeadDocLinks.push(`${rel}:unknown-pack:${targetPack}.${targetId}`);
        }
      }

      // Check OGL PI terms in YAML prose/names (ignoring _id/_key/img/tag/compendiumSource/sources)
      const piHits = scanOglPiInText(txt);
      if (piHits.length > 0) {
        yamlOglPiHits.push(`${rel}:${piHits.length} (${[...new Set(piHits)].slice(0, 5).join(", ")})`);
      }
    }
  }

  // 3. Check compiled LevelDB public/packs/ if present
  const publicPacksDir = path.join(repoRoot, "public/packs");
  if (checkCompiledPacks && fs.existsSync(publicPacksDir)) {
    for (const ent of fs.readdirSync(publicPacksDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      if (!manifestPackNames.has(ent.name)) {
        compiledPackIssues.push(`orphan-pack-dir:public/packs/${ent.name}`);
        continue;
      }
      const pDir = path.join(publicPacksDir, ent.name);
      for (const dbFile of walkFiles(pDir)) {
        if (!dbFile.endsWith(".ldb") && !dbFile.endsWith(".log")) continue;
        const content = fs.readFileSync(dbFile).toString("latin1");
        const hits = [...content.matchAll(LEGACY_UUID_RE)].map((m) => m[0]);
        if (hits.length > 0) {
          compiledPackIssues.push(`legacy-uuid:public/packs/${ent.name}/${path.basename(dbFile)}:${hits.length} (${hits[0]})`);
        }
      }
    }
  }

  const ok
    = overrideLegacyUuids.length === 0
      && yamlExternalPfContentLinks.length === 0
      && yamlDeadDocLinks.length === 0
      && compiledPackIssues.length === 0
      && overrideOglPiHits.length === 0
      && yamlOglPiHits.length === 0
      && provenanceViolations.length === 0;

  return {
    ok,
    original_book_verified: false,
    overrideLegacyUuids,
    yamlExternalPfContentLinks,
    yamlDeadDocLinks,
    compiledPackIssues,
    overrideOglPiHits,
    yamlOglPiHits,
    provenanceViolations,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const skipCompiledPacks = process.argv.includes("--skip-compiled-packs");
  const asJson = process.argv.includes("--json");
  const report = runPackHygieneChecks({ checkCompiledPacks: !skipCompiledPacks });

  if (asJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }
  else {
    console.log(
      `PF1e-Next Pack Hygiene Gate: ${report.ok ? "PASS" : "FAIL"} `
      + `(overrideLegacyUuids=${report.overrideLegacyUuids.length}, `
      + `yamlExternalPfContent=${report.yamlExternalPfContentLinks.length}, `
      + `yamlDeadDocLinks=${report.yamlDeadDocLinks.length}, `
      + `compiledPackIssues=${report.compiledPackIssues.length}, `
      + `overrideOglPi=${report.overrideOglPiHits.length}, `
      + `yamlOglPi=${report.yamlOglPiHits.length}, `
      + `provenanceViolations=${report.provenanceViolations.length})`,
    );
    if (!report.ok) {
      for (const [label, list] of [
        ["overrideLegacyUuids", report.overrideLegacyUuids],
        ["yamlExternalPfContentLinks", report.yamlExternalPfContentLinks],
        ["yamlDeadDocLinks", report.yamlDeadDocLinks],
        ["compiledPackIssues", report.compiledPackIssues],
        ["overrideOglPiHits", report.overrideOglPiHits],
        ["yamlOglPiHits", report.yamlOglPiHits],
        ["provenanceViolations", report.provenanceViolations],
      ]) {
        if (list.length > 0) {
          console.error(`  ${label} (${list.length}):`, list.slice(0, 10));
        }
      }
    }
  }
  if (!report.ok) process.exitCode = 1;
}
