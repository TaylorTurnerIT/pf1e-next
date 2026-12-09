/**
 * Add class associations on level change.
 *
 * Called from ItemBasePF._onXOperation functions.
 *
 * @see pf1.documents.ItemPF._onCreateOperation
 * @see pf1.documents.ItemPF._onUpdateOperation
 * @see pf1.documents.ItemPF._onDeleteOperation
 *
 * @param {pf1.models.item.abstract.BaseItemModel} model - Item system data from where to get the supplements.
 * @param {pf1.documents.ActorPF} actor - Actor document to which add the items.
 * @param {number} [curLevel=0] Current level, before the change.
 * @param {number} [newLevel=0] New level, after the change.
 * @param {object} [options] - Additional options
 * @param {string} [options.associatedClass] - Value for `system.class` on the items to add if needed.
 */
export async function addItems(model, actor, curLevel = 0, newLevel = 0, { associatedClass } = {}) {
  const associations = model.links?.supplements ?? [];
  const newAssociations = associations.filter((link) => link.level > curLevel && link.level <= newLevel);

  const sources = new Map();

  const newItems = [];
  for (const link of newAssociations) {
    /** @type {pf1.documents.ItemPF | undefined} */
    const sourceItem = await fromUuid(link.uuid);
    if (!sourceItem) {
      const msg = `Could not find class association: ${link.uuid}`;
      console.warn(link.uuid, msg, this);
      ui.notifications?.warn(msg, { console: false });
      continue;
    }

    sources.set(sourceItem.uuid, link);

    // Apply Foundry's transformations for importing (automatically calls .toObject())
    // This adds _stats.compendiumSource, removes extraneous permissions, resets sorting, etc.
    const itemData = sourceItem.inCompendium
      ? game.items.fromCompendium(sourceItem, { clearFolder: true })
      : sourceItem.clone({ folder: null }, { addSource: true }).toObject();

    // Set associated class
    if (associatedClass) itemData.system.class = associatedClass;

    newItems.push({ data: itemData, link });
  }

  if (newItems.length) {
    const itemsCreationData = newItems.sort((a, b) => a.link.level - b.link.level).map((o) => o.data);
    // Put new items at end of their types
    const _typeSorting = {};
    for (const item of itemsCreationData) {
      _typeSorting[item.type] ??= actor.itemTypes[item.type].sort((a, b) => b.sort - a.sort)[0]?.sort ?? 0;
      _typeSorting[item.type] += CONST.SORT_INTEGER_DENSITY;
      item.sort = _typeSorting[item.type];
    }
    const items = await actor.createEmbeddedDocuments("Item", itemsCreationData);

    /**
     * Storage of class associations as flags for later removal.
     *
     * @see pf1.models.item.utils.level.deleteItems
     * @type {Record<string, number>}
     */
    const classAssociations = {};
    // TODO (#2877): check whether we want to maintain `classAssociations` name or change it to `supplements`
    const updateData = { flags: { "pf1-next": { links: { classAssociations } } } };
    for (const item of items) {
      const link = sources.get(item._stats?.compendiumSource);

      // Set class association flags
      classAssociations[item.id] = link?.level ?? 1;
    }

    await model.parent.update(updateData, { render: false });
  }
}

/**
 * Delete class associations on level change.
 *
 * Called from ItemBasePF._onXOperation functions.
 *
 * @see pf1.documents.ItemPF._onCreateOperation
 * @see pf1.documents.ItemPF._onUpdateOperation
 * @see pf1.documents.ItemPF._onDeleteOperation
 *
 * @param {pf1.models.item.abstract.BaseItemModel} model - Item system data from where to get the supplements.
 * @param {pf1.documents.ActorPF} actor - Actor document to which add the items.
 * @param {number} [newLevel=0] New level, after the change.
 * @param {object} [options] - Additional options
 * @param {"delete" | "update" | "create"} [options.event] - Relevant event.
 */
export async function removeItems(model, actor, newLevel = 0, { event } = {}) {
  // TODO (#2877): check whether we want to maintain `classAssociations` name or change it to `supplements`
  /**
   * Class associations added as flags to this item on previous additions.
   *
   * @see pf1.models.item.utils.level.addItems
   * @type {Record<string, number>}
   */
  const associations = foundry.utils.deepClone(model.parent.getFlag("pf1-next", "links.classAssociations") || {});

  /** @type {Array<string>} */
  const itemIds = [];
  for (const [id, level] of Object.entries(associations)) {
    const item = actor.items.get(id);
    if (!item) {
      delete associations[id];
      continue;
    }

    if (level > newLevel) {
      itemIds.push(item.id);
      delete associations[id];
    }
  }

  if (event !== "delete") await model.parent.setFlag("pf1-next", "links.classAssociations", associations);

  await Item.implementation.deleteDocuments(itemIds, { parent: actor });
}
