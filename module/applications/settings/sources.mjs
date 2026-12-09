import fuzzysort from "fuzzysort";

import { AbstractSettingsApplication } from "@root/applications/settings/abstract/abstract-settings.mjs";

/**
 * Sources settings data model
 *
 * @hideconstructor
 */
export class SourcesConfigModel extends foundry.abstract.DataModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;
    return {
      sources: new fields.SetField(new fields.StringField({ blank: false, required: true })),
    };
  }
}

/**
 * An application that lets the user select the sources that are allowed to be imported into the game.
 *
 * @hideconstructor
 */
export class SourcesConfig extends AbstractSettingsApplication {
  static PRELOAD = false;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    configKey: "sources",
    phraseKey: "PF1.Application.Settings.Sources",
    model: SourcesConfigModel,
    classes: ["source-config"],
    window: {
      icon: "fa-solid fa-filter",
    },
    actions: {
      toggleAll: this._onToggleAll,
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/settings/sources.hbs",
      scrollable: [".sources-list"],
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  _onChangeForm(formConfig, event) {
    if (event.target.type === "search") return; // Omit search input from abstract settings default behaviour
    super._onChangeForm(formConfig, event);
  }

  /** @type {SearchFilter} */
  #searchFilter = new pf1.ux.SearchFilterPF1({
    callback: this.#onSearchFilter.bind(this),
    contentSelector: ".sources-list",
    inputSelector: 'input[type="search"]',
  });

  /**
   * Filter the list of sources based on the search query (name or ID).
   *
   * @param {Event} event - The originating change event.
   * @param {string} query - The search query.
   * @param {RegExp} rgx - The search regex.
   * @param {HTMLElement} content - The content element.
   */
  #onSearchFilter(event, query, rgx, content) {
    let matches = 0;
    for (const labelEl of content.querySelectorAll("multi-checkbox label.checkbox")) {
      const checkboxEl = labelEl.firstElementChild;
      const id = checkboxEl.value;

      const matched = this._onSearchEntry(id, query, labelEl);

      labelEl.classList.toggle("hidden", !matched);
      if (matched) matches++;
    }

    this.window.content.querySelector(".no-matches").classList.toggle("hidden", matches > 0);
  }

  /**
   * Test Single Search Entry for a Match
   *
   * @private
   * @param {string} id - Entry ID
   * @param {string} query - Search query
   * @param {HTMLElement} el - Name element
   * @returns {boolean} - True if matched, false otherwise
   */
  _onSearchEntry(id, query, el) {
    const name = this.#SOURCES[id];

    this._resetEntry(id, el);
    if (!query) return true;

    // Test name
    const nameResult = fuzzysort.single(query, name);

    if (nameResult) {
      const node = [...el.childNodes].at(-1);
      node.innerHTML = nameResult.highlight("<b>", "</b>");
      return true;
    }

    // Test against ID if no name matched
    return !!fuzzysort.single(query, id);
  }

  /**
   * @private
   * @param {string} id
   * @param {HTMLElement} elem - Name element
   */
  _resetEntry(id, elem) {
    /** @type {Text} */
    const node = [...elem.childNodes].at(-1);
    // Replace pure text node with something more viable for formatting
    if (node.nodeType === Node.TEXT_NODE) {
      const formattedNode = document.createElement("span");
      formattedNode.textContent = this.#SOURCES[id];
      node.replaceWith(formattedNode);
    }
    // Otherwise clear the contents of the node
    else {
      node.textContent = this.#SOURCES[id];
    }
  }

  /**
   * Select / Unselect all sources.
   *
   * @protected
   * @param {PointerEvent} event - The originating click event
   * @param {HTMLElement} _target - the capturing HTML element which defined a [data-action]
   */
  static _onToggleAll(event, _target) {
    event.preventDefault();

    /** @type {HTMLElement} */
    const multiCheckboxInput = this.element.querySelector('[name="sources"]');

    const allChecked = multiCheckboxInput.value.length === pf1.registry.sources.size;
    // Adding sources to multi-checkbox value
    multiCheckboxInput.value = allChecked ? [] : pf1.registry.sources.map((source) => source.id);
  }

  // We transform source registry into [{label: object.label, value: object.id}, ...] so options property can be used
  #SOURCES = pf1.registry.sources.getLabels();
  #CHOICES = Object.entries(this.#SOURCES).map(([id, label]) => ({ label, value: id }));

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
    context = await super._preparePartContext(partId, context);

    if (partId === "form") {
      context.allChecked = context.settings.sources?.size === pf1.registry.sources.size;
      context.options = this.#CHOICES;
      context.appId = this.id;
    }

    return context;
  }

  /**
   * @override
   * @hidden
   */
  async _onRender(context, options) {
    super._onRender(context, options);

    // Bind search filter
    this.#searchFilter.bind(this.window.content);
  }

  _tearDown(options) {
    super._tearDown(options);

    this.#CHOICES = null;
    this.#SOURCES = null;
  }
}
