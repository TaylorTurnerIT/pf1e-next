import { AbstractSettingsApplication } from "@app/settings/abstract-settings.mjs";

/**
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
      sources: new fields.SetField(new fields.StringField({ blank: false, required: true }), {
        required: false,
      }),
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
      template: "systems/pf1/templates/settings/sources.hbs",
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
      const checkboxEl = labelEl.firstChild;
      const sourceName = labelEl.textContent;
      const sourceId = checkboxEl.value;
      const matched = rgx.test(sourceName) || rgx.test(sourceId);
      labelEl.classList.toggle("hidden", !matched);
      if (matched) matches++;
    }

    this.element.querySelector(".window-content .no-matches").classList.toggle("hidden", matches > 0);
  }

  /**
   * Select / Unselect all sources.
   *
   * @param {PointerEvent} event - The originating click event
   * @param {HTMLElement} _target - the capturing HTML element which defined a [data-action]
   *
   * @protected
   */
  static _onToggleAll(event, _target) {
    event.preventDefault();

    /** @type {HTMLElement} */
    const multiCheckboxInput = this.element.querySelector('[name="sources"]');

    const allChecked = multiCheckboxInput.value.length === pf1.registry.sources.size;
    // Adding sources to multi-checkbox value
    multiCheckboxInput.value = allChecked ? [] : pf1.registry.sources.map((source) => source.id);
  }

  /**
   * @hidden
   * @override
   */
  async _preparePartContext(partId, context) {
    context = await super._preparePartContext(partId, context);
    if (partId !== "form") return context;

    // We transform source registry into [{label: object.label, value: object.id}, ...] so options property can be used
    const choices = Object.entries(pf1.registry.sources.getLabels()).map(([id, label]) => ({ label, value: id }));

    Object.assign(context, {
      allChecked: context.settings.sources?.size === pf1.registry.sources.size,
      options: choices,
    });

    context.appId = this.id;

    return context;
  }

  /**
   * @hidden
   * @override
   */
  async _onRender(context, options) {
    super._onRender(context, options);

    // Bind search filter
    this.#searchFilter.bind(this.element.querySelector(".window-content"));
  }
}
