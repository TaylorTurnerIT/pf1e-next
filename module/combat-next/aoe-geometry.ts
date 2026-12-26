/**
 * Pure-TypeScript PF1e-Next Foundry v14.371.0 AoE Geometry, Composed Polygon Tree &
 * Grid-Intersection 1-2-1-2 Spread Dijkstra Engine (Layer 0a).
 *
 * Strict DAG Leaf: zero imports from `module/ux-next/*`.
 * Grounded in Foundry v14.371.0 (`common/documents/region.mjs:161`,
 * `common/data/data.mjs:436-441`, `client/documents/region.mjs:303`) and Master Spec v2.5 (§6 L6).
 *
 * Provenance: original_book_verified: false.
 */

export const NEG_INF_WIRE_SENTINEL = "__PF1_NEG_INF__";
export const POS_INF_WIRE_SENTINEL = "__PF1_POS_INF__";
const AOE_RAY_NUDGE = 1e-4;

export function nudgeOriginToward(
  origin: { readonly x: number; readonly y: number },
  target: { readonly x: number; readonly y: number },
): { x: number; y: number } {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= 1e-4) return { x: origin.x, y: origin.y };
  const t = Math.min(AOE_RAY_NUDGE, 0.05 / dist);
  return {
    x: origin.x + dx * t,
    y: origin.y + dy * t,
  };
}

function pf1GridDistanceFt(dxCells: number, dyCells: number, gridDistFt = 5): number {
  const adx = Math.abs(dxCells);
  const ady = Math.abs(dyCells);
  return (Math.max(adx, ady) + Math.floor(Math.min(adx, ady) / 2)) * gridDistFt;
}

function isOnGridLine(coordPx: number, gridPx: number): boolean {
  const eps = Math.max(1e-3, gridPx * 1e-4);
  return Math.abs(coordPx - Math.round(coordPx / gridPx) * gridPx) <= eps;
}

function measureGridCellDistanceFromOriginFt(
  ox: number,
  oy: number,
  gx: number,
  gy: number,
  gridPx: number,
  gridDistFt: number,
): number {
  if (isOnGridLine(ox, gridPx) && isOnGridLine(oy, gridPx)) {
    const ix = Math.round(ox / gridPx);
    const iy = Math.round(oy / gridPx);
    const farDx = Math.max(Math.abs(gx - ix), Math.abs(gx + 1 - ix));
    const farDy = Math.max(Math.abs(gy - iy), Math.abs(gy + 1 - iy));
    return pf1GridDistanceFt(farDx, farDy, gridDistFt);
  }
  const ogx = Math.floor(ox / gridPx);
  const ogy = Math.floor(oy / gridPx);
  return pf1GridDistanceFt(gx - ogx, gy - ogy, gridDistFt);
}

export interface RegionElevationBounds {
  readonly bottom?: number | string | null;
  readonly top?: number | string | null;
  readonly topInclusive?: boolean;
}

export interface RegionRestrictionSpec {
  readonly enabled?: boolean;
  readonly type?: string;
  readonly priority?: number;
}

export interface V14RegionShapeData {
  readonly type?: string;
  readonly x?: number;
  readonly y?: number;
  readonly radius?: number;
  readonly radiusX?: number;
  readonly radiusY?: number;
  readonly innerRadius?: number;
  readonly holeRadius?: number;
  readonly length?: number;
  readonly width?: number;
  readonly height?: number;
  readonly anchorX?: number;
  readonly anchorY?: number;
  readonly angle?: number;
  readonly rotation?: number;
  readonly curvature?: number;
  readonly gridBased?: boolean;
  readonly hole?: boolean;
  readonly points?: readonly (number | { readonly x: number; readonly y: number })[];
  readonly base?: V14RegionShapeData | { readonly x: number; readonly y: number; readonly width?: number; readonly height?: number; readonly radius?: number } | null;
  readonly testPoint?: (pt: { x: number; y: number }) => boolean;
}

export interface RegionPolygonTreeLike {
  readonly testPoint?: (pt: { x: number; y: number }) => boolean;
}

export interface ReplayRegionGeometry {
  readonly type?: string;
  readonly x: number;
  readonly y: number;
  readonly radius?: number;
  readonly radiusX?: number;
  readonly radiusY?: number;
  readonly innerRadius?: number;
  readonly holeRadius?: number;
  readonly length?: number;
  readonly width?: number;
  readonly height?: number;
  readonly anchorX?: number;
  readonly anchorY?: number;
  readonly angle?: number;
  readonly rotation?: number;
  readonly curvature?: number;
  readonly gridBased?: boolean;
  readonly points?: readonly (number | { readonly x: number; readonly y: number })[];
  readonly base?: V14RegionShapeData["base"];
  readonly shapes?: readonly V14RegionShapeData[];
  readonly polygonTree?: RegionPolygonTreeLike | null;
  readonly isSpread?: boolean;
  readonly distanceFt?: number;
  readonly pxPerFt?: number;
  readonly gridSizePx?: number;
  readonly gridDistanceFt?: number;
  readonly originPx?: { readonly x: number; readonly y: number } | null;
  readonly originElevationFt?: number;
  readonly elevation?: RegionElevationBounds | null;
  readonly levels?: ReadonlySet<string> | readonly string[] | null;
  readonly restriction?: RegionRestrictionSpec | null;
  readonly levelId?: string | null;
  readonly sceneId?: string | null;
}

export interface ReplayTokenLike {
  readonly id?: string;
  readonly center?: { readonly x: number; readonly y: number };
  readonly getOccupiedCells?: (opts?: { center?: boolean }) => Array<{ x: number; y: number }>;
  readonly document?: {
    readonly id?: string;
    readonly uuid?: string;
    readonly hidden?: boolean;
    readonly disposition?: number;
    readonly level?: string;
    readonly elevation?: number;
    readonly isLarge?: boolean;
    readonly x?: number;
    readonly y?: number;
    readonly width?: number;
    readonly height?: number;
  };
  readonly object?: {
    readonly center?: { readonly x: number; readonly y: number };
    readonly getOccupiedCells?: (opts?: { center?: boolean }) => Array<{ x: number; y: number }>;
  };
  readonly actor?: unknown;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly elevation?: number;
  readonly level?: string;
  readonly hidden?: boolean;
  readonly disposition?: number;
}

export interface WallTestSegmentFn {
  (origin: { x: number; y: number }, dest: { x: number; y: number }, opts?: { type?: string; mode?: string }): boolean;
}

export interface ReplaySceneLike {
  readonly id?: string;
  readonly grid?: { readonly size?: number; readonly distance?: number };
  readonly dimensions?: { readonly size?: number; readonly distance?: number; readonly distancePixels?: number };
  readonly tokens?: { readonly contents?: readonly ReplayTokenLike[]; [Symbol.iterator]?: () => Iterator<ReplayTokenLike> } | readonly ReplayTokenLike[];
  readonly walls?: { readonly contents?: readonly unknown[]; readonly placeables?: readonly unknown[]; [Symbol.iterator]?: () => Iterator<unknown> } | readonly unknown[];
  readonly _testWallCollision?: WallTestSegmentFn;
}

