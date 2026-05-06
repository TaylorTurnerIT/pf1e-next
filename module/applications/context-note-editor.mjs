const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Context Note Editor
 *
 * @since PF1 vNEXT
 * @hideconstructor
 */
export class ContextNoteEditor extends HandlebarsApplicationMixin(DocumentSheetV2) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "context-note-editor-{id}",
    form: {
      submitOnChange: true,
      closeOnSubmit: false,
    },
    classes: ["pf1", "context-note-editor"],
    window: {
      icon: "fa-solid fa-note-sticky",
      minimizable: false,
      resizable: true,
      contentClasses: ["standard-form"],
    },
    position: {
      width: 460,
      height: 320,
    },
    actions: {
      selectTarget: this._onSelectTarget,
      // help: this._onOpenHelp,
    },
    sheetConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/context-note-editor.hbs",
    },
  };

  /**
   * Note instance
   *
   * @type {pf1.models.components.ContextNote}
   */
  get note() {
    return this.document.system.contextNotes[this.noteId];
  }

  /**
   * Note ID
   *
   * @type {string}
   */
  get noteId() {
    return this.options.noteId;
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

    options.uniqueId = options.document.uuid.replaceAll(".", "-") + "-Note-" + options.noteId;

    return options;
  }

  /**
   * @override
   * @hidden
   */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);

    // Remove import document and copy UUID buttons
    this.window.header.querySelector("[data-action='importDocument']")?.remove();
    this.window.header.querySelector("[data-action='copyUuid']")?.remove();

    return frame;
  }

  /**
   * @type {ActorPF}
   */
  get actor() {
    return this.item.actor;
  }

  /**
   * @type {pf1.documents.ItemPF}
   */
  get item() {
    return this.document;
  }

  /**
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    let title = game.i18n.localize("PF1.Application.ContextNoteEditor.Label");
    title += ": " + this.item.name;
    if (this.actor) title += " – " + this.actor.name;
    return title;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const actor = this.actor,
      item = this.item,
      note = this.note;

    const editable = this.isEditable;

    // Prepare stuff for items with context notes
    const noteTargets = pf1.utils.internal.getBuffTargets("contextNotes", { actor, item });
    console.log(noteTargets);
    const targetId = note.target;
    const target = noteTargets[targetId];
    const category = pf1.config.contextNoteCategories[target?.category];

    let label = (category?.label || "") + " – ";
    label += target?.label || target;
    console.log({ category, target });

    return {
      editable,
      cssClass: editable ? "" : "locked",
      config: pf1.config,
      actor,
      item,
      note,
      noteId: this.noteId,
      targetId,
      target,
      category,
      isValid: !!target,
      label: label || target,
    };
  }

  /**
   * Open Documentation
   *
   * @this {ContextNoteEditor}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {ReturnType<typeof pf1.applications.HelpBrowserPF["openUrl"]>}
   */
  static async _onOpenHelp(event, target) {
    return ui.pf1Help.openUrl(target.dataset.url);
  }

  /**
   * Open Target Selector
   *
   * @internal
   * @this {ContextNoteEditor}
   * @param {PointerEvent} event
   * @param {HTMLElement} button
   * @returns {Promise<void>}
   */
  static async _onSelectTarget(event, button) {
    if (!this.isEditable) return;

    const item = this.item;
    const note = this.note;
    if (!note) throw new Error(`Context note with key "${this.noteId}" not found!`);

    const categories = pf1.utils.internal.getBuffTargetDictionary("contextNotes", {
      actor: item.actor,
      item,
    });

    const collator = pf1.utils.i18n.sortCollator;

    // Sort specific categories
    const sortable = new Set(["skill", "skillAction", "abilityAction"]);
    for (const category of categories) {
      if (!sortable.has(category.key)) continue;
      category.items.sort((a, b) => collator.compare(a.label, b.label));
    }

    const part1 = note.target?.split(".")[0];
    const category = pf1.config.contextNoteTargets[part1]?.category ?? part1;

    // Show widget
    const target = await pf1.applications.CategorizedItemPicker.wait({
      window: { title: "PF1.Application.ContextNoteTargetSelector.Title" },
      categories,
      selected: { category, item: note.target },
    });

    if (!target) return;

    return this.document.update({ [`system.contextNotes.${this.noteId}.target`]: target });
  }

  /**
   * Test if this note is in its declared parent.
   *
   * @type {boolean}
   */
  get inParent() {
    return !!this.note;
  }

  /**
   * HACK: Override to force close the dialog when the note is deleted
   *
   * @override
   * @hidden
   * @param {object} options - Options
   * @param {object} _options - Legacy options
   */
  async render(options, _options) {
    // Despite _options being deprecated, it is the only place for render context
    if (_options?.renderContext === "updateItem") {
      // Close instead of rendering if the note no longer exists, ignoring anything else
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
      // Block render if the item was updated but not any notes
      if (options.renderData?.system?.contextNotes === undefined) return false;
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

    // Disable form if not editable
    if (!this.isEditable) {
      for (const el of this.element.querySelectorAll(".window-content :is(input,select)")) {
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

    this.#resolvers.resolve(this.note);
  }

  /**
   * @param {object} options - Application options
   * @param {string} options.noteId - ID for the note to modify
   * @param {pf1.documents.ItemPF} options.document - Parent item document
   * @returns {Promise<void>} - Promise that resolves when the app is closed.
   */
  static async wait(options) {
    const { document: item, noteId } = options;

    const note = item.system.contextNotes[noteId];

    if (!(note instanceof pf1.models.components.ContextNote)) throw new Error("Invalid note ID");

    let app = foundry.applications.instances
      .values()
      .find((app) => app instanceof this && app.document === item && app.noteId === options.noteId);

    app ??= new this(options);

    app.render({ focus: true, force: true });
    return app.promise;
  }
}
