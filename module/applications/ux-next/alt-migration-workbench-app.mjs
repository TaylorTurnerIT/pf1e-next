/**
 * PF1e-Next GM-Only Legacy `pf1` Migration & Import Workbench (`ApplicationV2`).
 *
 * Provides three focused tabs for GMs migrating from upstream `pf1`:
 *   1. JSON / Export Drop-In Importer (single Actor, single Item, `pf-content`
 *      Item array, or World JSON bundle) with strict size/depth/shape and
 *      prototype-pollution validation.
 *   2. Dry-Run Preview & Commit (runs `importPf1Actor` / `importPf1Item` /
 *      `importPf1ContentItems` / `importPf1World` strictly in memory, surfaces
 *      rules lifted, UUID rewrites, warnings, collision checks, stat deltas, and
 *      legacy backup snapshot verification before any `Actor.create` / `Item.create`
 *      write; commits are serialized with an async mutex).
 *   3. Rollback & World-Swap Guide (lists world Actors/Items carrying
 *      `flags["pf1-next"].legacyBackup` with confirm-gated lossless rollback via
 *      `rollbackImportedDocument`, plus a Stage 1 `world.json` swap checklist).
 *
 * Security & Lifecycle Contracts:
 * - Strictly GM-only (`game.user?.isGM === true`) across every entry point,
 *   action handler, preview, commit, rollback, scene control, and controller method.
 * - Safe to call `registerMigrationWorkbenchUI()` during `init` (defers GM
 *   activation until `ready` and tears down completely for non-GM clients).
 * - Outer `ApplicationV2` window omits `"themed"` and inner content classes.
 * - Provenance invariant: `original_book_verified: false`.
 */

import {
  canRollbackDocument,
  importPf1Actor,
  importPf1ContentItems,
  importPf1Item,
  importPf1World,
  rollbackImportedDocument,
} from "../../compat/pf1-importer.ts";
import { paginateItems } from "../../ux-next/formatters.ts";
import { ALT_SHEET_DEFAULT_THEME } from "../actor/alt-helpers.mjs";

export const MIGRATION_WORKBENCH_ID = "pf1-next-migration-workbench";
export const MIGRATION_WORKBENCH_TEMPLATE
  = "systems/pf1-next/templates/ux-next/migration-workbench.hbs";
export const MIGRATION_WORKBENCH_FLAG_NAMESPACE = "pf1-next";
export const MIGRATION_WORKBENCH_SCENE_TOOL = "migrationWorkbench";

export const DEFAULT_MAX_IMPORT_BYTES = 5 * 1_024 * 1_024;
export const DEFAULT_MAX_IMPORT_DEPTH = 32;
export const DEFAULT_MAX_IMPORT_ITEMS = 2_000;

const VALID_TABS = new Set(["import", "preview", "rollback"]);
const ACTOR_TYPES = new Set(["character", "npc", "vehicle", "haunt", "trap"]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_SYSTEM_IDS = new Set(["pf1", "pf1-next"]);

const WORLD_SWAP_CHECKLIST = Object.freeze([
  Object.freeze({
    step: 1,
    title: "Back up the entire world directory",
    detail: "Stop Foundry VTT and copy Data/worlds/<world-id> to a safe backup location before making any edits.",
  }),
  Object.freeze({
    step: 2,
    title: "Install PF1e-Next for Foundry v14",
    detail: "Confirm Data/systems/pf1-next is installed and compatible with your Foundry VTT v14 build.",
  }),
  Object.freeze({
    step: 3,
    title: "Swap system ID in world.json",
    detail: "Change \"system\": \"pf1\" to \"system\": \"pf1-next\" in world.json. Leave actor/item data intact so Stage 1 auto-migration can run.",
  }),
  Object.freeze({
    step: 4,
    title: "Boot once as the active GM",
    detail: "Stage 1 detects legacy pf1 worlds using decoupled schema versioning (12.0.0), copies flags.pf1.* into flags[\"pf1-next\"].* non-destructively, and isolates per-key setting errors.",
  }),
  Object.freeze({
    step: 5,
    title: "Review modules and provenance",
    detail: "Disable incompatible pf1-only modules (such as pf-content). Use JSON Drop-In Import for selective exports or Rollback to revert any imported snapshot. All migrated entries remain marked as unverified against physical sourcebooks.",
  }),
]);

const singletonApps = new WeakMap();

function getSingletonApp(runtime) {
  return runtime && typeof runtime === "object" ? (singletonApps.get(runtime) ?? null) : null;
}

function setSingletonApp(runtime, app) {
  if (!runtime || typeof runtime !== "object") return;
  if (app) singletonApps.set(runtime, app);
  else singletonApps.delete(runtime);
}

/* -------------------------------------------------------------------------- */
/*  Safe Base Class & Runtime Helpers                                         */
/* -------------------------------------------------------------------------- */

function resolveApplicationBase() {
  const api = globalThis.foundry?.applications?.api;
  if (
    typeof api?.HandlebarsApplicationMixin === "function"
    && typeof api?.ApplicationV2 === "function"
  ) {
    return api.HandlebarsApplicationMixin(api.ApplicationV2);
  }
  return class FallbackMigrationWorkbenchBase {
    constructor(options = {}) {
      this.options = options;
      this.rendered = false;
      this.element = null;
    }

    async render() {
      this.rendered = true;
      return this;
    }

    async close() {
      this.rendered = false;
      return this;
    }
  };
}

function isPlainRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepClone(value) {
  return structuredClone(value);
}

function iterateCollection(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (typeof collection.values === "function") return Array.from(collection.values());
  if (typeof collection[Symbol.iterator] === "function") return Array.from(collection);
  if (typeof collection === "object") return Object.values(collection);
  return [];
}

function utf8ByteLength(text) {
  if (typeof TextEncoder === "function") {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 3;
}

function normalizeName(value) {
  return String(value ?? "").trim().toLowerCase();
}

function docToPlainSnapshot(doc) {
  if (!doc || typeof doc !== "object") return null;
  if (typeof doc.toObject === "function") {
    const obj = doc.toObject();
    if (isPlainRecord(obj)) return obj;
  }
  return doc;
}

function readLegacyBackupFlag(doc) {
  const snapshot = docToPlainSnapshot(doc);
  if (canRollbackDocument(snapshot)) {
    return snapshot.flags[MIGRATION_WORKBENCH_FLAG_NAMESPACE];
  }
  if (typeof doc?.getFlag === "function") {
    const backup = doc.getFlag(MIGRATION_WORKBENCH_FLAG_NAMESPACE, "legacyBackup");
    if (isPlainRecord(backup)) {
      const meta = doc.getFlag(MIGRATION_WORKBENCH_FLAG_NAMESPACE, "migrationMeta");
      return {
        legacyBackup: backup,
        ...(isPlainRecord(meta) ? { migrationMeta: meta } : {}),
      };
    }
  }
  return null;
}

function findWorldDocument(collection, docId) {
  if (!collection || !docId) return null;
  if (typeof collection.get === "function") {
    const direct = collection.get(docId);
    if (direct) return direct;
  }
  return iterateCollection(collection).find((entry) => (entry?.id ?? entry?._id) === docId) ?? null;
}

function notifyUser(runtime, level, message) {
  const notifications = runtime?.ui?.notifications;
  const fn = notifications?.[level];
  if (typeof fn === "function") {
    fn.call(notifications, message);
  }
}

async function requestRollbackConfirmation(runtime, docType, docName, confirmedFlag) {
  if (confirmedFlag === true) return true;
  if (confirmedFlag === false) return false;

  const title = `Rollback ${docType}`;
  const content = `Restore "${docName}" bit-for-bit from its backup snapshot? Current migrated fields will be replaced.`;

  const dialogV2 = runtime?.foundry?.applications?.api?.DialogV2;
  if (typeof dialogV2?.confirm === "function") {
    return Boolean(
      await dialogV2.confirm({
        window: { title },
        content,
        rejectClose: false,
        modal: true,
      }),
    );
  }

  const dialogV1 = runtime?.Dialog;
  if (typeof dialogV1?.confirm === "function") {
    return Boolean(await dialogV1.confirm({ title, content }));
  }

  if (typeof runtime?.confirm === "function") {
    return Boolean(await runtime.confirm(`${title}: ${content}`));
  }

  // Fail closed when no confirmation surface is available.
  return false;
}

/**
 * Strictly checks whether the active user in `runtime` is a GM.
 */
export function isCurrentUserGm(runtime = globalThis) {
  return runtime?.game?.user?.isGM === true;
}

/* -------------------------------------------------------------------------- */
/*  Strict JSON Validation & Shape Classification                             */
/* -------------------------------------------------------------------------- */

function inspectGraphSafety(root, maxDepth, maxItems) {
  const stack = [{ value: root, depth: 0, exit: false }];
  const ancestors = new WeakSet();
  let nodeCount = 0;
  const maxNodes = Math.max(20_000, maxItems * 250);

  while (stack.length > 0) {
    const current = stack.pop();
    const { value, depth, exit } = current;
    if (exit) {
      ancestors.delete(value);
      continue;
    }
    if (depth > maxDepth) {
      return {
        ok: false,
        code: "MAX_DEPTH",
        error: `JSON nesting exceeds maximum allowed depth of ${maxDepth}.`,
      };
    }
    if (value === null || typeof value !== "object") continue;

    if (ancestors.has(value)) {
      return {
        ok: false,
        code: "CIRCULAR_REF",
        error: "Input object contains a circular reference.",
      };
    }
    nodeCount += 1;
    if (nodeCount > maxNodes) {
      return {
        ok: false,
        code: "MAX_NODES",
        error: "JSON structure exceeds maximum allowed complexity.",
      };
    }

    ancestors.add(value);
    stack.push({ value, depth, exit: true });

    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        const entry = value[i];
        if (entry !== null && typeof entry === "object") {
          stack.push({ value: entry, depth: depth + 1, exit: false });
        }
      }
      continue;
    }

    const keys = Object.getOwnPropertyNames(value);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (FORBIDDEN_KEYS.has(key)) {
        return {
          ok: false,
          code: "FORBIDDEN_KEY",
          error: `Rejected unsafe key "${key}" (prototype-pollution guard).`,
        };
      }
      const child = value[key];
      if (child !== null && typeof child === "object") {
        stack.push({ value: child, depth: depth + 1, exit: false });
      }
    }
  }

  return { ok: true };
}

