/**
 * Development Version only functionality.
 */

console.debug(
  "[ %cPF1%c | %cDevelopment Environment%c ]",
  "color:orangered",
  "color:unset",
  "color:seagreen",
  "color:unset"
);

const actionBuiltIns = new Set(["tab", "close"]);

Hooks.on("renderApplication", (app, html) => {
  if (html.find) html = html[0]; // jQuery

  if (!app.element[0].classList.contains("pf1")) return;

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
  if (!app.element.classList.contains("pf1-v2")) return;

  const actions = app.options.actions;

  // Highlight data-action usage without associated action
  for (const actionEl of html.querySelectorAll("[data-action]")) {
    const { action } = actionEl.dataset;
    if (actionEl.closest("prose-mirror")) continue; // Ignore ProseMirror buttons
    if (!actions[action] && !actionBuiltIns.has(action)) {
      actionEl.classList.add("pf1-dev", "invalid-action");
    }
  }
});
