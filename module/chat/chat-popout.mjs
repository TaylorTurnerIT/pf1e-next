/**
 * Extends `CONFIG.ChatMessage.popoutClass`
 *
 * @hideconstructor
 */
export class ChatPopoutPF1 extends CONFIG.ChatMessage.popoutClass {
  /**
   * @override
   * @hidden
   */
  _onClickAction(event, target) {
    super._onClickAction(event, target);

    // Ignore right clicks
    if (event.button !== 0) return;

    return pf1.chat.Actions.map[target.dataset.action]?.(event, target, this);
  }
}
