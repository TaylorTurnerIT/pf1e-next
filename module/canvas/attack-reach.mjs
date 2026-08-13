/** @import { AttackReachHighlight } from "./attack-reach"; */

/**
 * Grid highlight manager
 */
class HighlightManager {
  name;
  borderColor;
  fillColor;
  _points = [];
  _id = foundry.utils.randomID();

  /** @type {GridLayer} */
  grid;

  /**
   * @param {number} fillColor - Highlight fill color.
   * @param {number} borderColor - Highlight border color.
   * @param {string} name - Highlight layer name.
   */
  constructor(fillColor = 0x00ff00, borderColor = 0x000000, name) {
    this.borderColor = borderColor;
    this.fillColor = fillColor;
    this.name = name;

    /** @type {GridLayer} */
    this.grid = canvas.interface.grid;
    this.layer = this.grid.addHighlightLayer(this.name);
  }

  /**
   * @param {Point} point - Top-left pixel point for one grid cell.
   */
  add(point) {
    this._points.push(point);
  }

  clear() {
    this.layer?.clear();
  }

  async render() {
    this.clear();

    const sceneRect = canvas.dimensions.sceneRect;

    const hlname = this.layer.name;
    const ig = this.grid;
    for (const p of this._points) {
      const { x, y } = p;
      // Ignore points outside playable area
      if (!sceneRect.contains(x, y)) continue;

      ig.highlightPosition(hlname, {
        x,
        y,
        border: this.borderColor,
        color: this.fillColor,
      });
    }
  }
}

/**
 * Calculates range highlight for an action on a token
 */
class RangeHighlight {
  _id = foundry.utils.randomID();
  name = `ReachHighlight.${this._id}`;
  layer = canvas.interface.grid.addHighlightLayer(this.name);
  /** @type {Token} */
  token;
  /** @type {pf1.models.components.Action} */
  action;
  /** @type {object} */
  _rollData;
  _range;

  /** @type {foundry.grid.BaseGrid} */
  grid;

  /**
   * Supported `action.range.units` types
   */
  static SUPPORTED_RANGE_TYPES = new Set(/** @type {const} */ (["melee", "touch", "reach", "ft", "close", "medium"]));

  /**
   * @param {Token} token - The token to calculate the attack reach for
   * @param {pf1.models.components.Action} [action] - The action to calculate the reach for
   * @param {object} [options] - Additional options
   */
  constructor(token, action, options) {
    if (!(token instanceof foundry.canvas.placeables.Token)) throw new Error("token must be instance of Token");

    // Exit if missing both explicit range and action
    if (options.max === undefined && options.base === undefined) {
      if (!(action instanceof pf1.models.components.Action)) {
        throw new TypeError("action must be instance of Action");
      }
    }

    this.token = token;
    this.action = action;
    this.options = options;

    this.grid = canvas.grid;
  }

  dispose() {
    this[Symbol.dispose]();
  }

  [Symbol.dispose]() {
    this.clear();

    this.layer = undefined;
    this.token = undefined;
    this.action = undefined;
    this._range = undefined;
    this._rollData = undefined;
    this.grid = undefined;
  }

  /**
   * Calculate highlight
   *
   * @param {object} [rollData] - Optional roll data override
   */
  async calculate(rollData) {
    this.setup(rollData);
  }

  /**
   * Setup highlight base values
   *
   * @param {object} [rollData] - Op
   */
  setup(rollData) {
    const action = this.action;

    if (rollData) this._rollData = rollData;
    else this._rollData ??= this.action?.getRollData();
    rollData = this._rollData;

    // Prepare some common data
    this._range = {
      min: this.options.min,
      normal: this.options.base,
      max: this.options.max,
      units: this.options.units,
      maxIncrements: this.options.increments,
    };

    if (action) {
      this._range.min ??= pf1.utils.getStandardDistance(action.getRange({ type: "min", rollData }))[0];
      this._range.normal ??= pf1.utils.getStandardDistance(action.getRange({ type: "single", rollData }))[0];
      this._range.maxIncrements ??= action?.range.maxIncrements ?? 1;
      this._range.units ??= action?.range.units;
    }

    this._range.max ??= this._range.normal * this._range.maxIncrements;

    this.useReachRule = !pf1.settings.altReach;
    this.userLimit = pf1.settings.performance.reachLimit;
  }

