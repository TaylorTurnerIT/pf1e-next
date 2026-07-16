/**
 * Development Version only functionality.
 */

console.debug(
  "[ %cPF1%c | %cDevelopment Environment%c ]",
  "color:orangered",
  "color:unset",
  "color:seagreen",
  "color:unset",
);

const actionBuiltIns = new Set(["tab", "close", "toggleControls"]);

Hooks.on("renderApplication", (app, html) => {
  if (html.find) html = html[0]; // jQuery

  if (!app.element[0]?.classList.contains("pf1")) return;

  const actions = app.ACTIONS;

  // Highlight data-action usage without associated action
  for (const actionEl of html.querySelectorAll("[data-action]")) {
    const { action } = actionEl.dataset;
    if (!actions[action] && !actionBuiltIns.has(action)) {
      actionEl.classList.add("pf1-dev", "invalid-action");
    }
  }
});

Hooks.on("renderApplicationV2", (app, html) => {
  if (!app.element.classList.contains("pf1")) return;

  const actions = app.options.actions;

  // Highlight data-action usage without associated action
  for (const actionEl of html.querySelectorAll("[data-action]")) {
    const { action } = actionEl.dataset;
    if (actionEl.closest("prose-mirror")) continue; // Ignore ProseMirror buttons
    if (!actions[action] && !actionBuiltIns.has(action)) {
      actionEl.classList.add("pf1-dev", "invalid-action");
    }
  }

  /*
  // BUG: Can not be warned on due to usage in XP bar and item hover behaviour
  for (const styledEl of html.querySelectorAll(".window-content [style]")) {
    if (styledEl.dataset.applicationPart) continue;

    styledEl.classList.add("pf1-dev", "unwanted-style-attribute");
  }
  */
});

/**
 * HACK: Forced pruning of items in system packs
 */
Hooks.on("updateItem", (item, changes, context, userId) => {
  if (game.user.id !== userId) return;
  if (context.diff === false || context.recursive === false) return;
  if (!changes.system) return;
  // Avoid update loops
  if (changes.system instanceof foundry.data.operators.ForcedReplacement) return;
  if (context.pf1?.action) return; // Any distinct system actions should not trigger pruning

  const pack = game.packs.get(item.pack);
  if (pack?.metadata.packageType !== "system") return;
  if (context.pf1?.action === "migration") return;

  pruneDocument(item);
});

/**
 * HACK: Forced pruning of items in system packs on create
 * To primarily handle moved items.
 */
Hooks.on("createItem", (item, context, userId) => {
  if (game.user.id !== userId) return;

  const pack = game.packs.get(item.pack);
  if (pack?.metadata.packageType !== "system") return;

  pruneDocument(item);
});

function pruneDocument(doc) {
  if (!(doc.type in game.system.documentTypes.Item)) return;

  console.debug("PF1 | Pruning %s", doc.name);

  const model = CONFIG[doc.documentName].dataModels[doc.type];
  const replacementData = doc.system.toObject();
  model.pruneData(replacementData);

  doc.update({ system: _replace(replacementData) }, { pf1: { action: "prune" } }).then(() => {
    console.debug("PF1 | Done pruning %s", doc.name);
  });
}
