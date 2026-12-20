import * as PF1CONST from "../../const.mjs";
import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";
import { BaseFilter } from "./filters/base-filter.mjs";
import fuzzysort from "fuzzysort";

/** @import { IndexEntry } from "./compendium-browser"; */

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * The basic compendium browser class allowing the browsing of compendiums by utilising their indexes.
 *
 * Extending classes must define the following static properties if the browser is not meant to browse Item documents: {@link documentName}.
 * Extending classes should define the following static properties: {@link typeName}, {@link filterClasses}.
 *
 * @abstract
 */
export class CompendiumBrowser extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  /** @type {AbortController} */
  #controller;

  /**
   * The document name of entries this browser displays.
   *
   * @abstract
   * @type {"Actor" | "Item"}
   */
  static documentName = "Item";

  /**
   * A localisation string used in the browser's title.
   *
   * @abstract
   * @type {string}
   */
  static typeName;

  /**
   * The icon used for this browser.
   *
   * @abstract
   * @type {string}
   */
  static icon;

  /**
   * An array of classes extending {@link BaseFilter} that should be used for this browser.
   *
   * @type {Array<typeof BaseFilter>}
   */
  static filterClasses = [];

  /**
   * The columns used for sorting entries in the browser.
   *
   * @type {{ [key: string]: string }} Name to path map
   */
  static sortOrders = {
    name: {
      property: "name",
      label: "PF1.Name",
    },
  };

  /**
   * The template used to render individual entries in the browser.
   *
   * @type {string}
   */
  static ENTRY_TEMPLATE = "systems/pf1-next/templates/apps/compendium-browser/entries.hbs";

  /**
   * A `Promise` that resolves once all pack indexes have been loaded.
   *
   * @internal
   * @type {Map<string, Promise<void>>}
   */
  static #indexingPromises = new Map();

  /**
   * The set of filters to apply to the compendium index.
   *
   * @type {foundry.utils.Collection<string, BaseFilter>}
   */
  filters = new foundry.utils.Collection();

  /**
   * The current sort order and direction for the entries in the browser.
   *
   * @type {{ order: string, direction: "asc" | "desc" }}
   */
  sort = {
    order: "name",
    direction: "asc",
  };

  /**
   * Include world content
   */
  worldContent = true;

  /**
   * The types of entries this browser handles, as per a document's `type` property.
   *
   * @type {Set<string>}
   */
  handledTypes = new Set();

  /**
   * Compendium packs this browser gets entries from.
   *
   * @type {foundry.documents.collections.CompendiumCollection[]}
   */
  packs = [];

  /**
   * A set of filters that were expanded by the user, and should stay expanded upon re-render.
   *
   * @type {Set<string>}
   */
  expandedFilters = new Set();

  /**
   * The Collection of index entries this browser is aware of.
   *
   * @readonly
   * @type {foundry.utils.Collection<string, IndexEntry>}
   */
  entries;

  /**
   * The current search query entered by the user.
   *
   * @private
   * @type {string}
   */
  _query = "";

  /**
   * An object containing data used to render the loading spinner and related text.
   *
   * @private
   * @type {object | null}
   */
  _loadingInfo = null;

  /**
   * Whether the browser and its data have been set up using {@link CompendiumBrowser.setup}.
   *
   * @internal
   * @private
   * @type {boolean}
   */
  #ready = false;

  #purgeTimer;

  /**
   * Delay after closing until internal cache is purged
   *
   * Default to 30 seconds.
   *
   * Low delay since most of the heavy processing is actually fetching the indexes which has already happened.
   */
  static PURGE_DELAY = 30_000;

  constructor(options = {}) {
    super(options);

    /**
     * All index entries this compendium browser is aware of.
     *
     * @type {foundry.utils.Collection<string, object>}
     */
    Object.defineProperty(this, "entries", { value: new foundry.utils.Collection() });

    this.initialize();
  }

  #debounced = {
    render: foundry.utils.debounce(this.render.bind(this), 300),
  };

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["pf1", "compendium-browser"],
    id: "pf1-compendium-browser-{id}",
    position: {
      width: 800,
      height: innerHeight - 60,
      top: 30,
      left: 40,
    },
    window: {
      icon: "fa-solid fa-atlas",
      resizable: true,
      controls: [{
        label: "PF1.CompendiumBrowser.Cache.Regenerate",
        icon: "fa-solid fa-hammer",
        action: "regenerateCache",
        visible: () => game.user.isGM,
      }],
    },
    actions: {
      reloadPacks: this._onReloadPacks,
      regenerateCache: this._onRegenerateCache,

      resetFilters: this._onClearAllFilters,
      clearFilter: this._onClearFilter,

      changeSortDirection: this._onChangeSortDirection,

      changeDisplayModeGrid: this._onChangeDisplayModeGrid,
      changeDisplayModeList: this._onChangeDisplayModeList,
    },
  };

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = this.constructor.name;

    return options;
  }

  /** @hidden */
  static PARTS = {
    root: {
      root: true,
      template: "systems/pf1-next/templates/apps/compendium-browser/compendium-browser.hbs",
    },
    filters: {
      template: "systems/pf1-next/templates/apps/compendium-browser/compendium-filters.hbs",
      scrollable: [""],
      templates: [
        "systems/pf1-next/templates/apps/compendium-browser/checkbox-filter.hbs",
        "systems/pf1-next/templates/apps/compendium-browser/text-filter.hbs",
      ],
    },
    results: {
      template: "systems/pf1-next/templates/apps/compendium-browser/compendium-results.hbs",
      templates: ["systems/pf1-next/templates/apps/compendium-browser/entries.hbs"],
      scrollable: [".directory-list"],
    },
  };

  /**
   * Known browsers.
   *
   * Initialized in {@link initializeBrowsers}
   *
   * @internal
   */
  static BROWSERS = {};

  /**
   * Fill {@link BROWSERS}
   *
   * Called in `init` hook.
   *
   * @internal
   */
  static registerDefault() {
    this.BROWSERS.items = pf1.applications.compendiumBrowser.ItemBrowser;
    this.BROWSERS.feats = pf1.applications.compendiumBrowser.FeatBrowser;
    this.BROWSERS.spells = pf1.applications.compendiumBrowser.SpellBrowser;
    this.BROWSERS.classes = pf1.applications.compendiumBrowser.ClassBrowser;
    this.BROWSERS.races = pf1.applications.compendiumBrowser.RaceBrowser;
    this.BROWSERS.bestiary = pf1.applications.compendiumBrowser.CreatureBrowser;
    this.BROWSERS.buffs = pf1.applications.compendiumBrowser.BuffBrowser;
  }

  /**
   * Initialize all {@link CompendiumBrowser}s found in {@link pf1.applications.compendiumBrowser}
   * and register them in {@link pf1.applications.compendiums}.
   */
  static initializeBrowsers() {
    const compendiums = pf1.applications.compendiums;
    for (const [id, cls] of Object.entries(this.BROWSERS)) {
      compendiums[id] = new cls();
    }
  }

  /**
   * Request indexes of all packs of a document type to be loaded.
   * This method should only ever be called as {@link CompendiumBrowser.getIndexes} to ensure Promises are properly bundled.
   *
   * @see {@link CompendiumBrowser.#indexingPromise}
   * @param {string[]} packNames - The names of the packs to load indexes for
   * @returns {Promise<void>} A `Promise` that resolves once all indexes have been loaded
   */
  static getIndexes(packNames = []) {
    const packs = packNames.map((name) => game.packs.get(name));
    const resultPromise = [];
    for (const pack of packs) {
      if (!this.#indexingPromises.has(pack.collection)) {
        this.#indexingPromises.set(pack.collection, pack.getIndex());
      }
      resultPromise.push(this.#indexingPromises.get(pack.collection));
    }
    return Promise.all(resultPromise).finally(() => {
      for (const pack of packs) {
        this.#indexingPromises.delete(pack.collection);
      }
    });
  }

  /**
   * Prepare indexing
   *
   * @abstract
   */
  static _prepareIndexing() {
    for (const containerPath of ["flags.pf1-next.container", "flags.pf1.container"]) {
      if (!CONFIG.Item.compendiumIndexFields.includes(containerPath)) {
        CONFIG.Item.compendiumIndexFields.push(containerPath);
      }
    }
  }

  /**
   * Map an entry from a compendium to the format used by the browser.
   *
   * @param {object | pf1.documents.ItemPF | pf1.documents.ActorPF} entry - The entry to map
   * @param {foundry.documents.collections.CompendiumCollection} pack - The compendium the entry is from
   * @returns {IndexEntry} The mapped entry
   */
  static _mapEntry(entry, pack) {
    const isDocument = entry instanceof foundry.abstract.Document;

    // NOTE: This decouples the entry from the compendium; it will no longer be refreshed automatically, but changes will stick
    const result = isDocument ? entry.toObject() : foundry.utils.deepClone(entry);

    /** @type {foundry.abstract.TypeDataModel} */
    const model = CONFIG[this.documentName].dataModels[entry.type];

    // Apply datamodel cleanup to get default values when missing
    if (model) result.system = model.cleanData(result.system);

    result.details = [];

    // Add `pack` related fields to allow filtering by pack and label display
    result.__pack = pack.collection;
    result.__packLabel = pack.metadata.label;
    result.__packType = pack.metadata.packageType;
    result.__packTypeLabel = _loc(`PF1.CompendiumBrowser.PackType.${result.__packType}`, {
      moduleName: result.__packType === "module" ? game.modules.get(pack.metadata.packageName)?.title : null,
    });
    result.__packTypeIcon = foundry.packages.PACKAGE_TYPES[result.__packType]?.icon || "";

    result.uuid ||= entry.uuid;

    // Prepare `__name` field for fuzzy search optimisation
    result.__name = fuzzysort.prepare(result.name.normalize("NFKD"));

    return result;
  }

  /**
   * Renders an array of results into HTML.
   *
   * @private
   * @param {IndexEntry[]} entries - The entries to render
   * @returns {Promise<string>} The rendered HTML
   */
  static async _renderEntries(entries) {
    return foundry.applications.handlebars.renderTemplate(this.ENTRY_TEMPLATE, { entries });
  }

  /**
   * @override
   * @hidden
   */
  get title() {
    return _loc("PF1.CompendiumBrowser.Title", { type: _loc(this.constructor.typeName) });
  }

  /**
   * Perform minimal preparation steps to initialize the compendium browser.
   * Add filters and determine which compendiums include data relevant to this browser.
   *
   * @protected
   */
  initialize() {
    this._initFilters();

    const fields = [];
    this._getAdditionalIndexFields(fields);
    const indexfields = CONFIG[this.constructor.documentName].compendiumIndexFields;
    for (const field of fields) {
      if (!indexfields.includes(field)) {
        indexfields.push(field);
      }
    }

    this._initPacks();
  }

  /**
   * @protected
   * @param {Array<string>} fields
   */
  _getAdditionalIndexFields(fields) {
    fields.push("flags.pf1-next.cache", "flags.pf1.cache");

    for (const filter of this.filters) {
      const af = filter.constructor.auxFields ?? [];
      fields.push(...af);
    }
  }

  /**
   * Initialize relevant filters.
   *
   * @protected
   */
  _initFilters() {
    this.filters?.clear();
    for (const cls of this.constructor.filterClasses) {
      if (!(cls.prototype instanceof BaseFilter)) {
        throw new TypeError(`Filter class ${cls.name} does not extend BaseFilter`);
      }
      const filter = new cls(this);
      if (this.filters.has(filter.id)) {
        console.error("PF1 | Filter ID conflict:", { a: this.filters.get(filter.id), b: filter });
      }
      this.filters.set(filter.id, filter);
      // Add all types handled by that filter to the browser's list of handled types
      for (const type of cls.handledTypes) this.handledTypes.add(type);
    }
  }

  /**
   * Determine which packs are relevant to this browser.
   *
   * @protected
   */
  _initPacks() {
    this.packs = game.packs.filter((pack) => this.isPackIncluded(pack));
    this._loadingInfo = {
      indexCount: this.packs.length,
      entryCount: this.packs.reduce(
        (acc, pack) => acc + pack.index.contents.filter((entry) => this.handledTypes.has(entry.type)).length,
        0,
      ),
    };
  }

  /**
   * Apply filter options passed to rendering
   *
   * @experimental
   * @internal
   * @param {object & {filters:Record<string, string>}} options - Render options with filters
   */
  _applyFilterOptions(options) {
    // Apply configured source filters only on first render, ignore for re-renders
    if (options.isFirstRender && !options.filters?.source) {
      const sourceFilters = [...game.settings.get(PF1CONST.SYSTEM_ID, "sources").sources];
      if (sourceFilters.length) {
        options.filters ??= {};
        options.filters.source = sourceFilters;
      }
    }

    if (!this.#ready) return;

    const { filters } = options;
    if (!filters) return;

    // Disable existing filters
    for (const filter of this.filters) {
      if (filter.constructor.persistent) continue;
      for (const choice of filter.choices) choice.active = false;
    }

    for (let [filterId, choices] of Object.entries(filters)) {
      if (!Array.isArray(choices)) choices = [choices];

      const filter = this.filters.get(filterId);
      if (!filter) {
        console.warn(`Filter "${filterId}" not found.`);
        continue;
      }

      for (const [key, choice] of filter.choices.entries()) {
        choice.active = choices.includes(key);
        if (choice.active) this.expandedFilters.add(filter.id);
      }
    }
  }

  /**
   * Check whether a compendium should be included in the browser.
   *
   * @param {foundry.documents.collections.CompendiumCollection} pack - The compendium to test
   * @returns {boolean} Whether the compendium should be included
   */
  isPackIncluded(pack) {
    const hiddenPacks = game.settings.get(PF1CONST.SYSTEM_ID, "hiddenCompendiums");

    // Only include enabled packs with the right document type made for PF1
    if (hiddenPacks.has(pack.collection)) return false;
    if (pack.documentName !== this.constructor.documentName) return false;
    if (pack.metadata.system !== game.system.id) return false;

    // Skip if pack is not visible to current user
    if (!pack.visible) return false;

    // Avoid unnecessarily adding packs that don't contain any relevant entries
    if (pack.index.filter((entry) => this.handledTypes.has(entry.type)).length === 0) return false;

    // Don't skip the compendium
    return true;
  }

  #semaphores = {
    setup: new foundry.utils.Semaphore(),
  };

  /**
   * Is indexing happening?
   *
   * @type {boolean}
   */
  get isIndexing() {
    return this.#semaphores.setup.remaining > 0;
  }

  /**
   * Perform the initial setup of the compendium browser.
   * This includes requesting the index of all relevant compendiums if necessary and preparing the filters.
   *
   * @returns {Promise<void>}
   */
  async setup() {
    if (this.isIndexing) return;
    return this.#semaphores.setup.add(this.#setup.bind(this));
  }

  async #setup() {
    this.#ready = false;
    this.entries?.clear();

    this.constructor._prepareIndexing();
    await CompendiumBrowser.getIndexes(this.packs.map((pack) => pack.collection));

    const entries = new Array(this.packs.map((p) => p.index.size).reduce((total, cur) => total + cur, 0));
    let i = 0;
    for (const pack of this.packs) {
      for (const entry of this.preparePackIndex(pack)) {
        entries[i++] = entry;
      }
    }
    entries.length = i; // clamp size

    for (const entry of this.generateWorldIndex()) {
      entries.push(entry);
    }

    // Sort. Does this accomplish anything actually?
    const collator = pf1.utils.i18n.sortCollator;
    entries.sort((a, b) => collator.compare(a.name, b.name));

    for (const entry of entries) {
      this.entries.set(entry.uuid, entry);
    }

    await Promise.all(this.filters.map((filter) => filter.setup()));
    this.#ready = true;
  }

  /**
   * Load a compendium's index to prepare it for browsing.
   *
   * @protected
   * @param {foundry.documents.collections.CompendiumCollection} pack - The compendium to load
   * @returns {MapIterator<IndexEntry>} The loaded index entries
   */
  preparePackIndex(pack) {
    return pack.index
      .values()
      .filter((entry) => this._filterEntry(entry, pack))
      .map((entry) => {
        try {
          return this.constructor._mapEntry(entry, pack);
        }
        catch (err) {
          Hooks.onError("CompendiumBrowser#_mapEntry", err, {
            msg: `${this.constructor.name} failed to map entry ${entry.name} [${entry._id}] from pack ${pack.collection}`,
            log: "error",
            entry,
            pack,
          });
          return null;
        }
      })
      .filter((entry) => entry !== null);
  }

  /**
   * @protected
   * @param {object | foundry.abstract.Document} entry
   * @returns {boolean}
   */
  _filterEntry(entry) {
    if (!this.handledTypes.has(entry.type)) return false;

    if (this.constructor.documentName === "Item" && pf1.documents.ItemPF.hasContainer(entry))
      return false;

    return true;
  }

  /**
   * Create pseudo-index of world documents
   *
   * @protected
   * @yields {object}
   */
  * generateWorldIndex() {
    const collectionId = getDocumentClass(this.constructor.documentName).collectionName;
    const collection = game[collectionId];

    const isActor = collection.documentName === "Actor";
    const isItem = !isActor;

    // Fake pack data
    const pack = {
      collection: "world",
      metadata: {
        label: collection.name,
        packageType: "world",
      },
      get(id) {
        return game.items.get(id);
      },
    };

    for (const entry of collection) {
      if (!this.handledTypes.has(entry.type)) continue;

      if (!entry.visible) continue;
      if (!this._filterEntry(entry, pack)) continue;

      if (!entry.testUserPermission(game.user, "LIMITED")) continue;

      // TODO: Make items not visible to players distinguish themselves in the UI for GM.

      try {
        const result = this.constructor._mapEntry(entry, pack);
        Object.defineProperties(result, {
          _document: {
            value: new WeakRef(entry),
          },
          document: {
            get() {
              return this._document?.deref();
            },
          },
        });
        if (isItem) {
          this._obfuscateItem(result, entry);
        }
        yield result;
      }
      catch (err) {
        Hooks.onError("CompendiumBrowser#_mapEntry", err, {
          msg: `${this.constructor.name} failed to map entry ${entry.name} [${entry.id}] from ${collectionId}`,
          log: "error",
          entry,
          pack: "world",
        });
      }
    }
  }

  /**
   * Obfuscate Physical Item information if unidentified
   *
   * @protected
   * @param {object} result
   * @param {pf1.documents.ItemPF} item
   */
  _obfuscateItem(result, item) {
    if (!item.isPhysical) return;
    if (item.system.identified) return;
    if (game.user.isGM) return;

    result.name = item.name;
    result.__name = fuzzysort.prepare(result.name.normalize("NFKD"));

    result.system.price = result.system.unidentified?.price ?? 0;

    switch (result.system.subType) {
      case "drug":
        result.system.subType = "pharmaceutical";
        break;
      case "poison":
        result.system.subType = "potion";
        break;
      case "wondrous":
        result.system.subType = "other";
        break;
    }

    delete result.system.cl;
  }

  /**
   * Get the current set of entries allowed by the filters.
   *
   * @returns {IndexEntry[]} The filtered entries
   */
  getFilteredEntries() {
    let entries = this.entries.contents;

    const activeFilters = this.filters.filter((filter) => filter.active);
    if (activeFilters.length > 0)
      entries = entries.filter((entry) => activeFilters.every((filter) => filter.applyFilter(entry)));

    if (!this.worldContent) {
      entries = entries.filter((entry) => entry.__packType !== "world");
    }

    if (this._query) {
      const collator = pf1.utils.i18n.sortCollator;

      entries = fuzzysort
        .go(this._query.normalize("NFKD"), entries, { key: "__name", threshold: 0.5 })
        .sort((a, b) => {
          // Sort by score first, then alphabetically by name
          if (a.score === b.score) return collator.compare(a.obj.name, b.obj.name);
          else return b.score - a.score;
        })
        .map((match) => match.obj);
    }
    else {
      pf1.utils.naturalSort(entries, this.constructor.sortOrders[this.sort.order].property, {
        ascending: this.sort.direction === "asc",
        numeric: this.constructor.sortOrders[this.sort.order].numeric,
      });
    }

    return entries;
  }

  /**
   * @override
   * @hidden
   */
  _configureRenderOptions(options) {
    super._configureRenderOptions(options);

    if (!options.isFirstRender) {
      // Omit root part for re-renders
      options.parts.findSplice((p) => p === "root");
    }
  }

  /** @type {"grid" | "list"} */
  #VIEW_MODE;

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    this._applyFilterOptions(options);

    context.id = this.id;

    context.worldContent = this.worldContent;

    context.query = this._query;
    context.filters = this.filters
      .filter((filter) => filter.hasChoices())
      .map((filter) => ({
        ...filter.getData(),
        collapsed: this.expandedFilters.has(filter.id) ? "" : "collapsed",
      }));

    context.sortOptions = Object.fromEntries(
      Object.entries(this.constructor.sortOrders).map(([key, value]) => [key, value.label]),
    );

    // Pass sort order/direction and assemble direction icon
    const sortSymbols = this.constructor.sortOrders[this.sort.order].numeric ? ["1", "9"] : ["a", "z"];

    const sortSymbol = this.sort.direction === "asc" ? `${sortSymbols[0]}-${sortSymbols[1]}` : `${sortSymbols[1]}-${sortSymbols[0]}`;

    context.sort = {
      ...this.sort,
      direction: this._query ? "relevance" : this.sort.direction,
      icon: this._query ? "fa-arrow-down-wide-short" : `fa-arrow-down-${sortSymbol}`,
    };

    if (this.#ready) {
      // Browser is set up, so we can render the entries
      this._entries = this.getFilteredEntries();
      context.entries = this._entries.slice(0, 100);
      context.itemCount = this.entries.size;
      context.filteredItemCount = this._entries.length;
    }
    else {
      // Browser is not set up, display a loading spinner
      context.loading = true;
      context.loadingInfo = this._loadingInfo;
    }

    this.#VIEW_MODE ??= game.settings.get(PF1CONST.SYSTEM_ID, "compendiumViewMode");
    context.viewMode = this.#VIEW_MODE;

    return context;
  }

  /**
   * @override
   * @hidden
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {HTMLElement} newElement
   * @param {HTMLElement} priorElement
   * @param {object} state
   */
  _preSyncPartState(partId, newElement, priorElement, state) {
    super._preSyncPartState(partId, newElement, priorElement, state);

    // Store caret position for search input
    if (state.focus) {
      /** @type {HTMLElement} */
      const focus = document.activeElement;
      this.element.contains(focus);
      if (focus instanceof HTMLInputElement && focus.type === "search") {
        state.focusRange = [focus.selectionStart, focus.selectionEnd];
      }
    }
  }

  /**
   * @override
   * @hidden
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {HTMLElement} newElement
   * @param {HTMLElement} priorElement
   * @param {object} state
   */
  _syncPartState(partId, newElement, priorElement, state) {
    super._syncPartState(partId, newElement, priorElement, state);

    // Restore caret position for search input
    if (state.focus && state.focusRange?.length === 2) {
      // BUG: Root element doesn't actually use newElement
      const newFocus = priorElement.querySelector(state.focus);
      if (newFocus instanceof HTMLInputElement && newFocus.type === "search") {
        const [start, end] = state.focusRange;
        newFocus.setSelectionRange(start, end);
      }
    }
  }

  /**
   * @override
   * @hidden
   */
  async _preRender(context, options) {
    clearTimeout(this.#purgeTimer);
    this.#purgeTimer = null;

    return super._preRender(context, options);
  }

  /**
   * @override
   * @hidden
   */
  _canRender(options) {
    // Prevent re-renders while indexing
    // options.isFirstRender is not available in v13 yet
    const isFirstRender = this.state <= ApplicationV2.RENDER_STATES.NONE;
    if (!isFirstRender && this.isIndexing) {
      console.debug("PF1 | Blocked compendium re-render during indexing");
      return false;
    }
  }

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this._startGlobalListeners();

    // If the browser is not set up yet, start the process and render again once it is done
    // Also preserve filters this render pass was started with
    if (!this.#ready) {
      this.setup().then(() => this.render({ filters: options.filters }));
      // No listeners have to be activated yet, so we can return here
      return;
    }

    const html = this.window.content;

    this._initDragDrop();

    this._initLazyScrolling(html);

    // Activate listeners for filters, allowing them to define their own
    for (const filterContent of html.querySelectorAll(".filter-content")) {
      const filter = this.filters.get(filterContent.closest(".filter").dataset.filterId);
      filter.activateListeners(filterContent);
    }

    html.querySelector(".directory-list").addEventListener("click", (event) => {
      this._onClickEntry(event);
    });

    for (const header of html.querySelectorAll(".filter>h3")) {
      header.addEventListener("click", (event) => {
        this._onFilterHeaderClick(event);
      });
    }

    html.querySelector("input[name=filter]")?.addEventListener("input", (event) => {
      this._onCustomSearchFilter(event);
    });

    new CONFIG.ux.ContextMenu(html, ".directory-item", this._getEntryContextOptions(), {
      jQuery: false, // Defaults to true on v13 still
      fixed: true,
    });
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#controller?.abort();
    this.#controller = null;

    clearTimeout(this.#purgeTimer);
    this.#purgeTimer = setTimeout(this.#purgeCache.bind(this), this.constructor.PURGE_DELAY);
  }

  /**
   * Purge internal cache, allowing it to be GCd.
   */
  #purgeCache() {
    console.debug(`PF1 | Purging compendium browser cache for ${_loc(this.constructor.typeName)}`);

    this.entries.clear();
    this._entries = null;
    this.#ready = false;
  }

  /* -------------------------------------------- */

  /**
   * Form Change Event
   *
   * @override
   * @hidden
   * @this {CompendiumBrowser}
   * @param {ApplicationFormConfiguration} _formConfig - The configuration of the form being changed
   * @param {Event} event - The triggering event
   */
  _onChangeForm(_formConfig, event) {
    switch (event.target.name) {
      case "sortOrder": {
        const select = event.target;
        const value = select.value;
        if (value in this.constructor.sortOrders) {
          this.sort.order = value;
          this.render();
        }
        else {
          console.warn(`Invalid sort order "${value}" selected for compendium browser.`);
        }
        break;
      }
      case "world":
        this.worldContent = event.target.checked;
        this.render();
        break;
    }
  }

  /* -------------------------------------------- */

  /**
   * Set display mode to grid
   */
  static _onChangeDisplayModeGrid() {
    this.#VIEW_MODE = "grid";
    this.render();
  }

  /* -------------------------------------------- */

  /**
   * Set display mode to list
   */
  static _onChangeDisplayModeList() {
    this.#VIEW_MODE = "list";
    this.render();
  }

  /* -------------------------------------------- */

  /**
   * Flip the current sort direction.
   *
   * @protected
   * @this {CompendiumBrowser}
   * @param {Event} _event The triggering event
   */
  static _onChangeSortDirection(_event) {
    this.sort.direction = this.sort.direction === "asc" ? "desc" : "asc";
    this.render();
  }

  /**
   * Clear singular filter
   *
   * @protected
   * @param {PointerEvent} event
   * @param {HTMLElement} button
   */
  static _onClearFilter(event, button) {
    event.stopPropagation();

    const filterId = button.closest("[data-filter-id]").dataset.filterId;

    this.filters.get(filterId).reset();

    // this.expandedFilters.delete(filterId); // Collapsing the category feels weird
    this.render();
  }

  /**
   * Store the current search filter query and re-render the application.
   *
   * @private
   * @param {Event} event - The originating change event
   */
  _onCustomSearchFilter(event) {
    event.preventDefault();

    this._query = event.target.value;

    this.#debounced.render();
  }

  /**
   * Handle a click on an entry in the compendium browser.
   *
   * @private
   * @param {Event} event - The originating click Event
   * @returns {Promise<void>}
   */
  async _onClickEntry(event) {
    const li = event.target.closest(".directory-item");
    if (!li) return;

    const { uuid } = li.dataset;
    const document = await fromUuid(uuid);
    return document.sheet.render(true, { focus: true });
  }

  /**
   * Get the set of ContextMenu options which should be used for the compendium browser's entries.
   *
   * @override
   * @hidden
   * @returns {object[]} - The Array of ContextMenu options
   */
  _getEntryContextOptions() {
    return [
      {
        label: "COMPENDIUM.ImportEntry",
        icon: '<i class="fa-solid fa-download"></i>',
        visible: (li) => {
          const entry = this.entries.get(li.dataset.uuid);
          if (entry.__packType === "world") return false;

          return getDocumentClass(this.constructor.documentName).canUserCreate(game.user);
        },
        onClick: async (event, li) => {
          const collection = game.collections.get(this.constructor.documentName);
          const uuid = li.dataset.uuid;
          const entry = this.entries.get(uuid);

          return collection.importFromCompendium(game.packs.get(entry.__pack), entry._id, {}, { renderSheet: true });
        },
      },
      {
        label: "PF1.CopyUuidToClipboard",
        icon: '<i class="fa-solid fa-id-badge"></i>',
        onClick: (event, li) => {
          const uuid = li.dataset.uuid;
          game.clipboard.copyPlainText(uuid);
          const label = _loc(getDocumentClass(this.constructor.documentName).metadata.label);
          ui.notifications.info("DOCUMENT.IdCopiedClipboard", { format: { label, type: "uuid", id: uuid } });
        },
      },
    ];
  }

  /**
   * @override
   * @hidden
   */
  _onDragStart(event, target) {
    const { uuid } = target.dataset;

    event.dataTransfer.setData(
      "text/plain",
      JSON.stringify({
        type: this.constructor.documentName,
        uuid,
      }),
    );

    if (this.window.windowId) return; // Don't do drag fade when detached
    const html = this.element;
    // Without the delay the following blocks the drag start
    setTimeout(() => html.classList.add("active-drag"), 0);
  }

  /**
   * Add global listeners
   *
   * Comprehensive listeners for ensuring the drag end event is caught.
   *
   * @internal
   */
  _startGlobalListeners() {
    this.#controller?.abort(); // Abort old listeners if they exist
    this.#controller = new AbortController();

    const boundReset = this._resetDragHide.bind(this);
    const signal = this.#controller.signal;

    document.addEventListener("visibilitychange", boundReset, { passive: true, capture: true, signal });
    document.body.addEventListener("dragend", boundReset, { passive: true, capture: true, signal });
    addEventListener("pointerup", boundReset, { passive: true, capture: true, signal });
  }

  _resetDragHide() {
    this.element?.classList.remove("active-drag");
  }

  /**
   * Handle a click on the reset filters button, resetting all filters to their default state.
   *
   * @private
   * @this {CompendiumBrowser}
   * @param {Event} _event - The originating click event
   */
  static _onClearAllFilters(_event) {
    for (const filter of this.filters) {
      filter.reset();
    }

    this.expandedFilters.clear();
    this.render();
  }

  /**
   * Handle a click on the refresh button, re-running the setup process,
   * and re-rendering the compendium browser afterwards.
   *
   * @private
   * @this {CompendiumBrowser}
   * @param {Event} _event - The originating click event
   * @param {HTMLElement} target
   */
  static async _onReloadPacks(_event, target) {
    // Ignore reload request if already indexing
    if (this.#ready === false || this.isIndexing) return;

    this.#ready = false;
    try {
      target.disabled = true;
      const t0 = performance.now();
      await this.#reloadPacks();
      const t1 = performance.now();
      const td = Math.floor(t1 - t0);

      ui.notifications.success("PF1.CompendiumBrowser.Reload.Complete", { format: { count: this.entries.size, ms: td } });
    }
    finally {
      target.disabled = false;
    }
  }

  async #reloadPacks() {
    this._initPacks();
    await this.setup();
    this.render();
  }

  /**
   * Handle a click on a filter's title to collapse or expand it.
   *
   * @private
   * @param {Event} event - The originating click event
   */
  async _onFilterHeaderClick(event) {
    if (event.target.dataset.action) return; // Ignore action buttons

    const { filterId } = event.target.closest(".filter").dataset;
    const filter = event.target.closest(".filter");
    const filterContents = filter.querySelector(".filter-content");

    if (this.expandedFilters.has(filterId)) {
      await pf1.utils.dom.slideUp(filterContents).finished;
      this.expandedFilters.delete(filterId);
      filter.classList.add("collapsed");
    }
    else {
      await pf1.utils.dom.slideDown(filterContents).finished;
      this.expandedFilters.add(filterId);
      filter.classList.remove("collapsed");
    }
  }

  #dragController;

  /**
   * @protected
   */
  _initDragDrop() {
    this.#dragController?.abort();
    this.#dragController = new AbortController();

    /** @type {HTMLElement} */
    const listing = this.element.querySelector(".directory-list");
    listing.addEventListener(
      "dragstart",
      (event) => {
        /** @type {HTMLElement} */
        const target = event.target;

        /** @type {HTMLElement} */
        const li = target.closest(".directory-item[data-uuid]");
        if (!listing?.contains(li)) return;

        this._onDragStart(event, li);

        event.stopPropagation();
      },
      { signal: this.#dragController.signal },
    );
  }

  /**
   * Initializes lazy loading of entries so that they are only rendered when close-ish to being visible.
   *
   * @private
   * @param {HTMLElement} html - The HTML element to initialize lazy loading for
   */
  _initLazyScrolling(html) {
    const listing = html.querySelector(".directory-list");

    const listEnd = listing.querySelector(".directory-bottom");
    if (listEnd) {
      new IntersectionObserver(
        async ([entry], observer) => {
          if (!entry.isIntersecting) return;

          // Append more entries to the list
          const currentCount = html.querySelectorAll(".directory-item").length;
          const newEntries = this._entries.slice(currentCount, currentCount + 50);
          if (newEntries.length === 0) {
            // No more entries to load with current filters
            observer.unobserve(listEnd);
          }
          else {
            const newHtml = await this.constructor._renderEntries(newEntries);
            listEnd.insertAdjacentHTML("beforebegin", newHtml);
          }
        },
        { root: html.querySelector(".directory-list"), rootMargin: "300px" },
      ).observe(listEnd);
    }
  }

  /**
   * @protected
   * @category Pack Cache
   * @this {CompendiumBrowser}
   * @param {PointerEvent} _event
   * @param {HTMLElement} _target
   */
  static async _onRegenerateCache(_event, _target) {
    let unlock = false;

    const someLocked = this.packs.some((p) => p.locked);

    if (someLocked) {
      unlock = await foundry.applications.api.DialogV2.confirm({
        id: "regenerate-compendium-cache-{id}",
        classes: ["pf1", "regenerate-compendium-cache"],
        window: {
          title: "PF1.CompendiumBrowser.Cache.LockedTitle",
          icon: "fa-solid fa-lock",
        },
        content: _loc("PF1.CompendiumBrowser.Cache.LockedPrompt"),
        modal: true,
      });

      if (unlock === null) return;
    }

    return this.#regenerateCache({ unlock });
  }

  /**
   * Generate Cache for all documents that are missing it.
   *
   * @internal
   * @category Pack Cache
   * @param {object} [options]
   * @param {boolean} [options.unlock] - Unlock compendiums as necessary
   */
  async #regenerateCache({ unlock = false } = {}) {
    const operations = [];

    const packCount = this.packs.length;

    const pm = ui.notifications.info("PF1.CompendiumBrowser.Cache.Collecting", { format: { count: packCount }, progress: true, pct: 0 });

    for (const [i, pack] of this.packs.entries()) {
      if (pack.collection === "world") continue;
      if (pack.locked && unlock === false) continue;

      /** @type {pf1.documents.ItemPF[] | pf1.documents.ActorPF[]} */
      const docs = await pack.getDocuments();

      const updates = [];

      for (const doc of docs) {
        const cache = doc.pack ? doc.system._getCompendiumCache?.() : null;
        if (cache) {
          // Skip if identical to existing data
          if (foundry.utils.isEmpty(foundry.utils.diffObject(doc.flags?.["pf1-next"]?.cache ?? {}, cache)))
            continue;

          updates.push({ _id: doc.id, flags: { [PF1CONST.SYSTEM_ID]: { cache } } });
        }
        // Remove cache
        else if (doc.flags?.["pf1-next"]?.cache || doc.flags?.pf1?.cache) {
          const clearFlags = {};
          if (doc.flags?.["pf1-next"]?.cache) clearFlags[PF1CONST.SYSTEM_ID] = { cache: _del };
          if (doc.flags?.pf1?.cache) clearFlags.pf1 = { cache: _del };
          updates.push({ _id: doc.id, flags: clearFlags });
        }
      }

      if (updates.length) {
        operations.push({
          action: "update",
          documentName: pack.documentName,
          updates,
          pack: pack.metadata.id,
          render: false,
        });
      }

      pm.update({
        pct: (i + 1) / packCount,
      });
    }

    if (operations.length === 0) {
      ui.notifications.info("PF1.CompendiumBrowser.Cache.NoCache", { localize: true });
      return;
    }

    this.#commitCache(operations);
  }

  /**
   * @category Pack Cache
   * @param operations
   */
  async #commitCache(operations) {
    const locked = operations
      .map((op) => game.packs.get(op.pack))
      .filter((pack) => pack.locked);

    const msg = ui.notifications.info("PF1.CompendiumBrowser.Cache.Recording", { localize: true });
    try {
      for (const pack of locked) {
        await pack.configure({ locked: false });
      }

      // TODO: Chunk the update operations
      await foundry.documents.modifyBatch(operations);
    }
    finally {
      // Re-apply locks
      for (const pack of locked) {
        await pack.configure({ locked: true });
      }
    }

    msg.remove();
    ui.notifications.success("PF1.CompendiumBrowser.Cache.Complete", { format: { compendium: _loc(this.constructor.typeName) } });

    this.#reloadPacks();
  }
}
