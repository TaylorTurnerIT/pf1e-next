/**
 * Migrate Active Effect data
 *
 * @param {pf1.documents.ActiveEffectPF | object} ae - Active Effect or its data
 * @param {object} [options] - Additional options
 * @param {boolean} [options.commit] - Commit changes to the backend database
 * @returns {Promise<ReturnType<pf1.documents.ActiveEffectPF["update"]> | object | null>} - Update data or null if no update is needed.
 */
export async function migrate(ae, { commit = true } = {}) {
  if (commit && !(ae instanceof ActiveEffect)) throw new Error("Can not commit raw AE data to backend database.");

  // Remove pf1_ prefix from status effects
  if (ae.statuses.some((s) => s.startsWith("pf1_"))) {
    const updateData = {};
    updateData.statuses = [...new Set(ae.statuses.map((s) => s.replace(/^pf1_/, "")))];

    if (commit) return ae.update(updateData);
    else return updateData;
  }

  return null;
}
