/**
 * Extension of core Item Directory
 */
export class ItemDirectoryPF extends CONFIG.ui.items {
  /** @override */
  _onDrop(event) {
    const data = CONFIG.ux.TextEditor.getDragEventData(event);
    if (!data.type) return;

    if (data.type !== pf1.const.dragTypes.currency) return super._onDrop(event);

    return this._onCurrencyDrop(event, data);
  }

  _onCurrencyDrop(event, data) {
    const target = event.target.closest(".item[data-entry-id]");
    const itemId = target.dataset.entryId;
    const item = game.items.get(itemId);
    if (!item) return;

    pf1.applications.CurrencyTransfer._onDirectoryDrop(event, data, item);
  }
}
