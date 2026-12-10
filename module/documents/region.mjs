export class RegionDocumentPF extends foundry.documents.RegionDocument {
  /**
   * Determine tokens residing within the template bounds, honoring Foundry v14 scene levels,
   * 3D vertical elevation bounds, Line-of-Effect wall collision, and hidden/SECRET privacy.
   *
   * @public
   * @param {object} [options]
   * @param {boolean} [options.checkElevation=true] Enforce Region elevation bounds and spherical 3D radius checks.
   * @param {boolean} [options.checkLoE=true] Block targets behind movement-occluding walls from the cast/shape origin.
   * @param {{ x: number, y: number }} [options.originPx] Optional explicit cast/template origin in canvas pixels for Line-of-Effect checks (especially line and rectangle templates).
   * @param {number} [options.originElevationFt] Optional cast origin elevation in feet for 3D spherical checks.
   * @param {number} [options.radiusFt] Optional blast radius in feet for 3D spherical elevation filtering.
   * @param {boolean} [options.excludeHiddenForPlayers=false] Omit hidden or SECRET-disposition tokens for non-GMs.
   * @returns {Set<pf1.canvas.TokenPF>} Tokens sufficiently within the region.
   */
  getTokensWithin({
    checkElevation = true,
    checkLoE = true,
    originPx = null,
    originElevationFt,
    radiusFt,
    excludeHiddenForPlayers = false,
  } = {}) {
    /** @type {Set<pf1.canvas.TokenPF>} */
    const tokens = new Set();

    const isNonGm = excludeHiddenForPlayers && !globalThis.game?.user?.isGM;
    const secretDisp = globalThis.CONST?.TOKEN_DISPOSITIONS?.SECRET ?? -2;

    const elevBottom = typeof this.elevation?.bottom === "number" && Number.isFinite(this.elevation.bottom)
      ? this.elevation.bottom
      : null;
    const elevTop = typeof this.elevation?.top === "number" && Number.isFinite(this.elevation.top)
      ? this.elevation.top
      : null;
    const hasSphericalRadius
      = checkElevation
        && typeof originElevationFt === "number" && Number.isFinite(originElevationFt)
        && typeof radiusFt === "number" && Number.isFinite(radiusFt) && radiusFt > 0;

    /** @type {pf1.canvas.TokenPF[]} */
    const relevantTokens = (canvas.tokens?.placeables ?? []).filter((t) => {
      if (this.levels?.size && !this.levels.has(t.document?.level)) return false;
      if (isNonGm) {
        if (t.document?.hidden === true) return false;
        if (t.document?.disposition === secretDisp) return false;
      }
      if (checkElevation) {
        const tokElev = Number(t.document?.elevation ?? 0);
        if (elevBottom !== null && tokElev < elevBottom) return false;
        if (elevTop !== null && tokElev > elevTop) return false;
        if (hasSphericalRadius && Math.abs(tokElev - originElevationFt) > radiusFt) return false;
      }
      return true;
    });

    const moveBackend = checkLoE ? globalThis.CONFIG?.Canvas?.polygonBackends?.move : null;
    const canTestWallCollision = Boolean(
      moveBackend && typeof moveBackend.testCollision === "function"
      && (canvas.walls?.placeables?.length ?? 0) > 0,
    );

    const explicitOrigin = originPx
      && typeof originPx.x === "number" && Number.isFinite(originPx.x)
      && typeof originPx.y === "number" && Number.isFinite(originPx.y)
      ? { x: originPx.x, y: originPx.y }
      : null;

    const resolveShapeOrigin = (shape) => {
      if (explicitOrigin && (shape?.type === "line" || shape?.type === "ray" || shape?.type === "rectangle")) {
        return explicitOrigin;
      }
      if (typeof shape?.x === "number" && typeof shape?.y === "number") {
        if (shape.type === "rectangle" && typeof shape.width === "number" && typeof shape.height === "number") {
          return { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 };
        }
        return { x: shape.x, y: shape.y };
      }
      if (explicitOrigin) return explicitOrigin;
      if (shape?.base && typeof shape.base.x === "number" && typeof shape.base.y === "number") {
        return { x: shape.base.x, y: shape.base.y };
      }
      if (typeof shape?.bounds?.center?.x === "number" && typeof shape?.bounds?.center?.y === "number") {
        return { x: shape.bounds.center.x, y: shape.bounds.center.y };
      }
      return null;
    };

    const hasClearLoE = (origin, targetPoint) => {
      if (!canTestWallCollision || !origin || !targetPoint) return true;
      const dx = targetPoint.x - origin.x;
      const dy = targetPoint.y - origin.y;
      if (dx * dx + dy * dy < 1e-4) return true;
      try {
        return !moveBackend.testCollision(origin, targetPoint, { type: "move", mode: "any" });
      }
      catch {
        return true;
      }
    };

    for (const shape of this.shapes ?? []) {
      const origin = resolveShapeOrigin(shape);
      const isSphericalCircle = hasSphericalRadius
        && (shape?.type === "circle" || shape?.type === "ellipse")
        && typeof shape?.radius === "number" && shape.radius > 0
        && typeof shape?.x === "number" && typeof shape?.y === "number";
      const pxPerFt = isSphericalCircle ? shape.radius / radiusFt : (globalThis.canvas?.dimensions?.distancePixels ?? 20);
      const pointInside3D = (pt, tokElev) => {
        if (!shape.testPoint(pt)) return false;
        if (!isSphericalCircle) return true;
        const dx = pt.x - shape.x;
        const dy = pt.y - shape.y;
        const dzPx = (tokElev - originElevationFt) * pxPerFt;
        return dx * dx + dy * dy + dzPx * dzPx <= shape.radius * shape.radius + 1;
      };
      for (const t of relevantTokens) {
        const tokElev = Number(t.document?.elevation ?? 0);
        if (pointInside3D(t.center, tokElev)) {
          if (hasClearLoE(origin, t.center)) {
            tokens.add(t);
          }
        }
        else if (t.document?.isLarge && typeof t.getOccupiedCells === "function") {
          const cells = t.getOccupiedCells({ center: true });
          if (cells.some((c) => pointInside3D(c, tokElev) && hasClearLoE(origin, c))) {
            tokens.add(t);
          }
        }
      }
    }

    return tokens;
  }
}
