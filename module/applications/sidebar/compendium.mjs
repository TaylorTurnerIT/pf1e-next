/**
 * Compendium Application
 *
 * Replacement for `game.packs.get(...).applicationClass`
 *
 * @bug Can not prevent folder auto-expansion meaningfully on search finding hidden content.
 */
export class CompendiumPF extends foundry.applications.sidebar.apps.Compendium {
  async _preparePartContext(partId, context, options) {
    if (partId === "directory" && options.isFirstRender) {
      await this.collection.getIndex({ fields: ["flags.pf1.container"] });
    }

    context = await super._preparePartContext(partId, context, options);

    if (partId === "directory") {
      this._filterVisibleContent(context.tree);
    }

    return context;
  }

  /**
   * Determine item visibility
   *
   * @experimental
   * @protected
   * @hidden
   * @param {TreeLeaf} leaf
   */
  _filterVisibleContent(leaf) {
    if (leaf.visible === false) return;

    for (const child of leaf.children) {
      this._filterVisibleContent(child);
    }

    leaf.entries = leaf.entries.filter(this._isEntryVisible.bind(this));
  }

  /**
   * Determine Entry Visibility
   *
   * @protected
   * @hidden
   * @param {IndexEntry} entry
   * @returns {boolean}
   */
  _isEntryVisible(entry) {
    return !pf1.documents.item.ItemPF.getContainer(entry, this.collection);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {pf1.documents.item.ItemPF} entry - Source item
   * @param {object} [updates] - Additional updates
   * @returns {pf1.documents.item.ItemPF} - Created primary document
   */
  async _createDroppedEntry(entry, updates) {
    if (this.collection.documentName === "Item" && entry.type === "container") {
      return this._createDroppedContainer(entry, updates);
    } else {
      return super._createDroppedEntry(entry, updates);
    }
  }

  /**
   * Handle Container drop
   *
   * @internal
   * @param {pf1.documents.item.ItemPF<pf1.models.item.ContainerModel>} item
   * @param {object} extraUpdateData - Additional update data
   * @returns {pf1.documents.item.ItemPF<pf1.models.item.ContainerModel>}
   */
  async _createDroppedContainer(item, extraUpdateData) {
    const itemUpdates = await pf1.applications.utils.getContainerDropData(item, this.collection);
    if (extraUpdateData) {
      for (const itemUpdate of itemUpdates) {
        foundry.utils.mergeObject(itemUpdate, extraUpdateData);
      }
    }

    // BUG: This ignores Foundry's normal handling for replacing items
    const context = { keepId: true, pack: this.collection.metadata.id };
    const items = await Item.createDocuments(itemUpdates, context);
    return items[0];
  }
}
