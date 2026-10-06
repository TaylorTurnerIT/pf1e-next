/**
 * Extension of core Actor Directory
 *
 * Adds support for dropping currency onto an actor.
 *
 * Extends `CONFIG.ui.actors`
 */
export class ActorDirectoryPF extends CONFIG.ui.actors {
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
   * @hidden
   * @internal
   * @param {Event} event
   * @param {object} dropData
   * @returns {void}
   */
  _onCurrencyDrop(event, dropData) {
    const target = event.target.closest(".actor[data-entry-id]");
    const actorId = target.dataset.entryId;
    const actor = game.actors.get(actorId);
    if (!actor) return;

    return pf1.applications.CurrencyTransfer._onDirectoryDrop(event, dropData, actor);
  }
}
