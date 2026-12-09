import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * An abstract class for a document selector application.
 *
 * @abstract
 * @hideconstructor
 */
export class AbstractDocumentSelector extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /**
   * The currently selected document ID or the array of selected document IDs if {@link #multiple} is enabled.
   *
   * @type {string | string[]}
   */
  #selected = this.options.selected;
  get selected() {
    if (this.#multiple && !Array.isArray(this.#selected)) {
      return this.#selected ? [this.#selected] : [];
    }
    return this.#selected;
  }

  /** @type {Map<string, foundry.abstract.Document>} */
  #map;

  /**
   * Declares if the selector allows multiple selections.
   *
   * @type {boolean}
   */
  #multiple = this.options.multiple;

  /**
   * Declares the maximum number of selections allowed.
   *
   * @type {number | undefined}
   */
  #maximum = this.options.maximum;

  /**
   * Number of selected entries
   *
   * @hidden
   * @type {number}
   */
  get selectedCount() {
    return this.selected.length;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    form: {
      handler: this._onSubmit,
      submitOnChange: false,
      closeOnSubmit: false,
    },
    classes: ["pf1", "document-selector", "standard-form"],
    window: {
      title: "PF1.Application.DocumentSelector.Title",
      minimizable: false,
      resizable: true,
    },
    position: {
      width: 350,
    },
    sheetConfig: false,
    ownershipConfig: false,
    // Custom configuration
    empty: true,
    multiple: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/apps/document-selector.hbs",
      scrollable: [".document-section-wrapper"],
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /** @type {foundry.applications.ux.SearchFilter} */
  #searchFilter = new foundry.applications.ux.SearchFilter({
    callback: this.#onSearchFilter.bind(this),
    contentSelector: ".document-section-wrapper",
    inputSelector: ".document-list-search input[type='search']",
  });

  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.selected ||= "";

    if (options.multiple && Array.isArray(options.selected)) {
      // Ensure selected is an array. Empty array in case empty string was provided.
      if (options.selected) options.selected = [options.selected];
      else options.selected = [];
    }

    return options;
  }

  /** @type {foundry.abstract.Document[]} */
  get documents() {
    return this.options.documents ?? [];
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    if (!this.#map) {
      this.#map = new Map();
      for (const doc of this.documents) {
        this.#map.set(doc.id, doc);
      }
    }

    const sections = await this._getSections();

    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];

      if (section.documents.length === 0) {
        sections.splice(i, 1);
        i--;
      }
    }

    // If we don't allow empty we need to select the first document if not provided
    if (!this.options.empty) {
      const firstDoc = sections[0].documents[0];
      // #selected could be either a string, an array or not defined
      if (this.multiple && this.selected.length === 0) {
        this.#selected = [firstDoc.id];
      }
      else {
        this.#selected ||= firstDoc.id;
      }
    }

    const selected = this.selected; // caching for performance
    // We add `selected` property to each document on `sections`
    for (const section of sections) {
      for (const doc of section.documents) {
        if (this.#multiple) {
          doc.selected = selected.includes(doc.id);
        }
        else {
          doc.selected = selected === doc.id;
        }
      }
    }

    return {
      document: this.document,
      searchTerm: this.#searchFilter.value,
      showSectionHeaders: sections.length > 1,
      sections,
      multiple: this.#multiple,
      type: this.#multiple ? "checkbox" : "radio",
      empty: {
        // Multi-select can just unselect all for same
        include: this.options.empty && !this.#multiple,
        document: {
          id: "",
          name: _loc("PF1.Application.DocumentSelector.None"),
          img: "icons/svg/cancel.svg",
        },
      },
      buttons: [{ type: "submit", label: "PF1.Select" }],
      ...(this.#multiple
        && this.#maximum && {
        selectionInfo: _loc("PF1.Application.DocumentSelector.SelectedCount", {
          count: this.selectedCount,
          max: this.#maximum,
        }),
      }),
    };
  }

  /* -------------------------------------------- */

  /**
   * Attach event listeners to the rendered application form.
   *
   * @override
   * @hidden
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#searchFilter.bind(this.element);
  }

  /**
   * @override
   * @hidden
   */
  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);

    /** @type {Array<HTMLInputElement>} */
    const selectedItems = event.currentTarget.querySelectorAll("input[name='selected']:checked");
    if (this.#multiple) {
      this.#selected = [...selectedItems].map((el) => el.value);
      this.render();
    }
    else {
      this.#selected = selectedItems[0]?.value;
    }
  }

  /* -------------------------------------------- */

  #onSearchFilter(event, query, rgx, content) {
    const empty = !query?.length;

    for (const section of content.querySelectorAll(":scope > .documents-section")) {
      const list = section.querySelector(":scope > .document-list");

      let hasVisible = false; // Has visible content, can't handle on CSS side
      for (const el of list.querySelectorAll(".document")) {
        if (empty) {
          el.hidden = false;
        }
        else {
          const doc = this.#map.get(el.dataset.documentId);
          if (!doc) continue;

          el.hidden = !rgx.test(doc.name);
        }
        hasVisible ||= !el.hidden;
      }

      if (empty) section.hidden = false;
      if (!hasVisible) section.hidden = true;
    }
  }

  /* -------------------------------------------- */

  /**
   * Get the list of sections to show in the selector. Categories are supposed
   * to have their permissions correctly applied and display error messages, if they
   * are not accessible.
   *
   * @abstract
   * @private
   * @returns {Promise<DocumentSelectorSection[]>}
   */
  async _getSections() {}

  /* -------------------------------------------- */

  /**
   * Submit the form selection and resolve the stored promise, if provided
   *
   * @private
   * @this {AbstractDocumentSelector}
   * @param {SubmitEvent} _event                   The originating form submission event
   * @param {HTMLFormElement} _form                The form element that was submitted
   * @param {FormDataExtended} formData           Processed data for the submitted form
   */
  static async _onSubmit(_event, _form, { object: _formData }) {
    // Resolve promise
    let result = this.selected;

    if (result && this.options.document) {
      if (this.#multiple) {
        result = this.selected.map((id) => this.#map.get(id));
        if (result.length === 0) result = false;
      }
      else {
        result = this.#map.get(result) || false;
      }

      if (!(result instanceof foundry.abstract.Document)) {
        result = await foundry.utils.fromUuid(result.uuid);
      }
    }

    this.#resolvers.resolve(result);

    this.close();
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    // Ensure promise is resolved.
    this.#resolvers.resolve(null);
  }

  /* -------------------------------------------- */

  /**
   * Render selector and wait for it to resolve.
   *
   * @param {object} options - Options
   * @returns {Promise<foundry.abstract.Document | string | null | false>} - Document or string for selected item, null if cancelled, or false or empty string if none were selected.
   */
  static wait(options) {
    const app = new this(options);
    app.render({ force: true });
    return app.promise;
  }
}

/**
 * @typedef {object} DocumentSelectorDocumentExtra
 * @property {string} [label] - The label of the property
 * @property {string} value - The value of the property
 */

/**
 * @typedef {object} DocumentSelectorDocument
 * @property {string} id - The document ID
 * @property {string} name - The document name
 * @property {string} img - The document image
 * @property {boolean} isOwner - Is the current user the owner of the document
 * @property {boolean} selected - Is the document selected
 * @property {DocumentSelectorDocumentExtra[]} extras - Additional document properties
 */

/**
 * @typedef {object} DocumentSelectorSection
 * @property {string} id - The section ID
 * @property {string} label - The section label
 * @property {DocumentSelectorDocument[]} documents - The documents in the section
 */
