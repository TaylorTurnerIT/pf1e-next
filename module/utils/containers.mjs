/**
 * Container Helpers
 *
 * Various utility functions to ease working with containers.
 *
 * @module
 */

/**
 * Get Container Tree
 *
 * @experimental
 * @param {pf1.documents.ItemPF | object} item - Root item
 * @param {foundry.documents.abstract.DocumentCollection} [collection] - Collection the root item is in
 * @param {pf1.documents.ItemPF[] | object[]} [items] - Items to limit searching nested items from
 * @returns {ContainerTreeEntry}
 */
export function getTreeSync(item, collection, items) {
  collection ??= item.collection;

  if (collection instanceof foundry.documents.collections.CompendiumCollection) {
    collection = collection.index;
  }

  items ??= [...collection.values()];

  return _getTreeSync(item, items, new Set(), new Set());
}

/**
 * Get container tree synchronously.
 *
 * @experimental
 * @param {pf1.documents.ItemPF | object} parent - Parent item (the container)
 * @param {pf1.documents.ItemPF[] | object[]} [items] - Items to limit searching nested items from
 * @param {Set<string>} [_ids] - Internal use
 * @param {Set<string>} [_visited] - Internal use
 * @param {number} [_depth] - Internal use
 * @returns {ContainerTreeEntry}
 */
function _getTreeSync(parent, items, _ids, _visited, _depth = 0) {
  if (_visited.has(parent.uuid)) throw new Error(`PF1 | Circular containment ${parent.name} [${parent.uuid}]`);
  _visited.add(parent.uuid);

  const tree = {
    id: parent._id,
    name: parent.name,
    entry: parent,
    children: [],
    get flat() {
      return this.children.concat(this.children.map((c) => c.flatten).flat());
    },
  };

  _ids.add(tree.id);

  for (const child of items) {
    if (_ids.has(child._id)) continue;

    if (_inContainer(child, tree.id)) {
      tree.children.push(_getTreeSync(child, items, _ids, _visited, _depth + 1));
    }
  }

  return tree;
}

/**
 * Build item creation data from item
 *
 * Intended for providing creation data for dropping a container somewhere and having its contents accompany it.
 *
 * @example Import container into an actor
 * ```js
 * const createData = await getImportData(item, actor.items);
 * await Item.createDocuments(createData, { parent: actor, keepId:true });
 * ```
 * @example Import container into items directory
 * ```js
 * const createData = await getImportData(item, game.items);
 * await Item.createDocuments(createData, { keepId:true });
 * ```
 * @example Import container into a pack
 * ```js
 * const createData = await getImportData(item, pack.collection);
 * await Item.createDocuments(createData, { keepId:true, pack: pack.metadata.id });
 * ```
 * @remarks
 * - `keepId:true` must be used
 * - Can be incredibly slow.
 *
 * @experimental
 * @param {pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>} item - Dropped container
 * @param {foundry.documents.abstract.DocumentCollection} collection - Target collection
 * @param {object} importOptions
 * @param {object} [options]
 * @param {Set<string>} [options.ignoreIDs] - IDs that should not be used. This set is mutated.
 * @returns {Array<object>} - Update data. First entry is the container provided.
 */
export async function getImportData(item, collection, importOptions = {}, { ignoreIDs } = {}) {
  const tree = getTreeSync(item, item.collection);

  // TODO: Batch prefetch associated documents if they're in a pack?

  ignoreIDs = new Set(ignoreIDs);

  const updates = [];
  await _getLeafUpdates(tree, collection, updates, ignoreIDs, importOptions);

  return updates;
}

/**
 * Helper function for {@link getImportData()}
 *
 * @param {ReturnType<typeof getTreeSync>} leaf
 * @param {foundry.documents.abstract.DocumentCollection} collection
 * @param {Array<object>} updates
 * @param {Set<string>} ids
 * @param importOptions
 * @param {string} parentId
 * @param {number} [_depth]
 */