export interface ReplayGeometryRuntimeLike {
  readonly game?: {
    readonly scenes?: { readonly get?: (id: string) => ReplaySceneLike | undefined };
  };
  readonly canvas?: {
    readonly scene?: ReplaySceneLike;
    readonly grid?: { readonly size?: number; readonly distance?: number };
    readonly dimensions?: { readonly size?: number; readonly distance?: number; readonly distancePixels?: number };
    readonly walls?: { readonly placeables?: readonly unknown[] };
  };
  readonly CONFIG?: {
    readonly Canvas?: {
      readonly polygonBackends?: {
        readonly move?: {
          readonly testCollision?: WallTestSegmentFn;
        };
      };
    };
  };
}

export interface SpreadCell {
  readonly gx: number;
  readonly gy: number;
  readonly costFt: number;
  readonly centerPx: { readonly x: number; readonly y: number };
}

export interface ComputeSpreadInput {
  readonly originPx: { readonly x: number; readonly y: number };
  readonly radiusFt: number;
  readonly gridSizePx: number;
  readonly gridDistanceFt?: number;
  readonly testWallCollision?: (a: { x: number; y: number }, b: { x: number; y: number }) => boolean;
}

export function encodeElevationBound(val: number | string | null | undefined): number | string | null {
  if (val === null || val === undefined) return null;
  if (val === NEG_INF_WIRE_SENTINEL || val === -Infinity) return NEG_INF_WIRE_SENTINEL;
  if (val === POS_INF_WIRE_SENTINEL || val === Infinity) return POS_INF_WIRE_SENTINEL;
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return num;
}

export function decodeElevationBound(val: unknown): number | null {
  if (val === null || val === undefined || (typeof val === "string" && val.trim() === "")) return null;
  if (val === NEG_INF_WIRE_SENTINEL || val === -Infinity || val === "-Infinity") return -Infinity;
  if (val === POS_INF_WIRE_SENTINEL || val === Infinity || val === "Infinity") return Infinity;
  const num = Number(val);
  return Number.isNaN(num) ? null : num;
}

/**
 * Serialize a `ReplayRegionGeometry` into plain JSON-safe wire data:
 * converts `levels` Sets to arrays and `-Infinity`/`Infinity` elevation bounds to explicit sentinels.
 */
export function serializeRegionGeometryForWire(geom: ReplayRegionGeometry | null | undefined): Record<string, unknown> | null {
  if (!geom || typeof geom !== "object") return null;
  const levelsArr = geom.levels
    ? Array.from(geom.levels).filter((l): l is string => typeof l === "string" && l.length > 0)
    : undefined;
  const elevation = geom.elevation
    ? {
        bottom: encodeElevationBound(geom.elevation.bottom),
        top: encodeElevationBound(geom.elevation.top),
        ...(geom.elevation.topInclusive !== undefined ? { topInclusive: Boolean(geom.elevation.topInclusive) } : {}),
      }
    : undefined;
  const cleanShapes = Array.isArray(geom.shapes)
    ? geom.shapes.map((s) => {
        const copy: Record<string, unknown> = { ...s };
        delete copy.testPoint;
        return copy;
      })
    : undefined;
  const out: Record<string, unknown> = {
    ...geom,
    ...(levelsArr !== undefined ? { levels: levelsArr } : {}),
    ...(elevation !== undefined ? { elevation } : {}),
    ...(cleanShapes !== undefined ? { shapes: cleanShapes } : {}),
  };
  delete out.polygonTree;
  return out;
}

/**
 * Decode a wire-transferred `ReplayRegionGeometry`, restoring `levels` as a `Set<string>`
 * and explicit elevation wire sentinels back to `-Infinity`/`Infinity`.
 */
export function decodeRegionGeometryFromWire(raw: unknown): ReplayRegionGeometry | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const rawLevels = rec.levels;
  let levels: Set<string> | null = null;
  if (rawLevels instanceof Set) {
    levels = new Set(Array.from(rawLevels).map(String).filter(Boolean));
  } else if (Array.isArray(rawLevels)) {
    levels = new Set(rawLevels.map(String).filter(Boolean));
  }
  const rawElev = rec.elevation as Record<string, unknown> | null | undefined;
  const elevation: RegionElevationBounds | null = rawElev && typeof rawElev === "object"
    ? {
        bottom: decodeElevationBound(rawElev.bottom),
        top: decodeElevationBound(rawElev.top),
        ...(rawElev.topInclusive !== undefined ? { topInclusive: Boolean(rawElev.topInclusive) } : {}),
      }
    : null;
  return {
    ...(rec as unknown as ReplayRegionGeometry),
    ...(levels ? { levels } : {}),
    ...(elevation ? { elevation } : {}),
  };
}

function normalizeLevelsSet(
  levels: ReadonlySet<string> | readonly string[] | null | undefined,
  levelId: string | null | undefined,
  restriction: RegionRestrictionSpec | null | undefined,
): ReadonlySet<string> {
  const ordered: string[] = [];
  if (levels) {
    for (const l of levels) {
      if (typeof l === "string" && l.length > 0 && !ordered.includes(l)) {
        ordered.push(l);
      }
    }
  }
  if (ordered.length === 0 && typeof levelId === "string" && levelId.length > 0) {
    ordered.push(levelId);
  }
  // Foundry v14 common/documents/region.mjs:161 — restriction.enabled constrains the Region to a single level.
  if (restriction?.enabled === true && ordered.length > 1) {
    return new Set([ordered[0]!]);
  }
  return new Set(ordered);
}

export function isElevationWithinRegionBounds(
  tokElev: number,
  elevation: RegionElevationBounds | null | undefined,
): boolean {
  if (!elevation) return true;
  const bottom = decodeElevationBound(elevation.bottom);
  const top = decodeElevationBound(elevation.top);
  if (Number.isNaN(tokElev)) return bottom === null && top === null;
  const topInclusive = elevation.topInclusive !== false;
  if (bottom !== null && tokElev < bottom) return false;
  if (top !== null) {
    if (topInclusive ? tokElev > top : tokElev >= top) return false;
  }
  return true;
}

function segmentIntersectsWallSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const onSegment = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): boolean =>
    Math.min(px, rx) - 1e-6 <= qx
    && qx <= Math.max(px, rx) + 1e-6
    && Math.min(py, ry) - 1e-6 <= qy
    && qy <= Math.max(py, ry) + 1e-6;

  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  const eps = 1e-6;

  if (((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) && ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))) {
    return true;
  }
  if (Math.abs(o1) <= eps && onSegment(ax, ay, cx, cy, bx, by)) return true;
  if (Math.abs(o2) <= eps && onSegment(ax, ay, dx, dy, bx, by)) return true;
  if (Math.abs(o3) <= eps && onSegment(cx, cy, ax, ay, dx, dy)) return true;
  if (Math.abs(o4) <= eps && onSegment(cx, cy, bx, by, dx, dy)) return true;
  return false;
}

