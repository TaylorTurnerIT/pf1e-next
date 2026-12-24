import fs from "node:fs";
import path from "node:path";
import { load as yamlLoad } from "js-yaml";

/**
 * Module-level cache of parsed YAML pack documents keyed by absolute pack directory path.
 * Preserved across `resetHeadlessWorld()` calls so resets remain instantaneous.
 *
 * @type {Map<string, { docs: Map<string, object>, folders: object[], orderedIds: string[] }>}
 */
const _packCache = new Map();

/**
 * Recursively list all `.yaml` / `.yml` files inside a directory in deterministic order.
 *
 * @param {string} dir - Directory path to scan.
 * @returns {string[]} Sorted absolute file paths.
 */
function walkYamlFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkYamlFiles(full));
    }
    else if (entry.isFile() && (entry.name.endsWith(".yaml") || entry.name.endsWith(".yml"))) {
      results.push(full);
    }
  }
  return results;
}

/**
 * Parse and cache all YAML documents in a PF1e-Next pack directory.
 * Separates folder docs (`_key: "!folders!..."`) from compendium documents.
 *
 * @param {string} packDir - Absolute path to `packs/<name>`.
 * @returns {{ docs: Map<string, object>, folders: object[], orderedIds: string[] }} Cached pack contents.
 */
export function loadPackDirectory(packDir) {
  const existing = _packCache.get(packDir);
  if (existing) return existing;

  const docs = new Map();
  const folders = [];
  const orderedIds = [];
  const files = walkYamlFiles(packDir);

  for (const filePath of files) {
    let parsed;
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      parsed = yamlLoad(raw);
    }
    catch (err) {
      throw new Error(`Failed to parse compendium YAML "${filePath}": ${err.message}`, { cause: err });
    }
    if (!parsed || typeof parsed !== "object") continue;

    const key = typeof parsed._key === "string" ? parsed._key : "";
    if (key.startsWith("!folders!")) {
      folders.push(parsed);
      continue;
    }

    const id = typeof parsed._id === "string" && parsed._id.length > 0
      ? parsed._id
      : null;
    if (!id) continue;

    docs.set(id, parsed);
    orderedIds.push(id);
  }

  const entry = { docs, folders, orderedIds };
  _packCache.set(packDir, entry);
  return entry;
}

/**
 * Extract a minimal Foundry compendium index object for a document with requested extra fields.
 *
 * @param {object} doc - Raw document object loaded from YAML.
 * @param {string[]} fields - Dotted field paths requested by `getIndex({ fields })`.
 * @param {string} packId - Full pack collection ID (e.g. `"pf1-next.classes"`).
 * @param {string} documentType - Foundry document name (e.g. `"Item"`).
 * @returns {object} Index entry compatible with Foundry `CompendiumCollection.index`.
 */
function buildIndexEntry(doc, fields, packId, documentType) {
  const { foundry } = globalThis;
  const entry = {
    _id: doc._id,
    name: doc.name ?? "",
    type: doc.type,
    img: doc.img,
    folder: doc.folder ?? null,
    sort: doc.sort ?? 0,
    uuid: `Compendium.${packId}.${documentType}.${doc._id}`,
  };
  for (const field of fields) {
    const val = foundry.utils.getProperty(doc, field);
    if (val !== undefined) {
      foundry.utils.setProperty(entry, field, foundry.utils.deepClone(val));
    }
  }
  return entry;
}

/**
 * In-memory registry of all system compendium packs mapped to their `packs/<name>` directories.
 * Supports lazy loading on first `getIndex` / `getDocument` / `getDocuments` access so boot
 * stays fast even with 4,000+ YAML files in `packs/class-abilities`.
 */
export class MemoryCompendiumStore {
  /**
   * @param {object} options - Store options.
   * @param {string} options.packsRoot - Absolute path to the repo's `packs/` directory.
   * @param {string} options.systemId - System package ID (e.g. `"pf1-next"`).
   * @param {object[]} options.packDefs - `packs` array from `dist/system.json`.
   */
  constructor({ packsRoot, systemId, packDefs }) {
    this.packsRoot = packsRoot;
    this.systemId = systemId;
    /** @type {Map<string, { packId: string, name: string, type: string, label: string, dir: string, ownership: object, loaded: boolean }>} */
    this.registry = new Map();

    for (const def of packDefs) {
      const packId = `${systemId}.${def.name}`;
      const dir = path.join(packsRoot, def.name);
      this.registry.set(packId, {
        packId,
        name: def.name,
        type: def.type,
        label: def.label ?? def.name,
        dir,
        ownership: def.ownership ?? { PLAYER: "OBSERVER" },
        loaded: _packCache.has(dir),
      });
    }
  }

