/**
 * Add system configuration to Token Config sheet
 *
 * @param {TokenConfig} app - Config application
 * @param {HTMLElement} html - HTML element
 */
async function addTokenConfigSettings(app, html) {
  if (!app.actor) return; // Default Token Config

  const token = app.token;

  const flags = { ...token.flags?.pf1, ...token.flags?.["pf1-next"] };

  // Add static size checkbox
  const sizingTemplateData = { flags, appId: app.id };
  const sizeContent = await foundry.applications.handlebars.renderTemplate(
    "systems/pf1-next/templates/foundry/token/token-sizing.hbs",
    sizingTemplateData,
  );

  const systemVision = pf1.settings.vision;

  html
    .querySelector('.tab[data-tab="appearance"] input[name="width"]')
    .closest(".form-group")
    .insertAdjacentHTML("afterEnd", sizeContent);

  const visionTab = html.querySelector('.tab[data-tab="vision"]');

  // Disable vision elements if custom vision is disabled
  const enableCustomVision = flags.customVisionRules === true || !systemVision;

  const toggleCustomVision = (enabled) => {
    // Disable vision mode selection
    visionTab.querySelector("select[name='sight.visionMode']").disabled = !enabled;

    // Disable detection mode fieldset
    const elem = visionTab.querySelector(".detection-mode").parentElement;
    elem.disabled = !enabled;
    elem.inert = !enabled;
    elem.classList.toggle("disabled", !enabled);
  };

  if (!enableCustomVision) toggleCustomVision(enableCustomVision);

  const visionContent = await foundry.applications.handlebars.renderTemplate(
    "systems/pf1-next/templates/foundry/token/custom-vision.hbs",
    {
      enabled: enableCustomVision || !systemVision,
      noSystemVision: !systemVision,
      appId: app.id,
    },
  );

  visionTab.insertAdjacentHTML("beforeEnd", visionContent);

  const ac = new AbortController();
  app.addEventListener("close", () => ac.abort(), { once: true, signal: ac.signal });

  // Add listener for custom vision rules checkbox
  // Soft toggle to work nicer with Foundry's preview behaviour
  visionTab.querySelector('input[name="flags.pf1-next.customVisionRules"]').addEventListener(
    "change",
    async (event) => {
      toggleCustomVision(event.target.checked);
    },
    { signal: ac.signal },
  );

  // Resize windows
  app.setPosition();
}

// Token config settings
Hooks.on("renderTokenConfig", addTokenConfigSettings);
Hooks.on("renderPrototypeTokenConfig", addTokenConfigSettings);
