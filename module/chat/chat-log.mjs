/**
 * @param {HTMLElement} html
 * @returns {pf1.documents.ChatMessagePF}
 */
function getMessage(html) {
  return game.messages.get(html.dataset.messageId);
}

function isOwnedSpellCard(msg) {
  const item = msg.itemSource;
  return item && item.type === "spell" && item.isOwner && !!item.actor;
};

/**
 * Extends `CONFIG.ui.chat`
 *
 * @hideconstructor
 */
export class ChatLogPF1 extends CONFIG.ui.chat {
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

  /**
   * @override
   * @hidden
   */
  _getEntryContextOptions() {
    const entries = super._getEntryContextOptions();

    entries.unshift(
      {
        label: "PF1.Chat.FocusReference",
        id: "pf1-focus-reference", // made up ID field so modules can recognize this
        icon: '<i class="fa-solid fa-magnifying-glass context-icon pf1 focus-reference"></i>',
        visible: (html) => fromUuidSync(getMessage(html)?.system.reference) instanceof ChatMessage,
        onClick: (event, html) => {
          /** @type {ChatMessage | null} */
          const msg = fromUuidSync(getMessage(html)?.system?.reference);
          if (!msg?.id) return;
          /** @type {HTMLElement | null} */
          const log = html.closest(".chat-message[data-message-id]")?.parentElement;
          const targetEl = log?.querySelector?.(`.chat-message[data-message-id='${CSS.escape(msg.id)}']`);
          targetEl?.scrollIntoView?.({ block: "start" });
        },
      },
      {
        label: "PF1.Concentration.Check.Label",
        id: "pf1-roll-concentration",
        icon: '<i class="fa-solid fa-brain context-icon pf1 concentration"></i>',
        visible: (html) => isOwnedSpellCard(getMessage(html)),
        onClick: (event, html) => {
          const msg = getMessage(html);
          /** @type {pf1.documents.ItemPF<pf1.models.item.SpellModel>} */
          const item = msg.itemSource;
          const profile = item.system.getProfile();
          profile.system.rollConcentration({ messageId: msg.id, reference: msg.uuid, event });
        },
      },
      {
        label: "PF1.CasterLevel.Check",
        id: "pf1-roll-caster-level",
        icon: '<i class="fa-solid fa-wand-magic-sparkles context-icon pf1 caster-level"></i>',
        visible: (html) => isOwnedSpellCard(getMessage(html)),
        onClick: (event, html) => {
          const msg = getMessage(html);
          /** @type {pf1.documents.ItemPF<pf1.models.item.SpellModel>} */
          const item = msg.itemSource;
          const profile = item.system.getProfile();
          profile.system.rollCasterLevel({ messageId: msg.id, reference: msg.uuid });
        },
      },
      // TODO: Roll ASF option
    );

    return entries;
  }
}
