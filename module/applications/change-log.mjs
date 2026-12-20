const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
import * as PF1CONST from "../const.mjs";
import { Singleton } from "./mixins/singleton.mjs";

const LOG_TYPES = new Set([
  "Bug Fixes",
  "Changelog",
  "Compendium",
  "Localization",
  "API",
  "Known Issues",
]);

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
  /** @type {VersionInfo} */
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
    const iterator = this.#readChunks(response);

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
  async* #readChunks(response) {
    const reader = response.body.getReader();

    const decoder = new TextDecoder("utf8");
    let received = 0;
    const total = parseInt(response.headers.get("Content-Length"));
    this.#report(received, total);

    let lastPart = "";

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

      const chunks = text.split(/\n(##\s+[^\n]+)\n/);
      if (!result.done) lastPart = chunks.pop() || ""; // Delay last possibly partial chunk

      for (const chunk of chunks) {
        const version = this.#parseVersionChunk(chunk);
        if (version) yield version;
      }
    }

    this.#resolver.resolve(true);
  }

  #parseVersionChunk(chunk) {
    const lines = chunk.split("\n");

    // Handle ## header
    if (lines.length === 1 && /^##\s/.test(lines[0])) {
      const line = lines.shift();

      const re = line.match(/^##\s+(?<version>\d+\.\d+(\.\d+)?)(?:\s(?<subtitle>.*))? - (?<year>\d{4})-(?<month>\d{1,2})-(?<day>\d{1,2})/);
      if (!re) return void console.warn("Failed to match changelog header line\n", line);

      const { version, subtitle, year, month, day } = re.groups;
      const [major, minor, patch] = version.split(".", 3).map((n) => parseInt(n));
      const date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));

      /** @type {VersionInfo} */
      this.#version = {
        version: {
          raw: version,
          major,
          minor,
          patch,
          label: version,
        },
        subtitle: subtitle?.trim().replace(/^\((.*)\)$/, "$1"),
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
    // Append chunk to last version encountered
    else {
      const vchunk = this.#version;
      if (!vchunk) return; // Ignore, this is likely preface of the changelog file
      vchunk.lines.push(...lines);
      return vchunk;
    }
  }

  [Symbol.dispose]() {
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

  /**
   * @readonly
   */
  static SOURCE = "systems/pf1-next/CHANGELOG.md";

  #converter = new showdown.Converter();

  #controller;

  #loading = true;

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
      toggleGroup: this._onToggleVersionGroup,
      toggleUpdateDisplay: this._toggleUpdateDisplay,
      scrollTo: this._onScrollTo,
    },
  };

  /** @hidden */
  static PARTS = {
    sidebar: {
      template: "systems/pf1-next/templates/apps/changelog/sidebar.hbs",
      scrollable: [""],
    },
    main: {
      template: "systems/pf1-next/templates/apps/changelog/main.hbs",
    },
    footer: {
      template: "systems/pf1-next/templates/apps/changelog/footer.hbs",
    },
  };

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

  /**
   * Get the title of the changelog dialog.
   *
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    return `${_loc("PF1.Title")} ~ ${_loc("PF1.Application.Changelog.Title")}`;
  }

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
    };

    const reporter = async (received, total) => {
      total ||= Math.max(2_000_000, received + 40_000);

      await msg.update({
        pct: received / total,
        message: "PF1.Application.Changelog.Progress",
        format: { received: Math.floor(received / 1_000), total: Math.floor(total / 1_000) },
      });
    };

    using reader = new MDFetch(this.constructor.SOURCE, callback, reporter);
    reader.fetch();

    // Control rendering
    const versionInfo = await reader.first;
    const first = versionInfo.version.major;
    firstResolve(); // Tell the caller to proceed

    this.tabGroups.versions = versionInfo.version.label;
    this._expanded.add(versionInfo.version.major);

    // Wait for the rest
    await reader.promise;
    this.#loading = false;

    const versions = [...this._versions.values()];
    for (const [i, vi] of versions.entries()) {
      vi.version.prev = versions[i + 1]?.version.label;
      vi.version.next = versions[i - 1]?.version.label;
    }

    this.#elevateNonstandardHeaders();

    // Cleanup
    msg.update({ pct: 1 });

    this.render({ parts: ["sidebar", "main"] }); // final render
  }

  /**
   * Ensure non-standard headers appear in all versions after the one introducing them
   */
  #elevateNonstandardHeaders() {
    // Skip if this is the first of a major release
    if (/^\d+\.0$/.test(game.system.version)) return;

    const collator = pf1.utils.i18n.sortCollator;

    let latest;

    for (const vi of this._versions.values()) {
      const { major } = vi.version;

      if (!latest || major > latest.major)
        latest = { major, main: null, entries: [] };

      if (major !== latest.major) continue;

      latest.entries.push(vi);
      latest.entries.sort((a, b) => collator.compare(a.label, b.label));
      latest.main = latest.entries[0];
    }

    const headers = {};

    let current;
    for (const vi of latest.entries) {
      for (const line of vi.lines.values()) {
        if (line.startsWith("### ")) {
          const header = line.replace(/^###\s+/, "").trim();
          current = null;
          if (LOG_TYPES.has(header)) continue;

          current = header;
          headers[header] = { lines: [line], vi };
        }
        else if (current) {
          headers[current].lines.push(line);
        }
      }
    }

    // Copy found headers
    for (const header of Object.values(headers)) {
      for (const vi of latest.entries) {
        if (header.vi.version.minor < vi.version.minor) {
          // TODO: Fieldset with legend to inform where the notification is coming from?
          vi.lines.unshift(...header.lines.map((line) => `> ${line}`));

          delete vi.content; // Ensure early rendered instance also gets it
        }
      }
    }
  }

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
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context) {
    switch (partId) {
      case "main": {
        context.version = this.tabGroups.versions;

        const vi = this._versions.get(context.version);
        if (vi) {
          // Enrich content
          context.vi = vi;
          if (!vi.content) {
            vi.content = this.#converter.makeHtml(vi.lines.join("\n").trim());

            const dom = document.createElement("div");
            dom.innerHTML = vi.content;

            // Create navigation
            vi.nav = [];

            for (const el of dom.querySelectorAll("h3")) {
              const label = el.textContent.split(":", 1)[0].trim();
              const slug = pf1.utils.createTag(label, { replacement: "-" });
              vi.nav.push({
                id: slug,
                label,
                cssClass: "",
              });
              el.dataset.sectionId = slug;
              el.dataset.action = "scrollTo";
            }

            vi.content = dom.innerHTML;
          }

          if (vi.nav?.length) {
            // Reset nav
            for (const n of vi.nav) {
              n.cssClass = "";
            }

            // Set first one active
            vi.nav[0].cssClass = "active";
          }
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
            subtitle: vi.subtitle,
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
        context.dontShowAgain = game.settings.get(PF1CONST.SYSTEM_ID, "dontShowChangelog");
        context.link = game.system.changelog;
        break;
    }

    return context;
  }

  /**
   * Toggle the visibility of a version group in the changelog.
   *
   * @param {Event} event - The event that triggered the action.
   * @param {HTMLElement} target - The button that was clicked to toggle the group.
   */
  static async _onToggleVersionGroup(event, target) {
    event.preventDefault();

    const version = Number(target.dataset.version);
    this._toggleVersionGroup(version);
  }

  async _toggleVersionGroup(version) {
    const list = this.window.content.querySelector(`.version-list[data-version="${version}"]`);
    const group = list.parentElement;

    if (this._expanded.has(version)) {
      await pf1.utils.dom.slideUp(list).finished;
      this._expanded.delete(version);
      group.classList.remove("expanded");
    }
    else {
      this._expanded.add(version);
      group.classList.add("expanded"); // removes display:none
      await pf1.utils.dom.slideDown(list, { displaySwap: false }).finished;
    }
  }

  /**
   * @override
   * @hidden
   */
  changeTab(tab, group, options) {
    super.changeTab(tab, group, options);

    const major = parseInt(tab.split(".", 1)[0]);
    if (!this._expanded.has(major))
      this._toggleVersionGroup(major);

    this.window.content
      .querySelector(`aside.sidebar [data-tab="${tab}"][data-group="${group}"]`)
      .scrollIntoView({ block: "nearest" });

    this.render({ parts: ["main"] });
  }

  /**
   * Toggle the display of the update notification in the changelog.
   *
   * @param {Event} _event - The event that triggered the action.
   * @returns {Promise<void>} - A promise that resolves when the setting is updated.
   */
  static async _toggleUpdateDisplay(_event) {
    game.settings.set(PF1CONST.SYSTEM_ID, "dontShowChangelog", !game.settings.get(PF1CONST.SYSTEM_ID, "dontShowChangelog"));
  }

  /**
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onScrollTo(event, target) {
    const { sectionId } = target.dataset;

    this.window.content
      .querySelector(`h3[data-section-id="${sectionId}"]`)
      .scrollIntoView();
  }

  _onRender(context, options) {
    super._onRender(context, options);

    this.#controller?.abort();
    this.#controller = new AbortController();

    const nav = this.window.content.querySelectorAll("nav.section-navigation a");
    const content = this.window.content.querySelector(".content");
    const headers = content.querySelectorAll("h3");

    content.addEventListener("scroll", () => {
      const pos = content.scrollTop + 200;

      let sectionId = headers[0].dataset.sectionId;
      for (const h of headers) {
        if (h.offsetTop <= pos)
          sectionId = h.dataset.sectionId;
      }

      for (const navEntry of nav) {
        navEntry.classList.toggle("active", navEntry.dataset.sectionId === sectionId);
      }
    },
    {
      passive: true,
      signal: this.#controller.signal,
    });
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this._versions.clear();

    this.#converter = null;

    this.#controller?.abort();
    this.#controller = null;
  }

  static open() {
    const app = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id) ?? new this();
    app.render(true);
    return app;
  }
}
