/**
 * @typedef {object} CategorizedItem
 * @property {string} key - The key of the item.
 * @property {string} [label] - The label of the item.
 * @property {string} [icon] - The icon of the item.
 */

/**
 * @typedef {object} CategorizedItemCategory
 * @property {string} key - The key of the category.
 * @property {string} label - The label of the category.
 * @property {CategorizedItem[]} items - All the items associated with this category.
 */

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Target selector for changes
 */
export class CategorizedItemPicker extends HandlebarsApplicationMixin(ApplicationV2) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /**
   * Previously selected category and item
   *
   * @type {object}
   * @property {string} category Selected category.
   * @property {string} item Selected item in that category.
   */
  #selected;

  /**
   * Objects containing category and item data.
   *
   * @type {CategorizedItemCategory[]}
   */
  #categories;

  #controller = new AbortController();

  /** @hidden */
  static DEFAULT_OPTIONS = {
    classes: ["pf1-v2", "categorized-item-picker"],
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
      item: this._onClickItem,
    },
  };

  /** @hidden */
  static PARTS = {
    dialog: {
      template: "systems/pf1/templates/widgets/categorized-item-picker.hbs",
    },
  };

  /**
   * @param options
   * @hidden
   */
  constructor(options) {
    super(options);

    this.#selected = options.selected;
    this.#categories = options.categories;
  }

  /**
   * Open configured item picker
   *
   * @param {object} options
   * @param {object} options.selected
   * @param options.categories
   * @param {object} [options.render] - Optional render options
   * @returns {Promise<string|null>} - Selected option or null
   */
  static wait({ selected, categories, render, ...options } = {}) {
    const app = new this({ selected, categories, ...options });
    app.render({ ...render, force: true, focus: true });
    return app.promise;
  }

  /**
   * Objects containing category and item data.
   *
   * @type {CategorizedItemCategory[]}
   */
  get categories() {
    return this.#categories;
  }

  /* -------------------------------------------- */

  /**
   * @hidden
   * @override
   */
  async _prepareContext(options) {
    const categories = [];

    for (const cat of this.categories) {
      cat.hidden = cat.validity.item === false;
      if (cat.hidden) continue;
      cat.active = cat.key === this.#selected?.category;

      const categoryItems = [];
      for (const item of cat.items) {
        if (item.validity.item === false) continue;

        // Mark items as invalid if the category is invalid
        if (!cat.validity.valid) {
          item.validity.category = false;
          item.validity.valid = false;
        }

        categoryItems.push({
          category: cat.key,
          active: this.#selected?.item === item.key,
          ...item,
        });
      }

      // Has any valid choices
      cat.hasChoices = categoryItems.some((i) => i.validity.valid);
      cat.hasVisibleChoices = categoryItems.some((i) => i.validity.item !== false);

      if (!cat.hasVisibleChoices || !cat.hasChoices) continue;

      cat.items = categoryItems;
      categories.push(cat);
    }

    return {
      categories,
    };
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

    // Cancel dialog
    setTimeout(() => {
      document.addEventListener("click", this.events.cancel, { signal: this.#controller.signal });
    }, 10);
  }

  /**
   * @hidden
   * @override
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
   * @hidden
   * @override
   * @this {CategorizedItemPicker}
   */
  async _onFirstRender(context, options) {
    // Scrolling doesn't do anything without the delay
    requestAnimationFrame(() => {
      // Scroll previously  selected option into view
      this.element
        .querySelector(".window-content .pre-selected")
        ?.scrollIntoView({ block: "center", behaviour: "instant" });
    });
  }

  /* -------------------------------------------- */

  /**
   * Handle click on an item.
   *
   * @private
   * @this {CategorizedItemPicker}
   * @param {Event} event
   * @param {HTMLElement} target
   */
  static _onClickItem(event, target) {
    this.#resolvers.resolve(target.dataset.value);

    this.close();
  }
}