function isWorldBundleShape(doc) {
  if (!isPlainRecord(doc)) return false;
  return (
    Array.isArray(doc.actors)
    || (typeof doc.system === "string"
      && (Array.isArray(doc.items) || Array.isArray(doc.packs)))
  );
}

function isActorShape(doc) {
  if (!isPlainRecord(doc)) return false;
  const docType = typeof doc.type === "string" ? doc.type : "";
  if (ACTOR_TYPES.has(docType)) return true;
  const sys = isPlainRecord(doc.system) ? doc.system : null;
  return Boolean(sys && (isPlainRecord(sys.abilities) || Array.isArray(doc.items)));
}

function isItemShape(doc) {
  if (!isPlainRecord(doc)) return false;
  const hasName = typeof doc.name === "string" && doc.name.trim().length > 0;
  const hasType = typeof doc.type === "string" && doc.type.trim().length > 0;
  return hasName && hasType;
}

function classifyAndValidatePayload(value, options = {}) {
  if (value === null || typeof value !== "object") {
    return {
      ok: false,
      code: "INVALID_ROOT",
      error: "Import payload must be a JSON object or array of items.",
    };
  }

  const maxDepth = options.maxDepth ?? DEFAULT_MAX_IMPORT_DEPTH;
  const maxItems = options.maxItems ?? DEFAULT_MAX_IMPORT_ITEMS;

  const safety = inspectGraphSafety(value, maxDepth, maxItems);
  if (!safety.ok) return safety;

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return {
        ok: false,
        code: "EMPTY_ARRAY",
        error: "Item array export is empty; nothing to import.",
      };
    }
    if (value.length > maxItems) {
      return {
        ok: false,
        code: "MAX_ITEMS",
        error: `Item array contains ${value.length} entries (maximum allowed is ${maxItems}).`,
      };
    }
    for (let i = 0; i < value.length; i += 1) {
      const entry = value[i];
      if (!isPlainRecord(entry) || !isItemShape(entry)) {
        return {
          ok: false,
          code: "INVALID_ITEM_ENTRY",
          error: `Array entry at index ${i} is not a valid PF1e document object.`,
        };
      }
    }
    return {
      ok: true,
      inputKind: "pf1-content",
      payload: deepClone(value),
    };
  }

  if (!isPlainRecord(value)) {
    return {
      ok: false,
      code: "INVALID_ROOT",
      error: "Import payload must be a plain JSON object or array.",
    };
  }

  if (isWorldBundleShape(value)) {
    if (typeof value.system === "string" && value.system.trim().length > 0) {
      const sysId = value.system.trim();
      if (!ALLOWED_SYSTEM_IDS.has(sysId)) {
        return {
          ok: false,
          code: "UNSUPPORTED_SYSTEM",
          error: `Unsupported world system "${sysId}". Expected "pf1" or "pf1-next".`,
        };
      }
    }

    const actors = value.actors ?? [];
    const items = value.items ?? [];
    const packs = value.packs ?? [];

    if (!Array.isArray(actors) || !Array.isArray(items) || !Array.isArray(packs)) {
      return {
        ok: false,
        code: "INVALID_WORLD_BUNDLE",
        error: "World bundle fields \"actors\", \"items\", and \"packs\" must be arrays when present.",
      };
    }
    const totalCount = actors.length + items.length + packs.length;
    if (totalCount === 0) {
      return {
        ok: false,
        code: "EMPTY_WORLD",
        error: "World bundle contains no actors, items, or packs to import.",
      };
    }
    if (totalCount > maxItems) {
      return {
        ok: false,
        code: "MAX_ITEMS",
        error: `World bundle contains ${totalCount} entries (maximum allowed is ${maxItems}).`,
      };
    }
    for (const groupName of ["actors", "items", "packs"]) {
      const list = value[groupName];
      if (!Array.isArray(list)) continue;
      for (let i = 0; i < list.length; i += 1) {
        if (!isPlainRecord(list[i])) {
          return {
            ok: false,
            code: "INVALID_WORLD_ENTRY",
            error: `World bundle "${groupName}[${i}]" must be an object.`,
          };
        }
      }
    }
    return {
      ok: true,
      inputKind: "world",
      payload: deepClone(value),
    };
  }

  if (isActorShape(value)) {
    return {
      ok: true,
      inputKind: "actor",
      payload: deepClone(value),
    };
  }

  if (isItemShape(value)) {
    return {
      ok: true,
      inputKind: "item",
      payload: deepClone(value),
    };
  }

  return {
    ok: false,
    code: "INVALID_SHAPE",
    error: "JSON object does not match a PF1e Actor, Item, pf-content array, or World bundle shape.",
  };
}

/**
 * Parses and strictly validates a raw JSON string for legacy `pf1` import.
 * Rejects oversized, malformed, excessively nested, prototype-polluting, or
 * invalid-shape inputs without throwing unhandled errors.
 */
