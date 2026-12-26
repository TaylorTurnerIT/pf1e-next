/**
 * Property-based `fast-check` fuzzing suite for PF1e-Next AoE Geometry,
 * Composed Foundry v14 Region shapes, Hole subtractions, Grid-Intersection
 * 1-2-1-2 Spread Dijkstra, 3D elevation / v14 level isolation, multi-square
 * token sampling, and non-GM hidden/SECRET privacy.
 *
 * Targets:
 * - `module/combat-next/aoe-geometry.ts`
 * - `module/documents/region.mjs` (`RegionDocumentPF.prototype.getTokensWithin`)
 *
 * Deterministic seed by default (`FUZZ_SEED=20261225`, `FUZZ_RUNS=250`).
 * Override via environment variables for extended fuzz runs:
 *   FUZZ_SEED=42 FUZZ_RUNS=1000 npx vitest run tests/combat-next/aoe-geometry.fuzz.test.ts
 *
 * Provenance: original_book_verified: false.
 */

import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  NEG_INF_WIRE_SENTINEL,
  POS_INF_WIRE_SENTINEL,
  buildMoveWallCollisionTester,
  computeSpreadReachableCells,
  decodeRegionGeometryFromWire,
  evaluateReplayGeometryContainsToken,
  evaluateTokensOnSceneForGeometry,
  extractTokenSamplePoints,
  isElevationWithinRegionBounds,
  serializeRegionGeometryForWire,
  testComposedRegionHorizontal,
  testSingleShape2D,
  type RegionElevationBounds,
  type ReplayGeometryRuntimeLike,
  type ReplayRegionGeometry,
  type ReplaySceneLike,
  type ReplayTokenLike,
  type V14RegionShapeData,
} from "../../module/combat-next/aoe-geometry";

const BASE_SEED = Number(process.env.FUZZ_SEED) || 20261225;
const NUM_RUNS = Math.max(50, Number(process.env.FUZZ_RUNS) || 250);

interface RegionDocumentPFLike {
  prototype: {
    getTokensWithin: (
      this: Record<string, unknown>,
      options?: Record<string, unknown>,
    ) => Set<ReplayTokenLike>;
  };
}

let RegionDocumentPF: RegionDocumentPFLike;
const savedGlobals: Record<string, unknown> = {};

function installMinimalRegionFoundryStub(): void {
  const g = globalThis as Record<string, unknown>;
  for (const key of ["foundry", "canvas", "game", "CONFIG", "CONST"] as const) {
    savedGlobals[key] = g[key];
  }
  class StubRegionDocument {}
  g.foundry = {
    documents: {
      RegionDocument: StubRegionDocument,
    },
  };
  g.CONST = {
    TOKEN_DISPOSITIONS: {
      SECRET: -2,
      HOSTILE: -1,
      NEUTRAL: 0,
      FRIENDLY: 1,
    },
  };
}

function restoreGlobals(): void {
  const g = globalThis as Record<string, unknown>;
  for (const [key, val] of Object.entries(savedGlobals)) {
    if (val === undefined) delete g[key];
    else g[key] = val;
  }
}

function pf1Exact5105Ft(dxCells: number, dyCells: number, gridDistFt: number): number {
  const adx = Math.abs(dxCells);
  const ady = Math.abs(dyCells);
  return (Math.max(adx, ady) + Math.floor(Math.min(adx, ady) / 2)) * gridDistFt;
}

function tokenIdOf(tok: ReplayTokenLike): string {
  return String(tok.id ?? tok.document?.id ?? "");
}

