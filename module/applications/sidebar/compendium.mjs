/**
 * Compendium Application
 *
 * Replacement for `game.packs.get(...).applicationClass`
 *
 * @bug Can not prevent folder auto-expansion meaningfully on search finding hidden content.
 */
export class CompendiumPF extends foundry.applications.sidebar.apps.Compendium {
  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, options) {
    if (partId === "directory" && options.isFirstRender) {
      await this.collection.getIndex({ fields: ["flags.pf1-next.container", "flags.pf1.container"] });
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
   * @hidden
   * @protected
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
   * @hidden
   * @protected
   * @param {IndexEntry} entry
   * @returns {boolean}
   */
  _isEntryVisible(entry) {
    return !pf1.documents.ItemPF.getContainer(entry, this.collection);
  }

  /**
   * @override
   * @hidden
   * @param {HTMLElement} target
   * @param {object} data - Drag data
   * @returns {Promise<void>}
   */
  async _handleDroppedEntry(target, data) {
    /** @type {pf1.documents.ItemPF} */
    const item = await this.documentClass.fromDropData(data);
    const sameSource = item.collection === this.collection;

    if (sameSource && item.inContainer) {
      // Create new item when dragging from container
      console.debug('PF1 | Importing contained item "%s" [%s]', item.name, item.id);
      return this._onImportContainer(item, target);
    }
    else if (item.type === "container") {
      console.debug('PF1 | Importing container "%s" [%s]', item.name, item.id);
      // Always import as container when actual container
      return this._onImportContainer(item, target);
    }

    return super._handleDroppedEntry(target, data);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {pf1.documents.ItemPF} entry - Source item
   * @param {object} [updates] - Additional updates
   * @returns {pf1.documents.ItemPF} - Created primary document
   */
  async _createDroppedEntry(entry, updates = {}) {
    const isItemPack = this.collection.documentName === "Item";
    if (isItemPack) {
      foundry.utils.setProperty(updates, "flags.pf1-next.container", _del);
      if (entry.flags?.pf1?.container !== undefined) {
        foundry.utils.setProperty(updates, "flags.pf1.container", _del);
      }
    }

    if (isItemPack && entry.type === "container") {
      return this._createDroppedContainer(entry, updates);
    }
    else {
      return super._createDroppedEntry(entry, updates);
    }
  }

  /**
   * Handle Container drop
   *
   * @hidden
   * @internal
   * @param {pf1.documents.ItemPF<pf1.models.item.ContainerModel>} item
   * @param {HTMLElement} target
   * @returns {pf1.documents.ItemPF<pf1.models.item.ContainerModel>}
   */
  async _onImportContainer(item, target) {
    const updates = await pf1.utils.container.getImportData(item, this.collection);

    // Apply sort and folder to imported documents
    const { folder, sort } = await this._getRelativeEntryData(target);
    for (const itemData of updates) {
      itemData.folder = folder;
      itemData.sort = sort;
    }

    // BUG: This ignores Foundry's normal handling for replacing items
    const context = {
      keepId: true,
      pack: this.collection.metadata.id,
      pf1: { action: "importContainer", origin: item.uuid },
    };

    const items = await Item.createDocuments(updates, context);
    return items[0];
  }

  /**
   * Find relative folder to event
   *
   * Partial copy of _handleDroppedEntry() from core.
   *
   * @hidden
   * @internal
   * @param {HTMLElement} target
   * @returns {{folder:string, sort:number}}
   */
  async _getRelativeEntryData(target) {
    const closestFolder = target?.closest(".directory-item.folder");

    let folder = await foundry.utils.fromUuid(closestFolder?.dataset.uuid);

    let sort;
    const relativeEntryId = target?.dataset.entryId;
    if (relativeEntryId) {
      const relative = this.collection.get(relativeEntryId);
      if (relative) {
        folder = relative?.folder;
        sort = relative.sort + CONST.SORT_INTEGER_DENSITY;
      }
    }
    if (folder instanceof Folder) folder = folder.id;

    return { folder, sort };
  }
}
