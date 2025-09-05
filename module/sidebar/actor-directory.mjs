/**
 * Extension of core Actor Directory
 */
export class ActorDirectoryPF extends CONFIG.ui.actors {
  /** @override */
  _onDrop(event) {
    const data = CONFIG.ux.TextEditor.getDragEventData(event);
    if (!data.type) return;

    if (data.type !== pf1.const.dragTypes.currency) return super._onDrop(event);

    return this._onCurrencyDrop(event, data);
  }

  _onCurrencyDrop(event, data) {
    const target = event.target.closest(".actor[data-entry-id]");
    const actorId = target.dataset.entryId;
    const actor = game.actors.get(actorId);
    if (!actor) return;

    pf1.applications.CurrencyTransfer._onDirectoryDrop(event, data, actor);
  }
}
