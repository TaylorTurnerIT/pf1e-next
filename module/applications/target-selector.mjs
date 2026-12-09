const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Token document fields that change a token's occupied cells or what it can see.
 *
 * Mirrors Foundry's `BaseToken.MOVEMENT_FIELDS`.
 *
 * @type {string[]}
 */
const GEOMETRY_FIELDS = ["x", "y", "width", "height", "depth", "elevation", "shape", "level"];

export class TargetSelector extends HandlebarsApplicationMixin(ApplicationV2) {
  /**
   * The target selector currently claiming the canvas, if any.
   *
   * @type {TargetSelector|null}
   */
  static #active = null;

  /**
   * The canvas tool that was active before a target selector took over, restored once the selector
   * holding the slot closes.
   *
   * @type {{tool: string, control: string}|null}
   */
  static #previousTool = null;

  /**
   * The currently active target selector, or `null` if none is open.
   *
   * @type {TargetSelector|null}
   */
  static get active() {
    return TargetSelector.#active;
  }

  /**
   * Internal resolvers for the promise that will be resolved when the user submits the target selection form or closes the application.
   *
   * @type {{resolve: Function, reject: Function}} - An object containing the resolve and reject functions for the promise.
   */
  #resolvers = Promise.withResolvers();
  /**
   * A promise that resolves when the user submits the target selection form or closes the application.
   * The resolved value is an object containing arrays of valid and invalid target IDs, or null if the application was closed without submission.
   *
   * @type {Promise<TargetSelectorResponse>}
   */
  get promise() {
    return this.#resolvers.promise;
  }

  /**
   * @override
   * @hidden
   */
  static DEFAULT_OPTIONS = {
    id: "target-selector-{id}",
    tag: "form",
    form: {
      handler: this._onSubmit,
      submitOnChange: false,
      closeOnSubmit: true,
    },
    classes: ["pf1", "target-selector", "standard-form"],
    window: {
      icon: "fa-solid fa-crosshairs",
      title: "PF1.Application.TargetSelector.Title",
      minimizable: false,
      resizable: false,
    },
    position: {
      width: 400,
      top: 60,
      left: 100,
    },
    source: null,
    maxTargets: Infinity,
    range: Infinity,
    spacing: Infinity,
  };

