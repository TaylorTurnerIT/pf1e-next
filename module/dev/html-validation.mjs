/**
 * HMTL/CSS error detection
 */

if (import.meta.hot) {
  import("../../css/dev-mode.css");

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
      if (actionEl.classList.contains("pf1-enriched-button")) continue;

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
}
