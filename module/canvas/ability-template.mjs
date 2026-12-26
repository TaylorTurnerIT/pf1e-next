import { MeasuredTemplatePF } from "./measure.mjs";

const AOE_PALETTE = Object.freeze({
  allyRing: 0x6eb8cc, // cool steel-blue
  foeRing: 0xb54343, // muted crimson
  excludedRing: 0x6c8aa5, // cool slate
  pillBg: 0x1e293b,
  pillBorder: 0x6eb8cc,
  pillText: 0xe2e8f0,
});

function getSecretDisposition() {
  return globalThis.CONST?.TOKEN_DISPOSITIONS?.SECRET ?? -2;
}

function getFriendlyDisposition() {
  return globalThis.CONST?.TOKEN_DISPOSITIONS?.FRIENDLY ?? 1;
}

const INVISIBILITY_NAME_RE = /\b(invisib(?:le|ility)|vanish)\b/i;

function hasInvisibilityStatus(statuses) {
  return Boolean(statuses?.has?.("invisible") || statuses?.has?.("invisibility"));
}

function tokenHasInvisibleCondition(token) {
  const doc = token?.document ?? token;
  if (token?.invisible === true || doc?.invisible === true) return true;
  if (hasInvisibilityStatus(token?.actor?.statuses)) return true;
  if (hasInvisibilityStatus(doc?.actor?.statuses)) return true;
  if (hasInvisibilityStatus(token?.statuses)) return true;
  if (token?.actor?.system?.traits?.conditions?.invisible === true) return true;
  if (doc?.actor?.system?.traits?.conditions?.invisible === true) return true;

  const effects = token?.actor?.effects ?? doc?.actor?.effects;
  if (effects && typeof effects[Symbol.iterator] === "function") {
    for (const eff of effects) {
      if (!eff || eff.disabled === true) continue;
      if (hasInvisibilityStatus(eff.statuses)) return true;
      if (typeof eff.name === "string" && INVISIBILITY_NAME_RE.test(eff.name.trim())) return true;
    }
  }

  const items = token?.actor?.items ?? doc?.actor?.items;
  if (items && typeof items[Symbol.iterator] === "function") {
    for (const item of items) {
      if (!item || item.type !== "buff") continue;
      const active = item.active === true || item.system?.active === true;
      if (!active) continue;
      if (typeof item.name === "string" && INVISIBILITY_NAME_RE.test(item.name.trim())) return true;
    }
  }
  return false;
}

function getPointerLocalPosition(event, layer) {
  return event?.getLocalPosition?.(layer) ?? event?.data?.getLocalPosition?.(layer) ?? null;
}

function getActiveViewerLevelId() {
  return canvas?.scene?.activeLevel?.id ?? canvas?.level?.id ?? null;
}

/**
 * Snap cone/ray template origin cleanly onto the casting token's perimeter corner or
 * edge midpoint facing the pointer instead of burying the origin inside the caster's square.
 *
 * @param {string} templateType
 * @param {{ x: number, y: number }} pointerPos
 * @param {object | null | undefined} casterToken
 * @param {object} [options]
 * @param {number} [options.gridSize]
 * @param {boolean} [options.bypassSnap=false]
 * @returns {{ x: number, y: number, direction: number | null, snapped: boolean }}
 */
