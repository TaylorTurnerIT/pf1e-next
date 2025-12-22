const { Application, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * An application that allows the user to configure change flags on an item
 *
 * @hideconstructor
 */
export class SetEditor extends HandlebarsApplicationMixin(Application) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @type {string} */
  get path() {
    return this.options.path;
  }

  get document() {
    return this.options.document;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "set-editor-{id}",
    classes: ["pf1-v2", "set-data-editor", "data-editor", "standard-form"],
    position: {
      width: 300,
    },
    form: {
      handler: this.#onChange,
      submitOnChange: true,
    },
    window: {
      icon: "fa-solid fa-tags",
      minimizable: false,
      resizable: false,
    },
    actions: {
      addEntry: this.#onAddEntry,
      deleteEntry: this.#onDeleteEntry,
    },
    sheetConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/set-editor.hbs",
    },
  };

  /**
   * The options for the datalist element.
   *
   * @type {Array<string, string> | Record<string, string> | undefined}
   */
  choices;

  entries;

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = `${options.document.uuid.replaceAll(".", "-")}-${options.path.replaceAll(".", "-")}`;

    return options;
  }

  /**
   * Prepares datalist options.
   *
   * @see https://developer.mozilla.org/docs/Web/HTML/Element/datalist
   *
   * @internal
   * @hidden
   * @returns {Promise<Array<string, string> | Record<string, string>>}
   */
  async _initializeDatalist() {
    if (this.options.datalist === false) return;

    if (!this.options.path || this.options.choices) {
      return this.options.choices ?? [];
    }

    if (!this.document) return [];

    /**
     * List of packs based on the Document type
     *
     * @type {CompendiumCollection[]}
     */
    const packs = game.packs.filter((p) => p.metadata.type === this.document.documentName);

    const entries = [];

    // TODO: Add progress bar for slow fetches
    for (const pack of packs) {
      const packDocuments = await pack.getIndex({ fields: ["system.subType", this.options.path] });

      /**
       * Some documents such as {@link pf1.documents.item.ItemFeatPF} rely on the item.type to set the subType
       * so we need to check whether the subType exists on the document and match it.
       *
       * The function {@link pf1.utils.isItemSameSubGroup} does not support index entries so this function is
       * necessary.
       *
       * @param {Document} document - The document to check.
       * @returns {boolean} Whether the document has a matching subType
       */
      const documentSubTypeMatch = (document) => {
        let subType = document.system.subType;
        // TODO: Determine default subtype better
        subType ||= CONFIG[document.documentName].dataModels[document.type].cleanData().subType;

        if (!subType) return true;
        return this.document.system.subType === subType;
      };

      entries.push(
        ...packDocuments.filter((document) => document.type === this.document.type && documentSubTypeMatch(document))
      );
    }

    let choices = new Set();
    for (const entry of entries) {
      const options = foundry.utils.getProperty(entry, this.options.path);
      if (options === undefined) continue;

      // TODO: Support non-array data
      for (const opt of options) choices.add(opt);
    }

    const collator = pf1.utils.i18n.sortCollator;
    choices = [...choices].sort((a, b) => collator.compare(a, b));

    // TODO: Support non-array data
    const choiceMap = {};
    for (const choice of choices) {
      choiceMap[choice] = choice;
    }

    return choiceMap;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  get title() {
    const item = this.document;
    const actor = item?.actor;

    const titleParts = [];
    if (item) titleParts.push(item.name);
    if (actor) titleParts.push(actor.name);

    const title = game.i18n.localize(this.options.title);

    titleParts.unshift(title);

    return titleParts.join(" – ");
  }

  /* -------------------------------------------- */

  /**
   * @hidden
   * @override
   */
  async _preRender(context, options) {
    await super._preRender(context, options);
    this.choices ??= await this._initializeDatalist();
  }

  /**
   * @hidden
   * @override
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    if (this.document) {
      this.entries ??= foundry.utils.getProperty(this.document.toObject(), this.path) ?? [];
    } else {
      this.entries ??= [...this.options.entries];
    }

    context.entries = this.entries;
    context.choices = this.choices;
    context.rootId = this.id;

    context.editable = this.isEditable;

    return context;
  }

  get isEditable() {
    const doc = this.document;
    if (doc) {
      if (!doc.testUserPermission(game.user, "OWNER")) return false;
      if (doc.pack) return game.packs.get(doc.pack)?.locked !== true;
    }
    return true;
  }

  /**
   * @this {SetEditor}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onAddEntry(event, target) {
    this.entries.push("");

    this.render();
  }

  /**
   * @this {SetEditor}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onDeleteEntry(event, target) {
    const index = parseInt(target.closest("[data-index]").dataset.index);

    this.entries.splice(index, 1);

    this.render();
  }

  static #onChange(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    for (const [index, value] of Object.values(formData).entries()) {
      this.entries[index] = value;
    }
  }

  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve([...this.entries]);
  }

  static wait(options) {
    const app = new this(options);
    app.render({ force: true });
    return app.promise;
  }
}