export function parseAndValidateImportJson(rawText, options = {}) {
  if (typeof rawText !== "string") {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "Import input must be a JSON string.",
    };
  }
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: "EMPTY_INPUT",
      error: "Paste or drop a PF1e JSON export before running a preview.",
    };
  }
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_IMPORT_BYTES;
  const byteSize = utf8ByteLength(trimmed);
  if (byteSize > maxBytes) {
    return {
      ok: false,
      code: "MAX_BYTES",
      error: `JSON payload is ${byteSize} bytes (maximum allowed is ${maxBytes} bytes).`,
    };
  }

  let forbiddenKeyFound = null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed, (key, value) => {
      if (FORBIDDEN_KEYS.has(key)) {
        forbiddenKeyFound = key;
        return;
      }
      return value;
    });
  }
  catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      code: "MALFORMED_JSON",
      error: `Malformed JSON: ${detail}`,
    };
  }

  if (forbiddenKeyFound !== null) {
    return {
      ok: false,
      code: "FORBIDDEN_KEY",
      error: `Rejected unsafe key "${forbiddenKeyFound}" (prototype-pollution guard).`,
    };
  }

  const classified = classifyAndValidatePayload(parsed, options);
  if (!classified.ok) return classified;
  return {
    ...classified,
    byteSize,
  };
}

/**
 * Validates an already-parsed JS object/array before dry-run preview.
 */
export function validateImportPayloadObject(payload, options = {}) {
  return classifyAndValidatePayload(payload, options);
}

/* -------------------------------------------------------------------------- */
/*  Collision Detection & In-Memory Dry-Run Runner                            */
/* -------------------------------------------------------------------------- */

function detectCollisions(incomingDocs, existingCollection, docKind) {
  const existing = iterateCollection(existingCollection);
  if (existing.length === 0 || incomingDocs.length === 0) return [];

  const byId = new Map();
  const byNameAndType = new Map();

  for (const doc of existing) {
    if (!doc || typeof doc !== "object") continue;
    const id = String(doc.id ?? doc._id ?? "").trim();
    if (id) byId.set(id, doc);
    const nameKey = `${normalizeName(doc.name)}|${normalizeName(doc.type)}`;
    if (normalizeName(doc.name)) {
      byNameAndType.set(nameKey, doc);
    }
  }

  const collisions = [];
  for (const incoming of incomingDocs) {
    if (!isPlainRecord(incoming)) continue;
    const incomingId = String(incoming._id ?? incoming.id ?? "").trim();
    const incomingName = String(incoming.name ?? "Unnamed").trim();

    if (incomingId && byId.has(incomingId)) {
      const match = byId.get(incomingId);
      collisions.push({
        docKind,
        incomingName,
        incomingId,
        existingId: String(match.id ?? match._id ?? ""),
        existingName: String(match.name ?? incomingName),
        matchBy: "id",
      });
      continue;
    }

    const incomingType = normalizeName(incoming.type);
    const nameKey = `${normalizeName(incomingName)}|${incomingType}`;
    if (normalizeName(incomingName) && byNameAndType.has(nameKey)) {
      const match = byNameAndType.get(nameKey);
      collisions.push({
        docKind,
        incomingName,
        incomingId: incomingId || null,
        existingId: String(match.id ?? match._id ?? ""),
        existingName: String(match.name ?? incomingName),
        matchBy: "name",
      });
    }
  }

  return collisions;
}

function formatSignedDelta(value) {
  const n = Number(value) || 0;
  if (n > 0) return `+${n}`;
  return String(n);
}

function buildStatRows(statSummary) {
  if (!statSummary) return [];
  const defs = [
    ["ac", "AC"],
    ["fort", "Fort"],
    ["ref", "Ref"],
    ["will", "Will"],
    ["bab", "BAB"],
  ];
  return defs.map(([key, label]) => {
    const before = Number(statSummary.before?.[key] ?? 0);
    const after = Number(statSummary.after?.[key] ?? 0);
    const delta = Number(statSummary.delta?.[key] ?? (after - before));
    return {
      key,
      label,
      before,
      after,
      delta,
      deltaFormatted: formatSignedDelta(delta),
      changed: delta !== 0,
    };
  });
}

function runInMemoryImport(inputKind, payload, runtime) {
  let actorsToCreate = [];
  let itemsToCreate = [];
  let packCount = 0;
  let preview;
  let brokenLinks;
  let diagnostics;
  let liftedRulesCount;
  let rewrittenUuidCount;
  let backupVerifiedCount = 0;
  let totalTargetDocs;
  let worldSummary = null;

  switch (inputKind) {
    case "actor": {
      const res = importPf1Actor(payload);
      actorsToCreate = [res.document];
      preview = res.preview;
      brokenLinks = res.brokenLinks;
      diagnostics = res.diagnostics;
      liftedRulesCount = res.liftedRulesCount;
      rewrittenUuidCount = res.rewrittenUuidCount;
      backupVerifiedCount = canRollbackDocument(res.document) ? 1 : 0;
      totalTargetDocs = 1;
      break;
    }
    case "item": {
      const res = importPf1Item(payload);
      itemsToCreate = [res.document];
      preview = res.preview;
      brokenLinks = res.brokenLinks;
      diagnostics = res.diagnostics;
      liftedRulesCount = res.liftedRulesCount;
      rewrittenUuidCount = res.rewrittenUuidCount;
      backupVerifiedCount = canRollbackDocument(res.document) ? 1 : 0;
      totalTargetDocs = 1;
      break;
    }
    case "pf1-content": {
      const res = importPf1ContentItems(payload);
      const migratedDocs = [...res.items];
      for (const doc of migratedDocs) {
        if (isActorShape(doc)) actorsToCreate.push(doc);
        else itemsToCreate.push(doc);
        if (canRollbackDocument(doc)) backupVerifiedCount += 1;
      }
      preview = res.preview;
      brokenLinks = res.brokenLinks;
      diagnostics = res.diagnostics;
      liftedRulesCount = res.liftedRulesCount;
      rewrittenUuidCount = res.rewrittenUuidCount;
      totalTargetDocs = migratedDocs.length;
      break;
    }
    default: {
      const res = importPf1World(payload);
      actorsToCreate = [...(res.world.actors ?? [])];
      itemsToCreate = [...(res.world.items ?? [])];
      packCount = res.packCount;
      preview = res.preview;
      brokenLinks = res.brokenLinks;
      diagnostics = res.diagnostics;
      liftedRulesCount = res.liftedRulesCount;
      rewrittenUuidCount = res.rewrittenUuidCount;
      backupVerifiedCount = actorsToCreate.filter((d) => canRollbackDocument(d)).length
        + itemsToCreate.filter((d) => canRollbackDocument(d)).length;
      totalTargetDocs = actorsToCreate.length + itemsToCreate.length;
      worldSummary = {
        title: String(res.world.title ?? res.world.id ?? "Imported World"),
        sourceSystem: String(payload.system ?? "pf1"),
        targetSystem: String(res.world.system ?? "pf1-next"),
        hasWorldBackup: canRollbackDocument(res.world),
      };
      break;
    }
  }

  const collisions = [
    ...detectCollisions(actorsToCreate, runtime?.game?.actors, "Actor"),
    ...detectCollisions(itemsToCreate, runtime?.game?.items, "Item"),
  ];

  const warnings = Array.from(preview?.alerts ?? [], (alert) => ({
    severity: alert.severity === "error" ? "error" : "warning",
    title: String(alert.title ?? alert.code ?? "Warning"),
    message: String(alert.message ?? ""),
  }));
  for (const diag of diagnostics ?? []) {
    if (diag.severity === "warning" || diag.severity === "error") {
      const msg = String(diag.message ?? "");
      if (!warnings.some((w) => w.message === msg)) {
        warnings.push({
          severity: diag.severity,
          title: String(diag.itemName ?? diag.code ?? "Diagnostic"),
          message: msg,
        });
      }
    }
  }
  if (packCount > 0) {
    warnings.push({
      severity: "warning",
      title: "Compendium pack entries detected",
      message: `${packCount} pack entry document(s) are included in the preview but are not auto-created as world compendia.`,
    });
  }

  const hasLegacyBackupSnapshot = totalTargetDocs > 0 && backupVerifiedCount === totalTargetDocs;
  const statRows = actorsToCreate.length > 0 ? buildStatRows(preview?.statSummary) : [];

  const inputKindLabels = {
    "pf1-content": "pf-content Item Array",
    world: "World JSON Bundle",
    actor: "Single Actor",
    item: "Single Item",
  };
  const summary = {
    inputKind,
    inputKindLabel: inputKindLabels[inputKind] ?? "Single Item",
    actorCount: actorsToCreate.length,
    itemCount: itemsToCreate.length,
    packCount,
    documentCount: totalTargetDocs,
    liftedRulesCount,
    rewrittenUuidCount,
    brokenLinkCount: brokenLinks.length,
    shadowedModifierCount: preview?.shadowedModifiers?.length ?? 0,
    warningCount: warnings.length,
    warnings,
    collisions,
    collisionCount: collisions.length,
    hasCollisions: collisions.length > 0,
    backupVerifiedCount,
    hasLegacyBackupSnapshot,
    statRows,
    hasStatRows: statRows.length > 0,
    worldSummary,
    originalBookVerified: false,
    original_book_verified: false,
  };

  return {
    actorsToCreate,
    itemsToCreate,
    packCount,
    summary,
    preview,
  };
}

