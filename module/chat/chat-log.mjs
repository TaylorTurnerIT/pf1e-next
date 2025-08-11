export class ChatLogPF1 extends CONFIG.ui.chat {
  /** @override */
  _onClickAction(event, target) {
    super._onClickAction(event, target);

    // Ignore right clicks
    if (event.button !== 0) return;

    return pf1.chat.Actions.map[target.dataset.action]?.(event, target, this);
  }
}