  /** @abstract */
  clear() {
    throw new Error("must be overridden");
  }

  /** @abstract */
  async render() {
    throw new Error("must be overridden");
  }

  /**
   * Can this highlight be rendered?
   *
   * @abstract
   * @returns {boolean}
   */
  get isValid() {
    throw new Error("must be overridden");
  }
}

/**
 * Highlight handler for gridless
 */
class GridlessHighlight extends RangeHighlight {
  /** @type {number[]|undefined} */
  #rangeStops;

  /** @override */
  get isValid() {
    if (!(this._range.normal > 0)) return false;
    return (this.#rangeStops?.length ?? 0) >= 2;
  }

  /** @type {Point | undefined} */
  #center;

  [Symbol.dispose]() {
    super[Symbol.dispose]();

    this.#rangeStops = undefined;
    this.#center = undefined;
  }

  async calculate(rollData) {
    await super.calculate(rollData);

    const token = this.token;

    const grid = this.grid;
    const gridSize = grid.size;
    const tw = token.document.width;
    const th = token.document.height;
    this.#center = {
      x: Math.floor(token.x + (tw * gridSize) / 2),
      y: Math.floor(token.y + (th * gridSize) / 2),
    };

    // Determine whether reach
    const rangeKey = this._range.units;
    if (!this.constructor.SUPPORTED_RANGE_TYPES.has(rangeKey)) return;

    // Determine minimum range
    const minRange = this._range.min;
    const r = this._range.normal;

    const rangeMeasurements = [minRange || 0, r];

    if (rangeKey === "ft") {
      // Add range increments
      const rangeIncrements = this._range.maxIncrements;
      for (let a = 1; a < rangeIncrements; a++) {
        rangeMeasurements.push((a + 1) * r);
      }
    }

    this.#rangeStops = rangeMeasurements.map((r) => {
      const tokenOffset = r === 0 ? 0 : (tw * gridSize) / 2;
      return r * canvas.dimensions.distancePixels + tokenOffset;
    });
  }

  clear() {
    if (!this.isValid) return;

    const hl = this.layer;
    if (!hl) return;

    hl.removeChildren();
    this.#rangeStops = undefined;
  }

  async render() {
    if (!this.isValid) return;

    const hl = this.layer;
    if (!hl) return;

    hl.clear();

    const { x, y } = this.#center;

    const circle = new PIXI.Graphics();

    const colors = pf1.config.attackReach.colors;

    const stops = /** @type {!number[]} */ (this.#rangeStops);
    for (let i = stops.length - 1; i > 0; i--) {
      const outer = stops[i];
      const inner = stops[i - 1];

      const color = colors[(i + 1) % colors.length];

      circle.beginFill(color.fill, 0.1);
      circle.drawCircle(x, y, outer);

      // if inner has a defined value and is not 0, then cut a hole for either the next increment or because it's the minimum range
      if (inner) {
        circle.beginHole();
        circle.beginFill(color.fill, 0.1);
        circle.drawCircle(x, y, inner);
        circle.endHole();
      }
    }
    circle.endFill();

    hl.addChild(circle);
  }
}

class GridHighlight extends RangeHighlight {
  /** @type {{cells:Array<{x:number,y:number}>, height?:number, width?:number}} */
  _token;

  /** @type {AttackReachHighlight | undefined} */
  _currentHighlight;

  /** @override */
  get isValid() {
    if (!(this._range.normal > 0)) return false;
    return !!this._currentHighlight;
  }

  clear() {
    if (!this._currentHighlight) return;

    this._currentHighlight.normal.clear();
    for (const h of this._currentHighlight.extra) {
      h.clear();
    }
    this._currentHighlight = undefined;
  }

  async render() {
    if (!this._currentHighlight) return;

    const ps = [];

    ps.push(this._currentHighlight.normal.render());

    for (const h of this._currentHighlight.extra) {
      ps.push(h.render());
    }

    return Promise.all(ps);
  }
}

/**
 * Highlight handler for square grid
 */
