import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  computeSpreadReachableCells,
  decodeRegionGeometryFromWire,
  evaluateReplayGeometryContainsToken,
  isElevationWithinRegionBounds,
  serializeRegionGeometryForWire,
  testComposedRegionHorizontal,
  testSingleShape2D,
  type ReplayRegionGeometry,
  type ReplaySceneLike,
} from "../../module/combat-next/aoe-geometry";
import type { SizeKey } from "../../module/engine/types";
import {
  buildDragMovementPlan,
  type DragEnemyCandidate,
} from "../../module/ux-next/canvas/drag-movement-planner";
import {
  computeReachRing,
  evaluateCover,
  evaluateFlanking,
  measurePf1DistanceFt,
  type TacticalToken,
  type WallSegment,
} from "../../module/ux-next/canvas/tactical-overlays";
import { computeMovementAcrobaticsDc } from "../../module/ux-next/chat/movement-aoo-card";
import { assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F9-geometry-aoe-movement.fuzz.test.ts";

const ALL_SIZES: readonly SizeKey[] = [
  "fine",
  "dim",
  "tiny",
  "sm",
  "med",
  "lg",
  "huge",
  "grg",
  "col",
];

function segmentsIntersect(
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
  const onSeg = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): boolean =>
    Math.min(px, rx) - 1e-6 <= qx
    && qx <= Math.max(px, rx) + 1e-6
    && Math.min(py, ry) - 1e-6 <= qy
    && qy <= Math.max(py, ry) + 1e-6;
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  if (((o1 > 1e-6 && o2 < -1e-6) || (o1 < -1e-6 && o2 > 1e-6)) && ((o3 > 1e-6 && o4 < -1e-6) || (o3 < -1e-6 && o4 > 1e-6))) {
    return true;
  }
  return (
    (Math.abs(o1) <= 1e-6 && onSeg(ax, ay, cx, cy, bx, by))
    || (Math.abs(o2) <= 1e-6 && onSeg(ax, ay, dx, dy, bx, by))
    || (Math.abs(o3) <= 1e-6 && onSeg(cx, cy, ax, ay, dx, dy))
    || (Math.abs(o4) <= 1e-6 && onSeg(cx, cy, bx, by, dx, dy))
  );
}