function readSceneWallSegments(scene: ReplaySceneLike | undefined): Array<readonly [number, number, number, number]> {
  const wallsCol = scene?.walls;
  if (!wallsCol) return [];
  let rawList: readonly unknown[] = [];
  if (Array.isArray(wallsCol)) {
    rawList = wallsCol;
  } else {
    const colObj = wallsCol as { readonly contents?: readonly unknown[]; readonly placeables?: readonly unknown[]; [Symbol.iterator]?: () => Iterator<unknown> };
    if (Array.isArray(colObj.contents)) rawList = colObj.contents;
    else if (Array.isArray(colObj.placeables)) rawList = colObj.placeables;
    else if (typeof colObj[Symbol.iterator] === "function") rawList = Array.from(colObj as Iterable<unknown>);
  }
  const segments: Array<readonly [number, number, number, number]> = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const rec = item as {
      c?: readonly number[];
      move?: number;
      door?: number;
      ds?: number;
      document?: { c?: readonly number[]; move?: number; door?: number; ds?: number };
    };
    const doc = rec.document ?? rec;
    const c = doc.c;
    if (!Array.isArray(c) || c.length < 4) continue;
    // move === 0 (NONE) does not block movement; open doors (door > 0 && ds === 1) do not block movement.
    if (doc.move === 0) continue;
    if (Number(doc.door ?? 0) > 0 && Number(doc.ds ?? 0) === 1) continue;
    const [x1, y1, x2, y2] = c;
    if (Number.isFinite(x1) && Number.isFinite(y1) && Number.isFinite(x2) && Number.isFinite(y2)) {
      segments.push([x1!, y1!, x2!, y2!]);
    }
  }
  return segments;
}

/**
 * Build a movement-wall collision tester scoped strictly to `originScene` when provided.
 * Uses explicit scene wall segments when the target scene is not the active canvas scene so
 * off-canvas originating-scene captures NEVER consult `canvas.walls`!
 */
export function buildMoveWallCollisionTester(
  originScene: ReplaySceneLike | undefined,
  runtime: ReplayGeometryRuntimeLike,
): ((a: { x: number; y: number }, b: { x: number; y: number }) => boolean) | null {
  if (typeof originScene?._testWallCollision === "function") {
    return (a, b) => Boolean(originScene._testWallCollision!(a, b, { type: "move", mode: "any" }));
  }

  const canvasScene = runtime.canvas?.scene;
  const sameAsCanvas = !originScene?.id || !canvasScene?.id || originScene.id === canvasScene.id;
  if (sameAsCanvas) {
    const moveBackend = runtime.CONFIG?.Canvas?.polygonBackends?.move
      ?? (globalThis as { CONFIG?: ReplayGeometryRuntimeLike["CONFIG"] }).CONFIG?.Canvas?.polygonBackends?.move;
    const hasCanvasWalls = (runtime.canvas?.walls?.placeables?.length ?? 0) > 0;
    if (moveBackend && typeof moveBackend.testCollision === "function" && hasCanvasWalls) {
      return (a, b) => {
        try {
          return Boolean(moveBackend.testCollision!(a, b, { type: "move", mode: "any" }));
        } catch {
          return false;
        }
      };
    }
  }

  const segments = readSceneWallSegments(originScene);
  if (segments.length === 0) return null;
  return (a, b) => segments.some(([x1, y1, x2, y2]) => segmentIntersectsWallSegment(a.x, a.y, b.x, b.y, x1, y1, x2, y2));
}

function pointInPolygon2D(
  pt: { x: number; y: number },
  rawPoints: readonly (number | { readonly x: number; readonly y: number })[],
): boolean {
  const verts: Array<{ x: number; y: number }> = [];
  if (rawPoints.length > 0 && typeof rawPoints[0] === "number") {
    for (let i = 0; i + 1 < rawPoints.length; i += 2) {
      verts.push({ x: Number(rawPoints[i]), y: Number(rawPoints[i + 1]) });
    }
  } else {
    for (const p of rawPoints) {
      if (p && typeof p === "object") {
        verts.push({ x: Number(p.x), y: Number(p.y) });
      }
    }
  }
  if (verts.length < 3) return false;

  // Boundary inclusion check (within 1 px tolerance)
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const a = verts[j]!;
    const b = verts[i]!;
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby;
    if (lenSq > 0) {
      const t = Math.max(0, Math.min(1, ((pt.x - a.x) * abx + (pt.y - a.y) * aby) / lenSq));
      const projX = a.x + t * abx;
      const projY = a.y + t * aby;
      if ((pt.x - projX) ** 2 + (pt.y - projY) ** 2 <= 1) return true;
    }
  }

  let inside = false;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const xi = verts[i]!.x;
    const yi = verts[i]!.y;
    const xj = verts[j]!.x;
    const yj = verts[j]!.y;
    const intersect = (yi > pt.y) !== (yj > pt.y) && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Pure 2D horizontal membership test for a single Foundry v14 Region shape:
 * `circle`, `ellipse`, `rectangle`/`rect` (with `anchorX`/`anchorY`/`rotation`),
 * `cone`, `line`/`ray`, `emanation` (with `base` + `radius`), `ring`, and `polygon`.
 *
 * When `shape.gridBased !== false`, bursts/circles, emanations, rings, cones, and lines
 * use exact PF1e CRB pp. 193, 214 5-10-5 grid-intersection measurement and single-row
 * 5-ft cardinal line traversal.
 */
