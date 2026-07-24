const { Application, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * An application that allows the user to configure change flags on an item
 *
 * @hideconstructor
 */
export class SetEditor extends HandlebarsApplicationMixin(Application) {
  /**
   * Internal ID for drag events
   */
  #MAGIC_ID = "_setEditorDrag";

  /**
   * @type {string[]}
   */
  entries;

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
    classes: ["pf1", "set-data-editor", "data-editor", "standard-form"],
    position: {
      width: 360,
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
   * @hidden
   * @internal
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
     * @type {foundry.documents.collections.CompendiumCollection<pf1.documents.ItemPF>[]}
     */
    const packs = game.packs.filter((p) => p.metadata.type === this.document.documentName);

    const entries = [];

    // TODO: Add progress bar for slow fetches
    for (const pack of packs) {
      const packDocuments = await pack.getIndex({ fields: ["system.subType", this.options.path] });
      const documentName = pack.documentName;

      /**
       * Some item types such as {@link pf1.models.item.FeatModel Feats} rely on the item.type to set the subType
       * so we need to check whether the subType exists on the document and match it.
       *
       * The function {@link pf1.utils.isItemSameSubGroup} does not support index entries so this function is
       * necessary.
       *
       * @param {object} entry - The index entry to check.
       * @returns {boolean} Whether the document has a matching subType
       */
      const entrySubTypeMatch = (entry) => {
        let subType = entry.system?.subType;
        // TODO: Determine default subtype better
        subType ||= CONFIG[documentName].dataModels[entry.type].cleanData().subType;

        if (!subType) return true;
        return this.document.system.subType === subType;
      };

      entries.push(
        ...packDocuments.filter((document) => document.type === this.document.type && entrySubTypeMatch(document)),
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
   * @override
   * @hidden
   */
  async _preRender(context, options) {
    await super._preRender(context, options);
    this.choices ??= await this._initializeDatalist();
  }

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    new foundry.applications.ux.DragDrop.implementation({
      dragSelector: "tr[data-index] .grip",
      callbacks: {
        dragstart: this.#onDragStart.bind(this),
        drop: this.#onDrop.bind(this),
      },
    }).bind(this.element);
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    if (this.document) {
      this.entries ??= foundry.utils.getProperty(this.document.toObject(), this.path) ?? [];
    }
    else {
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

  /**
   * @param {DragEvent} event
   */
  #onDragStart(event) {
    // TODO: Prettify the drag. This includes the deletion control
    event.dataTransfer.setDragImage(event.target.parentElement, 10, 10);

    const index = parseInt(event.target.parentElement.dataset.index);
    const value = this.entries[index];

    const dragData = {
      _event: this.#MAGIC_ID,
      index,
      value,
      appId: this.id,
    };

    event.dataTransfer.setData("application/json", JSON.stringify(dragData));
  }

  /**
   *
   * @param {DragEvent} event
   */
  #onDrop(event) {
    const types = new Set(event.dataTransfer.types);

    // Raw text
    if (types.has("text/plain")) {
      const text = event.dataTransfer.getData("text/plain");
      // Don't accept weirdly long text.
      if (text?.length < 60) {
        this.entries.push(text);
        this.render();
      }
      return;
    }

    // JSON
    let data;
    if (types.has("application/json")) {
      data = event.dataTransfer.getData("application/json");
      data = JSON.parse(data);
      if (data._event !== this.#MAGIC_ID) return; // Ignore unsupported data drags
    }
    else {
      return; // Invalid drop
    }

    const index = parseInt(event.toElement.closest("[data-index]")?.dataset.index);
    // Same app drag: re-order
    if (data.appId === this.id) {
      if (!Number.isFinite(index)) return;

      const entry = this.entries.findSplice((v) => v === data.value);
      if (entry) this.entries.splice(index, 0, entry);
    }
    // Drag from another app, insert
    else {
      this.entries.splice(index, 0, data.value);
    }

    this.render();
  }

  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve([...new Set(this.entries)]);
  }

  static wait(options) {
    const app = new this(options);
    app.render({ force: true });
    return app.promise;
  }
}
