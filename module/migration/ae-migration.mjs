import { LEGACY_SYSTEM_ID } from "../const.mjs";
import { copyLegacyDocumentFlags } from "./migration-utils.mjs";

/**
 * Migrate Active Effect data
 *
 * @param {pf1.documents.ActiveEffectPF | object} ae - Active Effect or its data
 * @param {pf1.migrations.MigrationDatabaseOptions} [options] - Additional options
 * @returns {Promise<ReturnType<pf1.documents.ActiveEffectPF["update"]> | object | null>} - Update data or null if no update is needed.
 */
export async function migrate(ae, { legacy = false, commit = true } = {}) {
  if (commit && !(ae instanceof pf1.documents.ActiveEffectPF)) throw new Error("Can not commit raw AE data to backend database.");

  const updateData = {};

  // Remove pf1_ prefix from status effects
  if (ae.statuses.some((s) => s.startsWith("pf1_"))) {
    updateData.statuses = [...new Set(ae.statuses.map((s) => s.replace(/^pf1_/, "")))];
  }

  // Convert visibility toggle
  if (ae.flags?.[LEGACY_SYSTEM_ID]?.show !== undefined) {
    if (ae.flags[LEGACY_SYSTEM_ID].show) updateData.showIcon = CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS;
    else updateData.showIcon = CONST.ACTIVE_EFFECT_SHOW_ICON.CONDITIONAL;
    foundry.utils.setProperty(updateData, `flags.${LEGACY_SYSTEM_ID}.show`, _del);
  }

  // Copy any remaining non-skipped legacy pf1 flags to pf1-next without overwriting existing values
  copyLegacyDocumentFlags(ae, updateData);

  if (foundry.utils.isEmpty(updateData)) {
    return null;
  }

  if (commit) return ae.update(updateData);
  else return updateData;
}
