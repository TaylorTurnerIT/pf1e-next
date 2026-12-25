import { LEGACY_SYSTEM_ID, MIGRATION_SCHEMA_VERSION, SYSTEM_ID } from "../const.mjs";
import { MigrationState } from "./migration-state.mjs";
import { MigrationDialog } from "@app/migration/migration-dialog.mjs";
import { moved, movedAssets, compendiumRenames, OLD_SKILL_DATA } from "./migration-data.mjs";

export const SUPPORTED_DOCUMENT_TYPES = new Set(["Actor", "Item", "Scene", "RollTable", "Macro", "JournalEntry"]);

/**
 * Legacy `flags.pf1.*` keys that must NOT be copied verbatim into `flags["pf1-next"].*`
 * (handled by dedicated migration logic or owned solely by `pf1-next`).
 */
export const SKIP_LEGACY_FLAG_KEYS = new Set([
  "migration",
  "legacyBackup",
  "migrationMeta",
  "visionPermission",
  "visionSharing",
  "lowLightVision",
  "lowLightVisionMultiplier",
  "lowLightVisionMultiplierBright",
  "defaultAmmo",
  "duration",
  "abundant",
  "show",
  "metadata",
  "identifiedInfo",
  "subject",
]);

export const contextMarker = () => ({ pf1: { action: "migration" } });

/**
 * Initialize {@link MigrationState} and {@link MigrationDialog}
 *
 * @param {MigrationState} [state] - State tracker
 * @param {string} [label] - Label
 * @param {object} [dialog=null] - If falsy, disable dialog. Otherwise options for the dialog.
 * @returns {MigrationState} - Original state or newly initialized one.
 */
export async function initializeStateAndDialog(state, label, dialog = null) {
  state ??= new MigrationState(label);
  if (dialog) await MigrationDialog.initialize(state, label, dialog);

  return state;
}

/**
 * Read the stored migration schema version for a document.
 * Prefers `flags["pf1-next"].migration`, with read-only fallback to legacy `flags.pf1.migration`.
 *
 * @param {foundry.abstract.Document | object} doc - Document or raw data
 * @returns {string | undefined} - Stored migration version if present
 */
export function getMigratedVersion(doc) {
  if (doc?.token?.delta) return getMigratedVersion(doc.token.delta);
  return doc?.flags?.[SYSTEM_ID]?.migration ?? doc?.flags?.[LEGACY_SYSTEM_ID]?.migration;
}

/**
 * Test if provided document already carries the exact current active `pf1-next` migration marker.
 *
 * @param {foundry.abstract.Document | object} doc - Document or raw data
 * @returns {boolean} - True only when `flags["pf1-next"].migration === MIGRATION_SCHEMA_VERSION`
 */
export function hasCurrentMigrationMarker(doc) {
  return doc?.flags?.[SYSTEM_ID]?.migration === MIGRATION_SCHEMA_VERSION;
}

/**
 * Test if provided document has been migrated to the current schema version.
 *
 * @remarks
 * - This only tests the active `pf1-next` migration flag so legacy `pf1` documents
 *   migrate once, stamp `flags["pf1-next"].migration`, and skip on subsequent launches.
 *
 * @param {foundry.abstract.Document | object} doc - Any document to test or their data
 * @returns {boolean} - Migration matches current schema version
 */
export function isMigrated(doc) {
  if (doc.token?.delta) return isMigrated(doc.token.delta);

  const migration = doc.flags?.[SYSTEM_ID]?.migration; // No getFlag() to support pack index entries and raw data
  if (migration) {
    return !foundry.utils.isNewerVersion(MIGRATION_SCHEMA_VERSION, migration);
  }
  return false;
}

/**
 * Copy legacy `flags.pf1.*` values into `updateData.flags["pf1-next"].*` without
 * overwriting any key already set on `doc.flags?.["pf1-next"]` or `updateData.flags?.["pf1-next"]`.
 * Leaves `doc.flags.pf1` untouched as a read-only legacy snapshot.
 *
 * @param {foundry.abstract.Document | object} doc - Source document or raw document data
 * @param {object} updateData - Pending update object to mutate
 * @param {object} [options={}]
 * @param {Set<string>} [options.skipKeys] - Additional top-level legacy flag keys to skip
 * @param {string} [options.targetPrefix=""] - Optional path prefix for nested docs (e.g. `"prototypeToken."`)
 * @returns {number} - Number of top-level keys copied
 */
export function copyLegacyDocumentFlags(
  doc,
  updateData,
  { skipKeys, targetPrefix = "" } = {},
) {
  const legacyFlags = doc?.flags?.[LEGACY_SYSTEM_ID];
  if (!legacyFlags || typeof legacyFlags !== "object") return 0;

  const existingFlags = doc?.flags?.[SYSTEM_ID] ?? {};
  const pendingPath = `${targetPrefix}flags.${SYSTEM_ID}`;
  const pendingFlags = foundry.utils.getProperty(updateData, pendingPath) ?? {};
  let copied = 0;

  for (const [key, value] of Object.entries(legacyFlags)) {
    if (value === undefined) continue;
    if (SKIP_LEGACY_FLAG_KEYS.has(key) || skipKeys?.has(key)) continue;

    // Never clobber an already-set pf1-next flag (even if false, null, 0, or "")
    if (Object.hasOwn(existingFlags, key) && existingFlags[key] !== undefined) continue;
    if (Object.hasOwn(pendingFlags, key) && pendingFlags[key] !== undefined) continue;

    foundry.utils.setProperty(updateData, `${pendingPath}.${key}`, foundry.utils.deepClone(value));
    copied += 1;
  }

  return copied;
}

