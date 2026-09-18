const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Action Selector
 *
 * @hideconstructor
 */
export class ActionSelector extends HandlebarsApplicationMixin(DocumentSheetV2) {
  /** @hidden */
  static DEFAULT_OPTIONS = {
    classes: ["pf1", "action-selector"],
    window: {
      icon: "fa-solid fa-screwdriver-wrench",
      minimizable: false,
      resizable: false,
    },
    actions: {
      click: ActionSelector._onClickAction,
    },
    position: {
      width: 390,
    },
    sheetConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/action-select.hbs",
    },
  };

  /** @type {pf1.documents.ItemPF} */
  get item() {
    return this.document;
  }

  /**
   * @override
   * @hidden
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
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    return {
      actions: this.item.actions,
    };
  }

  /**
   * @hidden
   * @param {PointerEvent} event
   */
  static _onClickAction(event) {
    event.preventDefault();

    const target = event.target.closest("[data-action]");
    this.resolve(target.dataset?.id);
    this.close();
  }

  /**
   * @override
   * @hidden
   */
  _onClose(...args) {
    super._onClose(...args);
    this.resolve(null);
  }

  /**
   * @param {object} options - Options
   * @param {pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel>} options.document - Item to select action for.
   * @returns {Promise<pf1.documents.ChatMessagePF | object | void>} - Result of ItemPF.use() for selected action
   */
  static async open(options) {
    return new Promise((resolve) => {
      const selector = new this(options);
      selector.resolve = resolve;
      selector.render(true);
    });
  }
}
