const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Change Editor
 *
 * @since PF1 v10
 * @hideconstructor
 */
export class ChangeEditor extends HandlebarsApplicationMixin(DocumentSheetV2) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "change-editor-{id}",
    form: {
      handler: this._onSubmit,
      submitOnChange: true,
      closeOnSubmit: false,
    },
    classes: ["pf1", "change-editor"],
    window: {
      icon: "fa-solid fa-pen-clip",
      contentClasses: ["standard-form"],
      minimizable: false,
      resizable: true,
    },
    position: {
      width: 460,
    },
    actions: {
      copyUuid: { handler: this.#onCopyUuid, buttons: [0, 2] },
      selectTarget: this._onChangeTarget,
      help: this._onOpenHelp,
    },
    sheetConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/change-editor.hbs",
    },
  };

  /** @type {pf1.models.components.Change} */
  get change() {
    return this.options.change;
  }

  /**
   * Override to fix DocumentSheet ignoring get id
   *
   * @override
   * @hidden
   * @param {object} options - App options
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = options.change.uuid.replaceAll(".", "-");

    return options;
  }

  /* -------------------------------------------- */

  /**
   * @type {ActorPF}
   */
  get actor() {
    return this.item.actor;
  }

  /* -------------------------------------------- */

  /**
   * @type {pf1.documents.ItemPF}
   */
  get item() {
    return this.document;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    let title = game.i18n.localize("PF1.Application.ChangeEditor.Label");
    title += ": " + this.item.name;
    if (this.actor) title += " – " + this.actor.name;
    return title;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const change = this.change,
      actor = this.actor,
      item = this.item;

    const buffTargets = pf1.utils.internal.getBuffTargets("buffs", { actor, item });
    const target = buffTargets[change.target];

    const editable = this.isEditable;

    const defaultPriority = change.priority === 0,
      earlyPriority = change.priority > 0,
      latePriority = change.priority < 0;

    return {
      editable,
      cssClass: editable ? "" : "locked",
      config: pf1.config,
      actor,
      item,
      change,
      // Which kind of priority does this have
      priority: {
        early: earlyPriority,
        late: latePriority,
        normal: defaultPriority,
      },
      // Alternative values
      values: {
        priority: {
          early: earlyPriority ? change.priority : (defaultPriority ? 1 : -change.priority),
          late: latePriority ? change.priority : (defaultPriority ? -1 : -change.priority),
        },
      },
      isAdd: change.operator === "add",
      isSet: change.operator === "set",
      isValid: !!target,
      isCustom: ["skill", "cl", "sl", "concentration", "asf"].includes(change.target?.split(".", 1)?.[0]),
      isValidOp: ["add", "set"].includes(change.operator),
      isSimple: change.isSimple,
      isDeferred: change.isDeferred,
      label: target?.label || change.target,

      // Type info
      isValidType: !!pf1.config.bonusTypes[change.type],
      hasType: !target?.untyped,
      types: Object.fromEntries(
        Object.entries(pf1.config.bonusTypes).map(([bt, v]) => {
          return [
            bt,
            {
              label: v,
              disabled:
                target
                && (target.types?.include?.length
                  ? !target.types.include.includes(bt)
                  : target.types?.exclude?.includes(bt)),
            },
          ];
        }),
      ),
    };
  }

  /* -------------------------------------------- */

  /**
   * Open Documentation
   *
   * @this {ChangeEditor}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {ReturnType<pf1.applications.HelpBrowserPF["openUrl"]>}
   */
  static async _onOpenHelp(event, target) {
    return ui.pf1Help.openUrl(target.dataset.url);
  }

  /**
   * Open Target Selector
   *
   * @internal
   * @this {ChangeEditor}
   * @param {PointerEvent} event
   * @param {HTMLElement} button
   */
  static async _onChangeTarget(event, button) {
    if (!this.isEditable) return;

    // Prepare categories and changes to display
    const categories = pf1.utils.internal.getBuffTargetDictionary("buffs", { actor: this.item.actor, item: this.item });

    const collator = pf1.utils.i18n.sortCollator;

    // Sort specific categories
    const sortable = new Set(["skill", "skillAction", "abilityAction"]);
    for (const category of categories) {
      if (!sortable.has(category.key)) continue;
      category.items.sort((a, b) => collator.compare(a.label, b.label));
    }

    const part1 = this.change?.target?.split(".", 1)[0];

    const category = pf1.config.buffTargets[part1]?.category ?? part1;

    // Show widget
    const result = await pf1.applications.CategorizedItemPicker.wait({
      window: { title: "PF1.Application.ChangeTargetSelector.Title" },
      classes: ["change-target-selector"],
      categories,
      selected: { category, item: this.change?.target },
    });

    if (!result) return;

    /** @type {pf1.utils.internal.BuffTargetItem} */
    const target = pf1.utils.internal.getBuffTargets("buffs", {
      actor: this.actor,
      item: this.item,
    })[result];

    if (!target) return;

    let type = this.change.type;

    if (
      target.untyped
      || target.types?.exclude?.includes(type)
      || (target.types?.include?.length && !target.types.include.includes(type))
    ) {
      type = "untyped";
    }

    this.change.update({
      target: result,
      type,
    });
  }

  /* -------------------------------------------- */

  /**
   * Validate input formula for basic errors.
   *
   * @internal
   * @param {HTMLElement} el
   */
  async _validateFormula(el) {
    const formula = el.value;
    if (!formula) return;

    let roll;
    // Test if formula even works
    try {
      roll = Roll.create(formula);
      await roll.evaluate({ allowInteractive: false });
    }
    catch (e) {
      el.dataset.tooltip = e.message;
      el.setCustomValidity(e.message);
      return;
    }

    if (el.classList.contains("simple")) {
      if (!roll.isDeterministic || formula.includes("@")) {
        el.dataset.tooltip = "PF1.Warning.FormulaMustBeSimple";
        el.setCustomValidity(game.i18n.localize("PF1.Warning.FormulaMustBeSimple"));
      }
    }
    // Deterministic formulas must be deterministic
    else if (el.classList.contains("deterministic")) {
      if (!roll.isDeterministic) {
        el.dataset.tooltip = "PF1.Warning.FormulaMustBeDeterministic";
        el.setCustomValidity(game.i18n.localize("PF1.Warning.FormulaMustBeDeterministic"));
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Test if this Change is in its declared parent.
   *
   * @type {boolean}
   */
  get inParent() {
    return !!this.document.changes.get(this.change.id);
  }

  /**
   * HACK: Override to force close the dialog when the Change is deleted
   *
   * @override
   * @hidden
   * @param {object} options - Options
   * @param {object} _options - Legacy options
   */
  async render(options, _options) {
    // Despite _options being deprecated, it is the only place for render context
    if (_options?.renderContext === "updateItem") {
      // Close instead of rendering if the Change no longer exists, ignoring anything else
      if (!this.inParent) return this.close();
    }
    return super.render(options, _options);
  }

  /**
   * @override
   * @hidden
   */
  _canRender(options) {
    if (options.renderContext === "updateItem") {
      // Block render if the item was updated but not any changes
      if (options.renderData?.system?.changes === undefined) return false;
    }
    return super._canRender(options);
  }

  /**
   * Attach event listeners to the rendered application form.
   *
   * @override
   * @hidden
   * @param {ApplicationRenderContext} context      Prepared context data
   * @param {RenderOptions} options                 Provided render options
   */
  _onRender(context, options) {
    super._onRender(context, options);

    // Add warning about formulas
    for (const el of this.element.querySelectorAll("input.formula")) {
      this._validateFormula(el);
    }

    this.element.reportValidity();

    // Disable form if not editable
    if (!this.isEditable) {
      for (const el of this.window.content.querySelectorAll(":is(input,select)")) {
        el.disabled = true;
      }
    }
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve(this.change);
  }

  /**
   * Override document ID/UUID handling and redirect them to the Change
   *
   * @hidden
   * @internal
   * @this {ChangeEditor}
   * @param {PointerEvent} event - Triggering event
   */
  static #onCopyUuid(event) {
    event.preventDefault();
    event.stopPropagation();
    if (event.detail > 1) return; // Ignore repeated clicks
    const id = event.button === 2 ? this.change.id : this.change.uuid;
    const type = event.button === 2 ? "id" : "uuid";
    const label = game.i18n.localize("PF1.Changes.one");
    game.clipboard.copyPlainText(id);
    ui.notifications.info("DOCUMENT.IdCopiedClipboard", { format: { label, type, id } });
  }

  /* -------------------------------------------- */

  /**
   * @param {object} options - Application options
   * @param {pf1.models.components.Change} options.change - Change to modify
   * @param {pf1.documents.ItemPF} [options.document] - Parent item document
   * @returns {Promise<void>} - Promise that resolves when the app is closed.
   */
  static async wait(options) {
    if (!(options.change instanceof pf1.models.components.Change))
      throw new Error("change parameter must be an instance of Change");

    options.document ??= options.change.document;

    let app = foundry.applications.instances
      .values()
      .find((app) => app instanceof this && app.change === options.change);

    app ??= new this(options);

    app.render({ focus: true, force: true });
    return app.promise;
  }

  /* -------------------------------------------- */

  /**
   * Update the object with the new change data from the form.
   *
   * @private
   * @this {ChangeEditor}
   * @param {SubmitEvent} event                   The originating form submission event
   * @param {HTMLFormElement} form                The form element that was submitted
   * @param {FormDataExtended} formData           Processed data for the submitted form
   * @returns {Promise<void>}
   */
  static async _onSubmit(event, form, formData) {
    formData = formData.object;
    const updateData = foundry.utils.expandObject(formData).change;

    return this.change.update(updateData);
  }
}
