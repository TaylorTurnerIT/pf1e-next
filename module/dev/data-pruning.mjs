/**
 * Automatic Data Pruning
 */

if (import.meta.hot) {
  /**
   * HACK: Forced pruning of items in system packs
   */
  Hooks.on("updateItem", (item, changes, context, userId) => {
    if (game.user.id !== userId) return;
    if (!changes.system) return;

    // Avoid update loops
    if (context.diff === false || context.recursive === false) return;
    if (changes.system instanceof foundry.data.operators.ForcedReplacement) return;
    if (context.pf1?.action === "migration") return;

    pruneDocument(item, context);
  });

  /**
   * HACK: Forced pruning of items in system packs on create
   * To primarily handle moved items.
   */
  Hooks.on("createItem", (item, context, userId) => {
    if (game.user.id !== userId) return;

    pruneDocument(item, context);
  });

  async function pruneDocument(doc, context) {
    if (context.pf1?.action) return; // Any distinct system actions should not trigger pruning

    if (!(doc.type in game.system.documentTypes.Item)) return;

    const pack = game.packs.get(doc.pack);
    if (pack?.metadata.packageType !== "system") return;

    const model = CONFIG[doc.documentName].dataModels[doc.type];
    if (typeof model.pruneData !== "function") return;

    console.debug("PF1 | Pruning %s", doc.name);
    const replacementData = doc.system.toObject();
    model.pruneData(replacementData);

    await doc.update({ system: _replace(replacementData) }, { pf1: { action: "prune" } });

    console.debug("PF1 | Done pruning %s", doc.name);
  }
}
