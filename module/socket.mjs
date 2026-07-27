Hooks.once("init", function initializeSocket() {
  game.socket.on("system.pf1", runSocketFunction);
});

/**
 * Handle socket message
 *
 * @param {object} msg - Message data
 * @param {string} senderId - User ID
 */
async function runSocketFunction(msg, senderId) {
  const isFirstGM = game.user.isActiveGM;
  const sender = game.users.get(senderId);
  try {
    switch (msg.eventType) {
      case "currencyTransfer": {
        if (!isFirstGM) return;
        // TODO: Query user if they actually want it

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
        // TODO: Query user if they actually want it

        const sourceItem = await fromUuid(msg.uuid);
        const targetActor = await fromUuid(msg.target);

        const updates = await pf1.utils.container.getImportData(sourceItem, targetActor.items);

        const created = await Item.implementation.createDocuments(updates, {
          parent: targetActor,
          keepId: true,
          pf1: { action: "importContainer", origin: sourceItem.uuid },
        });

        if (created?.length) {
          await sourceItem.delete();
        }
        break;
      }
      case "refreshActorSheets":
        if (sender.hasPermission(CONST.USER_PERMISSIONS.SETTINGS_MODIFY)) {
          pf1.utils.refreshActors({ renderOnly: true });
        }
        break;
    }
  }
  catch (err) {
    console.log("PF1 | Socket Error:", err);
  }
}