  /**
   * Return pack metadata entries shaped for `game.data.packs` and Foundry's `CompendiumCollection`.
   *
   * @returns {object[]} Array of Foundry pack metadata objects.
   */
  getMetadataList() {
    return Array.from(this.registry.values(), (info) => ({
      id: info.packId,
      name: info.name,
      label: info.label,
      type: info.type,
      package: this.systemId,
      packageType: "system",
      packageName: this.systemId,
      path: `packs/${info.name}`,
      system: this.systemId,
      ownership: { ...info.ownership },
      flags: {},
      index: [],
      folders: [],
    }));
  }

  /**
   * Ensure a pack's YAML files are parsed and cached.
   *
   * @param {string} packId - Full pack collection ID (e.g. `"pf1-next.classes"`).
   * @returns {{ docs: Map<string, object>, folders: object[], orderedIds: string[] }} Loaded pack data.
   */
  ensureLoaded(packId) {
    const info = this.registry.get(packId);
    if (!info) {
      throw new Error(`Unknown compendium pack: ${packId}`);
    }
    const data = loadPackDirectory(info.dir);
    info.loaded = true;
    return data;
  }

  /**
   * Handle a Foundry `get` database request targeting a compendium pack.
   *
   * @param {string} packId - Full pack ID.
   * @param {object} operation - Foundry `DatabaseGetOperation`.
   * @returns {object[]} Raw document sources or index objects.
   */
  getDocuments(packId, operation = {}) {
    const info = this.registry.get(packId);
    if (!info) return [];
    const { docs, orderedIds } = this.ensureLoaded(packId);
    const { foundry } = globalThis;
    const query = operation.query ?? {};
    const wantsIndex = Boolean(operation.index);
    const fields = Array.isArray(operation.indexFields) ? operation.indexFields : [];

    // Fast path for exact ID lookup(s).
    let candidateIds = orderedIds;
    if (typeof query._id === "string") {
      candidateIds = docs.has(query._id) ? [query._id] : [];
    }
    else if (Array.isArray(query._id__in)) {
      candidateIds = query._id__in.filter((id) => docs.has(id));
    }

    const out = [];
    for (const id of candidateIds) {
      const doc = docs.get(id);
      if (!doc) continue;
      if (!matchesSimpleQuery(doc, query)) continue;
      if (wantsIndex) {
        out.push(buildIndexEntry(doc, fields, packId, info.type));
      }
      else {
        out.push(foundry.utils.deepClone(doc));
      }
    }
    return out;
  }

  /**
   * Return cache statistics for loaded compendium packs.
   *
   * @returns {{ registeredPacks: number, loadedPacks: string[], cachedDocumentCount: number }} Stats summary.
   */
  getStats() {
    const loadedPacks = [];
    let cachedDocumentCount = 0;
    for (const info of this.registry.values()) {
      const cached = _packCache.get(info.dir);
      if (cached) {
        loadedPacks.push(info.packId);
        cachedDocumentCount += cached.docs.size;
      }
    }
    return {
      registeredPacks: this.registry.size,
      loadedPacks,
      cachedDocumentCount,
    };
  }
}

/**
 * Evaluate simple Foundry Mongo-like equality / `__in` query filters on a raw doc object.
 *
 * @param {object} doc - Raw document object.
 * @param {object} query - Query filter object.
 * @returns {boolean} True if all query filters match.
 */
function matchesSimpleQuery(doc, query) {
  const { foundry } = globalThis;
  for (const [rawKey, expected] of Object.entries(query)) {
    if (rawKey === "_id" || rawKey === "_id__in") continue;
    if (rawKey.endsWith("__in") && Array.isArray(expected)) {
      const field = rawKey.slice(0, -4);
      const actual = foundry.utils.getProperty(doc, field);
      if (!expected.includes(actual)) return false;
      continue;
    }
    const actual = foundry.utils.getProperty(doc, rawKey);
    if (actual !== expected) return false;
  }
  return true;
}