export function testSingleShape2D(
  shape: V14RegionShapeData,
  pt: { x: number; y: number },
  pxPerFt = 20,
  gridSizePx?: number,
  gridDistanceFt = 5,
): boolean {
  if (typeof shape.testPoint === "function") {
    try {
      return Boolean(shape.testPoint(pt));
    } catch {
      // Fall through to analytical check
    }
  }
  const shapeType = String(shape.type ?? "circle").toLowerCase();
  const sx = Number(shape.x ?? 0);
  const sy = Number(shape.y ?? 0);
  const safePxPerFt = Number.isFinite(pxPerFt) && pxPerFt > 0 ? pxPerFt : 20;
  const safeGridDistFt = Number.isFinite(gridDistanceFt) && gridDistanceFt > 0 ? gridDistanceFt : 5;
  const gridPx = Number.isFinite(Number(gridSizePx)) && Number(gridSizePx) > 0
    ? Number(gridSizePx)
    : safeGridDistFt * safePxPerFt;
  const useGrid5105 = shape.gridBased !== false;

  if (shapeType === "polygon") {
    return Array.isArray(shape.points) ? pointInPolygon2D(pt, shape.points) : false;
  }

  if (shapeType === "rectangle" || shapeType === "rect") {
    const w = Number(shape.width ?? shape.radius ?? 0);
    const h = Number(shape.height ?? w);
    if (w <= 0 || h <= 0) return false;
    const anchorX = Number.isFinite(Number(shape.anchorX)) ? Number(shape.anchorX) : 0;
    const anchorY = Number.isFinite(Number(shape.anchorY)) ? Number(shape.anchorY) : 0;
    const rotDeg = Number(shape.rotation ?? 0);
    if (Math.abs(rotDeg) < 1e-6 && anchorX === 0 && anchorY === 0) {
      return pt.x >= sx - 1 && pt.x <= sx + w + 1 && pt.y >= sy - 1 && pt.y <= sy + h + 1;
    }
    const ax = sx + w * anchorX;
    const ay = sy + h * anchorY;
    const rad = (-rotDeg * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);
    const dx = pt.x - ax;
    const dy = pt.y - ay;
    const lx = dx * cosR - dy * sinR;
    const ly = dx * sinR + dy * cosR;
    return lx >= -w * anchorX - 1 && lx <= w * (1 - anchorX) + 1 && ly >= -h * anchorY - 1 && ly <= h * (1 - anchorY) + 1;
  }

  if (shapeType === "ellipse") {
    const rx = Number(shape.radiusX ?? shape.radius ?? 0);
    const ry = Number(shape.radiusY ?? shape.radius ?? rx);
    if (rx <= 0 || ry <= 0) return false;
    const rad = (-(Number(shape.rotation ?? 0)) * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);
    const dx = pt.x - sx;
    const dy = pt.y - sy;
    const lx = dx * cosR - dy * sinR;
    const ly = dx * sinR + dy * cosR;
    const norm = (lx * lx) / ((rx + 0.5) * (rx + 0.5)) + (ly * ly) / ((ry + 0.5) * (ry + 0.5));
    return norm <= 1 + 1e-6;
  }

  if (shapeType === "cone") {
    const r = Number(shape.radius ?? 0);
    if (r <= 0) return false;
    const coneAngle = Math.max(1, Number(shape.angle ?? 90));
    const rotDeg = Number(shape.rotation ?? 0);

    if (useGrid5105) {
      const dx = pt.x - sx;
      const dy = pt.y - sy;
      if (dx * dx + dy * dy < 1e-4) return true;
      const gx = Math.floor(pt.x / gridPx);
      const gy = Math.floor(pt.y / gridPx);
      const radiusFt = r / safePxPerFt;
      const cellDistFt = measureGridCellDistanceFromOriginFt(sx, sy, gx, gy, gridPx, safeGridDistFt);
      if (cellDistFt > radiusFt + 1e-6) return false;
      const ptDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      let diff = ((((ptDeg - rotDeg) % 360) + 540) % 360) - 180;
      diff = Math.abs(diff);
      return diff <= coneAngle / 2 + 0.5;
    }

    const dx = pt.x - sx;
    const dy = pt.y - sy;
    if (dx * dx + dy * dy > r * r + 1) return false;
    if (dx * dx + dy * dy < 1e-4) return true;
    const ptDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    let diff = ((((ptDeg - rotDeg) % 360) + 540) % 360) - 180;
    diff = Math.abs(diff);
    return diff <= coneAngle / 2 + 0.5;
  }

  if (shapeType === "line" || shapeType === "ray") {
    const len = Number(shape.length ?? shape.radius ?? 0);
    const wid = Math.max(1, Number(shape.width ?? safeGridDistFt * safePxPerFt));
    if (len <= 0) return false;
    const rotRad = (Number(shape.rotation ?? 0) * Math.PI) / 180;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);

    if (useGrid5105) {
      const gx = Math.floor(pt.x / gridPx);
      const gy = Math.floor(pt.y / gridPx);
      const lengthFt = len / safePxPerFt;

      if (wid <= gridPx + 1) {
        // Strict single-row 5-ft cardinal line (CRB p. 214: occupies one 5-ft square side, never 10 ft wide).
        if (Math.abs(sinR) <= 1e-6) {
          const lineGy = Math.floor((sy + 1e-4) / gridPx);
          if (gy !== lineGy) return false;
          const cx = (gx + 0.5) * gridPx;
          const ex = sx + cosR * len;
          return cx >= Math.min(sx, ex) - 1e-4 && cx <= Math.max(sx, ex) + 1e-4;
        }
        if (Math.abs(cosR) <= 1e-6) {
          const lineGx = Math.floor((sx + 1e-4) / gridPx);
          if (gx !== lineGx) return false;
          const cy = (gy + 0.5) * gridPx;
          const ey = sy + sinR * len;
          return cy >= Math.min(sy, ey) - 1e-4 && cy <= Math.max(sy, ey) + 1e-4;
        }

        // Angled / diagonal 5-ft supercover line with PF1e 5-10-5 length bound.
        const cellDistFt = measureGridCellDistanceFromOriginFt(sx, sy, gx, gy, gridPx, safeGridDistFt);
        if (cellDistFt > lengthFt + 1e-6) return false;
        const tx1 = (gx * gridPx - sx) / cosR;
        const tx2 = ((gx + 1) * gridPx - sx) / cosR;
        const ty1 = (gy * gridPx - sy) / sinR;
        const ty2 = ((gy + 1) * gridPx - sy) / sinR;
        const tEnter = Math.max(0, Math.min(tx1, tx2), Math.min(ty1, ty2));
        const tExit = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2));
        return tExit > tEnter + 1e-4;
      }

      // Wider grid-based line (e.g. 10-ft wide): evaluate at cell center with 5-10-5 length cap.
      const cellDistFt = measureGridCellDistanceFromOriginFt(sx, sy, gx, gy, gridPx, safeGridDistFt);
      if (cellDistFt > lengthFt + 1e-6) return false;
      const cx = (gx + 0.5) * gridPx;
      const cy = (gy + 0.5) * gridPx;
      const dx = cx - sx;
      const dy = cy - sy;
      const along = dx * cosR + dy * sinR;
      const perp = Math.abs(-dx * sinR + dy * cosR);
      return along >= -1 && along <= len + 1 && perp <= wid / 2 - 1e-3;
    }

    const dx = pt.x - sx;
    const dy = pt.y - sy;
    const along = dx * cosR + dy * sinR;
    const perp = Math.abs(-dx * sinR + dy * cosR);
    return along >= -1 && along <= len + 1 && perp <= wid / 2 + 1;
  }

  if (shapeType === "ring") {
    const outerR = Number(shape.radius ?? 0);
    const innerR = Math.max(0, Number(shape.innerRadius ?? shape.holeRadius ?? 0));
    if (outerR <= 0) return false;
    if (useGrid5105) {
      const gx = Math.floor(pt.x / gridPx);
      const gy = Math.floor(pt.y / gridPx);
      const outerFt = outerR / safePxPerFt;
      const innerFt = innerR / safePxPerFt;
      const cellDistFt = measureGridCellDistanceFromOriginFt(sx, sy, gx, gy, gridPx, safeGridDistFt);
      return cellDistFt <= outerFt + 1e-6 && (innerFt <= 0 || cellDistFt > innerFt + 1e-6);
    }
    const dx = pt.x - sx;
    const dy = pt.y - sy;
    const d2 = dx * dx + dy * dy;
    return d2 <= outerR * outerR + 1 && d2 >= Math.max(0, innerR * innerR - 1);
  }

  if (shapeType === "emanation") {
    const r = Number(shape.radius ?? 0);
    if (r < 0) return false;
    const base = shape.base;
    if (useGrid5105) {
      const gx = Math.floor(pt.x / gridPx);
      const gy = Math.floor(pt.y / gridPx);
      const radiusFt = r / safePxPerFt;
      if (base && typeof base === "object") {
        const baseW = Number((base as { width?: number }).width ?? 0);
        const baseH = Number((base as { height?: number }).height ?? 0);
        const baseX = Number((base as { x?: number }).x ?? sx);
        const baseY = Number((base as { y?: number }).y ?? sy);
        if (baseW > 0 && baseH > 0) {
          const minGx = Math.floor((baseX + 1e-4) / gridPx);
          const minGy = Math.floor((baseY + 1e-4) / gridPx);
          const maxGx = Math.max(minGx + 1, Math.round((baseX + baseW) / gridPx));
          const maxGy = Math.max(minGy + 1, Math.round((baseY + baseH) / gridPx));
          const clampedX = Math.min(Math.max(gx, minGx), maxGx - 1);
          const clampedY = Math.min(Math.max(gy, minGy), maxGy - 1);
          return pf1GridDistanceFt(gx - clampedX, gy - clampedY, safeGridDistFt) <= radiusFt + 1e-6;
        }
        const baseR = Number((base as { radius?: number }).radius ?? 0);
        const totalFt = (baseR + r) / safePxPerFt;
        return measureGridCellDistanceFromOriginFt(baseX, baseY, gx, gy, gridPx, safeGridDistFt) <= totalFt + 1e-6;
      }
      return measureGridCellDistanceFromOriginFt(sx, sy, gx, gy, gridPx, safeGridDistFt) <= radiusFt + 1e-6;
    }

    if (base && typeof base === "object") {
      const baseW = Number((base as { width?: number }).width ?? 0);
      const baseH = Number((base as { height?: number }).height ?? 0);
      const baseX = Number((base as { x?: number }).x ?? sx);
      const baseY = Number((base as { y?: number }).y ?? sy);
      if (baseW > 0 && baseH > 0) {
        const clampedX = Math.max(baseX, Math.min(pt.x, baseX + baseW));
        const clampedY = Math.max(baseY, Math.min(pt.y, baseY + baseH));
        const dx = pt.x - clampedX;
        const dy = pt.y - clampedY;
        return dx * dx + dy * dy <= r * r + 1;
      }
      const baseR = Number((base as { radius?: number }).radius ?? 0);
      const dx = pt.x - baseX;
      const dy = pt.y - baseY;
      return dx * dx + dy * dy <= (baseR + r) * (baseR + r) + 1;
    }
    const dx = pt.x - sx;
    const dy = pt.y - sy;
    return dx * dx + dy * dy <= r * r + 1;
  }

  // Default: circle / burst
  const r = Number(shape.radius ?? 0);
  if (r <= 0) return false;
  if (useGrid5105) {
    const gx = Math.floor(pt.x / gridPx);
    const gy = Math.floor(pt.y / gridPx);
    const radiusFt = r / safePxPerFt;
    return measureGridCellDistanceFromOriginFt(sx, sy, gx, gy, gridPx, safeGridDistFt) <= radiusFt + 1e-6;
  }
  const dx = pt.x - sx;
  const dy = pt.y - sy;
  return dx * dx + dy * dy <= r * r + 1;
}

