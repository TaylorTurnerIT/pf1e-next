/**
 * Settings Sidebar
 */

Hooks.on("renderSettings", function addSystemSection(app, html) {
  if (!(app instanceof CONFIG.ui.settings)) return;

  const template = document.createElement("template");
  template.innerHTML = `<section class="flexcol" id="pf1-details">
    <h4 class="divider">${game.i18n.localize("PF1.Title")}</h4>
    <button type="button" data-action="pf1-changelog">
      <i class="fa-solid fa-receipt" inert></i>
      ${game.i18n.localize("PF1.Application.Changelog.Title")}
    </button>
    <button type="button" data-action="pf1-documentation">
      <i class="fa-solid fa-book" inert></i>
      ${game.i18n.localize("PF1.Help.Label")}
    </button>
    <button type="button" data-action="pf1-troubleshooter">
      <i class="fa-solid fa-screwdriver-wrench" inert></i>
      ${game.i18n.localize("PF1.Troubleshooter.Button")}
    </button>
  </section>`;

  Object.assign(app.options.actions, {
    "pf1-changelog": () => pf1.applications.ChangeLog.open(),
    "pf1-documentation": () => ui.pf1Help.openUrl("Home"),
    "pf1-troubleshooter": () => pf1.applications.Troubleshooter.open(),
  });

  const details = html.querySelector("section.info");
  details.after(template.content);
});
