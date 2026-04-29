import fuzzysort from "fuzzysort";

const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * A specialized form used to select types.
 */
export class TraitSelector extends HandlebarsApplicationMixin(DocumentSheetV2) {
  /** @type {AbortController} */
  #controller;

  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @type {Map<string, object>} */
  #searchIndex;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "trait-selector-{id}",
    form: {
      handler: this._updateDocument,
      submitOnChange: false,
      closeOnSubmit: false,
    },
    classes: ["pf1", "trait-selector", "standard-form"],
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

  /** @hidden */
  static PARTS = {
    form: {
      root: true,
      template: "systems/pf1/templates/apps/trait-selector.hbs",
      scrollable: [".trait-list"],
    },
  };

  /**
   * @override
   * @hidden
   */
  _syncPartState(partId, newElement, priorElement, state) {
    // HACK: Workaround for a bug in core root element handling for refocus
    // priorElement is not used in core anyway, so this only ensures the input is found correctly.
    // Check again with Foundry v14 if this is still necessary.
    super._syncPartState(partId, priorElement, priorElement, state);
  }

  /** @type {foundry.applications.ux.SearchFilter} */
  #searchFilter = new pf1.ux.SearchFilterPF1({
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

  trait;

  constructor(options) {
    super(options);

    this._initialize();
  }

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    // Enrich dialog identity
    options.classes.push(options.subject);

    // Ensure uniqueness to target for trait selector
    options.uniqueId = `${options.document.uuid.replaceAll(".", "-")}-${options.subject}`;

    return options;
  }

  /**
   * @hidden
   * @internal
   */
  _initialize() {
    // Get current values
    const keys = foundry.utils.getProperty(this.document.toObject(), this.path) ?? [];

    this.trait = {
      standard: new Set(),
      custom: new Set(),
    };

    if (Array.isArray(keys)) {
      for (const key of keys) {
        if (this.options.choices[key]) this.trait.standard.add(key);
        else this.trait.custom.add(key);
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

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   * @param {string} partId
   * @param {ReturnType<typeof this._prepareContext>} context
   * @param {object} options
   * @returns {Promise<object>}
   */
  async _preparePartContext(partId, context, options) {
    const editable = this.isEditable;

    switch (partId) {
      case "form": {
        const { standard, custom } = this.trait;

        // Populate choices
        const choices = foundry.utils.deepClone(this.options.choices);
        for (const [k, v] of Object.entries(choices)) {
          choices[k] = {
            label: v,
            selected: standard.has(k),
          };
        }

        return {
          editable,
          cssClass: editable ? "" : "locked",
          choices,
          hideSearch: Object.keys(choices).length < pf1.config.traitSelector.minChoicesForSearch,
          custom: [...new Set(custom)],
          search: this.#searchFilter.query,
          hasCustom: this.options.hasCustom,
        };
      }
    }

    return context;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    return `${this.options.title}: ${this.document.name}`;
  }

  /* -------------------------------------------- */

  /**
   * Data path to the trait
   *
   * @type {string}
   */
  get path() {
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
      .split(pf1.const.re.traitSeparator)
      .map((c) => c.trim())
      .filter((c) => !!c);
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

    const trait = foundry.utils.getProperty(this.document, this.path);

    // Find choices present on actor if this is item sheet
    /** @type {ActorPF} */
    let actor = this.document.actor;
    if (!actor && this.document instanceof Actor) actor = this.document;

    let actorTrait;
    // Special handling to get the same trait from actor
    if (actor) {
      let path = this.path;
      if (actor !== this.document) {
        path = this.path.replace(/^system\./, "system.traits.");
      }
      actorTrait = foundry.utils.getProperty(actor, path)?.total;
    }

    const allTraits = new Set().union(trait?.total ?? new Set()).union(actorTrait ?? new Set());
    if (allTraits.size === 0) return;

    const keys = new Set(trait?.base);

    for (const key of allTraits) {
      if (keys.has(key)) continue;

      /** @type {HTMLInputElement} */
      const el = html.querySelector(`[data-choice="${key}"] input[type="checkbox"]`);
      if (!el) continue; // Probably custom choice

      if (!el.checked) {
        el.indeterminate = true;
        el.parentElement.dataset.tooltip = "PF1.OtherSource";
      }
    }
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#controller?.abort();
    this.#controller = undefined;

    this.#resolvers.resolve();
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

  /**
   * @override
   * @hidden
   * @param {object} formConfig
   * @param {Event} event
   */
  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);

    const target = event.target;
    if (target instanceof HTMLInputElement && target.checked === false) {
      // Redo inherited marks if unchecking a choice
      this._markExternallySourcedChoices();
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

    /** @type {HTMLElement} */
    const target = event.target;
    switch (event.key) {
      case "Enter":
        event.preventDefault();
        if (target.value?.length) {
          this.trait.custom.add(...this.splitCustom(target.value));
          target.value = "";
        }
        this.render();
        break;
      case "Backspace": {
        if (event.target.value !== "") return;
        if (event.repeat) return; // Ignore when backspace is held down

        const last = this.element.querySelector(".custom-tags .custom-tag:last-of-type");
        if (!last) return;

        if (last.classList.contains("pre-delete")) {
          const tag = last.dataset.customTag;
          this.trait.custom = new Set(this.trait.custom.filter((t) => t !== tag));
          last.remove();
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
   * @this {TraitSelector}
   * @param {PointerEvent} event         The originating click event
   * @param {HTMLElement} target
   */
  static _onDeleteCustom(event, target) {
    const tag = target.dataset.customTag;

    this.trait.custom.delete(tag);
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
      elem.textContent = entry.name;
      entry._dirty = false;
    }
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _preClose(options) {
    await super._preClose(options);

    // Submit on close
    if (this.isEditable) await this.submit();
  }

  /**
   * Update the Actor object with new trait data processed from the form
   *
   * @private
   * @this {TraitSelector}
   * @param {SubmitEvent} event                   The originating form submission event
   * @param {HTMLFormElement} form                The form element that was submitted
   * @param {FormDataExtended} formData           Processed data for the submitted form
   * @returns {Promise<void>}
   */
  static async _updateDocument(event, form, formData) {
    let { choices, custom } = foundry.utils.expandObject(formData.object);

    choices = Object.values(choices ?? {})
      .filter((c) => c.selected)
      .map((c) => c.value);

    this.trait.standard = new Set(choices);

    const newData = this.trait.standard.union(this.trait.custom);

    // Check if this would actually change anything
    // Arrays are not diffed, so this can not be left to Foundry
    const oldData = foundry.utils.getProperty(this.document._source, this.path);
    if (new Set(oldData ?? []).equals(newData)) return;

    const updateData = {
      [this.path]: [...newData],
    };

    this._toggleDisabled(true);
    await this.document.update(updateData);
    this._toggleDisabled(false);
  }
}