/**
 * Evaluate horizontal membership in a composed Foundry v14 Region:
 * uses `polygonTree.testPoint(pt)` when supplied by Foundry (which already encodes ordered
 * holes and restriction geometry), otherwise evaluates ordered shapes with `shape.hole === true`
 * subtractions in sequence.
 */
export function testComposedRegionHorizontal(
  shapes: readonly V14RegionShapeData[],
  pt: { x: number; y: number },
  polygonTree?: RegionPolygonTreeLike | null,
  pxPerFt = 20,
  gridSizePx?: number,
  gridDistanceFt = 5,
): boolean {
  if (polygonTree && typeof polygonTree.testPoint === "function") {
    try {
      return Boolean(polygonTree.testPoint(pt));
    } catch {
      // Fall through to ordered shape composition
    }
  }
  let inside = false;
  for (const shape of shapes) {
    if (!shape) continue;
    if (testSingleShape2D(shape, pt, pxPerFt, gridSizePx, gridDistanceFt)) {
      inside = shape.hole === true ? false : true;
    }
  }
  return inside;
}

/**
 * Grid-Intersection Seeded `(gx, gy, diagParity)` PF1e 1-2-1-2 Spread Dijkstra (Master Spec v2.5 L6).
 *
 * - When `originPx` lies on a grid intersection: seeds each of the 4 cells touching `originPx`
 *   whose segment from `originPx` to cell center is NOT blocked by a movement-occluding wall at
 *   `(costFt = 5, diagParity = 1)`.
 * - When `originPx` lies inside a cell: seeds that containing cell at `(costFt = 0, diagParity = 0)`.
 * - Expands Dijkstra over `(gx, gy, diagParity: 0 | 1)`: orthogonal `+5` (same parity),
 *   diagonal `+5` (`0 -> 1`) or `+10` (`1 -> 0`).
 * - Blocks movement walls on orthogonal edges AND diagonal corner-cutting (direct center-to-center
 *   segment OR corner-pinching orthogonal wall pair).
 * - Far-edge inclusion: cell `(gx, gy)` is inside iff `min(cost[gx, gy, 0], cost[gx, gy, 1]) <= radiusFt`.
 */
