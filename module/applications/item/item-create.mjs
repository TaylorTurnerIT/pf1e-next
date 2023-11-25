import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";

const { Application, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Derivate of Foundry's Item.createDialog() functionality.
 */
export class ItemCreateDialog extends HandlebarsApplicationMixin(NoAutocomplete(Application)) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /**
   * Data supplied to dialog for creation
   *
   * @type {object}
   */
  initialData;

  /**
   * Data to create actual item from
   *
   * @type {object}
   */
  createData = {};

  constructor({ creationData = {}, ...options } = {}) {
    super(options);

    this.initialData = foundry.utils.deepClone(creationData);
    this._updateCreationData(this.initialData);
  }

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.createOptions ??= {};

    if (options.types) options.types = new Set(options.types);

    return options;
  }

  /**
   * @override
   * @hidden
   */
  get title() {
    return _loc("DOCUMENT.Create", { type: _loc("DOCUMENT.Item") });
  }

  getDefaultName() {
    const type = this.createData.type;
    const subType = this.createData.system?.subType;

    const { parent, pack } = this.options.createOptions;

    return Item.implementation.defaultName({ type, subType, pack, parent });
  }

  /**
   * Pack this item is being created in.
   *
   * @type {foundry.documents.collections.CompendiumCollection | void}
   */
  get pack() {
    const { pack: packId } = this.options.createOptions;
    return game.packs.get(packId);
  }

  /**
   * Get most common item type in pack.
   *
   * @type {string | void}
   */
  get packType() {
    const pack = this.pack;
    if (!pack) return;
    if (pack.index.size === 0) return;

    const typeCounts = Object.create(null);
    for (const e of pack.index) {
      typeCounts[e.type] ??= 0;
      typeCounts[e.type]++;
    }

    const types = Object.entries(typeCounts).sort((a, b) => a - b);
    const commonType = types[0];
    return commonType[0];
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "dialog",
    id: "create-item-{id}",
    form: {
      handler: this._onSubmit,
      closeOnSubmit: true,
    },
    window: {
      icon: "fa-regular fa-square-plus",
      contentTag: "form",
      contentClasses: ["standard-form", "dialog-form"],
      minimizable: false,
    },
    position: {
      height: "auto",
      width: 320,
    },
    classes: ["pf1", "dialog", "create-document", "create-item"],
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/widgets/item-create.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   *
   * @param {string} type - Item type
   * @returns {Record<string,string>|null} - Option mapping
   */
  getSubtypes(type) {
    switch (type) {
      case "class":
        return pf1.config.classTypes;
      case "race":
        return null;
      case "attack":
        return pf1.config.attackTypes;
      case "feat":
        return pf1.config.featTypes;
      case "weapon": {
        const subtypes = {};
        for (const [key, value] of Object.entries(pf1.config.weaponTypes)) {
          subtypes[key] = value._label;
        }
        return subtypes;
      }
      case "equipment": {
        const subtypes = {};
        for (const [key, value] of Object.entries(pf1.config.equipmentTypes)) {
          subtypes[key] = value._label;
        }
        return subtypes;
      }
      case "consumable":
        return pf1.config.consumableTypes;
      case "loot":
        return pf1.config.lootTypes;
      case "spell":
        return null;
      case "buff":
        return pf1.config.buffTypes;
      case "implant":
        return pf1.config.implantTypes;
      case "container":
        return null;
      case "ammo":
        return pf1.config.ammoTypes;
      default:
        return null;
    }
  }

  /**
   * Called by {@link _preparePartContext}
   *
   * @hidden
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} _options
   * @returns {object}
   */
  _prepareFormContext(context, _options) {
    const { parent, pack } = this.options.createOptions;

    let collection;
    if (!parent) {
      if (pack) collection = game.packs.get(pack);
      else collection = game.items;
    }

    // TODO: Visualize folder tree better
    // TODO: Respect visibility of folders?
    const folders = Object.fromEntries(
      (collection?._formatFolderSelectOptions() ?? []).map(({ id, name }) => [id, name]),
    );

    const createData = this.createData;

    let subtypes = this.getSubtypes(createData.type);
    if (!subtypes && createData.system?.subType !== undefined) delete createData.system.subType;
    if (subtypes) {
      const collator = pf1.utils.i18n.sortCollator;
      subtypes = Object.fromEntries(
        Object.entries(subtypes).sort(([_key0, label0], [_key1, label1]) => collator.compare(label0, label1)),
      );

      if (!subtypes[this.createData.system.subType]) {
        this.createData.system.subType = Object.keys(subtypes)[0];
      }
    }
    else {
      this.createData.system.subType = undefined;
    }

    const collator = pf1.utils.i18n.sortCollator;
    const types = Object.fromEntries(
      Object.entries(CONFIG.Item.typeLabels)
        .map(([key, label]) => [key, _loc(label)])
        .sort(([_key0, label0], [_key1, label1]) => collator.compare(label0, label1)),
    );

    delete types.base; // base is Foundry's unusable default
    delete types.spellcasting; // spellcasting profiles are largerly meaningless to create outside of actors

    if (this.options.types) {
      for (const type of Object.keys(types)) {
        if (!this.options.types.has(type)) delete types[type];
      }
    }

    context.name = createData.name;
    context.defaultName = this.getDefaultName(false);
    context.folder = createData.folder;
    context.type = createData.type;
    context.subtype = createData.system?.subType || null;
    context.typeHint = CONFIG.Item.typeHints?.[context.type];
    context.choices = {
      folders,
      types,
      subtypes,
    };

    if (Object.keys(folders).length === 0) delete context.choices.folders;

    return context;
  }

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    switch (partId) {
      case "footer":
        // Footer buttons
        context.buttons = [
          {
            type: "submit",
            icon: "fa-solid fa-check",
            label: _loc("DOCUMENT.Create", { type: _loc("DOCUMENT.Item") }),
          },
        ];
        break;
      case "form":
        this._prepareFormContext(context, options);
        break;
    }

    return context;
  }

  /**
   * @override
   * @hidden
   * @param {object} formConfig
   * @param {Event} event
   */
  _onChangeForm(formConfig, event) {
    this._updateCreationData(new foundry.applications.ux.FormDataExtended(event.currentTarget).object);

    super._onChangeForm(formConfig, event);

    // HACK: Don't re-render on input changes, we have no reactive elements for them.
    if (event.target instanceof HTMLInputElement) return;

    this.render({ parts: ["form"] });
  }

  /**
   * @internal
   * @param {object} data
   * @returns {typeof this.createData}
   */
  _updateCreationData(data = {}) {
    // Fill in default type based on pack contents or use default type
    data.type ||= this.packType || CONFIG.Item.defaultType;

    // If type does not match restrictions, assume first type is correct
    if (this.options.types && !this.options.types.has(data.type)) data.type = this.options.types.first();

    this.createData = foundry.utils.mergeObject(this.initialData, data, { inplace: false });

    this.createData.system ??= {};

    // Clean up data
    if (!data.folder && !this.initialData.folder) delete this.createData.folder;

    const subtypes = this.getSubtypes(this.createData.type);
    if (!subtypes) delete this.createData.system.subType;

    // HACK: Allows creating spellcasting config with invalid data
    if (data.type === "spellcasting") {
      this.createData.system.tag = "placeholder";
    }

    return this.createData;
  }

  /**
   * @override
   * @this {ItemCreateDialog}
   * @param {SubmitEvent} event
   * @param {HTMLFormElement} form
   * @param {FormDataExtended} formData
   */
  static async _onSubmit(event, form, formData) {
    const createData = this._updateCreationData(foundry.utils.expandObject(formData.object));
    createData.name ||= this.getDefaultName(false);

    if (!createData.folder) delete createData.folder;
    if (!createData.name?.trim()) {
      const { pack, parent } = this.options.createOptions;
      createData.name = this.defaultName({ type: createData.type, parent, pack });
    }

    const promise = Item.implementation.create(createData, { renderSheet: true, ...this.options.createOptions });

    this.#resolvers.resolve(promise);
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve(null);
  }

  /**
   * Wait for dialog to the resolved.
   *
   * @todo
   * - Refactor this to be normal prompt() override
   * - Handle template and context parameters as dictated by Foundry API
   *
   * @param {object} [options] Options to pass to the constructor.
   * @param {object} renderOptions - Options to render call
   * @returns {Promise<pf1.documents.ItemPF | null>} Created item or null.
   */
  static wait(options = {}, renderOptions = {}) {
    const app = new this(options);
    app.render({ ...renderOptions, force: true });
    return app.promise;
  }

  static waitPrompt(...args) {
    foundry.utils.logCompatibilityWarning(
      "pf1.applications.item.CreateDialog.waitPrompt() is deprecated in favor of pf1.applications.item.CreateDialog.wait()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );
    return this.wait(...args);
  }
}
