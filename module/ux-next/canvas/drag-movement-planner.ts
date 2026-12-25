/**
 * Pure-TS Drag-Time Movement Mode, WotR-Style AoO Visuals & Acrobatics Tumble Planner (Phase C1).
 *
 * Strictly Paizo PF1e 1PP RAW (CRB pp. 87, 189, 193-198):
 * - Classifies dragged grid paths into: `five-foot-step`, `move`, `withdraw`,
 *   `acrobatics-half`, `acrobatics-full`, or `charge`.
 * - Computes exact PF1e CRB p. 87 Acrobatics DCs:
 *   * Moving through threatened squares: enemy CMD.
 *   * Moving through an enemy's occupied space: enemy CMD + 5.
 *   * Each additional enemy beyond the first: +2 cumulative DC.
 *   * Moving at full speed instead of half speed: +10 DC.
 * - Produces cool slate/steel-blue/muted-crimson WotR-style drag visual descriptors
 *   (threatened enemy perimeter outlines, path tile highlights, provoking vector lines)
 *   ONLY for visible, same-level, non-SECRET enemies (zero stealth sonar!).
 * - Respects strict GM Privacy Mode: player views NEVER expose NPC CMD values or Combat Reflexes counts.
 */

import {
  computeReachRing,
  getTokenCenter,
  getTokenFootprint,
  getTokenOccupiedSquares,
  previewMovementAoOs,
  type GridCoord,
  type MovementActionMode,
  type Point2D,
  type TacticalToken,
  type WallSegment,
} from "./tactical-overlays";

export type DragMovementMode =
  | "five-foot-step"
  | "move"
  | "withdraw"
  | "acrobatics-half"
  | "acrobatics-full"
  | "charge";

export type AcrobaticsToggleState = "off" | "half" | "full";

export interface DragEnemyCandidate extends TacticalToken {
  readonly hidden?: boolean;
  readonly visible?: boolean;
  /** Foundry token disposition number (-2 = SECRET). */
  readonly rawDisposition?: number;
  /** Optional scene level ID for Foundry v14 multi-level scenes. */
  readonly levelId?: string | null;
}

export interface DragThreatPerimeter {
  readonly enemyId: string;
  readonly enemyName: string;
  readonly squares: readonly GridCoord[];
  readonly color: number;
  readonly alpha: number;
}

export interface DragPathTileHighlight {
  readonly square: GridCoord;
  readonly stepIndex: number;
  readonly kind: "provoking" | "acrobatics-tumble" | "withdraw-safe" | "charge-lane" | "five-foot-step";
  readonly color: number;
  readonly alpha: number;
  readonly dashed: boolean;
}

export interface DragProvokingVector {
  readonly enemyId: string;
  readonly enemyName: string;
  readonly fromGrid: Point2D;
  readonly toGrid: Point2D;
  readonly fromPx: Point2D;
  readonly toPx: Point2D;
  readonly stepIndex: number;
  readonly throughEnemySpace: boolean;
  readonly color: number;
  readonly alpha: number;
  readonly dashed: boolean;
}

export interface AcrobaticsEnemyCheckPlan {
  readonly enemyId: string;
  readonly enemyName: string;
  readonly throughEnemySpace: boolean;
  /** Exact DC (exposed ONLY to GM; `null` in player privacy mode!). */
  readonly dc: number | null;
  /** Internal DC retained ONLY in GM mode (omitted in player mode to prevent zero-wire CMD leaks). */
  readonly authoritativeDc?: number;
  readonly stepIndex: number;
}

export interface DragMovementPlan {
  readonly mode: DragMovementMode;
  readonly modeLabel: string;
  readonly totalDistanceFt: number;
  readonly provokingEnemyCount: number;
  readonly chargeTargetId: string | null;
  readonly chargeEligible: boolean;
  readonly acrobaticsHalfSpeedExceeded?: boolean;
  readonly threatPerimeters: readonly DragThreatPerimeter[];
  readonly pathHighlights: readonly DragPathTileHighlight[];
  readonly provokingVectors: readonly DragProvokingVector[];
  readonly acrobaticsChecks: readonly AcrobaticsEnemyCheckPlan[];
  readonly acrobaticsRollRequired: boolean;
  /** Expanded per-square grid path corresponding to `stepIndex` values in `pathHighlights` and `acrobaticsChecks`. */
  readonly expandedPath: readonly GridCoord[];
  readonly pathHash: string;
}