class SquareGridHighlight extends GridHighlight {
  /** @type {foundry.grid.SquareGrid} */
  gridAlt;

  constructor(...opts) {
    super(...opts);

    // TODO: https://github.com/foundryvtt/foundryvtt/issues/11428
    this.gridAlt = new foundry.grid.SquareGrid({
      size: this.grid.size,
      distance: this.grid.distance,
      diagonals: CONST.GRID_DIAGONALS.EQUIDISTANT,
    });
  }

  _determineTokenCells() {
    const token = this.token;
    const gridSize = this.grid.size;

    const tokenWidth = Math.floor(token.w / gridSize),
      tokenHeight = Math.floor(token.h / gridSize);

    this._token = {
      width: tokenWidth,
      height: tokenHeight,
      cells: this.token.getOccupiedCells().map((c) => ({ x: c.j, y: c.i })),
    };
  }

  [Symbol.dispose]() {
    super[Symbol.dispose]();

    this.gridAlt = undefined;
  }

  async calculate(rollData) {
    await super.calculate(rollData);

    const token = this.token;

    const grid = this.grid;
    const gridSize = grid.size;
    const tw = token.document.width;
    const th = token.document.height;
    const origin = {
      x: Math.floor((token.x + tw * gridSize - 0.5 * gridSize) / gridSize),
      y: Math.floor((token.y + th * gridSize - 0.5 * gridSize) / gridSize),
    };

    // Determine whether reach
    const rangeKey = this._range.units;
    if (!this.constructor.SUPPORTED_RANGE_TYPES.has(rangeKey)) return;
    const isFeet = rangeKey === "ft";

    this._determineTokenCells();

    // Determine minimum range
    const minRange = this._range.min;

    const r = this._range.normal;

    const squares = {
      normal: [],
      reach: [],
      extra: [],
    };

    squares.normal = this.#getReachSquares(r, minRange, isFeet ? true : this.useReachRule);

    if (isFeet) {
      // Add range increments
      const ftDistance = pf1.utils.convertDistance(r)[0];
      const maxSquareRange = Math.min(
        this.userLimit, // arbitrary limit to enhance performance on large canvases
        Math.max(
          canvas.dimensions.width / canvas.dimensions.distancePixels,
          canvas.dimensions.height / canvas.dimensions.distancePixels,
        ) + ftDistance,
      );
      const rangeIncrements = this._range.maxIncrements;
      for (let a = 1; a < rangeIncrements; a++) {
        if ((a + 1) * ftDistance <= maxSquareRange) {
          const range = (a + 1) * r;
          const minRange = a * r;
          squares.extra.push(this.#getReachSquares(range, minRange, this.useReachRule));
        }
      }
    }

    const color = pf1.config.attackReach.colors[0];

    const result = {
      normal: new HighlightManager(color.fill, color.border, this.name + ".base"),
      extra: [],
    };

    for (const [x, y] of squares.normal) {
      result.normal.add({
        x: Math.floor(origin.x - x) * gridSize,
        y: Math.floor(origin.y - y) * gridSize,
      });
    }

    const colors = pf1.config.attackReach.colors;

    // Add extra range squares
    for (let a = 0; a < squares.extra.length; a++) {
      const squaresExtra = squares.extra[a];

      const color = colors[(a + 1) % colors.length];

      const hl = new HighlightManager(color.fill, color.border, this.name + `.${a}`);
      for (const [x, y] of squaresExtra) {
        hl.add({
          x: Math.floor(origin.x - x) * gridSize,
          y: Math.floor(origin.y - y) * gridSize,
        });
      }
      result.extra.push(hl);
    }

    this._currentHighlight = result;
  }

  /**
   *
   * @param {number} range
   * @param {number} [minRange]
   * @param {boolean} [useReachRule] - Use normal 10 ft reach rule for corners
   * @returns {Array<Array<number,number>>} - Array of x,y coordinate tuples
   */
  #getReachSquares(range, minRange = 0, useReachRule) {
    useReachRule ??= this.useReachRule;

    const result = [];

    const token = this.token;
    const grid = this.grid;
    if (grid.type !== CONST.GRID_TYPES.SQUARE) return result;

    const occupied = new Set(this._token.cells.map((c) => `${c.x}:${c.y}`));

    range = pf1.utils.convertDistance(range)[0];
    if (typeof minRange === "number") minRange = pf1.utils.convertDistance(minRange)[0];

    // Initialize variables
    const gridDist = grid.distance;
    const gridSize = grid.size;

    // Determine token position in grid (not pixels)
    let { x: tokenX, y: tokenY } = canvas.grid.getSnappedPoint(token, {
      mode: CONST.GRID_SNAPPING_MODES.TOP_LEFT_CORNER,
    });
    tokenX /= gridSize;
    tokenY /= gridSize;

    // TODO: Limit iteration within valid grid area
    // const { columns, rows } = canvas.scene.dimensions;

    // Gather potential squares
    const squareRange = Math.ceil(range / gridDist);
    const tl0start = tokenX - squareRange,
      tl0end = tokenX + this._token.width + squareRange,
      tl1start = tokenY - squareRange,
      tl1end = tokenY + this._token.height + squareRange;

    for (let ox = tl0start; ox < tl0end; ox++) {
      for (let oy = tl1start; oy < tl1end; oy++) {
        if (occupied.has(`${ox}:${oy}`)) continue;

        if (!this.#shouldAddReachSquare(ox, oy, range, minRange, useReachRule)) continue;

        result.push([ox - tokenX, oy - tokenY]);
      }
    }

    return result;
  }

  // Distance where special 10 ft reach corner rule happens
  #reachRule = pf1.utils.convertDistance(10)[0];

  getClosestSquare(x, y) {
    let nearest,
      closest = Infinity;

    for (const s of this._token.cells) {
      const dist = Math.hypot(s.x - x, s.y - y);
      if (dist < closest) {
        nearest = s;
        closest = dist;
      }
    }

    return nearest;
  }

  /**
   *
   * @param {number} x
   * @param {number} y
   * @param {number} range - Range to test
   * @param {number} minRange - Minimum range
   * @param {boolean} useReachRule - Use 10 ft reach corner rule
   * @returns {boolean}
   */
  #shouldAddReachSquare(x, y, range, minRange = 0, useReachRule = false) {
    const closestTokenSquare = this.getClosestSquare(x, y);

    const gridSize = canvas.grid.size;
    const p0 = {
      x: closestTokenSquare.x * gridSize,
      y: closestTokenSquare.y * gridSize,
    };
    const p1 = { x: x * gridSize, y: y * gridSize };

    // Special rule for 10-ft. reach
    let dist;
    if (useReachRule && range === this.#reachRule) {
      dist = this.gridAlt.measurePath([p0, p1]).distance;
    }
    else {
      dist = this.grid.measurePath([p0, p1]).distance;
    }

    // BUG: This will fail if user is using non 1/2/1 diagonals
    return dist <= range && dist > minRange;
  }
}

