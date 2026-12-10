/**
 * Pure-TypeScript PF1e-Next AoE Geometry & Replay Containment Engine (Layer 0a).
 *
 * Extracted from `module/ux-next/foundry-bindings.ts` in Wave 2.5 (zero behavior change).
 * Strict DAG Leaf: zero imports from `module/ux-next/*`.
 *
 * Provenance: original_book_verified: false.
 */

export interface ReplayRegionGeometry {
  readonly type?: string;
  readonly x: number;
  readonly y: number;
  readonly radius?: number;
  readonly length?: number;
  readonly width?: number;
  readonly height?: number;
  readonly angle?: number;
  readonly rotation?: number;
  readonly distanceFt?: number;
  readonly pxPerFt?: number;
  readonly originPx?: { readonly x: number; readonly y: number } | null;
  readonly originElevationFt?: number;
  readonly levelId?: string | null;
  readonly sceneId?: string | null;
}

export interface ReplayTokenLike {
  readonly center?: { readonly x: number; readonly y: number };
  readonly getOccupiedCells?: (opts?: { center?: boolean }) => Array<{ x: number; y: number }>;
  readonly document?: {
    readonly level?: string;
    readonly elevation?: number;
    readonly isLarge?: boolean;
    readonly x?: number;
    readonly y?: number;
    readonly width?: number;
    readonly height?: number;
  };
}

export interface ReplayGeometryRuntimeLike {
  readonly canvas?: {
    readonly scene?: { readonly id?: string };
    readonly grid?: { readonly size?: number; readonly distance?: number };
    readonly dimensions?: { readonly distancePixels?: number };
    readonly walls?: { readonly placeables?: readonly unknown[] };
  };
  readonly CONFIG?: {
    readonly Canvas?: {
      readonly polygonBackends?: {
        readonly move?: {
          readonly testCollision?: (
            origin: { x: number; y: number },
            dest: { x: number; y: number },
            opts?: { type?: string; mode?: string },
          ) => boolean;
        };
      };
    };
  };
}

/**
 * Evaluates whether a token is contained within a persisted replay AoE region geometry,
 * honoring scene/level isolation, 3D elevation bounds, multi-square footprints, and
 * Foundry movement-wall Line-of-Effect collision checks.
 */
