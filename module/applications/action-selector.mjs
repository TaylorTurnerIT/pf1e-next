const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Action Selector
 *
 * @hideconstructor
 */
export class ActionSelector extends HandlebarsApplicationMixin(DocumentSheetV2) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    classes: ["pf1", "action-selector"],
    window: {
      icon: "fa-solid fa-screwdriver-wrench",
      minimizable: false,
      resizable: false,
    },
    actions: {
      selectAction: this._onSelectAction,
    },
    position: {
      width: 390,
    },
    sheetConfig: false,
    ownershipConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/apps/action-select.hbs",
    },
  };

  /** @type {pf1.documents.ItemPF} */
  get item() {
    return this.document;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  get title() {
    const item = this.item,
      actor = item.actor;

    if (actor)
      return _loc("PF1.Application.ActionSelector.Title.Default", { item: item.name, actor: actor.name });
    else
      return _loc("PF1.Application.ActionSelector.Title.NoActor", { item: item.name });
  }

  /**
   * Override to remove copyUuid and import options
   *
   * @override
   * @hidden
   * @category Foundry API
   */
  _getFrameButtons(options) {
    const buttons = super._getFrameButtons(options);

    return buttons.filter((b) => !["copyUuid", "importDocument"].includes(b.action));
  }

  /**
   * Override to remove attach/detach options
   *
   * @override
   * @hidden
   * @category Foundry API
   */
  _getHeaderControls() {
    const controls = super._getHeaderControls();

    return controls.filter((c) => !["attach", "detach"].includes(c.action));
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const defaultAction = this.item.defaultAction;

    const item = this.item,
      actor = item.actor;

    const enrichHTMLOptions = {
      secrets: actor?.isOwner ?? game.user.isGM,
      rollData: item.getRollData(),
      relativeTo: actor,
      evaluate: false,
    };

    const context = {
      actions: this.item.actions.map((action) => {
        const { name, id, img } = action;
        const isDefault = action === defaultAction;

        return {
          name,
          id,
          img,
          isDefault,
          action,
          disabled: false,
          text: null,
        };
      }),
    };

    for (const entry of Object.values(context.actions)) {
      if (entry.action.description) {
        entry.text = await CONFIG.ux.TextEditor.enrichHTML(entry.action.description, enrichHTMLOptions);
      }
    }

    return context;
  }

  /**
   * @hidden
   * @this {ActionSelector}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onSelectAction(event, target) {
    event.preventDefault();

    this.#resolvers.resolve(target.dataset.actionId);
    this.close();
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onClose(...args) {
    super._onClose(...args);
    this.#resolvers.resolve(null);
  }

  /**
   * @param {object} options - Options
   * @param {pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel>} options.document - Item to select action for.
   * @returns {Promise<pf1.documents.ChatMessagePF | object | void>} - Result of ItemPF.use() for selected action
   */
  static async open(options) {
    const app = new this(options);
    app.render(true);
    return app.promise;
  }
}
