/**
 * /damage & /heal command handler
 *
 * @param {"damage"} cmdId
 * @param {RegExpMatchArray} match - Command regexp match
 * @param {object} msgData - Chat message data
 * @param {object} createOptions - Chat message create options
 */
async function handleDamage(cmdId, match, msgData, createOptions) {
  const actor = ChatMessage.getSpeakerActor(msgData.speaker) || game.user.character;
  const rollData = actor?.getRollData();

  const { command, formula, comment } = match.groups;

  const roll = await new pf1.dice.DamageRoll(formula, rollData).evaluate();

  const isHealing = command.startsWith("h");
  roll.options.healing = isHealing;

  Object.assign(msgData, {
    type: "damage",
    rolls: [roll],
    flavor: comment,
    sound: CONFIG.sounds.dice,
    system: {
      healing: isHealing,
    },
  });

  // Add message mode, and make sure it's not "ic"
  let messageMode = game.settings.get("core", "messageMode");
  if (messageMode === pf1.const.messageMode.ic)
    messageMode = pf1.const.messageMode.public;

  createOptions.messageMode = messageMode;
}

/** @type {Record<string, ChatCommand>} */
const CHAT_COMMANDS = {
  damage: {
    rgx: /^\/(?<command>h|heal|d|damage)\s+(?<formula>.*?)(\s*#\s*(?<comment>.*))?$/i,
    fn: handleDamage,
    isRoll: true,
  },
};

Hooks.once("init", function registerChatCommands() {
  // FIXME: Do this instead in the ChatLog extension?
  Object.assign(CONFIG.ui.chat.CHAT_COMMANDS, CHAT_COMMANDS);
});
