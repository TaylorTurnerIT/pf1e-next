export function initializeSocket() {
  game.socket.on("system.pf1", runSocketFunction);
}

/**
 * Handle socket message
 *
 * @param {object} msg - Message data
 * @param {string} senderId - User ID
 */
async function runSocketFunction(msg, senderId) {
  const isFirstGM = game.users.activeGM?.isSelf;
  const sender = game.users.get(senderId);
  try {
    switch (msg.eventType) {
      case "currencyTransfer": {
        if (!isFirstGM) return;
        let source = await fromUuid(msg.data.sourceActor);
        let dest = await fromUuid(msg.data.destActor);

        if (msg.data.sourceContainer) source = source.items.get(msg.data.sourceContainer);
        if (msg.data.destContainer) dest = dest.items.get(msg.data.destContainer);
        const amount = msg.data.amount;

        pf1.applications.CurrencyTransfer.transfer(source, dest, amount, msg.data.sourceAlt, msg.data.destAlt, false);
        break;
      }
      case "giveItem": {
        if (!isFirstGM) return;
        const item = await fromUuid(msg.item);
        const sourceActor = item.actor;
        if (!sourceActor.testUserPermission(sender, "OWNER")) return;
        const targetActor = await fromUuid(msg.targetActor);
        const itemData = item.toObject();
        const newItem = await Item.implementation.create(itemData, { parent: targetActor });
        if (newItem) {
          await sourceActor.deleteEmbeddedDocuments("Item", [item.id]);
        }
        break;
      }
      case "refreshActorSheets":
        if (sender.hasPermission(CONST.USER_PERMISSIONS.SETTINGS_MODIFY)) {
          pf1.utils.refreshActors({ renderOnly: true });
        }
        break;
    }
  } catch (err) {
    console.log("PF1 | Socket Error:", err);
  }
}
