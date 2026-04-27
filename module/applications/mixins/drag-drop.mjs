/**
 * Drag & Drop Mixin
 *
 * @internal
 * @template T
 * @param {T} BaseApplication
 * @returns {T}
 */
export function DragDrop(BaseApplication) {
  return class extends BaseApplication {
    #dragDrop = this.#createDragDropHandlers();

    /* -------------------------------------------- */

    /**
     * Create drag-and-drop workflow handlers for this Application
     *
     * @private
     * @returns {DragDrop[]}     An array of DragDrop handlers
     */
    #createDragDropHandlers() {
      return (
        this.options.dragDrop?.map((d) => {
          d.permissions = {
            dragstart: this._canDragStart.bind(this),
            drop: this._canDragDrop.bind(this),
          };
          d.callbacks = {
            dragstart: this._onDragStart.bind(this),
            dragover: this._onDragOver.bind(this),
            drop: this._onDrop.bind(this),
          };
          return new foundry.applications.ux.DragDrop.implementation(d);
        }) ?? []
      );
    }

    /* -------------------------------------------- */

    /**
     * Actions performed after any render of the Application.
     * Post-render steps are not awaited by the render process.
     *
     * @override
     * @hidden
     * @param {ApplicationRenderContext} context      Prepared context data
     * @param {RenderOptions} options                 Provided render options
     */
    _onRender(context, options) {
      super._onRender(context, options);

      const content = this.element.querySelector(".window-content");
      for (const d of this.#dragDrop) d.bind(content);
    }

    /* -------------------------------------------- */

    /**
     * Define whether a user is able to begin a dragstart workflow for a given drag selector
     *
     * @hidden
     * @protected
     * @param {string} selector       The candidate HTML selector for dragging
     * @returns {boolean}             Can the current user drag this selector?
     */
    _canDragStart(selector) {
      return true;
    }

    /* -------------------------------------------- */

    /**
     * Define whether a user is able to conclude a drag-and-drop workflow for a given drop selector
     *
     * @hidden
     * @protected
     * @param {string} selector       The candidate HTML selector for the drop target
     * @returns {boolean}             Can the current user drop on this selector?
     */
    _canDragDrop(selector) {
      return true;
    }

    /* -------------------------------------------- */

    /**
     * Callback actions which occur at the beginning of a drag start workflow.
     *
     * @abstract
     * @param {DragEvent} event       The originating DragEvent
     */
    _onDragStart(event) {}

    /* -------------------------------------------- */

    /**
     * Callback actions which occur when a dragged element is over a drop target.
     *
     * @abstract
     * @param {DragEvent} event       The originating DragEvent
     */
    _onDragOver(event) {}

    /* -------------------------------------------- */

    /**
     * Callback actions which occur when a dragged element is dropped on a target.
     *
     * @abstract
     * @param {DragEvent} event       The originating DragEvent
     */
    async _onDrop(event) {}
  };
}
