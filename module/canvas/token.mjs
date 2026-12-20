import * as PF1CONST from "../const.mjs";

export class TokenPF extends foundry.canvas.placeables.Token {
  get actorVision() {
    const ll = this.actor.system.traits?.senses?.ll ?? {};
    return {
      lowLight: ll.enabled,
      lowLightMultiplier: ll.multiplier?.dim,
      lowLightMultiplierBright: ll.multiplier?.bright,
    };
  }

  get disableLowLight() {
    return this.document.getFlag("pf1-next", "disableLowLight") === true;
  }

  /**
   * @override
   * @param {object} options - Control options
   */
  _onControl(options) {
    super._onControl(options);

    pf1.canvas.lowLightVision.debouncedLightSourceReInit();
  }

  /**
   * @override
   * @param {object} options - Release options
   */
  _onRelease(options) {
    super._onRelease(options);

    pf1.canvas.lowLightVision.debouncedLightSourceReInit();
  }

  /**
   * Override to support vision sharing and setting for minimum needed permission level.
   *
   * Synced with Foundry v14.365
   *
   * @override
   * @hidden
   * @since PF1 v10
   */
  _isVisionSource() {
    if (!canvas.visibility.tokenVision || !this.hasSight) return false;

    // Only tokens in the viewed level can see
    if (this.document.level !== canvas.level.id) return false;

    // Only display hidden tokens for the GM
    const isGM = game.user.isGM;
    if (this.document.hidden && !isGM) return false;

    // Always display controlled tokens which have vision
    if (this.controlled) return true;

    // Otherwise, vision is ignored for GM users
    if (isGM) return false;

    // Vision sharing (explicit boolean test to avoid problems with corrupt sharing data)
    if (this.actor?.sharesVision === true) return true;

    // If a non-GM user controls no other tokens with sight, display sight
    const guarantee = game.settings.get(PF1CONST.SYSTEM_ID, "guaranteedVision");
    const canObserve = this.actor?.testUserPermission(game.user, guarantee) ?? false;
    if (!canObserve) return false;
    return this.layer.controlled.every((t) => !(!t.document.hidden && t.hasSight));
  }

  /**
   * @protected
   * @param {object} data - Resource data for this bar
   * @returns {number | null} - The number to boost the bar by, if any.
   */
  _getBarBoost(data) {
    if (data.attribute === "attributes.hp") return { value: this.actor.system.attributes.hp.temp, color: 0xc0d6e4 };
    if (data.attribute === "attributes.vigor")
      return { value: this.actor.system.attributes.vigor.temp, color: 0xc0d6e4 };
    return null;
  }

  /**
   * Determines the length of the underline (bottom half-height bar overlay) on a token bar.
   *
   * @protected
   * @param {object} data - Resource data for this bar
   * @returns {number | null} - The value of the bar underline, if any.
   */
  _getBarUnderline(data) {
    if (data.attribute === "attributes.hp")
      return { value: this.actor.system.attributes.hp.nonlethal, color: 0x7d2828 };
    return null;
  }

