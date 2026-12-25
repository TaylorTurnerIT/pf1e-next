/**
 * Property-Based Fuzzing Suite (`fast-check`) for PF1e-Next Tactical Geometry & Maneuvers:
 * 1. Strict PF1e RAW Opposite-Sides Flanking (`module/ux-next/canvas/tactical-overlays.ts`)
 * 2. Reach Dead-Zones, 1-2-1-2 Metric & Size Scaling (`module/ux-next/canvas/tactical-overlays.ts`)
 * 3. Movement AoO Planning & Acrobatics Tumble (`tactical-overlays.ts` & `drag-movement-planner.ts`)
 * 4. Combat Maneuver Weapon-Bonus Inheritance (`module/combat-next/maneuver-inheritance.ts`)
 *
 * Deterministic by default (`FUZZ_SEED=20261225`, `FUZZ_RUNS=250`).
 * Override via env vars for deeper sweeps:
 *   FUZZ_SEED=42 FUZZ_RUNS=2000 npx vitest run tests/invariants/reach-flanking-aoo-maneuvers.fuzz.test.ts
 *
 * Provenance: original_book_verified: false.
 */

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  ALL_TWELVE_COMBAT_MANEUVERS,
  computeTripCmdLegBonus,
  evaluateManeuverBonuses,
  resolveCombatManeuver,
  type CombatManeuverKind,
  type ManeuverBonusItem,
} from "../../module/combat-next/maneuver-inheritance";
import {
  buildDragMovementPlan,
  expandSparseGridPath,
  type DragEnemyCandidate,
} from "../../module/ux-next/canvas/drag-movement-planner";
import {
  NATURAL_REACH_LONG_FT,
  NATURAL_REACH_TALL_FT,
  SIZE_FOOTPRINT_SQUARES,
  computeReachRing,
  doesTokenThreatenTarget,
  evaluateFlanking,
  findBestOneStepFlankSquare,
  getRemainingAoOBudget,
  getSquareCenter,
  getTokenFootprint,
  getTokenOccupiedSquares,
  isSquareWithinReachFt,
  measurePf1DistanceFt,
  previewMovementAoOs,
  type AdjacentThreatSource,
  type CreatureStature,
  type GridBounds,
  type GridCoord,
  type Point2D,
  type TacticalToken,
  type WallSegment,
} from "../../module/ux-next/canvas/tactical-overlays";
import type { SizeKey } from "../../module/engine/types";

const FUZZ_SEED = Number(process.env.FUZZ_SEED) || 20261225;
const NUM_RUNS = Math.max(50, Number(process.env.FUZZ_RUNS) || 250);

const FC_OPTS = { seed: FUZZ_SEED, numRuns: NUM_RUNS } as const;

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

const REACHABLE_SIZES: readonly SizeKey[] = [
  "sm",
  "med",
  "lg",
  "huge",
  "grg",
  "col",
];

const ZERO_REACH_SIZES: readonly SizeKey[] = ["fine", "dim", "tiny"];

const NON_THREATENING_FLANK_CONDITIONS: readonly string[] = [
  "blinded",
  "blind",
  "helpless",
  "dead",
  "unconscious",
  "paralyzed",
  "stunned",
  "petrified",
  "cowering",
  "dazed",
  "nauseated",
  "dying",
  "asleep",
  "pinned",
];

const ADJACENT_BACKUP_SOURCES: readonly AdjacentThreatSource[] = [
  "armor-spikes",
  "bite",
  "natural-attack",
  "short-haft",
  "unarmed-strike",
  "gauntlet",
];

const WEAPON_MANEUVERS: readonly CombatManeuverKind[] = ["trip", "disarm", "sunder"];

const NON_WEAPON_MANEUVERS: readonly CombatManeuverKind[] = [
  "grapple",
  "bull-rush",
  "overrun",
  "dirty-trick",
  "drag",
  "reposition",
  "steal",
];

/* -------------------------------------------------------------------------- */
/*  Independent Reference Oracles & Generators                                */
/* -------------------------------------------------------------------------- */

function makeAllyToken(overrides: Partial<TacticalToken> & { id: string }): TacticalToken {
  return {
    x: 0,
    y: 0,
    size: "med",
    team: "party",
    disposition: "friendly",
    ...overrides,
  };
}

function makeHostileToken(overrides: Partial<DragEnemyCandidate> & { id: string }): DragEnemyCandidate {
  return {
    x: 0,
    y: 0,
    size: "med",
    team: "monsters",
    disposition: "hostile",
    cmd: 18,
    ...overrides,
  };
}

function footprintsOverlap(a: GridBounds, b: GridBounds): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

/**
 * Independent CRB p. 153 opposite-borders / opposite-corners segment oracle.
 * Uses Liang-Barsky intersection against target box `[minX, maxX] x [minY, maxY]`
 * directly on the two square centers.
 */
function oracleSegmentCrossesOppositeBorders(p: Point2D, q: Point2D, box: GridBounds): boolean {
  const eps = 1e-9;
  const dx = q.x - p.x;
  const dy = q.y - p.y;

  const intervals: Array<[number, number]> = [[0, 1]];
  if (Math.abs(dx) <= eps) {
    if (p.x <= box.minX + eps || p.x >= box.maxX - eps) return false;
  } else {
    const t1 = (box.minX - p.x) / dx;
    const t2 = (box.maxX - p.x) / dx;
    intervals.push([Math.min(t1, t2), Math.max(t1, t2)]);
  }
  if (Math.abs(dy) <= eps) {
    if (p.y <= box.minY + eps || p.y >= box.maxY - eps) return false;
  } else {
    const t1 = (box.minY - p.y) / dy;
    const t2 = (box.maxY - p.y) / dy;
    intervals.push([Math.min(t1, t2), Math.max(t1, t2)]);
  }

  let tEnter = 0;
  let tExit = 1;
  for (const [lo, hi] of intervals) {
    tEnter = Math.max(tEnter, lo);
    tExit = Math.min(tExit, hi);
  }
  if (tExit <= tEnter + eps) return false;

  const midX = p.x + ((tEnter + tExit) / 2) * dx;
  const midY = p.y + ((tEnter + tExit) / 2) * dy;
  if (
    midX <= box.minX + eps
    || midX >= box.maxX - eps
    || midY <= box.minY + eps
    || midY >= box.maxY - eps
  ) {
    return false;
  }

  const ePt = { x: p.x + tEnter * dx, y: p.y + tEnter * dy };
  const xPt = { x: p.x + tExit * dx, y: p.y + tExit * dy };

  const onLeft = (pt: Point2D) => Math.abs(pt.x - box.minX) <= eps;
  const onRight = (pt: Point2D) => Math.abs(pt.x - box.maxX) <= eps;
  const onTop = (pt: Point2D) => Math.abs(pt.y - box.minY) <= eps;
  const onBottom = (pt: Point2D) => Math.abs(pt.y - box.maxY) <= eps;

  const horizOpposite = (onLeft(ePt) && onRight(xPt)) || (onRight(ePt) && onLeft(xPt));
  const vertOpposite = (onTop(ePt) && onBottom(xPt)) || (onBottom(ePt) && onTop(xPt));
  return horizOpposite || vertOpposite;
}

function oracleTokensOppositeSides(
  attacker: TacticalToken,
  ally: TacticalToken,
  target: TacticalToken,
): boolean {
  const box = getTokenFootprint(target);
  const aSquares = getTokenOccupiedSquares(attacker);
  const bSquares = getTokenOccupiedSquares(ally);
  for (const sa of aSquares) {
    const pa = getSquareCenter(sa);
    for (const sb of bSquares) {
      const pb = getSquareCenter(sb);
      if (oracleSegmentCrossesOppositeBorders(pa, pb, box)) {
        return true;
      }
    }
  }
  return false;
}