function idSet(tokens: Iterable<ReplayTokenLike>): Set<string> {
  const out = new Set<string>();
  for (const t of tokens) out.add(tokenIdOf(t));
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Shared fast-check Arbitraries                                             */
/* -------------------------------------------------------------------------- */

const gridSizeArb = fc.constantFrom(50, 70, 100, 140);
const gridDistArb = fc.constantFrom(5, 10);

const coordArb = fc.integer({ min: -400, max: 800 });
const positiveRadiusArb = fc.integer({ min: 50, max: 400 });

const v14ShapeArb: fc.Arbitrary<V14RegionShapeData> = fc.oneof(
  // Circle / burst
  fc.record({
    type: fc.constant("circle"),
    x: coordArb,
    y: coordArb,
    radius: positiveRadiusArb,
    gridBased: fc.boolean(),
    hole: fc.boolean(),
  }),
  // Ellipse
  fc.record({
    type: fc.constant("ellipse"),
    x: coordArb,
    y: coordArb,
    radiusX: positiveRadiusArb,
    radiusY: positiveRadiusArb,
    rotation: fc.integer({ min: -180, max: 180 }),
    hole: fc.boolean(),
  }),
  // Rectangle (with anchor + rotation)
  fc.record({
    type: fc.constantFrom("rectangle", "rect"),
    x: coordArb,
    y: coordArb,
    width: fc.integer({ min: 50, max: 400 }),
    height: fc.integer({ min: 50, max: 400 }),
    anchorX: fc.constantFrom(0, 0.5, 1),
    anchorY: fc.constantFrom(0, 0.5, 1),
    rotation: fc.constantFrom(0, 30, 45, 90, 135, 180),
    hole: fc.boolean(),
  }),
  // Cone
  fc.record({
    type: fc.constant("cone"),
    x: coordArb,
    y: coordArb,
    radius: positiveRadiusArb,
    angle: fc.constantFrom(45, 60, 90, 120),
    rotation: fc.integer({ min: -180, max: 180 }),
    gridBased: fc.boolean(),
    hole: fc.boolean(),
  }),
  // Line / Ray
  fc.record({
    type: fc.constantFrom("line", "ray"),
    x: coordArb,
    y: coordArb,
    length: fc.integer({ min: 100, max: 500 }),
    width: fc.constantFrom(50, 100, 200),
    rotation: fc.constantFrom(0, 45, 90, 135, 180, -90, 30),
    gridBased: fc.boolean(),
    hole: fc.boolean(),
  }),
  // Ring
  fc.record({
    type: fc.constant("ring"),
    x: coordArb,
    y: coordArb,
    radius: fc.integer({ min: 150, max: 400 }),
    innerRadius: fc.integer({ min: 0, max: 150 }),
    gridBased: fc.boolean(),
    hole: fc.boolean(),
  }),
  // Emanation (point or rectangular base)
  fc.record({
    type: fc.constant("emanation"),
    x: coordArb,
    y: coordArb,
    radius: fc.integer({ min: 50, max: 300 }),
    base: fc.option(
      fc.record({
        x: coordArb,
        y: coordArb,
        width: fc.constantFrom(100, 200, 300),
        height: fc.constantFrom(100, 200, 300),
      }),
      { nil: null },
    ),
    gridBased: fc.boolean(),
    hole: fc.boolean(),
  }),
  // Polygon (triangle / quad / L-shape)
  fc.record({
    type: fc.constant("polygon"),
    x: fc.constant(0),
    y: fc.constant(0),
    points: fc.tuple(coordArb, coordArb, fc.integer({ min: 80, max: 350 }), fc.integer({ min: 80, max: 350 })).map(
      ([px, py, w, h]) => [
        px, py,
        px + w, py,
        px + w, py + Math.floor(h / 2),
        px + Math.floor(w / 2), py + Math.floor(h / 2),
        px + Math.floor(w / 2), py + h,
        px, py + h,
      ],
    ),
    hole: fc.boolean(),
  }),
);

const holeShapeArb: fc.Arbitrary<V14RegionShapeData> = v14ShapeArb.map((s) => ({ ...s, hole: true }));

const pointArb = fc.record({
  x: fc.integer({ min: -500, max: 900 }),
  y: fc.integer({ min: -500, max: 900 }),
});

beforeAll(async () => {
  installMinimalRegionFoundryStub();
  // @ts-expect-error -- PF1 Foundry document .mjs module loaded under Node stub
  const mod = await import("../../module/documents/region.mjs");
  RegionDocumentPF = mod.RegionDocumentPF as RegionDocumentPFLike;
});

afterAll(() => {
  restoreGlobals();
});

/* -------------------------------------------------------------------------- */
/*  Invariant 1: Hole Monotonicity                                            */
/* -------------------------------------------------------------------------- */

describe("Invariant 1 — Hole Monotonicity (Composed Region Shapes & Subtractions)", () => {
  it("appending any hole:true shape to testComposedRegionHorizontal never adds a point and satisfies exact boolean subtraction", () => {
    fc.assert(
      fc.property(
        fc.array(v14ShapeArb, { minLength: 0, maxLength: 6 }),
        holeShapeArb,
        pointArb,
        gridSizeArb,
        gridDistArb,
        (shapes, holeShape, pt, gridPx, gridDistFt) => {
          const pxPerFt = gridPx / gridDistFt;
          const before = testComposedRegionHorizontal(shapes, pt, null, pxPerFt, gridPx, gridDistFt);
          const after = testComposedRegionHorizontal([...shapes, holeShape], pt, null, pxPerFt, gridPx, gridDistFt);
          const inHole = testSingleShape2D(holeShape, pt, pxPerFt, gridPx, gridDistFt);

          // Monotonicity: a hole can never flip false -> true
          if (!before) {
            expect(after).toBe(false);
          }
          // Exact subtraction semantics
          expect(after).toBe(before && !inHole);

          // Idempotence: appending the same hole twice yields identical membership
          const afterTwice = testComposedRegionHorizontal(
            [...shapes, holeShape, holeShape],
            pt,
            null,
            pxPerFt,
            gridPx,
            gridDistFt,
          );
          expect(afterTwice).toBe(after);
        },
      ),
      { seed: BASE_SEED + 101, numRuns: NUM_RUNS * 2 },
    );
  });

  it("pure-hole composed regions never capture any point", () => {
    fc.assert(
      fc.property(
        fc.array(holeShapeArb, { minLength: 1, maxLength: 5 }),
        pointArb,
        gridSizeArb,
        gridDistArb,
        (holes, pt, gridPx, gridDistFt) => {
          const pxPerFt = gridPx / gridDistFt;
          expect(testComposedRegionHorizontal(holes, pt, null, pxPerFt, gridPx, gridDistFt)).toBe(false);
        },
      ),
      { seed: BASE_SEED + 102, numRuns: NUM_RUNS },
    );
  });

  it("appending any hole:true shape to RegionDocumentPF#getTokensWithin only keeps or shrinks the captured token set (including headless originScene without global canvas)", () => {
    const tokenSpecArb = fc.record({
      gx: fc.integer({ min: -3, max: 6 }),
      gy: fc.integer({ min: -3, max: 6 }),
      sizeCells: fc.constantFrom(1, 2, 3),
      elevation: fc.constantFrom(-10, 0, 5, 10, 20),
    });

    fc.assert(
      fc.property(
        fc.array(v14ShapeArb, { minLength: 0, maxLength: 4 }),
        holeShapeArb,
        fc.array(tokenSpecArb, { minLength: 1, maxLength: 10 }),
        gridSizeArb,
        gridDistArb,
        fc.boolean(),
        fc.boolean(),
        (shapes, holeShape, tokenSpecs, gridPx, gridDistFt, checkLoE, useGlobalCanvas) => {
          const tokens: ReplayTokenLike[] = tokenSpecs.map((spec, idx) => ({
            id: `tok-${idx}`,
            document: {
              id: `tok-${idx}`,
              x: spec.gx * gridPx,
              y: spec.gy * gridPx,
              width: spec.sizeCells,
              height: spec.sizeCells,
              elevation: spec.elevation,
              hidden: false,
              disposition: -1,
            },
          }));

          const scene: ReplaySceneLike = {
            id: "scene-hole-fuzz",
            grid: { size: gridPx, distance: gridDistFt },
            tokens: { contents: tokens },
            walls: [{ c: [2 * gridPx, -2 * gridPx, 2 * gridPx, 3 * gridPx], move: 20, door: 0, ds: 0 }],
          };

          const g = globalThis as Record<string, unknown>;
          const prevCanvas = g.canvas;
          if (useGlobalCanvas) {
            g.canvas = {
              scene,
              grid: scene.grid,
              dimensions: { distancePixels: gridPx / gridDistFt, size: gridPx, distance: gridDistFt },
              tokens: { placeables: tokens },
              walls: { placeables: [] },
            };
          } else {
            delete g.canvas;
          }

          try {
            const regionBefore = {
              parent: scene,
              levels: new Set<string>(),
              elevation: { bottom: -Infinity, top: Infinity },
              shapes,
            };
            const regionAfter = {
              parent: scene,
              levels: new Set<string>(),
              elevation: { bottom: -Infinity, top: Infinity },
              shapes: [...shapes, holeShape],
            };

            const opts = {
              originScene: scene,
              checkElevation: true,
              checkLoE,
              isSpread: false,
              originElevationFt: 0,
              radiusFt: 25,
            };

            const beforeIds = idSet(RegionDocumentPF.prototype.getTokensWithin.call(regionBefore, opts));
            const afterIds = idSet(RegionDocumentPF.prototype.getTokensWithin.call(regionAfter, opts));

            // Every token captured after appending the hole MUST have been captured before
            for (const id of afterIds) {
              expect(beforeIds.has(id)).toBe(true);
            }

            // Replay geometry evaluator must also preserve hole monotonicity on the same scene
            const firstPositive = shapes.find((s) => s && s.hole !== true) ?? shapes[0];
            if (firstPositive) {
              const baseGeom: ReplayRegionGeometry = {
                type: firstPositive.type ?? "circle",
                x: Number(firstPositive.x ?? 0),
                y: Number(firstPositive.y ?? 0),
                radius: firstPositive.radius,
                width: firstPositive.width,
                height: firstPositive.height,
                length: firstPositive.length,
                angle: firstPositive.angle,
                rotation: firstPositive.rotation,
                shapes,
                pxPerFt: gridPx / gridDistFt,
                gridSizePx: gridPx,
                gridDistanceFt: gridDistFt,
                originElevationFt: 0,
                distanceFt: 25,
                sceneId: scene.id,
              };
              const holedGeom: ReplayRegionGeometry = {
                ...baseGeom,
                shapes: [...shapes, holeShape],
              };
              const replayBefore = idSet(evaluateTokensOnSceneForGeometry(scene, baseGeom, {}));
              const replayAfter = idSet(evaluateTokensOnSceneForGeometry(scene, holedGeom, {}));
              for (const id of replayAfter) {
                expect(replayBefore.has(id)).toBe(true);
              }
            }
          } finally {
            if (prevCanvas === undefined) delete g.canvas;
            else g.canvas = prevCanvas;
          }
        },
      ),
      { seed: BASE_SEED + 103, numRuns: NUM_RUNS },
    );
  });

  it("an enclosing hole:true rectangle covering a token's entire footprint always excludes that token", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 4 }),
        fc.integer({ min: 0, max: 4 }),
        fc.constantFrom(1, 2, 3),
        gridSizeArb,
        gridDistArb,
        (gx, gy, sizeCells, gridPx, gridDistFt) => {
          const tok: ReplayTokenLike = {
            id: "target",
            document: {
              id: "target",
              x: gx * gridPx,
              y: gy * gridPx,
              width: sizeCells,
              height: sizeCells,
              elevation: 0,
            },
          };
          const scene: ReplaySceneLike = {
            id: "scene-enclosing-hole",
            grid: { size: gridPx, distance: gridDistFt },
            tokens: { contents: [tok] },
          };
          const outerShape: V14RegionShapeData = {
            type: "rectangle",
            x: -2 * gridPx,
            y: -2 * gridPx,
            width: 12 * gridPx,
            height: 12 * gridPx,
          };
          const enclosingHole: V14RegionShapeData = {
            type: "rectangle",
            x: gx * gridPx - 2,
            y: gy * gridPx - 2,
            width: sizeCells * gridPx + 4,
            height: sizeCells * gridPx + 4,
            hole: true,
          };

          const g = globalThis as Record<string, unknown>;
          const prevCanvas = g.canvas;
          g.canvas = undefined;
          try {
            const before = RegionDocumentPF.prototype.getTokensWithin.call(
              { parent: scene, levels: new Set(), shapes: [outerShape] },
              { originScene: scene, checkLoE: false, checkElevation: false },
            );
            const after = RegionDocumentPF.prototype.getTokensWithin.call(
              { parent: scene, levels: new Set(), shapes: [outerShape, enclosingHole] },
              { originScene: scene, checkLoE: false, checkElevation: false },
            );
            expect(idSet(before).has("target")).toBe(true);
            expect(idSet(after).has("target")).toBe(false);
          } finally {
            if (prevCanvas === undefined) delete g.canvas;
            else g.canvas = prevCanvas;
          }
        },
      ),
      { seed: BASE_SEED + 104, numRuns: 100 },
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  Invariant 2: Spread Dijkstra Soundness (1-2-1-2)                          */
/* -------------------------------------------------------------------------- */

describe("Invariant 2 — Grid-Intersection 1-2-1-2 Spread Dijkstra Soundness", () => {
  it("open-grid spread distances are non-negative, bounded by radiusFt, 8-way symmetric, and match exact PF1e 1-2-1-2 math", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -5, max: 5 }),
        fc.integer({ min: -5, max: 5 }),
        fc.boolean(),
        fc.integer({ min: 0, max: 8 }),
        gridSizeArb,
        gridDistArb,
        (ix, iy, onIntersection, radiusSteps, gridPx, gridDistFt) => {
          const radiusFt = radiusSteps * gridDistFt;
          const originPx = onIntersection
            ? { x: ix * gridPx, y: iy * gridPx }
            : { x: (ix + 0.5) * gridPx, y: (iy + 0.5) * gridPx };

          const reachable = computeSpreadReachableCells({
            originPx,
            radiusFt,
            gridSizePx: gridPx,
            gridDistanceFt: gridDistFt,
          });

          for (const [key, cell] of reachable.entries()) {
            expect(key).toBe(`${cell.gx},${cell.gy}`);
            expect(cell.costFt).toBeGreaterThanOrEqual(0);
            expect(cell.costFt).toBeLessThanOrEqual(radiusFt + 1e-6);
            expect(cell.centerPx.x).toBeCloseTo((cell.gx + 0.5) * gridPx, 6);
            expect(cell.centerPx.y).toBeCloseTo((cell.gy + 0.5) * gridPx, 6);

            if (onIntersection) {
              const farDx = Math.max(Math.abs(cell.gx - ix), Math.abs(cell.gx + 1 - ix));
              const farDy = Math.max(Math.abs(cell.gy - iy), Math.abs(cell.gy + 1 - iy));
              const expectedFt = pf1Exact5105Ft(farDx, farDy, gridDistFt);
              expect(cell.costFt).toBe(expectedFt);

              // D4 quadrant + transpose symmetry around intersection (ix, iy)
              const relX = cell.gx >= ix ? cell.gx - ix : ix - 1 - cell.gx;
              const relY = cell.gy >= iy ? cell.gy - iy : iy - 1 - cell.gy;
              const symmetricCoords: ReadonlyArray<readonly [number, number]> = [
                [ix + relX, iy + relY],
                [ix - 1 - relX, iy + relY],
                [ix + relX, iy - 1 - relY],
                [ix - 1 - relX, iy - 1 - relY],
                [ix + relY, iy + relX],
                [ix - 1 - relY, iy + relX],
                [ix + relY, iy - 1 - relX],
                [ix - 1 - relY, iy - 1 - relX],
              ];
              for (const [sx, sy] of symmetricCoords) {
                const sym = reachable.get(`${sx},${sy}`);
                expect(sym).toBeDefined();
                expect(sym!.costFt).toBe(cell.costFt);
              }
            } else {
              const dx = cell.gx - ix;
              const dy = cell.gy - iy;
              const expectedFt = pf1Exact5105Ft(dx, dy, gridDistFt);
              expect(cell.costFt).toBe(expectedFt);

              // 8-way dihedral symmetry around interior cell (ix, iy)
              const adx = Math.abs(dx);
              const ady = Math.abs(dy);
              const symmetricCoords: ReadonlyArray<readonly [number, number]> = [
                [ix + adx, iy + ady],
                [ix - adx, iy + ady],
                [ix + adx, iy - ady],
                [ix - adx, iy - ady],
                [ix + ady, iy + adx],
                [ix - ady, iy + adx],
                [ix + ady, iy - adx],
                [ix - ady, iy - adx],
              ];
              for (const [sx, sy] of symmetricCoords) {
                const sym = reachable.get(`${sx},${sy}`);
                expect(sym).toBeDefined();
                expect(sym!.costFt).toBe(cell.costFt);
              }
            }
          }

          // Completeness check: on an open grid, every cell with exact PF1e distance <= radiusFt MUST be present
          const maxSpan = Math.ceil(radiusFt / gridDistFt) + 1;
          for (let gx = ix - maxSpan; gx <= ix + maxSpan; gx += 1) {
            for (let gy = iy - maxSpan; gy <= iy + maxSpan; gy += 1) {
              const expectedFt = onIntersection
                ? pf1Exact5105Ft(
                    Math.max(Math.abs(gx - ix), Math.abs(gx + 1 - ix)),
                    Math.max(Math.abs(gy - iy), Math.abs(gy + 1 - iy)),
                    gridDistFt,
                  )
                : pf1Exact5105Ft(gx - ix, gy - iy, gridDistFt);
              const cell = reachable.get(`${gx},${gy}`);
              if (expectedFt <= radiusFt) {
                expect(cell).toBeDefined();
                expect(cell!.costFt).toBe(expectedFt);
              } else {
                expect(cell).toBeUndefined();
              }
            }
          }
        },
      ),
      { seed: BASE_SEED + 201, numRuns: NUM_RUNS },
    );
  });

  it("open-grid cell-to-cell spread distance is strictly symmetric: d(A -> B) === d(B -> A)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -4, max: 4 }),
        fc.integer({ min: -4, max: 4 }),
        fc.integer({ min: -4, max: 4 }),
        fc.integer({ min: -4, max: 4 }),
        gridSizeArb,
        gridDistArb,
        (ax, ay, bx, by, gridPx, gridDistFt) => {
          const exact = pf1Exact5105Ft(bx - ax, by - ay, gridDistFt);
          const radiusFt = exact + gridDistFt;
          const fromA = computeSpreadReachableCells({
            originPx: { x: (ax + 0.5) * gridPx, y: (ay + 0.5) * gridPx },
            radiusFt,
            gridSizePx: gridPx,
            gridDistanceFt: gridDistFt,
          });
          const fromB = computeSpreadReachableCells({
            originPx: { x: (bx + 0.5) * gridPx, y: (by + 0.5) * gridPx },
            radiusFt,
            gridSizePx: gridPx,
            gridDistanceFt: gridDistFt,
          });
          const ab = fromA.get(`${bx},${by}`);
          const ba = fromB.get(`${ax},${ay}`);
          expect(ab).toBeDefined();
          expect(ba).toBeDefined();
          expect(ab!.costFt).toBe(ba!.costFt);
          expect(ab!.costFt).toBe(exact);
        },
      ),
      { seed: BASE_SEED + 202, numRuns: NUM_RUNS },
    );
  });

  it("spread never crosses closed movement-occluding walls, ignores open doors & move:0 walls, and isolates off-canvas scenes from canvas.walls", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("vertical", "horizontal"),
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 2, max: 6 }),
        gridSizeArb,
        gridDistArb,
        fc.constantFrom("solid-wall", "closed-door", "locked-door"),
        fc.boolean(),
        (orientation, offsetCells, radiusSteps, gridPx, gridDistFt, wallKind, onIntersection) => {
          const radiusFt = radiusSteps * gridDistFt;
          const wallCoord = offsetCells * gridPx;
          const span = (radiusSteps + 6) * gridPx;

          const wallDoc =
            wallKind === "solid-wall"
              ? { move: 20, door: 0, ds: 0 }
              : wallKind === "closed-door"
                ? { move: 20, door: 1, ds: 0 }
                : { move: 20, door: 1, ds: 2 };

          const c =
            orientation === "vertical"
              ? [wallCoord, -span, wallCoord, span]
              : [-span, wallCoord, span, wallCoord];

          // Origin strictly on the negative side of the wall (at least 1 cell away when intersection)
          const originPx =
            orientation === "vertical"
              ? onIntersection
                ? { x: (offsetCells - 1) * gridPx, y: 0 }
                : { x: (offsetCells - 0.5) * gridPx, y: 0.5 * gridPx }
              : onIntersection
                ? { x: 0, y: (offsetCells - 1) * gridPx }
                : { x: 0.5 * gridPx, y: (offsetCells - 0.5) * gridPx };

          const originScene: ReplaySceneLike = {
            id: "origin-scene",
            grid: { size: gridPx, distance: gridDistFt },
            walls: [{ c, ...wallDoc }],
          };
          // Poison canvas with an unrelated scene & fake move backend that always returns false -> must NOT be used!
          const runtime: ReplayGeometryRuntimeLike = {
            canvas: {
              scene: { id: "different-canvas-scene" },
              walls: { placeables: [{ id: "fake-canvas-wall" }] },
            },
            CONFIG: {
              Canvas: {
                polygonBackends: {
                  move: { testCollision: () => false },
                },
              },
            },
          };

          const wallTester = buildMoveWallCollisionTester(originScene, runtime);
          expect(wallTester).not.toBeNull();

          const reachable = computeSpreadReachableCells({
            originPx,
            radiusFt,
            gridSizePx: gridPx,
            gridDistanceFt: gridDistFt,
            testWallCollision: wallTester!,
          });

          // ZERO cells on the far side of the closed wall may be reached
          for (const cell of reachable.values()) {
            if (orientation === "vertical") {
              expect(cell.gx).toBeLessThan(offsetCells);
            } else {
              expect(cell.gy).toBeLessThan(offsetCells);
            }
          }

          // Positive control: adding walls monotonically shrinks or raises cost vs open grid
          const open = computeSpreadReachableCells({
            originPx,
            radiusFt,
            gridSizePx: gridPx,
            gridDistanceFt: gridDistFt,
          });
          for (const [key, cell] of reachable.entries()) {
            const openCell = open.get(key);
            expect(openCell).toBeDefined();
            expect(cell.costFt).toBeGreaterThanOrEqual(openCell!.costFt);
          }

          // Non-blocking walls (move === 0) and open doors (door > 0, ds === 1) must NOT block spread
          const passableScene: ReplaySceneLike = {
            id: "passable-scene",
            grid: { size: gridPx, distance: gridDistFt },
            walls: [
              { c, move: 0, door: 0, ds: 0 },
              { c, move: 20, door: 1, ds: 1 },
              { c, move: 20, door: 2, ds: 1 },
            ],
          };
          const passableTester = buildMoveWallCollisionTester(passableScene, runtime);
          expect(passableTester).toBeNull();
        },
      ),
      { seed: BASE_SEED + 203, numRuns: NUM_RUNS },
    );
  });

  it("spread reaches around partial wall corners within radiusFt while direct LoE is blocked", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 2 }),
        gridSizeArb,
        gridDistArb,
        (detourRows, gridPx, gridDistFt) => {
          // Vertical wall at x = 2 * gridPx spanning y = [-4*gridPx .. detourRows * gridPx].
          // Origin is inside cell (1, 0), target is directly behind wall at cell (2, 0).
          // Detour around south endpoint goes: (1,0) -> ... -> (1, detourRows) -> (2, detourRows) -> ... -> (2, 0)
          // Total orthogonal path steps = 2 * detourRows + 1.
          const detourSteps = 2 * detourRows + 1;
          const radiusFt = detourSteps * gridDistFt;
          const wallC = [2 * gridPx, -4 * gridPx, 2 * gridPx, detourRows * gridPx] as const;

          const scene: ReplaySceneLike = {
            id: "scene-corner-wrap",
            grid: { size: gridPx, distance: gridDistFt },
            walls: [{ c: wallC, move: 20, door: 0, ds: 0 }],
          };
          const wallTester = buildMoveWallCollisionTester(scene, {});
          expect(wallTester).not.toBeNull();

          const originCenter = { x: 1.5 * gridPx, y: 0.5 * gridPx };
          const targetCenter = { x: 2.5 * gridPx, y: 0.5 * gridPx };

          // Straight-line LoE MUST be blocked by the wall
          expect(wallTester!(originCenter, targetCenter)).toBe(true);

          // Spread MUST wrap around the wall endpoint and reach (2, 0) within radiusFt
          const reachable = computeSpreadReachableCells({
            originPx: originCenter,
            radiusFt,
            gridSizePx: gridPx,
            gridDistanceFt: gridDistFt,
            testWallCollision: wallTester!,
          });
          const behindCell = reachable.get("2,0");
          expect(behindCell).toBeDefined();
          expect(behindCell!.costFt).toBeLessThanOrEqual(radiusFt);
          expect(behindCell!.costFt).toBeGreaterThan(gridDistFt);

          // Verify RegionDocumentPF#getTokensWithin agrees: isSpread:true captures behind-wall token, isSpread:false blocks it
          const targetTok: ReplayTokenLike = {
            id: "behind-corner",
            document: { id: "behind-corner", x: 2 * gridPx, y: 0, width: 1, height: 1, elevation: 0 },
          };
          const sceneWithTok: ReplaySceneLike = { ...scene, tokens: { contents: [targetTok] } };
          const region = {
            parent: sceneWithTok,
            levels: new Set<string>(),
            shapes: [{ type: "circle", x: originCenter.x, y: originCenter.y, radius: radiusFt * (gridPx / gridDistFt) }],
          };

          const g = globalThis as Record<string, unknown>;
          const prevCanvas = g.canvas;
          g.canvas = undefined;
          try {
            const spreadCaptured = RegionDocumentPF.prototype.getTokensWithin.call(region, {
              originScene: sceneWithTok,
              isSpread: true,
              checkLoE: true,
              checkElevation: false,
              originPx: originCenter,
              radiusFt,
            });
            const burstCaptured = RegionDocumentPF.prototype.getTokensWithin.call(region, {
              originScene: sceneWithTok,
              isSpread: false,
              checkLoE: true,
              checkElevation: false,
              originPx: originCenter,
              radiusFt,
            });
            expect(idSet(spreadCaptured).has("behind-corner")).toBe(true);
            expect(idSet(burstCaptured).has("behind-corner")).toBe(false);
          } finally {
            if (prevCanvas === undefined) delete g.canvas;
            else g.canvas = prevCanvas;
          }
        },
      ),
      { seed: BASE_SEED + 204, numRuns: 100 },
    );
  });

  it("spread never enters a completely sealed rectangular room enclosing a target cell", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: -2, max: 2 }),
        fc.integer({ min: 1, max: 2 }),
        fc.integer({ min: 1, max: 2 }),
        gridSizeArb,
        gridDistArb,
        (roomX, roomY, roomW, roomH, gridPx, gridDistFt) => {
          const left = roomX * gridPx;
          const right = (roomX + roomW) * gridPx;
          const top = roomY * gridPx;
          const bottom = (roomY + roomH) * gridPx;
          const walls = [
            { c: [left, top, right, top], move: 20, door: 0, ds: 0 },
            { c: [right, top, right, bottom], move: 20, door: 0, ds: 0 },
            { c: [right, bottom, left, bottom], move: 20, door: 0, ds: 0 },
            { c: [left, bottom, left, top], move: 20, door: 0, ds: 0 },
          ];
          const scene: ReplaySceneLike = {
            id: "scene-sealed-room",
            grid: { size: gridPx, distance: gridDistFt },
            walls,
          };
          const wallTester = buildMoveWallCollisionTester(scene, {});
          expect(wallTester).not.toBeNull();

          // Origin strictly outside the sealed room at (-0.5 * gridPx, 0.5 * gridPx) -> cell (-1, 0)
          const reachable = computeSpreadReachableCells({
            originPx: { x: -0.5 * gridPx, y: 0.5 * gridPx },
            radiusFt: 8 * gridDistFt,
            gridSizePx: gridPx,
            gridDistanceFt: gridDistFt,
            testWallCollision: wallTester!,
          });

          for (let gx = roomX; gx < roomX + roomW; gx += 1) {
            for (let gy = roomY; gy < roomY + roomH; gy += 1) {
              expect(reachable.has(`${gx},${gy}`)).toBe(false);
            }
          }
        },
      ),
      { seed: BASE_SEED + 206, numRuns: 120 },
    );
  });

  it("handles degenerate or invalid spread inputs safely without infinite loops or negative costs", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(-10, -5, 0, 20, Number.NaN, Infinity),
        fc.constantFrom(-100, 0, 100, Number.NaN),
        fc.constantFrom(-5, 0, 5, Number.NaN, Infinity),
        (radiusFt, gridSizePx, gridDistanceFt) => {
          const out = computeSpreadReachableCells({
            originPx: { x: 100, y: 100 },
            radiusFt,
            gridSizePx,
            gridDistanceFt,
          });
          if (gridDistanceFt <= 0 || !Number.isFinite(gridDistanceFt) || gridSizePx <= 0 || !Number.isFinite(gridSizePx) || radiusFt < 0 || !Number.isFinite(radiusFt)) {
            expect(out.size).toBe(0);
          }
          for (const cell of out.values()) {
            expect(cell.costFt).toBeGreaterThanOrEqual(0);
            expect(Number.isFinite(cell.costFt)).toBe(true);
          }
        },
      ),
      { seed: BASE_SEED + 205, numRuns: 150 },
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  Invariant 3: 3D Elevation & Foundry v14 Level Isolation                   */
/* -------------------------------------------------------------------------- */

