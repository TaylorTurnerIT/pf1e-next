import {
  buildMoveWallCollisionTester,
  computeSpreadReachableCells,
  extractTokenSamplePoints,
  isElevationWithinRegionBounds,
  nudgeOriginToward,
  testComposedRegionHorizontal,
} from "../combat-next/aoe-geometry.ts";

export class RegionDocumentPF extends foundry.documents.RegionDocument {
  /**
   * Determine tokens residing within the template bounds, honoring Foundry v14 scene levels,
   * restriction single-level rules, `elevation.{bottom,top,topInclusive}`, composed Region
   * `polygonTree` / ordered `hole` subtraction, Grid-Intersection 1-2-1-2 Spread Dijkstra,
   * 3D vertical elevation bounds, Line-of-Effect wall collision, and hidden/SECRET privacy.
   *
   * @public
   * @param {object} [options]
   * @param {boolean} [options.checkElevation=true] Enforce Region elevation bounds and spherical 3D radius checks.
   * @param {boolean} [options.checkLoE=true] Block targets behind movement-occluding walls from the cast/shape origin.
   * @param {boolean} [options.isSpread=false] Use PF1e Grid-Intersection 1-2-1-2 Spread Dijkstra as sole horizontal membership test.
   * @param {{ x: number, y: number }} [options.originPx] Optional explicit cast/template origin in canvas pixels.
   * @param {number} [options.originElevationFt] Optional cast origin elevation in feet for 3D spherical checks.
   * @param {number} [options.radiusFt] Optional blast/spread radius in feet.
   * @param {object} [options.originScene] Optional originating Scene document (defaults to `this.parent ?? canvas.scene`).
   * @param {boolean} [options.excludeHiddenForPlayers=false] Omit hidden or SECRET-disposition tokens for non-GMs.
   * @returns {Set<pf1.canvas.TokenPF>} Tokens sufficiently within the region.
   */
  getTokensWithin({
    checkElevation = true,
    checkLoE = true,
    isSpread = false,
    originPx = null,
    originElevationFt,
    radiusFt,
    originScene = null,
    excludeHiddenForPlayers = false,
  } = {}) {
    /** @type {Set<pf1.canvas.TokenPF>} */
    const tokens = new Set();

    const isNonGm = excludeHiddenForPlayers && !globalThis.game?.user?.isGM;
    const secretDisp = globalThis.CONST?.TOKEN_DISPOSITIONS?.SECRET ?? -2;

    const liveCanvas = typeof canvas === "undefined" ? undefined : canvas;
    const liveConfig = typeof CONFIG === "undefined" ? undefined : CONFIG;

    const scene = originScene ?? this.parent ?? liveCanvas?.scene ?? null;
    const isCanvasScene = !scene?.id || !liveCanvas?.scene?.id || scene.id === liveCanvas.scene.id;
    let rawPlaceables = [];
    if (isCanvasScene && Array.isArray(liveCanvas?.tokens?.placeables)) {
      rawPlaceables = liveCanvas.tokens.placeables;
    }
    else if (Array.isArray(scene?.tokens?.contents)) {
      rawPlaceables = scene.tokens.contents;
    }
    else if (Array.isArray(scene?.tokens)) {
      rawPlaceables = scene.tokens;
    }
    else if (scene?.tokens?.[Symbol.iterator]) {
      rawPlaceables = Array.from(scene.tokens);
    }

    // Foundry v14 common/documents/region.mjs:161: restriction.enabled constrains to single level
    const rawLevels = this.levels ? Array.from(this.levels).filter(Boolean) : [];
    const activeLevels = this.restriction?.enabled === true && rawLevels.length > 1
      ? new Set([rawLevels[0]])
      : new Set(rawLevels);

    const hasSphericalRadius
      = checkElevation
        && typeof originElevationFt === "number" && Number.isFinite(originElevationFt)
        && typeof radiusFt === "number" && Number.isFinite(radiusFt) && radiusFt > 0;

    /** @type {pf1.canvas.TokenPF[]} */
    const relevantTokens = rawPlaceables.filter((t) => {
      const doc = t?.document ?? t;
      const tokLevel = doc?.level ?? t?.level;
      if (activeLevels.size > 0 && tokLevel && !activeLevels.has(tokLevel)) return false;
      if (isNonGm) {
        if ((doc?.hidden ?? t?.hidden) === true) return false;
        if ((doc?.disposition ?? t?.disposition) === secretDisp) return false;
      }
      if (checkElevation) {
        const tokElev = Number(doc?.elevation ?? t?.elevation ?? 0);
        if (!isElevationWithinRegionBounds(tokElev, this.elevation)) return false;
        if (hasSphericalRadius && Math.abs(tokElev - originElevationFt) > radiusFt) return false;
      }
      return true;
    });

    if (relevantTokens.length === 0) return tokens;

    const shapes = Array.isArray(this.shapes) ? this.shapes : [];
    if (shapes.length === 0 && !isSpread) return tokens;

    const gridDistFt = Number(
      scene?.grid?.distance
      ?? scene?.dimensions?.distance
      ?? liveCanvas?.grid?.distance
      ?? 5,
    ) || 5;
    const explicitGridPx = Number(
      scene?.grid?.size
      ?? scene?.dimensions?.size
      ?? liveCanvas?.grid?.size,
    );
    const explicitPxPerFt = Number(
      scene?.dimensions?.distancePixels
      ?? liveCanvas?.dimensions?.distancePixels,
    );
    const gridPx = Number.isFinite(explicitGridPx) && explicitGridPx > 0
      ? explicitGridPx
      : (Number.isFinite(explicitPxPerFt) && explicitPxPerFt > 0 ? gridDistFt * explicitPxPerFt : gridDistFt * 20);
    const pxPerFt = Number.isFinite(explicitPxPerFt) && explicitPxPerFt > 0
      ? explicitPxPerFt
      : (gridPx / gridDistFt);

    const wallTester = checkLoE
      ? buildMoveWallCollisionTester(scene ?? undefined, {
          canvas: liveCanvas,
          CONFIG: liveConfig,
        })
      : null;

    const explicitOrigin = originPx
      && typeof originPx.x === "number" && Number.isFinite(originPx.x)
      && typeof originPx.y === "number" && Number.isFinite(originPx.y)
      ? { x: originPx.x, y: originPx.y }
      : null;

    const primaryShape = shapes.find((s) => s && s.hole !== true) ?? shapes[0] ?? null;

    // Spread AoE: Grid-Intersection Seeded (gx, gy, diagParity) 1-2-1-2 Dijkstra is the sole horizontal test!
    if (isSpread) {
      const spreadOrigin = explicitOrigin
        ?? (typeof primaryShape?.x === "number" && typeof primaryShape?.y === "number"
          ? { x: primaryShape.x, y: primaryShape.y }
          : null);
      const effectiveRadiusFt = (typeof radiusFt === "number" && Number.isFinite(radiusFt) && radiusFt > 0)
        ? radiusFt
        : (typeof primaryShape?.radius === "number" && primaryShape.radius > 0
            ? primaryShape.radius / pxPerFt
            : 0);
      if (!spreadOrigin || effectiveRadiusFt <= 0) return tokens;

      const reachable = computeSpreadReachableCells({
        originPx: spreadOrigin,
        radiusFt: effectiveRadiusFt,
        gridSizePx: gridPx,
        gridDistanceFt: gridDistFt,
        ...(wallTester ? { testWallCollision: wallTester } : {}),
      });
      const baseElev = typeof originElevationFt === "number" && Number.isFinite(originElevationFt)
        ? originElevationFt
        : (typeof this.elevation?.bottom === "number" && Number.isFinite(this.elevation.bottom)
            ? this.elevation.bottom
            : 0);

      for (const t of relevantTokens) {
        const doc = t?.document ?? t;
        const tokElev = Number(doc?.elevation ?? t?.elevation ?? 0);
        const dzPx = (tokElev - baseElev) * pxPerFt;
        const samplePts = extractTokenSamplePoints(t, gridPx);
        const inside = samplePts.some((pt) => {
          const gx = Math.floor(pt.x / gridPx);
          const gy = Math.floor(pt.y / gridPx);
          const cell = reachable.get(`${gx},${gy}`);
          if (!cell) return false;
          if (checkElevation && Math.abs(tokElev - baseElev) > 0) {
            const horizPx = cell.costFt * pxPerFt;
            const maxPx = effectiveRadiusFt * pxPerFt;
            return horizPx * horizPx + dzPx * dzPx <= maxPx * maxPx + 1;
          }
          return true;
        });
        if (inside) tokens.add(t);
      }
      return tokens;
    }

    const resolvePrimaryOrigin = (shape) => {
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

    const loeOrigin = resolvePrimaryOrigin(primaryShape);
    const hasClearLoE = (targetPoint) => {
      if (!wallTester || !loeOrigin || !targetPoint) return true;
      const dx = targetPoint.x - loeOrigin.x;
      const dy = targetPoint.y - loeOrigin.y;
      if (dx * dx + dy * dy < 1e-4) return true;
      const nudgedOrigin = nudgeOriginToward(loeOrigin, targetPoint);
      return !wallTester(nudgedOrigin, targetPoint);
    };

    const primaryType = String(primaryShape?.type ?? "circle").toLowerCase();
    const isSphericalType = primaryType === "circle"
      || primaryType === "burst"
      || primaryType === "ellipse"
      || primaryType === "emanation"
      || primaryType === "ring";
    const isConeType = primaryType === "cone";
    const isSphericalShape = hasSphericalRadius
      && (isSphericalType || isConeType)
      && typeof primaryShape?.radius === "number" && primaryShape.radius > 0
      && typeof primaryShape?.x === "number" && typeof primaryShape?.y === "number";
    const sphericalPxPerFt = isSphericalShape ? primaryShape.radius / radiusFt : pxPerFt;
    const coneHalfTan = isConeType && isSphericalShape
      ? Math.tan(((Math.max(1, Number(primaryShape?.angle ?? 90)) / 2) * Math.PI) / 180)
      : 0;
    const hasExplicitElevBounds
      = (typeof this.elevation?.top === "number" && Number.isFinite(this.elevation.top))
        || (typeof this.elevation?.bottom === "number" && Number.isFinite(this.elevation.bottom));
    const isHorizontalLine = checkElevation && (primaryType === "line" || primaryType === "ray")
      && !hasExplicitElevBounds;
    const lineHalfWidthFt = isHorizontalLine
      ? Math.max((Number(primaryShape?.width ?? gridPx) / pxPerFt) / 2, gridDistFt / 2)
      : null;
    const lineOriginElev = typeof originElevationFt === "number" && Number.isFinite(originElevationFt) ? originElevationFt : 0;

    // Composed Region polygon tree (Foundry v14 client/documents/region.mjs:303) or ordered hole composition
    const polygonTree = this.polygonTree ?? null;
    const pointInsideComposed3D = (pt, tokElev) => {
      if (!testComposedRegionHorizontal(shapes, pt, polygonTree, pxPerFt, gridPx, gridDistFt)) return false;
      if (isHorizontalLine && lineHalfWidthFt !== null) {
        if (Math.abs(tokElev - lineOriginElev) > lineHalfWidthFt + 1e-6) return false;
      }
      if (!isSphericalShape) return true;
      const dzPx = (tokElev - originElevationFt) * sphericalPxPerFt;
      if (Math.abs(dzPx) <= 1e-4) return true;
      let dx = pt.x - primaryShape.x;
      let dy = pt.y - primaryShape.y;
      if (primaryType === "emanation" && primaryShape.base && typeof primaryShape.base === "object") {
        const baseW = Number(primaryShape.base.width ?? 0);
        const baseH = Number(primaryShape.base.height ?? 0);
        if (baseW > 0 && baseH > 0) {
          const baseX = Number(primaryShape.base.x ?? primaryShape.x);
          const baseY = Number(primaryShape.base.y ?? primaryShape.y);
          dx = pt.x - Math.max(baseX, Math.min(pt.x, baseX + baseW));
          dy = pt.y - Math.max(baseY, Math.min(pt.y, baseY + baseH));
        }
      }
      if (dx * dx + dy * dy + dzPx * dzPx > primaryShape.radius * primaryShape.radius + 1) {
        return false;
      }
      if (isConeType) {
        const horizDist = Math.hypot(dx, dy);
        if (Math.abs(dzPx) > horizDist * coneHalfTan + 1e-4) {
          return false;
        }
      }
      return true;
    };

    for (const t of relevantTokens) {
      const doc = t?.document ?? t;
      const tokElev = Number(doc?.elevation ?? t?.elevation ?? 0);
      const samplePts = extractTokenSamplePoints(t, gridPx);
      if (samplePts.some((pt) => pointInsideComposed3D(pt, tokElev) && hasClearLoE(pt))) {
        tokens.add(t);
      }
    }

    return tokens;
  }
}
