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
    /** @type {pf1.documents.item.ItemPF[]} */
    const contents = super._getVisibleTreeContents();

    // Hide items in containers
    return contents.filter((i) => !i.container);
  }
}