export function computeSpreadReachableCells(input: ComputeSpreadInput): Map<string, SpreadCell> {
  const result = new Map<string, SpreadCell>();
  const gridSizePx = Number(input.gridSizePx);
  const rawGridDistFt = input.gridDistanceFt === undefined ? 5 : Number(input.gridDistanceFt);
  const radiusFt = Number(input.radiusFt);
  if (
    !Number.isFinite(gridSizePx)
    || gridSizePx <= 0
    || !Number.isFinite(rawGridDistFt)
    || rawGridDistFt <= 0
    || !Number.isFinite(radiusFt)
    || radiusFt < 0
  ) {
    return result;
  }
  const gridDistanceFt = rawGridDistFt;

  const originX = Number(input.originPx.x);
  const originY = Number(input.originPx.y);
  if (!Number.isFinite(originX) || !Number.isFinite(originY)) return result;

  const isWallBlocked = (a: { x: number; y: number }, b: { x: number; y: number }): boolean => {
    if (typeof input.testWallCollision !== "function") return false;
    return Boolean(input.testWallCollision(a, b));
  };

  const cellCenter = (gx: number, gy: number): { x: number; y: number } => ({
    x: (gx + 0.5) * gridSizePx,
    y: (gy + 0.5) * gridSizePx,
  });

  const eps = Math.max(1e-3, gridSizePx * 1e-4);
  const nearestIx = Math.round(originX / gridSizePx);
  const nearestIy = Math.round(originY / gridSizePx);
  const onGridX = Math.abs(originX - nearestIx * gridSizePx) <= eps;
  const onGridY = Math.abs(originY - nearestIy * gridSizePx) <= eps;
  const isGridIntersection = onGridX && onGridY;

  interface QueueNode {
    gx: number;
    gy: number;
    parity: 0 | 1;
    costFt: number;
  }

  const dist = new Map<string, number>();
  const heap: QueueNode[] = [];

  const stateKey = (gx: number, gy: number, parity: 0 | 1): string => `${gx},${gy},${parity}`;
  const cellKey = (gx: number, gy: number): string => `${gx},${gy}`;

  const pushNode = (node: QueueNode): void => {
    if (node.costFt > radiusFt + 1e-6) return;
    const key = stateKey(node.gx, node.gy, node.parity);
    const prev = dist.get(key);
    if (prev !== undefined && prev <= node.costFt) return;
    dist.set(key, node.costFt);
    heap.push(node);
    let idx = heap.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (heap[parent]!.costFt <= heap[idx]!.costFt) break;
      const tmp = heap[parent]!;
      heap[parent] = heap[idx]!;
      heap[idx] = tmp;
      idx = parent;
    }
  };

  const popNode = (): QueueNode | undefined => {
    if (heap.length === 0) return undefined;
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let idx = 0;
      for (;;) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < heap.length && heap[left]!.costFt < heap[smallest]!.costFt) smallest = left;
        if (right < heap.length && heap[right]!.costFt < heap[smallest]!.costFt) smallest = right;
        if (smallest === idx) break;
        const tmp = heap[idx]!;
        heap[idx] = heap[smallest]!;
        heap[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  };

  if (isGridIntersection) {
    const seedCells: ReadonlyArray<readonly [number, number]> = [
      [nearestIx - 1, nearestIy - 1],
      [nearestIx, nearestIy - 1],
      [nearestIx - 1, nearestIy],
      [nearestIx, nearestIy],
    ];
    for (const [gx, gy] of seedCells) {
      const center = cellCenter(gx, gy);
      const nudgedOrigin = nudgeOriginToward({ x: originX, y: originY }, center);
      if (!isWallBlocked(nudgedOrigin, center)) {
        pushNode({ gx, gy, parity: 1, costFt: gridDistanceFt });
      }
    }
  } else {
    const gx = Math.floor(originX / gridSizePx);
    const gy = Math.floor(originY / gridSizePx);
    pushNode({ gx, gy, parity: 0, costFt: 0 });
  }

  const dirs: ReadonlyArray<readonly [number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];

  while (heap.length > 0) {
    const cur = popNode()!;
    const curBest = dist.get(stateKey(cur.gx, cur.gy, cur.parity));
    if (curBest !== undefined && cur.costFt > curBest) continue;

    const cKey = cellKey(cur.gx, cur.gy);
    const existingCell = result.get(cKey);
    if (!existingCell || cur.costFt < existingCell.costFt) {
      result.set(cKey, {
        gx: cur.gx,
        gy: cur.gy,
        costFt: cur.costFt,
        centerPx: cellCenter(cur.gx, cur.gy),
      });
    }

    const curCenter = cellCenter(cur.gx, cur.gy);
    for (const [dx, dy] of dirs) {
      const isDiag = dx !== 0 && dy !== 0;
      const stepCost = isDiag
        ? (cur.parity === 0 ? gridDistanceFt : gridDistanceFt * 2)
        : gridDistanceFt;
      const nextCost = cur.costFt + stepCost;
      if (nextCost > radiusFt + 1e-6) continue;

      const ngx = cur.gx + dx;
      const ngy = cur.gy + dy;
      const nextParity: 0 | 1 = isDiag ? (cur.parity === 0 ? 1 : 0) : cur.parity;
      const nextBest = dist.get(stateKey(ngx, ngy, nextParity));
      if (nextBest !== undefined && nextBest <= nextCost) continue;

      const nextCenter = cellCenter(ngx, ngy);
      if (!isDiag) {
        if (isWallBlocked(curCenter, nextCenter)) continue;
      } else {
        // Direct center-to-center segment OR corner-pinching orthogonal wall pair blocks diagonal step
        if (isWallBlocked(curCenter, nextCenter)) continue;
        const orthoA = cellCenter(cur.gx + dx, cur.gy);
        const orthoB = cellCenter(cur.gx, cur.gy + dy);
        const pathABlocked = isWallBlocked(curCenter, orthoA) || isWallBlocked(orthoA, nextCenter);
        const pathBBlocked = isWallBlocked(curCenter, orthoB) || isWallBlocked(orthoB, nextCenter);
        if (pathABlocked && pathBBlocked) continue;
      }

      pushNode({ gx: ngx, gy: ngy, parity: nextParity, costFt: nextCost });
    }
  }

  return result;
}

export function extractTokenSamplePoints(
  tok: ReplayTokenLike,
  gridPx: number,
): Array<{ x: number; y: number }> {
  const safeGridPx = Number.isFinite(gridPx) && gridPx > 0 ? gridPx : 100;
  const doc = tok.document ?? tok;
  const wCells = Math.max(1, Math.round(Number(doc.width ?? tok.width ?? 1) || 1));
  const hCells = Math.max(1, Math.round(Number(doc.height ?? tok.height ?? 1) || 1));

  const tokX = typeof doc.x === "number" && Number.isFinite(doc.x)
    ? doc.x
    : (typeof tok.x === "number" && Number.isFinite(tok.x) ? tok.x : null);
  const tokY = typeof doc.y === "number" && Number.isFinite(doc.y)
    ? doc.y
    : (typeof tok.y === "number" && Number.isFinite(tok.y) ? tok.y : null);

  const explicitCenter = tok.center ?? tok.object?.center;
  const validExplicitCenter = explicitCenter
    && typeof explicitCenter.x === "number" && Number.isFinite(explicitCenter.x)
    && typeof explicitCenter.y === "number" && Number.isFinite(explicitCenter.y)
    ? explicitCenter
    : null;
  const fallbackCenter = tokX !== null && tokY !== null
    ? { x: tokX + (wCells * safeGridPx) / 2, y: tokY + (hCells * safeGridPx) / 2 }
    : null;
  const center = validExplicitCenter ?? fallbackCenter;
  if (!center) return [];

  const points: Array<{ x: number; y: number }> = [{ x: center.x, y: center.y }];
  const getCells = tok.getOccupiedCells ?? tok.object?.getOccupiedCells;
  const isMultiSquare = Boolean((doc as { isLarge?: boolean }).isLarge || wCells > 1 || hCells > 1);
  if (typeof getCells === "function" && isMultiSquare) {
    const occupied = getCells.call(tok.object ?? tok, { center: true });
    for (const c of occupied) {
      if (c && typeof c.x === "number" && Number.isFinite(c.x) && typeof c.y === "number" && Number.isFinite(c.y)) {
        points.push({ x: c.x, y: c.y });
      }
    }
  } else if (isMultiSquare) {
    const originX = tokX !== null ? tokX : center.x - (wCells * safeGridPx) / 2;
    const originY = tokY !== null ? tokY : center.y - (hCells * safeGridPx) / 2;
    for (let cx = 0; cx < wCells; cx += 1) {
      for (let cy = 0; cy < hCells; cy += 1) {
        points.push({
          x: originX + (cx + 0.5) * safeGridPx,
          y: originY + (cy + 0.5) * safeGridPx,
        });
      }
    }
  }
  return points;
}