export function evaluateReplayGeometryContainsToken(
  geom: ReplayRegionGeometry,
  tok: ReplayTokenLike,
  runtime: ReplayGeometryRuntimeLike,
): boolean {
  if (!tok.center) return false;
  if (geom.sceneId && runtime.canvas?.scene?.id && geom.sceneId !== runtime.canvas.scene.id) {
    return false;
  }
  if (geom.levelId && tok.document?.level && tok.document.level !== geom.levelId) {
    return false;
  }

  const shapeType = String(geom.type ?? "circle").toLowerCase();
  const tokElev = Number(tok.document?.elevation ?? 0);
  const originElev = typeof geom.originElevationFt === "number" && Number.isFinite(geom.originElevationFt)
    ? geom.originElevationFt
    : 0;
  const distFt = typeof geom.distanceFt === "number" && Number.isFinite(geom.distanceFt) && geom.distanceFt > 0
    ? geom.distanceFt
    : null;
  const pxPerFt = typeof geom.pxPerFt === "number" && Number.isFinite(geom.pxPerFt) && geom.pxPerFt > 0
    ? geom.pxPerFt
    : (typeof geom.radius === "number" && geom.radius > 0 && distFt
        ? geom.radius / distFt
        : (Number(runtime.canvas?.dimensions?.distancePixels ?? 20) || 20));
  const dzPx = (tokElev - originElev) * pxPerFt;

  if (distFt !== null && Math.abs(tokElev - originElev) > distFt) {
    return false;
  }

  const points: Array<{ x: number; y: number }> = [{ x: tok.center.x, y: tok.center.y }];
  if (typeof tok.getOccupiedCells === "function" && (tok.document?.isLarge || (tok.document?.width ?? 1) > 1 || (tok.document?.height ?? 1) > 1)) {
    for (const c of tok.getOccupiedCells({ center: true })) {
      if (c && typeof c.x === "number" && typeof c.y === "number") points.push(c);
    }
  } else if (
    typeof tok.document?.x === "number"
    && typeof tok.document?.y === "number"
    && ((tok.document?.width ?? 1) > 1 || (tok.document?.height ?? 1) > 1)
  ) {
    const gridPx = Number(runtime.canvas?.grid?.size ?? ((runtime.canvas?.grid?.distance ?? 5) * pxPerFt)) || 100;
    const wCells = Math.max(1, Math.round(tok.document.width ?? 1));
    const hCells = Math.max(1, Math.round(tok.document.height ?? 1));
    for (let cx = 0; cx < wCells; cx += 1) {
      for (let cy = 0; cy < hCells; cy += 1) {
        points.push({
          x: tok.document.x + (cx + 0.5) * gridPx,
          y: tok.document.y + (cy + 0.5) * gridPx,
        });
      }
    }
  }

  const moveBackend = runtime.CONFIG?.Canvas?.polygonBackends?.move
    ?? (globalThis as { CONFIG?: ReplayGeometryRuntimeLike["CONFIG"] }).CONFIG?.Canvas?.polygonBackends?.move;
  const canTestLoE = Boolean(
    moveBackend
    && typeof moveBackend.testCollision === "function"
    && (runtime.canvas?.walls?.placeables?.length ?? 0) > 0,
  );
  const loeOrigin =
    (shapeType === "line" || shapeType === "ray" || shapeType === "rectangle" || shapeType === "rect") && geom.originPx
      ? geom.originPx
      : (shapeType === "rectangle" || shapeType === "rect"
          ? { x: geom.x + (geom.width ?? 0) / 2, y: geom.y + (geom.height ?? 0) / 2 }
          : { x: geom.x, y: geom.y });

  const hasClearLoE = (pt: { x: number; y: number }): boolean => {
    if (!canTestLoE) return true;
    const dx = pt.x - loeOrigin.x;
    const dy = pt.y - loeOrigin.y;
    if (dx * dx + dy * dy < 1e-4) return true;
    try {
      return !moveBackend!.testCollision!(loeOrigin, pt, { type: "move", mode: "any" });
    } catch {
      return true;
    }
  };

  const pointInShape = (pt: { x: number; y: number }): boolean => {
    if (shapeType === "cone") {
      const r = Number(geom.radius ?? 0);
      if (r <= 0) return false;
      const dx = pt.x - geom.x;
      const dy = pt.y - geom.y;
      if (dx * dx + dy * dy + dzPx * dzPx > r * r + 1) return false;
      if (dx * dx + dy * dy < 1e-4) return true;
      const coneAngle = Math.max(1, Number(geom.angle ?? 90));
      const rotDeg = Number(geom.rotation ?? 0);
      const ptDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      let diff = ((ptDeg - rotDeg + 540) % 360) - 180;
      diff = Math.abs(diff);
      return diff <= coneAngle / 2 + 0.5;
    }
    if (shapeType === "line" || shapeType === "ray") {
      const len = Number(geom.length ?? geom.radius ?? 0);
      const wid = Math.max(1, Number(geom.width ?? 5 * pxPerFt));
      if (len <= 0) return false;
      const rotRad = (Number(geom.rotation ?? 0) * Math.PI) / 180;
      const cosR = Math.cos(rotRad);
      const sinR = Math.sin(rotRad);
      const dx = pt.x - geom.x;
      const dy = pt.y - geom.y;
      const along = dx * cosR + dy * sinR;
      const perp = Math.abs(-dx * sinR + dy * cosR);
      return along >= -1 && along <= len + 1 && perp <= wid / 2 + 1;
    }
    if (shapeType === "rectangle" || shapeType === "rect") {
      const w = Number(geom.width ?? geom.radius ?? 0);
      const h = Number(geom.height ?? w);
      if (w <= 0 || h <= 0) return false;
      return pt.x >= geom.x - 1 && pt.x <= geom.x + w + 1 && pt.y >= geom.y - 1 && pt.y <= geom.y + h + 1;
    }
    const r = Number(geom.radius ?? 0);
    if (r <= 0) return false;
    const dx = pt.x - geom.x;
    const dy = pt.y - geom.y;
    return dx * dx + dy * dy + dzPx * dzPx <= r * r + 1;
  };

  return points.some((pt) => pointInShape(pt) && hasClearLoE(pt));
}
