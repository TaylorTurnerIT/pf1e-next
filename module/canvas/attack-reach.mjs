/**
 * Grid highlight manager
 */
class HighlightManager {
  name;
  origin;
  borderColor;
  fillColor;
  _squares = [];
  _id = foundry.utils.randomID();

  constructor(origin, fillColor = 0x00ff00, borderColor = 0x000000, name) {
    this.origin = origin;
    this.borderColor = borderColor;
    this.fillColor = fillColor;

    this.name = name;

    this.layer = canvas.interface.grid.addHighlightLayer(this.name);
  }

  /**
   * @param {number} x
   * @param {number} y
   */
  addSquare(x, y) {
    this._squares.push({ x, y });
  }

  add(point) {
    this._squares.push(point);
  }

  clear() {
    this.layer?.clear();
  }

  async render() {
    const gridSize = canvas.grid.size;

    this.clear();

    // Highlight squares
    const hlname = this.layer.name;
    /** @type {GridLayer} */
    const ig = canvas.interface.grid;
    for (const s of this._squares) {
      const x = Math.floor(this.origin.x - s.x) * gridSize;
      const y = Math.floor(this.origin.y - s.y) * gridSize;
      ig.highlightPosition(hlname, { x, y, border: this.borderColor, color: this.fillColor });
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
  /** @type {pf1.components.ItemAction} */
  action;
  /** @type {object} */
  _rollData;
  _range;

  /**
   * @param {Token} token - The token to calculate the attack reach for
   * @param {pf1.components.ItemAction} action - The action to calculate the reach for
   * @param {object} [rollData] - Roll data instance
   */
  constructor(token, action) {
    if (!(token instanceof Token)) throw new Error("token must be instance of Token");
    if (!(action instanceof pf1.components.ItemAction)) throw new Error("action must be instance of ItemAction");

    this.token = token;
    this.action = action;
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
    else this._rollData ??= this.action.getRollData();
    rollData = this._rollData;

    // Prepare some common data
    this._range = {
      min: pf1.utils.convertDistanceBack(action.getRange({ type: "min", rollData }))[0],
      normal: pf1.utils.convertDistanceBack(action.getRange({ type: "single", rollData }))[0],
      units: action.range.units,
      maxIncrements: action.range.maxIncrements,
    };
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
    return (this.#rangeStops?.length ?? 0) >= 2;
  }

  /** @type {{x: number, y: number} | undefined} */
  #center;

  async calculate(rollData) {
    await super.calculate(rollData);

    const token = this.token;

    const grid = canvas.grid;
    const gridSize = grid.size;
    const tw = token.document.width;
    const th = token.document.height;
    this.#center = {
      x: Math.floor(token.x + (tw * gridSize) / 2),
      y: Math.floor(token.y + (th * gridSize) / 2),
    };

    // Determine whether reach
    const rangeKey = this._range.units;
    if (!["melee", "touch", "reach", "ft", "close", "medium"].includes(rangeKey)) return;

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

/**
 * Highlight handler for square grid
 */
class SquareGridHighlight extends RangeHighlight {
  /**
   * @typedef {object} AttackReachHighlight
   * An object containing highlights belonging to a specific attack
   * @property {HighlightManager} normal - Highlight for normal range
   * @property {HighlightManager[]} extra - Additional highlights
   */

  /** @type {AttackReachHighlight|undefined} */
  #currentHighlight;

  /** @override */
  get isValid() {
    return !!this.#currentHighlight;
  }

  async calculate(rollData) {
    await super.calculate(rollData);

    const token = this.token;

    const grid = canvas.grid;
    const gridSize = grid.size;
    const tw = token.document.width;
    const th = token.document.height;
    const origin = {
      x: Math.floor((token.x + tw * gridSize - 0.5 * gridSize) / gridSize),
      y: Math.floor((token.y + th * gridSize - 0.5 * gridSize) / gridSize),
    };

    // Determine whether reach
    const rangeKey = this._range.units;
    if (!["melee", "touch", "reach", "ft", "close", "medium"].includes(rangeKey)) return;
    const isFeet = rangeKey === "ft";

    // Determine minimum range
    const minRange = this._range.min;

    const r = this._range.normal;

    const squares = {
      normal: [],
      reach: [],
      extra: [],
    };
    const useReachRule = game.settings.get("pf1", "alternativeReachCornerRule") !== true;

    squares.normal = this.#getReachSquares(token, r, minRange, { useReachRule: isFeet ? true : useReachRule });

    if (isFeet) {
      // Add range increments
      const ftDistance = pf1.utils.convertDistance(r)[0];
      const userLimit = game.settings.get("pf1", "performance").reachLimit;
      const maxSquareRange = Math.min(
        userLimit, // arbitrary limit to enhance performance on large canvases
        Math.max(
          canvas.dimensions.width / canvas.dimensions.distancePixels,
          canvas.dimensions.height / canvas.dimensions.distancePixels
        ) + ftDistance
      );
      const rangeIncrements = this._range.maxIncrements;
      for (let a = 1; a < rangeIncrements; a++) {
        if ((a + 1) * ftDistance <= maxSquareRange) {
          squares.extra.push(this.#getReachSquares(token, (a + 1) * r, a * r, { useReachRule }));
        }
      }
    }

    const color = pf1.config.attackReach.colors[0];

    const result = {
      normal: new HighlightManager(origin, color.fill, color.border, this.name + ".base"),
      extra: [],
    };

    for (const s of squares.normal) {
      result.normal.addSquare(s[0], s[1]);
    }

    const colors = pf1.config.attackReach.colors;

    // Add extra range squares
    for (let a = 0; a < squares.extra.length; a++) {
      const squaresExtra = squares.extra[a];

      const color = colors[(a + 1) % colors.length];

      const hl = new HighlightManager(origin, color.fill, color.border, this.name + `.${a}`);
      for (const [x, y] of squaresExtra) {
        hl.addSquare(x, y);
      }
      result.extra.push(hl);
    }

    this.#currentHighlight = result;
  }

  /**
   *
   * @param {Token} token
   * @param {number} range
   * @param {number} minRange
   * @param {object} options
   * @returns {Array<Array<number,number>>} - Array of x,y coordinate tuples
   */
  #getReachSquares(token, range, minRange = 0, options) {
    const result = [];
    if (canvas.grid.type !== CONST.GRID_TYPES.SQUARE) return result;

    range = pf1.utils.convertDistance(range)[0];
    if (typeof minRange === "number") minRange = pf1.utils.convertDistance(minRange)[0];

    // Initialize variables
    const gridDist = canvas.scene.grid.distance;
    const gridSize = canvas.grid.size;

    // Determine token squares
    const tokenSquares = [];
    for (let a = 0; a < Math.floor(token.w / gridSize); a++) {
      for (let b = 0; b < Math.floor(token.h / gridSize); b++) {
        const x = Math.floor((token.x + gridSize * 0.5) / gridSize + a);
        const y = Math.floor((token.y + gridSize * 0.5) / gridSize + b);
        tokenSquares.push([x, y]);
      }
    }

    // Determine token-based variables
    const tokenRect = [
      Math.floor((token.x + gridSize * 0.5) / gridSize),
      Math.floor((token.y + gridSize * 0.5) / gridSize),
      Math.floor(token.w / gridSize),
      Math.floor(token.h / gridSize),
    ];

    // Create function to determine closest token square
    const getClosestTokenSquare = (pos) => {
      const lowest = { square: null, dist: null };
      for (const s of tokenSquares) {
        const dist = Math.sqrt((s[0] - pos[0]) ** 2 + (s[1] - pos[1]) ** 2);
        if (lowest.dist == null || dist < lowest.dist) {
          lowest.square = s;
          lowest.dist = dist;
        }
      }

      return lowest.square;
    };

    // Gather potential squares
    const squareRange = Math.round(range / gridDist);
    const wMax = squareRange * 2 + tokenRect[2];
    const hMax = squareRange * 2 + tokenRect[3];
    const tl = [tokenRect[0] - squareRange, tokenRect[1] - squareRange];
    for (let a = tl[0]; a < tl[0] + wMax; a++) {
      for (let b = tl[1]; b < tl[1] + hMax; b++) {
        const closestSquare = getClosestTokenSquare([a, b]);

        const offset = [a - tokenRect[0], b - tokenRect[1]];
        if (
          !(
            a >= tokenRect[0] &&
            a < tokenRect[0] + tokenRect[2] &&
            b >= tokenRect[1] &&
            b < tokenRect[1] + tokenRect[2] &&
            minRange != null
          ) &&
          this.#shouldAddReachSquare([a, b], closestSquare, range, minRange, options)
        ) {
          result.push(offset);
        }
      }
    }

    return result;
  }

  #shouldAddReachSquare(pos, closestTokenSquare, range, minRange, { useReachRule = false } = {}) {
    const gridSize = canvas.grid.size;
    const p0 = { x: closestTokenSquare[0] * gridSize, y: closestTokenSquare[1] * gridSize };
    const p1 = { x: pos[0] * gridSize, y: pos[1] * gridSize };

    // BUG: This will fail if user is using non 1/2/1 diagonals
    const dist = canvas.grid.measurePath([p0, p1]).distance;

    // TODO: https://github.com/foundryvtt/foundryvtt/issues/11428
    const dist2 = useReachRule
      ? new foundry.grid.SquareGrid({
          size: canvas.grid.size,
          distance: canvas.grid.distance,
          diagonals: CONST.GRID_DIAGONALS.EQUIDISTANT,
        }).measurePath([p0, p1]).distance
      : null;

    const reachRuleRange = pf1.utils.convertDistance(10)[0];
    if (dist > range) {
      // Special rule for 10-ft. reach
      if (!(useReachRule && range === reachRuleRange)) {
        return false;
      }
    }

    if (minRange != null && dist <= minRange) {
      return false;
    }

    // Special rule for minimum ranges >= 10-ft.
    if (useReachRule && minRange >= reachRuleRange && dist2 <= reachRuleRange) {
      return false;
    }

    return true;
  }

  clear() {
    if (this.#currentHighlight) {
      this.#currentHighlight.normal.clear();
      for (const h of this.#currentHighlight.extra) {
        h.clear();
      }
      this.#currentHighlight = undefined;
    }
  }

  async render() {
    if (!this.#currentHighlight) return;

    await this.#currentHighlight.normal.render(); // BUG: This takes extremely long time

    for (const h of this.#currentHighlight.extra) {
      await h.render();
    }
  }
}

/**
 * Current active highlight
 *
 * @type {RangeHighlight|undefined}
 */
let attackReachHighlight;

/**
 * Calculates and renders the {@link AttackReachHighlight} for a token's attack.
 * If a highlight already exists, it will be removed.
 *
 * @param {Token|TokenDocument} token - The token to calculate the attack reach for
 * @param {pf1.components.ItemAction} action - The action to calculate the reach for
 * @throws {Error} - In case the parameters are invalid
 */
export async function render(token, action) {
  if (token instanceof TokenDocument) token = token.object;
  if (!(token instanceof Token)) throw new Error("token must be an instanceof Token");

  // Check scene
  const tokenDoc = token?.document;
  if (tokenDoc?.parent !== canvas.scene) {
    console.debug("PF1 | Reach Highlight | Unassociated scene viewed.");
    return; // Don't bother with unviewed scene
  }

  if (!(action instanceof pf1.components.ItemAction)) throw new Error("action must be instanceof ItemAction");

  // Clear previous highlight
  clear();

  const cls = getHighlightClass(token);
  /** @type {RangeHighlight} */
  const highlight = new cls(token, action);

  await highlight.calculate();

  // If a highlight could be created, make it the current highlight and render it
  if (!highlight.isValid) return;

  attackReachHighlight = highlight;

  await highlight.render();
}

/**
 * @deprecated
 * @param token
 * @param action
 */
export function showAttackReach(token, action) {
  foundry.utils.logCompatibilityWarning(
    "pf1.canvas.attackReach.showAttackReach() is deprecated in favor of pf1.canvas.attackReach.render()",
    {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    }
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
  return token.scene.grid.type === CONST.GRID_TYPES.SQUARE ? SquareGridHighlight : GridlessHighlight;
}

/**
 * Clear active highlight
 */
export function clear() {
  attackReachHighlight?.clear();
  attackReachHighlight = undefined;
}

/**
 * @deprecated
 */
export function clearHighlight() {
  foundry.utils.logCompatibilityWarning(
    "pf1.canvas.attackReach.clearHighlight() is deprecated in favor of pf1.canvas.attackReach.clear()",
    {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    }
  );

  return clear();
}

/**
 * Returns a token belonging to either an actor's UUID or a token's UUID
 *
 * @param {string} uuid - UUID of an actor or token
 * @returns {Promise<Token|null|undefined>} A Token, if one can be found
 */
const _getTokenByUuid = async function (uuid) {
  if (!uuid) return;
  /** @type {TokenDocument | Actor} */
  const actor = await fromUuid(uuid);
  if (actor instanceof TokenDocument) return actor.object;
  return actor?.token ?? (actor != null ? canvas.tokens.placeables.find((o) => o.actor === actor) : null);
};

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
 * @deprecated
 * @param {*} html
 */
export function addReachListeners(html) {
  foundry.utils.logCompatibilityWarning(
    "pf1.canvas.attackReach.addReachListeners() is deprecated with no replacement.",
    {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    }
  );

  html.on("pointerenter", ".card-range", _onPointerEnter);
  html.on("pointerleave", ".card-range", _onPointerLeave);
}

/**
 * Handle display of reach when a chat card's reach element is hovered
 *
 * @param {PointerEvent} event - A `mouseEnter` event
 */
const _onPointerEnter = (event) => {
  if (game.settings.get("pf1", "performance").reachLimit < 10) return;

  const reachElement = event.currentTarget;
  const card = reachElement.closest(".chat-card");
  const { tokenUuid, actionId, itemId } = card.dataset;
  if (!(itemId && actionId && tokenUuid)) return;

  const token = fromUuidSync(tokenUuid);
  if (!token) return;

  const item = token.actor.allItems.find((item) => item.id === itemId);
  const action = item?.actions.get(actionId);
  if (!action) return;

  render(token, action);
};

/**
 * Handle clearing of reach highlights created by {@link _onPointerEnter}
 *
 * @param {PointerEvent} event - A `mouseLeave` event
 */
const _onPointerLeave = (event) => {
  clear();
};
