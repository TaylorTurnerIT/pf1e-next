const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * An abstract class for a document selector application.
 *
 * @abstract
 */
export class AbstractDocumentSelector extends HandlebarsApplicationMixin(ApplicationV2) {
  /**
   * The currently selected document ID
   *
   * @type {string}
   */
  #selected;
  get selected() {
    return this.#selected;
  }

  /** @type {Map<string, foundry.abstract.Document>} */
  #map;

  #promise;
  #resolve;

  static DEFAULT_OPTIONS = {
    tag: "form",
    form: {
      handler: this._onSubmit,
      submitOnClose: false,
      submitOnChange: false,
      closeOnSubmit: false,
    },
    classes: ["pf1-v2", "document-selector", "standard-form"],
    window: {
      title: "PF1.Application.DocumentSelector.Title",
      minimizable: false,
      resizable: true,
    },
    position: {
      width: 350,
    },
    sheetConfig: false,
    empty: "",
  };

  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/document-selector.hbs",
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

  constructor({ selected, ...options }) {
    if (options?.title) {
      foundry.utils.logCompatibilityWarning("AbstractDocumentSelector options title property is deprecated", {
        since: "PF1 v11",
        until: "PF1 v12",
      });
      options.window ??= {};
      options.window.title = options.title;
      delete options.title;
    }

    super(options);

    const { resolve, promise } = Promise.withResolvers();
    this.#promise = promise;
    this.#resolve = resolve;
    this.#selected = selected || "";
  }

  get promise() {
    return this.#promise;
  }

  /** @type {foundry.abstract.Document[]} */
  get documents() {
    return this.options.documents ?? [];
  }

  /* -------------------------------------------- */

  /**
   * @inheritDoc
   * @internal
   */
  async _prepareContext() {
    if (!this.#map) {
      this.#map = new Map();
      for (const doc of this.documents) {
        this.#map.set(doc.id, doc);
      }
    }

    const sections = await this._getSections();

    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];

      if (!section.documents.length) {
        sections.splice(i, 1);
        i--;
        continue;
      }

      if (!this.options.empty) {
        this.#selected ||= section.documents[0]?.id;
      }
    }

    return {
      document: this.document,
      selected: this.#selected,
      searchTerm: this.#searchFilter.value,
      showSectionHeaders: sections.length > 1,
      sections,
      empty: {
        include: this.options.empty,
        document: {
          id: "",
          name: game.i18n.localize("PF1.Application.DocumentSelector.None"),
          img: "icons/svg/cancel.svg",
        },
      },
      buttons: [{ type: "submit", label: "PF1.Select" }],
    };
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

    this.#searchFilter.bind(this.element);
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
        } else {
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
   * @this {ChangeEditor}
   * @param {SubmitEvent} _event                   The originating form submission event
   * @param {HTMLFormElement} _form                The form element that was submitted
   * @param {FormDataExtended} formData           Processed data for the submitted form
   * @private
   */
  static _onSubmit(_event, _form, { object: formData }) {
    this.#selected = formData.selected;

    // Resolve promise
    let result = this.selected || "";

    if (result && this.options.document) {
      result = this.#map.get(result) || false;
    }

    this.#resolve(result);

    this.close();
  }

  _onClose(options) {
    super._onClose(options);

    // Ensure promise is resolved.
    this.#resolve(null);
  }

  /* -------------------------------------------- */

  /**
   * Render selector and wait for it to resolve.
   *
   * @param {object} options - Options
   * @returns {Promise<foundry.abstract.Document|string|null|false>} - Document or string for selected item, null if cancelled, or false or empty string if none were selected.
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
 * @property {DocumentSelectorDocumentExtra[]} extras - Additional document properties
 */

/**
 * @typedef {object} DocumentSelectorSection
 * @property {string} id - The section ID
 * @property {string} label - The section label
 * @property {DocumentSelectorDocument[]} documents - The documents in the section
 */
