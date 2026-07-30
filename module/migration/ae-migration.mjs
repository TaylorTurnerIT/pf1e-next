/**
 * Migrate Active Effect data
 *
 * @param {pf1.documents.ActiveEffectPF | object} ae - Active Effect or its data
 * @param {object} [options] - Additional options
 * @param {boolean} [options.commit] - Commit changes to the backend database
 * @returns {Promise<ReturnType<pf1.documents.ActiveEffectPF["update"]> | object | null>} - Update data or null if no update is needed.
 */
export async function migrate(ae, { commit = true } = {}) {
  if (commit && !(ae instanceof pf1.documents.ActiveEffectPF)) throw new Error("Can not commit raw AE data to backend database.");

  const updateData = {};

  // Remove pf1_ prefix from status effects
  if (ae.statuses.some((s) => s.startsWith("pf1_"))) {
    updateData.statuses = [...new Set(ae.statuses.map((s) => s.replace(/^pf1_/, "")))];
  }

  // Convert visibility toggle
  if (ae.flags?.pf1?.show !== undefined) {
    if (ae.flags?.pf1?.show) updateData.showIcon = CONST.CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS;
    else updateData.showIcon = CONST.CONST.ACTIVE_EFFECT_SHOW_ICON.CONDITIONAL;
    foundry.utils.setProperty(updateData, "flags.pf1.show", _del);
  }

  if (foundry.utils.isEmpty(updateData)) {
    return null;
  }

  if (commit) return ae.update(updateData);
  else return updateData;
}