  /**
   * Draw a single resource bar, given provided data.
   *
   * @protected
   * @param {number} number - The Bar number>
   * @param {PIXI.Graphics} bar - The Bar container.
   * @param {object} data - Resource data for this bar.
   */
  _drawBar(number, bar, data) {
    // Get boost value (such as temporary hit points
    const boost = this._getBarBoost(data);
    const underline = this._getBarUnderline(data);
    const boostlessMax = data.max;

    const val = Number(data.value);
    data.max = Math.max(data.max, (boost?.value ?? 0) + val);
    const pct = Math.clamp(val, 0, data.max) / data.max;
    const boostlessPct = Math.clamp(val, 0, boostlessMax) / boostlessMax;

    // Determine sizing
    let h = Math.max(canvas.dimensions.size / 12, 8);
    const w = this.w;
    const bs = Math.clamp(h / 8, 1, 2);
    if (this.document.height >= 2) h *= 1.6; // Enlarge the bar for large tokens

    // Determine the color to use
    const blk = 0x000000;
    let color;
    if (number === 0) color = Color.fromRGBvalues(1 - boostlessPct / 2, boostlessPct, 0);
    else color = Color.fromRGBvalues(0.5 * boostlessPct, 0.7 * boostlessPct, 0.5 + boostlessPct / 2);

    // Draw the bar
    bar.clear();
    // Draw background of bar
    bar.beginFill(blk, 0.5).lineStyle(bs, blk, 1).drawRoundedRect(0, 0, this.w, h, 3);
    // Draw bar boost
    if (boost?.value > 0) {
      const pct = Math.clamp(val + boost.value, 0, data.max) / data.max;
      bar
        .beginFill(boost.color, 1)
        .lineStyle(bs, blk, 1)
        .drawRoundedRect(0, 0, pct * w, h, 2);
    }

    // Draw normal value
    bar
      .beginFill(color, 1)
      .lineStyle(bs, blk, 1)
      .drawRoundedRect(0, 0, pct * w, h, 2);
    // Draw bar underline
    if (underline?.value > 0) {
      const pct = Math.clamp(underline.value, 0, data.max) / data.max;
      bar
        .beginFill(underline.color, 1)
        .lineStyle(bs, blk, 1)
        .drawRoundedRect(0, h / 2, pct * w, h / 2, 2);
    }

    // Set position
    const posY = number === 0 ? this.h - h : 0;
    bar.position.set(0, posY);
  }

  /**
   * Returns error margin, in pixels, for measuring to and from token center.
   *
   * Defined as larger of half the token's width and height.
   *
   * @type {number}
   */
  get sizeErrorMargin() {
    return Math.max(this.w / 2, this.h / 2);
  }

  /**
   * Return coordinates of cells the token occupies.
   *
   * Result is modified result of `TokenDocument#getOccupiedGridSpaceOffsets()`.
   *
   * Since Foundry v14 the offsets are three-dimensional; the elevation axis is collapsed unless
   * `elevated` is set.
   *
   * @param {object} [options={}] - Additional options
   * @param {boolean} [options.center=false] - Return cell centers instead of origins
   * @param {boolean} [options.elevated=false] - Return every elevation layer instead of collapsing them
   * @returns {Array<GridOffset3D & Point>} - Occupied cell coordinates.
   */
  getOccupiedCells({ center = false, elevated = false } = {}) {
    const grid = this.scene.grid;
    const positions = this.document.getOccupiedGridSpaceOffsets();

    const cells = [];
    const seen = elevated ? null : new Set();
    for (const pos of positions) {
      if (seen) {
        const key = `${pos.i},${pos.j}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }

      const point = center ? grid.getCenterPoint(pos) : grid.getTopLeftPoint(pos);
      pos.x = point.x;
      pos.y = point.y;
      pos.elevation = point.elevation;
      cells.push(pos);
    }

    return cells;
  }

  /**
   * Is this token a square?
   *
   * @type {boolean}
   */
  get isSquare() {
    return this.document.width === this.document.height;
  }

  /**
   * @override
   */
  _onApplyStatusEffect(statusId, active) {
    super._onApplyStatusEffect(statusId, active);
    switch (statusId) {
      case CONFIG.specialStatusEffects.SWIM:
        canvas.perception.update({ refreshVision: true });
        break;
    }
  }

  /**
   * Flip the shift modifier while a target selector is active - enables multiple selections without
   * holding shift.
   *
   * @override
   * @param {PIXI.FederatedEvent} event - The originating click event
   */
  _onClickLeft(event) {
    if (game.activeTool === "target" && pf1.applications.TargetSelector.active) {
      event.stopPropagation();
      return this.setTarget(!this.isTargeted, { releaseOthers: event.shiftKey });
    }
    return super._onClickLeft(event);
  }
}