export function snapOriginToCasterPerimeter(templateType, pointerPos, casterToken, options = {}) {
  const px = Number(pointerPos?.x);
  const py = Number(pointerPos?.y);
  if (!Number.isFinite(px) || !Number.isFinite(py)) {
    return { x: 0, y: 0, direction: null, snapped: false };
  }

  if (options?.bypassSnap === true || !casterToken || (templateType !== "cone" && templateType !== "ray")) {
    return { x: px, y: py, direction: null, snapped: false };
  }

  const gridSize = Number(options?.gridSize ?? globalThis.canvas?.grid?.size ?? 100);
  if (!Number.isFinite(gridSize) || gridSize <= 0) {
    return { x: px, y: py, direction: null, snapped: false };
  }

  const doc = casterToken?.document ?? casterToken;
  const x0 = Number(doc?.x ?? casterToken?.x);
  const y0 = Number(doc?.y ?? casterToken?.y);
  const widthCells = Math.max(1, Number(doc?.width ?? casterToken?.width ?? 1) || 1);
  const heightCells = Math.max(1, Number(doc?.height ?? casterToken?.height ?? 1) || 1);
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) {
    return { x: px, y: py, direction: null, snapped: false };
  }

  const w = widthCells * gridSize;
  const h = heightCells * gridSize;
  const x1 = x0 + w;
  const y1 = y0 + h;
  const cx = x0 + w / 2;
  const cy = y0 + h / 2;

  const dx = px - cx;
  const dy = py - cy;

  // Pointer exactly on caster center: deterministic east edge midpoint
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) {
    return { x: x1, y: cy, direction: 0, snapped: true };
  }

  const halfStep = gridSize / 2;

  const tx = dx === 0 ? Infinity : (dx > 0 ? (x1 - cx) / dx : (x0 - cx) / dx);
  const ty = dy === 0 ? Infinity : (dy > 0 ? (y1 - cy) / dy : (y0 - cy) / dy);
  const t = Math.min(tx, ty);

  const hitX = cx + dx * t;
  const hitY = cy + dy * t;

  const snapAxis = (val, minVal, maxVal) => {
    const snapped = minVal + Math.round((val - minVal) / halfStep) * halfStep;
    return Math.min(maxVal, Math.max(minVal, snapped));
  };

  let outX;
  let outY;
  if (Math.abs(tx - ty) < 1e-6) {
    outX = dx > 0 ? x1 : x0;
    outY = dy > 0 ? y1 : y0;
  }
  else if (tx < ty) {
    outX = dx > 0 ? x1 : x0;
    outY = snapAxis(hitY, y0, y1);
  }
  else {
    outX = snapAxis(hitX, x0, x1);
    outY = dy > 0 ? y1 : y0;
  }

  const direction = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
  return { x: outX, y: outY, direction, snapped: true };
}

/**
 * Determine whether a token may be included in live AoE counts/targeting for the viewer.
 * Strictly blocks hidden, invisible-to-player, unobserved, off-level, and SECRET tokens
 * when `!isGM` so players never receive hidden-enemy leaks.
 *
 * @param {object | null | undefined} token
 * @param {object} [options]
 * @param {boolean} [options.isGM]
 * @param {boolean} [options.canSeeInvisible=false]
 * @param {string | null} [options.viewerLevelId=null]
 * @param {Set<string> | Iterable<string> | null} [options.observedTokenIds=null]
 * @param {{ enabled?: boolean, disposition?: number } | null} [options.targeting=null]
 * @returns {boolean}
 */
export function isTokenVisibleForAoE(token, options = {}) {
  if (!token) return false;
  const doc = token.document ?? token;
  if (!doc) return false;

  const isGM = options?.isGM === undefined ? Boolean(globalThis.game?.user?.isGM) : Boolean(options.isGM);
  const secretDisp = getSecretDisposition();
  const tokenDisp = doc.disposition;

  if (!isGM && tokenDisp === secretDisp) {
    return false;
  }

  if (options?.targeting?.disposition !== undefined) {
    if (tokenDisp !== options.targeting.disposition) return false;
  }
  else if (tokenDisp === secretDisp) {
    return false;
  }

  const docLevel = typeof doc.level === "string" ? doc.level : (doc.level?.id ?? doc.levelId ?? null);
  if (options?.viewerLevelId && docLevel && docLevel !== options.viewerLevelId) {
    return false;
  }

  if (isGM) return true;

  // Non-GM strict privacy gates — zero stealth/hidden sonar
  if (doc.hidden === true) return false;
  if (token.visible === false || token.isVisible === false) return false;
  if (token.isObserved === false || doc.observed === false) return false;

  const tokenId = String(token.id ?? doc.id ?? "");
  if (options?.observedTokenIds != null) {
    const observedSet = options.observedTokenIds instanceof Set
      ? options.observedTokenIds
      : new Set(Array.from(options.observedTokenIds, String));
    if (!tokenId || !observedSet.has(tokenId)) return false;
  }

  const isOwnedByViewer = token.isOwner === true || token.actor?.isOwner === true || doc.actor?.isOwner === true;
  if (!isOwnedByViewer && options?.canSeeInvisible !== true && tokenHasInvisibleCondition(token)) {
    return false;
  }

  return true;
}

