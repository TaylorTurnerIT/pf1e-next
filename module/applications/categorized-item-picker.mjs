const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const SEARCH_RESULTS_CATEGORY_KEY = "__searchResults";

/**
 * Target selector for changes
 *
 * @hideconstructor
 */
export class CategorizedItemPicker extends HandlebarsApplicationMixin(ApplicationV2) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /**
   * Previously selected category and item
   *
   * @property {string} category Selected category.
   * @property {string} item Selected item in that category.
   * @type {object}
   */
  get selected() {
    return this.options.selected;
  }

  /**
   * Objects containing category and entry data.
   *
   * @type {PickerCategory[]}
   */
  get categories() {
    return this.options.categories;
  }

  #controller = new AbortController();

  /** @hidden */
  static DEFAULT_OPTIONS = {
    id: "categorized-item-picker-{id}",
    classes: ["pf1", "categorized-item-picker"],
    window: {
      icon: "fa-solid fa-object-group",
      minimizable: false,
      resizable: true,
    },
    position: {
      width: 480,
      height: 480,
    },
    actions: {
      select: this._onSelectEntry,
    },
  };

  /** @hidden */
  static PARTS = {
    dialog: {
      root: true,
      template: "systems/pf1-next/templates/widgets/categorized-item-picker.hbs",
    },
  };

  /** @type {foundry.applications.ux.SearchFilter} */
  #searchFilter = new pf1.ux.SearchFilterPF1({
    callback: this.#onSearchFilter.bind(this),
    contentSelector: ".entries",
    inputSelector: "input[type='search']",
  });

  /**
   * Open configured picker
   *
   * @param {object} options
   * @param {object} [options.selected]
   * @param {Array<object>} options.categories
   * @param {object} [options.render] - Optional render options
   * @returns {Promise<string | null>} - Selected option or null
   */
  static wait({ selected, categories, render, ...options } = {}) {
    const app = new this({ selected, categories, ...options });
    app.render({ ...render, force: true, focus: true });
    return app.promise;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    /** @type {PickerCategory[]} */
    const categories = [];

    for (const cat of this.categories) {
      cat.hidden = cat.validity.item === false;
      if (cat.hidden) continue;
      cat.active = cat.key === this.selected?.category;

      const entries = [];
      for (const entry of cat.items) {
        if (entry.validity.item === false) continue;

        // Mark entries as invalid if the category is invalid
        if (!cat.validity.valid) {
          entry.validity.category = false;
          entry.validity.valid = false;
        }

        entries.push({
          category: cat.key,
          active: this.selected?.item === entry.key,
          ...entry,
        });
      }

      // Has any valid choices
      cat.hasChoices = entries.some((i) => i.validity.valid);
      cat.hasVisibleChoices = entries.some((i) => i.validity.item !== false);

      if (!cat.hasVisibleChoices || !cat.hasChoices) continue;

      cat.items = entries;
      categories.push(cat);
    }

    /** @type { PickerCategory } */
    const searchResults = {
      key: SEARCH_RESULTS_CATEGORY_KEY,
      label: _loc("PF1.Filter.AllSearchResults"),
      items: categories.flatMap((category) => category.items.map((entry) => ({
        ...entry,
        label: `${category.label} - ${entry.label}`,
        searchText: entry.label,
      }))),
      active: false,
      hasChoices: true,
      hasVisibleChoices: true,
      validity: { valid: true, category: true },
    };

    if (searchResults.items.length) categories.unshift(searchResults);

    return { categories };
  }

  /* -------------------------------------------- */

  /**
   * Attach event listeners to the rendered application form.
   *
   * @override
   * @hidden
   * @param {ApplicationRenderContext} context      Prepared context data
   * @param {RenderOptions} options                 Provided render options
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#searchFilter.bind(this.element);

    const activeTab = this.tabGroups.primary;
    if (activeTab) {
      this.changeTab(activeTab, "primary", { force: true });
    }

    // Cancel dialog
    setTimeout(() => {
      document.addEventListener("click", this.events.cancel, { signal: this.#controller.signal });
    }, 10);
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve(null);

    this.#controller.abort();
    this.#controller = null;
  }

  events = {
    cancel: this._onCancel.bind(this),
  };

  _onCancel(event) {
    const isClickInside = this.element.contains(event.target);
    if (!isClickInside) this.close();
  }

  /**
   * Filter entries using the search query.
   *
   * @private
   * @param {KeyboardEvent} event
   * @param {string} query
   * @param {RegExp} rgx
   * @param {HTMLElement} content
   */
  #onSearchFilter(event, query, rgx, content) {
    const emptyQuery = !query?.length;
    const categoryElements = new Map(
      [...this.element.querySelectorAll(".category")].map((category) => [category.dataset.tab, category]),
    );

    for (const tab of content.querySelectorAll(".tab")) {
      let hasResults = false;

      for (const entry of tab.querySelectorAll(".entry")) {
        const matches = emptyQuery || rgx.test(entry.dataset.searchText ?? entry.textContent);
        entry.hidden = !matches;
        hasResults ||= matches;
      }

      categoryElements.get(tab.dataset.tab)?.classList.toggle(
        "no-results",
        tab.dataset.tab !== SEARCH_RESULTS_CATEGORY_KEY && !hasResults,
      );
    }

    const searchResultsCategory = categoryElements.get(SEARCH_RESULTS_CATEGORY_KEY);
    if (searchResultsCategory) {
      // hide the search results category if the search query is empty
      searchResultsCategory.hidden = emptyQuery;
    }

    const searchResultsTab = content.querySelector(`[data-tab="${SEARCH_RESULTS_CATEGORY_KEY}"]`);
    if (searchResultsTab) searchResultsTab.hidden = emptyQuery;
    const activeTab = content.querySelector(".tab.active");

    if (!emptyQuery && searchResultsTab) {
      // swap tab to search results tab if searching, the user can swap to a specific tab if they want
      this.changeTab(SEARCH_RESULTS_CATEGORY_KEY, "primary", { force: true });
      // HACK: Without yieldRender() the scroll into view can fail
      pf1.utils.yieldRender().then(() => {
        this.window.content.querySelector(`.category[data-tab="${SEARCH_RESULTS_CATEGORY_KEY}"]`)
          ?.scrollIntoView(); // BUG? Will repeatedly scroll up.
      });
    }
    else if (!activeTab || activeTab.dataset.tab === SEARCH_RESULTS_CATEGORY_KEY) {
      // Restore pre-selected or first tab
      const restoreTabId = this.selected?.category || this.categories[0].key;
      this.changeTab(restoreTabId, "primary");

      pf1.utils.yieldRender().then(() => {
        this.window.content.querySelector(`.category[data-tab="${restoreTabId}"]`)
          ?.scrollIntoView();
      });
    }
  }

  /**
   * @override
   * @hidden
   */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);

    this._setScrollPositions(); // Must not await
  }

  async _setScrollPositions() {
    await pf1.utils.yieldRender(); // Following has no effect otherwise

    const html = this.window.content;

    const category = html.querySelector(".category.active");
    if (!category) return;
    category.scrollIntoView({ block: "center", behavior: "instant" });

    html.querySelector(".tab.active .entry.pre-selected")
      ?.scrollIntoView({ block: "center", behavior: "instant" });
  }

  /* -------------------------------------------- */

  /**
   * Handle click on an entry.
   *
   * @private
   * @this {CategorizedItemPicker}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onSelectEntry(event, target) {
    this.#resolvers.resolve(target.dataset.value);

    this.close();
  }
}
