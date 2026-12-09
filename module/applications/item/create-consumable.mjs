const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class CreateConsumablePrompt extends HandlebarsApplicationMixin(ApplicationV2) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @type {pf1.documents.ItemPF<pf1.models.item.SpellModel>} */
  #document;
  get item() {
    return this.#document;
  }

  /** @type {object} */
  #itemData;

  /** @type {number} */
  cl;
  /** @type {number} */
  sl;
  /** @type {number} */
  uses;
  /** @type {boolean} */
  identified;

  /** @type {string} */
  get type() {
    return this.options.spellType || "arcane";
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["pf1", "create-consumable", "standard-form"],
    id: "create-consumable-{id}",
    window: {
      icon: "fa-solid fa-scroll",
    },
    position: {
      width: 420,
    },
    form: {
      submitOnChange: false,
      closeOnSubmit: false,
    },
    actions: {
      create: this._onCreate,
      scribe: this._onScribe,
    },
  };

  constructor(options) {
    super(options);

    this._initialize();
  }

  /** @hidden */
  _initialize() {
    const options = this.options;

    this.#document = options.document;
    this.#itemData = options.itemData;

    this.cl = options.cl ?? 1;
    this.sl = options.sl ?? 1;
    this.uses = options.uses ?? 50;
    this.identified = options.identified ?? true;
  }

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options = {}) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = options.actor?.uuid.replaceAll(".", "-") ?? "actorless";

    if (options.document) options.uniqueId += "-" + options.document.uuid.replaceAll(".", "-");
    else options.uniqueId += "-" + options.itemData._id + "-" + foundry.utils.randomID();

    return options;
  }

  /**
   * @override
   * @hidden
   */
  get title() {
    const name = this.#itemData.name;
    return _loc("PF1.Create.Item.Label", { name });
  }

  /** @hidden */
  static PARTS = {
    config: {
      template: "systems/pf1-next/templates/dialogs/create-consumable-config.hbs",
    },
    // Buttons & price preview
    // Custom to retain good layout alignment
    footer: {
      template: "systems/pf1-next/templates/dialogs/create-consumable-footer.hbs",
    },
  };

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
      case "config":
        return this._prepareMainContext(context, options);
      case "footer":
        return this._prepareFooterContext(context, options);
    }

    return context;
  }

  /**
   * @hidden
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {object}
   */
  async _prepareMainContext(context, options) {
    const itemData = this.#itemData;

    const { fields } = foundry.data;

    Object.assign(context, {
      name: itemData.name,
      sl: this.sl,
      cl: this.cl,
      uses: this.uses,
      isGM: game.user.isGM,
      spellType: this.type,
      identified: this.identified,
      fields: {
        sl: new fields.NumberField({ min: 0, integer: true }),
        cl: new fields.NumberField({ min: 1, integer: true }),
        uses: new fields.NumberField({ min: 0, max: 50, integer: true }),
        spellType: new fields.StringField({ choices: pf1.config.spellcasting.kind }),
        identified: new fields.BooleanField(),
        unidentifiedName: new fields.StringField(),
        materialPrice: new fields.NumberField({
          min: 0,
          initial: itemData.system.materials?.gpValue ?? 0,
        }),
        material: new fields.StringField({
          initial: itemData.system.materials?.value || _loc("PF1.NonApplicable"),
        }),
      },
    });

    return context;
  }

  /**
   * Get price for consumable type
   *
   * Rounds to standard currency precision
   *
   * @param {"wand" | "potion" | "scroll" | "scribe"} type
   * @returns {number}
   */
  _getPrice(type) {
    const overrides = {
      sl: this.sl,
      cl: this.cl,
      uses: this.uses,
    };

    return CONFIG.Item.dataModels.spell.getConsumablePrice(this.#itemData, type, overrides);
  }

  /**
   * @hidden
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {object}
   */
  _prepareFooterContext(context, options) {
    context.previewLabel = `PF1.Currency.Inline.${pf1.config.currency.standard}`;

    context.buttons = [
      {
        default: true,
        action: "create",
        type: "potion",
        icon: "fa-solid fa-flask",
        label: "PF1.Create.Item.potion.Label",
        preview: {
          price: this._getPrice("potion"),
          get formattedPrice() {
            return `<b>${this.price}</b>`;
          },
          tooltip: pf1.config.spellCosts.potion.hint,
        },
      },
      {
        action: "create",
        type: "wand",
        icon: "fa-solid fa-wand-magic-sparkles",
        label: "PF1.Create.Item.wand.Label",
        preview: {
          price: this._getPrice("wand"),
          get formattedPrice() {
            return `<b>${this.price}</b>`;
          },
          tooltip: pf1.config.spellCosts.wand.hint,
        },
      },
      {
        action: "create",
        type: "scroll",
        icon: "fa-solid fa-scroll",
        label: "PF1.Create.Item.scroll.Label",
        preview: {
          price: this._getPrice("scroll"),
          get formattedPrice() {
            return `<b>${this.price}</b>`;
          },
          tooltip: pf1.config.spellCosts.scroll.hint,
        },
      },
    ];

    if (this.options.allowSpell) {
      context.buttons.push({
        action: "scribe",
        type: "scribe",
        icon: "fa-solid fa-hand-sparkles",
        label: "TYPES.Item.spell",
        preview: {
          price: this._getPrice("scribe"),
          get formattedPrice() {
            return `<b>${this.price}</b>`;
          },
          tooltip: pf1.config.spellCosts.scribe.hint,
        },
      });
    }

    return context;
  }

  /**
   * @override
   * @hidden
   * @param {object} options
   * @param {Event} event
   */
  _onChangeForm(options, event) {
    super._onChangeForm(options, event);

    switch (event.target.name) {
      case "cl":
        this.cl = Math.max(1, event.target.valueAsNumber || 1);
        this.render({ parts: ["footer"] });
        break;
      case "sl":
        this.sl = Math.max(0, event.target.valueAsNumber || 0);
        this.render({ parts: ["footer"] });
        break;
      case "uses":
        this.uses = event.target.valueAsNumber || 0;
        this.render({ parts: ["footer"] });
        break;
      case "identified":
        this.identified = event.target.checked;
        break;
    }
  }

  _disableForm() {
    for (const el of this.form.elements) {
      el.disabled = true;
    }
  }

  /**
   * Create Potion
   *
   * @protected
   * @this {CreateConsumablePrompt}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onCreate(event, target) {
    const overrides = new foundry.applications.ux.FormDataExtended(target.form, { readonly: false }).object;

    this._disableForm();

    const result = {
      type: target.dataset.type,
      overrides,
    };

    this.#resolvers.resolve(result);

    this.close({ force: true });
  }

  /**
   * Create Spell
   *
   * @protected
   * @this {CreateConsumablePrompt}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onScribe(event, target) {
    this._disableForm();

    this.#resolvers.resolve(false);

    this.close({ force: true });
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve(null);
  }

  static wait({ position, ...options } = {}) {
    const app = new this(options);
    app.render({ position, force: true });
    return app.promise;
  }
}
