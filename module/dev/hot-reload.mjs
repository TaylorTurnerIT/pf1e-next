// This if enables following code to be tree-shaken away when not using the development server
if (import.meta.hot) {
  const prefix = "systems/pf1-next/";

  // Handle hot reloading of handlebars templates
  import.meta.hot.on("hotHandle:update", async ({ updates }) => {
    console.debug(`PF1 | Received hot reload data for ${updates.length} template(s).`);

    for (const { file, content } of updates) {
      const compiled = Handlebars.compile(content);
      Handlebars.registerPartial(prefix + file, compiled);
      console.debug(`PF1 | Compiled template: ${file}`);
    }

    // TODO: Smartly re-render only the apps that use the new templates?
    pf1.utils.renderApplications({ systemOnly: true });
  });

  import.meta.hot.on("hotReload:error", async ({ category, error, file }) => {
    const { code, details, message, name, stack } = error;
    ui.notifications.error(`Hot Reload Error (${category}): ${message}`, { console: false });
    console.error("Hot Reload Error!\n", message, "\n", { category, file }, "\n", { code, details }, "\n", stack);
  });

  /**
   * Apply a given translation to Foundry's i18n cache (or fallback)
   *
   * @param {Record<string, unknown>} content - The content that will be merged into the i18n cache
   * @param {boolean} fallback - Whether to merge content into the main translations cache or the fallback cache
   */
  const applyTranslation = (content, fallback = false) => {
    const target = fallback ? game.i18n._fallback : game.i18n.translations;
    target.PF1 = {}; // Clear old system strings
    foundry.utils.mergeObject(target, content);
    const displayLanguage = fallback ? "fallback" : `file ${game.i18n.lang}.json`;
    console.debug(`PF1 | Applied localization ${displayLanguage}`);
  };

  import.meta.hot.on(
    "hotReload:pf1:language",
    /** @param {{language: string, content: Record<string, unknown>}} languageData - An array containing languages and their i18n content */
    (languageData) => {
      const { language, content } = languageData;

      const activeLanguage = game.i18n.lang;

      // Apply translation if it exists
      if (activeLanguage === language) applyTranslation(content);

      // Apply English as fallback if it exists
      if (activeLanguage !== "en" && language === "en") {
        applyTranslation(content, true);
      }

      pf1.utils.renderApplications({ systemOnly: true });
    },
  );

  import.meta.hot.on("hotReload:pf1:css", () => {
    const path = "systems/pf1-next/pf1.css";
    // Partial copy of Foundry's CSS hot reload handling
    const pathRegex = new RegExp(String.raw`@import "${path}(?:\?[^"]+)?"`);
    for (const style of document.head.querySelectorAll("style")) {
      const [match] = style.textContent.match(pathRegex) ?? [];
      if (match) {
        style.textContent = style.textContent.replace(match, `@import "${path}?${Date.now()}"`);
        return;
      }
    }
  });

  import.meta.hot.on("vite:beforeFullReload", (payload) => {
    // HACK: Prevent _all_ full-reloading by redirecting reload to invalid path if reloads are disabled
    // eslint-disable-next-line unicorn/prefer-early-return
    if (import.meta.env.VITE_NO_RELOAD) {
      payload.path = "noReload.html";
      throw "Reload prevented, VITE_NO_RELOAD is set"; // This no longer prevents reload, but signals to client it was attempted
    }
  });
}