/**
 * Count visible tokens captured by an AoE template without leaking hidden/invisible enemies to players.
 *
 * @param {Iterable<object>} tokens
 * @param {object} [options]
 * @param {boolean} [options.isGM]
 * @param {boolean} [options.canSeeInvisible=false]
 * @param {number} [options.casterDisposition]
 * @param {Iterable<string>} [options.excludedIds]
 * @param {string | null} [options.viewerLevelId=null]
 * @param {Set<string> | Iterable<string> | null} [options.observedTokenIds=null]
 * @param {{ enabled?: boolean, disposition?: number } | null} [options.targeting=null]
 * @returns {{ total: number, foes: number, allies: number, neutral: number, excludedCount: number, visibleTokenIds: string[], label: string }}
 */
export function countVisibleAoETargets(tokens, options = {}) {
  const casterDisp = options?.casterDisposition ?? getFriendlyDisposition();
  const excludedSet = new Set(Array.from(options?.excludedIds ?? [], String).filter(Boolean));
  const visibleTokenIds = [];
  let foes = 0;
  let allies = 0;
  let neutral = 0;
  let excludedCount = 0;

  for (const token of tokens ?? []) {
    if (!isTokenVisibleForAoE(token, options)) continue;
    const id = String(token?.id ?? token?.document?.id ?? "");
    if (!id) continue;
    visibleTokenIds.push(id);
    if (excludedSet.has(id)) {
      excludedCount += 1;
      continue;
    }
    const disp = token?.document?.disposition ?? token?.disposition ?? 0;
    const hostileDisp = globalThis.CONST?.TOKEN_DISPOSITIONS?.HOSTILE ?? -1;
    const secretDisp = getSecretDisposition();
    if (disp === 0) neutral += 1;
    else if (disp === casterDisp || (casterDisp === secretDisp && disp === hostileDisp)) allies += 1;
    else foes += 1;
  }

  const parts = [];
  if (foes > 0) parts.push(`${foes} ${foes === 1 ? "foe" : "foes"}`);
  if (allies > 0) parts.push(`${allies} ${allies === 1 ? "ally" : "allies"}`);
  if (neutral > 0) parts.push(`${neutral} neutral`);

  let label = parts.length > 0 ? parts.join(" · ") : "0 targets";
  if (excludedCount > 0) {
    label += ` (${excludedCount} excluded)`;
  }

  return {
    total: visibleTokenIds.length,
    foes,
    allies,
    neutral,
    excludedCount,
    visibleTokenIds,
    label,
  };
}

/**
 * Pure toggle helper for interactive `Shift+Click` Selective Spell exclusions.
 * Enforces `excluded.size <= selectiveMaxExclusions` and never allows non-GM exclusion
 * of hidden, invisible, or unobserved NPCs.
 *
 * @param {Iterable<string>} currentExcludedIds
 * @param {object | null | undefined} token
 * @param {object} [options]
 * @param {number} [options.maxExclusions=0]
 * @param {boolean} [options.isGM]
 * @param {boolean} [options.canSeeInvisible=false]
 * @param {string | null} [options.viewerLevelId=null]
 * @param {Set<string> | Iterable<string> | null} [options.observedTokenIds=null]
 * @returns {{ changed: boolean, added: boolean, reason: string | null, excludedIds: string[] }}
 */
