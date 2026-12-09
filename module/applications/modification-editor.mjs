import * as mods from "@models/item/modifications/_module.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

/**
 * Modification Editor
 *
 * @hideconstructor
 */
export class ModificationEditor extends HandlebarsApplicationMixin(ApplicationV2) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @type {pf1.documents.ItemPF} */
  get document() {
    return this.options.document;
  }

  /** @type {pf1.models.item.modifications.abstract.BaseModification} */
  get mod() {
    if (this.options.key) return this.document.system.mods[this.options.key];
    return null;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "modification-editor-{id}",
    window: {
      icon: "fa-solid fa-puzzle-piece",
      contentClasses: ["standard-form"],
      resizable: true,
      minimizable: false,
    },
    position: {
      height: 520,
      width: 420,
    },
    classes: ["pf1", "modification-editor"],
    form: {
      handler: this._onSave,
    },
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static PARTS = {
    main: {
      template: "systems/pf1-next/templates/apps/modification-editor.hbs",
    },
    fields: {
      template: null,
      templates: [mods.MagicQuality.TEMPLATE, mods.WeaponModification.TEMPLATE, mods.ArmorModification.TEMPLATE],
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  get title() {
    const parts = [this.document.name];

    if (this.options.key) {
      const c = this.document.system.mods[this.options.key];
      parts.unshift(_loc("PF1.Modification.Edit"), `${c.name} [${this.options.key}]`);
    }
    else {
      parts.unshift(_loc("PF1.Modification.Create"));
    }

    if (this.document.actor) parts.push(this.document.actor.name);

    return parts.join(" – ");
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    const modId = options.key ?? `create-${foundry.utils.randomID()}`;

    options.uniqueId = `${options.document.uuid.replaceAll(".", "-")}-${modId}`;

    return options;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    const type = this.mod?.type ?? this.#PENDING?.type ?? "basic";
    const model = this.document.system.getFieldForProperty("mods").element.types[type].model;
    parts.fields.template = model.TEMPLATE;

    return parts;
  }

  /**
   * Pending Modification update data
   */
  #PENDING;

  #defaultType() {
    return Object.keys(this.document.system.getFieldForProperty("mods").element.types)[0];
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    this.#PENDING ??= this.mod?.toObject() ?? { type: this.#defaultType() };

    const schema = this.document.system.getFieldForProperty("mods").element.types[this.#PENDING.type];

    Object.assign(context, {
      id: this.id,
      key: this.options.key,
      disabled: {
        type: !!this.options.key,
      },
      mod: this.#PENDING,
      schema,
      fields: {
        string: new foundry.data.fields.StringField(),
        html: new foundry.data.fields.HTMLField(),
      },
      choices: {
        types: this.options.types,
        price: pf1.utils.currency.types(),
      },
      units: {
        weight: pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs,
      },
      converted: {
        weight: null,
      },
      buttons: [
        {
          icon: "fa-solid fa-save",
          label: "PF1.Save",
          type: "submit",
          default: true,
        },
      ],
    });

    if ("weight" in schema.fields) {
      context.converted.weight = pf1.utils.convertWeight(this.#PENDING.weight);
    }

    return context;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onChangeForm(config, event) {
    super._onChangeForm(config, event);

    const { name } = event.target;
    if (name) {
      let { value } = event.target;
      if (event.target.type === "number") value = parseFloat(value);

      // TODO: Generalize
      if (name === "weight") value = pf1.utils.convertWeightBack(value);

      foundry.utils.setProperty(this.#PENDING, name, value);

      if (name === "type") this.render();
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve(null);
  }

  /**
   * @protected
   * @this {ModificationEditor}
   * @param {SubmitEvent} event
   * @param {HTMLFormElement} target
   * @param {foundry.applications.ux.FormDataExtended} formData
   */
  static _onSave(event, target, formData) {
    formData = foundry.utils.expandObject(formData.object);
    foundry.utils.mergeObject(this.#PENDING, formData);

    this.#resolvers.resolve(this.#PENDING);

    this.close();
  }

  /**
   * @protected
   * @param {object} options
   * @param {string} [options.key] - Modification key
   * @param {Array} options.types - Array of type choices
   * @param {pf1.documents.ItemPF} options.document
   * @param {object} [renderOptions]
   * @returns {Promise<object | null>}
   */
  static async wait(options, renderOptions) {
    const app = new this(options);
    app.render(true, renderOptions);
    return app.promise;
  }
}
