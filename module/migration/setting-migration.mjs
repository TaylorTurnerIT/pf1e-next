import { LEGACY_SYSTEM_ID, SYSTEM_ID } from "../const.mjs";
import { ITEM_SHEET_RENAMES, SHEET_RENAMES } from "./migration-data.mjs";

const SKIP_LEGACY_SETTING_KEYS = new Set([
  "systemMigrationVersion",
  "allowBackgroundSkills",
]);

const SHEET_RENAME_MAPS = {
  Actor: {
    renames: SHEET_RENAMES,
    current: new Set(Object.values(SHEET_RENAMES)),
  },
  Item: {
    renames: ITEM_SHEET_RENAMES,
    current: new Set(Object.values(ITEM_SHEET_RENAMES)),
  },
};

/**
 * Only the active GM (or any GM when no activeGM is assigned) may write world settings.
 *
 * @returns {boolean}
 */
function canRunWorldSettingsMigration() {
  return game.users?.activeGM ? game.users.activeGM.isSelf : game.user?.isGM === true;
}

/**
 * Parse a setting value stored in Foundry's world settings storage.
 *
 * @param {unknown} raw
 * @returns {unknown}
 */
function parseStoredSettingValue(raw) {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  }
  catch {
    return raw;
  }
}

/**
 * Read a legacy `pf1.<key>` setting directly from Foundry world settings storage.
 * Returns `undefined` when no legacy record exists.
 *
 * @param {string} key - Setting key without namespace prefix
 * @returns {unknown}
 */
export function getLegacyWorldSettingValue(key) {
  const worldStorage = game.settings?.storage?.get?.("world");
  if (!worldStorage) return;
  const legacyKey = `${LEGACY_SYSTEM_ID}.${key}`;
  const entry = worldStorage.find((i) => i.key === legacyKey);
  if (!entry) return;
  return parseStoredSettingValue(entry.value);
}

/**
 * One-time, idempotent copy of legacy `pf1.*` world settings into `pf1-next.*`.
 *
 * Never overwrites an already-stored `pf1-next.<key>` setting (even if set to `false`,
 * `0`, `""`, or `null`). Leaves legacy `pf1.*` entries untouched as a read-only backup.
 *
 * @returns {Promise<string[]>} - Setting keys copied into `pf1-next`
 */
export async function copyLegacyWorldSettings() {
  if (!canRunWorldSettingsMigration()) return [];

  const worldStorage = game.settings?.storage?.get?.("world");
  if (!worldStorage) return [];

  const legacyPrefix = `${LEGACY_SYSTEM_ID}.`;
  const targetPrefix = `${SYSTEM_ID}.`;
  const existingTargetKeys = new Set();

  for (const entry of worldStorage) {
    if (typeof entry?.key === "string" && entry.key.startsWith(targetPrefix)) {
      existingTargetKeys.add(entry.key.slice(targetPrefix.length));
    }
  }

  const copied = [];
  for (const entry of worldStorage) {
    if (typeof entry?.key !== "string" || !entry.key.startsWith(legacyPrefix)) continue;

    const shortKey = entry.key.slice(legacyPrefix.length);
    if (!shortKey || SKIP_LEGACY_SETTING_KEYS.has(shortKey)) continue;
    if (existingTargetKeys.has(shortKey)) continue;
    if (game.settings?.settings && !game.settings.settings.has(`${targetPrefix}${shortKey}`)) continue;

    const settingMeta = typeof game.settings?.settings?.get === "function"
      ? game.settings.settings.get(`${targetPrefix}${shortKey}`)
      : undefined;
    if (settingMeta?.scope && settingMeta.scope !== "world") continue;

    const value = parseStoredSettingValue(entry.value);
    if (value === undefined) continue;

    try {
      await game.settings.set(SYSTEM_ID, shortKey, value);
      existingTargetKeys.add(shortKey);
      copied.push(shortKey);
    }
    catch (err) {
      console.warn(`PF1 | Migration | Failed to copy legacy setting "${legacyPrefix}${shortKey}" to "${targetPrefix}${shortKey}":`, err);
    }
  }

  return copied;
}

export async function migrate() {
  if (!canRunWorldSettingsMigration()) return;

  await copyLegacyWorldSettings();
  await Promise.all([
    migrateBackgroundSkills(),
    migrateCoreSheetClasses(),
  ]);
}

/**
 * Merge background skills into skills setting.
 *
 * @returns {Promise<void>}
 * @since PF1 v12
 */
async function migrateBackgroundSkills() {
  if (!canRunWorldSettingsMigration()) return;

  // Migrate pf1.allowBackgroundSkills to pf1-next.skills.background
  // Since PF1 v12
  const worldStorage = game.settings?.storage?.get?.("world");
  if (!worldStorage) return;

  // Keep legacy pf1.allowBackgroundSkills intact in world storage for lossless rollback
  const bgsk = worldStorage.find((i) => i.key === `${LEGACY_SYSTEM_ID}.allowBackgroundSkills`);
  if (bgsk && parseStoredSettingValue(bgsk.value)) {
    const current = game.settings.get(SYSTEM_ID, "skills");
    const cfg = typeof current?.toObject === "function"
      ? current.toObject()
      : foundry.utils.deepClone(current ?? {});
    if (cfg.background !== true) {
      cfg.background = true;
      await game.settings.set(SYSTEM_ID, "skills", cfg);
    }
  }
}

/**
 * Correct default sheets.
 *
 * @returns {Promise<void>}
 * @since PF1 v12
 */
async function migrateCoreSheetClasses() {
  if (!canRunWorldSettingsMigration()) return;

  const sheetClasses = foundry.utils.deepClone(game.settings.get("core", "sheetClasses") ?? {});

  const documentNames = ["Actor", "Item"];

  let updated = false;

  for (const documentName of documentNames) {
    const docSheets = sheetClasses[documentName];
    if (!docSheets || typeof docSheets !== "object") continue;

    const mapInfo = SHEET_RENAME_MAPS[documentName];
    if (!mapInfo) continue;

    for (const [type, override] of Object.entries(docSheets)) {
      if (!override || typeof override !== "string") continue;
      const [scope, sheetName] = override.split(".", 2);
      if (scope !== LEGACY_SYSTEM_ID) continue;

      const newName = mapInfo.renames[sheetName]
        ?? (mapInfo.current.has(sheetName) ? sheetName : undefined);
      if (newName) {
        sheetClasses[documentName][type] = `${SYSTEM_ID}.${newName}`;
        updated = true;
      }
    }
  }

  if (updated)
    return game.settings.set("core", "sheetClasses", sheetClasses);
}