describe("Invariant 3 — 3D Elevation Bounds, Spherical Radius & v14 Level Isolation", () => {
  it("isElevationWithinRegionBounds matches exact interval semantics (including topInclusive and wire sentinels)", () => {
    const boundValArb = fc.oneof(
      fc.constant(null),
      fc.constant(undefined),
      fc.constant(-Infinity),
      fc.constant(Infinity),
      fc.constant(NEG_INF_WIRE_SENTINEL),
      fc.constant(POS_INF_WIRE_SENTINEL),
      fc.integer({ min: -50, max: 50 }),
    );

    fc.assert(
      fc.property(
        fc.integer({ min: -60, max: 60 }),
        boundValArb,
        boundValArb,
        fc.option(fc.boolean(), { nil: undefined }),
        (tokElev, rawBottom, rawTop, topInclusive) => {
          const elev: RegionElevationBounds = {
            bottom: rawBottom,
            top: rawTop,
            ...(topInclusive !== undefined ? { topInclusive } : {}),
          };

          const actual = isElevationWithinRegionBounds(tokElev, elev);

          const toBound = (v: number | string | null | undefined): number | null => {
            if (v === null || v === undefined) return null;
            if (v === NEG_INF_WIRE_SENTINEL || v === -Infinity) return -Infinity;
            if (v === POS_INF_WIRE_SENTINEL || v === Infinity) return Infinity;
            return Number(v);
          };
          const b = toBound(rawBottom);
          const t = toBound(rawTop);
          const inclusive = topInclusive !== false;

          let expected = true;
          if (b !== null && tokElev < b) expected = false;
          if (t !== null && (inclusive ? tokElev > t : tokElev >= t)) expected = false;

          expect(actual).toBe(expected);

          // Wire serialization -> JSON round-trip -> decode preserves exact elevation semantics
          const wire = serializeRegionGeometryForWire({
            type: "circle",
            x: 0,
            y: 0,
            radius: 200,
            elevation: elev,
          });
          const roundTripped = decodeRegionGeometryFromWire(JSON.parse(JSON.stringify(wire)));
          expect(isElevationWithinRegionBounds(tokElev, roundTripped?.elevation)).toBe(expected);

          // NaN token elevation must never pass finite/infinite bounds; whitespace strings decode as unbounded (null)
          if (b !== null || t !== null) {
            expect(isElevationWithinRegionBounds(Number.NaN, elev)).toBe(false);
          }
          expect(isElevationWithinRegionBounds(tokElev, { bottom: "   ", top: "   " })).toBe(true);
        },
      ),
      { seed: BASE_SEED + 301, numRuns: NUM_RUNS * 2 },
    );
  });

  it("never captures tokens outside [bottom, top] (respecting topInclusive) or outside spherical 3D radiusFt across burst and spread", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -20, max: 20 }),
        fc.integer({ min: -20, max: 40 }),
        fc.boolean(),
        fc.integer({ min: -10, max: 10 }),
        fc.constantFrom(10, 15, 20, 30),
        fc.integer({ min: -35, max: 45 }),
        fc.integer({ min: 0, max: 5 }),
        gridSizeArb,
        fc.boolean(),
        (bottom, topOffset, topInclusive, originElev, radiusFt, tokElev, horizCells, gridPx, isSpread) => {
          const top = bottom + topOffset;
          const gridDistFt = 5;
          const pxPerFt = gridPx / gridDistFt;
          const radiusPx = radiusFt * pxPerFt;
          const originX = 0;
          const originY = 0;

          const tok: ReplayTokenLike = {
            id: "elev-tok",
            document: {
              id: "elev-tok",
              x: horizCells * gridPx,
              y: 0,
              width: 1,
              height: 1,
              elevation: tokElev,
            },
          };
          const scene: ReplaySceneLike = {
            id: "scene-3d-elev",
            grid: { size: gridPx, distance: gridDistFt },
            tokens: { contents: [tok] },
          };

          const region = {
            parent: scene,
            levels: new Set<string>(),
            elevation: { bottom, top, topInclusive },
            shapes: [{ type: "circle", x: originX, y: originY, radius: radiusPx }],
          };

          const g = globalThis as Record<string, unknown>;
          const prevCanvas = g.canvas;
          g.canvas = undefined;
          try {
            const captured = RegionDocumentPF.prototype.getTokensWithin.call(region, {
              originScene: scene,
              checkElevation: true,
              checkLoE: false,
              isSpread,
              originPx: { x: originX, y: originY },
              originElevationFt: originElev,
              radiusFt,
            });
            const hit = idSet(captured).has("elev-tok");

            // 1. Out of [bottom, top] (respecting topInclusive) MUST NEVER be captured
            const withinBounds = tokElev >= bottom && (topInclusive ? tokElev <= top : tokElev < top);
            if (!withinBounds) {
              expect(hit).toBe(false);
            }

            // 2. Vertical delta > radiusFt MUST NEVER be captured
            if (Math.abs(tokElev - originElev) > radiusFt) {
              expect(hit).toBe(false);
            }

            // 3. Spherical 3D distance check: strictly outside 3D sphere MUST NEVER be captured
            const centerX = (horizCells + 0.5) * gridPx;
            const centerY = 0.5 * gridPx;
            const dzPx = (tokElev - originElev) * pxPerFt;
            if (!isSpread) {
              const dist3DSq = (centerX - originX) ** 2 + (centerY - originY) ** 2 + dzPx ** 2;
              if (dist3DSq > radiusPx * radiusPx + 1) {
                expect(hit).toBe(false);
              }
            } else {
              // Spread cell (horizCells, 0) from intersection (0,0) has costFt = (horizCells + 1) * 5
              const cellCostPx = (horizCells + 1) * gridDistFt * pxPerFt;
              if (cellCostPx * cellCostPx + dzPx * dzPx > radiusPx * radiusPx + 1) {
                expect(hit).toBe(false);
              }
            }
          } finally {
            if (prevCanvas === undefined) delete g.canvas;
            else g.canvas = prevCanvas;
          }
        },
      ),
      { seed: BASE_SEED + 302, numRuns: NUM_RUNS * 2 },
    );
  });

  it("enforces 3D cone vertical half-angle exclusion in both evaluateReplayGeometryContainsToken and RegionDocumentPF#getTokensWithin", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(60, 90, 120),
        fc.constantFrom(15, 30, 60),
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 5, max: 40 }),
        gridSizeArb,
        (angleDeg, radiusFt, horizCells, tokElev, gridPx) => {
          const gridDistFt = 5;
          const pxPerFt = gridPx / gridDistFt;
          const radiusPx = radiusFt * pxPerFt;
          const tokCenterX = (horizCells + 0.5) * gridPx;
          const tokCenterY = 0.5 * gridPx;
          const horizDist = Math.hypot(tokCenterX, tokCenterY);
          const halfTan = Math.tan(((angleDeg / 2) * Math.PI) / 180);
          const dzPx = tokElev * pxPerFt;

          // Only assert when strictly above the 3D cone's vertical half-angle
          fc.pre(dzPx > horizDist * halfTan + 5);

          const tok: ReplayTokenLike = {
            id: "cone-flyer",
            center: { x: tokCenterX, y: tokCenterY },
            document: {
              id: "cone-flyer",
              x: horizCells * gridPx,
              y: 0,
              width: 1,
              height: 1,
              elevation: tokElev,
            },
          };
          const scene: ReplaySceneLike = {
            id: "scene-3d-cone",
            grid: { size: gridPx, distance: gridDistFt },
            tokens: { contents: [tok] },
          };

          const geom: ReplayRegionGeometry = {
            type: "cone",
            x: 0,
            y: 0,
            radius: radiusPx,
            angle: angleDeg,
            rotation: 0,
            distanceFt: radiusFt,
            pxPerFt,
            gridSizePx: gridPx,
            gridDistanceFt: gridDistFt,
            originElevationFt: 0,
          };
          expect(evaluateReplayGeometryContainsToken(geom, tok, {}, { originScene: scene })).toBe(false);

          const g = globalThis as Record<string, unknown>;
          const prevCanvas = g.canvas;
          g.canvas = undefined;
          try {
            const region = {
              parent: scene,
              levels: new Set<string>(),
              elevation: { bottom: -Infinity, top: Infinity },
              shapes: [{ type: "cone", x: 0, y: 0, radius: radiusPx, angle: angleDeg, rotation: 0 }],
            };
            const captured = RegionDocumentPF.prototype.getTokensWithin.call(region, {
              originScene: scene,
              checkElevation: true,
              checkLoE: false,
              originElevationFt: 0,
              radiusFt,
            });
            expect(idSet(captured).has("cone-flyer")).toBe(false);
          } finally {
            if (prevCanvas === undefined) delete g.canvas;
            else g.canvas = prevCanvas;
          }
        },
      ),
      { seed: BASE_SEED + 303, numRuns: 150 },
    );
  });

  it("enforces v14 level isolation and restriction.enabled single-level narrowing across RegionDocumentPF and replay geometry", () => {
    const levelPool = ["lvl-ground", "lvl-balcony", "lvl-roof", "lvl-basement", "lvl-attic"] as const;

    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...levelPool), { minLength: 1, maxLength: 4 }),
        fc.boolean(),
        fc.boolean(),
        (regionLevels, restrictionEnabled, isSpread) => {
          const gridPx = 100;
          const tokens: ReplayTokenLike[] = levelPool.map((lvl, idx) => ({
            id: `tok-${lvl}-${idx}`,
            document: {
              id: `tok-${lvl}-${idx}`,
              x: 0,
              y: 0,
              width: 1,
              height: 1,
              level: lvl,
              elevation: 0,
            },
          }));
          const scene: ReplaySceneLike = {
            id: "scene-levels",
            grid: { size: gridPx, distance: 5 },
            tokens: { contents: tokens },
          };

          const allowedLevels: ReadonlySet<string> = restrictionEnabled
            ? new Set([regionLevels[0]!])
            : new Set(regionLevels);

          const region = {
            parent: scene,
            levels: new Set(regionLevels),
            restriction: { enabled: restrictionEnabled, type: "move", priority: 0 },
            elevation: { bottom: -Infinity, top: Infinity },
            shapes: [{ type: "circle", x: 0, y: 0, radius: 400 }],
          };

          const g = globalThis as Record<string, unknown>;
          const prevCanvas = g.canvas;
          g.canvas = undefined;
          try {
            const captured = RegionDocumentPF.prototype.getTokensWithin.call(region, {
              originScene: scene,
              checkElevation: true,
              checkLoE: false,
              isSpread,
              originPx: { x: 0, y: 0 },
              originElevationFt: 0,
              radiusFt: 20,
            });
            const capturedIds = idSet(captured);

            for (const tok of tokens) {
              const lvl = tok.document!.level!;
              expect(capturedIds.has(tokenIdOf(tok))).toBe(allowedLevels.has(lvl));
            }

            // Replay geometry + wire round-trip must agree identically
            const wire = serializeRegionGeometryForWire({
              type: "circle",
              x: 0,
              y: 0,
              radius: 400,
              distanceFt: 20,
              isSpread,
              originPx: { x: 0, y: 0 },
              originElevationFt: 0,
              levels: new Set(regionLevels),
              restriction: { enabled: restrictionEnabled, type: "move", priority: 0 },
              gridSizePx: gridPx,
              gridDistanceFt: 5,
              pxPerFt: 20,
              sceneId: scene.id,
            });
            const decoded = decodeRegionGeometryFromWire(JSON.parse(JSON.stringify(wire)))!;
            const replayIds = idSet(evaluateTokensOnSceneForGeometry(scene, decoded, {}));
            expect(replayIds).toEqual(capturedIds);
          } finally {
            if (prevCanvas === undefined) delete g.canvas;
            else g.canvas = prevCanvas;
          }
        },
      ),
      { seed: BASE_SEED + 304, numRuns: 150 },
    );
  });

  it("preserves 2D composed multi-shape unions and Large-base emanations at tokElev === originElevationFt when radiusFt is provided", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 3 }),
        gridSizeArb,
        (radiusCells, gridPx) => {
          const gridDistFt = 5;
          const pxPerFt = gridPx / gridDistFt;
          const radiusFt = radiusCells * gridDistFt;
          const radiusPx = radiusFt * pxPerFt;

          // Large (2x2) caster base at [2..4] x [2..4], emanation radiusFt East hits cell (4 + radiusCells - 1, 2)
          const targetGx = 4 + radiusCells - 1;
          const targetGy = 2;
          const tok: ReplayTokenLike = {
            id: "emanation-edge",
            document: {
              id: "emanation-edge",
              x: targetGx * gridPx,
              y: targetGy * gridPx,
              width: 1,
              height: 1,
              elevation: 0,
            },
          };
          const scene: ReplaySceneLike = {
            id: "scene-emanation",
            grid: { size: gridPx, distance: gridDistFt },
            tokens: { contents: [tok] },
          };

          const g = globalThis as Record<string, unknown>;
          const prevCanvas = g.canvas;
          delete g.canvas;
          try {
            const region = {
              parent: scene,
              levels: new Set<string>(),
              elevation: { bottom: -Infinity, top: Infinity },
              shapes: [
                {
                  type: "emanation",
                  x: 3 * gridPx,
                  y: 3 * gridPx,
                  radius: radiusPx,
                  base: { x: 2 * gridPx, y: 2 * gridPx, width: 2 * gridPx, height: 2 * gridPx },
                },
              ],
            };
            const captured = RegionDocumentPF.prototype.getTokensWithin.call(region, {
              originScene: scene,
              checkElevation: true,
              checkLoE: false,
              originElevationFt: 0,
              radiusFt,
            });
            expect(idSet(captured).has("emanation-edge")).toBe(true);

            // Multi-shape 2-circle composed union at tokElev === originElevationFt must preserve both lobes
            const lobe2Tok: ReplayTokenLike = {
              id: "second-lobe",
              document: { id: "second-lobe", x: 8 * gridPx, y: 0, width: 1, height: 1, elevation: 0 },
            };
            const unionScene: ReplaySceneLike = {
              id: "scene-union",
              grid: { size: gridPx, distance: gridDistFt },
              tokens: { contents: [lobe2Tok] },
            };
            const unionRegion = {
              parent: unionScene,
              levels: new Set<string>(),
              elevation: { bottom: -Infinity, top: Infinity },
              shapes: [
                { type: "circle", x: 0, y: 0, radius: radiusPx },
                { type: "circle", x: 8 * gridPx, y: 0, radius: radiusPx },
              ],
            };
            const unionCaptured = RegionDocumentPF.prototype.getTokensWithin.call(unionRegion, {
              originScene: unionScene,
              checkElevation: true,
              checkLoE: false,
              originElevationFt: 0,
              radiusFt,
            });
            expect(idSet(unionCaptured).has("second-lobe")).toBe(true);
          } finally {
            if (prevCanvas === undefined) delete g.canvas;
            else g.canvas = prevCanvas;
          }
        },
      ),
      { seed: BASE_SEED + 305, numRuns: 60 },
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  Invariant 4: Multi-Square Token Sampling & Hidden/SECRET Privacy          */
/* -------------------------------------------------------------------------- */

