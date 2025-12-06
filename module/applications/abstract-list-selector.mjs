import { DragDropApplicationMixin } from "@app/mixins/drag-drop.mjs";

const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Offers a dynamic list selector that allows the user to add new entries and delete existing entries
 *
 * @abstract
 */
export class AbstractListSelector extends DragDropApplicationMixin(HandlebarsApplicationMixin(DocumentSheetV2)) {
  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    form: {
      handler: this._onCommitChanges,
      closeOnSubmit: true,
    },
    classes: ["pf1-v2", "list-selector", "no-padding", "standard-form"],
    window: {
      minimizable: false,
      resizable: true,
    },
    actions: {
      addEntry: this._onAddEntry,
      deleteEntry: this._onDeleteEntry,
    },
    position: {
      width: 600,
    },
    sheetConfig: false,
    dragDrop: [{ dragSelector: "[data-drag]", dropSelector: "[data-drop]" }],
  };

  dragDropHighlightTimeout = null;

  #controller = new AbortController();

  /* -------------------------------------------- */

  /**
   * Return the dragdrop element type for this application
   *
   * @returns {string}
   */
  get dragDropType() {
    return "pf1Entry-" + this.options.name;
  }

  /**
   * @hidden
   * @override
   */
  _onClose(options) {
    super._onClose(options);

    this.#controller.abort();
    this.#controller = null;
  }

  /* -------------------------------------------- */

  /**
   * Prepare drag-drop data and highlight dragged element
   *
   * @hidden
   * @internal
   * @param {DragEvent} event       The originating DragEvent
   */
  _onDragStart(event) {
    const el = event.currentTarget;
    if ("link" in event.target.dataset) return;

    const row = el.closest("[data-index]");
    const index = row?.dataset?.index;
    if (index === undefined) return;

    // Extract the data you need
    const dragData = {
      type: this.dragDropType,
      index: Number(index),
      appId: this.id,
      entry: this.entries[parseInt(row.dataset.index)],
    };

    row.classList.add("is-dragged");

    // Set data transfer
    event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
    event.dataTransfer.setDragImage(row, 0, 0);

    pf1._temp.dragDropData = dragData;
    event.target.addEventListener("dragend", () => delete pf1._temp.dragDropData, {
      once: true,
      signal: this.#controller.signal,
    });
  }

  /* -------------------------------------------- */

  /**
   * Highlight position that the element will be inserted to on drop
   *
   * @hidden
   * @internal
   * @param {DragEvent} event       The originating DragEvent
   */
  _onDragOver(event) {
    this.clearDragHighlights();

    if (pf1._temp?.dragDropData?.type !== this.dragDropType) return;
    event.target.closest("[data-drop]").classList.add("drag-over");

    clearTimeout(this.dragDropHighlightTimeout);
    this.dragDropHighlightTimeout = setTimeout(() => this.clearDragHighlights(), 150);
  }

  /* -------------------------------------------- */

  clearDragHighlights() {
    for (const el of this.element.querySelectorAll("[data-drop]")) {
      el.classList.remove("drag-over", "is-dragged");
    }
  }

  /* -------------------------------------------- */

  /**
   * Inject dragged element into its new position
   *
   * @override
   * @hidden
   * @param {DragEvent} event       The originating DragEvent
   */
  async _onDrop(event) {
    const dragEventData = CONFIG.ux.TextEditor.getDragEventData(event);
    const moveToBeforeId = event.target.closest("[data-index]").dataset.index;

    this.clearDragHighlights();
    if (dragEventData?.type !== this.dragDropType) return;

    const movedId = dragEventData?.index;
    if (!movedId) return;

    let entry = dragEventData?.entry;
    if (dragEventData?.appId === this.id) {
      entry = this.entries.splice(dragEventData.index, 1)[0];
    }

    this.entries.splice(moveToBeforeId, 0, entry);
    this.render();
  }

  /* -------------------------------------------- */

  /**
   * @hidden
   * @override
   */
  async _preparePartContext(partId) {
    const editable = this.isEditable;

    switch (partId) {
      case "form":
        return {
          editable,
          cssClass: editable ? "" : "locked",
          document: this.document,
          id: this.name,
          entries: this.entries,
          fields: this.fields,
          dtypes: this.dtypes,
        };
      case "footer":
        if (!editable) return {};
        return {
          buttons: [{ type: "submit", label: "PF1.Save", icon: "fa-regular fa-floppy-disk" }],
        };
    }

    return {};
  }

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    // Disable form if not editable
    if (!this.isEditable) {
      for (const el of this.element.querySelectorAll(".window-content :is(input,button,select)")) {
        el.disabled = true;
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Alias the name property
   *
   * @type {string}
   */
  get attribute() {
    return this.options.name;
  }

  /* -------------------------------------------- */

  /**
   * Get the list of fields
   *
   * @type {string[]}
   */
  get fields() {
    return this.options.fields.split(";");
  }

  /* -------------------------------------------- */

  /**
   * Get the list of data types
   *
   * @type {string[]}
   */
  get dtypes() {
    return this.options.dtypes.split(";");
  }

  /* -------------------------------------------- */

  /**
   * Get the data entry length
   *
   * @type {number}
   */
  get dataCount() {
    return this.fields.length;
  }

  /* -------------------------------------------- */

  /**
   * Provides default data for a new list entry
   *
   * @abstract
   * @param event
   * @protected
   * @returns {object}
   */
  _getNewEntry(event) {
    return {};
  }

  /* -------------------------------------------- */

  /**
   * Add a new entry to the list
   *
   * @internal
   * @param event
   * @this {AbstractListSelector}
   * @returns {Promise<void>}
   */
  static async _onAddEntry(event) {
    event.preventDefault();
    this.entries.push(this._getNewEntry(event));
    return this.render();
  }

  /* -------------------------------------------- */

  /**
   * Delete an existing entry from the list
   *
   * @internal
   * @param event
   * @this {AbstractListSelector}
   * @returns {Promise<void>}
   */
  static async _onDeleteEntry(event) {
    event.preventDefault();
    const a = event.target;

    const tr = a.closest("tr");
    const index = parseInt(tr.dataset.index);
    this.entries.splice(index, 1);
    return this.render();
  }

  /* -------------------------------------------- */

  /**
   * Update internal data snapshot on form change
   *
   * @override
   * @hidden
   * @this {AbstractListSelector}
   * @param formConfig
   * @param event
   * @returns {Promise<void>}
   */
  _onChangeForm(formConfig, event) {}

  /* -------------------------------------------- */

  /**
   * Provides update data for saves
   *
   * @abstract
   * @protected
   * @returns {object}
   */
  _getUpdateData() {
    return {};
  }

  /* -------------------------------------------- */

  /**
   * Save the new data back to the document.
   *
   * @internal
   * @this {AbstractListSelector}
   * @param {SubmitEvent} event               The originating form submission event
   * @param {HTMLFormElement} form            The form element that was submitted
   * @param {FormDataExtended} formData       Processed data for the submitted form
   * @param {object} formData.object          The object of the form
   * @returns {Promise<void>}
   */
  static async _onCommitChanges(event, form, formData) {
    this.document.update(this._getUpdateData());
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
}
