import { DragDrop } from "@app/mixins/drag-drop.mjs";
import { AbstractListSelector } from "@app/abstract-list-selector.mjs";

/**
 * Extend the FormApplication to handle creating, removing, and editing
 * and Actor's Damage Reduction and Energy Resistances.
 */
export class DamageResistanceSelector extends DragDrop(AbstractListSelector) {
  /** @type {AbortController} */
  #controller;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    classes: ["damage-resistance-selector"],
    window: {
      icon: "fa-solid fa-shield-halved",
    },
    dragDrop: [{ dragSelector: ".draggable", dropSelector: ".entries > li" }],
    actions: {
      deleteEntry: this._onDeleteEntry,
      deleteTag: this._onDeleteTag,
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/damage-resistance-selector.hbs",
    },
  };

  /**
   * @type {Array<{formula:string,types:Set<string>,names:Array<{label:string,custom:boolean}>}>}
   */
  entries;

  /**
   * Damage or material ID to label mapping
   *
   * @type {Record<string,string>}
   */
  damages;

  /** @override */
  constructor(options) {
    super(options);

    /** Basic properties for handling operations */
    // Prepare data and convert it into format compatible with the editor
    this.isDR = options.isDR === true;

    const collator = pf1.utils.i18n.sortCollator;

    /** Processing Damage sources */
    const damageOBJ = [...pf1.registry.damageTypes]
      .filter((dType) => !dType.isModifier)
      .sort((a, b) => collator.compare(a.name, b.name));

    const damages = {};

    // Loop through the registry to filter not-applicable damage sources
    for (const dType of damageOBJ) {
      // If we are looking for DR, we want to exclude types that are energy or not untyped
      if (this.isDR) {
        if (dType.category === "energy" || dType.category === "misc") {
          continue;
        }
      } else {
        // If we are looking for ER, we want to exclude types that are physical or untyped
        if (dType.category === "physical" || (dType.category === "misc" && dType.id === "untyped")) {
          continue;
        }
      }

      damages[dType.id] = dType.name;
    }

    if (this.isDR) {
      for (const dType of Object.keys(pf1.config.damageResistances)) {
        damages[dType] = pf1.config.damageResistances[dType];
      }

      const materials = [...pf1.registry.materials].sort((a, b) => collator.compare(a.name, b.name));

      for (const material of materials) {
        if (
          material.dr &&
          !material.treatedAs &&
          (material.allowed.lightBlade ||
            material.allowed.oneHandBlade ||
            material.allowed.twoHandBlade ||
            material.allowed.rangedWeapon)
        ) {
          damages[material.id] = material.shortName || material.name;
        }
      }
    }

    /**
     * A list of key-value pairs for dropdown damage types
     *
     * @property
     * @type {Object<string, string>}
     */
    this.damages = damages;

    /** Working copy of our trait's data */
    const resistances = foundry.utils.getProperty(this.document.toObject(), this.attribute) ?? [];

    /**
     * @type {Array<{formula:string,types:Set<string>}>}
     */
    this.entries = resistances.map((e) => {
      e.types = new Set(e.types);
      return e;
    });

    this._refreshTypeNames();
  }

  /* -------------------------------------------- */

  /**
   * Initialize the configuration for this application. Override the default ID to be unique to this
   * entry selector instance based on document and attribute that is being edited.
   *
   * @override
   * @hidden
   * @param {ApplicationConfiguration} options    The provided configuration options for the Application
   * @returns {ApplicationConfiguration}           The final configuration values for the application
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    const type = options.isDR ? "DR" : "ER";
    options.id = `DamageResistanceSelector-${type}-${options.document.uuid.replaceAll(".", "-")}`;

    return options;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  _preSyncPartState(partId, newElement, priorElement, state) {
    super._preSyncPartState(partId, newElement, priorElement, state);

    // Preserve cursor position if valid input is focused
    if (partId !== "form") return;

    if (!state.focus) return;

    // Focused input selector
    const focus = document.activeElement;
    if (focus instanceof HTMLInputElement && focus.name) {
      state.cursorInput = `${focus.tagName}[name="${focus.name}"]`;

      // Caret position within the focused field
      state.cursorPos = focus.selectionStart;
    }
  }

  /**
   * @override
   * @hidden
   */
  _syncPartState(partId, newElement, priorElement, state) {
    super._syncPartState(partId, newElement, priorElement, state);

    if (partId !== "form") return;

    // Restore cursor position if we have it saved
    if (state.cursorInput) {
      const input = newElement.querySelector(state.cursorInput);
      input?.setSelectionRange(state.cursorPos, state.cursorPos);
    }
  }

  /**
   * @hidden
   * @override
   */
  async _preparePartContext(partId, context, options) {
    const rv = await super._preparePartContext(partId, context, options);
    if (partId === "form") {
      rv.damages = this.damages;
      rv.isDR = this.isDR;
      rv.uniqueId = this.document.uuid.replaceAll(".", "-");
      rv.listId = `${rv.uniqueId}-${this.isDR ? "dr" : "er"}-resistance-entries`;

      if (!this.isDR) {
        rv.entries = this.entries.map((e) => {
          e.type = e.types.first();
          e.name = e.names?.[0];

          return e;
        });
      }
    }

    return rv;
  }

  /* -------------------------------------------- */

  /**
   * Get the list of fields
   *
   * @type {string[]}
   */
  get fields() {
    return [];
  }

  /* -------------------------------------------- */

  /**
   * Alias the document property to actor
   *
   * @type {ActorPF}
   */
  get actor() {
    return this.document;
  }

  /* -------------------------------------------- */

  /**
   * Configure the title of the window to include the Actor name
   *
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    return `${game.i18n.localize("PF1.Application.DamageResistanceSelector." + (this.isDR ? "DR" : "ER") + "Title")}: ${
      this.actor.name
    }`;
  }

  get dtypes() {
    return []; // No dtypes are needed for this application
  }

  /* -------------------------------------------- */

  /**
   * Provides default data for a new list entry
   *
   * @override
   * @param event
   * @protected
   * @returns {object}
   */
  _getNewEntry(event) {
    return {
      formula: "",
      types: new Set(),
    };
  }

  /* -------------------------------------------- */

  /**
   * Attach event listeners to the rendered application form.
   *
   * @hidden
   * @override
   * @param {ApplicationRenderContext} context      Prepared context data
   * @param {RenderOptions} options                 Provided render options
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#controller?.abort();
    this.#controller = new AbortController();

    const html = this.element.querySelector(".window-content");

    const editable = this.isEditable;

    // Disable form if not editable
    if (!editable) {
      for (const input of html.querySelectorAll(".resistance-list")) {
        input.disabled = true;
      }
      return;
    }

    for (const input of html.querySelectorAll(".resistance-list")) {
      input.addEventListener("input", this._onActiveTypeInput.bind(this), {
        passive: true,
        signal: this.#controller.signal,
      });

      input.addEventListener("keydown", this._onInputControlEvent.bind(this), { signal: this.#controller.signal });
    }
  }

  /**
   * @override
   * @hidden
   */
  async _preClose(options) {
    await super._preClose(options);

    // Submit on close
    if (this.isEditable) await this.submit();
  }

  /**
   * @hidden
   * @override
   */
  _onClose(options) {
    super._onClose(options);

    this.#controller?.abort();
    this.#controller = null;
  }

  /**
   * Custom type input
   *
   * @internal
   * @param {Event} event - The originating input event
   * @returns {void}
   */
  _onActiveTypeInput(event) {
    if (!this.isEditable) return;
    const target = event.target;
    const index = parseInt(target.closest("[data-entry]").dataset.entry);

    if (this.isDR) {
      // Consume input if semicolon is inserted
      // Only process DR if multiple values are attempted to be added
      if (/;/.test(target.value)) {
        const values = target.value
          .trim()
          .split(pf1.const.re.traitSeparator)
          .map((c) => c.trim())
          .filter((c) => !!c);

        for (const value of values) {
          if (!value) continue;
          this.entries[index].types.add(value);
        }

        target.value = ""; // Clear the input after adding

        this._refreshIndexTypeNames(index);
        this.render();
      }
    } else {
      // No re-render required for ER
      this.entries[index].types = new Set([target.value.trim()]);
    }
  }

  /**
   * Processes the input for damage resistance types.
   *
   * @param {Event} event
   * @returns {void}
   */
  _processTypeInput(event) {
    const target = event.target;
    const value = target.value.trim();
    if (!value) return;
    const index = parseInt(target.closest("[data-entry]").dataset.entry);

    this._addType(index, value);

    if (this.isDR) target.value = ""; // Clear the input after adding
    this.render();
  }

  /**
   * Control event handler for type input
   *
   * @internal
   * @param {InputEvent} event         The originating keydown event
   * @returns {void}
   */
  _onInputControlEvent(event) {
    if (!this.isEditable) return;
    if (event.isComposing) return;

    /** @type {HTMLInputElement} */
    const target = event.target;

    switch (event.key) {
      case "Enter":
        event.preventDefault();
        this._processTypeInput(event);
        break;
      case "Backspace": {
        if (event.currentTarget.value !== "") return;
        if (event.repeat) return; // Ignore when backspace is held down
        if (!this.isDR) return; // Only process for DR

        const last = target.previousElementSibling.querySelector(".resistance-tag:last-of-type");
        if (!last) return;

        if (last.classList.contains("pre-delete")) {
          const tag = last.dataset.tag;
          const index = parseInt(target.closest("[data-entry]").dataset.entry);
          this.entries[index].types.delete(tag);
          this._refreshIndexTypeNames(index);
          this.render();
        } else {
          last.classList.add("pre-delete");
        }
        break;
      }

      default:
        if (!this.isDR) return; // Only process for DR
        target.previousElementSibling?.querySelector(".resistance-tag:last-of-type")?.classList.remove("pre-delete");
        break;
    }
  }

  /**
   * Delete an existing entry from the list
   *
   * @internal
   * @param event
   * @param target
   * @this {AbstractListSelector}
   * @returns {Promise<void>}
   */
  static async _onDeleteEntry(event, target) {
    const index = parseInt(target.closest("[data-entry]").dataset.entry);
    this.entries.splice(index, 1);
    return this.render();
  }

  /**
   * The event handler for deleting a resistance tag.
   *
   * @internal
   * @param {Event} event         The originating click event
   * @returns {void}
   */
  static _onDeleteTag(event) {
    if (!this.isEditable) return;
    const target = event.target;

    const index = parseInt(target.closest("[data-entry]").dataset.entry);
    const tag = target.closest("[data-tag]").dataset.tag;

    this.entries[index].types.delete(tag);
    this._refreshIndexTypeNames(index);

    this.render();
  }

  /**
   * Update internal data snapshot on form change
   *
   * @override
   * @hidden
   * @this {DamageResistanceSelector}
   * @param {object} formConfig
   * @param {Event} event
   */
  _onChangeForm(formConfig, event) {
    /** @type {HTMLElement} */
    const target = event.target;
    const value = target.value.trim();

    if (target.dataset.key === "types") {
      this._onResistanceChange(event);
    }

    super._onChangeForm(formConfig, event);
  }

  /* -------------------------------------------- */

  /**
   * A triggered operation when any inputs or dropdowns are interacted
   * with to save the data from UI
   *
   * @param {Event} event
   */
  async _onResistanceChange(event) {
    const target = event.target;

    const index = parseInt(target.closest("[data-entry]").dataset.entry);
    const key = target.dataset.key;
    if (!key) return;

    const value = target.value;

    // Process the value into the types array or assign to an entry property
    switch (key) {
      case "formula":
        this.entries[index].formula = value;
        return;
      case "types":
        this._addType(index, value);
        break;
    }

    this.render();
  }

  /**
   * Add type
   *
   * @param {number} index
   * @param {string} value
   */
  _addType(index, value) {
    if (this.isDR) {
      this.entries[index].types.add(value);
      this._refreshTypeNames(index);
    }
    // ER
    else {
      this.entries[index].types = new Set([value]);
    }
  }

  /**
   * @internal
   */
  _refreshTypeNames() {
    for (const index of this.entries.keys()) {
      this._refreshIndexTypeNames(index);
    }
  }

  /**
   * @internal
   * @param {number} index
   */
  _refreshIndexTypeNames(index) {
    this.entries[index].names = this.entries[index].types.map((t) => ({
      id: t,
      label: this.damages[t] || t,
      custom: !this.damages[t],
    }));
  }

  /* -------------------------------------------- */

  /**
   * Provides update data for saves
   *
   * @override
   * @protected
   * @returns {object}
   */
  _getUpdateData() {
    const updateData = {};

    const valueEntries = this.entries.map((value) => {
      return { formula: value.formula, types: [...value.types] };
    });

    updateData[this.attribute] = valueEntries;
    return updateData;
  }

  /* ----- Drag & Drop  ----- */

  /**
   * Return the dragdrop element type for this application
   *
   * @internal
   * @hidden
   * @returns {string}
   */
  get dragDropType() {
    return "pf1ResistanceEntry";
  }

  /**
   * Prepare drag-drop data and highlight dragged element
   *
   * @hidden
   * @internal
   * @param {DragEvent} event       The originating DragEvent
   */
  _onDragStart(event) {
    const target = event.target;

    const row = target.closest("[data-entry]");
    const index = parseInt(row.dataset.entry);
    if (Number.isNaN(index)) return;

    // Extract the data you need
    const dragData = {
      type: this.dragDropType,
      index,
      appId: this.id,
      entry: this.entries[index],
    };

    row.classList.add("is-dragged");

    // Set data transfer
    event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
    event.dataTransfer.setDragImage(row, 0, 0);

    pf1._temp.dragDropData = dragData;
    event.target.addEventListener("dragend", () => this._onDragEnd(), {
      once: true,
      signal: this.#controller.signal,
    });
  }

  /**
   * Highlight position that the element will be inserted to on drop
   *
   * @hidden
   * @internal
   * @param {DragEvent} event - The originating DragEvent
   */
  _onDragOver(event) {
    this._clearDragHighlights();

    if (pf1._temp.dragDropData?.type !== this.dragDropType) return;
    const target = event.target.closest("[data-entry]");
    if (!target) return;

    target.classList.add("drag-over");

    clearTimeout(this.dragDropHighlightTimeout);
    this.dragDropHighlightTimeout = setTimeout(() => this._clearDragHighlights(), 150);
  }

  /**
   * @internal
   * @hidden
   */
  _clearDragHighlights() {
    for (const el of this.element.querySelectorAll("[data-entry]")) {
      el.classList.remove("drag-over", "is-dragged");
    }
  }

  /**
   * Inject dragged element into its new position
   *
   * @override
   * @hidden
   * @param {DragEvent} event       The originating DragEvent
   */
  async _onDrop(event) {
    if (!this.isEditable) return;

    const dragEventData = CONFIG.ux.TextEditor.getDragEventData(event);

    this._onDragEnd();
    if (dragEventData?.type !== this.dragDropType) return;

    const moveToBeforeId = parseInt(event.target.closest("[data-entry]")?.dataset.entry) || 0;

    const movedId = dragEventData?.index;
    if (!movedId) return;

    let entry = dragEventData?.entry;
    if (dragEventData?.appId === this.id) {
      entry = this.entries.splice(dragEventData.index, 1)[0];
    }

    this.entries.splice(moveToBeforeId, 0, entry);
    this._onDragEnd();
    this.render();
  }

  _onDragEnd() {
    delete pf1._temp?.dragDropData;

    this._clearDragHighlights();
  }
}