export interface DragMovementPlanInput {
  readonly mover: TacticalToken & { readonly levelId?: string | null };
  readonly path: readonly GridCoord[];
  readonly enemies: readonly DragEnemyCandidate[];
  /** Optional non-enemy tokens (allies / neutral obstacles) that obstruct Charge lanes. */
  readonly occupants?: readonly DragEnemyCandidate[];
  readonly walls?: readonly WallSegment[];
  readonly baseSpeedFt?: number;
  readonly withdrawActive?: boolean;
  readonly acrobaticsState?: AcrobaticsToggleState;
  readonly privacyMode?: "player" | "gm";
  readonly gridSizePx?: number;
  readonly difficultTerrain?: boolean;
}

// Strict theme-default palette (zero amber/gold!)
const COLOR_CRIMSON = 0xb54343;
const COLOR_STEEL = 0x6eb8cc;
const COLOR_SLATE = 0x6c8aa5;
const COLOR_GREEN = 0x53c987;

// CRB p. 198: Staggered creatures CAN take a restricted standard-action Charge up to 1x baseSpeedFt!
const CHARGE_BLOCKING_CONDITIONS = new Set([
  "fatigued",
  "exhausted",
  "prone",
  "grappled",
  "pinned",
  "entangled",
  "paralyzed",
  "stunned",
  "dazed",
  "nauseated",
  "helpless",
  "unconscious",
  "dead",
]);

const FIVE_FOOT_STEP_BLOCKING_CONDITIONS = new Set([
  "prone",
  "grappled",
  "pinned",
  "paralyzed",
  "stunned",
  "dazed",
  "nauseated",
  "helpless",
  "unconscious",
  "dead",
  "petrified",
  "cowering",
]);

function isEnemyVisibleToPlanner(
  enemy: DragEnemyCandidate,
  moverLevelId: string | null | undefined,
  privacyMode: "player" | "gm",
): boolean {
  if (moverLevelId && enemy.levelId && enemy.levelId !== moverLevelId) return false;
  if (enemy.rawDisposition === -2) return false; // SECRET token never leaks threat perimeters
  if (privacyMode === "player") {
    if (enemy.hidden === true || enemy.visible === false || enemy.invisible === true || enemy.unseenByMover === true) {
      return false;
    }
  } else {
    // Even for GM preview, skip explicitly hidden tokens unless desired? Keep hidden excluded from drag sonar parity
    if (enemy.hidden === true) return false;
  }
  return true;
}

function computePathDistanceFt(path: readonly GridCoord[]): number {
  if (path.length <= 1) return 0;
  let diagCount = 0;
  let totalFt = 0;
  for (let i = 1; i < path.length; i += 1) {
    const dx = Math.abs(path[i]!.x - path[i - 1]!.x);
    const dy = Math.abs(path[i]!.y - path[i - 1]!.y);
    const diag = Math.min(dx, dy);
    const orth = Math.max(dx, dy) - diag;
    totalFt += orth * 5;
    for (let d = 0; d < diag; d += 1) {
      diagCount += 1;
      totalFt += diagCount % 2 === 0 ? 10 : 5;
    }
  }
  return totalFt;
}

function isStraightLinePath(rawPath: readonly GridCoord[]): boolean {
  if (rawPath.length < 2) return false;
  const pts: GridCoord[] = [{ x: Math.round(rawPath[0]!.x), y: Math.round(rawPath[0]!.y) }];
  for (let i = 1; i < rawPath.length; i += 1) {
    const p = { x: Math.round(rawPath[i]!.x), y: Math.round(rawPath[i]!.y) };
    const prev = pts[pts.length - 1]!;
    if (p.x !== prev.x || p.y !== prev.y) pts.push(p);
  }
  if (pts.length < 2) return false;
  if (pts.length === 2) return true;
  // Evaluate straightness on the ORIGINAL unexpanded segments so non-45° straight Charge rays
  // (e.g. `(0,0) -> (3,1)`) are NOT falsely rejected as staircase turns after grid expansion!
  const dx0 = pts[1]!.x - pts[0]!.x;
  const dy0 = pts[1]!.y - pts[0]!.y;
  for (let i = 2; i < pts.length; i += 1) {
    const dx = pts[i]!.x - pts[i - 1]!.x;
    const dy = pts[i]!.y - pts[i - 1]!.y;
    // Exact collinearity (cross product = 0) AND forward direction (dot product > 0)
    if (dx0 * dy - dy0 * dx !== 0 || dx0 * dx + dy0 * dy <= 0) return false;
  }
  return true;
}

