/**
 * Compendiums sidebar tab augmentations
 */

/**
 * Compendium Browser button action handler
 *
 * @param {PointerEvent} event - Triggering event
 * @param {HTMLElement} target - Button
 */
import * as PF1CONST from "../../const.mjs";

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
Hooks.on("renderCompendiumDirectory", async (app, html) => {
  if (html.querySelector("section.pf1.compendium-buttons")) return; // Avoid duplicating the buttons

  Object.assign(app.options.actions, {
    "pf1-compendium-browser": onOpenCompendiumBrowser,
  });

  const browsers = Object.entries(pf1.applications.compendiumBrowser.CompendiumBrowser.BROWSERS).map(
    ([key, browser]) => ({
      id: key,
      name: browser.typeName,
      icon: browser.icon,
    }),
  );

  // Fill last row if button list length is odd numbered
  if (browsers.length % 2 === 1) browsers.at(-1).wide = true;

  const e = document.createElement("div");
  e.innerHTML = pf1.utils.handlebars.renderCachedTemplate("systems/pf1-next/templates/internal/compendium-directory.hbs", {
    browsers,
  });

  const actionContainer = html.querySelector("footer.action-buttons");
  actionContainer.append(e.firstElementChild);
});

// Add compendium sidebar context options
/**
 * @param html
 * @param {object[]} entries
 */
function toggleCompendiumVisibility(html, entries) {
  // Add option to enable & disable pack
  entries.unshift(
    {
      label: "PF1.CompendiumBrowser.HidePack",
      icon: '<i class="fa-solid fa-low-vision"></i>',
      visible: (li) => {
        const { pack: packId } = li.dataset;
        const hidden = new Set(game.settings.get(PF1CONST.SYSTEM_ID, "hiddenCompendiums"));
        return !hidden.has(packId);
      },
      onClick: (event, li) => {
        const { pack: packId } = li.dataset;
        const hidden = new Set(game.settings.get(PF1CONST.SYSTEM_ID, "hiddenCompendiums"));
        hidden.add(packId);
        game.settings.set(PF1CONST.SYSTEM_ID, "hiddenCompendiums", [...hidden]);
      },
    },
    {
      label: "PF1.CompendiumBrowser.ShowPack",
      icon: '<i class="fa-solid fa-eye"></i>',
      visible: (li) => {
        const { pack: packId } = li.dataset;
        const hidden = new Set(game.settings.get(PF1CONST.SYSTEM_ID, "hiddenCompendiums"));
        return hidden.has(packId);
      },
      onClick: (event, li) => {
        const { pack: packId } = li.dataset;
        const hidden = new Set(game.settings.get(PF1CONST.SYSTEM_ID, "hiddenCompendiums"));
        hidden.delete(packId);
        game.settings.set(PF1CONST.SYSTEM_ID, "hiddenCompendiums", [...hidden]);
      },
    },
  );
}

/**
 * Inject visibility marker to compendiums
 *
 * @param {foundry.applications.sidebar.tabs.CompendiumDirectory} app
 * @param {HTMLElement} html
 */
function displayCompendiumVisibility(app, html) {
  const hiddenPacks = game.settings.get(PF1CONST.SYSTEM_ID, "hiddenCompendiums");

  for (const li of html.querySelectorAll("li[data-pack]")) {
    const { pack: packId } = li.dataset;
    if (!hiddenPacks.has(packId)) continue;

    const el = li.querySelector(".status-icons");
    const hiddenIcon = document.createElement("i");
    hiddenIcon.classList.add("fa-solid", "fa-filter-circle-xmark");
    hiddenIcon.dataset.tooltip = "PF1.Hidden"; // TODO: Add better tooltip
    hiddenIcon.ariaLabel = _loc("PF1.Hidden");
    el.prepend(hiddenIcon);
  }
}

Hooks.on("getCompendiumContextOptions", toggleCompendiumVisibility);
Hooks.on("renderCompendiumDirectory", displayCompendiumVisibility);
