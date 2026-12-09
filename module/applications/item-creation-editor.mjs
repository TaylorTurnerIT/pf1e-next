/**
 * Editor for Item Creation details.
 *
 * @hideconstructor
 */
export class ItemCreationEditor extends foundry.applications.api.HandlebarsApplicationMixin(
  foundry.applications.sheets.ItemSheet,
) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "item-creation-{id}",
    classes: ["pf1", "item-creation-editor", "standard-form"],
    position: {
      width: 600,
      height: "auto",
    },
    window: {
      resizable: true,
      minimizable: false,
      icon: "fa-solid fa-screwdriver-wrench",
    },
    form: {
      handler: this._onFormSubmit,
      submitOnChange: true,
      closeOnSubmit: false,
    },
    sheetConfig: false,
    ownershipConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      // TODO: Make this root part once Foundry handles them better
      // Ref: https://github.com/foundryvtt/foundryvtt/issues/13517 (check with v14)
      template: "systems/pf1-next/templates/apps/item-creation-editor.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  get title() {
    const label = `${_loc("PF1.ItemCreation.Title")} – ${this.item.name}`;
    const actor = this.actor;
    if (actor) return `${label} – ${actor.name}`;
    return label;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _getFrameButtons(options) {
    const buttons = super._getFrameButtons(options);

    return buttons.filter((button) => !["importDocument"].includes(button.action));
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

    const item = this.item;
    const system = item.system;

    context.uuid = item.uuid;

    context.fields = system.schema.fields.creation.fields;

    context.creation = system.creation;
    context.source = system.toObject().creation;

    context.placeholders = {
      dc: context.creation.dc ?? _loc("PF1.NonApplicable"),
    };

    context.choices = {
      currency: pf1.config.currencies,
    };
    // Protect against losing values defined by modules
    if (context.creation?.cost?.unit && !(context.creation.cost.unit in pf1.config.currencies)) {
      context.choices.currency[context.creation.cost.unit] = context.creation.cost.unit;
    }

    context.isMagical = system.cl > 0;

    return context;
  }

  /**
   * @this {ItemCreationEditor}
   * @param {Event} event
   * @param {HTMLElement} form
   * @param {object} formData
   * @returns {ReturnType<foundry.documents.Item["update"]>}
   */
  static async _onFormSubmit(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    return this.item.update(formData);
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve();
  }

  /**
   * Open editor application for defined document.
   *
   * @param {pf1.documents.ItemPF | pf1.documents.ActorPF} document - Item or Actor reference
   * @param {object} [options] - Options passed to the application
   * @returns {Promise<void>} - Promise that resolves once the dialog is closed.
   */
  static open(document, options = {}) {
    const app
      = Object.values(document.apps).find((app) => app instanceof this && app.object === document)
        ?? new this({ document, ...options });
    app.render({ force: true, focus: true });
    return app.promise;
  }
}