export function toggleSelectiveExclusion(currentExcludedIds, token, options = {}) {
  const next = new Set(Array.from(currentExcludedIds ?? [], String).filter(Boolean));
  const maxExclusions = Math.max(0, Math.floor(Number(options?.maxExclusions ?? 0) || 0));
  if (maxExclusions <= 0) {
    return { changed: false, added: false, reason: "disabled", excludedIds: [...next] };
  }

  const tokenId = String(token?.id ?? token?.document?.id ?? "").trim();
  if (!tokenId) {
    return { changed: false, added: false, reason: "invalid-token", excludedIds: [...next] };
  }

  if (next.has(tokenId)) {
    next.delete(tokenId);
    return { changed: true, added: false, reason: null, excludedIds: [...next] };
  }

  const isGM = options?.isGM === undefined ? Boolean(globalThis.game?.user?.isGM) : Boolean(options.isGM);
  const doc = token?.document ?? token;
  if (!isGM && (doc?.hidden === true || doc?.disposition === getSecretDisposition())) {
    return { changed: false, added: false, reason: "not-visible", excludedIds: [...next] };
  }
  if (!isTokenVisibleForAoE(token, options)) {
    return { changed: false, added: false, reason: "not-visible", excludedIds: [...next] };
  }

  if (next.size >= maxExclusions) {
    return { changed: false, added: false, reason: "cap-reached", excludedIds: [...next] };
  }

  next.add(tokenId);
  return { changed: true, added: true, reason: null, excludedIds: [...next] };
}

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

  // Optional caster token for cone/ray perimeter snapping and disposition classification
  #casterToken = null;

  // Selective Spell exclusion state
  #selectiveMaxExclusions = 0;
  #excludedTargetIds = new Set();

  // Ephemeral PIXI aiming overlay (cleaned on finish/cancel/canvasTearDown)
  #previewContainer = null;
  #previewRings = null;
  #previewPill = null;
  #finished = false;
  #lastTargetSummary = null;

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
   * @param {object} [options.casterToken]
   * @param {number} [options.selectiveMaxExclusions]
   * @returns {AbilityTemplate | null} - The template object, or null if the data does not produce a template
   */
  static fromData(data, { action, casterToken = null, selectiveMaxExclusions = 0 } = {}) {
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
    object.#casterToken = casterToken ?? null;
    object.#selectiveMaxExclusions = Math.max(
      0,
      Math.floor(Number(selectiveMaxExclusions || flags?.["pf1-next"]?.selectiveMaxExclusions || 0) || 0),
    );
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
    tearDown: this._onCanvasTearDown.bind(this),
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
    this.#finished = false;
    if (!this.#controller) this.#controller = new AbortController();
    this.#initialLayer = initialLayer;
    this.#previousTargetIds = Array.from(game.user?.targets ?? [], (t) => t.id).filter(Boolean);
    this.#excludedTargetIds.clear();

    const flagMax = Number(this.document.getFlag?.("pf1-next", "selectiveMaxExclusions") ?? 0) || 0;
    if (flagMax > this.#selectiveMaxExclusions) {
      this.#selectiveMaxExclusions = Math.max(0, Math.floor(flagMax));
    }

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
    globalThis.Hooks?.on?.("canvasTearDown", this.#events.tearDown);

    return promise;
  }

  _resolveCasterToken() {
    if (this.#casterToken) return this.#casterToken;
    const controlled = globalThis.canvas?.tokens?.controlled;
    if (Array.isArray(controlled) && controlled.length === 1) return controlled[0];
    return null;
  }

  _resolveCasterDisposition() {
    const tokenDisp = this._resolveCasterToken()?.document?.disposition;
    if (typeof tokenDisp === "number" && Number.isFinite(tokenDisp)) return tokenDisp;
    const actor = this.action?.actor ?? this.action?.item?.actor ?? null;
    const protoDisp = actor?.prototypeToken?.disposition;
    if (typeof protoDisp === "number" && Number.isFinite(protoDisp)) return protoDisp;
    if (actor?.type === "npc" && actor?.hasPlayerOwner !== true) {
      return globalThis.CONST?.TOKEN_DISPOSITIONS?.HOSTILE ?? -1;
    }
    return getFriendlyDisposition();
  }

  _ensurePreviewOverlay() {
    if (this.#previewContainer) return true;
    const PIXIRef = PIXI;
    if (typeof PIXIRef?.Container !== "function" || typeof PIXIRef?.Graphics !== "function") return false;
    if (typeof globalThis.canvas?.interface?.addChild !== "function") return false;

    const container = new PIXIRef.Container();
    container.name = "pf1-next-aoe-preview";
    container.eventMode = "none";
    container.interactiveChildren = false;

    const rings = new PIXIRef.Graphics();
    container.addChild(rings);

    let pill = null;
    if (typeof PIXIRef?.Text === "function") {
      pill = new PIXIRef.Text("", {
        fontFamily: "sans-serif",
        fontSize: 13,
        fontWeight: "600",
        fill: AOE_PALETTE.pillText,
        stroke: AOE_PALETTE.pillBg,
        strokeThickness: 3,
      });
      pill.visible = false;
      container.addChild(pill);
    }

    canvas.interface.addChild(container);
    this.#previewContainer = container;
    this.#previewRings = rings;
    this.#previewPill = pill;
    return true;
  }

  _renderPreviewOverlay(visibleTokens, summary, cursorPos = null) {
    if (!this._ensurePreviewOverlay()) return;
    const rings = this.#previewRings;
    if (rings) {
      rings.clear();
      const casterDisp = this._resolveCasterDisposition();
      const gridSize = Number(globalThis.canvas?.grid?.size ?? 100);
      for (const t of visibleTokens) {
        const doc = t?.document ?? t;
        const id = String(t?.id ?? doc?.id ?? "");
        const isExcluded = this.#excludedTargetIds.has(id);
        const tokDisp = doc?.disposition ?? 0;
        const hostileDisp = globalThis.CONST?.TOKEN_DISPOSITIONS?.HOSTILE ?? -1;
        const isAlly = tokDisp !== 0 && (tokDisp === casterDisp || (casterDisp === getSecretDisposition() && tokDisp === hostileDisp));
        const color = isExcluded
          ? AOE_PALETTE.excludedRing
          : (isAlly ? AOE_PALETTE.allyRing : AOE_PALETTE.foeRing);
        const cx = Number(t?.center?.x ?? (Number(doc?.x ?? 0) + (Number(doc?.width ?? 1) * gridSize) / 2));
        const cy = Number(t?.center?.y ?? (Number(doc?.y ?? 0) + (Number(doc?.height ?? 1) * gridSize) / 2));
        const radius = Math.max(20, (Math.max(Number(doc?.width ?? 1), Number(doc?.height ?? 1)) * gridSize) / 2 - 4);
        rings.lineStyle(isExcluded ? 2 : 3, color, isExcluded ? 0.65 : 0.9);
        rings.drawCircle(cx, cy, radius);
      }
    }

    const pill = this.#previewPill;
    if (pill) {
      pill.text = summary?.label ?? "";
      pill.visible = summary?.total > 0 || summary?.excludedCount > 0;
      if (cursorPos && pill.visible) {
        pill.position?.set?.(cursorPos.x + 16, cursorPos.y - 24);
      }
    }
  }

  _destroyPreviewOverlay() {
    if (this.#previewRings) {
      this.#previewRings.clear?.();
      this.#previewRings = null;
    }
    this.#previewPill = null;
    if (this.#previewContainer) {
      this.#previewContainer.parent?.removeChild?.(this.#previewContainer);
      this.#previewContainer.destroy?.({ children: true });
      this.#previewContainer = null;
    }
  }

  _findTokenAtPosition(pos, tokens) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
    const gridSize = Number(globalThis.canvas?.grid?.size ?? 100);
    for (const t of tokens) {
      const doc = t?.document ?? t;
      const x0 = Number(doc?.x ?? t?.x ?? 0);
      const y0 = Number(doc?.y ?? t?.y ?? 0);
      const w = (Number(doc?.width ?? t?.width ?? 1) || 1) * gridSize;
      const h = (Number(doc?.height ?? t?.height ?? 1) || 1) * gridSize;
      if (pos.x >= x0 && pos.x <= x0 + w && pos.y >= y0 && pos.y <= y0 + h) {
        return t;
      }
    }
    return null;
  }

  // Update placement (mouse-move)
  _onMove(event) {
    event.stopPropagation();

    const center = getPointerLocalPosition(event, this.layer);
    if (!center) return;
    const casterToken = this._resolveCasterToken();
    const perimeter = snapOriginToCasterPerimeter(this.document.t, center, casterToken, {
      gridSize: globalThis.canvas?.grid?.size ?? 100,
      bypassSnap: Boolean(event.ctrlKey),
    });

    if (perimeter.snapped) {
      this.document.updateSource({
        x: perimeter.x,
        y: perimeter.y,
        ...(perimeter.direction === null ? {} : { direction: perimeter.direction }),
      });
    }
    else {
      const pos = canvas.grid.getSnappedPoint(center, { mode: this.SNAP_MODE });
      this.document.updateSource({
        x: pos.x,
        y: pos.y,
      });
    }

    this.refresh();

    this._previewTargets(center);
  }

  _previewTargets(cursorPos = null) {
    const targeting = this.targeting;
    if (targeting?.enabled === false) return [];

    const isGM = Boolean(globalThis.game?.user?.isGM);
    const viewerLevelId = getActiveViewerLevelId();
    const rawTokens = this.getTokensWithin();
    const targets = rawTokens.filter((t) =>
      isTokenVisibleForAoE(t, { isGM, targeting, viewerLevelId }),
    );

    const casterDisp = this._resolveCasterDisposition();
    const summary = countVisibleAoETargets(targets, {
      isGM,
      targeting,
      viewerLevelId,
      casterDisposition: casterDisp,
      excludedIds: this.#excludedTargetIds,
    });
    this.#lastTargetSummary = summary;

    // Simulate targets (local only), excluding Selective Spell picks
    const activeTargetIds = summary.visibleTokenIds.filter((id) => !this.#excludedTargetIds.has(id));
    game.user._onUpdateTokenTargets(activeTargetIds);
    this._renderPreviewOverlay(targets, summary, cursorPos);
    return summary;
  }

  /**
   * Handle canvas teardown during active placement so no listeners or PIXI objects leak.
   */
  _onCanvasTearDown() {
    this._onFinish(null, { restorePreviousTargets: true });
    this.#events.reject?.();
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

  // Confirm the workflow (left-click), or Shift+Click to toggle Selective Spell exclusions
  _onConfirm(event) {
    if (event?.shiftKey && this.#selectiveMaxExclusions > 0) {
      const pos = getPointerLocalPosition(event, this.layer);
      const isGM = Boolean(globalThis.game?.user?.isGM);
      const viewerLevelId = getActiveViewerLevelId();
      const visibleTokens = this.getTokensWithin().filter((t) =>
        isTokenVisibleForAoE(t, { isGM, targeting: this.targeting, viewerLevelId }),
      );
      const hitToken = this._findTokenAtPosition(pos, visibleTokens);
      if (hitToken) {
        const res = toggleSelectiveExclusion(this.#excludedTargetIds, hitToken, {
          maxExclusions: this.#selectiveMaxExclusions,
          isGM,
          viewerLevelId,
          targeting: this.targeting,
        });
        if (res.changed) {
          this.#excludedTargetIds = new Set(res.excludedIds);
          this._previewTargets(pos);
        }
      }
      // Always consume Shift+Click during Selective Spell aiming so empty ground or hidden NPCs never commit placement
      event.stopPropagation?.();
      event.preventDefault?.();
      return;
    }

    console.debug("PF1 | Placing template for", this.action?.item?.name ?? "unknown");

    // Persist selective exclusions onto template document flags before teardown clears local state
    const isGMConfirm = Boolean(globalThis.game?.user?.isGM);
    const viewerLevelConfirm = getActiveViewerLevelId();
    const placeables = Array.isArray(canvas?.tokens?.placeables)
      ? canvas.tokens.placeables
      : null;
    const excludedIds = Array.from(this.#excludedTargetIds)
      .filter((id) => {
        if (!placeables) return true;
        const tok = placeables.find((t) => String(t?.id ?? t?.document?.id ?? "") === id);
        if (!tok) return false;
        return isTokenVisibleForAoE(tok, {
          isGM: isGMConfirm,
          targeting: this.targeting,
          viewerLevelId: viewerLevelConfirm,
        });
      })
      .slice(0, this.#selectiveMaxExclusions);
    if (excludedIds.length > 0 || this.document.getFlag?.("pf1-next", "selectiveExcludedIds")?.length) {
      this.document.updateSource?.({ "flags.pf1-next.selectiveExcludedIds": excludedIds });
    }

    this._onFinish(event, { restorePreviousTargets: false });

    // Reject if template size is zero
    if (!this.document.distance) return this.#events.reject();

    // Create the template
    // TODO: This should create the template directly and resolve with it.
    const result = {
      result: true,
      selectiveExcludedIds: excludedIds,
      targetSummary: this.#lastTargetSummary,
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
    this._previewTargets();
  }

  /** @override */
  _onClickRight(event) {
    event.stopPropagation(); // Prevent right click counting as left click
  }

  /**
   * @param {Event | null} event
   * @param {object} [options]
   * @param {boolean} [options.restorePreviousTargets=false]
   */
  _onFinish(event, { restorePreviousTargets = false } = {}) {
    if (this.#finished) return;
    this.#finished = true;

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

    // Clean ephemeral aiming overlay and selection state
    this._destroyPreviewOverlay();
    this.#excludedTargetIds.clear();
    this.#casterToken = null;

    // Remove event listeners
    this.#controller?.abort();
    this.#controller = null;

    // PIXI containers do not support AbortController
    canvas?.stage?.off?.("pointermove", this.#events?.move);
    canvas?.stage?.off?.("click", this.#events?.confirm);
    globalThis.Hooks?.off?.("canvasTearDown", this.#events?.tearDown);

    // Restore previously used layer
    this.#initialLayer?.activate?.();
  }
}