async function _getLeafUpdates(leaf, collection, updates, ids, importOptions, parentId, _depth = 0) {
  let sourceItem = leaf.entry;
  if (!(sourceItem instanceof Item)) sourceItem = await fromUuid(sourceItem.uuid);

  // Basic data setup
  const itemData = sourceItem.inCompendium
    ? game.items.fromCompendium(sourceItem, { ...importOptions, clearFolder: true, clearSort: !parentId })
    : sourceItem.clone({}, { addSource: true }).toObject();

  // Keep ID for root item if requested
  if (importOptions.keepId && !parentId) {
    itemData._id = sourceItem.id;
  }
  // Ensure we have unique ID for keepId to function and for container relations to persist
  else {
    itemData._id = pf1.utils.internal.getUniqueId(collection, sourceItem.id, ids);
  }
  ids.add(itemData._id);

  // Manage container references
  if (parentId) {
    foundry.utils.setProperty(itemData, "flags.pf1-next.container", parentId);
    foundry.utils.deleteProperty(itemData, "flags.pf1.container");
  }
  else {
    foundry.utils.deleteProperty(itemData, "flags.pf1-next.container");
    foundry.utils.deleteProperty(itemData, "flags.pf1.container");
  }
  delete itemData.system?.links?.children;
  delete itemData.system?.links?.charges;

  updates.push(itemData);

  for (const child of leaf.children) {
    await _getLeafUpdates(child, collection, updates, ids, importOptions, itemData._id, _depth + 1);
  }
}

/**
 * Synchronize Folder
 *
 * Ensures container contents all have the same folder as the container itself.
 *
 * @experimental
 * @param {pf1.documents.ItemPF<pf1.models.item.ContainerModel>} item - Root container
 * @returns {Promise<pf1.documents.ItemPF[]>} - Updated items
 */
