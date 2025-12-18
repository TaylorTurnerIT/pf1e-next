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
      sources: new fields.SetField(new fields.StringField({ blank: false }), {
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
  /** @hidden */
  static DEFAULT_OPTIONS = {
    actions: {
      toggleAll: this._onToggleAll,
    },
    configKey: "sources",
    phraseKey: "PF1.Application.Settings.Sources",
    model: SourcesConfigModel,
    window: {
      icon: "fa-solid fa-filter",
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/settings/sources.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /** @type {SearchFilter} */
  #searchFilter = new foundry.applications.ux.SearchFilter({
    callback: this.#onSearchFilter.bind(this),
    contentSelector: ".sources-list",
    inputSelector: 'input[name="search"]',
  });

  /**
   * Filter the list of sources based on the search query (name or ID).
   *
   * @param {Event} event - The originating change event.
   * @param {string} query - The search query.
   * @param {RegExp} rgx - The search regex.
   * @param {HTMLElement} content - The content element.
   *
   * @protected
   */
  #onSearchFilter(event, query, rgx, content) {
    for (const labelEl of content.querySelectorAll("multi-checkbox label.checkbox")) {
      const checkboxEl = labelEl.firstChild;
      const sourceName = labelEl.textContent;
      const sourceId = checkboxEl.value;
      labelEl.classList.toggle("hidden", !rgx.test(sourceName) && !rgx.test(sourceId));
    }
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
    const multiCheckboxInput = this.element.querySelector(".sources-list multi-checkbox[name=sources]");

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
    this.#searchFilter.bind(this.element);
  }
}
