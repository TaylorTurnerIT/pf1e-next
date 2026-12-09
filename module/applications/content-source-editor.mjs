const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Content Source Editor
 *
 * @hideconstructor
 */
export class ContentSourceEditor extends HandlebarsApplicationMixin(DocumentSheetV2) {
  #STATE = {
    newSource: false,
  };

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["pf1", "content-source-editor"],
    dragDrop: [{ dragSelector: "nav.tabs .source" }],
    position: {
      width: 600,
      height: "auto",
    },
    window: {
      resizable: true,
      minimizable: false,
      icon: "fa-solid fa-bookmark",
      contentClasses: ["standard-form"],
    },
    form: {
      handler: this._onFormSubmit,
      submitOnChange: true,
      closeOnSubmit: false,
    },
    sheetConfig: false,
    ownershipConfig: false,
    actions: {
      add: this._onAddSource,
      delete: this._onDeleteSource,
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/apps/content-source-editor.hbs",
      templates: ["templates/generic/tab-navigation.hbs"],
    },
  };

  tabGroups = { source: "source-0" };

  /**
   * @override
   * @hidden
   */
  get title() {
    const label = _loc("PF1.ContentSource.Title", { name: this.document.name });
    const actor = this.document.actor;
    if (actor) return label + ` – ${actor.name}`;
    return label;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _getFrameButtons(options) {
    const buttons = super._getFrameButtons(options);

    return buttons.filter((button) => !["importDocument", "copyUuid"].includes(button.action));
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    // No super call to avoid normal tab handling

    const uuid = this.document.uuid;

    return {
      id: this.id,
      registry: pf1.registry.sources,
      editable: this.isEditable,
      uuid,
    };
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
        pageRange: registry?.pages,
      };
    });

    // Add default entry for editing when no entries exist
    if (sources.length === 0) {
      sources.push({ stub: true, cssClass: "stub active", active: true });
      canAdd = false;
    }
    // Force first tab active if none are
    else if (sources.every((t) => !t.active)) {
      sources[0].active = true;
      sources[0].cssClass = "active";
    }

    if (canAdd && sources.some((src) => this._isEmptySource(src))) {
      canAdd = false;
    }

    context.sources = sources;
    context.canAdd = canAdd && context.editable;

    return context;
  }

  _isEmptySource(src) {
    if (src.id) return false;
    if (src.title) return false;
    return true;
  }

  /**
   * @this {ContentSourceEditor}
   * @param {Event} event
   * @param {HTMLElement} target
   */
  static async _onAddSource(event, target) {
    const el = target;
    if (el.classList.contains("disabled")) return;

    this.element.disabled = true;

    const sources = this.document.toObject().system.sources ?? [];

    // Change tab for the new source for the next render
    this.tabGroups.source = `source-${sources.length}`;
    this.#STATE.newSource = true;

    await this.document.update({ "system.sources": [...sources, {}] });
  }

  /**
   * @this {ContentSourceEditor}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<any | void>} - Updated document or nothing.
   */
  static async _onDeleteSource(event, target) {
    const el = target;
    if (el.classList.contains("disabled")) return;

    const idx = Number(el.dataset.index);
    const src = this.document.system.sources[idx];
    if (!src) return void this.render(); // Not found; do nothing but refresh the dialog

    const name
      = src.title || pf1.registry.sources.get(src.id)?.name || _loc("PF1.ContentSource.NewEntry");

    const confirm = await foundry.applications.api.DialogV2.confirm({
      id: "delete-source-{id}",
      classes: ["pf1", "delete-prompt", "delete-source"],
      window: {
        title: _loc("PF1.ContentSource.DelTitle", { entry: name }),
        icon: "fa-solid fa-trash",
      },
      content: _loc("PF1.ContentSource.DelEntryDesc", { entry: name }),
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
   * @hidden
   */
  async _onRender(context, options) {
    await super._onRender(context, options);
    new foundry.applications.ux.DragDrop.implementation({
      dragSelector: ".draggable",
      permissions: {
        dragstart: this._canDragStart.bind(this),
        drop: this._canDragDrop.bind(this),
      },
      callbacks: {
        dragstart: this._onDragStart.bind(this),
        // dragover: this._onDragOver.bind(this),
        drop: this._onDrop.bind(this),
      },
    }).bind(this.element);

    this._validateInputs();

    // Focus for new source
    if (this.#STATE.newSource) {
      this.#STATE.newSource = false;

      this.window.content.querySelector(".tab.active [autofocus]")?.focus();
    }
  }

  async _validateInputs() {
    /** @type {HTMLElement} */
    const html = this.element.querySelector("section.content");

    const sources = this.document.system.sources ?? [];

    for (const sourceEl of html.querySelectorAll(".source[data-index]")) {
      const sourceIdx = Number(sourceEl.dataset.index);
      const source = sources[sourceIdx];
      if (!source) continue;

      const registry = pf1.registry.sources.get(source.id);

      for (const inputEl of sourceEl.querySelectorAll("input[data-validate]")) {
        if (inputEl.disabled) continue;

        const value = inputEl.value;

        let valid = !!value,
          indeterminate = !value,
          message;

        switch (inputEl.dataset.validate) {
          case "title":
            // Nothing to do here
            break;
          case "pages":
            if (value) {
              const parts = value.replaceAll(/\s+/g, "").split(",");
              valid = parts.every((p) => /^\d+(-\d+)?$/.test(p));
              if (valid) {
                const pages = parts.map((n) => parseInt(n));
                // Test if pages are in range
                const lastPage = registry.pages ?? 0;
                if (lastPage) {
                  valid = pages.every((p) => p >= 0 && p <= lastPage);
                  if (!valid) {
                    console.warn(`Page numbers are not in valid range 0–${lastPage}`);
                    message ||= "PF1.ContentSource.Warnings.OutOfRangePages";
                  }
                }

                // Test if it's all incremental
                indeterminate = pages.some((v, i, a) => !(i === 0 || v > a[i - 1]));
                if (indeterminate) {
                  console.warn("Source pages are not in order!", parts);
                  message ||= "PF1.ContentSource.Warnings.UnorderedPages";
                }
              }
              else {
                console.warn(`Source pages are in unexpected format: ${value}`, parts);
                message = "PF1.ContentSource.Errors.InvalidFormat";
              }

              inputEl.value = parts.join(", "); // Reformat
            }
            else {
              indeterminate = true;
            }
            break;
          case "id":
            if (value) {
              const source = pf1.registry.sources.get(value);
              if (source) valid = true;
              else {
                valid = false;
                console.warn(`Source ID "${value}" was not found from source registry.`);
                message = "PF1.ContentSource.Errors.InvalidSource";
              }
            }
            else {
              indeterminate = true;
            }
            break;
          case "date": {
            if (!value) {
              indeterminate = true;
              break;
            }
            const stamp = Date.parse(value);
            valid = Number.isFinite(stamp);
            if (valid) {
              // Ensure the date result also reproduces the input
              const date = new Date(stamp);
              const day = date.getDate().padStart(2, "0");
              const month = String(date.getMonth() + 1).padStart(2, "0");
              const year = date.getFullYear();
              const dateStr = `${year}-${month}-${day}`;
              if (value !== dateStr) {
                valid = false;
                console.warn(`Invalid date: "${value}"; expected to match "${dateStr}"`);
              }
            }

            if (!valid) {
              message = "PF1.ContentSource.Errors.InvalidFormat";
            }
            break;
          }
          case "url":
            valid = inputEl.checkValidity();
            indeterminate = false;
            break;
        }

        const css = indeterminate
          ? this.constructor.INDETERMINATE_CSS
          : (valid
              ? this.constructor.VALID_CSS
              : this.constructor.INVALID_CSS);

        const validator = inputEl.nextElementSibling;
        validator.classList.add(...css.split(" "));
        if (message) {
          validator.dataset.tooltip = message;
          inputEl.setCustomValidity(_loc(message));
        }
      }
    }

    this.element.reportValidity();
  }

  static VALID_CSS = "fa-solid fa-square-check valid";
  static INDETERMINATE_CSS = "fa-solid fa-square-minus indeterminate";
  static INVALID_CSS = "fa-solid fa-square-xmark invalid";

  /**
   * @override
   * @hidden
   * @param {string} selector
   * @returns {boolean}
   */
  _canDragStart(selector) {
    return !this.document.inContainer;
  }

  /**
   * @override
   * @hidden
   * @param {string} selector
   * @returns {boolean}
   */
  _canDragDrop(selector) {
    if (this.document.inContainer) return false;
    return this.isEditable;
  }

  /**
   * @override
   * @hidden
   * @param {DragEvent} event
   */
  _onDragStart(event) {
    const el = event.currentTarget;

    const index = Number(el.dataset.index);
    const src = this.document.system.sources?.[index];

    if (!src) return false;

    // Set drag data
    const dragData = {
      type: pf1.const.dragTypes.source,
      uuid: this.document.uuid,
      index,
      data: {
        ...src,
      },
    };

    event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
  }

  /**
   * @override
   * @hidden
   * @param {DragEvent} event
   */
  async _onDrop(event) {
    const dropData = CONFIG.ux.TextEditor.getDragEventData(event);

    switch (dropData.type) {
      case pf1.const.dragTypes.source:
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
   * @returns {Promise<void>}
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
   * @param {pf1.documents.ItemPF | pf1.documents.ActorPF} document Item or Actor reference
   * @returns {ContentSourceEditor} Reference to opened application.
   */
  static open(document) {
    const app
      = Object.values(ui.windows).find((app) => app instanceof this && app.object === document) ?? new this({ document });
    app.render({ force: true, focus: true });
    return app;
  }

  /**
   * @this {ContentSourceEditor}
   * @param {Event} event
   * @param {HTMLElement} form
   * @param {object} formData
   * @returns {Promise<void>}
   */
  static async _onFormSubmit(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    formData.system.sources = Object.values(formData.system.sources);

    formData.system.sources = formData.system.sources
      .map((src) => {
        const m = new pf1.models.components.SourceModel(src);
        const r = m.getRegistry();
        if (r) {
          m.updateSource({
            title: _del,
            publisher: _del,
          });
        }
        return m.toObject(true, true);
      })
      .filter((src) => !foundry.utils.isEmpty(src));

    return this.document.update(formData);
  }

  /**
   * @override
   * @hidden
   */
  _onPosition(position) {
    super._onPosition(position);

    // For automatic height always
    this.element.style.height = "auto";
  }
}
