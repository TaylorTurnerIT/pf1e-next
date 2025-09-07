const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Changelog Dialog
 */
export class ChangeLog extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "pf1-changelog",
    classes: ["pf1-v2", "changelog"],
    window: {
      icon: "fa-solid fa-receipt",
      minimizable: true,
      resizable: true,
    },
    position: {
      width: 800,
      height: 680,
    },
    actions: {
      toggleGroup: this._toggleGroup,
      toggleUpdateDisplay: this._toggleUpdateDisplay,
    },
  };

  static PARTS = {
    sidebar: {
      template: "systems/pf1/templates/apps/changelog/sidebar.hbs",
    },
    main: {
      template: "systems/pf1/templates/apps/changelog/main.hbs",
    },
    footer: {
      template: "systems/pf1/templates/apps/changelog/footer.hbs",
    },
  };

  /**
   * Changelog dialog constructor.
   *
   * @param {Partial<RenderOptions>} options - Options for the changelog dialog.
   * @param {boolean} [options.lastVersion=false] - If true, the dialog will only show the last version of the changelog.
   */
  constructor({ lastVersion = false, ...options } = {}) {
    super(options);
    this.lastVersion = lastVersion;
  }

  /* -------------------------------------------- */

  /**
   * @private
   * @type {Map<string, string>} - The cache of changelog content
   */
  _cache;

  /**
   * @private
   * @type {object|null} - The error encountered while loading the changelog.
   * @property {number} [number] - The HTTP status code of the error.
   * @property {string} [message] - The error message.
   * @property {string} [url] - The URL that was requested when the error occurred
   */
  _error;

  tabGroups = {
    versions: undefined,
  };

  /**
   * @private
   * @type {Set<string>} - A set of expanded major version groups.
   */
  _expanded = new Set();

  /* -------------------------------------------- */

  /**
   * Get the title of the changelog dialog.
   *
   * @inheritDoc
   * @override
   * @returns {string} - The title of the changelog dialog.
   */
  get title() {
    return `${game.i18n.localize("PF1.Title")} ~ ${game.i18n.localize("PF1.Application.Changelog.Title")}`;
  }

  /**
   * Configure the rendering options for the changelog dialog.
   *
   * @param {*} options - The options to configure.
   */
  _configureRenderOptions(options) {
    super._configureRenderOptions(options);

    // If the last version is requested, only render the main part
    if (this.lastVersion) {
      options.parts = ["main", "footer"];
    } else {
      options.parts = ["sidebar", "main", "footer"];
    }
  }

  /* -------------------------------------------- */

  /**
   * Load the changelog content cache.
   *
   * @returns {Promise<void>} - A promise that resolves when the cache is loaded.
   * @internal
   */
  async _loadCache() {
    if (this._cache || this._error) return;

    const ac = new AbortController();

    const xhr = new XMLHttpRequest();
    xhr.open("GET", "systems/pf1/CHANGELOG.md");

    const { promise, resolve } = Promise.withResolvers();

    xhr.addEventListener(
      "load",
      () => {
        switch (xhr.status) {
          case 200: {
            this._cache = this._processChangelog(xhr.response);
            const latestVersion = this._cache.keys().next().value;
            this.tabGroups.versions = latestVersion;
            this._expanded.add(pf1.utils.SemanticVersion.fromString(latestVersion).major);
            break;
          }
          default:
            this._error = {
              number: xhr.status,
              message: xhr.statusText,
              url: xhr.responseURL,
            };
            break;
        }

        resolve();
      },
      { signal: ac.signal }
    );

    // TODO (@mkahvi): Progress display
    /*
    xhr.addEventListener("progress", (event) => {

    }, { signal: ac.signal });
    */

    xhr.send();

    await promise;

    ac.abort(); // cleanup
  }

  /* -------------------------------------------- */

  /**
   * @inheritDoc
   * @internal
   * @property {string} partId - The part identifier to prepare context for
   */
  async _preparePartContext(partId) {
    const context = {};

    await this._loadCache();

    switch (partId) {
      case "main": {
        const { content, date } = this._cache.get(this.tabGroups.versions) || {};
        context.releaseDate = date;
        context.content = content;
        context.activeVersion = this.tabGroups.versions;
        context.error = this._error;
        break;
      }

      case "sidebar": {
        const versionMap = new Map();
        for (const version of this._cache.keys()) {
          const semVer = pf1.utils.SemanticVersion.fromString(version);

          const group = versionMap.get(semVer.major) || [];
          group.push(version);
          versionMap.set(semVer.major, group);
        }

        context.versions = versionMap.entries().map(([major, minors]) => ({
          major,
          active: this._expanded.has(major),
          minors,
        }));
        context.activeVersion = this.tabGroups.versions;
        break;
      }

      case "footer":
        context.dontShowAgain = game.settings.get("pf1", "dontShowChangelog");
        context.link = game.system.changelog;
        break;
    }

    return context;
  }

  /* -------------------------------------------- */

  /**
   * Process the raw markdown content of the changelog.
   *
   * @internal
   * @param {string} md - The raw markdown content of the changelog.
   * @returns {Map<string, { version: string, content: string }>} - The cached changelog, with versions as keys and their content as values.
   */
  _processChangelog(md) {
    const converter = new showdown.Converter();
    let currentVersion;
    const lines = md.split(/[\n\r]+/);
    const versions = new Map();

    for (const line of lines) {
      if (/^#\s/.test(line)) continue; // Ignore H1

      if (/##\s+([0-9]+\.[0-9]+(\.[0-9]+)?)/.test(line)) {
        currentVersion = pf1.utils.SemanticVersion.fromString(RegExp.$1).toString().replace(/\.0$/, "");

        let date;

        const match = line.match(/(?<year>\d{4})-(?<month>\d{1,2})-(?<day>\d{1,2})/);
        if (match) {
          const { year, month, day } = match.groups;
          date = new Date(year, month - 1, day).toLocaleDateString(undefined, {
            day: "numeric",
            month: "long",
            year: "numeric",
          });
        }

        versions.set(currentVersion, {
          content: "",
          date,
        });
        continue;
      }

      // Skip lines not associated with any version
      if (!currentVersion) continue;

      const { content, ...props } = versions.get(currentVersion) || {};
      versions.set(currentVersion, {
        ...props,
        content: content + line + "\n",
      });
    }

    for (const version of versions.keys()) {
      const { content, ...props } = versions.get(version) || {};
      versions.set(version, {
        ...props,
        content: converter.makeHtml(content.trim()),
      });
    }

    return versions;
  }

  /* -------------------------------------------- */

  /**
   * Toggle the visibility of a version group in the changelog.
   *
   * @param {Event} event - The event that triggered the action.
   * @param {HTMLElement} button - The button that was clicked to toggle the group.
   */
  static async _toggleGroup(event, button) {
    event.preventDefault();

    const versionGroup = button.closest(".version-group");
    if (!versionGroup) return;

    const versionList = versionGroup.querySelector(".version-list");
    const version = +versionGroup.dataset.version;

    if (this._expanded.has(version)) {
      await pf1.utils.dom.slideUp(versionList).finished;
      this._expanded.delete(version);
      versionGroup.classList.remove("expanded");
    } else {
      await pf1.utils.dom.slideDown(versionList).finished;
      this._expanded.add(version);
      versionGroup.classList.add("expanded");
    }
  }

  /* -------------------------------------------- */

  /**
   * @override
   */
  changeTab(tab, group, options) {
    super.changeTab(tab, group, options);
    this.render({ parts: ["main"] });
  }

  /* -------------------------------------------- */

  /**
   * Toggle the display of the update notification in the changelog.
   *
   * @param {Event} _event - The event that triggered the action.
   * @returns {Promise<void>} - A promise that resolves when the setting is updated.
   */
  static async _toggleUpdateDisplay(_event) {
    game.settings.set("pf1", "dontShowChangelog", !game.settings.get("pf1", "dontShowChangelog"));
  }
}