/**
 * Highlight handler for hex grids
 */
class HexGridHighlight extends GridHighlight {
  _determineTokenCells() {
    const cells = this.token.getOccupiedCells({ center: true }).map((cell) => ({ x: cell.x, y: cell.y }));
    this._token = { cells };
  }

  async calculate(rollData) {
    await super.calculate(rollData);

    const rangeKey = this._range.units;
    if (!this.constructor.SUPPORTED_RANGE_TYPES.has(rangeKey)) return;
    const isFeet = rangeKey === "ft";

    this._determineTokenCells();
    if (!this._token?.cells?.length) return;

    const minRange = this._range.min;
    const r = this._range.normal;

    const hexes = {
      normal: [],
      extra: [],
    };

    hexes.normal = this.#getReachHexes(r, minRange);

    if (isFeet) {
      const ftDistance = pf1.utils.convertDistance(r)[0];
      const maxHexRange = Math.min(
        this.userLimit,
        Math.max(
          canvas.dimensions.width / canvas.dimensions.distancePixels,
          canvas.dimensions.height / canvas.dimensions.distancePixels,
        ) + ftDistance,
      );
      const rangeIncrements = this._range.maxIncrements;
      for (let a = 1; a < rangeIncrements; a++) {
        if ((a + 1) * ftDistance > maxHexRange) continue;

        const range = (a + 1) * r;
        const minRange = a * r;
        hexes.extra.push(this.#getReachHexes(range, minRange));
      }
    }

    const color = pf1.config.attackReach.colors[0];
    const result = {
      normal: new HighlightManager(color.fill, color.border, this.name + ".base"),
      extra: [],
    };

    for (const p of hexes.normal) {
      result.normal.add(p);
    }

    const colors = pf1.config.attackReach.colors;
    for (let a = 0; a < hexes.extra.length; a++) {
      const hexesExtra = hexes.extra[a];
      const color = colors[(a + 1) % colors.length];
      const hl = new HighlightManager(color.fill, color.border, this.name + `.${a}`);
      for (const p of hexesExtra) {
        hl.add(p);
      }
      result.extra.push(hl);
    }

    this._currentHighlight = result;
  }

  /**
   * @param {number} range - Maximum range in scene distance units.
   * @param {number} [minRange] - Minimum range in scene distance units.
   * @returns {Point[]} Top-left points for hexes in range.
   */
  #getReachHexes(range, minRange = 0) {
    const result = [];

    const grid = this.grid;
    if (!grid.isHexagonal) return result;

    range = pf1.utils.convertDistance(range)[0];
    if (typeof minRange === "number") minRange = pf1.utils.convertDistance(minRange)[0];

    const tokenPoints = this._token.cells;
    const tokenPointSet = new Set(tokenPoints.map((p) => `${p.x}:${p.y}`));

    const radius = Math.ceil(range / grid.distance);

    const tokenBounds = this.token.bounds.clone();
    tokenBounds.pad(radius * grid.size);

    const [i0, j0, i1, j1] = grid.getOffsetRange(tokenBounds);
    for (let i = i0; i < i1; i++) {
      for (let j = j0; j < j1; j++) {
        const offset = { i, j };
        const center = grid.getCenterPoint(offset);
        const centerKey = `${center.x}:${center.y}`;

        // Ignore hexes occupied by the origin token.
        if (tokenPointSet.has(centerKey)) continue;

        let dist = Infinity;
        for (const source of tokenPoints) {
          const d = grid.measurePath([source, center]).distance;
          if (d < dist) dist = d;
          if (dist <= minRange) break;
        }

        if (dist <= range && dist > minRange) {
          result.push(grid.getTopLeftPoint(offset));
        }
      }
    }

    return result;
  }
}