const arbSize: fc.Arbitrary<SizeKey> = fc.constantFrom(...ALL_SIZES);
const arbReachableSize: fc.Arbitrary<SizeKey> = fc.constantFrom(...REACHABLE_SIZES);
const arbStature: fc.Arbitrary<CreatureStature> = fc.constantFrom("tall", "long");
const arbSmallSize: fc.Arbitrary<SizeKey> = fc.constantFrom("sm", "med", "lg");

const arbStepDelta: fc.Arbitrary<GridCoord> = fc
  .tuple(fc.integer({ min: -1, max: 1 }), fc.integer({ min: -1, max: 1 }))
  .filter(([dx, dy]) => dx !== 0 || dy !== 0)
  .map(([dx, dy]) => ({ x: dx, y: dy }));

function buildStepPath(start: GridCoord, deltas: readonly GridCoord[]): GridCoord[] {
  const out: GridCoord[] = [start];
  let cur = start;
  for (const d of deltas) {
    cur = { x: cur.x + d.x, y: cur.y + d.y };
    out.push(cur);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  1. Strict PF1e RAW Opposite-Sides Flanking Fuzzing                        */
/* -------------------------------------------------------------------------- */

describe("Fuzz 1 — Strict PF1e RAW Opposite-Sides Flanking (tactical-overlays.ts)", () => {
  it("matches exact CRB p. 153 opposite-borders geometry across random footprints and never grants WotR loose flanking", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 12 }),
        fc.integer({ min: 0, max: 12 }),
        fc.constantFrom<SizeKey>("med", "lg", "huge", "grg"),
        fc.integer({ min: -4, max: 6 }),
        fc.integer({ min: -4, max: 6 }),
        fc.integer({ min: -4, max: 6 }),
        fc.integer({ min: -4, max: 6 }),
        arbSmallSize,
        arbSmallSize,
        fc.boolean(),
        fc.boolean(),
        (tx, ty, tSize, adx, ady, bdx, bdy, aSize, bSize, aReach, bReach) => {
          const target = makeHostileToken({ id: "target", x: tx, y: ty, size: tSize });
          const attacker = makeAllyToken({
            id: "attacker",
            x: tx + adx,
            y: ty + ady,
            size: aSize,
            isReachWeapon: aReach,
          });
          const ally = makeAllyToken({
            id: "ally",
            x: tx + bdx,
            y: ty + bdy,
            size: bSize,
            isReachWeapon: bReach,
          });

          const res = evaluateFlanking(attacker, target, [ally]);
          const aThreatens = doesTokenThreatenTarget(attacker, target, { offTurnOnly: false });
          const bThreatens = doesTokenThreatenTarget(ally, target, { offTurnOnly: true });
          const geometricOpposite = oracleTokensOppositeSides(attacker, ally, target);
          const expectedFlank = aThreatens && bThreatens && geometricOpposite;

          expect(res.isFlanking).toBe(expectedFlank);
          if (expectedFlank) {
            expect(res.flankingBonus).toBe(2);
            expect(res.predicateOptions).toContain("attack:flanking");
            expect(res.renderSegment).not.toBeNull();
          } else {
            expect(res.flankingBonus).toBe(0);
            expect(res.predicateOptions).toEqual([]);
            expect(res.renderSegment).toBeNull();
            expect(res.badge).toBeNull();
          }
        },
      ),
      FC_OPTS,
    );
  });

  it("strictly rejects 90-degree L-shaped / adjacent-border melee pairs (WotR-style flanking) on Medium and Large targets", () => {
    // 4 adjacent-border L-pairs around a 1x1 Medium target (e.g. N+E, E+S, S+W, W+N, plus knight-offset pairs)
    const mediumNonOppositeOffsets: readonly [GridCoord, GridCoord][] = [
      [{ x: 0, y: -1 }, { x: 1, y: 0 }],
      [{ x: 1, y: 0 }, { x: 0, y: 1 }],
      [{ x: 0, y: 1 }, { x: -1, y: 0 }],
      [{ x: -1, y: 0 }, { x: 0, y: -1 }],
      [{ x: -1, y: -1 }, { x: 1, y: 0 }],
      [{ x: -1, y: -1 }, { x: 0, y: 1 }],
      [{ x: 1, y: -1 }, { x: -1, y: 0 }],
      [{ x: 1, y: -1 }, { x: 0, y: 1 }],
      [{ x: -1, y: -1 }, { x: 1, y: -1 }],
      [{ x: -1, y: 1 }, { x: 1, y: 1 }],
    ];

    fc.assert(
      fc.property(
        fc.integer({ min: -20, max: 20 }),
        fc.integer({ min: -20, max: 20 }),
        fc.constantFrom(...mediumNonOppositeOffsets),
        fc.boolean(),
        (tx, ty, [offA, offB], swap) => {
          const target = makeHostileToken({ id: "goblin", x: tx, y: ty, size: "med" });
          const posA = swap ? offB : offA;
          const posB = swap ? offA : offB;
          const attacker = makeAllyToken({ id: "a", x: tx + posA.x, y: ty + posA.y });
          const ally = makeAllyToken({ id: "b", x: tx + posB.x, y: ty + posB.y });

          // Both genuinely threaten the target in melee, yet MUST NOT flank!
          expect(doesTokenThreatenTarget(attacker, target)).toBe(true);
          expect(doesTokenThreatenTarget(ally, target)).toBe(true);

          const res = evaluateFlanking(attacker, target, [ally]);
          expect(res.isFlanking).toBe(false);
          expect(res.flankingBonus).toBe(0);
          expect(res.rejectedAllies).toEqual([{ allyId: "b", reason: "not-opposite-sides" }]);
        },
      ),
      FC_OPTS,
    );
  });

  it("is strictly symmetric when swapping attacker and ally roles or positions across weapon/reach/size/wall configs", () => {
    const arbWeaponProfile = fc.record({
      size: arbSmallSize,
      stature: arbStature,
      isReachWeapon: fc.boolean(),
      rangedOnly: fc.boolean(),
      hasSnapShot: fc.boolean(),
      hasImprovedSnapShot: fc.boolean(),
      hasArmorSpikes: fc.boolean(),
      hasBite: fc.boolean(),
      threatensAdjacent: fc.boolean(),
      hasOutflank: fc.boolean(),
    });

    const arbWall: fc.Arbitrary<WallSegment> = fc.record({
      x1: fc.integer({ min: -2, max: 10 }),
      y1: fc.integer({ min: -2, max: 10 }),
      x2: fc.integer({ min: -2, max: 10 }),
      y2: fc.integer({ min: -2, max: 10 }),
    });

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 6 }),
        fc.constantFrom<SizeKey>("med", "lg", "huge"),
        fc.integer({ min: -3, max: 6 }),
        fc.integer({ min: -3, max: 6 }),
        fc.integer({ min: -3, max: 6 }),
        fc.integer({ min: -3, max: 6 }),
        arbWeaponProfile,
        arbWeaponProfile,
        fc.array(arbWall, { minLength: 0, maxLength: 2 }),
        (tx, ty, tSize, adx, ady, bdx, bdy, profA, profB, walls) => {
          const target = makeHostileToken({ id: "t", x: tx, y: ty, size: tSize });
          const tokenA = makeAllyToken({ id: "a", x: tx + adx, y: ty + ady, ...profA });
          const tokenB = makeAllyToken({ id: "b", x: tx + bdx, y: ty + bdy, ...profB });

          const ab = evaluateFlanking(tokenA, target, [tokenB], { walls });
          const ba = evaluateFlanking(tokenB, target, [tokenA], { walls });

          expect(ab.isFlanking).toBe(ba.isFlanking);
          expect(ab.flankingBonus).toBe(ba.flankingBonus);
          expect(ab.outflankActive).toBe(ba.outflankActive);
        },
      ),
      FC_OPTS,
    );

    // Focused symmetry check for ranged-only tokens with explicit `threatensAdjacent: true` backup
    fc.assert(
      fc.property(
        fc.integer({ min: -10, max: 10 }),
        fc.integer({ min: -10, max: 10 }),
        fc.constantFrom<[GridCoord, GridCoord]>(
          [{ x: -1, y: 0 }, { x: 1, y: 0 }],
          [{ x: 0, y: -1 }, { x: 0, y: 1 }],
          [{ x: -1, y: -1 }, { x: 1, y: 1 }],
        ),
        fc.boolean(),
        (tx, ty, [offA, offB], threatensAdjacent) => {
          const target = makeHostileToken({ id: "t", x: tx, y: ty });
          const meleeFighter = makeAllyToken({ id: "a", x: tx + offA.x, y: ty + offA.y });
          const archer = makeAllyToken({
            id: "b",
            x: tx + offB.x,
            y: ty + offB.y,
            rangedOnly: true,
            threatensAdjacent,
          });
          const ab = evaluateFlanking(meleeFighter, target, [archer]);
          const ba = evaluateFlanking(archer, target, [meleeFighter]);
          expect(ab.isFlanking).toBe(threatensAdjacent);
          expect(ba.isFlanking).toBe(threatensAdjacent);
          expect(ab.isFlanking).toBe(ba.isFlanking);
        },
      ),
      FC_OPTS,
    );
  });

  it("never grants flanking from blinded, helpless, pinned, incapacitated, ranged-only, zero-reach, dead-zone, or hostile allies", () => {
    const oppositeDirections: readonly [GridCoord, GridCoord][] = [
      [{ x: -1, y: 0 }, { x: 1, y: 0 }],
      [{ x: 0, y: -1 }, { x: 0, y: 1 }],
      [{ x: -1, y: -1 }, { x: 1, y: 1 }],
      [{ x: 1, y: -1 }, { x: -1, y: 1 }],
    ];

    // 1. Condition-incapacitated & blinded allies NEVER grant flanking
    fc.assert(
      fc.property(
        fc.integer({ min: -10, max: 10 }),
        fc.integer({ min: -10, max: 10 }),
        fc.constantFrom(...oppositeDirections),
        fc.constantFrom(...NON_THREATENING_FLANK_CONDITIONS),
        fc.boolean(),
        (tx, ty, [offA, offB], badCondition, upperCase) => {
          const target = makeHostileToken({ id: "t", x: tx, y: ty });
          const attacker = makeAllyToken({ id: "a", x: tx + offA.x, y: ty + offA.y });
          const healthyAlly = makeAllyToken({ id: "b", x: tx + offB.x, y: ty + offB.y });

          // Sanity baseline: healthy opposite-side ally DOES flank
          expect(evaluateFlanking(attacker, target, [healthyAlly]).isFlanking).toBe(true);

          const condStr = upperCase ? badCondition.toUpperCase() : badCondition;
          const impairedAlly = makeAllyToken({
            id: "b",
            x: tx + offB.x,
            y: ty + offB.y,
            conditions: [condStr],
          });

          const res = evaluateFlanking(attacker, target, [impairedAlly]);
          expect(res.isFlanking).toBe(false);
          expect(res.flankingBonus).toBe(0);
          expect(res.predicateOptions).toEqual([]);
        },
      ),
      FC_OPTS,
    );

    // 2. Non-threatening allies (ranged-only without Snap Shot, Tiny/Dim/Fine 0-ft reach, reach-weapon dead zone, enemy team)
    fc.assert(
      fc.property(
        fc.integer({ min: -10, max: 10 }),
        fc.integer({ min: -10, max: 10 }),
        fc.constantFrom(...oppositeDirections),
        fc.constantFrom<
          "ranged-only" | "zero-reach" | "dead-zone" | "not-allied" | "out-of-reach"
        >("ranged-only", "zero-reach", "dead-zone", "not-allied", "out-of-reach"),
        fc.constantFrom(...ZERO_REACH_SIZES),
        (tx, ty, [offA, offB], defectKind, tinySize) => {
          const target = makeHostileToken({ id: "t", x: tx, y: ty });
          const attacker = makeAllyToken({ id: "a", x: tx + offA.x, y: ty + offA.y });

          let badAlly: TacticalToken;
          if (defectKind === "ranged-only") {
            badAlly = makeAllyToken({ id: "b", x: tx + offB.x, y: ty + offB.y, rangedOnly: true });
          } else if (defectKind === "zero-reach") {
            badAlly = makeAllyToken({ id: "b", x: tx + offB.x, y: ty + offB.y, size: tinySize });
          } else if (defectKind === "dead-zone") {
            badAlly = makeAllyToken({ id: "b", x: tx + offB.x, y: ty + offB.y, isReachWeapon: true });
          } else if (defectKind === "not-allied") {
            badAlly = makeHostileToken({ id: "b", x: tx + offB.x, y: ty + offB.y });
          } else {
            // 2 squares away with 5-ft weapon -> out of reach
            badAlly = makeAllyToken({ id: "b", x: tx + offB.x * 2, y: ty + offB.y * 2 });
          }

          const res = evaluateFlanking(attacker, target, [badAlly]);
          expect(res.isFlanking).toBe(false);
          expect(res.flankingBonus).toBe(0);
        },
      ),
      FC_OPTS,
    );
  });

  it("enforces ranged exclusion, Improved Uncanny Dodge level+4 bypass, Outflank, and one-step flank soundness", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 0, max: 25 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (iudLvl, rogueLvl, aOutflank, bOutflank, soloTactics) => {
          const target = makeHostileToken({
            id: "barbarian",
            x: 5,
            y: 5,
            improvedUncannyDodgeLevel: iudLvl,
          });
          const attacker = makeAllyToken({
            id: "rogue",
            x: 4,
            y: 5,
            attackerFlankingClassLevel: rogueLvl,
            hasOutflank: aOutflank,
            hasSoloTactics: soloTactics,
          });
          const ally = makeAllyToken({
            id: "fighter",
            x: 6,
            y: 5,
            hasOutflank: bOutflank,
          });

          // Ranged attacks NEVER flank regardless of opposite-side allies
          const ranged = evaluateFlanking(attacker, target, [ally], { attackKind: "ranged" });
          expect(ranged.isFlanking).toBe(false);

          // Improved Uncanny Dodge bypassed strictly when rogueLvl >= iudLvl + 4
          const melee = evaluateFlanking(attacker, target, [ally], { attackKind: "melee" });
          const expectedBypass = rogueLvl >= iudLvl + 4;
          expect(melee.isFlanking).toBe(expectedBypass);
          if (expectedBypass) {
            const expectedOutflank = aOutflank && (bOutflank || soloTactics);
            expect(melee.outflankActive).toBe(expectedOutflank);
            expect(melee.flankingBonus).toBe(expectedOutflank ? 4 : 2);
          }
        },
      ),
      FC_OPTS,
    );

    // Soundness of findBestOneStepFlankSquare
    fc.assert(
      fc.property(
        fc.integer({ min: -2, max: 2 }),
        fc.integer({ min: -2, max: 2 }),
        fc.integer({ min: -2, max: 2 }),
        fc.integer({ min: -2, max: 2 }),
        (adx, ady, bdx, bdy) => {
          const target = makeHostileToken({ id: "t", x: 5, y: 5 });
          const attacker = makeAllyToken({ id: "a", x: 5 + adx, y: 5 + ady });
          const ally = makeAllyToken({ id: "b", x: 5 + bdx, y: 5 + bdy });
          const cand = findBestOneStepFlankSquare(attacker, target, [ally]);
          if (cand !== null) {
            // Must be strictly 1 square away (5-ft step)
            expect(Math.max(Math.abs(cand.square.x - attacker.x), Math.abs(cand.square.y - attacker.y))).toBe(1);
            // Must not overlap target or ally
            expect(cand.square).not.toEqual({ x: target.x, y: target.y });
            expect(cand.square).not.toEqual({ x: ally.x, y: ally.y });
            // Stepping there MUST flank
            const after = evaluateFlanking({ ...attacker, x: cand.square.x, y: cand.square.y }, target, [ally]);
            expect(after.isFlanking).toBe(true);
            expect(after.flankingBonus).toBe(cand.bonus);
          }
        },
      ),
      FC_OPTS,
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  2. Reach Dead-Zones, 1-2-1-2 Metric & Size Scaling Fuzzing                */
/* -------------------------------------------------------------------------- */

describe("Fuzz 2 — Reach Dead-Zones, 1-2-1-2 Metric & Size Scaling (tactical-overlays.ts)", () => {
  it("satisfies PF1e 1-2-1-2 distance symmetry, translation invariance, and exact formula", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -30, max: 30 }),
        fc.integer({ min: -30, max: 30 }),
        fc.integer({ min: -30, max: 30 }),
        fc.integer({ min: -30, max: 30 }),
        fc.integer({ min: -20, max: 20 }),
        fc.integer({ min: -20, max: 20 }),
        (ax, ay, bx, by, sx, sy) => {
          const a = { x: ax, y: ay };
          const b = { x: bx, y: by };
          const d = measurePf1DistanceFt(a, b);
          const dx = Math.abs(ax - bx);
          const dy = Math.abs(ay - by);
          const expected = (Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2)) * 5;

          expect(d).toBe(expected);
          expect(d).toBe(measurePf1DistanceFt(b, a));
          expect(d % 5).toBe(0);
          expect(d).toBe(measurePf1DistanceFt({ x: ax + sx, y: ay + sy }, { x: bx + sx, y: by + sy }));
        },
      ),
      FC_OPTS,
    );
  });

  it("enforces Medium reach-weapon 10-ft ring with 5-ft dead zone and Large Tall 15-20-ft ring with 10-ft dead zone", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -20, max: 20 }),
        fc.integer({ min: -20, max: 20 }),
        (x, y) => {
          // 1. Medium reach weapon: 10 ft reach, 5 ft inner dead zone
          const medToken = makeAllyToken({ id: "med-rch", x, y, size: "med", isReachWeapon: true });
          const medRing = computeReachRing(medToken);
          expect(medRing.maxReachFt).toBe(10);
          expect(medRing.deadZoneMaxFt).toBe(5);
          expect(medRing.isDonut).toBe(true);
          expect(medRing.deadZoneSquares).toHaveLength(8);
          expect(medRing.threatenedSquares).toHaveLength(16);
          // All 8 adjacent 5-ft squares are dead-zone, never threatened
          for (let dx = -1; dx <= 1; dx += 1) {
            for (let dy = -1; dy <= 1; dy += 1) {
              if (dx === 0 && dy === 0) {
                expect(medRing.threatenedKeySet.has(`${x},${y}`)).toBe(false);
                expect(medRing.deadZoneKeySet.has(`${x},${y}`)).toBe(false);
              } else {
                expect(medRing.deadZoneKeySet.has(`${x + dx},${y + dy}`)).toBe(true);
                expect(medRing.threatenedKeySet.has(`${x + dx},${y + dy}`)).toBe(false);
              }
            }
          }
          // All 4 CRB p. 193 10-ft diagonal corners ARE threatened
          for (const [cx, cy] of [[-2, -2], [2, -2], [-2, 2], [2, 2]] as const) {
            expect(medRing.threatenedKeySet.has(`${x + cx},${y + cy}`)).toBe(true);
          }

          // 2. Large Tall reach weapon: 15-20 ft threatened ring, 10-ft inner dead zone
          const lgToken = makeAllyToken({
            id: "lg-rch",
            x,
            y,
            size: "lg",
            stature: "tall",
            isReachWeapon: true,
          });
          const lgRing = computeReachRing(lgToken);
          const lgNatural = computeReachRing(makeAllyToken({ id: "lg-nat", x, y, size: "lg", stature: "tall" }));
          expect(lgRing.maxReachFt).toBe(20);
          expect(lgRing.deadZoneMaxFt).toBe(10);
          expect(lgRing.isDonut).toBe(true);
          // Dead zone equals Large Tall natural 10-ft reach (32 squares)
          expect(lgRing.deadZoneSquares).toHaveLength(32);
          expect(lgRing.deadZoneKeySet).toEqual(lgNatural.threatenedKeySet);
          // Threatened squares are strictly in 15-20 ft range outside the 10-ft dead zone
          const lgFp = getTokenFootprint(lgToken);
          for (const sq of lgRing.threatenedSquares) {
            expect(isSquareWithinReachFt(lgFp, sq, 20)).toBe(true);
            expect(isSquareWithinReachFt(lgFp, sq, 10)).toBe(false);
            const dist = measurePf1DistanceFt(
              {
                x: Math.min(Math.max(sq.x, lgFp.minX), lgFp.maxX - 1),
                y: Math.min(Math.max(sq.y, lgFp.minY), lgFp.maxY - 1),
              },
              sq,
            );
            expect(dist).toBeGreaterThanOrEqual(15);
            expect(dist).toBeLessThanOrEqual(20);
          }
        },
      ),
      FC_OPTS,
    );
  });

  it("fills the entire dead zone whenever an adjacent backup weapon or natural attack is present (with or without explicit minReachFt)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -10, max: 10 }),
        fc.integer({ min: -10, max: 10 }),
        arbReachableSize,
        arbStature,
        fc.constantFrom<
          "armor-spikes" | "bite" | "short-haft" | "threatens-adjacent" | "source-list"
        >("armor-spikes", "bite", "short-haft", "threatens-adjacent", "source-list"),
        fc.constantFrom(...ADJACENT_BACKUP_SOURCES),
        fc.boolean(),
        (x, y, size, stature, backupMode, sourceKind, passExplicitMinReach) => {
          const naturalReach = stature === "long" ? NATURAL_REACH_LONG_FT[size] : NATURAL_REACH_TALL_FT[size];
          const baseReachToken = makeAllyToken({
            id: "reach-only",
            x,
            y,
            size,
            stature,
            isReachWeapon: true,
          });
          const noBackup = computeReachRing(baseReachToken);
          expect(noBackup.deadZoneMaxFt).toBe(naturalReach);
          expect(noBackup.isDonut).toBe(true);

          const backupPatch: Partial<TacticalToken> =
            backupMode === "armor-spikes"
              ? { hasArmorSpikes: true }
              : backupMode === "bite"
                ? { hasBite: true }
                : backupMode === "short-haft"
                  ? { hasShortHaft: true }
                  : backupMode === "threatens-adjacent"
                    ? { threatensAdjacent: true }
                    : { adjacentThreatSources: [sourceKind] };

          const withBackup = computeReachRing({
            ...baseReachToken,
            ...(passExplicitMinReach ? { minReachFt: naturalReach } : {}),
            ...backupPatch,
          });

          expect(withBackup.deadZoneMaxFt).toBe(0);
          expect(withBackup.deadZoneSquares).toHaveLength(0);
          expect(withBackup.isDonut).toBe(false);
          expect(withBackup.maxReachFt).toBe(noBackup.maxReachFt);

          // Threatened set with backup === exact union of reach-only threatened + dead-zone squares
          const expectedUnion = new Set<string>([
            ...noBackup.threatenedKeySet,
            ...noBackup.deadZoneKeySet,
          ]);
          expect(withBackup.threatenedKeySet).toEqual(expectedUnion);
        },
      ),
      FC_OPTS,
    );
  });

  it("extends outer reach by +5 ft on active turn with Lunge WITHOUT shrinking or altering the inner dead zone", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -10, max: 10 }),
        fc.integer({ min: -10, max: 10 }),
        arbReachableSize,
        arbStature,
        fc.boolean(),
        (x, y, size, stature, isReachWeapon) => {
          const baseToken = makeAllyToken({
            id: "lunge-tok",
            x,
            y,
            size,
            stature,
            isReachWeapon,
          });
          const normal = computeReachRing(baseToken, { offTurnOnly: false });
          const lunging = computeReachRing({ ...baseToken, lunge: true }, { offTurnOnly: false });
          const lungingOffTurn = computeReachRing({ ...baseToken, lunge: true }, { offTurnOnly: true });

          // Active turn Lunge: +5 ft outer reach, IDENTICAL inner dead zone!
          expect(lunging.lungeApplied).toBe(true);
          expect(lunging.maxReachFt).toBe(normal.maxReachFt + 5);
          expect(lunging.deadZoneMaxFt).toBe(normal.deadZoneMaxFt);
          expect(lunging.deadZoneKeySet).toEqual(normal.deadZoneKeySet);

          // Every previously threatened square remains threatened, and new squares are strictly added
          for (const key of normal.threatenedKeySet) {
            expect(lunging.threatenedKeySet.has(key)).toBe(true);
          }
          expect(lunging.threatenedSquares.length).toBeGreaterThan(normal.threatenedSquares.length);

          // Off-turn Lunge has ZERO effect (CRB p. 130)
          expect(lungingOffTurn.lungeApplied).toBe(false);
          expect(lungingOffTurn.maxReachFt).toBe(normal.maxReachFt);
          expect(lungingOffTurn.threatenedKeySet).toEqual(normal.threatenedKeySet);
          expect(lungingOffTurn.deadZoneKeySet).toEqual(normal.deadZoneKeySet);
        },
      ),
      FC_OPTS,
    );
  });

  it("guarantees footprint exclusion, threatened/dead-zone disjointness, translation invariance, and non-threat for blinded/incapacitated/Tiny tokens", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -15, max: 15 }),
        fc.integer({ min: -15, max: 15 }),
        fc.integer({ min: -10, max: 10 }),
        fc.integer({ min: -10, max: 10 }),
        arbSize,
        arbStature,
        fc.boolean(),
        fc.option(fc.constantFrom(...NON_THREATENING_FLANK_CONDITIONS), { nil: undefined }),
        (x, y, shiftX, shiftY, size, stature, isReachWeapon, cond) => {
          const tok = makeAllyToken({
            id: "tok",
            x,
            y,
            size,
            stature,
            isReachWeapon,
            ...(cond ? { conditions: [cond] } : {}),
          });
          const ring = computeReachRing(tok);
          const shifted = computeReachRing({ ...tok, x: x + shiftX, y: y + shiftY });

          // Footprint size matches CRB Table 8-4
          expect(ring.footprint.width).toBe(SIZE_FOOTPRINT_SQUARES[size]);
          expect(ring.footprint.height).toBe(SIZE_FOOTPRINT_SQUARES[size]);

          // Disjointness & no self-footprint squares
          const ownKeys = new Set(getTokenOccupiedSquares(tok).map((sq) => `${sq.x},${sq.y}`));
          for (const key of ring.threatenedKeySet) {
            expect(ring.deadZoneKeySet.has(key)).toBe(false);
            expect(ownKeys.has(key)).toBe(false);
          }
          for (const key of ring.deadZoneKeySet) {
            expect(ownKeys.has(key)).toBe(false);
          }

          // Translation invariance
          expect(shifted.threatenedSquares.length).toBe(ring.threatenedSquares.length);
          expect(shifted.deadZoneSquares.length).toBe(ring.deadZoneSquares.length);

          // Blinded/incapacitated or Fine/Dim/Tiny with no bonus never threaten
          if (cond || ZERO_REACH_SIZES.includes(size)) {
            expect(ring.canThreaten).toBe(false);
            expect(ring.threatenedSquares).toHaveLength(0);
          }
        },
      ),
      FC_OPTS,
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  3. Movement AoO Rules & Drag Movement Planner Fuzzing                     */
/* -------------------------------------------------------------------------- */

