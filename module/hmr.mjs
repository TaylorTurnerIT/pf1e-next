// This if enables following code to be tree-shaken away when not using the development server
if (import.meta.hot) {
  /**
   * Rerender all open applications that are part of the PF1 system.
   */
  const renderSystemApplications = () => {
    const applications = [];
    for (const app of Object.values(ui.windows)) {
      if (!app.options.classes.includes("pf1")) continue;
      applications.push(app);
    }
    for (const app of foundry.applications.instances.values()) {
      if (!app.options.classes.includes("pf1-v2")) continue;
      applications.push(app);
    }

    applications.sort((a, b) => a.position.zIndex - b.position.zIndex);
    applications.forEach((app) => app.render());
  };

  // Handle hot reloading of handlebars templates
  import.meta.hot.on("hotHandle:update", async ({ updates }) => {
    console.debug(`PF1 | Received hot reload data for ${updates.length} template(s).`);
    for (const { file, content } of updates) {
      const compiled = Handlebars.compile(content);
      Handlebars.registerPartial(file, compiled);
      console.log(`PF1 | Compiled template: ${file}`);
    }
    renderSystemApplications();
  });

  /**
   * Apply a given translation to Foundry's i18n cache (or fallback)
   *
   * @param {Record<string, unknown>} content - The content that will be merged into the i18n cache
   * @param {boolean} fallback - Whether to merge content into the main translations cache or the fallback cache
   */
  const applyTranslation = (content, fallback = false) => {
    const target = fallback ? game.i18n._fallback : game.i18n.translations;
    target.PF1 = {};
    foundry.utils.mergeObject(target, content);
    const displayLanguage = fallback
      ? "localization fallback"
      : `localization file systems/pf1/lang/${game.i18n.lang}.json`;
    console.log(`PF1 | Applied ${displayLanguage}`);
  };

  import.meta.hot.on(
    "hotLangs:update",
    /** @param {{language: string, content: Record<string, unknown>}} languageData - An array containing languages and their i18n content */
    (languageData) => {
      const lang = game.i18n.lang;

      // Apply translation if it exists
      if (lang === languageData.language) applyTranslation(languageData.content);

      // Apply English as fallback if it exists
      if (lang !== "en" && languageData.language === "en") {
        applyTranslation(languageData.content, true);
      }

      renderSystemApplications();
    }
  );

  import.meta.hot.on("vite:beforeFullReload", (payload) => {
    // HACK: Prevent _all_ full-reloading by redirecting reload to invalid path if reloads are disabled
    if (import.meta.env.VITE_NO_RELOAD) {
      payload.path = "noreload.html";
      throw "Reload prevented, VITE_NO_RELOAD is set"; // This no longer prevents reload, but signals to client it was attempted
    }
  });
}