/* -------------------------------------------------------------------------- */
/*  Rollback Candidate Collection                                             */
/* -------------------------------------------------------------------------- */

/**
 * Lists world Actors and Items carrying a valid `flags["pf1-next"].legacyBackup`.
 * Strictly GM-only; returns `[]` for non-GM callers.
 */
export function collectRollbackCandidates(runtime = globalThis) {
  if (!isCurrentUserGm(runtime)) return [];

  const candidates = [];
  const collectFrom = (collection, docType) => {
    for (const doc of iterateCollection(collection)) {
      if (!doc || typeof doc !== "object") continue;
      const nextFlags = readLegacyBackupFlag(doc);
      if (!nextFlags) continue;
      const meta = isPlainRecord(nextFlags.migrationMeta) ? nextFlags.migrationMeta : {};
      const id = String(doc.id ?? doc._id ?? "");
      if (!id) continue;
      candidates.push({
        id,
        uuid: String(doc.uuid ?? `${docType}.${id}`),
        docType,
        name: String(doc.name ?? `Unnamed ${docType}`),
        subType: String(doc.type ?? ""),
        sourceFormat: String(meta.sourceFormat ?? `pf1-${docType.toLowerCase()}`),
        schemaVersion: String(meta.schemaVersion ?? "unknown"),
        liftedRulesCount: Number(meta.liftedRulesCount ?? 0),
        rewrittenUuidCount: Number(meta.rewrittenUuidCount ?? 0),
        brokenLinkCount: Number(meta.brokenLinkCount ?? 0),
        originalBookVerified: false,
      });
    }
  };

  collectFrom(runtime?.game?.actors, "Actor");
  collectFrom(runtime?.game?.items, "Item");
  candidates.sort((a, b) => a.docType.localeCompare(b.docType) || a.name.localeCompare(b.name));
  return candidates;
}

function stripDocumentIds(doc) {
  const cleaned = deepClone(doc);
  delete cleaned._id;
  delete cleaned.id;
  if (Array.isArray(cleaned.items)) {
    cleaned.items = cleaned.items.map((item) => {
      if (!isPlainRecord(item)) return item;
      const copy = { ...item };
      delete copy._id;
      delete copy.id;
      return copy;
    });
  }
  return cleaned;
}

function buildRollbackUpdatePayload(restored) {
  const cleaned = deepClone(restored);
  delete cleaned._id;
  delete cleaned.id;
  return cleaned;
}