/**
 * Current active highlight
 *
 * @type {RangeHighlight}
 */
let _activeHighlight;

/**
 * Calculates and renders the {@link AttackReachHighlight} for a token's attack.
 * If a highlight already exists, it will be removed.
 *
 * @param {pf1.canvas.TokenPF} token - The token to calculate the attack reach for
 * @param {pf1.models.components.Action} action - The action to calculate the reach for
 * @param {object} [options] - Additional options
 * @throws {Error} - In case the parameters are invalid
 * @returns {Promise<void>}
 */
export async function render(token, action, options = {}) {
  if (token instanceof pf1.documents.TokenDocumentPF) {
    token = token.object;
  }

  if (!(token instanceof pf1.canvas.TokenPF)) throw new Error("token must be an instanceof token placeable");

  // Check scene
  const tokenDoc = token?.document;
  if (tokenDoc?.parent !== canvas.scene) {
    return void console.debug("PF1 | Reach Highlight | Unassociated scene viewed.");
  }

  if (!(token instanceof pf1.canvas.TokenPF)) throw new Error("token must be an instanceof token placeable");

  // Clear previous highlight
  pf1.canvas.attackReach.clear();

  const cls = getHighlightClass(token);
  /** @type {RangeHighlight} */
  const highlight = new cls(token, action, options);

  await highlight.calculate();

  // Check if this highlight can be created
  if (!highlight.isValid) return void highlight.dispose();

  // Make current and render
  _activeHighlight = highlight;
  await highlight.render();
}

/**
 * Show Attack Reach
 * ... for action on token
 *
 * @deprecated - In favor of {@link pf1.canvas.attackReach.render()}. To be removed with PF1 VNEXT+1.
 * @category Deprecated
 * @param token
 * @param action
 */