function squaresOverlap(a: readonly GridCoord[], b: readonly GridCoord[]): boolean {
  for (const sa of a) {
    for (const sb of b) {
      if (sa.x === sb.x && sa.y === sb.y) return true;
    }
  }
  return false;
}

function segmentCrossesWall(a: Point2D, b: Point2D, walls: readonly WallSegment[]): boolean {
  const ccw = (p1: Point2D, p2: Point2D, p3: Point2D): number =>
    (p3.y - p1.y) * (p2.x - p1.x) - (p2.y - p1.y) * (p3.x - p1.x);
  for (const w of walls) {
    if (w.blocksLineOfEffect === false) continue;
    const p3: Point2D = { x: w.x1, y: w.y1 };
    const p4: Point2D = { x: w.x2, y: w.y2 };
    const d1 = ccw(a, b, p3);
    const d2 = ccw(a, b, p4);
    const d3 = ccw(p3, p4, a);
    const d4 = ccw(p3, p4, b);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether moving `mover`'s full occupied footprint (`1x1..6x6`) along `path`
 * crosses any solid wall — including every footprint square track, diagonal hard corners
 * (CRB p. 193), and internal footprint straddling.
 */
function sweptFootprintCrossesWall(
  mover: TacticalToken,
  path: readonly GridCoord[],
  walls: readonly WallSegment[],
): boolean {
  if (walls.length === 0 || path.length < 2) return false;
  const fp = getTokenFootprint(mover);
  const start = path[0]!;
  const end = path[path.length - 1]!;

  // 1. Check direct start-to-end ray for every square in the mover's footprint.
  for (let ox = 0; ox < fp.width; ox += 1) {
    for (let oy = 0; oy < fp.height; oy += 1) {
      const a: Point2D = { x: start.x + ox + 0.5, y: start.y + oy + 0.5 };
      const b: Point2D = { x: end.x + ox + 0.5, y: end.y + oy + 0.5 };
      if (segmentCrossesWall(a, b, walls)) return true;
    }
  }

  // 2. Check every adjacent step for every footprint square (including diagonal hard corners and footprint straddling).
  for (let i = 0; i < path.length - 1; i += 1) {
    const cur = path[i]!;
    const nxt = path[i + 1]!;
    const dx = nxt.x - cur.x;
    const dy = nxt.y - cur.y;
    const isDiag = dx !== 0 && dy !== 0;

    for (let ox = 0; ox < fp.width; ox += 1) {
      for (let oy = 0; oy < fp.height; oy += 1) {
        const fromPt: Point2D = { x: cur.x + ox + 0.5, y: cur.y + oy + 0.5 };
        const toPt: Point2D = { x: nxt.x + ox + 0.5, y: nxt.y + oy + 0.5 };
        if (segmentCrossesWall(fromPt, toPt, walls)) return true;
        if (isDiag) {
          // CRB p. 193: Cannot move diagonally past a hard wall corner.
          const orthoX: Point2D = { x: cur.x + dx + ox + 0.5, y: cur.y + oy + 0.5 };
          const orthoY: Point2D = { x: cur.x + ox + 0.5, y: cur.y + dy + oy + 0.5 };
          if (
            segmentCrossesWall(fromPt, orthoX, walls)
            || segmentCrossesWall(orthoX, toPt, walls)
            || segmentCrossesWall(fromPt, orthoY, walls)
            || segmentCrossesWall(orthoY, toPt, walls)
          ) {
            return true;
          }
        }
        // Ensure Large+ footprint never straddles a wall at the entered square.
        if (ox + 1 < fp.width) {
          const rightNeighbor: Point2D = { x: nxt.x + ox + 1.5, y: nxt.y + oy + 0.5 };
          if (segmentCrossesWall(toPt, rightNeighbor, walls)) return true;
        }
        if (oy + 1 < fp.height) {
          const downNeighbor: Point2D = { x: nxt.x + ox + 0.5, y: nxt.y + oy + 1.5 };
          if (segmentCrossesWall(toPt, downNeighbor, walls)) return true;
        }
      }
    }
  }

  return false;
}

/**
 * Expand sparse ruler waypoints (e.g. `[(0,0), (4,0)]`) into every traversed grid square
 * using Chebyshev/Bresenham interpolation so Charge closest-square, occupancy, and AoO checks
 * never skip intermediate squares.
 */
export function expandSparseGridPath(rawPath: readonly GridCoord[]): GridCoord[] {
  if (rawPath.length <= 1) return rawPath.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  const out: GridCoord[] = [{ x: Math.round(rawPath[0]!.x), y: Math.round(rawPath[0]!.y) }];
  for (let i = 1; i < rawPath.length; i += 1) {
    const start = out[out.length - 1]!;
    const end = { x: Math.round(rawPath[i]!.x), y: Math.round(rawPath[i]!.y) };
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    if (steps === 0) continue;
    for (let s = 1; s <= steps; s += 1) {
      const cx = Math.round(start.x + (dx * s) / steps);
      const cy = Math.round(start.y + (dy * s) / steps);
      const prev = out[out.length - 1]!;
      if (cx !== prev.x || cy !== prev.y) {
        out.push({ x: cx, y: cy });
      }
    }
  }
  return out;
}

export function buildDragPathHash(
  moverId: string,
  path: readonly GridCoord[],
  withdrawActive: boolean,
  acrobaticsState: AcrobaticsToggleState,
): string {
  const coords = path.map((p) => `${p.x},${p.y}`).join(";");
  return `${moverId}|${coords}|w:${withdrawActive ? 1 : 0}|a:${acrobaticsState}`;
}

/**
 * Compute the complete WotR-style drag movement plan, Acrobatics tumble DCs, and canvas render descriptors.
 */
export function buildDragMovementPlan(input: DragMovementPlanInput): DragMovementPlan {
  const privacyMode = input.privacyMode ?? "player";
  const gridSizePx = input.gridSizePx ?? 100;
  const walls = input.walls ?? [];
  const rawSpeed = Number(input.baseSpeedFt ?? 30);
  const baseSpeedFt = Number.isFinite(rawSpeed) && rawSpeed >= 0 ? rawSpeed : 30;
  const withdrawActive = Boolean(input.withdrawActive);
  const acrobaticsState: AcrobaticsToggleState = input.acrobaticsState ?? "off";
  const path = expandSparseGridPath(input.path);
  const pathHash = buildDragPathHash(input.mover.id, path, withdrawActive, acrobaticsState);

  if (path.length <= 1) {
    return {
      mode: "move",
      modeLabel: "",
      totalDistanceFt: 0,
      provokingEnemyCount: 0,
      chargeTargetId: null,
      chargeEligible: false,
      acrobaticsHalfSpeedExceeded: false,
      threatPerimeters: [],
      pathHighlights: [],
      provokingVectors: [],
      acrobaticsChecks: [],
      acrobaticsRollRequired: false,
      expandedPath: path,
      pathHash,
    };
  }

  const totalDistanceFt = computePathDistanceFt(path);
  const visibleEnemies = input.enemies.filter((e) =>
    e.id !== input.mover.id && isEnemyVisibleToPlanner(e, input.mover.levelId, privacyMode),
  );
  const visibleOccupants = [
    ...visibleEnemies,
    ...(input.occupants ?? []).filter((o) =>
      o.id !== input.mover.id && isEnemyVisibleToPlanner(o, input.mover.levelId, privacyMode),
    ),
  ];

  // Determine Charge eligibility: straight line, >= 10 ft, <= 2x speed (or 1x speed when Staggered, CRB p. 198),
  // unobstructed by walls OR creatures across the mover's FULL swept footprint,
  // stopping at the closest square along the line from which the mover threatens a visible foe.
  const moverConds = new Set((input.mover.conditions ?? []).map((c) => c.toLowerCase()));
  const isStaggered = moverConds.has("staggered");
  const maxChargeDistanceFt = isStaggered ? baseSpeedFt : baseSpeedFt * 2;
  const blockedFromCharge = Boolean(input.difficultTerrain)
    || Array.from(moverConds).some((c) => CHARGE_BLOCKING_CONDITIONS.has(c));
  let chargeTargetId: string | null = null;
  if (
    !withdrawActive
    && acrobaticsState === "off"
    && !blockedFromCharge
    && totalDistanceFt >= 10
    && totalDistanceFt <= maxChargeDistanceFt
    && isStraightLinePath(input.path)
  ) {
    const endCoord = path[path.length - 1]!;
    // Check wall obstruction (ALL occupied footprint squares) AND swept-footprint creature obstruction
    const occupantFootprints = visibleOccupants.map((o) => getTokenOccupiedSquares(o));
    let creatureBlockingLane = false;
    for (let i = 1; i < path.length; i += 1) {
      const sq = path[i]!;
      const swept = getTokenOccupiedSquares({ ...input.mover, x: sq.x, y: sq.y });
      if (occupantFootprints.some((fp) => squaresOverlap(swept, fp))) {
        creatureBlockingLane = true;
        break;
      }
    }
    if (!creatureBlockingLane && !sweptFootprintCrossesWall(input.mover, path, walls)) {
      const moverAtEnd: TacticalToken = { ...input.mover, x: endCoord.x, y: endCoord.y };
      const moverReach = computeReachRing(moverAtEnd, { offTurnOnly: false, gridSizePx });
      for (const foe of visibleEnemies) {
        const foeSquares = getTokenOccupiedSquares(foe);
        if (!foeSquares.some((sq) => moverReach.threatenedKeySet.has(`${sq.x},${sq.y}`))) {
          continue;
        }
        // PF1e CRB p. 198: Charge must stop at the closest square along the line from which you can attack the target.
        let passedCloserReachSquare = false;
        for (let i = 1; i < path.length - 1; i += 1) {
          const mid = path[i]!;
          const midReach = computeReachRing({ ...input.mover, x: mid.x, y: mid.y }, { offTurnOnly: false, gridSizePx });
          if (foeSquares.some((sq) => midReach.threatenedKeySet.has(`${sq.x},${sq.y}`))) {
            passedCloserReachSquare = true;
            break;
          }
        }
        if (!passedCloserReachSquare) {
          chargeTargetId = foe.id;
          break;
        }
      }
    }
  }
  const chargeEligible = chargeTargetId !== null;

  // CRB p. 189: 5-ft step is prohibited when speed <= 5 ft, in difficult terrain,
  // while prone/grappled/pinned/incapacitated, crossing a wall, or entering an enemy's space.
  const fiveFootBlockedByCondition = Array.from(moverConds).some((c) => FIVE_FOOT_STEP_BLOCKING_CONDITIONS.has(c));
  const fiveFootDestSquares = path.length === 2
    ? getTokenOccupiedSquares({ ...input.mover, x: path[1]!.x, y: path[1]!.y })
    : [];
  const fiveFootOverlapsEnemy = path.length === 2
    && visibleEnemies.some((e) => squaresOverlap(fiveFootDestSquares, getTokenOccupiedSquares(e)));
  const fiveFootCrossesWall = path.length === 2
    && sweptFootprintCrossesWall(input.mover, path, walls);
  const isFiveFootStep =
    !withdrawActive
    && acrobaticsState === "off"
    && !input.difficultTerrain
    && baseSpeedFt > 5
    && !fiveFootBlockedByCondition
    && !fiveFootOverlapsEnemy
    && !fiveFootCrossesWall
    && path.length === 2
    && totalDistanceFt === 5;

  // CRB p. 87: Moving faster than half speed with Acrobatics incurs the +10 full-speed DC penalty.
  const acrobaticsHalfSpeedExceeded = acrobaticsState === "half" && totalDistanceFt > baseSpeedFt / 2;
  const effectiveAcrobaticsFull = acrobaticsState === "full" || acrobaticsHalfSpeedExceeded;

  let mode: DragMovementMode;
  if (withdrawActive) {
    mode = "withdraw";
  } else if (effectiveAcrobaticsFull) {
    mode = "acrobatics-full";
  } else if (acrobaticsState === "half") {
    mode = "acrobatics-half";
  } else if (isFiveFootStep) {
    mode = "five-foot-step";
  } else if (chargeEligible) {
    mode = "charge";
  } else {
    mode = "move";
  }

  // Run AoO preview (using Withdraw immunity when withdrawActive, 5-ft step immunity when isFiveFootStep,
  // and passing all visible creatures so Soft Cover blocks reach-weapon AoOs per CRB p. 195).
  const movementMode: MovementActionMode = mode === "five-foot-step"
    ? "five-foot-step"
    : mode === "withdraw"
      ? "withdraw"
      : "normal";

  const aooPreview = previewMovementAoOs(input.mover, path, visibleEnemies, {
    movementMode,
    difficultTerrain: input.difficultTerrain,
    acrobaticsFullSpeed: effectiveAcrobaticsFull,
    walls,
    creatures: [input.mover, ...visibleOccupants],
    gridSizePx,
  });

  // Collect provoking enemies, threat perimeters, and vectors ONLY for enemies that actually threaten the path
  const enemyById = new Map<string, DragEnemyCandidate>();
  const enemyRingById = new Map<string, ReturnType<typeof computeReachRing>>();
  for (const e of visibleEnemies) {
    enemyById.set(e.id, e);
    enemyRingById.set(e.id, computeReachRing(e, { offTurnOnly: true, gridSizePx }));
  }

  const relevantEnemyIds = new Set<string>();
  for (const prov of aooPreview.provocations) {
    for (const det of prov.enemies) relevantEnemyIds.add(det.enemyId);
  }
  // Also highlight visible enemies whose threatened area intersects any square on the path (WotR perimeter cue)
  for (const foe of visibleEnemies) {
    const ring = enemyRingById.get(foe.id);
    if (!ring) continue;
    for (const sq of path) {
      if (ring.threatenedKeySet.has(`${sq.x},${sq.y}`)) {
        relevantEnemyIds.add(foe.id);
        break;
      }
    }
  }

  const threatPerimeters: DragThreatPerimeter[] = [];
  for (const enemyId of relevantEnemyIds) {
    const foe = enemyById.get(enemyId);
    const reach = enemyRingById.get(enemyId);
    if (!foe || !reach || reach.threatenedSquares.length === 0) continue;
    threatPerimeters.push({
      enemyId: foe.id,
      enemyName: foe.name ?? "Enemy",
      squares: reach.threatenedSquares,
      color: COLOR_CRIMSON,
      alpha: 0.55,
    });
  }

  // Build Acrobatics CRB p. 87 per-enemy DC plan (+5 through enemy space, +2 per additional foe, +10 full speed)
  const acrobaticsChecks: AcrobaticsEnemyCheckPlan[] = [];
  const provokingVectors: DragProvokingVector[] = [];
  const provokingStepSet = new Set<number>();
  const seenAcroEnemy = new Set<string>();

  for (const prov of aooPreview.provocations) {
    provokingStepSet.add(prov.stepIndex);
    const stepCoord = prov.fromSquare;
    const stepCenter: Point2D = { x: stepCoord.x + 0.5, y: stepCoord.y + 0.5 };
    for (const det of prov.enemies) {
      const foe = enemyById.get(det.enemyId);
      if (!foe) continue;
      const foeCenter = getTokenCenter(foe);

      // Detect if any square along the path overlaps this foe's footprint (CMD + 5 through-space rule)
      const foeFootprint = getTokenOccupiedSquares(foe);
      const throughEnemySpace = det.throughEnemySpace || path.some((sq) => {
        const moverAtSq: TacticalToken = { ...input.mover, x: sq.x, y: sq.y };
        return squaresOverlap(getTokenOccupiedSquares(moverAtSq), foeFootprint);
      });

      provokingVectors.push({
        enemyId: foe.id,
        enemyName: foe.name ?? "Enemy",
        fromGrid: foeCenter,
        toGrid: stepCenter,
        fromPx: { x: foeCenter.x * gridSizePx, y: foeCenter.y * gridSizePx },
        toPx: { x: stepCenter.x * gridSizePx, y: stepCenter.y * gridSizePx },
        stepIndex: prov.stepIndex,
        throughEnemySpace,
        color: acrobaticsState !== "off" ? COLOR_STEEL : COLOR_CRIMSON,
        alpha: acrobaticsState !== "off" ? 0.72 : 0.85,
        dashed: true,
      });

      if (!seenAcroEnemy.has(foe.id)) {
        const additionalOpponents = seenAcroEnemy.size;
        seenAcroEnemy.add(foe.id);
        if (privacyMode === "gm") {
          const baseCmd = Number.isFinite(Number(foe.cmd)) ? Number(foe.cmd) : 15;
          const authoritativeDc =
            baseCmd
            + (throughEnemySpace ? 5 : 0)
            + additionalOpponents * 2
            + (effectiveAcrobaticsFull ? 10 : 0);
          acrobaticsChecks.push({
            enemyId: foe.id,
            enemyName: foe.name ?? "Enemy",
            throughEnemySpace,
            dc: authoritativeDc,
            authoritativeDc,
            stepIndex: prov.stepIndex,
          });
        } else {
          // Strict zero-wire GM privacy: NEVER compute or expose NPC CMD-derived DCs in player mode!
          acrobaticsChecks.push({
            enemyId: foe.id,
            enemyName: foe.name ?? "Enemy",
            throughEnemySpace,
            dc: null,
            stepIndex: prov.stepIndex,
          });
        }
      }
    }
  }

  // Build path square highlights
  const pathHighlights: DragPathTileHighlight[] = [];
  for (let i = 0; i < path.length; i += 1) {
    const sq = path[i]!;
    if (mode === "five-foot-step" && i === 1) {
      pathHighlights.push({
        square: sq,
        stepIndex: i,
        kind: "five-foot-step",
        color: COLOR_GREEN,
        alpha: 0.28,
        dashed: false,
      });
    } else if (mode === "withdraw" && i === 0) {
      pathHighlights.push({
        square: sq,
        stepIndex: i,
        kind: "withdraw-safe",
        color: COLOR_STEEL,
        alpha: 0.28,
        dashed: true,
      });
    } else if (provokingStepSet.has(i)) {
      const isTumble = acrobaticsState !== "off";
      pathHighlights.push({
        square: sq,
        stepIndex: i,
        kind: isTumble ? "acrobatics-tumble" : "provoking",
        color: isTumble ? COLOR_STEEL : COLOR_CRIMSON,
        alpha: isTumble ? 0.3 : 0.34,
        dashed: isTumble,
      });
    } else if (mode === "charge" && i > 0) {
      pathHighlights.push({
        square: sq,
        stepIndex: i,
        kind: "charge-lane",
        color: COLOR_SLATE,
        alpha: 0.22,
        dashed: false,
      });
    }
  }

  // Build concise waypoint mode label (strict GM privacy: never reveal NPC CMD to players!)
  let modeLabel = "";
  const provokingCount = seenAcroEnemy.size;
  if (mode === "five-foot-step") {
    modeLabel = "5-ft Step";
  } else if (mode === "withdraw") {
    modeLabel = provokingCount > 0 ? `Withdraw [W] · ${provokingCount} AoO` : "Withdraw [W]";
  } else if (mode === "acrobatics-half") {
    const dcNote = privacyMode === "gm" && acrobaticsChecks.length > 0
      ? ` (DC ${Math.max(...acrobaticsChecks.map((c) => c.dc ?? 0))})`
      : "";
    modeLabel = `Acrobatics [A] · Half${dcNote}`;
  } else if (mode === "acrobatics-full") {
    const dcNote = privacyMode === "gm" && acrobaticsChecks.length > 0
      ? ` (DC ${Math.max(...acrobaticsChecks.map((c) => c.dc ?? 0))})`
      : " (+10 DC)";
    modeLabel = `Acrobatics [A] · Full${dcNote}`;
  } else if (mode === "charge") {
    modeLabel = "Charge (+2)";
  } else if (provokingCount > 0) {
    modeLabel = `${provokingCount} AoO · [W] Withdraw / [A] Tumble`;
  }

  return {
    mode,
    modeLabel,
    totalDistanceFt,
    provokingEnemyCount: provokingCount,
    chargeTargetId,
    chargeEligible,
    acrobaticsHalfSpeedExceeded,
    threatPerimeters,
    pathHighlights,
    provokingVectors,
    acrobaticsChecks,
    acrobaticsRollRequired: acrobaticsState !== "off" && acrobaticsChecks.length > 0,
    expandedPath: path,
    pathHash,
  };
}
