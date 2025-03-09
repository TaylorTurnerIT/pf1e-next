import { NoAutocomplete } from "./mixins/no-autocomplete.mjs";
const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class ContentSourceEditor extends HandlebarsApplicationMixin(NoAutocomplete(DocumentSheetV2)) {
  static DEFAULT_OPTIONS = {
    classes: ["pf1-v2", "content-source-editor", "standard-form"],
    dragDrop: [{ dragSelector: "nav.tabs .source", dropSelector: null }],
    position: {
      width: 600,
      height: "auto",
    },
    window: {
      resizable: true,
      icon: "fa-solid fa-bookmark",
    },
    form: {
      handler: this._onFormSubmit,
      submitOnChange: true,
      submitOnClose: true,
      closeOnSubmit: false,
    },
    sheetConfig: false,
    actions: {
      add: this._onAddSource,
      delete: this._onDeleteSource,
    },
  };

  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/content-source-editor.hbs",
      templates: ["systems/pf1/templates/apps/content-source-editor.hbs", "templates/generic/tab-navigation.hbs"],
    },
  };

  get title() {
    const label = game.i18n.format("PF1.ContentSource.Title", { name: this.document.name });
    const actor = this.document.actor;
    if (actor) return label + ` – ${actor.name}`;
    return label;
  }

  /** @override */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);

    // Remove import document button
    this.window.header.querySelector("[data-action='importDocument']")?.remove();

    return frame;
  }

  tabGroups = { source: "source-0" };

  /**
   * @internal
   * @override
   * @returns {object}
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if (partId !== "form") return context;

    let canAdd = true;

    let sources = this.document.system.sources ?? [];

    // Prevent adding new sources if there's already an empty source
    if (sources.some((src) => Object.keys(src).length === 0)) canAdd = false;

    // Shallow clone sources for extra data
    sources = sources.map((src, i) => {
      const id = `source-${i}`;
      const registry = pf1.registry.sources.get(src.id);
      const active = this.tabGroups.source === id;
      return {
        ...src,
        registry,
        active,
        cssClass: active ? "active" : "",
      };
    });

    // Add default entry for editing when no entries exist
    if (sources.length === 0) {
      sources.push({ stub: true, cssClass: "stub active", active: true });
      canAdd = false;
    }
    // Force first tab active if none are
    else if (!sources.some((t) => t.active)) {
      sources[0].active = true;
      sources[0].cssClass = "active";
    }

    context.editable = this.isEditable;
    context.sources = sources;
    context.registry = pf1.registry.sources;
    context.uuid = this.document.uuid;
    context.canAdd = canAdd;
    context.uniqueId = context.uuid.replaceAll(".", "-");

    return context;
  }

  _getHeaderButtons() {
    // HACK: Do not display import button
    return super._getHeaderButtons().filter((b) => b.class !== "import");
  }

  /**
   * @param {Event} event
   * @param {HTMLElement} target
   * @this {ContentSourceEditor}
   */
  static async _onAddSource(event, target) {
    const el = target;
    if (el.classList.contains("disabled")) return;

    this.element.disabled = true;
    const sources = this.document.toObject().system.sources ?? [];
    await this.document.update({ "system.sources": [...sources, {}] });
    // Activate the newly created source tab
    this.activateTab(`source-${sources.length}`);
  }

  /**
   * @param {Event} event
   * @param {HTMLElement} target
   * @this {ContentSourceEditor}
   */
  static async _onDeleteSource(event, target) {
    const el = target;
    if (el.classList.contains("disabled")) return;

    const idx = Number(el.dataset.index);
    const src = this.document.system.sources[idx];
    if (!src) return void this.render(); // Not found; do nothing but refresh the dialog

    const name =
      src.title || pf1.registry.sources.get(src.id)?.name || game.i18n.localize("PF1.ContentSource.NewEntry");

    const confirm = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.format("PF1.ContentSource.DelTitle", { entry: name }) },
      content: game.i18n.format("PF1.ContentSource.DelEntryDesc", { entry: name }),
      rejectClose: false,
      modal: true, // Wait for user confirm
    });

    if (confirm !== true) return;

    // Shift active tab
    if (`source-${idx}` === this.tabGroups.source) {
      this.tabGroups.source = `source-${idx - 1}`;
    }

    this.element.disabled = true;
    await this.document.update({
      "system.sources": this.document.system.sources.filter((_, sidx) => sidx !== idx),
    });
  }

  /**
   * Copy of ActorSheetV2 to enabled drag & drop
   *
   * @override
   */
  async _onRender(context, options) {
    await super._onRender(context, options);
    new DragDrop.implementation({
      dragSelector: ".draggable",
      permissions: {
        dragstart: this._canDragStart.bind(this),
        drop: this._canDragDrop.bind(this),
      },
      callbacks: {
        dragstart: this._onDragStart.bind(this),
        //dragover: this._onDragOver.bind(this),
        drop: this._onDrop.bind(this),
      },
    }).bind(this.element);
  }

  /**
   * @internal
   * @override
   * @param {string} selector
   * @returns {boolean}
   */
  _canDragStart(selector) {
    if (this.document.inContainer) return false;
    return true;
  }

  /**
   * @internal
   * @override
   * @param {string} selector
   * @returns {boolean}
   */
  _canDragDrop(selector) {
    if (this.document.inContainer) return false;
    return this.isEditable;
  }

  /**
   * @internal
   * @override
   * @param {DragEvent} event
   */
  _onDragStart(event) {
    const el = event.currentTarget;

    const index = Number(el.dataset.index);
    const src = this.document.system.sources?.[index];

    if (!src) return false;

    // Set drag data
    const dragData = {
      type: "pf1ContentSourceEntry",
      uuid: this.document.uuid,
      index,
      data: {
        ...src,
      },
    };

    event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
  }

  /**
   * @internal
   * @override
   * @param {DragEvent} event
   */
  async _onDrop(event) {
    const dropData = TextEditor.getDragEventData(event);

    switch (dropData.type) {
      case "pf1ContentSourceEntry":
        this._onDropContentSource(event, dropData);
        break;
    }
  }

  /**
   * Handle content source drop
   *
   * @remarks
   * - Does not work correctly when dealing with
   * @internal
   * @param {DragEvent} event
   * @param {object} dropData
   */
  async _onDropContentSource(event, dropData) {
    let el = event.target;
    if (el.dataset.index === undefined) el = el.closest(".source[data-index]");
    let dropIndex = Number(el?.dataset.index);

    this.form.disabled = true;

    const src = dropData.data;
    const origin = fromUuidSync(dropData.uuid);
    if (!origin) return;

    // Sort
    if (origin === this.document) {
      if (!Number.isFinite(dropIndex) || dropIndex < 0) {
        return void ui.notifications.warn("PF1.Warning.InvalidSort", { localize: true });
      }

      if (dropIndex === dropData.index) {
        return void ui.notifications.warn("PF1.Warning.SortIntoItself", { localize: true });
      }

      const sources = this.document.toObject().system.sources ?? [];
      const [moved] = sources.splice(dropData.index, 1);
      sources.splice(dropIndex, 0, moved);
      this.document.update({ "system.sources": sources });
    }
    // Copy
    else {
      const sources = this.document.toObject().system.sources ?? [];

      // Disallow same ID source copy
      if (src.id && sources.some((osrc) => osrc.id === src.id)) {
        ui.notifications.warn("PF1.Warning.SameSourceCopy", { localize: true });
        return;
      }

      // If dropped in odd location, add as last
      if (!Number.isFinite(dropIndex) || dropIndex < 0 || dropIndex > sources.length) {
        dropIndex = sources.length;
      }

      sources.splice(dropIndex, 0, src);
      this.document.update({ "system.sources": sources });
    }
  }

  /**
   * Open editor application for defined document.
   *
   * @param {Actor|Item} document Item or Actor reference
   * @returns {ContentSourceEditor} Reference to opened application.
   */
  static open(document) {
    const app =
      Object.values(ui.windows).find((app) => app instanceof this && app.object === document) ?? new this({ document });
    app.render({ force: true, focus: true });
    return app;
  }

  /**
   * @this {ContentSourceEditor}
   * @param {Event} event
   * @param {HTMLElement} form
   * @param {object} formData
   * @returns
   */
  static _onFormSubmit(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    formData.system.sources = Object.values(formData.system.sources);

    const sources = formData.system.sources;
    for (const source of sources) {
      // Remove empty data
      let empty = true;
      for (const [key, value] of Object.entries(source)) {
        if (value === null || value === "") {
          delete source[key];
        } else empty = false;
      }

      const registry = pf1.registry.sources.get(source.id);

      // Empty data that is auto-filled from registry
      if (registry) {
        delete source.title;
        delete source.publisher;
      }

      // Mark as empty for followup removal
      if (empty) source.empty = true;
    }

    formData.system.sources = formData.system.sources.filter((s) => s.empty !== true);

    return this.document.update(formData);
  }
}