export function registerRedirects() {
  for (const [oldUuid, newUuid] of Object.entries(moved)) {
    CONFIG.compendium.uuidRedirects[oldUuid] = newUuid;
  }

  const prefix = `Compendium.${game.system.id}`;
  const legacyPrefix = `Compendium.${LEGACY_SYSTEM_ID}`;
  for (const [oldName, newName] of Object.entries(compendiumRenames)) {
    CONFIG.compendium.uuidRedirects[`${prefix}.${oldName}`] = `${prefix}.${newName}`;
    if (prefix !== legacyPrefix) {
      CONFIG.compendium.uuidRedirects[`${legacyPrefix}.${oldName}`] = `${prefix}.${newName}`;
    }
  }

  // Redirect upstream `Compendium.pf1.<pack>` UUIDs to active `Compendium.pf1-next.<pack>` compendiums.
  if (prefix !== legacyPrefix && game?.packs) {
    for (const pack of game.packs) {
      if (pack?.metadata?.packageName === game.system.id && pack?.metadata?.name) {
        const oldPackPrefix = `${legacyPrefix}.${pack.metadata.name}`;
        const newPackPrefix = `${prefix}.${pack.metadata.name}`;
        if (!CONFIG.compendium.uuidRedirects[oldPackPrefix]) {
          CONFIG.compendium.uuidRedirects[oldPackPrefix] = newPackPrefix;
        }
      }
    }
  }
}

/**
 * Set migration schema version on update data.
 *
 * @param {object} updateData
 */
export function setMigratedVersion(updateData) {
  foundry.utils.setProperty(updateData, `flags.${SYSTEM_ID}.migration`, MIGRATION_SCHEMA_VERSION);
}

/**
 * Clear empty values from object
 *
 * @param {object} obj
 */
export function clearEmptyValues(obj) {
  for (const [key, value] of Object.entries(obj)) {
    if (value === null || value === "" || value?.length === 0)
      delete obj[key];
  }
}

const LEGACY_COMPENDIUM_UUID_RE = /\bCompendium\.pf1\.([A-Za-z0-9_-]+)(?=\.|$)/g;
const NEXT_RENAMED_PACK_UUID_RE = /\bCompendium\.pf1-next\.([A-Za-z0-9_-]+)(?=\.|$)/g;
const LEGACY_AT_COMPENDIUM_RE = /@Compendium\[pf1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_.-]+)\]/g;
const LEGACY_ASSET_PATH_RE = /systems\/pf1\//g;

/**
 * Rewrite a single compendium UUID from legacy `pf1` namespace and renamed pack IDs
 * (`pf1e-rules` -> `rules`, `commonbuffs` -> `buffs`, `racialhd` -> `racial-hd`, etc.)
 * into canonical `pf1-next` form, resolving `moved` redirects.
 *
 * @param {string} uuid
 * @returns {string}
 */
export function rewriteLegacyPf1Uuid(uuid) {
  if (typeof uuid !== "string" || !uuid) return uuid;

  const movedMap = globalThis.pf1?.migrations?.moved;
  let next = movedMap?.[uuid] ?? moved[uuid] ?? uuid;

  next = next.replaceAll(LEGACY_COMPENDIUM_UUID_RE, (_m, pack) => {
    const mappedPack = compendiumRenames[pack] ?? pack;
    return `Compendium.${SYSTEM_ID}.${mappedPack}`;
  });

  next = next.replaceAll(NEXT_RENAMED_PACK_UUID_RE, (full, pack) => {
    const mappedPack = compendiumRenames[pack];
    return mappedPack ? `Compendium.${SYSTEM_ID}.${mappedPack}` : full;
  });

  next = movedMap?.[next] ?? moved[next] ?? next;
  return next;
}

/**
 * Rewrite a legacy `systems/pf1/` asset path and resolve `movedAssets` mappings.
 *
 * @param {string} assetPath
 * @returns {string}
 */
export function rewriteLegacyPf1AssetPath(assetPath) {
  if (typeof assetPath !== "string" || !assetPath) return assetPath;

  const assetMap = globalThis.pf1?.migrations?.assets;
  const direct = assetMap?.[assetPath] ?? movedAssets[assetPath];
  if (direct) return direct;

  if (!assetPath.includes("systems/pf1/")) return assetPath;
  const rewritten = assetPath.replaceAll(LEGACY_ASSET_PATH_RE, `systems/${SYSTEM_ID}/`);
  return assetMap?.[rewritten] ?? movedAssets[rewritten] ?? rewritten;
}

/**
 * Rewrite legacy `Compendium.pf1.*`, `@Compendium[pf1.*]`, renamed `pf1-next` packs,
 * and `systems/pf1/` asset paths inside freeform HTML/text or macro scripts.
 *
 * @param {string} text
 * @returns {string}
 */
export function rewriteLegacyPf1Text(text) {
  if (typeof text !== "string" || !text) return text;
  let out = text;

  out = out.replaceAll(LEGACY_AT_COMPENDIUM_RE, (_m, pack, rest) => {
    const mappedPack = compendiumRenames[pack] ?? pack;
    return `@Compendium[${SYSTEM_ID}.${mappedPack}.${rest}]`;
  });

  out = out.replaceAll(LEGACY_COMPENDIUM_UUID_RE, (_m, pack) => {
    const mappedPack = compendiumRenames[pack] ?? pack;
    return `Compendium.${SYSTEM_ID}.${mappedPack}`;
  });

  out = out.replaceAll(NEXT_RENAMED_PACK_UUID_RE, (full, pack) => {
    const mappedPack = compendiumRenames[pack];
    return mappedPack ? `Compendium.${SYSTEM_ID}.${mappedPack}` : full;
  });

  if (out.includes("systems/pf1/")) {
    out = out.replaceAll(LEGACY_ASSET_PATH_RE, `systems/${SYSTEM_ID}/`);
  }

  return out;
}