describe("Fuzz 3 — Movement AoO Rules & Drag Planner (tactical-overlays.ts & drag-movement-planner.ts)", () => {
  it("never provokes AoOs on any valid 5-foot step (both previewMovementAoOs and buildDragMovementPlan)", () => {
    const arbEnemy = fc.record({
      dx: fc.integer({ min: -3, max: 3 }),
      dy: fc.integer({ min: -3, max: 3 }),
      size: arbSmallSize,
      isReachWeapon: fc.boolean(),
      hasArmorSpikes: fc.boolean(),
      hasCombatReflexes: fc.boolean(),
      dexMod: fc.integer({ min: 0, max: 6 }),
      cmd: fc.integer({ min: 10, max: 35 }),
      invisible: fc.boolean(),
    });

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 0, max: 10 }),
        arbStepDelta,
        fc.array(arbEnemy, { minLength: 1, maxLength: 5 }),
        (mx, my, delta, rawEnemies) => {
          const mover = makeAllyToken({ id: "mover", x: mx, y: my, size: "med" });
          const dest: GridCoord = { x: mx + delta.x, y: my + delta.y };
          const enemies = rawEnemies.map((e, idx) =>
            makeHostileToken({
              id: `enemy-${idx}`,
              x: mx + e.dx,
              y: my + e.dy,
              size: e.size,
              isReachWeapon: e.isReachWeapon,
              hasArmorSpikes: e.hasArmorSpikes,
              hasCombatReflexes: e.hasCombatReflexes,
              dexMod: e.dexMod,
              cmd: e.cmd,
              invisible: e.invisible,
            }),
          );

          const preview = previewMovementAoOs(mover, [{ x: mx, y: my }, dest], enemies, {
            movementMode: "five-foot-step",
          });
          expect(preview.isValidFiveFootStep).toBe(true);
          expect(preview.provokesAny).toBe(false);
          expect(preview.totalAoOsProvoked).toBe(0);
          expect(preview.provocations).toEqual([]);
          // Zero AoO budget consumed
          for (const enemy of enemies) {
            expect(preview.remainingAoOBudgetByEnemy[enemy.id]).toBe(getRemainingAoOBudget(enemy));
          }

          // When destination does not overlap any enemy footprint, drag planner also classifies as 5-ft step with 0 AoOs
          const destBounds = getTokenFootprint({ ...mover, x: dest.x, y: dest.y });
          const overlapsEnemy = enemies.some((e) => footprintsOverlap(destBounds, getTokenFootprint(e)));
          if (!overlapsEnemy) {
            const plan = buildDragMovementPlan({
              mover,
              path: [{ x: mx, y: my }, dest],
              enemies,
              baseSpeedFt: 30,
              privacyMode: "gm",
            });
            expect(plan.mode).toBe("five-foot-step");
            expect(plan.provokingEnemyCount).toBe(0);
            expect(plan.provokingVectors).toEqual([]);
          }
        },
      ),
      FC_OPTS,
    );
  });

  it("Withdraw never provokes from the starting square for visible enemies, but DOES provoke from subsequent threatened squares", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 8 }),
        fc.integer({ min: 2, max: 8 }),
        fc.array(arbStepDelta, { minLength: 2, maxLength: 6 }),
        fc.array(
          fc.record({
            dx: fc.integer({ min: -3, max: 3 }),
            dy: fc.integer({ min: -3, max: 3 }),
            size: fc.constantFrom<SizeKey>("med", "lg"),
            isReachWeapon: fc.boolean(),
            hasArmorSpikes: fc.boolean(),
            cmd: fc.integer({ min: 12, max: 30 }),
          }),
          { minLength: 1, maxLength: 4 },
        ),
        (mx, my, deltas, rawEnemies) => {
          const mover = makeAllyToken({ id: "mover", x: mx, y: my, size: "med" });
          const path = buildStepPath({ x: mx, y: my }, deltas);
          const enemies = rawEnemies.map((e, idx) =>
            makeHostileToken({
              id: `e-${idx}`,
              x: mx + e.dx,
              y: my + e.dy,
              size: e.size,
              isReachWeapon: e.isReachWeapon,
              hasArmorSpikes: e.hasArmorSpikes,
              cmd: e.cmd,
              invisible: false,
              unseenByMover: false,
            }),
          );

          const withdraw = previewMovementAoOs(mover, path, enemies, {
            movementMode: "withdraw",
            // Pass only mover so unrelated enemies don't add soft cover in this pure-reach check?
            // No, keep default creatures so soft cover matches drag planner!
          });

          // Invariant 1: Step 0 NEVER provokes from any visible enemy during Withdraw
          for (const prov of withdraw.provocations) {
            expect(prov.stepIndex).toBeGreaterThanOrEqual(1);
          }

          // Invariant 2: Compare against normal movement on the sub-path starting at step 1!
          // Since step 0 is protected and does not consume any enemy's one-per-move slot,
          // Withdraw provocations on steps 1..n-2 MUST match normal movement on path.slice(1)!
          const tailNormal = previewMovementAoOs(
            { ...mover, x: path[1]!.x, y: path[1]!.y },
            path.slice(1),
            enemies,
            { movementMode: "normal" },
          );
          expect(withdraw.totalAoOsProvoked).toBe(tailNormal.totalAoOsProvoked);
          expect(withdraw.provokesAny).toBe(tailNormal.provokesAny);
          const withdrawIds = withdraw.provocations.flatMap((p) => p.enemies.map((e) => e.enemyId)).sort();
          const tailIds = tailNormal.provocations.flatMap((p) => p.enemies.map((e) => e.enemyId)).sort();
          expect(withdrawIds).toEqual(tailIds);

          // Invariant 3: buildDragMovementPlan with withdrawActive: true agrees on provokingEnemyCount
          const dragPlan = buildDragMovementPlan({
            mover,
            path,
            enemies,
            withdrawActive: true,
            privacyMode: "gm",
          });
          expect(dragPlan.mode).toBe("withdraw");
          expect(dragPlan.provokingEnemyCount).toBe(withdraw.totalAoOsProvoked);
          expect(dragPlan.pathHighlights.some((h) => h.stepIndex === 0 && h.kind === "provoking")).toBe(false);
        },
      ),
      FC_OPTS,
    );
  });

  it("provokes at most once per threatening enemy per movement action (even with Combat Reflexes & multi-exit paths)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 8 }),
        fc.integer({ min: 2, max: 8 }),
        fc.array(arbStepDelta, { minLength: 1, maxLength: 10 }),
        fc.array(
          fc.record({
            dx: fc.integer({ min: -3, max: 3 }),
            dy: fc.integer({ min: -3, max: 3 }),
            size: fc.constantFrom<SizeKey>("med", "lg", "huge"),
            isReachWeapon: fc.boolean(),
            hasArmorSpikes: fc.boolean(),
            hasCombatReflexes: fc.boolean(),
            dexMod: fc.integer({ min: 0, max: 8 }),
            aoosUsedThisRound: fc.integer({ min: 0, max: 4 }),
            isFlatFooted: fc.boolean(),
            cmd: fc.integer({ min: 10, max: 40 }),
            condition: fc.option(fc.constantFrom("blinded", "helpless", "stunned", "pinned"), { nil: undefined }),
          }),
          { minLength: 1, maxLength: 5 },
        ),
        fc.constantFrom<"normal" | "withdraw">("normal", "withdraw"),
        (mx, my, deltas, rawEnemies, movementMode) => {
          const mover = makeAllyToken({ id: "mover", x: mx, y: my, size: "med" });
          const path = buildStepPath({ x: mx, y: my }, deltas);
          const enemies = rawEnemies.map((e, idx) =>
            makeHostileToken({
              id: `foe-${idx}`,
              x: mx + e.dx,
              y: my + e.dy,
              size: e.size,
              isReachWeapon: e.isReachWeapon,
              hasArmorSpikes: e.hasArmorSpikes,
              hasCombatReflexes: e.hasCombatReflexes,
              dexMod: e.dexMod,
              aoosUsedThisRound: e.aoosUsedThisRound,
              isFlatFooted: e.isFlatFooted,
              cmd: e.cmd,
              ...(e.condition ? { conditions: [e.condition] } : {}),
            }),
          );

          const res = previewMovementAoOs(mover, path, enemies, { movementMode });

          // Every enemy provokes AT MOST ONCE across the entire movement action
          const seen = new Set<string>();
          for (const prov of res.provocations) {
            for (const det of prov.enemies) {
              expect(seen.has(det.enemyId)).toBe(false);
              seen.add(det.enemyId);
              expect(det.remainingAoOsBefore).toBeGreaterThanOrEqual(1);
              expect(det.remainingAoOsAfter).toBe(det.remainingAoOsBefore - 1);
            }
          }
          expect(res.totalAoOsProvoked).toBe(seen.size);

          // Budget decrements by 0 or 1; 0-budget, flat-footed (no CR), and blinded/incapacitated foes NEVER provoke
          for (const enemy of enemies) {
            const before = getRemainingAoOBudget(enemy);
            const after = res.remainingAoOBudgetByEnemy[enemy.id] ?? 0;
            expect(before - after).toBeGreaterThanOrEqual(0);
            expect(before - after).toBeLessThanOrEqual(1);
            if (before === 0 || (enemy.conditions && enemy.conditions.length > 0)) {
              expect(seen.has(enemy.id)).toBe(false);
            }
          }
        },
      ),
      FC_OPTS,
    );
  });

  it("enforces exact CRB p. 87 Acrobatics DC math (half/full speed, +2 per extra foe, +5 through space) and strict player-mode CMD privacy", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 10, max: 40 }),
        fc.integer({ min: 10, max: 40 }),
        fc.constantFrom<"half" | "full">("half", "full"),
        fc.integer({ min: 10, max: 40 }).filter((v) => v % 5 === 0),
        fc.integer({ min: 2, max: 6 }),
        fc.boolean(),
        (cmd1, cmd2, acroState, baseSpeedFt, moveSquares, passThroughSecond) => {
          const mover = makeAllyToken({ id: "rogue", x: 0, y: 0 });
          const path = expandSparseGridPath([{ x: 0, y: 0 }, { x: moveSquares, y: 0 }]);
          // Guard 1 threatens (0,0) and (1,0) from (0,1); Guard 2 sits at (2,0) if passThroughSecond else (2,1)
          const guard1 = makeHostileToken({ id: "g1", name: "Guard 1", x: 0, y: 1, cmd: cmd1 });
          const guard2 = makeHostileToken({
            id: "g2",
            name: "Guard 2",
            x: 2,
            y: passThroughSecond ? 0 : 1,
            cmd: cmd2,
          });
          // Hidden secret assassin must NEVER leak into player or GM drag plans
          const secretAssassin = makeHostileToken({
            id: "secret",
            name: "Secret Assassin",
            x: 1,
            y: -1,
            cmd: 39,
            rawDisposition: -2,
          });

          const gmPlan = buildDragMovementPlan({
            mover,
            path,
            enemies: [guard1, guard2, secretAssassin],
            baseSpeedFt,
            acrobaticsState: acroState,
            privacyMode: "gm",
          });
          const playerPlan = buildDragMovementPlan({
            mover,
            path,
            enemies: [guard1, guard2, secretAssassin],
            baseSpeedFt,
            acrobaticsState: acroState,
            privacyMode: "player",
          });

          const expectedFullSpeed = acroState === "full" || gmPlan.totalDistanceFt > baseSpeedFt / 2;
          expect(gmPlan.mode).toBe(expectedFullSpeed ? "acrobatics-full" : "acrobatics-half");
          expect(playerPlan.mode).toBe(gmPlan.mode);

          // Secret enemy NEVER appears in perimeters, vectors, or Acrobatics checks
          expect(gmPlan.threatPerimeters.some((p) => p.enemyId === "secret")).toBe(false);
          expect(playerPlan.threatPerimeters.some((p) => p.enemyId === "secret")).toBe(false);
          expect(gmPlan.acrobaticsChecks.some((c) => c.enemyId === "secret")).toBe(false);

          // GM mode exact CRB p. 87 DC formula: CMD + (throughSpace ? 5 : 0) + idx * 2 + (fullSpeed ? 10 : 0)
          gmPlan.acrobaticsChecks.forEach((chk, idx) => {
            const baseCmd = chk.enemyId === "g1" ? cmd1 : cmd2;
            const expectedDc = baseCmd + (chk.throughEnemySpace ? 5 : 0) + idx * 2 + (expectedFullSpeed ? 10 : 0);
            expect(chk.dc).toBe(expectedDc);
            expect(chk.authoritativeDc).toBe(expectedDc);
          });

          // Player mode zero-wire privacy: dc is strictly null, authoritativeDc omitted
          for (const chk of playerPlan.acrobaticsChecks) {
            expect(chk.dc).toBeNull();
            expect(chk.authoritativeDc).toBeUndefined();
          }
          expect(playerPlan.modeLabel).not.toMatch(/DC \d+/);
        },
      ),
      FC_OPTS,
    );
  });

  it("detects through-enemy-space CMD + 5 in previewMovementAoOs even when first leaving an outer 10-ft reach square", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 12, max: 35 }),
        fc.boolean(),
        (cmd, fullSpeed) => {
          // Large ogre at (4..5, 2..3) has 10-ft natural reach (threatens x=2 and x=3).
          // Mover starts at (2,2) [outer reach], steps to (3,2) [inner reach], then enters (4,2) [ogre's space], exiting at (6,2).
          const mover = makeAllyToken({ id: "rogue", x: 2, y: 2 });
          const ogre = makeHostileToken({ id: "ogre", x: 4, y: 2, size: "lg", stature: "tall", cmd });
          const path = expandSparseGridPath([{ x: 2, y: 2 }, { x: 6, y: 2 }]);

          const preview = previewMovementAoOs(mover, path, [ogre], {
            movementMode: "normal",
            acrobaticsFullSpeed: fullSpeed,
          });
          const dragPlan = buildDragMovementPlan({
            mover,
            path,
            enemies: [ogre],
            acrobaticsState: fullSpeed ? "full" : "half",
            baseSpeedFt: 60,
            privacyMode: "gm",
          });

          expect(preview.totalAoOsProvoked).toBe(1);
          const expectedDc = cmd + 5 + (fullSpeed ? 10 : 0);
          expect(preview.provocations[0]!.throughEnemySpace).toBe(true);
          expect(preview.provocations[0]!.acrobaticsDc).toBe(expectedDc);
          expect(dragPlan.acrobaticsChecks[0]!.throughEnemySpace).toBe(true);
          expect(dragPlan.acrobaticsChecks[0]!.dc).toBe(expectedDc);
        },
      ),
      FC_OPTS,
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  4. Combat Maneuver Bonus Inheritance Fuzzing                              */
/* -------------------------------------------------------------------------- */