/**
 * Evaluates whether a token is contained within a persisted replay AoE region geometry,
 * honoring Foundry v14 `levels`, `elevation.{bottom,top,topInclusive}`, `restriction.enabled`,
 * composed Region polygon trees / ordered holes, spherical 3D radius & line half-width vertical
 * bands, Grid-Intersection 1-2-1-2 Spread Dijkstra, multi-square footprints, and originating-scene
 * movement-wall Line-of-Effect collision checks.
 */
export function evaluateReplayGeometryContainsToken(
  geom: ReplayRegionGeometry,
  tok: ReplayTokenLike,
  runtime: ReplayGeometryRuntimeLike,
  options?: {
    readonly originScene?: ReplaySceneLike;
    readonly precomputedSpreadCells?: ReadonlyMap<string, SpreadCell> | null;
  },
): boolean {
  const originScene = options?.originScene
    ?? (geom.sceneId ? runtime.game?.scenes?.get?.(geom.sceneId) : undefined)
    ?? runtime.canvas?.scene;

  if (geom.sceneId && originScene?.id && geom.sceneId !== originScene.id) {
    return false;
  }

  const doc = tok.document ?? tok;
  const tokLevel = doc.level ?? tok.level;
  const levelsSet = normalizeLevelsSet(geom.levels, geom.levelId, geom.restriction);
  if (levelsSet.size > 0 && tokLevel && !levelsSet.has(tokLevel)) {
    return false;
  }

  const tokElev = Number(doc.elevation ?? tok.elevation ?? 0);
  if (!isElevationWithinRegionBounds(tokElev, geom.elevation)) {
    return false;
  }

  const shapeType = String(geom.type ?? "circle").toLowerCase();
  const originElev = typeof geom.originElevationFt === "number" && Number.isFinite(geom.originElevationFt)
    ? geom.originElevationFt
    : 0;
  const distFt = typeof geom.distanceFt === "number" && Number.isFinite(geom.distanceFt) && geom.distanceFt > 0
    ? geom.distanceFt
    : null;
  const gridDistFt = Number(
    geom.gridDistanceFt
    ?? originScene?.grid?.distance
    ?? originScene?.dimensions?.distance
    ?? runtime.canvas?.grid?.distance
    ?? 5,
  ) || 5;
  const explicitGridPx = Number(
    geom.gridSizePx
    ?? originScene?.grid?.size
    ?? originScene?.dimensions?.size
    ?? runtime.canvas?.grid?.size,
  );
  const explicitPxPerFt = typeof geom.pxPerFt === "number" && Number.isFinite(geom.pxPerFt) && geom.pxPerFt > 0
    ? geom.pxPerFt
    : (typeof geom.radius === "number" && geom.radius > 0 && distFt
        ? geom.radius / distFt
        : Number(originScene?.dimensions?.distancePixels ?? runtime.canvas?.dimensions?.distancePixels));
  const gridPx = Number.isFinite(explicitGridPx) && explicitGridPx > 0
    ? explicitGridPx
    : (Number.isFinite(explicitPxPerFt) && explicitPxPerFt > 0 ? gridDistFt * explicitPxPerFt : gridDistFt * 20);
  const pxPerFt = Number.isFinite(explicitPxPerFt) && explicitPxPerFt > 0
    ? explicitPxPerFt
    : (gridPx / gridDistFt);
  const dzPx = (tokElev - originElev) * pxPerFt;

  if (distFt !== null && Math.abs(tokElev - originElev) > distFt) {
    return false;
  }

  // Horizontal line vertical half-width band check (when no explicit finite elevation top/bottom bounds override it)
  const hasExplicitLineElevBounds =
    (typeof geom.elevation?.bottom === "number" && Number.isFinite(geom.elevation.bottom))
    || (typeof geom.elevation?.top === "number" && Number.isFinite(geom.elevation.top));
  if ((shapeType === "line" || shapeType === "ray") && !hasExplicitLineElevBounds) {
    const lineWidthPx = Math.max(1, Number(geom.width ?? gridDistFt * pxPerFt));
    const halfWidthFt = (lineWidthPx / pxPerFt) / 2;
    if (Math.abs(tokElev - originElev) > Math.max(halfWidthFt, gridDistFt / 2) + 1e-6) {
      return false;
    }
  }

  const points = extractTokenSamplePoints(tok, gridPx);
  if (points.length === 0) return false;

  const wallTester = buildMoveWallCollisionTester(originScene, runtime);

  // Spread AoE: Grid-Intersection Seeded (gx, gy, diagParity) 1-2-1-2 Dijkstra is the SOLE horizontal test!
  if (geom.isSpread === true) {
    const radiusFt = distFt
      ?? (typeof geom.radius === "number" && geom.radius > 0 ? geom.radius / pxPerFt : 0);
    if (radiusFt <= 0) return false;
    const spreadOrigin = geom.originPx ?? { x: geom.x, y: geom.y };
    const reachable = options?.precomputedSpreadCells
      ?? computeSpreadReachableCells({
        originPx: spreadOrigin,
        radiusFt,
        gridSizePx: gridPx,
        gridDistanceFt: gridDistFt,
        ...(wallTester ? { testWallCollision: wallTester } : {}),
      });
    return points.some((pt) => {
      const gx = Math.floor(pt.x / gridPx);
      const gy = Math.floor(pt.y / gridPx);
      const cell = reachable.get(`${gx},${gy}`);
      if (!cell) return false;
      // 3D vertical elevation check: cell path cost + vertical delta within spread radius
      if (Math.abs(tokElev - originElev) > 0) {
        const horizPx = cell.costFt * pxPerFt;
        const maxPx = radiusFt * pxPerFt;
        return horizPx * horizPx + dzPx * dzPx <= maxPx * maxPx + 1;
      }
      return true;
    });
  }

  const shapes: readonly V14RegionShapeData[] = Array.isArray(geom.shapes) && geom.shapes.length > 0
    ? geom.shapes
    : [geom];

  const loeOrigin =
    (shapeType === "line" || shapeType === "ray" || shapeType === "rectangle" || shapeType === "rect") && geom.originPx
      ? geom.originPx
      : (shapeType === "rectangle" || shapeType === "rect"
          ? { x: geom.x + (geom.width ?? 0) / 2, y: geom.y + (geom.height ?? 0) / 2 }
          : { x: geom.x, y: geom.y });

  const hasClearLoE = (pt: { x: number; y: number }): boolean => {
    if (!wallTester) return true;
    const dx = pt.x - loeOrigin.x;
    const dy = pt.y - loeOrigin.y;
    if (dx * dx + dy * dy < 1e-4) return true;
    const nudgedOrigin = nudgeOriginToward(loeOrigin, pt);
    return !wallTester(nudgedOrigin, pt);
  };

  const sphericalTypes = new Set(["circle", "burst", "emanation", "ring"]);
  const primaryRadiusPx = Number(geom.radius ?? shapes[0]?.radius ?? 0);
  const checkSpherical3D = sphericalTypes.has(shapeType) && primaryRadiusPx > 0 && Math.abs(dzPx) > 1e-4;
  const checkCone3D = shapeType === "cone" && primaryRadiusPx > 0 && Math.abs(dzPx) > 1e-4;
  const coneHalfTan = checkCone3D
    ? Math.tan(((Math.max(1, Number(geom.angle ?? shapes[0]?.angle ?? 90)) / 2) * Math.PI) / 180)
    : 0;

  return points.some((pt) => {
    if (!testComposedRegionHorizontal(shapes, pt, geom.polygonTree, pxPerFt, gridPx, gridDistFt)) {
      return false;
    }
    if (checkSpherical3D) {
      let dx = pt.x - geom.x;
      let dy = pt.y - geom.y;
      const emanBase = shapeType === "emanation" ? (geom.base ?? shapes[0]?.base) : null;
      if (emanBase && typeof emanBase === "object") {
        const baseW = Number((emanBase as { width?: number }).width ?? 0);
        const baseH = Number((emanBase as { height?: number }).height ?? 0);
        if (baseW > 0 && baseH > 0) {
          const baseX = Number((emanBase as { x?: number }).x ?? geom.x);
          const baseY = Number((emanBase as { y?: number }).y ?? geom.y);
          dx = pt.x - Math.max(baseX, Math.min(pt.x, baseX + baseW));
          dy = pt.y - Math.max(baseY, Math.min(pt.y, baseY + baseH));
        }
      }
      if (dx * dx + dy * dy + dzPx * dzPx > primaryRadiusPx * primaryRadiusPx + 1) {
        return false;
      }
    }
    if (checkCone3D) {
      const dx = pt.x - geom.x;
      const dy = pt.y - geom.y;
      const horizDist = Math.hypot(dx, dy);
      if (dx * dx + dy * dy + dzPx * dzPx > primaryRadiusPx * primaryRadiusPx + 1) {
        return false;
      }
      if (Math.abs(dzPx) > horizDist * coneHalfTan + 1e-4) {
        return false;
      }
    }
    return hasClearLoE(pt);
  });
}

