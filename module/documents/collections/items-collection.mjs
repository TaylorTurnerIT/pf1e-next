/**
 * Items collection
 *
 * Handles container contents.
 *
 * Extension for `CONFIG.Item.collection`
 *
 * @hideconstructor
 */
export class ItemsPF extends foundry.documents.collections.Items {
  /**
   * @override
   * @hidden
   */
  _getVisibleTreeContents() {
    /** @type {pf1.documents.ItemPF[]} */
    const contents = super._getVisibleTreeContents();

    // Hide items in containers
    return contents.filter((i) => !i.container);
  }

  /**
   * Override to support importing containers with contents
   *
   * Called by importFromCompendium()
   *
   * @override
   * @hidden
   *
   * Synced with v14.366
   */
  async importDocument(document, options) {
    const tree = pf1.utils.container.getTreeSync(document);
    if (tree.children.length === 0) return super.importDocument(document, options);

    // Handling for importing container contents
    const oldItem = this.get(document.id);

    if (options.keepId && oldItem) {
      console.debug(`PF1 | Keep ID disabled for importing "${document.name}" due to ID conflict`);
      // Foundry default behaviour is to provide replace/copy dialog in case of conflict
      options.keepId = false;
    }

    // BUG: Core replace/copy dialog does not exist with this. But replace functionality is undesirable.

    const updates = await pf1.utils.container.getImportData(document, this, options);

    // TODO: Support _prepareImportDocument()?

    const documents = await Item.createDocuments(updates, { keepId: true, pf1: { action: "importContainer", origin: document.uuid } });

    return documents[0];
  }
}
