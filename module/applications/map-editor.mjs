const { Application, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * An application that allows the user to configure change flags on an item
 *
 * @hideconstructor
 */
export class MapEditor extends HandlebarsApplicationMixin(Application) {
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
    id: "map-editor-{id}",
    classes: ["pf1", "entry-selector", "data-editor", "map-data-editor"],
    position: {
      width: 600,
    },
    form: {
      handler: this.#onChange,
      submitOnChange: true,
    },
    window: {
      icon: "fa-solid fa-columns",
      minimizable: false,
      resizable: false,
    },
    actions: {
      addEntry: this.#onAddEntry,
      deleteEntry: this.#onDeleteEntry,
    },
    sheetConfig: false,
    ownershipConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/apps/map-editor.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = `${options.document.uuid.replaceAll(".", "-")}-${options.path.replaceAll(".", "-")}`;

    return options;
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

    const title = _loc(this.options.title);

    titleParts.unshift(title);

    return titleParts.join(" – ");
  }

  get fields() {
    return this.options.fields;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    if (this.document) {
      this.entries ??= foundry.utils.getProperty(this.document.toObject(), this.path) ?? {};
    }
    else {
      this.entries ??= { ...this.options.entries };
    }

    context.entries = this.entries;
    context.fields = this.fields;
    context.choices = this.choices;
    context.id = this.id;
    context.type = this.options.type || "text";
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
    this.entries[""] ??= "";

    this.render();
  }

  /**
   * @this {SetEditor}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onDeleteEntry(event, target) {
    const { key } = target.closest("[data-key]").dataset;

    delete this.entries[key];

    this.render();
  }

  static #onChange(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    this.entries = {};

    for (const entry of Object.values(formData)) {
      const key = pf1.utils.createTag(entry.key, { allowUpperCase: true });
      this.entries[key] = entry.value;
    }

    this.render();
  }

  _onClose(options) {
    super._onClose(options);

    delete this.entries[""];

    this.#resolvers.resolve({ ...this.entries });
  }

  static wait(options) {
    const app = new this(options);
    app.render({ force: true });
    return app.promise;
  }
}