export function showAttackReach(token, action) {
  foundry.utils.logCompatibilityWarning(
    "pf1.canvas.attackReach.showAttackReach() is deprecated in favor of pf1.canvas.attackReach.render()",
    {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    },
  );
  render(token, action);
}

/**
 * Retrieve highlight handler class for given token
 *
 * @param {Token} token
 * @returns {RangeHighlight}
 */
export function getHighlightClass(token) {
  const gridType = token.scene.grid.type;
  switch (gridType) {
    case CONST.GRID_TYPES.SQUARE:
      return SquareGridHighlight;

    case CONST.GRID_TYPES.HEXEVENQ:
    case CONST.GRID_TYPES.HEXEVENR:
    case CONST.GRID_TYPES.HEXODDQ:
    case CONST.GRID_TYPES.HEXODDR:
      return HexGridHighlight;

    default:
      return GridlessHighlight;
  }
}

/**
 * Clear active highlight
 */
export function clear() {
  _activeHighlight?.dispose();
  _activeHighlight = undefined;
}

/**
 * Clear attack reach highlight
 *
 * @deprecated - In favor of {@link pf1.canvas.attackReach.clear()}. To be removed with PF1 vNEXT+1.
 * @category Deprecated
 * @returns {void}
 */
export function clearHighlight() {
  foundry.utils.logCompatibilityWarning(
    "pf1.canvas.attackReach.clearHighlight() is deprecated in favor of pf1.canvas.attackReach.clear()",
    {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    },
  );

  return clear();
}

/**
 * Add listeners on the {@link ChatLog}'s HTML element, checking for hover events involving
 * chat cards' range element using event delegation.
 *
 * @param {HTMLElement} html - The chat log html element
 */
export function addMessageListeners(html) {
  const range = html.querySelector(".card-range");
  if (!range) return;

  range.addEventListener("pointerenter", _onPointerEnter, { passive: true });
  range.addEventListener("pointerleave", _onPointerLeave, { passive: true });
}

/**
 * Handle display of reach when a chat card's reach element is hovered
 *
 * @param {PointerEvent} event - A `mouseEnter` event
 * @returns {void}
 */
const _onPointerEnter = (event) => {
  if (pf1.settings.performance.reachLimit < 10) return;

  /** @type {HTMLElement} */
  const elem = event.target;

  const msgId = elem.closest(".chat-message[data-message-id]").dataset.messageId;
  /** @type {pf1.documents.ChatMessagePF} */
  const msg = game.messages.get(msgId);

  const action = msg.actionSource;

  const { scene: sceneId, token: tokenId } = msg.speaker;

  /** @type {pf1.documents.ActorPF} */
  const actor = ChatMessage.getSpeakerActor(msg.speaker);

  /** @type {pf1.canvas.TokenPF | pf1.documents.TokenDocumentPF} */
  let token = actor?.token ?? game.scenes.get(sceneId)?.tokens.get(tokenId) ?? actor?.getActiveTokens()[0];
  if (token instanceof pf1.documents.TokenDocumentPF) {
    if (token.scene.id !== canvas.scene.id) {
      return void console.debug("PF1 | Reach Highlight | Unassociated scene viewed.");
    }
    token = token.object;
  }

  if (!token) return void console.debug("PF1 | Origin token not found for range highlight in current scene & level.");

  // Extract explicit range information
  let { rangeMin: min, rangeMax: max, rangeBase: base, units, increments } = elem.dataset;
  if (min !== undefined) min = parseInt(min);
  if (max !== undefined) max = parseInt(max);
  if (base !== undefined) base = parseInt(base);
  if (increments !== undefined) increments = parseInt(increments);

  if (!action && max === undefined && base === undefined)
    return void console.debug("PF1 | Range information missing for range highlight.");

  pf1.canvas.attackReach.render(token, action, {
    min,
    max,
    base,
    units,
    increments,
  });
};

/**
 * Handle clearing of reach highlights created by {@link _onPointerEnter}
 *
 * @param {PointerEvent} _event - A `mouseLeave` event
 */
const _onPointerLeave = (_event) => {
  clear();
};
