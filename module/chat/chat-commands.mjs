/**
 * Handle custom chat commands
 *
 * @param {string} command - Command
 * @param {string} message - Message
 * @param {string} comment - Comment
 * @param {object} options - Additional options
 */
export async function command(command, message, comment, options) {
  command = command.toLowerCase();

  console.debug("PF1 | Chat Command:", { command, formula: message, comment });

  let { speaker, rollData } = options;

  speaker = speaker ?? ChatMessage.implementation.getSpeaker();
  const actor = ChatMessage.implementation.getSpeakerActor(speaker);
  const token = actor?.token;

  try {
    switch (command) {
      case "d":
      case "damage":
      case "h":
      case "heal": {
        rollData ??= actor?.getRollData() ?? {};
        const roll = await new Roll(message, rollData).evaluate();

        const isHealing = /^H/i.test(command);
        const content = await foundry.applications.handlebars.renderTemplate(
          "systems/pf1/templates/chat/simple-damage.hbs",
          {
            actor,
            token,
            isHealing,
            css: isHealing ? "heal" : "damage",
            value: {
              total: roll.total * (isHealing ? -1 : 1),
              half: Math.floor(roll.total / 2) * (isHealing ? -1 : 1),
            },
            roll,
            total: roll.total,
            details: await roll.getTooltip(),
            hasDetails: roll.terms.length > 1 || !roll.isDeterministic,
          }
        );

        const chatOptions = {
          // TODO: Apply custom message type
          rolls: [roll],
          flavor: comment,
          sound: CONFIG.sounds.dice,
          speaker,
          rollMode: game.settings.get("core", "rollMode"),
          content,
          system: {
            subject: { health: isHealing ? "healing" : "damage" },
          },
        };

        ChatMessage.implementation.create(chatOptions);
      }
    }
  } catch (err) {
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
 * @returns {boolean|void} - False if processing is to stop. Nothing otherwise.
 */
function handleChatInput(app, msg, options) {
  const re = /^\/(?<command>h|heal|d|damage)\s+(?<formula>.*?)(\s*#\s*(?<comment>.*))?$/i.exec(msg);
  if (!re) return;

  const { command, formula, comment } = re.groups;

  pf1.chat.command(command, formula, comment, options);

  return false;
}

Hooks.on("chatMessage", handleChatInput);