describe("Invariant 4 — Multi-Square Token Sampling & Hidden/SECRET Privacy", () => {
  it("extractTokenSamplePoints covers every occupied cell center and behaves consistently across all token representations", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -4, max: 6 }),
        fc.integer({ min: -4, max: 6 }),
        fc.constantFrom(1, 2, 3, 4),
        fc.constantFrom(1, 2, 3, 4),
        gridSizeArb,
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 3 }),
        (gx, gy, wCells, hCells, gridPx, hitOffX, hitOffY) => {
          const x = gx * gridPx;
          const y = gy * gridPx;
          const center = { x: x + (wCells * gridPx) / 2, y: y + (hCells * gridPx) / 2 };

          const occupiedCenters: Array<{ x: number; y: number }> = [];
          for (let cx = 0; cx < wCells; cx += 1) {
            for (let cy = 0; cy < hCells; cy += 1) {
              occupiedCenters.push({
                x: x + (cx + 0.5) * gridPx,
                y: y + (cy + 0.5) * gridPx,
              });
            }
          }

          // Representation A: document x/y + width/height
          const tokDocXY: ReplayTokenLike = {
            id: "rep-xy",
            document: { id: "rep-xy", x, y, width: wCells, height: hCells, elevation: 0 },
          };
          // Representation B: center + width/height only (no x/y)
          const tokCenterOnly: ReplayTokenLike = {
            id: "rep-center",
            center,
            document: { id: "rep-center", width: wCells, height: hCells, elevation: 0 },
          };
          // Representation C: explicit getOccupiedCells
          const tokOccupiedFn: ReplayTokenLike = {
            id: "rep-fn",
            center,
            document: { id: "rep-fn", x, y, width: wCells, height: hCells, elevation: 0 },
            getOccupiedCells: () => occupiedCenters,
          };

          for (const rep of [tokDocXY, tokCenterOnly, tokOccupiedFn]) {
            const pts = extractTokenSamplePoints(rep, gridPx);
            expect(pts.length).toBeGreaterThanOrEqual(wCells * hCells);

            // Every sample point must stay within token's bounding box
            for (const p of pts) {
              expect(p.x).toBeGreaterThanOrEqual(x - 1e-6);
              expect(p.x).toBeLessThanOrEqual(x + wCells * gridPx + 1e-6);
              expect(p.y).toBeGreaterThanOrEqual(y - 1e-6);
              expect(p.y).toBeLessThanOrEqual(y + hCells * gridPx + 1e-6);
            }

            // Every occupied cell center must be represented in sample points
            for (const occ of occupiedCenters) {
              const found = pts.some((p) => Math.abs(p.x - occ.x) < 1e-6 && Math.abs(p.y - occ.y) < 1e-6);
              expect(found).toBe(true);
            }
          }

          // Pick ONE occupied square of the multi-square token and cover ONLY that square with a rectangle region
          const pickX = hitOffX % wCells;
          const pickY = hitOffY % hCells;
          const sqLeft = x + pickX * gridPx;
          const sqTop = y + pickY * gridPx;
          const singleSquareShape: V14RegionShapeData = {
            type: "rectangle",
            x: sqLeft + 5,
            y: sqTop + 5,
            width: gridPx - 10,
            height: gridPx - 10,
          };

          const scene: ReplaySceneLike = {
            id: "scene-multi-sq",
            grid: { size: gridPx, distance: 5 },
            tokens: { contents: [tokDocXY, tokCenterOnly, tokOccupiedFn] },
          };

          const g = globalThis as Record<string, unknown>;
          const prevCanvas = g.canvas;
          g.canvas = undefined;
          try {
            const captured = RegionDocumentPF.prototype.getTokensWithin.call(
              { parent: scene, levels: new Set(), shapes: [singleSquareShape] },
              { originScene: scene, checkLoE: false, checkElevation: false },
            );
            const ids = idSet(captured);
            // All three representations MUST be captured when any single occupied square is hit
            expect(ids.has("rep-xy")).toBe(true);
            expect(ids.has("rep-center")).toBe(true);
            expect(ids.has("rep-fn")).toBe(true);
          } finally {
            if (prevCanvas === undefined) delete g.canvas;
            else g.canvas = prevCanvas;
          }
        },
      ),
      { seed: BASE_SEED + 401, numRuns: NUM_RUNS },
    );
  });

  it("non-GM excludeHiddenForPlayers:true never returns hidden or SECRET (-2) tokens, while GM retains full visibility", () => {
    const tokenPrivacyArb = fc.record({
      gx: fc.integer({ min: 0, max: 2 }),
      gy: fc.integer({ min: 0, max: 2 }),
      sizeCells: fc.constantFrom(1, 2, 3),
      hidden: fc.boolean(),
      disposition: fc.constantFrom(-2, -1, 0, 1),
      propsOnOuterOnly: fc.boolean(),
    });

    fc.assert(
      fc.property(
        fc.array(tokenPrivacyArb, { minLength: 1, maxLength: 14 }),
        fc.boolean(),
        fc.constantFrom("non-gm", "missing-game", "gm"),
        (specs, isSpread, viewerMode) => {
          const gridPx = 100;
          const tokens: ReplayTokenLike[] = specs.map((spec, idx) => {
            const id = `priv-${idx}`;
            if (spec.propsOnOuterOnly) {
              return {
                id,
                x: spec.gx * gridPx,
                y: spec.gy * gridPx,
                width: spec.sizeCells,
                height: spec.sizeCells,
                hidden: spec.hidden,
                disposition: spec.disposition,
                elevation: 0,
                document: { id },
              };
            }
            return {
              id,
              document: {
                id,
                x: spec.gx * gridPx,
                y: spec.gy * gridPx,
                width: spec.sizeCells,
                height: spec.sizeCells,
                hidden: spec.hidden,
                disposition: spec.disposition,
                elevation: 0,
              },
            };
          });

          const scene: ReplaySceneLike = {
            id: "scene-privacy",
            grid: { size: gridPx, distance: 5 },
            tokens: { contents: tokens },
          };
          const region = {
            parent: scene,
            levels: new Set<string>(),
            elevation: { bottom: -Infinity, top: Infinity },
            shapes: [{ type: "circle", x: 100, y: 100, radius: 600 }],
          };

          const g = globalThis as Record<string, unknown>;
          const prevCanvas = g.canvas;
          const prevGame = g.game;
          g.canvas = undefined;
          g.game =
            viewerMode === "missing-game"
              ? undefined
              : { user: { isGM: viewerMode === "gm" } };

          try {
            const captured = RegionDocumentPF.prototype.getTokensWithin.call(region, {
              originScene: scene,
              checkElevation: true,
              checkLoE: false,
              isSpread,
              originPx: { x: 100, y: 100 },
              originElevationFt: 0,
              radiusFt: 30,
              excludeHiddenForPlayers: true,
            });
            const capturedIds = idSet(captured);

            const isPlayerRestricted = viewerMode !== "gm";
            for (let idx = 0; idx < specs.length; idx += 1) {
              const spec = specs[idx]!;
              const id = `priv-${idx}`;
              const isPrivate = spec.hidden || spec.disposition === -2;
              if (isPlayerRestricted && isPrivate) {
                expect(capturedIds.has(id)).toBe(false);
              } else {
                expect(capturedIds.has(id)).toBe(true);
              }
            }

            // Replay scene evaluator must enforce the exact same privacy invariant
            const geom: ReplayRegionGeometry = {
              type: "circle",
              x: 100,
              y: 100,
              radius: 600,
              distanceFt: 30,
              isSpread,
              originPx: { x: 100, y: 100 },
              originElevationFt: 0,
              gridSizePx: gridPx,
              gridDistanceFt: 5,
              pxPerFt: 20,
              sceneId: scene.id,
            };
            const replayCaptured = idSet(
              evaluateTokensOnSceneForGeometry(scene, geom, {}, {
                excludeHiddenForPlayers: true,
                isGM: viewerMode === "gm",
              }),
            );
            expect(replayCaptured).toEqual(capturedIds);
          } finally {
            if (prevCanvas === undefined) delete g.canvas;
            else g.canvas = prevCanvas;
            if (prevGame === undefined) delete g.game;
            else g.game = prevGame;
          }
        },
      ),
      { seed: BASE_SEED + 402, numRuns: NUM_RUNS },
    );
  });
});
