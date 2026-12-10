import { MeasuredTemplatePF } from "./measure.mjs";

/**
 * A helper class for building MeasuredTemplates for PF1 spells and abilities
 *
 * @deprecated - Measured templates are going away. To be removed with PF1 v13.
 */
export class AbilityTemplate extends MeasuredTemplatePF {
  #controller = new AbortController();

  /** @type {boolean} */
  #isHexagonal = canvas.grid.isHexagonal;
  #isCone = this.document.t === CONST.MEASURED_TEMPLATE_TYPES.CONE;
  // #isRect = this.document.t === "rect";

  SNAP_MODE
    = CONST.GRID_SNAPPING_MODES.CENTER | CONST.GRID_SNAPPING_MODES.EDGE_MIDPOINT | CONST.GRID_SNAPPING_MODES.CORNER;

  /**
   * Supported template types
   */
  static SUPPORTED_TYPES = new Set(/** @type {const} */ (["cone", "circle", "rect", "ray"]));

  /**
   * Targeting settings stored on the template's flags
   *
   * @returns {{ enabled: boolean, disposition: CONST.TOKEN_DISPOSITIONS }|undefined} Targeting settings, or undefined if not set
   */
  targeting = this.document.getFlag("pf1-next", "targeting");

  /**
   * A factory method to create an AbilityTemplate instance using provided data
   *
   * @param {object} data - Data used to create the template
   * @param {"cone" | "circle" | "rect" | "ray"} data.type - The type of template
   * @param {number} data.distance - The distance/size of the template
   * @param {string} [data.texture=null] - Path to template texture
   * @param {string} [data.color=game.user.color] - Template color
   * @param {object} [data.flags] - Additional flags stored on the template
   * @param {object} [options]
   * @param {pf1.models.components.Action} [options.action]
   * @returns {AbilityTemplate | null} - The template object, or null if the data does not produce a template
   */
  static fromData(data, { action } = {}) {
    const { type, distance, flags } = data;
    if (!type || !distance || !canvas.scene) return null;
    if (!this.SUPPORTED_TYPES.has(type)) return null;

    // Prepare template data
    const templateData = {
      t: type,
      distance: distance || game.system.grid.distance,
      flags,
      fillColor: data.color ?? game.user.color,
      texture: data.texture ?? null,
    };

    // Additional type-specific data
    switch (type) {
      case CONST.MEASURED_TEMPLATE_TYPES.CONE:
        templateData.angle = game.canvas.grid.isHexagonal
          ? 60
          : 90;
        break;
      case CONST.MEASURED_TEMPLATE_TYPES.RECTANGLE:
        templateData.distance = distance * Math.SQRT2;
        templateData.direction = 45;
        break;
      case CONST.MEASURED_TEMPLATE_TYPES.RAY:
        templateData.width = CONFIG.MeasuredTemplate.defaults.width;
        break;
    }

    // Return the template constructed from the item data
    const cls = CONFIG.MeasuredTemplate.documentClass;
    const template = new cls(templateData, { parent: canvas.scene });
    const object = new this(template);
    object.action = action;
    return object;
  }

  /* -------------------------------------------- */

  /**
   * Creates a preview of the spell template
   *
   * @override
   * @param {Event} _event - The initiating click event
   * @returns {Promise<object>} - Result
   */
  async drawPreview(_event) {
    const initialLayer = canvas.activeLayer;
    await this.draw();
    this.layer.activate();
    this.layer.preview.addChild(this);
    return this.activatePreviewListeners(initialLayer);
  }

  /* -------------------------------------------- */

