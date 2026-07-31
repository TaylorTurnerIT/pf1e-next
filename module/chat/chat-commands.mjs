/**
 * Handle custom chat commands
 *
 * @param {string} command - Command
 * @param {string} message - Message
 * @param {string} comment - Comment
 * @param {object} options - Additional options
 */
export async function command(command, message, comment, options) {
  command = command.normalize("NFD").toLowerCase();

  console.debug("PF1 | Chat Command:", { command, formula: message, comment });

  let { speaker, rollData } = options;

  speaker = speaker ?? ChatMessage.getSpeaker();
  const actor = ChatMessage.getSpeakerActor(speaker);
  const token = actor?.token;

  try {
    switch (command) {
      case "d":
      case "damage":
      case "h":
      case "heal": {
        rollData ??= actor?.getRollData() ?? {};
        const roll = await new pf1.dice.DamageRoll(message, rollData).evaluate();

        const isHealing = command.startsWith("h");
        roll.options.healing = isHealing;

        const messageData = {
          type: "damage",
          rolls: [roll],
          flavor: comment,
          sound: CONFIG.sounds.dice,
          speaker,
          system: {
            healing: isHealing,
          },
        };

        let msgMode = game.settings.get("core", "messageMode");

        // Prevent IC message mode
        if (msgMode === pf1.const.messageMode.ic)
          msgMode = pf1.const.messageMode.public;

        ChatMessage.applyMode(messageData, msgMode);
        ChatMessage.create(messageData);
      }
    }
  }
  catch (err) {
    ui.notifications.error("PF1.Error.CommandParse", { localize: true, console: false });
    console.error("Error handling chat command:", { command, formula: message, comment }, "\n", err);
  }
}

/**
 * `chatMessage` hook event handler.
 *
 * @param {ChatLog} app - Chat log
 * @param {string} msg - Chat message
 * @param {object} options - Options
 * @returns {boolean | void} - False if processing is to stop. Nothing otherwise.
 */
function handleChatInput(app, msg, options) {
  const re = /^\/(?<command>h|heal|d|damage)\s+(?<formula>.*?)(\s*#\s*(?<comment>.*))?$/i.exec(msg);
  if (!re) return;

  const { command, formula, comment } = re.groups;

  pf1.chat.command(command, formula, comment, options);

  return false;
}

Hooks.on("chatMessage", handleChatInput);
