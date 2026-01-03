const buttons = {
  spells: { label: "PF1.BrowseSpells" },
  items: { label: "PF1.BrowseItems" },
  bestiary: { label: "PF1.BrowseBestiary" },
  feats: { label: "PF1.BrowseFeats" },
  classes: { label: "PF1.BrowseClasses" },
  races: { label: "PF1.BrowseRaces" },
  buffs: { label: "PF1.BrowseBuffs", wide: true },
};

/**
 * @param {PointerEvent} event - Triggering event
 * @param {HTMLElement} target - Button
 */
function onOpenCompendiumBrowser(event, target) {
  event.preventDefault();

  const { category } = target.dataset;

  pf1.applications.compendiums[category].render({ force: true, focus: true });
}

/**
 * Render compendium browser buttons.
 *
 * @param {foundry.applications.sidebar.tabs.CompendiumDirectory} app
 * @param {HTMLElement} html
 * @param {object} options
 */
Hooks.on("renderCompendiumDirectory", async (app, html, context, options) => {
  if (!options.isFirstRender) return;

  const element = document.createElement("section");
  element.classList.add("pf1", "action-buttons");
  html.append(element);

  for (const [category, info] of Object.entries(buttons)) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.category = category;
    button.classList.add("compendium", category);
    button.textContent = game.i18n.localize(info.label);
    if (info.wide) button.classList.add("colspan-2");
    element.append(button);
    button.dataset.action = "pf1-compendium-browser";
  }

  Object.assign(app.options.actions, {
    "pf1-compendium-browser": onOpenCompendiumBrowser,
  });
});

// Add compendium sidebar context options
function toggleCompendiumVisibility(html, entries) {
  // Add option to enable & disable pack
  entries.unshift(
    {
      name: game.i18n.localize("PF1.CompendiumBrowser.HidePack"),
      icon: '<i class="fa-solid fa-low-vision"></i>',
      condition: (li) => {
        const { pack: packId } = li.dataset;
        const hidden = new Set(game.settings.get("pf1", "hiddenCompendiums"));
        return !hidden.has(packId);
      },
      callback: (li) => {
        const { pack: packId } = li.dataset;
        const hidden = new Set(game.settings.get("pf1", "hiddenCompendiums"));
        hidden.add(packId);
        game.settings.set("pf1", "hiddenCompendiums", [...hidden]);
      },
    },
    {
      name: game.i18n.localize("PF1.CompendiumBrowser.ShowPack"),
      icon: '<i class="fa-solid fa-eye"></i>',
      condition: (li) => {
        const { pack: packId } = li.dataset;
        const hidden = new Set(game.settings.get("pf1", "hiddenCompendiums"));
        return hidden.has(packId);
      },
      callback: (li) => {
        const pack = game.packs.get(li.dataset.pack);
        const { pack: packId } = li.dataset;
        const hidden = new Set(game.settings.get("pf1", "hiddenCompendiums"));
        hidden.delete(packId);
        game.settings.set("pf1", "hiddenCompendiums", [...hidden]);
      },
    }
  );
}

/**
 * @param {foundry.applications.sidebar.tabs.CompendiumDirectory} app
 * @param {HTMLElement} html
 */
function displayCompendiumVisibility(app, html) {
  const hiddenPacks = game.settings.get("pf1", "hiddenCompendiums");

  for (const li of html.querySelectorAll("li[data-pack]")) {
    const { pack: packId } = li.dataset;
    if (!hiddenPacks.has(packId)) continue;

    const el = li.querySelector(".status-icons");
    const hiddenIcon = document.createElement("i");
    hiddenIcon.classList.add("fa-solid", "fa-filter-circle-xmark");
    hiddenIcon.dataset.tooltip = "PF1.Hidden"; // TODO: Add better tooltip
    hiddenIcon.ariaLabel = game.i18n.localize("PF1.Hidden");
    el.prepend(hiddenIcon);
  }
}

Hooks.on("getCompendiumContextOptions", toggleCompendiumVisibility);
Hooks.on("renderCompendiumDirectory", displayCompendiumVisibility);
