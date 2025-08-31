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

  /**
   * Current search filter
   *
   * @internal
   */
  _searchFilter = "";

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

    const searchIndex = [];
    for (const [id, label] of Object.entries(this.options.choices)) {
      searchIndex.push({
        id,
        _id: fuzzysort.prepare(id.normalize("NFKD")),
        _name: fuzzysort.prepare(label.normalize("NFKD")),
      });
    }
    this._searchIndex = searchIndex;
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
          search: this._searchFilter,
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

    const html = this.element.querySelector(".window-content");

    // Search handling
    const search = html.querySelector("input[type='search']");
    if (search) {
      search.addEventListener("input", (ev) => this._onSearch(ev.currentTarget.value), { passive: true });
      search.addEventListener("change", (ev) => this._onSearch(ev.currentTarget.value), { passive: true });
      this._onSearch(this._searchFilter);
    }

    const editable = this.isEditable;

    // Disable form if not editable
    if (!editable) {
      for (const el of html.querySelectorAll(":is(input,button)")) {
        el.disabled = true;
      }
    }

    // Custom tag handling
    const customInput = html.querySelector("input[name='custom']");
    if (customInput && editable) {
      customInput.addEventListener("input", this._onCustomInput.bind(this), { passive: true });
      customInput.addEventListener("keydown", this._onActiveCustomInput.bind(this));
      this.element.querySelectorAll(".custom-tags .custom-tag > a[data-action='delete']").forEach((el) => {
        el.addEventListener("click", this._deleteCustomTag.bind(this), { passive: true });
      });
    }

    // Mark choices gained from other sources as indeterminate
    const attrib = foundry.utils.getProperty(this.document, this.attribute);

    // Find choices present on actor if this is item sheet
    const actor = this.document.actor;
    let actorAttrib;
    if (actor) {
      const actorPath = this.attribute.replace(/^system\./, "system.traits.");
      actorAttrib = foundry.utils.getProperty(this.document.actor, actorPath)?.total;
    }

    const allAttribs = new Set().union(attrib?.total ?? new Set()).union(actorAttrib ?? new Set());

    if (allAttribs.size) {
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
   * The event handler for deleting a custom tag.
   *
   * @internal
   * @param {Event} event         The originating click event
   * @returns {void}
   */
  _deleteCustomTag(event) {
    const elem = event.currentTarget;
    const tag = elem.dataset.customTag;
    this.attributes.custom.delete(tag);
    this.render();
  }

  /* -------------------------------------------- */

  /**
   * Run a search on the provided list of options.
   *
   * @internal
   * @param {string} query        The search string
   * @returns {void}
   */
  _onSearch(query) {
    query = query?.normalize("NFKD");
    this._searchFilter = query;

    const keys = ["_name"];
    if (this.constructor.SEARCH_INCLUDE_ID) keys.push("_id");

    const matches = query
      ? fuzzysort
          .go(query, this._searchIndex, { keys, threshold: 0.5 })
          .sort((a, b) => {
            // Sort by score first, then alphabetically by name
            if (a.score !== b.score) return b.score - a.score;
            else return this._collator.compare(a.obj.name, b.obj.name);
          })
          .map((r) => r.obj.id)
      : null;

    const els = this.element.querySelectorAll(".trait-list li");
    for (const el of els) {
      el.classList.toggle("search-mismatch", query && !matches.includes(el.dataset.choice));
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

    this._searchFilter = search;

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
    this.close({ force: true });
  }
}
