import { MigrationState } from "./migration-state.mjs";
import { MigrationDialog } from "@app/migration/migration-dialog.mjs";
import { moved, compendiumRenames, OLD_SKILL_DATA } from "./migration-data.mjs";

export const SUPPORTED_DOCUMENT_TYPES = new Set(["Actor", "Item", "Scene", "RollTable", "Macro", "JournalEntry"]);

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
 * Test if provided document has been migrated to current version.
 *
 * @remarks
 * - This only tests migration flag.
 *
 * @param {foundry.abstract.Document | object} doc - Any document to test or their data
 * @returns {boolean} - Migration matches current version
 */
export function isMigrated(doc) {
  if (doc.token?.delta) return isMigrated(doc.token.delta);

  const migration = doc.flags?.pf1?.migration; // No getFlag() to support pack index entries and raw data
  if (migration) {
    return !foundry.utils.isNewerVersion(game.system.version, migration);
  }
  return false;
}

export function registerRedirects() {
  for (const [oldUuid, newUuid] of Object.entries(moved)) {
    CONFIG.compendium.uuidRedirects[oldUuid] = newUuid;
  }

  const prefix = `Compendium.${game.system.id}`;
  for (const [oldName, newName] of Object.entries(compendiumRenames)) {
    CONFIG.compendium.uuidRedirects[`${prefix}.${oldName}`] = `${prefix}.${newName}`;
  }
}

/**
 * Set migration version on update data
 *
 * @param {object} updateData
 */
export function setMigratedVersion(updateData) {
  foundry.utils.setProperty(updateData, "flags.pf1-next.migration", game.system.version);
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
