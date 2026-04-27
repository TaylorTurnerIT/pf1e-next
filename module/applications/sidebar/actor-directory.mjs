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
   */
  _onDrop(event) {
    const data = CONFIG.ux.TextEditor.getDragEventData(event);
    if (!data.type) return;

    switch (data.type) {
      case pf1.const.dragTypes.currency:
        return this._onCurrencyDrop(event, data);
    }

    return super._onDrop(event);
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
