/**
 * Fetches a pack entry's data, or the actual stored document
 *
 * @param {string} packName - Pack in which the entry can be found
 * @param {string} entryName - Name of the entry
 * @param {boolean} [dataOnly] - Whether the entry's source data should be returned
 * @returns {Promise<object | pf1.documents.item.ItemPF>} The entry's document or raw data
 */
export const fetchPackEntryData = async (packName, entryName, dataOnly = false) => {
  const pack = game.packs.get(packName);
  if (!pack) throw new Error(`Could not find compendium "${packName}"`);
  const entryId = pack.index.getName(entryName)?._id;
  const entry = await pack.getDocument(entryId);
  if (!entry) throw new Error(`Could not find "${entryName}" document from compendium "${packName}"`);
  return dataOnly ? entry.toObject() : entry;
};