  /**
   * @hidden
   */
  static PARTS = {
    form: {
      root: true,
      template: "systems/pf1-next/templates/apps/target-selector.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * Occupied cell centers of each selected target, keyed by token ID.
   *
   * @type {Map<string, Array<{x: number, y: number}>>}
   */
  #targets = new Map();

  /**
   * Origin points used for range calculations. For large source tokens this includes all occupied cell centers.
   *
   * @type {Array<{x: number, y: number}>}
   */
  #originCells = [];

  /**
   * Signature of the current origin cells, used to detect when the sight polygons have to be recomputed.
   *
   * @type {string}
   */
  #originSignature = "";

  /**
   * Occupied cells per token, keyed by token ID, memoized across redraws.
   *
   * @type {Map<string, {key: string, cells: Array<{x: number, y: number}>}>}
   */
  #cellCache = new Map();

  /**
   * Internal list of hook IDs for cleanup.
   *
   * @type {Array<{id: string, type: string}>}
   */
  #hookIds = [];

  /**
   * Generate a unique layer ID for this instance of the TargetSelector application.
   *
   * @returns {string} A unique layer ID string based on the application ID.
   */
  get highlightLayerId() {
    return `target-selector-${this.id}`;
  }

  /**
   * The source token placeable, or null if the selector has no source or it is no longer on the canvas.
   *
   * @type {Token|null}
   */
  get #sourceToken() {
    if (!this.options.source) return null;
    return canvas.tokens.get(this.options.source.id) ?? null;
  }

  /**
   * Whether the sight polygons have to be recomputed on the next redraw.
   *
   * @category Redraw Scheduling
   * @type {boolean}
   */
  #visionDirty = false;

  /**
   * Whether a redraw is already queued on the canvas ticker.
   *
   * @category Redraw Scheduling
   * @type {boolean}
   */
  #redrawQueued = false;

  /**
   * Queue a redraw for the current frame.
   *
   * @category Redraw Scheduling
   * @param {object} [options={}] - Invalidation options
   * @param {boolean} [options.vision=false] - Whether the sight polygons are stale and must be recomputed.
   */
  #invalidate({ vision = false } = {}) {
    this.#visionDirty ||= vision;
    if (this.#redrawQueued) return;
    this.#redrawQueued = true;
    canvas.app.ticker.addOnce(this.#redraw, this, PIXI.UPDATE_PRIORITY.LOW);
  }

  /**
   * Redraw the highlight from live canvas state.
   *
   * @category Redraw Scheduling
   */
  #redraw() {
    this.#redrawQueued = false;
    const vision = this.#visionDirty;
    this.#visionDirty = false;

    if (!canvas.ready || !canvas.interface.grid.getHighlightLayer(this.highlightLayerId)) return;

    this.#updateHighlight({ vision });
  }

  /**
   * Register hooks, initialize highlight layer and trigger first render pass.
   *
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {foundry.applications.types.ApplicationRenderContext} context - Application render context
   * @param {foundry.applications.types.ApplicationRenderOptions} options - Application render options
   */
  async _preFirstRender(context, options) {
    await super._preFirstRender(context, options);

    // If we're not on target tool, switch to it and persist last active tool, so we can restore it
    // when the last active target selector is closed.
    if (ui.controls.tool.name !== "target" || ui.controls.control.name !== "tokens") {
      TargetSelector.#previousTool = {
        tool: ui.controls.tool.name,
        control: ui.controls.control.name,
      };
      await ui.controls.activate({ control: "tokens", tool: "target" });
    }

    this.#hookIds.push(
      {
        id: Hooks.on("targetToken", this.#onTargetChanges.bind(this)),
        type: "targetToken",
      },
      {
        id: Hooks.on("moveToken", this.#onTokenMove.bind(this)),
        type: "moveToken",
      },
      {
        id: Hooks.on("sightRefresh", this.#onSightRefresh.bind(this)),
        type: "sightRefresh",
      },
      {
        id: Hooks.on("refreshToken", this.#onRefreshToken.bind(this)),
        type: "refreshToken",
      },
      {
        id: Hooks.on("updateToken", this.#onTokenUpdate.bind(this)),
        type: "updateToken",
      },
      {
        id: Hooks.on("deleteToken", this.#onDeleteToken.bind(this)),
        type: "deleteToken",
      },
    );
    canvas.interface.grid.addHighlightLayer(this.highlightLayerId);
    this.#updateHighlight({ vision: true });
  }

  /**
   * Cleanup highlights and hooks, then resolve and return targets.
   *
   * @private
   * @this {TargetSelector}
   * @param {SubmitEvent} _event - The submit event triggered by the form submission.
   * @param {HTMLFormElement} _form - The form element that was submitted.
   * @param {FormDataExtended} _formData - An extended FormData object containing the data from the submitted form.
   */
  static async _onSubmit(_event, _form, _formData) {
    const validTargetIds = [...this.#validTargetIds];
    const invalidTargetIds = [...this.#invalidTargetIds];
    this.#resolvers.resolve({
      valid: validTargetIds,
      invalid: invalidTargetIds,
      all: [...validTargetIds, ...invalidTargetIds],
      problems: this.#problems,
    });
  }

  /**
   * @type {Array<PIXI.Polygon>}
   */
  #rangePolygons = [];
  /**
   * @type {Array<{offset: {i: number, j: number}, center: {x: number, y: number}, topLeft: {x: number, y: number}}>}
   */
  #visibleCellsInRange;

  /**
   * Return cells that are within vision and range of the source token.
   * Cached after the first calculation, and recalculated when the source token moves or vision changes.
   *
   * @param {object} options - Options for calculating visible cells.
   * @param {boolean} options.reset - Whether to reset the cache and recalculate the visible cells.
   * @returns {Array<{offset: {i: number, j: number}, center: {x: number, y: number}, topLeft: {x: number, y: number}}>} - Array of visible cells
   */
  #getVisibleCellsInRange({ reset = false } = {}) {
    if (this.#visibleCellsInRange && !reset) return this.#visibleCellsInRange;

    const grid = canvas.grid;
    const token = this.#sourceToken;

    const { distancePixels, size, maxR } = canvas.dimensions;
    const rangePixels = distancePixels * this.options.range + size / 2;
    // Clamp to the canvas diagonal so an unlimited range stays finite.
    const clamp = (value) => (value > 0 && value < maxR ? value : maxR);

    // Sight radius must cover every cell in range; no square grid diagonal rule exceeds `range * sqrt(2)`.
    const radius = clamp(rangePixels * Math.SQRT2);

    // Sweep from the source's own elevation and level, or it is clipped against the wrong surfaces.
    const elevation = token?.document.elevation ?? 0;
    const level = canvas.scene?.levels.get(token?.document.level) ?? canvas.level;

    this.#rangePolygons = this.#originCells.map((origin) =>
      CONFIG.Canvas.polygonBackends.sight.create(
        { x: origin.x, y: origin.y, elevation },
        {
          type: "sight",
          radius,
          useThreshold: true,
          level,
        },
      ),
    );

    const bounds = this.#getSearchBounds(this.#originCells, clamp(rangePixels));
    const [i0, j0, i1, j1] = grid.getOffsetRange(bounds);
    const visibleCells = [];

    // The offset range's upper bound is exclusive.
    for (let i = i0; i < i1; i++) {
      for (let j = j0; j < j1; j++) {
        const offset = { i, j };
        const pointCoordinates = grid.getCenterPoint(offset);

        if (this.#isPointInRange(pointCoordinates)) {
          visibleCells.push({
            offset,
            center: pointCoordinates,
            topLeft: grid.getTopLeftPoint(offset),
          });
        }
      }
    }

    this.#visibleCellsInRange = visibleCells;
    return this.#visibleCellsInRange;
  }

  /**
   * Return cells within spacing of every selected target, for selectors that have no source to measure range or
   * vision from. Nothing is highlighted until at least one target is selected, since without an origin or a spacing
   * limit there is no area to bound the search to.
   *
   * @returns {Array<{offset: {i: number, j: number}, center: {x: number, y: number}, topLeft: {x: number, y: number}}>} - Array of candidate cells
   */
  #getCellsNearTargets() {
    const { spacing } = this.options;
    if (!this.#targets.size || !Number.isFinite(spacing)) return [];

    const grid = canvas.grid;
    const targetCells = [...this.#targets.values()].flat();
    const bounds = this.#getSearchBounds(targetCells, canvas.dimensions.distancePixels * spacing);
    const [i0, j0, i1, j1] = grid.getOffsetRange(bounds);
    const cells = [];

    // The offset range's upper bound is exclusive.
    for (let i = i0; i < i1; i++) {
      for (let j = j0; j < j1; j++) {
        const offset = { i, j };
        cells.push({
          offset,
          center: grid.getCenterPoint(offset),
          topLeft: grid.getTopLeftPoint(offset),
        });
      }
    }

    return cells;
  }

  /**
   * Bounding box of every cell that could possibly be in reach of the given cells, clamped to the canvas.
   *
   * @param {Array<{x: number, y: number}>} cells - Cell centers to bound.
   * @param {number} radius - Reach radius in pixels.
   * @returns {PIXI.Rectangle} - The search bounds.
   */
  #getSearchBounds(cells, radius) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const cell of cells) {
      if (cell.x < minX) minX = cell.x;
      if (cell.x > maxX) maxX = cell.x;
      if (cell.y < minY) minY = cell.y;
      if (cell.y > maxY) maxY = cell.y;
    }

    if (!Number.isFinite(minX)) return new PIXI.Rectangle(0, 0, 0, 0);

    const bounds = new PIXI.Rectangle(minX, minY, maxX - minX, maxY - minY);
    // Cells are given as centers, so pad by a full cell.
    bounds.pad(radius + canvas.grid.size);
    bounds.fit(canvas.dimensions.rect);
    return bounds;
  }

  /**
   * Check if a point is inside any source-origin sight polygon.
   *
   * @param {{x: number, y: number}} point - Point to test.
   * @returns {boolean} True if the point is within any origin-based range polygon.
   */
  #isPointInRange(point) {
    const isVisibleByPolygon = this.#rangePolygons.some((polygon) => polygon.contains(point.x, point.y));
    if (!isVisibleByPolygon) return false;

    const originPoints = this.#originCells;
    const distance = this.#measureNearestDistance(originPoints, [point]);
    return distance <= this.options.range + 0.5;
  }

  /**
   * Current valid selected target IDs.
   *
   * @type {Set<string>}
   */
  #validTargetIds = new Set();

  /**
   * Current invalid selected target IDs.
   *
   * @type {Set<string>}
   */
  #invalidTargetIds = new Set();

  /**
   * Selection problems in the form {targetId, sourceId, problem, distance}
   *
   * @type {Array<{targetId: string, sourceId: string, problem: string, distance: number}>}
   */
  #problems = [];

  /**
   * Return the occupied cell centers of a token, memoized for as long as its geometry is unchanged.
   *
   * @param {Token} token - The token placeable to measure.
   * @returns {Array<{x: number, y: number}>} - The occupied cell centers of the token.
   */
  #getOccupiedCells(token) {
    const doc = token.document;
    const key = GEOMETRY_FIELDS.map((field) => doc[field]).join(",");

    const cached = this.#cellCache.get(token.id);
    if (cached?.key === key) return cached.cells;

    const cells = token.getOccupiedCells({ center: true });
    this.#cellCache.set(token.id, { key, cells });
    return cells;
  }

  /**
   * Measure the nearest distance between two sets of points, used for range and spacing checks. Uses canvas.grid.measurePath to account for diagonal movement rules.
   *
   * @param {Array<{x: number, y: number}>} sourcePoints - The source points to measure from.
   * @param {Array<{x: number, y: number}>} targetPoints - The target points to measure to.
   * @returns {number} - The nearest distance between the source and target points.
   */
  #measureNearestDistance(sourcePoints, targetPoints) {
    let minDistance = Infinity;

    for (const source of sourcePoints) {
      for (const target of targetPoints) {
        const distance = canvas.grid.measurePath([
          { x: source.x, y: source.y },
          { x: target.x, y: target.y },
        ]).distance;

        if (distance < minDistance) minDistance = distance;
      }
    }

    return minDistance;
  }