export async function syncFolder(item) {
  const folder = item.folder?.id;

  const tree = getTreeSync(item, item.collection);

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

/**
 * Refresh origin and target containers
 *
 * @todo - Refactor this into building update list first and then refreshing them
 *
 * @internal
 * @param {pf1.documents.ItemPF} item
 * @param {object} context - CRUD context
 * @returns {Promise<void>}
 */
export async function refresh(item, context = {}) {
  const { _seen = new Set(), _depth = 1 } = context;
  if (_depth > 5) return;
  const uuid = item.uuid;
  if (_seen.has(uuid)) return;
  _seen.add(uuid);

  // Update and refresh origin container when moving between containers
  if (context?.pf1?.action === "swapContainer") {
    const origin = item.collection.get(context.pf1.origin);
    if (origin) {
      if (!origin.actor) origin.reset();
      origin.render();
    }
  }

  // Refresh prior container
  // This likely behaves badly with mass updates
  if (context.pf1?.priorContainer) {
    const prior = item.collection.get(context.pf1.priorContainer);
    if (prior) await refresh(prior, { _seen, pf1: { deepRefresh: true }, _depth: _depth + 1 });
  }

  // Removed from container
  if (!item.inContainer) {
    if (item.collection === game.items) {
      // Re-render items directory as otherwise it will not show the item
      game.items.render();
    }
    return;
  }

  const container = await item.getContainer();
  if (!container) return;

  // Reset target container
  if (!container.actor) container.reset();
  container.render();

  // Refresh deeply
  return refresh(container, { _seen, pf1: { deepRefresh: true }, _depth: _depth + 1 });
}

/**
 * Refresh entire container tree
 *
 * @bug - Does not work for items in compendiums.
 *
 * @internal
 * @param {pf1.documents.ItemPF} item
 * @param {Set} _visited - Internal use only.
 */
export function refreshTree(item, _visited = new Set()) {
  const itemId = item.id;

  if (_visited.has(itemId)) return; // Shouldn't happen, but guard against it anyway. Prevents infinite loops
  _visited.add(itemId);

  const children = item.collection.filter((i) => _inContainer(i, itemId));

  // Reset children before resetting self
  for (const item of children) {
    refreshTree(item, _visited);
  }

  item.reset();
}

/**
 * Check if provided item is in specific container
 *
 * @param {pf1.documents.ItemPF} child
 * @param {pf1.documents.ItemPF | string} container
 * @returns {boolean}
 */
function _inContainer(child, container) {
  if (container instanceof Item) container = container.id;
  return getContainerId(child) === container;
}

function getContainerId(entry) {
  return entry.flags?.["pf1-next"]?.container ?? entry.flags?.pf1?.container;
}

/**
 * Swap container within same collection
 *
 * @example Move to different container
 * ```js
 * pf1.utils.container.swap(item, parent);
 * ```
 * @example Take item out
 * ```js
 * pf1.utils.container.swap(item, null);
 * ```
 * @param {pf1.documents.ItemPF} item - Item to move
 * @param {pf1.documents.ItemPF} [target] - Target container.
 * @param {object} [additionalData] - Optional extra update data
 * @returns {ReturnType<pf1.documents.ItemPF["update"]>} - Result of item.update()
 */
export async function swap(item, target, additionalData) {
  const context = { pf1: { action: "swapContainer" } };
  if (item.inContainer) context.pf1.origin = getContainerId(item);

  const updateData = {};

  if (target) {
    foundry.utils.setProperty(updateData, "flags.pf1-next.container", target.id);
    if (item.flags?.pf1?.container !== undefined) {
      foundry.utils.setProperty(updateData, "flags.pf1.container", _del);
    }
    updateData.folder = target.folder?.id;
  }
  else {
    foundry.utils.setProperty(updateData, "flags.pf1-next.container", _del);
    if (item.flags?.pf1?.container !== undefined) {
      foundry.utils.setProperty(updateData, "flags.pf1.container", _del);
    }
  }

  if (additionalData) foundry.utils.mergeObject(updateData, additionalData);

  return item.update(updateData, context);
}

/**
 * Test if item is one of the target's parents
 *
 * This assumes you already have verified they're in the same collection.
 *
 * @example
 * ```js
 * if (item.collection === target.collection) {
 *   const inside = await isParentContainer(item, target);
 *   if (inside) throw new Error("Bad nesting");
 * }
 * ```
 *
 * @experimental
 * @param {pf1.documents.ItemPF} item - Main item to be found in the other item
 * @param {pf1.documents.ItemPF} parent - Potential parent
 * @param {Set} _visited - Internal use only.
 * @returns {Promise<boolean>}
 */
export async function inContainer(item, parent, _visited = new Set()) {
  if (!parent) return false;
  if (item === parent) return true;

  const relId = parent.id;
  if (_visited.has(relId)) throw new Error(`Circular containment detected with ID ${relId}`);
  _visited.add(relId);

  const container = await parent.getContainer();
  if (container) return inContainer(item, container, _visited);

  return false;
}

/**
 * Duplicate container and its contents
 *
 * @todo Generalize
 *
 * @internal
 * @param {pf1.documents.ItemPF<pf1.models.item.ContainerModel>} container
 * @returns {pf1.documents.ItemPF<pf1.models.item.ContainerModel>} - Duplicated item
 */
export async function duplicate(container) {
  const t0 = performance.now();

  const collection = container.collection;
  const tree = getTreeSync(container);

  const itemCount = tree.flat.length;
  console.debug("PF1 | Duplicating", container.uuid, "with", itemCount, "contained item(s)");

  const newItems = [];

  // Duplicate all item data and do some processing
  async function handleLeaf(old, parentId) {
    const e = { ...old, children: [], entry: null };

    if (old.entry instanceof Item) { /* NOP */ }
    else old.entry = await fromUuid(old.entry.uuid);

    e.entry = old.entry.clone({}, { save: false, addSource: true }).toObject();

    e.entry.folder = container._source.folder; // Force same folder

    // Regenerate ID
    const itemId = pf1.utils.internal.getUniqueId(collection);
    e.id = e.entry._id = itemId;
    e.parentId = parentId;
    if (parentId) {
      foundry.utils.setProperty(e.entry, "flags.pf1-next.container", parentId);
      foundry.utils.deleteProperty(e.entry, "flags.pf1.container");
    }

    delete e.entry.system?.links?.children;
    delete e.entry.system?.links?.charges;

    newItems.push(e.entry);

    e.children = await Promise.all(old.children.map((ce) => handleLeaf(ce, itemId)));

    return e;
  }

  const newTree = await handleLeaf(tree);

  const t1 = performance.now();
  const td = t1 - t0;
  if (td > 500) console.debug("PF1 | Information collected from", itemCount, "child item(s) for container duplication in", Math.floor(td), "ms");

  const operation = {
    action: "create",
    documentName: "Item",
    data: newItems,
    parent: container.parent,
    pack: container.pack,
    keepId: true,
  };

  const newContainer = operation.data[0];

  // Rename new container
  const unIdName = foundry.utils.getProperty(container._source, "system.unidentified.name");
  if (container.system.identified || !unIdName) {
    newContainer.name = _loc("DOCUMENT.CopyOf", { name: container.name });
  }
  else {
    foundry.utils.setProperty(newContainer, "system.unidentified.name", _loc("DOCUMENT.CopyOf", { name: unIdName }));
  }

  // Push new container after the old
  newContainer.sort = container.sort + 1_000;

  // Commit
  const [docs] = await foundry.documents.modifyBatch([operation]);

  const t2 = performance.now();
  console.debug("PF1 | Duplicated", container.uuid, "in", Math.floor(t2 - t0), "ms");

  return docs;
}

/**
 * Mark parent container in item data
 *
 * @param {object} itemData
 * @param {pf1.documents.ItemPF} parent
 */
export function markParent(itemData, parent) {
  if (foundry.utils.getType(itemData) !== "Object")
    throw new Error("Item data must be plain data");

  foundry.utils.setProperty(itemData, "flags.pf1-next.container", parent.id);
  foundry.utils.deleteProperty(itemData, "flags.pf1.container");
}
