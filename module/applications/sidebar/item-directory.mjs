/**
 * Extension of core Item Directory
 *
 * Adds support for dropping currency onto an item and respecting unidentified name.
 *
 * Extends `CONFIG.ui.items`
 */
export class ItemDirectoryPF extends foundry.applications.sidebar.tabs.ItemDirectory {
  _getEntryContextOptions() {
    const options = super._getEntryContextOptions();

    const dupeEntry = options.find((e) => e.label === "SIDEBAR.Duplicate");
    if (dupeEntry) {
      dupeEntry.onClick = this.constructor._onDuplicateItem.bind(this);
    }
    else {
      console.error("PF1 | Could not find duplicate item entry for item directory context options");
    }

    return options;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    renderUpdateKeys: ["system.unidentified.name", "system.identified", "flags.pf1-next.container", "flags.pf1.container"],
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onDrop(event) {
    const dropData = CONFIG.ux.TextEditor.getDragEventData(event);
    if (!dropData.type) return;

    // HACK: Do not call super
    // problems occur with event.dataTransfer.getData("text/plain") being called multiple times on Chrome
    // Synced with Foundry v14.368

    const target = event.target.closest(".directory-item") ?? null;
    switch (dropData.type) {
      case pf1.const.dragTypes.currency:
        return this._onCurrencyDrop(event, dropData);
      case "Folder":
        return this._handleDroppedFolder(target, dropData);
      case this.documentName:
        return this._handleDroppedEntry(target, dropData);
    }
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
      return this._onImportContainer(target, item);
    }
    else if (!sameSource && item.type === "container") {
      console.debug('PF1 | Importing container "%s" [%s]', item.name, item.id);
      // Always import as container when actual container
      return this._onImportContainer(target, item);
    }

    return super._handleDroppedEntry(target, data);
  }

  /**
   * @override
   * @hidden
   * @param {pf1.documents.ItemPF} entry
   * @param {object} updates
   */
  _createDroppedEntry(entry, updates = {}) {
    if (entry.inContainer) {
      foundry.utils.setProperty(updates, "flags.pf1-next.container", _del);
      if (entry.flags?.pf1?.container !== undefined) {
        foundry.utils.setProperty(updates, "flags.pf1.container", _del);
      }
    }
    return super._createDroppedEntry(entry, updates);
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

  /**
   * Handle container drop
   *
   * @internal
   * @category Containers
   * @param {HTMLElement} target
   * @param {object} item
   */
  async _onImportContainer(target, item) {
    const updates = await pf1.utils.container.getImportData(item, this.collection);

    // Apply sort and folder to imported documents
    const { folder, sort } = await this._getRelativeEntryData(target);
    for (const itemData of updates) {
      itemData.folder = folder;
      itemData.sort = sort;
    }

    await Item.createDocuments(updates, { keepId: true, pf1: { action: "importContainer", origin: item.uuid } });
  }

  /**
   * @hidden
   * @internal
   * @param {Event} event
   * @param {object} data
   */
  _onCurrencyDrop(event, data) {
    const target = event.target.closest(".item[data-entry-id]");
    const itemId = target.dataset.entryId;
    const item = game.items.get(itemId);
    if (!item) return;

    pf1.applications.CurrencyTransfer._onDirectoryDrop(event, data, item);
  }

  /**
   * @override
   * @hidden
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);

    this._refreshContainers();
  }

  /**
   * Ensure containers presented here are initialized correctly
   *
   * Called on first render.
   *
   * @hidden
   * @internal
   */
  _refreshContainers() {
    console.debug("PF1 | Refreshing items directory containers...");
    for (const item of this.collection) {
      // Skip items in containers since they will be refresh as part of the tree refresh
      if (item.inContainer) continue;

      pf1.utils.container.refreshTree(item);
    }
  }

  /**
   * @this {ItemDirectoryPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onDuplicateItem(event, target) {
    const original = this.collection.get(target.closest("[data-entry-id]").dataset.entryId);

    if (original.type === "container") {
      const docs = await pf1.utils.container.duplicate(original);
      return docs[0].sheet.render(true);
    }

    // Copy of Foundry's handling for non-containers
    return original.clone(this._prepareDuplicateData(original), { save: true, addSource: true,
      discardInvalidEmbedded: true });
  }
}