describe("Fuzz 4 — Combat Maneuver Inheritance (maneuver-inheritance.ts)", () => {
  const arbEligibleWeaponFeat: fc.Arbitrary<ManeuverBonusItem> = fc.record({
    label: fc.constantFrom(
      "Weapon Focus",
      "Weapon Focus (Guisarme)",
      "Greater Weapon Focus",
      "Weapon Training",
      "Bane",
      "Bane (Humanoids)",
      "feat:weapon-focus",
    ),
    value: fc.integer({ min: 1, max: 4 }),
  });

  const arbDamageOnlyWeaponFeat: fc.Arbitrary<ManeuverBonusItem> = fc.record({
    label: fc.constantFrom(
      "Weapon Specialization",
      "Greater Weapon Specialization",
      "feat:weapon-specialization",
      "Deadly Aim",
      "Piranha Strike",
      "Power Attack Damage",
      "Vital Strike",
    ),
    value: fc.integer({ min: 1, max: 6 }),
  });

  const arbGeneralBonusItem: fc.Arbitrary<ManeuverBonusItem> = fc.record({
    label: fc.constantFrom("Haste", "Inspire Courage", "Flanking", "Prayer", "Bless", "Heroism"),
    value: fc.integer({ min: -4, max: 6 }),
  });

  it("weapon-based maneuvers (Trip, Disarm, Sunder) inherit enhancement, Weapon Focus, Bane, and reject damage-only feats", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...WEAPON_MANEUVERS),
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: -4, max: 12 }),
        fc.integer({ min: -8, max: 8 }),
        fc.integer({ min: -5, max: 10 }),
        fc.array(arbGeneralBonusItem, { minLength: 0, maxLength: 4 }),
        fc.integer({ min: 1, max: 5 }),
        fc.array(arbEligibleWeaponFeat, { minLength: 1, maxLength: 4 }),
        fc.array(arbDamageOnlyWeaponFeat, { minLength: 0, maxLength: 3 }),
        fc.boolean(),
        (
          maneuver,
          bab,
          abilityMod,
          sizeMod,
          generalBonus,
          generalBonuses,
          weaponEnhancement,
          eligibleFeats,
          damageOnlyFeats,
          hasDisarmTrait,
        ) => {
          const allWeaponFeats = [...eligibleFeats, ...damageOnlyFeats];
          const sumEligibleFeats = eligibleFeats.reduce((s, f) => s + f.value, 0);
          const sumDamageOnlyFeats = damageOnlyFeats.reduce((s, f) => s + f.value, 0);
          const sumGeneralItems = generalBonuses.reduce((s, f) => s + f.value, 0);

          const res = evaluateManeuverBonuses({
            maneuver,
            bab,
            abilityMod,
            sizeMod,
            generalBonus,
            generalBonuses,
            weaponUsed: true,
            weaponTraits: hasDisarmTrait ? ["disarm", "trip"] : [],
            weaponEnhancement,
            weaponFeats: allWeaponFeats,
            allowExplicitWeaponTraitInheritance: true,
          });

          const expectedTraitBonus = maneuver === "disarm" && hasDisarmTrait ? 2 : 0;
          const expectedBase = bab + abilityMod + sizeMod;
          const expectedGeneral = generalBonus + sumGeneralItems;
          const expectedWeapon = weaponEnhancement + sumEligibleFeats + expectedTraitBonus;

          expect(res.isWeaponManeuver).toBe(true);
          expect(res.weaponBonusApplies).toBe(true);
          expect(res.weaponEnhancementApplied).toBe(weaponEnhancement);
          expect(res.weaponFeatBonusApplied).toBe(sumEligibleFeats);
          expect(res.weaponTraitBonusApplied).toBe(expectedTraitBonus);
          expect(res.weaponBonusApplied).toBe(expectedWeapon);
          expect(res.rejectedWeaponBonus).toBe(sumDamageOnlyFeats);
          expect(res.total).toBe(expectedBase + expectedGeneral + expectedWeapon);

          // Conservation: applied + rejected === total weapon inputs + trait bonus
          expect(res.weaponBonusApplied + res.rejectedWeaponBonus).toBe(
            weaponEnhancement + sumEligibleFeats + sumDamageOnlyFeats + expectedTraitBonus,
          );

          // If weapon is NOT used, ZERO weapon bonuses apply
          const unarmed = evaluateManeuverBonuses({
            maneuver,
            bab,
            abilityMod,
            sizeMod,
            generalBonus,
            generalBonuses,
            weaponUsed: false,
            weaponEnhancement,
            weaponFeats: allWeaponFeats,
          });
          expect(unarmed.weaponBonusApplies).toBe(false);
          expect(unarmed.weaponBonusApplied).toBe(0);
          expect(unarmed.total).toBe(expectedBase + expectedGeneral);
        },
      ),
      FC_OPTS,
    );
  });

  it("non-weapon maneuvers (Grapple, Bull Rush, Overrun, Dirty Trick, Drag, Reposition, Steal) NEVER leak weapon-only bonuses", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...NON_WEAPON_MANEUVERS),
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: -4, max: 12 }),
        fc.integer({ min: -8, max: 8 }),
        fc.integer({ min: -5, max: 10 }),
        fc.array(arbGeneralBonusItem, { minLength: 0, maxLength: 4 }),
        fc.integer({ min: 1, max: 7 }),
        fc.array(arbEligibleWeaponFeat, { minLength: 1, maxLength: 4 }),
        fc.array(arbDamageOnlyWeaponFeat, { minLength: 0, maxLength: 2 }),
        (
          maneuver,
          bab,
          abilityMod,
          sizeMod,
          generalBonus,
          generalBonuses,
          weaponEnhancement,
          eligibleFeats,
          damageOnlyFeats,
        ) => {
          const weaponFeats = [...eligibleFeats, ...damageOnlyFeats];
          const sumGeneralItems = generalBonuses.reduce((s, f) => s + f.value, 0);

          // 1. Default strict mode: weapon bonuses NEVER apply even with weaponUsed: true & weaponTraits
          const strictWithWeapon = evaluateManeuverBonuses({
            maneuver,
            bab,
            abilityMod,
            sizeMod,
            generalBonus,
            generalBonuses,
            weaponUsed: true,
            weaponTraits: ["trip", "disarm", maneuver],
            weaponEnhancement,
            weaponFeats,
          });
          const baselineNoWeapon = evaluateManeuverBonuses({
            maneuver,
            bab,
            abilityMod,
            sizeMod,
            generalBonus,
            generalBonuses,
            weaponUsed: false,
            weaponEnhancement: 0,
            weaponFeats: [],
          });

          expect(strictWithWeapon.isWeaponManeuver).toBe(false);
          expect(strictWithWeapon.weaponBonusApplies).toBe(false);
          expect(strictWithWeapon.weaponEnhancementApplied).toBe(0);
          expect(strictWithWeapon.weaponFeatBonusApplied).toBe(0);
          expect(strictWithWeapon.weaponBonusApplied).toBe(0);
          expect(strictWithWeapon.total).toBe(baselineNoWeapon.total);
          expect(strictWithWeapon.total).toBe(bab + abilityMod + sizeMod + generalBonus + sumGeneralItems);

          // 2. Unified resolver (`resolveCombatManeuver`): a weapon with only Trip/Disarm traits NEVER leaks into Grapple/Bull Rush/etc.
          const resolvedNoMatchingTrait = resolveCombatManeuver({
            maneuver,
            bab,
            strMod: abilityMod,
            dexMod: abilityMod - 2,
            sizeMod,
            generalBonus,
            generalBonuses,
            weaponUsed: true,
            weaponTraits: ["trip", "disarm"],
            weaponEnhancement,
            weaponFeats,
          })!;
          const resolvedBare = resolveCombatManeuver({
            maneuver,
            bab,
            strMod: abilityMod,
            dexMod: abilityMod - 2,
            sizeMod,
            generalBonus,
            generalBonuses,
            weaponUsed: false,
            weaponEnhancement: 0,
            weaponFeats: [],
          })!;

          expect(resolvedNoMatchingTrait.weaponInheritance?.weaponBonusApplies).toBe(false);
          expect(resolvedNoMatchingTrait.weaponInheritance?.weaponBonusApplied).toBe(0);
          expect(resolvedNoMatchingTrait.checkTotal).toBe(resolvedBare.checkTotal);

          // 3. Explicit weapon-trait special feature (e.g. Mancatcher `grapple`): DOES inherit when trait matches!
          const resolvedWithMatchingTrait = resolveCombatManeuver({
            maneuver,
            bab,
            strMod: abilityMod,
            dexMod: abilityMod - 2,
            sizeMod,
            generalBonus,
            generalBonuses,
            weaponUsed: true,
            weaponTraits: [maneuver],
            weaponEnhancement,
            weaponFeats: eligibleFeats,
          })!;
          const expectedExtra = weaponEnhancement + eligibleFeats.reduce((s, f) => s + f.value, 0);
          expect(resolvedWithMatchingTrait.weaponInheritance?.weaponBonusApplies).toBe(true);
          expect(resolvedWithMatchingTrait.checkTotal).toBe(resolvedBare.checkTotal + expectedExtra);
        },
      ),
      FC_OPTS,
    );
  });

  it("maintains breakdown-to-checkTotal conservation, FAQ double-Dex guard, situational penalties, and Trip leg-count CMD across all 12 maneuvers", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_TWELVE_COMBAT_MANEUVERS),
        fc.constantFrom<"paizo_1pp" | "eitr_2021">("paizo_1pp", "eitr_2021"),
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: -3, max: 10 }),
        fc.integer({ min: -3, max: 10 }),
        fc.integer({ min: -8, max: 8 }),
        arbSize,
        fc.integer({ min: -4, max: 8 }),
        fc.array(arbGeneralBonusItem, { minLength: 0, maxLength: 3 }),
        fc.boolean(),
        fc.boolean(),
        fc.integer({ min: 0, max: 5 }),
        fc.array(arbEligibleWeaponFeat, { minLength: 0, maxLength: 2 }),
        fc.subarray(["agile-maneuvers", "weapon-finesse", "furys-fall", "improved-trip", "greater-trip", "deft-maneuvers", "powerful-maneuvers"]),
        fc.integer({ min: 0, max: 12 }),
        (
          maneuver,
          rulesetVariant,
          bab,
          strMod,
          dexMod,
          sizeMod,
          actorSize,
          generalBonus,
          generalBonuses,
          weaponUsed,
          weaponFinessable,
          weaponEnhancement,
          weaponFeats,
          ownedFeats,
          aooDamageTaken,
        ) => {
          const res = resolveCombatManeuver({
            maneuver,
            rulesetVariant,
            bab,
            strMod,
            dexMod,
            sizeMod,
            actorSize,
            generalBonus,
            generalBonuses,
            weaponUsed,
            weaponFinessable,
            weaponEnhancement,
            weaponFeats,
            ownedFeats,
            aooDamageTaken,
            bluffTotal: bab + 5,
            targetBaseCmd: 20,
            targetBab: 6,
            targetWisMod: 2,
            targetSenseMotive: 10,
          })!;

          expect(res).not.toBeNull();
          expect(res.original_book_verified).toBe(false);

          // Breakdown items MUST sum identically to checkTotal!
          const breakdownSum = res.breakdown.reduce((acc, item) => acc + item.value, 0);
          expect(breakdownSum).toBe(res.checkTotal);

          // Paizo June 2013 FAQ: Fury's Fall MUST NEVER stack Dex on top of Dex!
          if (res.checkAbility === "dex" && ownedFeats.includes("furys-fall") && maneuver === "trip") {
            expect(res.furysFallApplied).toBe(false);
            expect(res.furysFallBlockedByFaq).toBe(true);
          }

          // AoO damage penalty only applies when the maneuver actually provokes an AoO
          if (!res.provokesAoo) {
            expect(res.aooDamagePenalty).toBe(0);
          } else if (aooDamageTaken > 0) {
            expect(res.aooDamagePenalty).toBe(-aooDamageTaken);
          }
        },
      ),
      FC_OPTS,
    );

    // Trip leg-count CMD monotonicity & legless/flying immunity
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20 }),
        fc.boolean(),
        fc.boolean(),
        (legs, isLegless, isFlyingOrSwimming) => {
          const evalRes = computeTripCmdLegBonus(legs, { isLegless, isFlyingOrSwimming });
          if (isLegless || isFlyingOrSwimming || legs === 0) {
            expect(evalRes.immuneToTrip).toBe(true);
            expect(evalRes.cmdBonus).toBe(0);
          } else {
            expect(evalRes.immuneToTrip).toBe(false);
            expect(evalRes.cmdBonus).toBe(Math.max(0, legs - 2) * 2);
          }
        },
      ),
      FC_OPTS,
    );
  });
});