function getEmbeddedDocId(entry) {
  const id = entry?._id ?? entry?.id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

function snapshotEmbeddedCollection(collection) {
  const out = [];
  for (const entry of iterateCollection(collection)) {
    const plain = docToPlainSnapshot(entry);
    if (!isPlainRecord(plain)) continue;
    const copy = deepClone(plain);
    const id = getEmbeddedDocId(entry) ?? getEmbeddedDocId(copy);
    if (id && !copy._id) copy._id = id;
    out.push(copy);
  }
  return out;
}

/**
 * Safely stages restoration of an embedded collection (`Item` or `ActiveEffect`)
 * preserving original `_id`s via `{ keepId: true }`.
 *
 * Deletes only IDs that collide with restored documents before creating restored
 * entries, restores colliding snapshots on create failure, and deletes stale
 * non-colliding entries only after create succeeds.
 */
async function stageEmbeddedCollectionRollback(targetDoc, embeddedName, existingSnapshots, desiredDocs) {
  const desired = Array.isArray(desiredDocs) ? deepClone(desiredDocs) : [];
  const desiredIdSet = new Set(
    desired
      .map((entry) => getEmbeddedDocId(entry))
      .filter((id) => id !== null),
  );
  const existingIds = existingSnapshots
    .map((entry) => getEmbeddedDocId(entry))
    .filter((id) => id !== null);

  const collidingIds = existingIds.filter((id) => desiredIdSet.has(id));
  const staleIds = existingIds.filter((id) => !desiredIdSet.has(id));
  const collidingSnapshots = existingSnapshots.filter((entry) => {
    const id = getEmbeddedDocId(entry);
    return id !== null && collidingIds.includes(id);
  });

  if (collidingIds.length > 0) {
    await targetDoc.deleteEmbeddedDocuments(embeddedName, collidingIds);
  }

  if (desired.length > 0) {
    try {
      await targetDoc.createEmbeddedDocuments(embeddedName, desired, { keepId: true });
    }
    catch (createErr) {
      if (collidingSnapshots.length > 0) {
        try {
          await targetDoc.createEmbeddedDocuments(embeddedName, collidingSnapshots, { keepId: true });
        }
        catch {
          // Best-effort recovery; legacyBackup remains untouched on targetDoc
        }
      }
      throw createErr;
    }
  }

  if (staleIds.length > 0) {
    await targetDoc.deleteEmbeddedDocuments(embeddedName, staleIds);
  }
}

function collectCurrentNextFlagKeys(targetDoc) {
  const snapshot = docToPlainSnapshot(targetDoc);
  const nextBucket = snapshot?.flags?.[MIGRATION_WORKBENCH_FLAG_NAMESPACE];
  if (isPlainRecord(nextBucket)) {
    return Object.keys(nextBucket);
  }
  return ["legacyBackup", "migrationMeta"];
}

/* -------------------------------------------------------------------------- */
/*  ApplicationV2 Workbench Window                                            */
/* -------------------------------------------------------------------------- */

const BaseApplication = resolveApplicationBase();

export class AltMigrationWorkbenchAppPF extends BaseApplication {
  #runtime;
  #activeTab = "import";
  #previewSubTab = "stats";
  #rollbackSubTab = "snapshots";
  #rollbackPage = 1;
  #draftJson = "";
  #lastError = null;
  #staged = null;
  #lastCommitResult = null;
  #lastRollbackResult = null;
  #commitInFlight = false;
  #pendingCommits = 0;
  #mutationQueue = Promise.resolve();
  #renderAbortController = null;
  #maxBytes;
  #maxDepth;
  #maxItems;
  #batchCounter = 0;

  constructor(options = {}) {
    super({
      ...options,
      id: options.id ?? MIGRATION_WORKBENCH_ID,
    });
    this.#runtime = options.runtime ?? globalThis;
    this.#maxBytes = options.maxBytes ?? DEFAULT_MAX_IMPORT_BYTES;
    this.#maxDepth = options.maxDepth ?? DEFAULT_MAX_IMPORT_DEPTH;
    this.#maxItems = options.maxItems ?? DEFAULT_MAX_IMPORT_ITEMS;
  }

  static DEFAULT_OPTIONS = {
    id: MIGRATION_WORKBENCH_ID,
    classes: [
      "pf1n-app",
      "is-shell-managed",
      "pf1-next-migration-workbench-window",
      ALT_SHEET_DEFAULT_THEME,
    ],
    window: {
      title: "PF1 Migration Workbench",
      resizable: true,
    },
    position: {
      width: 840,
      height: "auto",
    },
    actions: {
      "switch-mw-tab": AltMigrationWorkbenchAppPF.#onAction,
      "switch-mw-preview-subtab": AltMigrationWorkbenchAppPF.#onAction,
      "switch-mw-rollback-subtab": AltMigrationWorkbenchAppPF.#onAction,
      "set-mw-rollback-page": AltMigrationWorkbenchAppPF.#onAction,
      "run-mw-preview": AltMigrationWorkbenchAppPF.#onAction,
      "commit-mw-import": AltMigrationWorkbenchAppPF.#onAction,
      "clear-mw-staged": AltMigrationWorkbenchAppPF.#onAction,
      "refresh-mw-rollback": AltMigrationWorkbenchAppPF.#onAction,
      "rollback-mw-doc": AltMigrationWorkbenchAppPF.#onAction,
    },
  };

  static PARTS = {
    body: {
      template: MIGRATION_WORKBENCH_TEMPLATE,
    },
  };

  static async #onAction(event, target) {
    if (!isCurrentUserGm(this.#runtime)) return;
    const actionName = target?.dataset?.action;
    if (!actionName) return;
    await this.dispatchAction(actionName, event, target);
  }

  get activeTab() {
    return this.#activeTab;
  }

  get stagedSummary() {
    return isCurrentUserGm(this.#runtime) ? (this.#staged?.summary ?? null) : null;
  }

  get lastError() {
    return isCurrentUserGm(this.#runtime) ? this.#lastError : null;
  }

  get lastCommitResult() {
    return isCurrentUserGm(this.#runtime) ? this.#lastCommitResult : null;
  }

  get lastRollbackResult() {
    return isCurrentUserGm(this.#runtime) ? this.#lastRollbackResult : null;
  }

  get isCommitInFlight() {
    return this.#commitInFlight || this.#pendingCommits > 0;
  }

  #isCommitActive() {
    return this.#commitInFlight || this.#pendingCommits > 0;
  }

  #runSerialized(task) {
    const run = this.#mutationQueue.then(() => task());
    this.#mutationQueue = run.then(() => {}, () => {});
    return run;
  }

  #cleanupListeners() {
    if (!this.#renderAbortController) return;
    this.#renderAbortController.abort();
    this.#renderAbortController = null;
  }

  async render(options = {}, _options = {}) {
    if (!isCurrentUserGm(this.#runtime)) return this;
    return super.render(options, _options);
  }

  async close(options = {}) {
    this.#cleanupListeners();
    return super.close(options);
  }

  _onRender(_context, _options) {
    this.#cleanupListeners();
    const root = this.element;
    if (!root || typeof AbortController !== "function" || typeof root.querySelector !== "function") {
      return;
    }
    const controller = new AbortController();
    this.#renderAbortController = controller;
    const { signal } = controller;

    const textarea = root.querySelector("[data-mw-json-input]");
    if (textarea && typeof textarea.addEventListener === "function") {
      textarea.addEventListener(
        "input",
        (ev) => {
          this.#draftJson = String(ev?.target?.value ?? "");
        },
        { signal },
      );
    }

    const fileInput = root.querySelector("[data-mw-file-input]");
    if (fileInput && typeof fileInput.addEventListener === "function") {
      fileInput.addEventListener(
        "change",
        async (ev) => {
          if (!isCurrentUserGm(this.#runtime)) return;
          const file = ev?.target?.files?.[0];
          if (!file) return;
          await this.loadFile(file);
        },
        { signal },
      );
    }

    const dropzone = root.querySelector("[data-mw-dropzone]");
    if (dropzone && typeof dropzone.addEventListener === "function") {
      dropzone.addEventListener(
        "dragover",
        (ev) => {
          ev.preventDefault?.();
          dropzone.classList?.add?.("is-dragover");
        },
        { signal },
      );
      dropzone.addEventListener(
        "dragleave",
        () => {
          dropzone.classList?.remove?.("is-dragover");
        },
        { signal },
      );
      dropzone.addEventListener(
        "drop",
        async (ev) => {
          ev.preventDefault?.();
          dropzone.classList?.remove?.("is-dragover");
          if (!isCurrentUserGm(this.#runtime)) return;
          const file = ev?.dataTransfer?.files?.[0];
          if (!file) return;
          await this.loadFile(file);
        },
        { signal },
      );
    }
  }

  async _prepareContext() {
    if (!isCurrentUserGm(this.#runtime)) {
      return {
        authorized: false,
        activeTab: "import",
        isImportTab: false,
        isPreviewTab: false,
        isRollbackTab: false,
        draftJson: "",
        hasError: false,
        errorMessage: "",
        hasPreview: false,
        preview: null,
        canCommit: false,
        isCommitInFlight: false,
        hasCommitResult: false,
        commitResult: null,
        hasRollbackResult: false,
        rollbackResult: null,
        rollbackCandidates: [],
        hasRollbackCandidates: false,
        worldSwapChecklist: [],
        originalBookVerified: false,
      };
    }

    const rollbackCandidates = collectRollbackCandidates(this.#runtime);
    const pagedRollbackCandidates = paginateItems(rollbackCandidates, this.#rollbackPage, 6, "snapshots");
    this.#rollbackPage = pagedRollbackCandidates.page;
    const hasPreview = this.#staged !== null;
    const hasPreviewDiagnostics = Boolean(this.#staged?.summary?.hasCollisions || this.#staged?.summary?.warningCount);
    const activePreviewSubTab = this.#previewSubTab === "diagnostics" && hasPreviewDiagnostics ? "diagnostics" : "stats";
    const canCommit = hasPreview
      && !this.#staged.committed
      && !this.#commitInFlight
      && (this.#staged.actorsToCreate.length > 0 || this.#staged.itemsToCreate.length > 0);

    return {
      authorized: true,
      activeTab: this.#activeTab,
      isImportTab: this.#activeTab === "import",
      isPreviewTab: this.#activeTab === "preview",
      isRollbackTab: this.#activeTab === "rollback",
      hasPreviewDiagnostics,
      isPreviewStatsSubTab: activePreviewSubTab === "stats",
      isPreviewDiagnosticsSubTab: activePreviewSubTab === "diagnostics",
      isRollbackSnapshotsSubTab: this.#rollbackSubTab === "snapshots",
      isRollbackChecklistSubTab: this.#rollbackSubTab === "checklist",
      draftJson: this.#draftJson,
      hasError: Boolean(this.#lastError),
      errorMessage: this.#lastError?.error ?? "",
      hasPreview,
      preview: this.#staged?.summary ?? null,
      isCommitted: Boolean(this.#staged?.committed),
      canCommit,
      isCommitInFlight: this.#commitInFlight,
      hasCommitResult: this.#lastCommitResult !== null,
      commitResult: this.#lastCommitResult,
      hasRollbackResult: this.#lastRollbackResult !== null,
      rollbackResult: this.#lastRollbackResult,
      rollbackCandidates,
      pagedRollbackCandidates,
      hasRollbackCandidates: rollbackCandidates.length > 0,
      worldSwapChecklist: WORLD_SWAP_CHECKLIST,
      originalBookVerified: false,
    };
  }

  async dispatchAction(actionName, _event = {}, target = {}) {
    if (!isCurrentUserGm(this.#runtime)) return null;
    if (actionName === "switch-mw-tab") {
      return this.switchTab(target?.dataset?.tab);
    }
    if (actionName === "switch-mw-preview-subtab") {
      const subtab = target?.dataset?.subtab;
      if (subtab === "stats" || subtab === "diagnostics") {
        this.#previewSubTab = subtab;
        await this.render({ force: true });
      }
      return this.#previewSubTab;
    }
    if (actionName === "switch-mw-rollback-subtab") {
      const subtab = target?.dataset?.subtab;
      if (subtab === "snapshots" || subtab === "checklist") {
        this.#rollbackSubTab = subtab;
        await this.render({ force: true });
      }
      return this.#rollbackSubTab;
    }
    if (actionName === "set-mw-rollback-page") {
      const delta = Number(target?.dataset?.delta ?? 0);
      if (Number.isFinite(delta) && delta !== 0) {
        this.#rollbackPage = Math.max(1, this.#rollbackPage + Math.trunc(delta));
        await this.render({ force: true });
      }
      return this.#rollbackPage;
    }
    if (actionName === "run-mw-preview") {
      const textarea = this.element?.querySelector?.("[data-mw-json-input]");
      const raw = textarea ? String(textarea.value ?? "") : this.#draftJson;
      return this.loadJsonText(raw);
    }
    if (actionName === "commit-mw-import") {
      return this.commitStagedImport();
    }
    if (actionName === "clear-mw-staged") {
      return this.clearStagedImport();
    }
    if (actionName === "refresh-mw-rollback") {
      await this.render({ force: true });
      return collectRollbackCandidates(this.#runtime);
    }
    if (actionName === "rollback-mw-doc") {
      const docType = target?.dataset?.docType;
      const docId = target?.dataset?.docId;
      return this.rollbackDocument(docType, docId);
    }
    return null;
  }

  async switchTab(tab) {
    if (!isCurrentUserGm(this.#runtime)) return null;
    if (!VALID_TABS.has(tab)) return null;
    this.#activeTab = tab;
    await this.render({ force: true });
    return tab;
  }

  async loadFile(file) {
    if (!isCurrentUserGm(this.#runtime)) {
      return { ok: false, code: "UNAUTHORIZED", error: "GM permissions required." };
    }
    if (!file || typeof file.text !== "function") {
      this.#lastError = { ok: false, code: "INVALID_FILE", error: "Unsupported file object." };
      await this.render({ force: true });
      return this.#lastError;
    }
    if (typeof file.size === "number" && file.size > this.#maxBytes) {
      this.#lastError = {
        ok: false,
        code: "MAX_BYTES",
        error: `File "${file.name ?? "import.json"}" is ${file.size} bytes (maximum allowed is ${this.#maxBytes} bytes).`,
      };
      await this.render({ force: true });
      return this.#lastError;
    }
    let text;
    try {
      text = await file.text();
    }
    catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.#lastError = {
        ok: false,
        code: "FILE_READ_ERROR",
        error: `Failed to read file "${file.name ?? "import.json"}": ${detail}`,
      };
      await this.render({ force: true });
      return this.#lastError;
    }
    return this.loadJsonText(text);
  }

  /**
   * Validates raw JSON text and runs an in-memory dry-run preview.
   * Performs ZERO database writes.
   */
  async loadJsonText(rawText) {
    if (!isCurrentUserGm(this.#runtime)) {
      return { ok: false, code: "UNAUTHORIZED", error: "GM permissions required." };
    }
    if (this.#isCommitActive()) {
      return {
        ok: false,
        code: "COMMIT_IN_FLIGHT",
        error: "Cannot stage a new import while a commit is in progress.",
      };
    }
    return this.#runSerialized(async () => {
      if (!isCurrentUserGm(this.#runtime)) {
        return { ok: false, code: "UNAUTHORIZED", error: "GM permissions required." };
      }
      this.#draftJson = typeof rawText === "string" ? rawText : "";
      const validated = parseAndValidateImportJson(this.#draftJson, {
        maxBytes: this.#maxBytes,
        maxDepth: this.#maxDepth,
        maxItems: this.#maxItems,
      });
      if (!validated.ok) {
        this.#lastError = validated;
        this.#staged = null;
        await this.render({ force: true });
        return validated;
      }
      return this.#stageValidatedPayload(validated);
    });
  }

  /**
   * Validates an already-parsed object/array and runs an in-memory dry-run preview.
   * Performs ZERO database writes.
   */
  async loadExportObject(payload) {
    if (!isCurrentUserGm(this.#runtime)) {
      return { ok: false, code: "UNAUTHORIZED", error: "GM permissions required." };
    }
    if (this.#isCommitActive()) {
      return {
        ok: false,
        code: "COMMIT_IN_FLIGHT",
        error: "Cannot stage a new import while a commit is in progress.",
      };
    }
    return this.#runSerialized(async () => {
      if (!isCurrentUserGm(this.#runtime)) {
        return { ok: false, code: "UNAUTHORIZED", error: "GM permissions required." };
      }
      const validated = validateImportPayloadObject(payload, {
        maxDepth: this.#maxDepth,
        maxItems: this.#maxItems,
      });
      if (!validated.ok) {
        this.#lastError = validated;
        this.#staged = null;
        await this.render({ force: true });
        return validated;
      }
      return this.#stageValidatedPayload(validated);
    });
  }

  async #stageValidatedPayload(validated) {
    let dryRun;
    try {
      dryRun = runInMemoryImport(validated.inputKind, validated.payload, this.#runtime);
    }
    catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.#lastError = {
        ok: false,
        code: "PREVIEW_ERROR",
        error: `Dry-run preview failed: ${detail}`,
      };
      this.#staged = null;
      await this.render({ force: true });
      return this.#lastError;
    }

    this.#batchCounter += 1;
    this.#staged = {
      batchId: `mw-batch-${this.#batchCounter}`,
      inputKind: validated.inputKind,
      actorsToCreate: dryRun.actorsToCreate,
      itemsToCreate: dryRun.itemsToCreate,
      packCount: dryRun.packCount,
      summary: dryRun.summary,
      committed: false,
    };
    this.#lastError = null;
    this.#lastCommitResult = null;
    this.#activeTab = "preview";
    await this.render({ force: true });
    return {
      ok: true,
      dryRun: true,
      summary: dryRun.summary,
    };
  }

  async clearStagedImport() {
    if (!isCurrentUserGm(this.#runtime)) return null;
    if (this.#isCommitActive()) {
      return {
        ok: false,
        code: "COMMIT_IN_FLIGHT",
        error: "Cannot clear the staged preview while a commit is in progress.",
      };
    }
    return this.#runSerialized(async () => {
      if (!isCurrentUserGm(this.#runtime)) return null;
      this.#staged = null;
      this.#lastError = null;
      this.#lastCommitResult = null;
      this.#activeTab = "import";
      await this.render({ force: true });
      return { ok: true };
    });
  }

  /**
   * Commits the staged dry-run preview into Foundry `Actor` / `Item` documents.
   * Strictly GM-only and serialized via an async mutex so concurrent double-clicks
   * cannot duplicate imported documents.
   */
  async commitStagedImport() {
    if (!isCurrentUserGm(this.#runtime)) {
      return { ok: false, code: "UNAUTHORIZED", error: "GM permissions required." };
    }

    this.#pendingCommits += 1;
    return this.#runSerialized(async () => {
      try {
        if (!isCurrentUserGm(this.#runtime)) {
          return { ok: false, code: "UNAUTHORIZED", error: "GM permissions required." };
        }

        const batch = this.#staged;
        if (!batch) {
          return { ok: false, skipped: true, code: "NOTHING_STAGED", error: "No dry-run preview is staged." };
        }
        if (batch.committed) {
          return {
            ok: false,
            skipped: true,
            code: "ALREADY_COMMITTED",
            error: "This preview batch has already been committed.",
          };
        }

        const needActors = batch.actorsToCreate.length > 0;
        if (needActors && typeof this.#runtime?.Actor?.create !== "function") {
          const res = {
            ok: false,
            code: "MISSING_ACTOR_CREATE",
            error: "Actor.create is not available in this runtime.",
          };
          this.#lastError = res;
          await this.render({ force: true });
          return res;
        }
        const needItems = batch.itemsToCreate.length > 0;
        if (needItems && typeof this.#runtime?.Item?.create !== "function") {
          const res = {
            ok: false,
            code: "MISSING_ITEM_CREATE",
            error: "Item.create is not available in this runtime.",
          };
          this.#lastError = res;
          await this.render({ force: true });
          return res;
        }

        this.#commitInFlight = true;
        const createdActors = [];
        const createdItems = [];
        const errors = [];
        const rollbackErrors = [];
        let rolledBackCount = 0;

        try {
          for (const actorData of batch.actorsToCreate) {
            const payload = stripDocumentIds(actorData);
            const created = await this.#runtime.Actor.create(payload);
            createdActors.push(created ?? payload);
          }
          for (const itemData of batch.itemsToCreate) {
            const payload = stripDocumentIds(itemData);
            const created = await this.#runtime.Item.create(payload);
            createdItems.push(created ?? payload);
          }
          batch.committed = true;
        }
        catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          errors.push(detail);

          const createdDocs = [...createdItems].toReversed().concat([...createdActors].toReversed());
          for (const createdDoc of createdDocs) {
            if (typeof createdDoc?.delete !== "function") {
              rollbackErrors.push(`Created document "${createdDoc?.name ?? "unknown"}" does not expose delete().`);
              continue;
            }
            try {
              await createdDoc.delete();
              rolledBackCount += 1;
            }
            catch (rbErr) {
              const rbDetail = rbErr instanceof Error ? rbErr.message : String(rbErr);
              rollbackErrors.push(rbDetail);
            }
          }

          // Prevent duplicate creation on retry if any created doc could not be deleted.
          if (rollbackErrors.length > 0) {
            batch.committed = true;
          }

          const rollbackNote = rolledBackCount > 0
            ? ` Rolled back ${rolledBackCount} created document(s).`
            : "";
          const rollbackErrNote = rollbackErrors.length > 0
            ? ` Rollback errors: ${rollbackErrors.join("; ")}`
            : "";
          this.#lastError = {
            ok: false,
            code: "COMMIT_ERROR",
            error: `Import commit stopped after creating ${createdActors.length} actor(s) and ${createdItems.length} item(s): ${detail}.${rollbackNote}${rollbackErrNote}`,
          };
        }
        finally {
          this.#commitInFlight = false;
        }

        const ok = errors.length === 0;
        const result = {
          ok,
          batchId: batch.batchId,
          createdActorsCount: ok ? createdActors.length : 0,
          createdItemsCount: ok ? createdItems.length : 0,
          rolledBackCount,
          rollbackErrors,
          skippedPackCount: batch.packCount,
          createdActors: ok ? createdActors : [],
          createdItems: ok ? createdItems : [],
          errors,
          originalBookVerified: false,
          original_book_verified: false,
        };
        this.#lastCommitResult = result;

        if (ok) {
          this.#lastError = null;
          notifyUser(
            this.#runtime,
            "info",
            `Imported ${createdActors.length} actor(s) and ${createdItems.length} item(s) with verified rollback snapshots.`,
          );
        }
        else {
          notifyUser(this.#runtime, "error", this.#lastError.error);
        }

        await this.render({ force: true });
        return result;
      }
      finally {
        this.#pendingCommits = Math.max(0, this.#pendingCommits - 1);
      }
    });
  }

  /**
   * Losslessly restores a world Actor or Item from `flags["pf1-next"].legacyBackup`.
   * Strictly GM-only, confirm-gated (fail closed), and serialized via async mutex.
   */
  async rollbackDocument(docType, docId, options = {}) {
    if (!isCurrentUserGm(this.#runtime)) {
      return { ok: false, code: "UNAUTHORIZED", error: "GM permissions required." };
    }

    return this.#runSerialized(async () => {
      if (!isCurrentUserGm(this.#runtime)) {
        return { ok: false, code: "UNAUTHORIZED", error: "GM permissions required." };
      }

      const normalizedType = docType === "Actor" ? "Actor" : (docType === "Item" ? "Item" : null);
      if (!normalizedType || !docId) {
        return { ok: false, code: "INVALID_TARGET", error: "Specify a valid Actor or Item to roll back." };
      }

      const collection = normalizedType === "Actor"
        ? this.#runtime?.game?.actors
        : this.#runtime?.game?.items;
      const targetDoc = findWorldDocument(collection, docId);
      if (!targetDoc) {
        return { ok: false, code: "NOT_FOUND", error: `${normalizedType} "${docId}" was not found.` };
      }

      const nextFlags = readLegacyBackupFlag(targetDoc);
      if (!nextFlags) {
        return {
          ok: false,
          code: "NO_BACKUP",
          error: `${normalizedType} "${targetDoc.name ?? docId}" has no flags["pf1-next"].legacyBackup snapshot.`,
        };
      }

      const docName = String(targetDoc.name ?? docId);
      const confirmed = await requestRollbackConfirmation(
        this.#runtime,
        normalizedType,
        docName,
        options.confirmed,
      );
      if (!confirmed) {
        return { ok: false, cancelled: true, code: "CANCELLED", error: "Rollback cancelled." };
      }

      if (typeof targetDoc.update !== "function") {
        return {
          ok: false,
          code: "MISSING_UPDATE",
          error: `${normalizedType} "${docName}" does not support update().`,
        };
      }

      const envelope = {
        name: docName,
        flags: { [MIGRATION_WORKBENCH_FLAG_NAMESPACE]: nextFlags },
      };
      const restored = rollbackImportedDocument(envelope);
      const updatePayload = buildRollbackUpdatePayload(restored);
      const origNextFlags = isPlainRecord(restored.flags?.[MIGRATION_WORKBENCH_FLAG_NAMESPACE])
        ? restored.flags[MIGRATION_WORKBENCH_FLAG_NAMESPACE]
        : null;
      const currentNextKeys = collectCurrentNextFlagKeys(targetDoc);
      const useEmbeddedApi = typeof targetDoc.deleteEmbeddedDocuments === "function"
        && typeof targetDoc.createEmbeddedDocuments === "function";
      const useEmbeddedItemOps = normalizedType === "Actor" && useEmbeddedApi;
      const previousItems = useEmbeddedItemOps ? snapshotEmbeddedCollection(targetDoc.items) : [];
      const restoredItems = useEmbeddedItemOps && Array.isArray(updatePayload.items)
        ? deepClone(updatePayload.items)
        : null;
      if (useEmbeddedItemOps) {
        delete updatePayload.items;
      }

      const previousEffects = useEmbeddedApi ? snapshotEmbeddedCollection(targetDoc.effects) : [];
      const hasEffectRestore = Array.isArray(updatePayload.effects) || previousEffects.length > 0;
      const useEmbeddedEffectOps = useEmbeddedApi && hasEffectRestore;
      const restoredEffects = useEmbeddedEffectOps
        ? (Array.isArray(updatePayload.effects) ? deepClone(updatePayload.effects) : [])
        : null;
      if (useEmbeddedEffectOps) {
        delete updatePayload.effects;
      }

      let itemsRestored = false;
      let effectsRestored = false;
      try {
        // Stage embedded Item and ActiveEffect restoration BEFORE updating the parent
        // document or clearing flags["pf1-next"].legacyBackup, so a mid-rollback failure
        // never leaves the actor with 0 items and 0 backup.
        if (useEmbeddedItemOps && Array.isArray(restoredItems)) {
          await stageEmbeddedCollectionRollback(targetDoc, "Item", previousItems, restoredItems);
          itemsRestored = true;
        }

        if (useEmbeddedEffectOps && Array.isArray(restoredEffects)) {
          await stageEmbeddedCollectionRollback(targetDoc, "ActiveEffect", previousEffects, restoredEffects);
          effectsRestored = true;
        }

        await targetDoc.update(updatePayload, { recursive: false, diff: false });

        if (typeof targetDoc.unsetFlag === "function") {
          const keysToUnset = new Set([...currentNextKeys, "legacyBackup", "migrationMeta"]);
          for (const key of keysToUnset) {
            if (!origNextFlags || !Object.hasOwn(origNextFlags, key)) {
              await targetDoc.unsetFlag(MIGRATION_WORKBENCH_FLAG_NAMESPACE, key);
            }
          }
        }
      }
      catch (err) {
        // Best-effort recovery of already-staged embedded collections; legacyBackup is still intact
        if (effectsRestored) {
          try {
            const currentEffects = snapshotEmbeddedCollection(targetDoc.effects);
            await stageEmbeddedCollectionRollback(targetDoc, "ActiveEffect", currentEffects, previousEffects);
          }
          catch {
            // Non-fatal; legacyBackup remains intact
          }
        }
        if (itemsRestored) {
          try {
            const currentItems = snapshotEmbeddedCollection(targetDoc.items);
            await stageEmbeddedCollectionRollback(targetDoc, "Item", currentItems, previousItems);
          }
          catch {
            // Non-fatal; legacyBackup remains intact
          }
        }
        const detail = err instanceof Error ? err.message : String(err);
        this.#lastError = {
          ok: false,
          code: "ROLLBACK_ERROR",
          error: `Rollback failed for ${normalizedType} "${docName}": ${detail}`,
        };
        notifyUser(this.#runtime, "error", this.#lastError.error);
        await this.render({ force: true });
        return this.#lastError;
      }

      const result = {
        ok: true,
        docType: normalizedType,
        docId,
        name: String(restored.name ?? docName),
        restored,
        originalBookVerified: false,
        original_book_verified: false,
      };
      this.#lastRollbackResult = result;
      this.#lastError = null;
      notifyUser(this.#runtime, "info", `Rolled back ${normalizedType} "${result.name}" from its backup snapshot.`);
      await this.render({ force: true });
      return result;
    });
  }
}

/* -------------------------------------------------------------------------- */
/*  Singleton Launcher, Scene Control & Init-Safe Registration                */
/* -------------------------------------------------------------------------- */

/**
 * Opens or focuses the GM-only Migration Workbench window.
 * Strictly returns `null` for non-GM callers.
 */
export function openMigrationWorkbench(options = {}) {
  const runtime = options.runtime ?? globalThis;
  if (!isCurrentUserGm(runtime)) return null;

  let app = getSingletonApp(runtime);
  if (!app || options.freshInstance) {
    app = new AltMigrationWorkbenchAppPF(options);
    setSingletonApp(runtime, app);
  }
  app.render({ force: true });
  return app;
}

/**
 * Adds a GM-only Migration Workbench launcher button to Foundry scene controls.
 * Supports both Foundry v13/v14 object-map tools (`onChange` only) and legacy
 * array tools (`onClick` only) to prevent double-toggle.
 */
export function attachMigrationWorkbenchSceneControl(buttons, options = {}) {
  const runtime = options.runtime ?? globalThis;
  if (!isCurrentUserGm(runtime) || !buttons) return false;
  const onClick = options.onClick ?? (() => openMigrationWorkbench({ runtime }));

  const tokenControl = Array.isArray(buttons)
    ? buttons.find((b) => b?.name === "token" || b?.name === "tokens")
    : (buttons.tokens ?? buttons.token);
  if (!tokenControl) return false;

  const baseTool = {
    name: MIGRATION_WORKBENCH_SCENE_TOOL,
    title: "PF1 Migration Workbench",
    icon: "fa-solid fa-file-import",
    button: true,
    visible: true,
  };

  if (Array.isArray(tokenControl.tools)) {
    if (tokenControl.tools.some((t) => t?.name === MIGRATION_WORKBENCH_SCENE_TOOL)) return true;
    tokenControl.tools.push({
      ...baseTool,
      onClick: () => onClick(),
    });
    return true;
  }
  if (tokenControl.tools && typeof tokenControl.tools === "object") {
    tokenControl.tools[MIGRATION_WORKBENCH_SCENE_TOOL] = {
      ...baseTool,
      onChange: () => onClick(),
    };
    return true;
  }
  return false;
}

/**
 * Registers the GM-only Migration Workbench scene-control button cleanly.
 * Safe to invoke during `init` or `ready`; non-GM clients receive a no-op
 * controller with zero DOM or hook footprint once user identity resolves.
 */
export function registerMigrationWorkbenchUI(runtime = globalThis) {
  const userAlreadyResolved = runtime?.game?.user != null;
  if (userAlreadyResolved && !isCurrentUserGm(runtime)) {
    return {
      isRegistered: false,
      open: () => null,
      close: () => {},
      getApp: () => null,
      handleSceneControlButtons: () => false,
      teardown: () => {},
    };
  }

  let tornDown = false;
  let gmActivated = false;
  const registeredHooks = [];

  const getActiveApp = () => getSingletonApp(runtime);

  const open = () => {
    if (tornDown || !isCurrentUserGm(runtime)) return null;
    return openMigrationWorkbench({ runtime });
  };

  const close = () => {
    const app = getActiveApp();
    if (app) app.close();
  };

  const handleSceneControlButtons = (buttons) =>
    attachMigrationWorkbenchSceneControl(buttons, {
      runtime,
      onClick: open,
    });

  const hooks = runtime?.Hooks;
  const registerHook = (name, fn) => {
    if (typeof hooks?.on !== "function") return;
    const id = hooks.on(name, fn);
    registeredHooks.push({ name, fn, id });
  };

  const detachAllHooks = () => {
    if (typeof hooks?.off === "function") {
      for (const entry of registeredHooks) {
        hooks.off(entry.name, entry.id ?? entry.fn);
      }
    }
    registeredHooks.length = 0;
  };

  const teardown = () => {
    if (tornDown) return;
    tornDown = true;
    detachAllHooks();
    const app = getActiveApp();
    if (app) {
      app.close();
      setSingletonApp(runtime, null);
    }
    gmActivated = false;
  };

  const onReady = () => {
    if (tornDown) return;
    if (!isCurrentUserGm(runtime)) {
      teardown();
      return;
    }
    gmActivated = true;
  };

  registerHook("getSceneControlButtons", handleSceneControlButtons);
  registerHook("ready", onReady);

  if (isCurrentUserGm(runtime)) {
    gmActivated = true;
  }

  return {
    get isRegistered() {
      return !tornDown && (gmActivated || !userAlreadyResolved || isCurrentUserGm(runtime));
    },
    open,
    close,
    getApp: () => getActiveApp(),
    handleSceneControlButtons,
    teardown,
  };
}