describe("F9 — AoE Geometry, 3D Elevation Wire Round-Trip & Tactical Movement Fuzzing", () => {
  describe("F9.1 — 5-10-5 Spreads, Bursts, Cardinal Lines & Sealed-Room Isolation", () => {
    it("preserves 4-quadrant 5-10-5 open-field symmetry, exact CRB burst counts, and circle/spread parity", () => {
      const EXPECTED_OPEN_COUNTS: Readonly<Record<number, number>> = {
        5: 4,
        10: 12,
        15: 24,
        20: 44,
      };

      assertFuzz(
        fc.property(
          fc.integer({ min: 2, max: 12 }),
          fc.integer({ min: 2, max: 12 }),
          fc.constantFrom(50, 100, 140),
          fc.constantFrom(5, 10, 15, 20, 25, 30),
          (ix, iy, gridSizePx, radiusFt) => {
            const originPx = { x: ix * gridSizePx, y: iy * gridSizePx };
            const cells = computeSpreadReachableCells({ originPx, radiusFt, gridSizePx });

            if (EXPECTED_OPEN_COUNTS[radiusFt] !== undefined) {
              expect(cells.size).toBe(EXPECTED_OPEN_COUNTS[radiusFt]);
            }
            expect(cells.size % 4).toBe(0);

            const pxPerFt = gridSizePx / 5;
            const radiusPx = radiusFt * pxPerFt;
            const circleShape = {
              type: "circle",
              x: originPx.x,
              y: originPx.y,
              radius: radiusPx,
              gridBased: true,
            };

            for (const cell of cells.values()) {
              expect(cell.costFt).toBeGreaterThanOrEqual(5);
              expect(cell.costFt).toBeLessThanOrEqual(radiusFt);

              // Exact 4-quadrant reflection symmetry across (ix, iy)
              const mirrorX = 2 * ix - 1 - cell.gx;
              const mirrorY = 2 * iy - 1 - cell.gy;
              const mx = cells.get(`${mirrorX},${cell.gy}`);
              const my = cells.get(`${cell.gx},${mirrorY}`);
              const mxy = cells.get(`${mirrorX},${mirrorY}`);
              expect(mx?.costFt).toBe(cell.costFt);
              expect(my?.costFt).toBe(cell.costFt);
              expect(mxy?.costFt).toBe(cell.costFt);

              // Open-field grid-based circle shape agrees with spread cell membership
              expect(testSingleShape2D(circleShape, cell.centerPx, pxPerFt, gridSizePx, 5)).toBe(true);
            }
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });

    it("enforces wall-blocking monotonicity (walls never add reach or lower cost) and zero sealed-room spread leaks", () => {
      const wallArb = fc.record({
        x1: fc.integer({ min: 0, max: 10 }),
        y1: fc.integer({ min: 0, max: 10 }),
        horizontal: fc.boolean(),
        len: fc.integer({ min: 1, max: 4 }),
      });

      assertFuzz(
        fc.property(
          fc.integer({ min: 3, max: 7 }),
          fc.integer({ min: 3, max: 7 }),
          fc.constantFrom(5, 10, 15, 20, 25),
          fc.array(wallArb, { minLength: 0, maxLength: 6 }),
          fc.integer({ min: 0, max: 2 }),
          fc.integer({ min: 0, max: 2 }),
          (ix, iy, radiusFt, randWalls, roomOffsetX, roomOffsetY) => {
            const gridSizePx = 100;
            const originPx = { x: ix * gridSizePx, y: iy * gridSizePx };

            // Pick a sealed 1x1 cell guaranteed NOT to have origin strictly inside it
            const roomGx = ix + roomOffsetX;
            const roomGy = iy + roomOffsetY;
            // Shift sealed room slightly away from origin intersection if it touches (ix, iy)
            const sealedGx = roomGx === ix && roomGy === iy ? ix + 1 : roomGx;
            const sealedGy = roomGy;

            const rx0 = sealedGx * gridSizePx;
            const ry0 = sealedGy * gridSizePx;
            const rx1 = rx0 + gridSizePx;
            const ry1 = ry0 + gridSizePx;

            const wallSegs: Array<readonly [number, number, number, number]> = [
              [rx0, ry0, rx1, ry0],
              [rx1, ry0, rx1, ry1],
              [rx1, ry1, rx0, ry1],
              [rx0, ry1, rx0, ry0],
              ...randWalls.map((w): readonly [number, number, number, number] =>
                w.horizontal
                  ? [w.x1 * gridSizePx, w.y1 * gridSizePx, (w.x1 + w.len) * gridSizePx, w.y1 * gridSizePx]
                  : [w.x1 * gridSizePx, w.y1 * gridSizePx, w.x1 * gridSizePx, (w.y1 + w.len) * gridSizePx],
              ),
            ];

            const openCells = computeSpreadReachableCells({ originPx, radiusFt, gridSizePx });
            const walledCells = computeSpreadReachableCells({
              originPx,
              radiusFt,
              gridSizePx,
              testWallCollision: (a, b) =>
                wallSegs.some(([x1, y1, x2, y2]) => segmentsIntersect(a.x, a.y, b.x, b.y, x1, y1, x2, y2)),
            });

            // Monotonicity: adding walls NEVER introduces cells or decreases path cost
            expect(walledCells.size).toBeLessThanOrEqual(openCells.size);
            for (const [key, cell] of walledCells.entries()) {
              const open = openCells.get(key);
              expect(open).toBeDefined();
              expect(cell.costFt).toBeGreaterThanOrEqual(open!.costFt);
            }

            // Sealed room MUST NEVER be breached by spread OR replay geometry evaluation
            expect(walledCells.has(`${sealedGx},${sealedGy}`)).toBe(false);

            const scene: ReplaySceneLike = {
              id: "scene-sealed",
              grid: { size: gridSizePx, distance: 5 },
              dimensions: { distancePixels: 20 },
              walls: wallSegs.map((c) => ({ c: [...c], move: 20 })),
            };
            const geom: ReplayRegionGeometry = {
              type: "circle",
              x: originPx.x,
              y: originPx.y,
              originPx,
              radius: (radiusFt / 5) * gridSizePx,
              distanceFt: radiusFt,
              isSpread: true,
              gridSizePx,
              gridDistanceFt: 5,
              pxPerFt: 20,
              sceneId: "scene-sealed",
            };
            const sealedToken = {
              id: "tok-sealed",
              center: { x: (sealedGx + 0.5) * gridSizePx, y: (sealedGy + 0.5) * gridSizePx },
              document: { id: "tok-sealed", elevation: 0 },
            };
            expect(evaluateReplayGeometryContainsToken(geom, sealedToken, {}, { originScene: scene })).toBe(false);
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });

    it("keeps 5-ft cardinal lines strictly 1 square wide and excludes composed Region holes", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: 2, max: 8 }),
          fc.integer({ min: 2, max: 8 }),
          fc.constantFrom(0, 90, 180, 270),
          fc.constantFrom(15, 20, 30, 45, 60),
          (gx0, gy0, rotation, lengthFt) => {
            const gridPx = 100;
            const pxPerFt = 20;
            const shape = {
              type: "line",
              x: gx0 * gridPx,
              y: gy0 * gridPx,
              length: lengthFt * pxPerFt,
              width: gridPx,
              rotation,
              gridBased: true,
            };
            const hitRows = new Set<number>();
            const hitCols = new Set<number>();
            for (let gx = gx0 - 13; gx <= gx0 + 13; gx += 1) {
              for (let gy = gy0 - 13; gy <= gy0 + 13; gy += 1) {
                if (testSingleShape2D(shape, { x: (gx + 0.5) * gridPx, y: (gy + 0.5) * gridPx }, pxPerFt, gridPx, 5)) {
                  hitRows.add(gy);
                  hitCols.add(gx);
                }
              }
            }
            if (rotation === 0 || rotation === 180) {
              expect(hitRows.size).toBe(1);
              expect(hitCols.size).toBe(lengthFt / 5);
            } else {
              expect(hitCols.size).toBe(1);
              expect(hitRows.size).toBe(lengthFt / 5);
            }
          },
        ),
        { baseRuns: 120, fileHint: FILE_HINT },
      );

      // Composed Region hole subtraction
      assertFuzz(
        fc.property(
          fc.integer({ min: 300, max: 700 }),
          fc.integer({ min: 300, max: 700 }),
          fc.integer({ min: 150, max: 400 }),
          fc.integer({ min: 40, max: 120 }),
          (cx, cy, outerR, holeR) => {
            const shapes = [
              { type: "circle", x: cx, y: cy, radius: outerR, gridBased: false },
              { type: "circle", x: cx, y: cy, radius: holeR, gridBased: false, hole: true },
            ];
            expect(testComposedRegionHorizontal(shapes, { x: cx, y: cy })).toBe(false);
            const ringPt = { x: cx + Math.floor((holeR + outerR) / 2), y: cy };
            expect(testComposedRegionHorizontal(shapes, ringPt)).toBe(true);
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });
  });

  describe("F9.2 — Lossless 3D Region Wire Round-Trip (Including ±Infinity Sentinels)", () => {
    it("round-trips ReplayRegionGeometry across JSON wire serialization without losing ±Infinity, levels, restriction, or token containment", () => {
      const boundArb = fc.oneof(
        fc.constant(-Infinity),
        fc.constant(Infinity),
        fc.constant(null),
        fc.integer({ min: -50, max: 100 }),
      );

      assertFuzz(
        fc.property(
          fc.integer({ min: 100, max: 900 }),
          fc.integer({ min: 100, max: 900 }),
          fc.integer({ min: 100, max: 400 }),
          boundArb,
          boundArb,
          fc.boolean(),
          fc.array(fc.constantFrom("lvl-1", "lvl-2", "lvl-3"), { minLength: 1, maxLength: 3 }),
          fc.boolean(),
          fc.integer({ min: -60, max: 110 }),
          (cx, cy, radius, rawBottom, rawTop, topInclusive, levelsList, restricted, tokElev) => {
            // Ensure bottom <= top when both are finite numbers so bounds are coherent
            let bottom = rawBottom;
            let top = rawTop;
            if (typeof bottom === "number" && typeof top === "number" && Number.isFinite(bottom) && Number.isFinite(top) && bottom > top) {
              [bottom, top] = [top, bottom];
            }

            const geom: ReplayRegionGeometry = {
              type: "circle",
              x: cx,
              y: cy,
              radius,
              gridBased: false,
              elevation: { bottom, top, topInclusive },
              levels: new Set(levelsList),
              restriction: { enabled: restricted, type: "move", priority: 0 },
            };

            const wire = serializeRegionGeometryForWire(geom);
            expect(wire).not.toBeNull();
            const jsonRoundTripped = JSON.parse(JSON.stringify(wire)) as Record<string, unknown>;
            const decoded = decodeRegionGeometryFromWire(jsonRoundTripped);
            expect(decoded).not.toBeNull();

            // Exact bound preservation including ±Infinity
            expect(decoded!.elevation?.bottom ?? null).toBe(bottom);
            expect(decoded!.elevation?.top ?? null).toBe(top);
            expect(decoded!.elevation?.topInclusive).toBe(topInclusive);
            expect(decoded!.levels instanceof Set).toBe(true);
            expect(Array.from(decoded!.levels as Set<string>).sort()).toEqual(Array.from(new Set(levelsList)).sort());

            // Token containment parity before vs after wire round-trip
            for (const lvl of ["lvl-1", "lvl-2", "lvl-3"]) {
              const tok = {
                id: "tok-probe",
                center: { x: cx, y: cy },
                document: { id: "tok-probe", level: lvl, elevation: tokElev },
              };
              const beforeContains = evaluateReplayGeometryContainsToken(geom, tok, {});
              const afterContains = evaluateReplayGeometryContainsToken(decoded!, tok, {});
              expect(afterContains).toBe(beforeContains);
            }

            // Explicit topInclusive boundary invariant for finite top >= bottom
            if (typeof top === "number" && Number.isFinite(top)) {
              const lowOk = bottom === null || bottom === -Infinity || (typeof bottom === "number" && top >= bottom);
              if (lowOk) {
                expect(isElevationWithinRegionBounds(top, { bottom, top, topInclusive: true })).toBe(true);
                expect(isElevationWithinRegionBounds(top, { bottom, top, topInclusive: false })).toBe(false);
              }
            }
          },
        ),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });
  });

  describe("F9.3 — 1-2-1-2 Metric, Reach Rings, Flanking, Cover & Drag Movement/Acrobatics DCs", () => {
    it("satisfies PF1e 1-2-1-2 metric axioms and Reach Ring invariants across Tiny–Colossal tokens", () => {
      const coordArb = fc.record({
        x: fc.integer({ min: -20, max: 20 }),
        y: fc.integer({ min: -20, max: 20 }),
      });

      assertFuzz(
        fc.property(coordArb, coordArb, coordArb, (a, b, c) => {
          const dab = measurePf1DistanceFt(a, b);
          const dba = measurePf1DistanceFt(b, a);
          const dac = measurePf1DistanceFt(a, c);
          const dbc = measurePf1DistanceFt(b, c);
          expect(measurePf1DistanceFt(a, a)).toBe(0);
          expect(dab).toBe(dba);
          expect(dab).toBeGreaterThanOrEqual(0);
          expect(dab % 5).toBe(0);
          // Triangle inequality (PF1e 1-2-1-2 metric can differ by at most 5ft on double-half rounding,
          // so d(a,c) <= d(a,b) + d(b,c) + 5 always holds strictly!)
          expect(dac).toBeLessThanOrEqual(dab + dbc + 5);
        }),
        { baseRuns: 250, fileHint: FILE_HINT },
      );

      assertFuzz(
        fc.property(
          fc.constantFrom<SizeKey>(...ALL_SIZES),
          fc.constantFrom<"tall" | "long">("tall", "long"),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          (size, stature, isReachWeapon, hasShortHaft, rangedOnly) => {
            const ring = computeReachRing({
              id: "tok-size",
              x: 10,
              y: 10,
              size,
              stature,
              isReachWeapon,
              hasShortHaft,
              rangedOnly,
            });
            if (rangedOnly) {
              expect(ring.canThreaten).toBe(false);
              expect(ring.threatenedSquares).toHaveLength(0);
            } else if (hasShortHaft) {
              expect(ring.deadZoneMaxFt).toBe(0);
              expect(ring.deadZoneSquares).toHaveLength(0);
            } else if (isReachWeapon) {
              expect(ring.maxReachFt).toBe(ring.naturalReachFt * 2);
              expect(ring.deadZoneMaxFt).toBe(ring.naturalReachFt);
            } else {
              expect(ring.maxReachFt).toBe(ring.naturalReachFt);
              expect(ring.deadZoneMaxFt).toBe(0);
            }
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });

    it("enforces Flanking immunity, Improved Uncanny Dodge level-gap law, and Cover wall monotonicity", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: 4, max: 12 }),
          fc.integer({ min: 4, max: 12 }),
          fc.boolean(),
          fc.boolean(),
          fc.integer({ min: 0, max: 16 }),
          fc.integer({ min: 0, max: 20 }),
          (tx, ty, cannotBeFlanked, allAroundVision, iudLevel, rogueLevel) => {
            const target: TacticalToken = {
              id: "tgt",
              x: tx,
              y: ty,
              size: "med",
              team: "monsters",
              cannotBeFlanked,
              allAroundVision,
              improvedUncannyDodgeLevel: iudLevel,
            };
            const attacker: TacticalToken = {
              id: "atk",
              x: tx - 1,
              y: ty,
              size: "med",
              team: "party",
              attackerFlankingClassLevel: rogueLevel,
            };
            const ally: TacticalToken = {
              id: "ally",
              x: tx + 1,
              y: ty,
              size: "med",
              team: "party",
              attackerFlankingClassLevel: rogueLevel,
            };

            const resAB = evaluateFlanking(attacker, target, [attacker, ally, target]);
            const resBA = evaluateFlanking(ally, target, [attacker, ally, target]);
            // Opposite-sides flanking with identical attacker/ally profiles is symmetric
            expect(resAB.isFlanking).toBe(resBA.isFlanking);

            if (cannotBeFlanked || allAroundVision) {
              expect(resAB.isFlanking).toBe(false);
            } else if (iudLevel > 0 && rogueLevel < iudLevel + 4) {
              expect(resAB.isFlanking).toBe(false);
            } else {
              expect(resAB.isFlanking).toBe(true);
            }

            // Adding an intervening solid wall between attacker and distant target never lowers Cover AC bonus
            const farTarget: TacticalToken = { id: "far", x: tx + 4, y: ty, size: "med", team: "monsters" };
            const noWallCov = evaluateCover(attacker, farTarget, { attackKind: "ranged", walls: [] });
            const wall: WallSegment = { x1: tx + 1, y1: ty - 2, x2: tx + 1, y2: ty + 3, blocksCover: true, blocksLineOfEffect: true };
            const withWallCov = evaluateCover(attacker, farTarget, { attackKind: "ranged", walls: [wall] });
            expect(withWallCov.acBonus).toBeGreaterThanOrEqual(noWallCov.acBonus);
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });

    it("enforces strict monotonicity of Acrobatics DCs and safe drag-movement mode invariants", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: 5, max: 50 }),
          fc.integer({ min: 0, max: 6 }),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          (cmd, extraFoes, throughSpace, fullSpeed, difficult) => {
            const base = computeMovementAcrobaticsDc({
              cmd,
              throughEnemySpace: false,
              additionalOpponents: 0,
              fullSpeed: false,
              difficultTerrain: false,
            });
            const actual = computeMovementAcrobaticsDc({
              cmd,
              throughEnemySpace: throughSpace,
              additionalOpponents: extraFoes,
              fullSpeed,
              difficultTerrain: difficult,
            });
            const expected =
              cmd
              + (throughSpace ? 5 : 0)
              + extraFoes * 2
              + (fullSpeed ? 10 : 0)
              + (difficult ? 2 : 0);

            expect(Number.isFinite(actual)).toBe(true);
            expect(actual).toBe(expected);
            expect(actual).toBeGreaterThanOrEqual(base);

            // Adding 1 additional opponent increases DC by exactly +2
            const plusOne = computeMovementAcrobaticsDc({
              cmd,
              throughEnemySpace: throughSpace,
              additionalOpponents: extraFoes + 1,
              fullSpeed,
              difficultTerrain: difficult,
            });
            expect(plusOne - actual).toBe(2);
          },
        ),
        { baseRuns: 200, fileHint: FILE_HINT },
      );

      assertFuzz(
        fc.property(
          fc.constantFrom(5, 20, 30, 40, 60),
          fc.boolean(),
          fc.boolean(),
          fc.constantFrom<"off" | "half" | "full">("off", "half", "full"),
          fc.integer({ min: 12, max: 35 }),
          fc.integer({ min: 1, max: 4 }),
          (baseSpeedFt, difficultTerrain, withdrawActive, acroState, enemyCmd, stepLen) => {
            const mover: TacticalToken = { id: "pc", name: "Mover", x: 1, y: 2, size: "med" };
            const enemy1: DragEnemyCandidate = { id: "e1", name: "Goblin 1", x: 2, y: 1, size: "med", cmd: enemyCmd };
            const enemy2: DragEnemyCandidate = { id: "e2", name: "Goblin 2", x: 3, y: 1, size: "med", cmd: enemyCmd };
            const path = Array.from({ length: stepLen + 1 }, (_, i) => ({ x: 1 + i, y: 2 }));

            const gmPlan = buildDragMovementPlan({
              mover,
              path,
              enemies: [enemy1, enemy2],
              baseSpeedFt,
              difficultTerrain,
              withdrawActive,
              acrobaticsState: acroState,
              privacyMode: "gm",
            });

            expect(gmPlan.totalDistanceFt).toBe(stepLen * 5);
            if (difficultTerrain || baseSpeedFt <= 5 || withdrawActive || acroState !== "off") {
              expect(gmPlan.mode).not.toBe("five-foot-step");
            }
            // Equal-CMD sequential enemies without through-space must have strictly increasing GM DCs (+2/enemy)
            if (gmPlan.acrobaticsChecks.length >= 2) {
              const first = gmPlan.acrobaticsChecks[0]!;
              const second = gmPlan.acrobaticsChecks[1]!;
              if (!first.throughEnemySpace && !second.throughEnemySpace) {
                expect((second.dc ?? 0) - (first.dc ?? 0)).toBe(2);
              }
            }
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });
  });
});