  /**
   * Highlight all occupied grid cells of a given token.
   *
   * @param {string} tokenId - ID of the token placeable to highlight.
   * @param {string} [color="red"] - Highlight color.
   * @param {number} [alpha=0.5] - Highlight opacity.
   */
  #highlightTokenSquares(tokenId, color = "red", alpha = 0.5) {
    const token = canvas.tokens.get(tokenId);
    if (!token) return;

    const sceneRect = canvas.dimensions.sceneRect;
    for (const cell of token.getOccupiedCells()) {
      // Ignore cells outside the playable area
      if (!sceneRect.contains(cell.x, cell.y)) continue;
      canvas.interface.grid.highlightPosition(this.highlightLayerId, {
        x: cell.x,
        y: cell.y,
        color,
        alpha,
      });
    }
  }

  /**
   * Redraw highlight layer from the current state of the canvas.
   *
   * @param {object} options - Options for updating the highlight.
   * @param {boolean} options.vision - Whether the sight polygons are stale and must be recomputed.
   */
  #updateHighlight({ vision = false } = {}) {
    const sourceToken = this.#sourceToken;
    if (this.options.source && !sourceToken) {
      this.close();
      return;
    }

    const previousValidTargets = new Set(this.#validTargetIds);
    const previousInvalidTargets = new Set(this.#invalidTargetIds);

    this.#originCells = sourceToken ? this.#getOccupiedCells(sourceToken) : [];
    const originSignature = this.#originCells.map((cell) => `${cell.x},${cell.y}`).join(";");
    if (originSignature !== this.#originSignature) {
      this.#originSignature = originSignature;
      vision = true;
    }

    this.#targets.clear();
    const hiddenTargetIds = [];
    for (const token of game.user.targets) {
      if (!token.isVisible) {
        hiddenTargetIds.push(token.id);
        continue;
      }
      this.#targets.set(token.id, this.#getOccupiedCells(token));
    }

    canvas.interface.grid.clearHighlightLayer(this.highlightLayerId);
    let visibleCells = sourceToken ? this.#getVisibleCellsInRange({ reset: vision }) : this.#getCellsNearTargets();
    this.#validTargetIds.clear();
    this.#invalidTargetIds.clear();
    const previousProblems = this.#problems;
    this.#problems = [];

    for (const targetId of hiddenTargetIds) {
      // Not highlighted; that would give away the position of a token the user cannot see.
      this.#problems.push({ targetId, problem: "sight", distance: null });
      this.#invalidTargetIds.add(targetId);
    }

    const sourcePoints = this.#originCells;

    const visibleTargetsInRange = [];
    for (const [targetId, targetPoints] of this.#targets) {
      const isVisibleInRange = !sourceToken || targetPoints.some((point) => this.#isPointInRange(point));

      if (!isVisibleInRange) {
        const distance = this.#measureNearestDistance(sourcePoints, targetPoints);
        this.#problems.push({
          targetId: targetId,
          problem: distance < this.options.range + 0.5 ? "sight" : "range",
          distance: distance,
        });
        this.#invalidTargetIds.add(targetId);
        this.#highlightTokenSquares(targetId);
        continue;
      }

      visibleTargetsInRange.push([targetId, targetPoints]);
    }

    for (let i = 0; i < visibleTargetsInRange.length; i++) {
      const [target1Id, target1Points] = visibleTargetsInRange[i];
      if (this.#invalidTargetIds.has(target1Id)) continue;
      this.#validTargetIds.add(target1Id);

      visibleCells = visibleCells.filter(
        (cell) => this.#measureNearestDistance(target1Points, [cell.center]) <= this.options.spacing,
      );

      for (let j = i + 1; j < visibleTargetsInRange.length; j++) {
        const [target2Id, target2Points] = visibleTargetsInRange[j];

        const distance = this.#measureNearestDistance(target1Points, target2Points);
        if (distance > this.options.spacing) {
          this.#problems.push({
            targetId: target2Id,
            sourceId: target1Id,
            problem: "distance",
            distance,
          });
          this.#invalidTargetIds.add(target2Id);
          this.#highlightTokenSquares(target2Id);
        }
      }
    }

    const sceneRect = canvas.dimensions.sceneRect;
    for (const cell of visibleCells) {
      // Ignore cells outside the playable area
      if (!sceneRect.contains(cell.topLeft.x, cell.topLeft.y)) continue;
      canvas.interface.grid.highlightPosition(this.highlightLayerId, {
        ...cell.topLeft,
        color: game.user.color,
        alpha: 0.25,
      });
    }

    // Prevent app flickering, only re-render if target status has changed
    const setsEqual = (a, b) => a.size === b.size && [...a].every((value) => b.has(value));

    const collator = pf1.utils.i18n.sortCollator;
    const problemSignature = (problems) =>
      problems
        .map(({ targetId, sourceId, problem }) => `${targetId}:${sourceId ?? ""}:${problem}`)
        .sort((a, b) => collator.compare(a, b))
        .join("|");
    const requiresRender
      = !setsEqual(this.#validTargetIds, previousValidTargets)
        || !setsEqual(this.#invalidTargetIds, previousInvalidTargets)
        || problemSignature(this.#problems) !== problemSignature(previousProblems);
    if (requiresRender) this.render({ parts: ["form"] });
  }

  /**
   * Queue an update when the user changes target selection.
   *
   * @param {documents.User} user - The user who changed the target selection.
   * @param {canvas.placeables.Token} token - The token that was targeted or untargeted.
   * @param {boolean} targeted - Whether the token was targeted (true) or untargeted (false).
   */
  #onTargetChanges(user, token, targeted) {
    if (user.id !== game.user.id) return;
    this.#invalidate();
  }

  /**
   * Queue a full update when canvas visibility changes.
   */
  #onSightRefresh() {
    this.#cellCache.clear();
    this.#invalidate({ vision: true });
  }

  /**
   * Queue an update once a token placeable has had its render flags applied.
   *
   * @param {Token} token - The token that was refreshed.
   * @param {Record<string, boolean>} flags - The render flags that were applied.
   */
  #onRefreshToken(token, flags) {
    if (!flags.refreshPosition && !flags.refreshVisibility && !flags.refreshSize && !flags.refreshElevation) {
      return;
    }

    const isSource = token.id === this.options.source?.id;
    if (!isSource && !this.#targets.has(token.id) && !game.user.targets.has(token)) return;

    this.#invalidate({ vision: isSource });
  }

  /**
   *  Delete token removal
   *
   * @param {TokenDocument} token - The token document that was deleted.
   * @param {Partial<DatabaseUpdateOperation>} options - The type of update operation performed.
   * @param {string} userId - The ID of the user who performed the update.
   * @returns {Promise<void>} - A promise that resolves when the token deletion handling is complete.
   */
  async #onDeleteToken(token, options, userId) {
    // If source has been deleted, abort targeting operation
    if (this.options.source && token.id === this.options.source.id) {
      return this.close();
    }

    this.#cellCache.delete(token.id);

    // If any other target has been deleted, redraw without it
    if (this.#targets.has(token.id)) this.#invalidate();
  }

  /**
   * Queue an update when a token's geometry changes.
   *
   * @param {TokenDocument} token - The token that was updated.
   * @param {object} changed - The changed data of the token update.
   * @param {Partial<DatabaseUpdateOperation>} options - The type of update operation performed.
   * @param {string} userId - The ID of the user who performed the update.
   */
  async #onTokenUpdate(token, changed, options, userId) {
    if (!GEOMETRY_FIELDS.some((field) => field in changed)) return;

    const isSource = token.id === this.options.source?.id;
    if (!isSource && !this.#targets.has(token.id)) return;

    this.#invalidate({ vision: true });
  }

  /**
   * Queue an update when a token is moved.
   *
   * @param {TokenDocument} token - The token that was moved.
   * @param {TokenMovementOperation} movement - The movement data, including the destination coordinates.
   * @param {Partial<DatabaseUpdateOperation>} operation - The type of movement operation performed.
   * @param {documents.User} user - The user who moved the token.
   */
  #onTokenMove(token, movement, operation, user) {
    const isSource = token.id === this.options.source?.id;
    this.#invalidate({ vision: isSource });
  }

  /**
   * Delete highlight layer and hooks.
   *
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {foundry.applications.types.ApplicationCloseOptions} options - Application close options
   */
  async _tearDown(options) {
    try {
      await super._tearDown(options);

      canvas.app?.ticker.remove(this.#redraw, this);
      this.#redrawQueued = false;
      this.#cellCache.clear();

      canvas.interface?.grid.destroyHighlightLayer(this.highlightLayerId);
    }
    finally {
      for (const hook of this.#hookIds) {
        Hooks.off(hook.type, hook.id);
      }
      this.#hookIds = [];

      await this.#release();
    }
  }

  /**
   * Give up the active slot and restore the canvas tool, if this selector still holds the slot.
   */
  async #release() {
    if (TargetSelector.#active !== this) return;
    TargetSelector.#active = null;

    // Restore original tool when tool is still on target selection.
    // Otherwise, user switched to a different tool, so don't interfere with that.
    if (TargetSelector.#previousTool) {
      if (ui.controls.tool.name === "target" && ui.controls.control.name === "tokens") {
        await ui.controls.activate(TargetSelector.#previousTool);
      }
      TargetSelector.#previousTool = null;
    }
  }

  /**
   * Localized explanation of why a target was rejected.
   *
   * @param {object} problem - The problem to describe.
   * @param {"range"|"sight"|"distance"} problem.type - Why the target was rejected.
   * @param {number|null} [problem.distance] - Measured distance, for the problems that have one.
   * @param {string} [problem.name] - Name of the other target a `distance` problem was measured against.
   * @returns {string} - The localized description.
   */
  static getProblemLabel({ type, distance, name } = {}) {
    const distanceUnits = pf1.settings.distance.metric
      ? pf1.config.measureUnitsShort.m
      : pf1.config.measureUnitsShort.ft;

    return _loc(`PF1.Application.TargetSelector.Problem.${type}`, {
      name: name ?? "",
      distance: distance == null ? "" : pf1.utils.limitPrecision(distance, 2, "round"),
      gridUnits: distanceUnits,
    });
  }

  /**
   * Prepare application template render data.
   *
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {foundry.applications.types.ApplicationRenderOptions} options - Application render options
   * @returns {Promise<Record<string, unknown>>} - The context data for rendering the application template.
   */
  async _prepareContext(options) {
    const targets = game.user.targets;
    const distanceUnits = pf1.settings.distance.metric
      ? pf1.config.measureUnitsShort.m
      : pf1.config.measureUnitsShort.ft;

    const collator = pf1.utils.i18n.sortCollator;
    const validTargets = [...this.#validTargetIds]
      .map((id) => targets.find((token) => token.id === id))
      .filter(Boolean)
      .sort((a, b) => collator.compare(a.name, b.name));

    const invalidTargets = new Map();
    const errors = new Map();

    for (const { targetId, sourceId, problem: type, distance } of this.#problems) {
      const target = targets.find((token) => token.id === targetId);
      if (!target) continue;
      const problemSource = targets.find((token) => token.id === sourceId);

      let record = invalidTargets.get(targetId);
      if (!record) {
        record = {
          target,
          problems: [],
        };
      }

      record.problems.push({
        type,
        label: TargetSelector.getProblemLabel({ type, distance, name: problemSource?.name }),
      });
      invalidTargets.set(targetId, record);
      errors.set(type, (errors.get(type) || 0) + 1);
    }

    const selectedTargetCount = this.#validTargetIds.size + this.#invalidTargetIds.size;
    if (selectedTargetCount > this.options.maxTargets) {
      errors.set("count", selectedTargetCount - this.options.maxTargets);
    }

    const hasMaxTargets = isFinite(this.options.maxTargets);
    const hintVariant = (this.options.source ? "" : "NoSource") + (hasMaxTargets ? "WithMax" : "NoMax");
    const phraseArgs = {
      max: this.options.maxTargets,
      range: this.options.range,
      gridUnits: distanceUnits,
      name: this.options.source?.name,
      spacing: this.options.spacing,
      count: selectedTargetCount,
    };

    return {
      errors: [...errors].map(([type, count]) => ({ type, count })),
      source: this.options.source,
      distanceUnits,
      targets: {
        valid: validTargets,
        invalid: [...invalidTargets.values()],
      },
      hint: game.i18n.format("PF1.Application.TargetSelector.Hint." + hintVariant, phraseArgs),
      buttons: [
        {
          type: "submit",
          label: game.i18n.format(
            "PF1.Application.TargetSelector.Submit." + (hasMaxTargets ? "WithMax" : "NoMax"),
            phraseArgs,
          ),
          icon: "fa-solid fa-crosshairs",
        },
      ],
    };
  }

  /**
   * Cleanup on close, resolve promise without selections.
   *
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   */
  _onClose(options) {
    super._onClose(options);
    // Ensure promise is resolved.
    this.#resolvers.resolve(null);
  }

  /**
   * Cancel this selector because another one is taking over.
   *
   * @returns {Promise<void>}
   */
  async #cancel() {
    this.#resolvers.resolve(null);
    await this.close();
    await this.#release();
  }

  /**
   * Wait for user interaction with the target selector.
   *
   * Only one target selector can be open at a time. Opening another cancels the active one, whose
   * caller receives `null` just as it would from a manual close.
   *
   * @param {TargetSelectorOptions} options - Application render options.
   * @returns {Promise<TargetSelectorResponse>} - A promise that resolves when the target selector is submitted or closed.
   */
  static wait(options) {
    const app = new this(options);

    // Claim the slot synchronously so two calls in the same tick cannot both end up live.
    const previous = TargetSelector.#active;
    TargetSelector.#active = app;
    if (previous) {
      ui.notifications.warn("PF1.Application.TargetSelector.Superseded", { localize: true });
      previous.#cancel();
    }

    app.render({ force: true }).catch((error) => {
      console.error("PF1 | Target selector failed to render:\n", error);
      app.#cancel();
    });

    return app.promise;
  }
}