  // Event handlers
  #events = {
    confirm: this._onConfirm.bind(this),
    cancel: this._onCancel.bind(this),
    move: this._onMove.bind(this),
    rotate: this._onRotate.bind(this),
  };

  // Initial layer
  #initialLayer;

  // Snapshot of prior user targets so cancelling template placement restores them cleanly
  #previousTargetIds = [];

  /**
   * Activate listeners for the template preview
   *
   * @param {CanvasLayer} initialLayer  The initially active CanvasLayer to re-activate after the workflow is complete
   * @returns {Promise<object>} Returns result object
   */
  activatePreviewListeners(initialLayer) {
    this.#initialLayer = initialLayer;
    this.#previousTargetIds = Array.from(game.user?.targets ?? [], (t) => t.id).filter(Boolean);

    const { resolve, reject, promise } = Promise.withResolvers();

    // Locally clear preview targets without broadcasting deletion of prior targets
    game.user?._onUpdateTokenTargets?.([]);

    // Prepare events
    this.#events.resolve = resolve;
    this.#events.reject = reject;

    // Prevent interactions with control icon
    // This also allows left and right click to work correctly
    if (this.controlIcon) this.controlIcon.removeAllListeners();

    // Activate listeners
    canvas.stage.on("pointermove", this.#events.move);
    canvas.stage.on("click", this.#events.confirm);
    canvas.app.view.addEventListener("contextmenu", this.#events.cancel, { signal: this.#controller.signal });
    canvas.app.view.addEventListener("wheel", this.#events.rotate, { signal: this.#controller.signal });

    return promise;
  }

  // Update placement (mouse-move)
  _onMove(event) {
    event.stopPropagation();

    const center = event.data.getLocalPosition(this.layer);
    const pos = canvas.grid.getSnappedPoint(center, { mode: this.SNAP_MODE });

    // TODO: Adjust template size if placing in middle of a square (especially if on a token)

    this.document.updateSource({
      x: pos.x,
      y: pos.y,
    });

    this.refresh();

    this._previewTargets();
  }

  _previewTargets() {
    const targeting = this.targeting;
    if (targeting?.enabled === false) return [];

    const targets = this.getTokensWithin().filter(
      (t) =>
        t.visible
        && t.document.disposition !== CONST.TOKEN_DISPOSITIONS.SECRET
        && (targeting?.disposition === undefined || t.document.disposition === targeting.disposition),
    );

    // Simulate targets (local only)
    // NOTE: If user was targeting something prior, those are never restored.
    // Assumption is that this preview becomes the new truth.
    // BUG: They are not restored even if placement is cancelled.
    game.user._onUpdateTokenTargets(targets.map((t) => t.id));
  }

  /**
   * Cancel the workflow (right-click)
   *
   * @param {Event} event
   */
  _onCancel(event) {
    console.debug("PF1 | Cancelling template placement for", this.action?.item?.name ?? "unknown");

    this._onFinish(event, { restorePreviousTargets: true });
    this.#events.reject();
  }

  // Confirm the workflow (left-click)
  _onConfirm(event) {
    console.debug("PF1 | Placing template for", this.action?.item?.name ?? "unknown");

    this._onFinish(event, { restorePreviousTargets: false });

    // Reject if template size is zero
    if (!this.document.distance) return this.#events.reject();

    // Create the template
    // TODO: This should create the template directly and resolve with it.
    const result = {
      result: true,
      place: async () => {
        /* global MeasuredTemplateDocument */
        this.document = await MeasuredTemplateDocument.create(this.document.toObject(), { parent: canvas.scene });
        return this.document;
      },
      delete: () => this.document.delete(),
    };

    this.#events.resolve(result);
  }

  /**
   * Rotate the template by 3 degree increments (mouse-wheel)
   *
   * @param {Event} event
   */
  _onRotate(event) {
    event.preventDefault(); // Prevent browser zoom
    event.stopPropagation(); // Prevent other handlers

    let { distance, direction } = this.document,
      delta;

    // Direction of rotation
    const wheelDir = Math.sign(event.deltaY);

    if (event.ctrlKey) {
      delta = canvas.dimensions.distance * -wheelDir;
      distance = Math.max(0, distance + delta); // Should limit to single grid cell instead
    }
    else {
      let snap;
      const isHex = this.#isHexagonal;
      if (this.#isCone) {
        snap = event.shiftKey ? (isHex ? 60 : 90) : (isHex ? 30 : 45);
      }
      else {
        snap = event.shiftKey ? 15 : 5;
      }

      direction += snap * wheelDir;
    }

    this.document.updateSource({ distance, direction });

    this.refresh();
  }

  /** @override */
  _onClickRight(event) {
    event.stopPropagation(); // Prevent right click counting as left click
  }

  /**
   * @param {Event} event
   * @param {object} [options]
   * @param {boolean} [options.restorePreviousTargets=false]
   */
  _onFinish(event, { restorePreviousTargets = false } = {}) {
    // Call Foundry's preview cleanup
    this.layer?._onDragLeftCancel?.(event);

    // Restore prior targets on cancel (filtering out deleted tokens); clear simulated local targets on confirm
    const liveIds = restorePreviousTargets
      ? this.#previousTargetIds.filter((id) => {
          const placeables = canvas?.tokens?.placeables;
          if (Array.isArray(placeables)) return placeables.some((t) => t?.id === id);
          if (canvas?.scene?.tokens?.has) return canvas.scene.tokens.has(id);
          return true;
        })
      : [];
    game?.user?._onUpdateTokenTargets?.(liveIds);

    // Remove event listeners
    this.#controller?.abort();
    this.#controller = null;

    // PIXI containers do not support AbortController
    canvas?.stage?.off?.("pointermove", this.#events?.move);
    canvas?.stage?.off?.("click", this.#events?.confirm);

    // Restore previously used layer
    this.#initialLayer?.activate?.();
  }
}
