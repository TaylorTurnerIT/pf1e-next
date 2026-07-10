const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
import { Singleton } from "./mixins/singleton.mjs";

/**
 * Changelog Fetcher
 *
 * Separate class to allow experimenting with different solutions.
 *
 * @experimental
 * @hidden
 */
class MDFetch {
  #first = Promise.withResolvers();
  get first() {
    return this.#first.promise;
  }

  #resolver = Promise.withResolvers();
  get promise() {
    return this.#resolver.promise;
  }

  #controller = new AbortController();
  get signal() {
    return this.#controller.signal;
  }

  /** @type {string} */
  #source;
  /** @type {Function} */
  #callback;
  #report;

  constructor(source, callback, report) {
    this.#source = source;
    this.#callback = callback;
    this.#report = report;
  }

  async fetch() {
    const response = await fetch(this.#source, { signal: this.signal });
    const iterator = this._readChunks(response);

    let first = true;
    for await (const versionInfo of iterator) {
      if (first) this.#first.resolve(versionInfo);
      first = false;

      const rv = this.#callback(versionInfo);
      if (rv === false) {
        this.#resolver.resolve(false);
        this.#controller.abort();
        break;
      }
    }
  }

  // Current version data
  #version;

  /**
   * Chunk Data Stream
   *
   * @param {Response} response - Fetch response
   * @yields {object}
   */
  async* _readChunks(response) {
    const reader = response.body.getReader();

    const decoder = new TextDecoder("utf8");
    let received = 0;
    const total = parseInt(response.headers.get("Content-Length"));
    this.#report(received, total);

    let version;
    let lastPart = "";

    const handlePart = (part) => {
      const lines = part.split("\n");

      if (lines.length === 1 && /^##\s/.test(lines[0])) {
        const line = lines.shift();

        const verRe = line.match(/^##\s+(?<version>[0-9]+\.[0-9]+(\.[0-9]+)?)/);
        if (!verRe) return;

        const sv = verRe.groups.version;
        const [major, minor, patch] = sv.split(".").map((n) => parseInt(n));
        version = sv;

        let date;
        const dateRe = line.match(/(?<year>\d{4})-(?<month>\d{1,2})-(?<day>\d{1,2})/);
        if (dateRe) {
          const { year, month, day } = dateRe.groups;
          date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
        }

        this.#version = {
          version: {
            raw: sv,
            major,
            minor,
            patch,
            label: version,
          },
          date: {
            raw: date,
            label: date?.toLocaleDateString(undefined, {
              day: "numeric",
              month: "long",
              year: "numeric",
            }),
            short: undefined,
          },
          lines: [],
        };
      }
      // Content
      else {
        const chunk = this.#version;
        if (!chunk) return; // Ignore, this is likely preface of the changelog file
        chunk.lines.push(...lines);
        return chunk;
      }
    };

    let result = { done: false };
    while (!result.done) {
      result = await reader.read();

      const added = result.value?.length ?? 0;

      let value = "";

      if (added) {
        received += added;
        this.#report(received, total);

        value = decoder.decode(result.value, { stream: true }); // Uint8Array to string
      }

      // Read new data and append it to the last piece of data
      const text = lastPart + value;
      lastPart = "";

      const parts = text.split(/\n(##\s+[^\n]+)\n/);
      if (!result.done) lastPart = parts.pop() || ""; // Delay last possibly partial chunk

      for (const part of parts) {
        const version = handlePart(part);
        if (version) yield version;
      }
    }

    this.#resolver.resolve(true);
  }

  dispose() {
    this.versions = undefined;
    this.#source = undefined;
    this.#report = undefined;
    this.#callback = undefined;
  }
}

/**
 * Changelog Dialog
 *
 * @hideconstructor
 */
export class ChangeLog extends Singleton(HandlebarsApplicationMixin(ApplicationV2)) {
  static PRELOAD = false;

  static SOURCE = "systems/pf1/CHANGELOG.md";

  #converter = new showdown.Converter();

  #loading = true;

  get lastVersion() {
    return this.options.lastVersion ?? false;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    id: "pf1-changelog",
    classes: ["pf1", "changelog"],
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

  /** @hidden */
  static PARTS = {
    sidebar: {
      template: "systems/pf1/templates/apps/changelog/sidebar.hbs",
      scrollable: [""],
    },
    main: {
      template: "systems/pf1/templates/apps/changelog/main.hbs",
    },
    footer: {
      template: "systems/pf1/templates/apps/changelog/footer.hbs",
    },
  };

  /* -------------------------------------------- */

  /**
   * Cache of the changelog content, split into versions
   *
   * @private
   * @type {Map<string, VersionInfo>}
   */
  _versions = new Map();

  /**
   * @private
   * @type {ErrorEntry | null} - The error encountered while loading the changelog.
   */
  _error = null;

  static TABS = {
    versions: {},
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
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    return `${game.i18n.localize("PF1.Title")} ~ ${game.i18n.localize("PF1.Application.Changelog.Title")}`;
  }

  /**
   * Configure the rendering options for the changelog dialog.
   *
   * @override
   * @hidden
   * @param {object} options - The options to configure.
   */
  _configureRenderOptions(options) {
    super._configureRenderOptions(options);

    // If the last version is requested, prevent sidebar render
    if (this.lastVersion) {
      options.parts?.findSplice((v) => v === "sidebar");

      // Also adjust window size to be smaller
      if (options.isFirstRender && options.position.width === 800) {
        options.position.width = 700;
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Get Changelog
   *
   * Populates {@link _versions}
   *
   * @internal
   * @param {Function} firstResolve - Called when first entry is resolved.
   */
  async _getLog(firstResolve) {
    const msg = ui.notifications.info("PF1.Application.Changelog.Progress", {
      progress: true,
      console: false,
      format: { received: 0, total: "???" },
    });

    let lastMajor;

    const callback = (vi) => {
      this._versions.set(vi.version.label, vi);
      const { major } = vi.version;
      if (major !== lastMajor || major === first) this.render({ parts: ["sidebar"] });
      lastMajor = vi.version.major;

      // Do not process other parts if we only wanted latest
      if (this.lastVersion) return false;
    };

    const reporter = async (received, total) => {
      total ||= Math.max(2_000_000, received + 40_000);

      await msg.update({
        pct: received / total,
        message: "PF1.Application.Changelog.Progress",
        format: { received: Math.floor(received / 1_000), total: Math.floor(total / 1_000) },
      });
    };

    const reader = new MDFetch(this.constructor.SOURCE, callback, reporter);
    reader.fetch();

    // Control rendering
    const versionInfo = await reader.first;
    const first = versionInfo.version.major;
    firstResolve(); // Tell the caller to proceed

    this.tabGroups.versions = versionInfo.version.label;
    this._expanded.add(versionInfo.version.major);

    // Wait for the rest
    if (!this.lastVersion) {
      await reader.promise;

      this.#loading = false;

      this.render({ parts: ["sidebar"] }); // final render
    }

    // Cleanup
    msg.update({ pct: 1 });
    reader.dispose();
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _preFirstRender(context, options) {
    await super._preFirstRender(context, options);

    const { resolve, promise } = Promise.withResolvers();

    this._getLog(resolve);

    // Wait only for the first entry to be resolved
    await promise;
  }

  _formatShortDate(vi) {
    if (vi.date.short) return vi.date.short;

    const date = vi.date.raw;
    if (!date) return "";

    const month = String(date.getMonth() + 1)
      .padStart(2, "0")
      .replace(/^0/, "<s>0</s>");
    const day = String(date.getDate()).padStart(2, "0").replace(/^0/, "<s>0</s>");
    vi.date.short = `${date.getFullYear()}-${month}-${day}`;

    return vi.date.short;
  }

  /**
   * @override
   * @hidden
   */
  _prepareContext(options) {
    // Do not call super to avoid default tab handling
    return {};
  }

  /**
   * @override
   * @hidden
   * @param {string} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>}
   */
  async _preparePartContext(partId, context) {
    switch (partId) {
      case "main": {
        context.version = this.tabGroups.versions;

        const vi = this._versions.get(context.version);
        if (vi) {
          context.vi = vi;
          vi.content ??= this.#converter.makeHtml(vi.lines.join("\n").trim());
          delete vi.lines;
        }
        else {
          context.error = this._error;
        }
        break;
      }

      case "sidebar": {
        const activeVersion = this.tabGroups.versions;

        const versionMap = new Map();
        for (const vi of this._versions.values()) {
          const group = versionMap.get(vi.version.major) || [];
          group.push({
            version: vi.version.label,
            date: this._formatShortDate(vi),
            active: activeVersion === vi.version.label,
          });
          versionMap.set(vi.version.major, group);
        }

        context.versions = versionMap.entries().map(([major, minors]) => ({
          major,
          active: this._expanded.has(major),
          minors,
        }));
        context.loading = this.#loading;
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
    }
    else {
      await pf1.utils.dom.slideDown(versionList).finished;
      this._expanded.add(version);
      versionGroup.classList.add("expanded");
    }
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  changeTab(tab, group, options) {
    super.changeTab(tab, group, options);
    this.render({ parts: ["main"] });
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#converter = undefined;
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

  static open() {
    const app = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id) ?? new this();
    app.render(true);
    return app;
  }
}
