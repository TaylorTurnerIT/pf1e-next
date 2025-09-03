import fuzzysort from "fuzzysort";

const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * A specialized form used to select types.
 *
 * @property {object} attributes - The currently stored values for this trait selector
 * @property {string[]} attributes.standard - Standard choices
 * @property {string[]} attributes.custom - Custom choices
 */
export class ActorTraitSelector extends HandlebarsApplicationMixin(DocumentSheetV2) {
  /** @type {AbortController} */
  #controller;

  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @type {Map<string, object>} */
  #searchIndex;

  static DEFAULT_OPTIONS = {
    tag: "form",
    id: `trait-selector-{id}`,
    form: {
      handler: ActorTraitSelector._updateDocument,
      submitOnClose: false,
      submitOnChange: false,
      closeOnSubmit: false,
    },
    classes: ["pf1-v2", "trait-selector", "standard-form"],
    window: {
      icon: "fa-solid fa-list-check",
      minimizable: false,
      resizable: false,
    },
    position: {
      width: 320,
    },
    sheetConfig: false,
    actions: {
      deleteCustom: this._onDeleteCustom,
    },
  };

  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/trait-selector.hbs",
      scrollable: [".trait-list"],
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /** @type {foundry.applications.ux.SearchFilter} */
  #searchFilter = new foundry.applications.ux.SearchFilter({
    callback: this.#onSearchFilter.bind(this),
    contentSelector: ".trait-list",
    inputSelector: "input[type='search']",
  });

  /**
   * Include language agnostic ID in search.
   *
   * @type {boolean}
   */
  static SEARCH_INCLUDE_ID = true;

  /**
   * Collator for sorting
   *
   * @internal
   */
  _collator = pf1.utils.i18n.sortCollator;

  constructor(options) {
    super(options);

    // Enrich dialog identity
    this.options.classes.push(options.subject);

    // Get current values
    const keys = foundry.utils.getProperty(options.document.toObject(), this.attribute) ?? [];

    this.attributes = {
      standard: new Set(),
      custom: new Set(),
    };

    if (Array.isArray(keys)) {
      for (const key of keys) {
        if (this.options.choices[key]) this.attributes.standard.add(key);
        else this.attributes.custom.add(key);
      }
    }

    const searchIndex = new Map();

    for (const [id, label] of Object.entries(this.options.choices)) {
      searchIndex.set(id, {
        id: id,
        __id: fuzzysort.prepare(id.normalize("NFKD")),
        name: label,
        __name: fuzzysort.prepare(label.normalize("NFKD")),
      });
    }

    this.#searchIndex = searchIndex;
  }

  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    // Ensure uniqueness to target for trait selector
    options.uniqueId = `${options.document.uuid.replaceAll(".", "-")}-${options.subject}`;

    return options;
  }

  /* -------------------------------------------- */

  /**
   * @inheritDoc
   * @protected
   */
  async _preparePartContext(partId) {
    const editable = this.isEditable;

    switch (partId) {
      case "form": {
        const { standard, custom } = this.attributes;

        // Populate choices
        const choices = foundry.utils.deepClone(this.options.choices);
        for (const [k, v] of Object.entries(choices)) {
          choices[k] = {
            label: v,
            chosen: standard.has(k),
          };
        }

        return {
          editable,
          cssClass: editable ? "" : "locked",
          choices,
          hideSearch: Object.keys(choices).length < pf1.config.traitSelector.minChoicesForSearch,
          custom: Array.from(new Set(custom)),
          search: this.#searchFilter.query,
          hasCustom: this.options.hasCustom,
        };
      }
      case "footer": {
        if (!editable) return {}; // No update button if not editable

        return {
          buttons: [
            {
              type: "submit",
              label: this.document instanceof Actor ? "PF1.UpdateActor" : "PF1.UpdateItem",
              icon: "fa-regular fa-floppy-disk",
            },
          ],
        };
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Configure the title of the trait selector window
   *
   * @override
   * @type {string}
   */
  get title() {
    return `${this.options.title}: ${this.document.name}`;
  }

  /* -------------------------------------------- */

  /**
   * Return a reference to the target attribute
   *
   * @type {string}
   */
  get attribute() {
    return this.options.name;
  }

  /* -------------------------------------------- */

  /**
   * Split a given value based on the configured separator
   *
   * @param {string} value      The value to split
   * @returns {string[]}         The split values, with empty values filtered out
   */
  splitCustom(value) {
    return value
      .split(pf1.config.re.traitSeparator)
      .map((c) => c.trim())
      .filter((c) => !!c);
  }

  /* -------------------------------------------- */

  /**
   * Attach event listeners to the rendered application form.
   *
   * @param {ApplicationRenderContext} context      Prepared context data
   * @param {RenderOptions} options                 Provided render options
   * @protected
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#controller?.abort();
    this.#controller = new AbortController();

    const html = this.element.querySelector(".window-content");

    const editable = this.isEditable;

    this.#searchFilter.bind(this.element);

    // Custom tag handling
    // TODO: Consider transitioning to multi-select
    const customInput = html.querySelector("input[name='custom']");
    if (customInput && editable) {
      customInput.addEventListener("input", this._onCustomInput.bind(this), {
        passive: true,
        signal: this.#controller.signal,
      });
      customInput.addEventListener("keydown", this._onActiveCustomInput.bind(this), {
        signal: this.#controller.signal,
      });
    }

    this._markExternallySourcedChoices();
  }

  /**
   * Mark Choices from other sources
   *
   * @internal
   */
  _markExternallySourcedChoices() {
    const html = this.element.querySelector(".window-content");

    const attrib = foundry.utils.getProperty(this.document, this.attribute);

    // Find choices present on actor if this is item sheet
    const actor = this.document.actor;
    let actorAttrib;
    if (actor) {
      const actorPath = this.attribute.replace(/^system\./, "system.traits.");
      actorAttrib = foundry.utils.getProperty(this.document.actor, actorPath)?.total;
    }

    const allAttribs = new Set().union(attrib?.total ?? new Set()).union(actorAttrib ?? new Set());

    if (!allAttribs.size) return;

    const keys = new Set(attrib?.base);
    for (const key of allAttribs) {
      if (keys.has(key)) continue;

      /** @type {HTMLInputElement} */
      const el = html.querySelector(`input[name="choices.${key}"]`);
      if (!el) continue; // Probably custom choice
      if (!el.checked) {
        el.indeterminate = true;
        el.parentElement.dataset.tooltip = "PF1.OtherSource";
      }
    }
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);

    this.#controller?.abort();
    this.#controller = null;

    this.#resolvers.resolve(null);
  }

  /* -------------------------------------------- */

  /**
   * The event handler for custom field input.
   *
   * @internal
   * @param {Event} event         The originating input event
   * @returns {void}
   */
  _onCustomInput(event) {
    // Consume input if semicolon is inserted
    if (/;/.test(event.currentTarget.value)) {
      this._onChangeForm();
    }
  }

  /* -------------------------------------------- */

  /**
   * The event handler for active keystrokes on the input field.
   *
   * @internal
   * @param {Event} event         The originating keydown event
   * @returns {void}
   */
  _onActiveCustomInput(event) {
    if (event.isComposing) return;

    switch (event.key) {
      case "Enter": {
        event.preventDefault();
        this._onChangeForm();
        break;
      }

      case "Backspace": {
        if (event.currentTarget.value !== "") return;
        if (event.repeat) return; // Ignore when backspace is held down

        const last = this.element.querySelector(".custom-tags .custom-tag:last-of-type");
        if (!last) return;

        if (last.classList.contains("pre-delete")) {
          const tag = last.dataset.customTag;
          this.attributes.custom = new Set(this.attributes.custom.filter((t) => t !== tag));
          this.render();
        } else {
          last.classList.add("pre-delete");
        }
        break;
      }

      default:
        this.element.querySelector(".custom-tags .custom-tag:last-of-type")?.classList.remove("pre-delete");
        break;
    }
  }

  /* -------------------------------------------- */

  /**
   * Delete Custom Entry
   *
   * @private
   * @param {PointerEvent} event         The originating click event
   * @param {HTMLElement} target
   */
  static _onDeleteCustom(event, target) {
    const tag = target.dataset.customTag;

    this.attributes.custom.delete(tag);

    this.render();
  }

  /* -------------------------------------------- */

  /**
   * Run a search on the provided list of options.
   *
   * @internal
   * @param {KeyboardEvent} event
   * @param {string} query        The search string
   * @param {RegExp} rgx
   * @param {HTMLElement} content
   */
  #onSearchFilter(event, query, rgx, content) {
    const keys = ["__name"];
    if (this.constructor.SEARCH_INCLUDE_ID) keys.push("__id");

    const emptyQuery = !query?.length;

    for (const elem of content.querySelectorAll("li[data-choice]")) {
      const entry = this.#searchIndex.get(elem.dataset.choice);

      /** @type {HTMLElement} */
      const nameEl = elem.querySelector(".name");
      if (emptyQuery) {
        elem.classList.remove("search-mismatch");
        this._resetEntry(entry, nameEl);
        continue;
      }

      const match = this._onSearchEntry(query, entry, nameEl);

      elem.classList.toggle("search-mismatch", !match);
    }
  }

  /**
   * Test Single Search Entry for a Match
   *
   * @private
   * @param {string} query - Search query
   * @param {object} entry - Search entry to test against
   * @param {HTMLElement} nameEl - Name element
   * @returns {boolean} - True if matched, false otherwise
   */
  _onSearchEntry(query, entry, nameEl) {
    // Test name
    const nameResult = fuzzysort.single(query, entry.name);
    let idResult;
    if (nameResult) {
      nameEl.innerHTML = nameResult.highlight("<b>", "</b>"); // Highlight result
      entry._dirty = true;
      return true;
    }
    // Test against ID if no name matched
    else if (this.constructor.SEARCH_INCLUDE_ID) {
      this._resetEntry(entry, nameEl);

      idResult = fuzzysort.single(query, entry.id);
      return !!idResult;
    }

    return false;
  }

  /**
   * @private
   * @param {object} entry - Search entry
   * @param {HTMLElement} elem - Name element
   */
  _resetEntry(entry, elem) {
    if (entry._dirty) {
      elem.textContent = entry._name;
      entry._dirty = false;
    }
  }

  /* -------------------------------------------- */

  /**
   * The event handler for changes to form input elements
   *
   * @internal
   * @param {ApplicationFormConfiguration} formConfig   The configuration of the form being changed
   * @param {Event} event                               The triggering event
   * @returns {void}
   */
  _onChangeForm(formConfig, event) {
    const formData = {};
    new FormData(this.element).forEach((value, key) => (formData[key] = value));

    let { choices, custom, search } = foundry.utils.expandObject(formData);
    choices ??= {};

    choices = Object.entries(choices)
      .filter(([_, v]) => v)
      .map(([k]) => k);

    if (custom?.length) this.attributes.custom.add(...this.splitCustom(custom));

    this.attributes.standard = new Set(choices);
    this.render();
  }

  /* -------------------------------------------- */

  /**
   * Update the Actor object with new trait data processed from the form
   *
   * @private
   * @this {ActorTraitSelector}
   * @param {SubmitEvent} event                   The originating form submission event
   * @param {HTMLFormElement} form                The form element that was submitted
   * @param {FormDataExtended} formData           Processed data for the submitted form
   * @returns {Promise<void>}
   */
  static async _updateDocument(event, form, formData) {
    // Unregister this app from doc to avoid re-renders
    delete this.document.apps[this.appId];

    const { standard, custom } = this.attributes;
    const updateData = {
      [this.attribute]: [...standard.union(custom)],
    };

    this.document.update(updateData);

    this.#resolvers.resolve(true);

    this.close({ force: true });
  }
}
