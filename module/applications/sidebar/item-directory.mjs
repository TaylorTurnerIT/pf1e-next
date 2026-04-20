/**
 * Extension of core Item Directory
 *
 * Adds support for dropping currency onto an item and respecting unidentified name.
 *
 * Extends `CONFIG.ui.items`
 */
export class ItemDirectoryPF extends foundry.applications.sidebar.tabs.ItemDirectory {
  /** @hidden */
  static DEFAULT_OPTIONS = {
    renderUpdateKeys: ["system.unidentified.name", "system.identified", "flags.pf1.container"],
  };

  /**
   * @override
   * @hidden
   */
  async _onDrop(event) {
    const data = CONFIG.ux.TextEditor.getDragEventData(event);
    if (!data.type) return;

    switch (data.type) {
      case "Item": {
        // Handle containers from elsewhere
        const item = await Item.implementation.fromDropData(data);
        if (item.collection !== this.collection && item.type === "container") {
          return this._onContainerDrop(event, item);
        }
        break;
      }
      case pf1.const.dragTypes.currency:
        return this._onCurrencyDrop(event, data);
    }

    return super._onDrop(event);
  }

  /**
   * Handle container drop
   *
   * @internal
   * @category Containers
   * @param {Event} event
   * @param {object} data
   */
  async _onContainerDrop(event, data) {
    const target = event.target.closest(".directory-item") ?? null;

    // Find folder and determine nice sort order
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

    const item = await Item.implementation.fromDropData(data);

    const updates = await pf1.applications.utils.getContainerDropData(item, this.collection);

    // Apply sort and folder to imported documents
    for (const itemData of updates) {
      itemData.folder = folder;
      itemData.sort = sort;
    }

    await Item.createDocuments(updates, { keepId: true, pf1: { action: "importContainer", origin: item.uuid } });
  }

  /**
   * @internal
   * @hidden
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
}
