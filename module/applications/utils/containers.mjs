/**
 * Build update data from container item drop
 *
 * @experimental
 * @param {pf1.documents.item.ItemPF<pf1.models.item.abstract.PhysicalItemModel>} item - Dropped container
 * @param {foundry.documents.abstract.DocumentCollection} collection - Target collection
 * @param {Set<string>} [ignoreIDs] - IDs that should not be used. This set is mutated.
 * @returns {Array<object>} - Update data. First entry is the container provided.
 */
export async function getContainerDropData(item, collection, ignoreIDs = new Set()) {
  const tree = pf1.documents.item.ItemPF.getContainerTree(item, [...item.collection], item.collection);

  const updates = [];
  await _visitContainerTreeLeaf(tree, collection, updates, ignoreIDs);

  return updates;
}

/**
 * Helper function for {@link getContainerDropData()}
 *
 * @param leaf
 * @param collection
 * @param updates
 * @param ids
 * @param parentId
 * @param _depth
 */
async function _visitContainerTreeLeaf(leaf, collection, updates, ids, parentId, _depth = 0) {
  let item = leaf.entry;
  if (!(item instanceof Item)) item = await fromUuid(item.uuid);

  // Basic data setup
  const itemData = game.items.fromCompendium(item, { clearFolder: true, clearSort: true });
  // Ensure we have unique ID for keepId to function and for container relations to persist
  itemData._id = pf1.utils.internal.getUniqueId(collection, item.id, ids);
  ids.add(itemData._id);

  // Manage container references
  if (parentId) foundry.utils.setProperty(itemData, "flags.pf1.container", parentId);
  else foundry.utils.deleteProperty(itemData, "flags.pf1.container");
  delete itemData.system?.links?.children;

  updates.push(itemData);

  for (const child of leaf.children) {
    await _visitContainerTreeLeaf(child, collection, updates, ids, itemData._id, _depth + 1);
  }
}

/**
 * Synchronize folder for given container contents
 *
 * @experimental
 * @param {pf1.documents.item.ItemPF<pf1.models.item.ContainerModel>} item - Root container
 * @returns {Promise<pf1.documents.item.ItemPF[]>} - Updated items
 */
export async function syncContainerFolder(item) {
  const folder = item.folder?.id;

  const tree = pf1.documents.item.ItemPF.getContainerTree(item, [...item.collection], item.collection);

  const updates = [];

  async function visitLeaf(leaf) {
    let item = leaf.entry;
    if (!(item instanceof Item)) item = await fromUuid(item.uuid);

    updates.push({ _id: item.id, folder });

    for (const child of leaf.children) {
      await visitLeaf(child);
    }
  }

  await visitLeaf(tree);

  const context = { pf1: { action: "syncFolder", origin: item.uuid } };
  if (item.actor) context.parent = item.actor;
  if (item.pack) context.pack = item.pack;

  return Item.updateDocuments(updates, context);
}
