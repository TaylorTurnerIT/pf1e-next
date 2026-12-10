/**
 * Extends `CONFIG.Token.rulerClass`
 */
export class TokenRulerPF extends CONFIG.Token.rulerClass {
  // static WAYPOINT_LABEL_TEMPLATE = "systems/pf1-next/templates/hud/waypoint-label.hbs";

  /** @internal */
  _pf1ActiveDrag = false;

  /** @internal */
  _pf1LastPlan = null;

  /** @override */
  clear() {
    this._pf1ActiveDrag = false;
    this._pf1LastPlan = null;
    const controller = globalThis.pf1?.uxNext?.tacticalOverlayController;
    const activeMoverId = controller?.getActiveDragMoverId?.();
    if (controller && (!activeMoverId || !this.token?.id || activeMoverId === this.token.id)) {
      controller.cancelDrag?.();
    }
    return super.clear?.();
  }

  /** @override */
  destroy() {
    this._pf1ActiveDrag = false;
    this._pf1LastPlan = null;
    const controller = globalThis.pf1?.uxNext?.tacticalOverlayController;
    const activeMoverId = controller?.getActiveDragMoverId?.();
    if (controller && (!activeMoverId || !this.token?.id || activeMoverId === this.token.id)) {
      controller.cancelDrag?.();
    }
    return super.destroy?.();
  }

  /** @override */
  refresh(rulerData) {
    const controller = globalThis.pf1?.uxNext?.tacticalOverlayController;
    const currentUserId = globalThis.game?.user?.id;
    const plannedByUser = rulerData?.plannedMovement && typeof rulerData.plannedMovement === "object"
      ? rulerData.plannedMovement
      : null;
    const userPlan = currentUserId && plannedByUser ? plannedByUser[currentUserId] : null;
    const hasUserPlan = Boolean(userPlan && typeof userPlan === "object");
    const foundPath = Array.isArray(userPlan?.foundPath) && userPlan.foundPath.length > 1
      ? userPlan.foundPath
      : null;
    const pendingPath = Array.isArray(rulerData?.pendingWaypoints) && rulerData.pendingWaypoints.length > 1
      ? rulerData.pendingWaypoints
      : null;
    const legacyPath = Array.isArray(rulerData?.waypoints) && rulerData.waypoints.length > 1
      ? rulerData.waypoints
      : null;

    // Only treat the current user's active planned/pending movement as a live drag — NEVER completed `passedWaypoints`!
    const isActiveDrag = Boolean(hasUserPlan || pendingPath || legacyPath);
    this._pf1ActiveDrag = isActiveDrag;

    if (isActiveDrag) {
      // Feed the tactical overlay planner strictly from the current user's active path (excluding passed history).
      // While a userPlan exists with an empty `foundPath` during pathfinding, retain `_pf1LastPlan` to avoid flicker.
      const activeRawPath = foundPath ?? pendingPath ?? legacyPath;
      if (activeRawPath && controller && typeof controller.onDragWaypoints === "function" && this.token) {
        const gridSize = Number(this.token.scene?.grid?.size ?? 100) || 100;
        const chain = [];
        for (const wp of activeRawPath) {
          if (typeof wp?.x === "number" && typeof wp?.y === "number") {
            chain.push({ x: Math.round(wp.x / gridSize), y: Math.round(wp.y / gridSize) });
          }
        }
        if (chain.length > 1) {
          this._pf1LastPlan = controller.onDragWaypoints(this.token, chain) ?? null;
        }
      }
    }
    else {
      this._pf1LastPlan = null;
      if (controller && typeof controller.cancelDrag === "function") {
        const activeMoverId = controller.getActiveDragMoverId?.();
        const isActiveMover = !activeMoverId || !this.token?.id || activeMoverId === this.token.id;
        if (isActiveMover) {
          controller.cancelDrag();
        }
      }
    }

    return super.refresh?.(rulerData);
  }