/**
 * Evaluate all tokens on a specific `originScene` (NEVER `canvas.scene` unless explicitly passed)
 * against a `ReplayRegionGeometry`, returning an explicit array (preserving empty `[]`).
 */
export function evaluateTokensOnSceneForGeometry(
  originScene: ReplaySceneLike,
  geom: ReplayRegionGeometry,
  runtime: ReplayGeometryRuntimeLike,
  options?: { readonly excludeHiddenForPlayers?: boolean; readonly isGM?: boolean },
): ReplayTokenLike[] {
  const tokensCol = originScene.tokens;
  let rawTokens: readonly ReplayTokenLike[] = [];
  if (Array.isArray(tokensCol)) {
    rawTokens = tokensCol;
  } else if (tokensCol && typeof tokensCol === "object") {
    const colObj = tokensCol as { readonly contents?: readonly ReplayTokenLike[]; [Symbol.iterator]?: () => Iterator<ReplayTokenLike> };
    if (Array.isArray(colObj.contents)) rawTokens = colObj.contents;
    else if (typeof colObj[Symbol.iterator] === "function") rawTokens = Array.from(colObj as Iterable<ReplayTokenLike>);
  }

  const excludeHidden = Boolean(options?.excludeHiddenForPlayers) && !options?.isGM;
  const secretDisp = (globalThis as { CONST?: { TOKEN_DISPOSITIONS?: { SECRET?: number } } }).CONST?.TOKEN_DISPOSITIONS?.SECRET ?? -2;

  let precomputedSpread: Map<string, SpreadCell> | null = null;
  if (geom.isSpread === true) {
    const gridDistFt = Number(geom.gridDistanceFt ?? originScene.grid?.distance ?? originScene.dimensions?.distance ?? 5) || 5;
    const explicitGridPx = Number(geom.gridSizePx ?? originScene.grid?.size ?? originScene.dimensions?.size);
    const explicitPxPerFt = Number(geom.pxPerFt ?? originScene.dimensions?.distancePixels);
    const gridPx = Number.isFinite(explicitGridPx) && explicitGridPx > 0
      ? explicitGridPx
      : (Number.isFinite(explicitPxPerFt) && explicitPxPerFt > 0 ? gridDistFt * explicitPxPerFt : gridDistFt * 20);
    const pxPerFt = Number.isFinite(explicitPxPerFt) && explicitPxPerFt > 0
      ? explicitPxPerFt
      : (gridPx / gridDistFt);
    const radiusFt = Number(geom.distanceFt ?? (geom.radius ? geom.radius / pxPerFt : 0));
    const wallTester = buildMoveWallCollisionTester(originScene, runtime);
    if (radiusFt > 0) {
      precomputedSpread = computeSpreadReachableCells({
        originPx: geom.originPx ?? { x: geom.x, y: geom.y },
        radiusFt,
        gridSizePx: gridPx,
        gridDistanceFt: gridDistFt,
        ...(wallTester ? { testWallCollision: wallTester } : {}),
      });
    }
  }

  const matched: ReplayTokenLike[] = [];
  for (const tok of rawTokens) {
    if (!tok) continue;
    const doc = tok.document ?? tok;
    const isHidden = (doc.hidden ?? tok.hidden) === true;
    const disposition = doc.disposition ?? tok.disposition;
    if (excludeHidden && (isHidden || disposition === secretDisp)) {
      continue;
    }
    if (evaluateReplayGeometryContainsToken(geom, tok, runtime, { originScene, precomputedSpreadCells: precomputedSpread })) {
      matched.push(tok);
    }
  }
  return matched;
}