  /** @override */
  _getWaypointLabelContext(waypoint, state) {
    const context = super._getWaypointLabelContext(waypoint, state);

    if (!context) return;

    // Display distance for forced movement
    if (waypoint.action === "forced") {
      const dist = waypoint.measurement.backward.distance;
      // context.distance.delta = `${dist}`; // Unused
      context.cost.delta = String(dist);
    }

    // Surface cached PF1e-Next mode label ONLY during an active current-user drag (never on completed passed history!)
    const isCurrentUserWaypoint = waypoint.userId === undefined || waypoint.userId === null || waypoint.userId === globalThis.game?.user?.id;
    const isPassedHistory = waypoint.stage === "passed";
    if (this._pf1ActiveDrag && isCurrentUserWaypoint && !isPassedHistory && this._pf1LastPlan?.modeLabel) {
      context.pf1NextModeLabel = this._pf1LastPlan.modeLabel;
      if (context.cost && typeof context.cost === "object") {
        const base = context.cost.total ?? context.cost.delta ?? "";
        context.cost.total = base ? `${base} · ${this._pf1LastPlan.modeLabel}` : this._pf1LastPlan.modeLabel;
      }
    }

    return context;
  }

  /**
   * @experimental
   * @param {string} type
   * @returns {pf1.documents.MovementInfo | void}
   */
  getMovement(type) {
    /** @type {pf1.documents.TokenDocumentPF} */
    const tokenDoc = this.token.document;
    const actor = tokenDoc?.actor;

    const move = actor.getMovement(type);
    if (!move) return;

    // Adjust speed to be in steps
    move.speed /= pf1.const.step;

    // TODO: Homebrew for run speed modifier
    // actor.changeFlags.noHeavyEncumbrance
    // actor.changeFlags.heavyArmorFullSpeed

    return move;
  }

  /**
   * @internal
   * @param {object} wp - Waypoint
   * @param {number} cost - Steps
   */
  applyWaypointSpeedData(wp, cost) {
    const move = this.getMovement(wp.action);
    const baseSpeed = move.speed;

    // TODO: Metric support
    let factor = baseSpeed > 0 ? Math.ceil(cost / baseSpeed) : 10;
    // Explicit max speed
    if (factor > move.max) factor = 10;
    // Factor jumps, ignore max speed since these are for formatting
    if (move.factors) factor = move.factors[factor] ?? factor;

    wp.speed = {
      step: cost <= 5,
      factor,
      factorBound: Math.clamp(factor, 0, move.max),
      factorBase: Math.ceil(cost / baseSpeed),
      singleMove: factor <= 1,
      doubleMove: factor <= 2 && factor > 1,
      running: factor > 2,
      runningFar: factor > 4, // Run feat
      exceedMovement: factor > 5, // Exceeding move speed limits
    };
  }

  /** @override */
  /*
  _getSegmentStyle(waypoint) {
    const { width, color, alpha } = super._getSegmentStyle(waypoint);

    return { width, color, alpha };
  }
  */

  /** @override */
  _getGridHighlightStyle(waypoint, offset) {
    if (!this.token.actor) return super._getGridHighlightStyle(waypoint, offset);

    // TODO: Fall back to default if scene config is weird
    // return super._getGridHighlightStyle(waypoint, offset);

    // Calculate actual movement
    // Reducing forced movement from total movement
    const totalCost = waypoint.measurement.cost;
    let actualCost = totalCost;
    let wp = waypoint;
    while (wp) {
      if (wp.action === "forced") actualCost -= wp.cost;
      wp = wp.previous;
    }

    // Special cases
    switch (waypoint.action) {
      case "forced":
        return pf1.config.tokenRuler.grid.forced;
    }

    const move = this.getMovement(waypoint.action);
    waypoint.pf1 ??= {};
    waypoint.pf1.move = move;
    if (!move) return super._getGridHighlightStyle(waypoint, offset);

    // TODO: Detect immobility by other means than lacking move speed
    // Anything that moves without being able to move uses forced movement
    if (move.speed === 0) return pf1.config.tokenRuler.grid.forced;

    // Starting square
    if (waypoint.measurement.distance === 0) return pf1.config.tokenRuler.grid.start;

    const scale = this.token.scene.grid.distance;
    const scaledCost = actualCost / scale;
    this.applyWaypointSpeedData(waypoint, scaledCost);

    const factor = scaledCost <= 1 && move.speed > 0 && move.step ? 0 : waypoint.speed.factor;

    switch (factor) {
      case 0:
        return pf1.config.tokenRuler.grid.step;
      case 1: // Single move
        return pf1.config.tokenRuler.grid.move;
      case 2: // Double move
        return pf1.config.tokenRuler.grid.move2;
      case 3: // Run
        return pf1.config.tokenRuler.grid.move3;
      case 4: // Run
        return pf1.config.tokenRuler.grid.run;
      case 5: // Run feat
        return pf1.config.tokenRuler.grid.run2;
      default: // Exceed movement
        return pf1.config.tokenRuler.grid.exceed;
    }
  }
}
