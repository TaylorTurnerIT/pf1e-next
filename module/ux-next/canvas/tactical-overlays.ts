/**
 * Opt-In Canvas Tactical Overlays — Flanking, Cover, Reach & Hover AoO (Phase 3-4a).
 *
 * Progressive Disclosure & Zero Clutter invariants (NON-NEGOTIABLE):
 * - Visual overlays are strictly opt-in (`tacticalOverlaysEnabled` defaults to `false`)
 *   and hover/drag-triggered ONLY — NEVER painting permanent lines across the battlemap.
 * - Strictly Paizo 1PP RAW:
 *   - Opposite-sides / opposite-corners flanking across 1x1..6x6 footprints (CRB p. 153),
 *     rejecting 90-degree WotR-style positioning, with Outflank (+4), Pack Flanking,
 *     Gang Up (APG p. 161), and Improved Uncanny Dodge rogue-level bypass (CRB pp. 34, 69).
 *   - Corner-to-corner Cover (+4), Soft Cover (+4), Partial Cover (+2/+1), Improved Cover (+8/+4),
 *     adjacent melee 16-corner worst-case Cover, Total Cover, and Improved Precise Shot
 *     raycasting (CRB pp. 195-196).
 *   - Exact PF1e 1-2-1-2 diagonal reach & 10-ft diagonal corner exception (CRB pp. 193-194)
 *     including reach-weapon inner dead-zone donuts and adjacent-threat bypasses.
 *   - Hover/drag-only movement AoO detection with 5-foot step immunity, Withdraw first-square
 *     immunity, Acrobatics DC (CMD / CMD + 5), and Combat Reflexes budget enforcement.
 * - Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 */

import {
  createRuleCitation,
  type RuleCitation,
  type SizeKey,
} from "../../engine/types";

/* -------------------------------------------------------------------------- */
/*  Constants, Geometry Primitives & PF1e Size Tables                         */
/* -------------------------------------------------------------------------- */

const EPSILON = 1e-9;
const RAY_NUDGE = 1e-4;
const DEFAULT_GRID_SIZE_PX = 100;

export interface GridCoord {
  readonly x: number;
  readonly y: number;
}

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface GridBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly width: number;
  readonly height: number;
}

export type CreatureStature = "tall" | "long";

export type TokenDisposition = "friendly" | "hostile" | "neutral";

export type TacticalAttackKind =
  | "melee"
  | "ranged"
  | "melee-touch"
  | "ranged-touch";

export type AdjacentThreatSource =
  | "armor-spikes"
  | "bite"
  | "natural-attack"
  | "short-haft"
  | "unarmed-strike"
  | "gauntlet";

export type IncapacitatingCondition =
  | "dead"
  | "helpless"
  | "unconscious"
  | "paralyzed"
  | "stunned"
  | "petrified"
  | "cowering"
  | "dazed"
  | "nauseated"
  | "blinded"
  | "blind"
  | "pinned";

const NON_THREATENING_CONDITIONS: ReadonlySet<string> = new Set<string>([
  "dead",
  "helpless",
  "unconscious",
  "paralyzed",
  "stunned",
  "petrified",
  "cowering",
  "dazed",
  "nauseated",
  "dying",
  "asleep",
  "blinded",
  "blind",
  "pinned",
]);

/**
 * PF1e grid footprint width/height in 5-ft squares (CRB p. 193, Table 8-4).
 * Fine/Diminutive/Tiny occupy 1 grid cell for positioning with 0 ft natural reach.
 */
export const SIZE_FOOTPRINT_SQUARES: Readonly<Record<SizeKey, number>> = Object.freeze({
  fine: 1,
  dim: 1,
  tiny: 1,
  sm: 1,
  med: 1,
  lg: 2,
  huge: 3,
  grg: 4,
  col: 6,
});

/** Natural melee reach (ft) for tall creatures (CRB p. 193, Table 8-4). */
export const NATURAL_REACH_TALL_FT: Readonly<Record<SizeKey, number>> = Object.freeze({
  fine: 0,
  dim: 0,
  tiny: 0,
  sm: 5,
  med: 5,
  lg: 10,
  huge: 15,
  grg: 20,
  col: 30,
});

/** Natural melee reach (ft) for long creatures (CRB p. 193, Table 8-4). */
export const NATURAL_REACH_LONG_FT: Readonly<Record<SizeKey, number>> = Object.freeze({
  fine: 0,
  dim: 0,
  tiny: 0,
  sm: 5,
  med: 5,
  lg: 5,
  huge: 10,
  grg: 15,
  col: 20,
});

/* -------------------------------------------------------------------------- */
/*  Canonical Token, Wall & Settings Types                                    */
/* -------------------------------------------------------------------------- */

export interface WeaponReachProfile {
  readonly id?: string;
  readonly name: string;
  readonly isRanged: boolean;
  readonly isReachWeapon: boolean;
  readonly maxReachFt: number;
  readonly minReachFt: number;
}

export interface TacticalToken {
  readonly id: string;
  readonly name?: string;
  /** Top-left occupied square in 5-ft grid coordinates. */
  readonly x: number;
  readonly y: number;
  readonly size: SizeKey;
  readonly stature?: CreatureStature;
  /** Optional explicit footprint overrides (defaults to SIZE_FOOTPRINT_SQUARES[size]). */
  readonly widthSquares?: number;
  readonly heightSquares?: number;
  /** Side allegiance identifier (e.g. "party", "monsters") or Foundry disposition. */
  readonly team?: string;
  readonly disposition?: TokenDisposition;

  /* --- Reach & Weapon Capabilities --- */
  readonly naturalReachFt?: number;
  readonly reachBonusFt?: number;
  readonly isReachWeapon?: boolean;
  readonly maxReachFt?: number;
  readonly minReachFt?: number;
  /** Per-weapon reach profiles (e.g. Huge Dragon 15-ft Bite vs 10-ft Claws). */
  readonly weaponReachProfiles?: readonly WeaponReachProfile[];
  /** True when creature wields only a ranged weapon (no melee threat unless Snap Shot or adjacent backup). */
  readonly rangedOnly?: boolean;
  readonly hasSnapShot?: boolean;
  readonly hasImprovedSnapShot?: boolean;
  /** Optional explicit Snap Shot threat radius in feet (defaults to 5 ft, or 10 ft with Improved Snap Shot). */
  readonly snapShotReachFt?: number;
  readonly hasArmorSpikes?: boolean;
  readonly hasBite?: boolean;
  readonly hasShortHaft?: boolean;
  readonly lunge?: boolean;
  readonly threatensAdjacent?: boolean;
  readonly adjacentThreatSources?: readonly AdjacentThreatSource[];

  /* --- Flanking & Cover Feats / Defenses --- */
  readonly hasOutflank?: boolean;
  readonly hasPackFlanking?: boolean;
  readonly hasSoloTactics?: boolean;
  /** Gang Up (APG p. 161): flank whenever >= 2 qualifying allies threaten the target. */
  readonly hasGangUp?: boolean;
  /** Linked companion token ID for Pack Flanking (ACG p. 153). */
  readonly companionId?: string;
  readonly hasImprovedPreciseShot?: boolean;
  /** True for creatures with absolute flanking immunity (All-Around Vision, Elemental, Ooze, Swarm). */
  readonly cannotBeFlanked?: boolean;
  readonly allAroundVision?: boolean;
  /**
   * Effective class level for Improved Uncanny Dodge (CRB pp. 34, 69).
   * Bypassed only when `attacker.attackerFlankingClassLevel >= target.improvedUncannyDodgeLevel + 4`.
   */
  readonly improvedUncannyDodgeLevel?: number;
  /** Attacker's Rogue/equivalent class level for bypassing target's Improved Uncanny Dodge. */
  readonly attackerFlankingClassLevel?: number;

  /* --- AoO, Mobility & Condition State --- */
  readonly cmd?: number;
  readonly hasCombatReflexes?: boolean;
  readonly dexMod?: number;
  readonly aoosUsedThisRound?: number;
  /** Explicit remaining AoO override if tracked externally. */
  readonly remainingAoOs?: number;
  readonly isFlatFooted?: boolean;
  readonly invisible?: boolean;
  readonly unseenByMover?: boolean;
  readonly conditions?: readonly string[];
}

export interface WallSegment {
  readonly id?: string;
  /** Segment endpoints in grid coordinates (e.g. x=2, y=0 -> x=2, y=3). */
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  /** Default true: provides Cover when crossed. */
  readonly blocksCover?: boolean;
  /** Default true (false for low walls / arrow slits): blocks Line of Effect and allows Total Cover. */
  readonly blocksLineOfEffect?: boolean;
  readonly isLowWall?: boolean;
  /** Partial Cover barrier (+2 AC / +1 Ref, CRB p. 196). */
  readonly isPartialCover?: boolean;
  /** Improved Cover barrier such as an arrow slit (+8 AC / +4 Ref, CRB p. 196). */
  readonly isImprovedCover?: boolean;
  readonly coverTier?: "partial" | "standard" | "improved";
}

export interface TacticalOverlaySettings {
  /** Master opt-in switch. Defaults to `false` (Zero Clutter Rule). */
  readonly tacticalOverlaysEnabled: boolean;
  /** Show subtle overlays only during token or target hover. */
  readonly showOnHover: boolean;
  /** Show minimal AoO chevrons only during token movement drag preview. */
  readonly showOnDrag: boolean;
  readonly showFlanking: boolean;
  readonly showCover: boolean;
  readonly showReach: boolean;
  readonly showMovementAoO: boolean;
  readonly gridSizePx: number;
}

export const DEFAULT_TACTICAL_OVERLAY_SETTINGS: TacticalOverlaySettings = Object.freeze({
  tacticalOverlaysEnabled: false,
  showOnHover: true,
  showOnDrag: true,
  showFlanking: true,
  showCover: true,
  showReach: true,
  showMovementAoO: true,
  gridSizePx: DEFAULT_GRID_SIZE_PX,
});

export type TacticalOverlayInteractionMode = "idle" | "hover" | "drag" | "target-hover";

export interface TacticalOverlayInteraction {
  readonly mode: TacticalOverlayInteractionMode;
  readonly hoveredTokenId?: string | null;
  readonly targetTokenId?: string | null;
  readonly draggedTokenId?: string | null;
}

/* -------------------------------------------------------------------------- */
/*  PIXI Render Descriptor Types (Pure TS, Zero PIXI Globals)                 */
/* -------------------------------------------------------------------------- */

export interface OverlayLineDescriptor {
  readonly kind: "flanking-line" | "cover-ray-clear" | "cover-ray-wall" | "cover-ray-soft";
  readonly fromGrid: Point2D;
  readonly toGrid: Point2D;
  readonly fromPx: Point2D;
  readonly toPx: Point2D;
  readonly color: number;
  readonly alpha: number;
  readonly widthPx: number;
  readonly dashed: boolean;
}

export interface OverlayPolygonDescriptor {
  readonly kind: "reach-threatened" | "reach-dead-zone" | "reach-adjacent-backup";
  readonly pointsGrid: readonly Point2D[];
  readonly pointsPx: readonly Point2D[];
  readonly strokeColor: number;
  readonly strokeAlpha: number;
  readonly strokeWidthPx: number;
  readonly fillColor: number;
  readonly fillAlpha: number;
  readonly dashed: boolean;
}

export interface OverlayChevronDescriptor {
  readonly kind: "aoo-chevron";
  readonly positionGrid: Point2D;
  readonly positionPx: Point2D;
  /** Heading in radians from vacated square toward entered square. */
  readonly angleRad: number;
  readonly color: number;
  readonly alpha: number;
  readonly sizePx: number;
  readonly label: string;
  readonly stepIndex: number;
}

export interface OverlayBadgeDescriptor {
  readonly kind: "flanking-badge" | "cover-badge" | "aoo-badge";
  readonly positionGrid: Point2D;
  readonly positionPx: Point2D;
  readonly text: string;
  readonly tone: "steel" | "slate" | "crimson" | "green";
}

export interface TacticalOverlayRenderPlan {
  readonly visible: boolean;
  readonly interactionMode: TacticalOverlayInteractionMode;
  readonly suppressedReason:
    | "disabled-by-default"
    | "idle-no-hover-or-drag"
    | "hover-disabled"
    | "drag-disabled"
    | null;
  readonly lines: readonly OverlayLineDescriptor[];
  readonly polygons: readonly OverlayPolygonDescriptor[];
  readonly chevrons: readonly OverlayChevronDescriptor[];
  readonly badges: readonly OverlayBadgeDescriptor[];
  /** Stage-5 predicate flags derived silently even when visual overlays are off. */
  readonly predicateOptions: readonly string[];
}

/** Minimal duck-typed PIXI.Graphics interface so Foundry canvas layers can paint directly. */
export interface PixiGraphicsLike {
  clear(): unknown;
  lineStyle(width: number, color?: number, alpha?: number): unknown;
  beginFill(color: number, alpha?: number): unknown;
  endFill(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  drawPolygon(points: number[]): unknown;
}

/* -------------------------------------------------------------------------- */
/*  Core Grid & Distance Helpers (PF1e 1-2-1-2)                               */
/* -------------------------------------------------------------------------- */

export function getTokenFootprint(token: Pick<TacticalToken, "x" | "y" | "size" | "widthSquares" | "heightSquares">): GridBounds {
  const defaultSpan = SIZE_FOOTPRINT_SQUARES[token.size];
  const width = Math.max(1, Math.floor(token.widthSquares ?? defaultSpan));
  const height = Math.max(1, Math.floor(token.heightSquares ?? defaultSpan));
  return {
    minX: token.x,
    minY: token.y,
    maxX: token.x + width,
    maxY: token.y + height,
    width,
    height,
  };
}

export function getTokenOccupiedSquares(
  token: Pick<TacticalToken, "x" | "y" | "size" | "widthSquares" | "heightSquares">,
): GridCoord[] {
  const bounds = getTokenFootprint(token);
  const squares: GridCoord[] = [];
  for (let y = bounds.minY; y < bounds.maxY; y += 1) {
    for (let x = bounds.minX; x < bounds.maxX; x += 1) {
      squares.push({ x, y });
    }
  }
  return squares;
}

export function getSquareCenter(sq: GridCoord): Point2D {
  return { x: sq.x + 0.5, y: sq.y + 0.5 };
}

export function getSquareCorners(sq: GridCoord): readonly [Point2D, Point2D, Point2D, Point2D] {
  return [
    { x: sq.x, y: sq.y },
    { x: sq.x + 1, y: sq.y },
    { x: sq.x + 1, y: sq.y + 1 },
    { x: sq.x, y: sq.y + 1 },
  ];
}

export function getTokenCenter(
  token: Pick<TacticalToken, "x" | "y" | "size" | "widthSquares" | "heightSquares">,
): Point2D {
  const b = getTokenFootprint(token);
  return { x: b.minX + b.width / 2, y: b.minY + b.height / 2 };
}

export function gridPointToPixels(point: Point2D, gridSizePx = DEFAULT_GRID_SIZE_PX): Point2D {
  return { x: point.x * gridSizePx, y: point.y * gridSizePx };
}

/**
 * Exact PF1e 1-2-1-2 diagonal distance in feet between two grid squares (CRB p. 193).
 * 1st diagonal = 5 ft, 2nd = 10 ft (total 15 ft), 3rd = 5 ft (20 ft), 4th = 10 ft (30 ft).
 */
export function measurePf1DistanceFt(a: GridCoord, b: GridCoord): number {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  const maxAxis = Math.max(dx, dy);
  const minAxis = Math.min(dx, dy);
  return (maxAxis + Math.floor(minAxis / 2)) * 5;
}

/**
 * Minimum PF1e 1-2-1-2 distance in feet between a token footprint and a grid square.
 * Returns `0` when the square lies inside the footprint.
 */
export function measureFootprintToSquareFt(bounds: GridBounds, square: GridCoord): number {
  const clampedX = Math.min(Math.max(square.x, bounds.minX), bounds.maxX - 1);
  const clampedY = Math.min(Math.max(square.y, bounds.minY), bounds.maxY - 1);
  return measurePf1DistanceFt({ x: clampedX, y: clampedY }, square);
}

/**
 * Minimum PF1e 1-2-1-2 distance in feet between two token footprints.
 * Returns `0` if footprints overlap.
 */
export function measureTokenDistanceFt(
  a: Pick<TacticalToken, "x" | "y" | "size" | "widthSquares" | "heightSquares">,
  b: Pick<TacticalToken, "x" | "y" | "size" | "widthSquares" | "heightSquares">,
): number {
  const ba = getTokenFootprint(a);
  const bb = getTokenFootprint(b);
  const dx = ba.maxX - 1 < bb.minX
    ? bb.minX - (ba.maxX - 1)
    : bb.maxX - 1 < ba.minX
      ? ba.minX - (bb.maxX - 1)
      : 0;
  const dy = ba.maxY - 1 < bb.minY
    ? bb.minY - (ba.maxY - 1)
    : bb.maxY - 1 < ba.minY
      ? ba.minY - (bb.maxY - 1)
      : 0;
  const maxAxis = Math.max(dx, dy);
  const minAxis = Math.min(dx, dy);
  return (maxAxis + Math.floor(minAxis / 2)) * 5;
}

/**
 * Checks whether `square` is within melee reach `reachFt` of `bounds`, enforcing
 * exact PF1e 1-2-1-2 distance PLUS the CRB p. 193 10-ft diagonal corner exception
 * (a 10-ft reach reaches 2 squares diagonally even though moving 2 diagonals costs 15 ft).
 */
export function isSquareWithinReachFt(bounds: GridBounds, square: GridCoord, reachFt: number): boolean {
  if (reachFt <= 0) {
    return false;
  }
  const insideX = square.x >= bounds.minX && square.x < bounds.maxX;
  const insideY = square.y >= bounds.minY && square.y < bounds.maxY;
  if (insideX && insideY) {
    return false;
  }
  const clampedX = Math.min(Math.max(square.x, bounds.minX), bounds.maxX - 1);
  const clampedY = Math.min(Math.max(square.y, bounds.minY), bounds.maxY - 1);
  const dx = Math.abs(square.x - clampedX);
  const dy = Math.abs(square.y - clampedY);
  if (reachFt === 10 && dx === 2 && dy === 2) {
    return true;
  }
  const distFt = (Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2)) * 5;
  return distFt <= reachFt;
}

function isTokenIncapacitated(token: TacticalToken): boolean {
  if (!token.conditions || token.conditions.length === 0) {
    return false;
  }
  for (const cond of token.conditions) {
    if (NON_THREATENING_CONDITIONS.has(cond.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function areTokensAllied(a: TacticalToken, b: TacticalToken): boolean {
  if (a.team !== undefined && b.team !== undefined) {
    return a.team === b.team;
  }
  if (a.disposition !== undefined && b.disposition !== undefined) {
    return a.disposition === b.disposition && a.disposition !== "neutral";
  }
  return true;
}

function coordKey(x: number, y: number): string {
  return `${x},${y}`;
}

/* -------------------------------------------------------------------------- */
/*  Subsystem 3: Exact PF1e 1-2-1-2 Reach & Dead-Zone Rings                   */
/* -------------------------------------------------------------------------- */

export interface ReachRingOptions {
  /**
   * When `true` (default for off-turn AoO & ally flanking checks), active-turn-only
   * reach extensions such as Lunge (CRB p. 130) do not expand the threatened area.
   */
  readonly offTurnOnly?: boolean;
  readonly gridSizePx?: number;
}

export interface ReachRingResult {
  readonly tokenId: string;
  readonly size: SizeKey;
  readonly footprint: GridBounds;
  readonly naturalReachFt: number;
  readonly maxReachFt: number;
  readonly deadZoneMaxFt: number;
  readonly isReachWeapon: boolean;
  readonly isDonut: boolean;
  readonly lungeApplied: boolean;
  readonly snapShotApplied: boolean;
  readonly adjacentThreatBypassSources: readonly AdjacentThreatSource[];
  readonly canThreaten: boolean;
  readonly threatenedSquares: readonly GridCoord[];
  readonly deadZoneSquares: readonly GridCoord[];
  /** Subset of threatenedSquares covered specifically by an adjacent backup source (e.g. Armor Spikes / Bite). */
  readonly adjacentBackupSquares: readonly GridCoord[];
  readonly threatenedKeySet: ReadonlySet<string>;
  readonly deadZoneKeySet: ReadonlySet<string>;
  /** Minimal stitched contour polygons for subtle PIXI rendering. */
  readonly renderPolygons: readonly OverlayPolygonDescriptor[];
  readonly citation: RuleCitation;
}

function collectAdjacentThreatSources(token: TacticalToken): AdjacentThreatSource[] {
  const sources = new Set<AdjacentThreatSource>();
  const canUseShortHaft = token.isReachWeapon === true && token.rangedOnly !== true;
  if (token.hasArmorSpikes) sources.add("armor-spikes");
  if (token.hasBite) sources.add("bite");
  if (token.hasShortHaft && canUseShortHaft) sources.add("short-haft");
  if (token.adjacentThreatSources) {
    for (const src of token.adjacentThreatSources) {
      if (src === "short-haft" && !canUseShortHaft) continue;
      sources.add(src);
    }
  }
  return Array.from(sources);
}

/**
 * Extracts closed boundary polygons (outer contours and hole loops) for a set of
 * integer grid squares, merging collinear consecutive edges for minimal PIXI geometry.
 */
function buildSquareSetContours(squares: readonly GridCoord[]): Point2D[][] {
  if (squares.length === 0) {
    return [];
  }
  const occupied = new Set<string>();
  for (const sq of squares) {
    occupied.add(coordKey(sq.x, sq.y));
  }

  interface DirectedEdge {
    readonly from: Point2D;
    readonly to: Point2D;
    used: boolean;
  }

  const edges: DirectedEdge[] = [];
  const outgoing = new Map<string, DirectedEdge[]>();

  const addEdge = (x1: number, y1: number, x2: number, y2: number): void => {
    const edge: DirectedEdge = { from: { x: x1, y: y1 }, to: { x: x2, y: y2 }, used: false };
    edges.push(edge);
    const key = coordKey(x1, y1);
    const list = outgoing.get(key);
    if (list) {
      list.push(edge);
    } else {
      outgoing.set(key, [edge]);
    }
  };

  for (const sq of squares) {
    if (!occupied.has(coordKey(sq.x, sq.y - 1))) {
      addEdge(sq.x, sq.y, sq.x + 1, sq.y);
    }
    if (!occupied.has(coordKey(sq.x + 1, sq.y))) {
      addEdge(sq.x + 1, sq.y, sq.x + 1, sq.y + 1);
    }
    if (!occupied.has(coordKey(sq.x, sq.y + 1))) {
      addEdge(sq.x + 1, sq.y + 1, sq.x, sq.y + 1);
    }
    if (!occupied.has(coordKey(sq.x - 1, sq.y))) {
      addEdge(sq.x, sq.y + 1, sq.x, sq.y);
    }
  }

  const loops: Point2D[][] = [];

  for (const startEdge of edges) {
    if (startEdge.used) continue;
    const raw: Point2D[] = [startEdge.from];
    let current = startEdge;
    current.used = true;
    let safety = edges.length + 2;

    while (safety > 0) {
      safety -= 1;
      raw.push(current.to);
      if (current.to.x === startEdge.from.x && current.to.y === startEdge.from.y) {
        break;
      }
      const candidates = outgoing.get(coordKey(current.to.x, current.to.y)) ?? [];
      const curDx = current.to.x - current.from.x;
      const curDy = current.to.y - current.from.y;

      // Prefer turning right (or continuing straight) at figure-8 vertices so loops stay simple.
      let chosen: DirectedEdge | undefined;
      for (const cand of candidates) {
        if (cand.used) continue;
        const nextDx = cand.to.x - cand.from.x;
        const nextDy = cand.to.y - cand.from.y;
        const cross = curDx * nextDy - curDy * nextDx;
        if (cross > 0) {
          chosen = cand;
          break;
        }
        if (!chosen) {
          chosen = cand;
        }
      }
      if (!chosen) break;
      chosen.used = true;
      current = chosen;
    }

    // Drop duplicate closing point before collinear simplification.
    if (raw.length > 1) {
      const first = raw[0]!;
      const last = raw[raw.length - 1]!;
      if (first.x === last.x && first.y === last.y) {
        raw.pop();
      }
    }

    // Simplify collinear consecutive vertices.
    const simplified: Point2D[] = [];
    const n = raw.length;
    for (let i = 0; i < n; i += 1) {
      const prev = raw[(i - 1 + n) % n]!;
      const curr = raw[i]!;
      const next = raw[(i + 1) % n]!;
      const cross = (curr.x - prev.x) * (next.y - curr.y) - (curr.y - prev.y) * (next.x - curr.x);
      if (Math.abs(cross) > EPSILON) {
        simplified.push(curr);
      }
    }

    if (simplified.length >= 3) {
      loops.push(simplified);
    }
  }

  return loops;
}

/**
 * Computes exact PF1e 1-2-1-2 threatened squares, reach-weapon dead-zone donuts,
 * and minimal PIXI contour polygons for any creature size (`fine`..`col`).
 */
export function computeReachRing(
  token: TacticalToken,
  options: ReachRingOptions = {},
): ReachRingResult {
  const offTurnOnly = options.offTurnOnly ?? false;
  const gridSizePx = options.gridSizePx ?? DEFAULT_GRID_SIZE_PX;
  const footprint = getTokenFootprint(token);
  const stature: CreatureStature = token.stature ?? "tall";
  const reachTable = stature === "long" ? NATURAL_REACH_LONG_FT : NATURAL_REACH_TALL_FT;
  const baseNaturalReachFt = token.naturalReachFt ?? reachTable[token.size];
  const reachBonusFt = token.reachBonusFt ?? 0;
  const adjacentSources = collectAdjacentThreatSources(token);
  const hasAdjacentBypass = token.threatensAdjacent === true || adjacentSources.length > 0;
  const incapacitated = isTokenIncapacitated(token);

  // Determine effective Snap Shot or melee reach.
  let snapShotApplied = false;
  let lungeApplied = false;
  let isReachWeapon = token.isReachWeapon === true;
  let maxReachFt = 0;
  let deadZoneMaxFt = 0;

  if (incapacitated) {
    maxReachFt = 0;
    deadZoneMaxFt = 0;
  } else if (token.rangedOnly) {
    // Ranged-only combatants do NOT threaten unless they possess Snap Shot or a melee backup (e.g. Armor Spikes / Bite).
    const snapReach = token.snapShotReachFt !== undefined
      ? token.snapShotReachFt
      : token.hasImprovedSnapShot
        ? 10
        : token.hasSnapShot
          ? 5
          : 0;
    if (snapReach > 0) {
      snapShotApplied = true;
      maxReachFt = snapReach;
      isReachWeapon = false;
      deadZoneMaxFt = 0;
    }
    if (hasAdjacentBypass) {
      const backupReach = Math.max(0, baseNaturalReachFt + reachBonusFt);
      maxReachFt = Math.max(maxReachFt, backupReach);
      deadZoneMaxFt = 0;
    }
  } else {
    const effectiveNatural = Math.max(0, baseNaturalReachFt + reachBonusFt);
    const lungeBonus = token.lunge === true && !offTurnOnly ? 5 : 0;
    lungeApplied = lungeBonus > 0;

    if (token.maxReachFt !== undefined) {
      maxReachFt = Math.max(0, token.maxReachFt + lungeBonus);
    } else if (isReachWeapon) {
      // CRB p. 142: A reach weapon doubles natural reach; additive reach bonuses (Long Arm, Lunge) still apply on 0-ft Tiny creatures.
      maxReachFt = Math.max(0, baseNaturalReachFt * 2 + reachBonusFt + lungeBonus);
    } else {
      maxReachFt = Math.max(0, effectiveNatural + lungeBonus);
    }

    if (hasAdjacentBypass) {
      deadZoneMaxFt = 0;
    } else if (token.minReachFt !== undefined) {
      deadZoneMaxFt = Math.max(0, Math.min(token.minReachFt, maxReachFt));
    } else if (isReachWeapon && maxReachFt > 0) {
      // CRB p. 142: Medium reach weapon has 5-ft dead zone; Large Tall reach weapon has 10-ft dead zone.
      deadZoneMaxFt = baseNaturalReachFt;
    } else {
      deadZoneMaxFt = 0;
    }
  }

  const threatenedSquares: GridCoord[] = [];
  const deadZoneSquares: GridCoord[] = [];
  const adjacentBackupSquares: GridCoord[] = [];
  const threatenedKeySet = new Set<string>();
  const deadZoneKeySet = new Set<string>();

  if (maxReachFt > 0) {
    const radiusSquares = Math.ceil(maxReachFt / 5);
    for (let y = footprint.minY - radiusSquares; y < footprint.maxY + radiusSquares; y += 1) {
      for (let x = footprint.minX - radiusSquares; x < footprint.maxX + radiusSquares; x += 1) {
        const sq: GridCoord = { x, y };
        if (!isSquareWithinReachFt(footprint, sq, maxReachFt)) {
          continue;
        }
        const inDeadZone = deadZoneMaxFt > 0 && isSquareWithinReachFt(footprint, sq, deadZoneMaxFt);
        if (inDeadZone) {
          deadZoneSquares.push(sq);
          deadZoneKeySet.add(coordKey(x, y));
        } else {
          threatenedSquares.push(sq);
          threatenedKeySet.add(coordKey(x, y));
          if (
            isReachWeapon
            && hasAdjacentBypass
            && !adjacentSources.includes("short-haft")
            && baseNaturalReachFt > 0
            && isSquareWithinReachFt(footprint, sq, baseNaturalReachFt)
          ) {
            adjacentBackupSquares.push(sq);
          }
        }
      }
    }
  }

  const renderPolygons: OverlayPolygonDescriptor[] = [];

  for (const loop of buildSquareSetContours(threatenedSquares)) {
    renderPolygons.push({
      kind: "reach-threatened",
      pointsGrid: loop,
      pointsPx: loop.map((p) => gridPointToPixels(p, gridSizePx)),
      strokeColor: 0x3b82f6,
      strokeAlpha: 0.55,
      strokeWidthPx: 1.5,
      fillColor: 0x3b82f6,
      fillAlpha: 0.08,
      dashed: false,
    });
  }

  for (const loop of buildSquareSetContours(deadZoneSquares)) {
    renderPolygons.push({
      kind: "reach-dead-zone",
      pointsGrid: loop,
      pointsPx: loop.map((p) => gridPointToPixels(p, gridSizePx)),
      strokeColor: 0x94a3b8,
      strokeAlpha: 0.5,
      strokeWidthPx: 1.25,
      fillColor: 0x64748b,
      fillAlpha: 0.06,
      dashed: true,
    });
  }

  return {
    tokenId: token.id,
    size: token.size,
    footprint,
    naturalReachFt: baseNaturalReachFt,
    maxReachFt,
    deadZoneMaxFt,
    isReachWeapon,
    isDonut: deadZoneSquares.length > 0,
    lungeApplied,
    snapShotApplied,
    adjacentThreatBypassSources: adjacentSources,
    canThreaten: threatenedSquares.length > 0,
    threatenedSquares,
    deadZoneSquares,
    adjacentBackupSquares,
    threatenedKeySet,
    deadZoneKeySet,
    renderPolygons,
    citation: createRuleCitation("CRB", { page: 193 }),
  };
}

/**
 * Returns `true` when `attacker` threatens at least one occupied square of `target`
 * (and is not blocked by Total Cover if `walls` are provided).
 */
export function doesTokenThreatenTarget(
  attacker: TacticalToken,
  target: TacticalToken,
  options: {
    readonly offTurnOnly?: boolean;
    readonly walls?: readonly WallSegment[];
    readonly reachRing?: ReachRingResult;
  } = {},
): boolean {
  if (attacker.id === target.id || isTokenIncapacitated(attacker)) {
    return false;
  }
  const ring = options.reachRing ?? computeReachRing(attacker, { offTurnOnly: options.offTurnOnly ?? true });
  if (!ring.canThreaten) {
    return false;
  }
  const targetSquares = getTokenOccupiedSquares(target);
  let overlaps = false;
  for (const sq of targetSquares) {
    if (ring.threatenedKeySet.has(coordKey(sq.x, sq.y))) {
      overlaps = true;
      break;
    }
  }
  if (!overlaps) {
    return false;
  }
  if (options.walls && options.walls.length > 0) {
    const cover = evaluateCover(attacker, target, {
      attackKind: "melee",
      walls: options.walls,
    });
    if (cover.rawCoverLevel === "total") {
      return false;
    }
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/*  Subsystem 1: Strict Paizo 1PP Opposite-Sides Flanking (CRB p. 153)        */
/* -------------------------------------------------------------------------- */

export type BoxBorder = "left" | "right" | "top" | "bottom";

export type FlankingMode = "opposite-borders" | "opposite-corners" | "pack-flanking" | "gang-up";

export type RejectedFlankReason =
  | "same-as-attacker"
  | "same-as-target"
  | "not-allied"
  | "incapacitated"
  | "zero-reach"
  | "ranged-only"
  | "in-reach-dead-zone"
  | "out-of-reach"
  | "total-cover-blocked"
  | "not-opposite-sides";

export interface FlankingPairMatch {
  readonly allyId: string;
  readonly mode: FlankingMode;
  readonly bonus: 2 | 4;
  readonly outflankActive: boolean;
  readonly attackerSquare: GridCoord;
  readonly allySquare: GridCoord;
  readonly attackerPoint: Point2D;
  readonly allyPoint: Point2D;
  readonly entryPoint: Point2D | null;
  readonly exitPoint: Point2D | null;
  readonly entryBorders: readonly BoxBorder[];
  readonly exitBorders: readonly BoxBorder[];
}

export interface RejectedFlankAlly {
  readonly allyId: string;
  readonly reason: RejectedFlankReason;
}

export interface EvaluateFlankingOptions {
  /** Flanking only applies to melee attacks (CRB p. 153). Defaults to `"melee"`. */
  readonly attackKind?: TacticalAttackKind;
  readonly walls?: readonly WallSegment[];
  readonly gridSizePx?: number;
  /**
   * Privacy view mode. Defaults to `"gm"` for authoritative evaluation.
   * In `"player"` mode, target `cannotBeFlanked` / `allAroundVision` flags are ignored
   * during canvas hover preview so hidden NPC defensive traits are never leaked.
   */
  readonly privacyMode?: "player" | "gm";
}

export interface FlankingEvaluationResult {
  readonly isFlanking: boolean;
  readonly flankingBonus: 0 | 2 | 4;
  readonly outflankActive: boolean;
  readonly packFlankingActive: boolean;
  readonly gangUpActive: boolean;
  readonly bypassedImprovedUncannyDodge: boolean;
  readonly targetCannotBeFlanked: boolean;
  readonly attackerEligible: boolean;
  readonly ineligibilityReason:
    | "not-melee-attack"
    | "attacker-incapacitated"
    | "attacker-zero-reach"
    | "attacker-out-of-reach"
    | "target-cannot-be-flanked"
    | "no-qualifying-ally"
    | null;
  readonly flankingAllyIds: readonly string[];
  readonly winningMatch: FlankingPairMatch | null;
  readonly allMatches: readonly FlankingPairMatch[];
  readonly rejectedAllies: readonly RejectedFlankAlly[];
  /** Stage-5 predicate flags (`"attack:flanking"` when active). */
  readonly predicateOptions: readonly string[];
  /** Clean subtle render line emitted ONLY when flanking is active. */
  readonly renderSegment: OverlayLineDescriptor | null;
  readonly badge: OverlayBadgeDescriptor | null;
  readonly citation: RuleCitation;
}

function bordersAtPoint(p: Point2D, box: GridBounds): BoxBorder[] {
  const borders: BoxBorder[] = [];
  if (Math.abs(p.x - box.minX) <= EPSILON && p.y >= box.minY - EPSILON && p.y <= box.maxY + EPSILON) {
    borders.push("left");
  }
  if (Math.abs(p.x - box.maxX) <= EPSILON && p.y >= box.minY - EPSILON && p.y <= box.maxY + EPSILON) {
    borders.push("right");
  }
  if (Math.abs(p.y - box.minY) <= EPSILON && p.x >= box.minX - EPSILON && p.x <= box.maxX + EPSILON) {
    borders.push("top");
  }
  if (Math.abs(p.y - box.maxY) <= EPSILON && p.x >= box.minX - EPSILON && p.x <= box.maxX + EPSILON) {
    borders.push("bottom");
  }
  return borders;
}

interface OppositeBordersCheck {
  readonly passesOpposite: boolean;
  readonly mode: "opposite-borders" | "opposite-corners" | null;
  readonly entryPoint: Point2D | null;
  readonly exitPoint: Point2D | null;
  readonly entryBorders: readonly BoxBorder[];
  readonly exitBorders: readonly BoxBorder[];
}

/**
 * Exact CRB p. 153 slab-clipping test for whether the segment between two square centers
 * passes through opposite borders (or opposite corners) of the target's footprint.
 */
function checkLinePassesOppositeBorders(
  p: Point2D,
  q: Point2D,
  box: GridBounds,
): OppositeBordersCheck {
  const dx = q.x - p.x;
  const dy = q.y - p.y;

  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) <= EPSILON) {
    if (p.x <= box.minX + EPSILON || p.x >= box.maxX - EPSILON) {
      return {
        passesOpposite: false,
        mode: null,
        entryPoint: null,
        exitPoint: null,
        entryBorders: [],
        exitBorders: [],
      };
    }
  } else {
    const tx1 = (box.minX - p.x) / dx;
    const tx2 = (box.maxX - p.x) / dx;
    tMin = Math.max(tMin, Math.min(tx1, tx2));
    tMax = Math.min(tMax, Math.max(tx1, tx2));
  }

  if (Math.abs(dy) <= EPSILON) {
    if (p.y <= box.minY + EPSILON || p.y >= box.maxY - EPSILON) {
      return {
        passesOpposite: false,
        mode: null,
        entryPoint: null,
        exitPoint: null,
        entryBorders: [],
        exitBorders: [],
      };
    }
  } else {
    const ty1 = (box.minY - p.y) / dy;
    const ty2 = (box.maxY - p.y) / dy;
    tMin = Math.max(tMin, Math.min(ty1, ty2));
    tMax = Math.min(tMax, Math.max(ty1, ty2));
  }

  if (tMax <= tMin + EPSILON) {
    return {
      passesOpposite: false,
      mode: null,
      entryPoint: null,
      exitPoint: null,
      entryBorders: [],
      exitBorders: [],
    };
  }

  // Ensure the clipped segment passes strictly through the interior of the target space,
  // never merely grazing an exterior border or single corner.
  const tMid = (tMin + tMax) / 2;
  const midX = p.x + tMid * dx;
  const midY = p.y + tMid * dy;
  if (
    midX <= box.minX + EPSILON
    || midX >= box.maxX - EPSILON
    || midY <= box.minY + EPSILON
    || midY >= box.maxY - EPSILON
  ) {
    return {
      passesOpposite: false,
      mode: null,
      entryPoint: null,
      exitPoint: null,
      entryBorders: [],
      exitBorders: [],
    };
  }

  const entryPoint: Point2D = { x: p.x + tMin * dx, y: p.y + tMin * dy };
  const exitPoint: Point2D = { x: p.x + tMax * dx, y: p.y + tMax * dy };
  const entryBorders = bordersAtPoint(entryPoint, box);
  const exitBorders = bordersAtPoint(exitPoint, box);

  const horizontalOpposite =
    (entryBorders.includes("left") && exitBorders.includes("right"))
    || (entryBorders.includes("right") && exitBorders.includes("left"));
  const verticalOpposite =
    (entryBorders.includes("top") && exitBorders.includes("bottom"))
    || (entryBorders.includes("bottom") && exitBorders.includes("top"));

  if (!horizontalOpposite && !verticalOpposite) {
    return {
      passesOpposite: false,
      mode: null,
      entryPoint,
      exitPoint,
      entryBorders,
      exitBorders,
    };
  }

  const isOppositeCorners = horizontalOpposite && verticalOpposite;
  return {
    passesOpposite: true,
    mode: isOppositeCorners ? "opposite-corners" : "opposite-borders",
    entryPoint,
    exitPoint,
    entryBorders,
    exitBorders,
  };
}

function hasPackFlankingBond(attacker: TacticalToken, ally: TacticalToken): boolean {
  const isCompanionPair =
    (attacker.companionId !== undefined && attacker.companionId === ally.id)
    || (ally.companionId !== undefined && ally.companionId === attacker.id);
  if (!isCompanionPair) {
    return false;
  }
  const attackerHasFeat = attacker.hasPackFlanking === true;
  const allyHasFeat = ally.hasPackFlanking === true || attacker.hasSoloTactics === true;
  if (!attackerHasFeat || !allyHasFeat) {
    return false;
  }
  // ACG p. 153: companion must be adjacent (<= 5 ft) or sharing attacker's square (0 ft).
  return measureTokenDistanceFt(attacker, ally) <= 5;
}

function isOutflankActiveForPair(attacker: TacticalToken, ally: TacticalToken): boolean {
  return attacker.hasOutflank === true && (ally.hasOutflank === true || attacker.hasSoloTactics === true);
}

/**
 * Evaluates strict Paizo 1PP opposite-sides / opposite-corners flanking (CRB p. 153)
 * across Medium (`1x1`), Large (`2x2`), Huge (`3x3`), Gargantuan (`4x4`), and Colossal (`6x6`)
 * footprints, with Outflank (+4) and Pack Flanking companion exception.
 */
export function evaluateFlanking(
  attacker: TacticalToken,
  target: TacticalToken,
  allies: readonly TacticalToken[],
  options: EvaluateFlankingOptions = {},
): FlankingEvaluationResult {
  const attackKind: TacticalAttackKind = options.attackKind ?? "melee";
  const gridSizePx = options.gridSizePx ?? DEFAULT_GRID_SIZE_PX;
  const citation = createRuleCitation("CRB", { page: 153 });

  const fail = (
    reason: NonNullable<FlankingEvaluationResult["ineligibilityReason"]>,
    opts: { attackerEligible?: boolean; targetCannotBeFlanked?: boolean; bypassedImprovedUncannyDodge?: boolean; rejectedAllies?: RejectedFlankAlly[] } = {},
  ): FlankingEvaluationResult => ({
    isFlanking: false,
    flankingBonus: 0,
    outflankActive: false,
    packFlankingActive: false,
    gangUpActive: false,
    bypassedImprovedUncannyDodge: opts.bypassedImprovedUncannyDodge ?? false,
    targetCannotBeFlanked: opts.targetCannotBeFlanked ?? false,
    attackerEligible: opts.attackerEligible ?? false,
    ineligibilityReason: reason,
    flankingAllyIds: [],
    winningMatch: null,
    allMatches: [],
    rejectedAllies: opts.rejectedAllies ?? [],
    predicateOptions: [],
    renderSegment: null,
    badge: null,
    citation,
  });

  if (attackKind !== "melee" && attackKind !== "melee-touch") {
    return fail("not-melee-attack");
  }
  if (isTokenIncapacitated(attacker)) {
    return fail("attacker-incapacitated");
  }
  const iudLevel =
    typeof target.improvedUncannyDodgeLevel === "number"
    && Number.isFinite(target.improvedUncannyDodgeLevel)
    && target.improvedUncannyDodgeLevel > 0
      ? Math.floor(target.improvedUncannyDodgeLevel)
      : 0;
  const attackerFlankClassLvl =
    typeof attacker.attackerFlankingClassLevel === "number"
    && Number.isFinite(attacker.attackerFlankingClassLevel)
    && attacker.attackerFlankingClassLevel > 0
      ? Math.floor(attacker.attackerFlankingClassLevel)
      : 0;
  const absoluteFlankImmunity = target.cannotBeFlanked === true || target.allAroundVision === true;
  const blockedByIud = !absoluteFlankImmunity && iudLevel > 0 && attackerFlankClassLvl < iudLevel + 4;
  const bypassedImprovedUncannyDodge =
    options.privacyMode !== "player" && !absoluteFlankImmunity && iudLevel > 0 && attackerFlankClassLvl >= iudLevel + 4;

  if (options.privacyMode !== "player" && (absoluteFlankImmunity || blockedByIud)) {
    return fail("target-cannot-be-flanked", { attackerEligible: true, targetCannotBeFlanked: true });
  }

  // Attacker is making a melee attack on its own turn (Lunge allowed for attacker's attack reach).
  const attackerRing = computeReachRing(attacker, { offTurnOnly: false, gridSizePx });
  if (attackerRing.maxReachFt <= 0) {
    return fail("attacker-zero-reach");
  }
  if (!doesTokenThreatenTarget(attacker, target, { offTurnOnly: false, walls: options.walls, reachRing: attackerRing })) {
    return fail("attacker-out-of-reach");
  }

  const targetBounds = getTokenFootprint(target);
  const targetSquares = getTokenOccupiedSquares(target);
  const attackerSquares = getTokenOccupiedSquares(attacker);
  const targetCenter = getTokenCenter(target);

  const allMatches: FlankingPairMatch[] = [];
  const rejectedAllies: RejectedFlankAlly[] = [];
  const qualifyingThreateningAllies: Array<{ readonly ally: TacticalToken; readonly squares: GridCoord[] }> = [];

  for (const ally of allies) {
    if (ally.id === attacker.id) {
      rejectedAllies.push({ allyId: ally.id, reason: "same-as-attacker" });
      continue;
    }
    if (ally.id === target.id) {
      rejectedAllies.push({ allyId: ally.id, reason: "same-as-target" });
      continue;
    }
    if (!areTokensAllied(attacker, ally)) {
      rejectedAllies.push({ allyId: ally.id, reason: "not-allied" });
      continue;
    }
    if (isTokenIncapacitated(ally)) {
      rejectedAllies.push({ allyId: ally.id, reason: "incapacitated" });
      continue;
    }

    // Ally threatens off-turn (Lunge does not apply to ally's off-turn threat).
    const allyRing = computeReachRing(ally, { offTurnOnly: true, gridSizePx });
    if (
      ally.rangedOnly
      && !allyRing.snapShotApplied
      && allyRing.adjacentThreatBypassSources.length === 0
      && ally.threatensAdjacent !== true
    ) {
      rejectedAllies.push({ allyId: ally.id, reason: "ranged-only" });
      continue;
    }
    if (allyRing.maxReachFt <= 0) {
      rejectedAllies.push({ allyId: ally.id, reason: "zero-reach" });
      continue;
    }

    // Check if ally threatens at least one square of target.
    let allyThreatensTarget = false;
    let targetOnlyInDeadZone = false;
    for (const sq of targetSquares) {
      const key = coordKey(sq.x, sq.y);
      if (allyRing.threatenedKeySet.has(key)) {
        allyThreatensTarget = true;
        break;
      }
      if (allyRing.deadZoneKeySet.has(key)) {
        targetOnlyInDeadZone = true;
      }
    }

    if (!allyThreatensTarget) {
      rejectedAllies.push({
        allyId: ally.id,
        reason: targetOnlyInDeadZone ? "in-reach-dead-zone" : "out-of-reach",
      });
      continue;
    }

    // Verify ally is not cut off from target by Total Cover walls.
    if (options.walls && options.walls.length > 0) {
      const allyCover = evaluateCover(ally, target, {
        attackKind: "melee",
        walls: options.walls,
      });
      if (allyCover.rawCoverLevel === "total") {
        rejectedAllies.push({ allyId: ally.id, reason: "total-cover-blocked" });
        continue;
      }
    }

    const outflankActive = isOutflankActiveForPair(attacker, ally);
    const bonus: 2 | 4 = outflankActive ? 4 : 2;
    const allySquares = getTokenOccupiedSquares(ally);
    qualifyingThreateningAllies.push({ ally, squares: allySquares });

    // 1. Check strict opposite-borders / opposite-corners geometry across all occupied square pairs (CRB p. 153 Exception).
    let bestGeometricMatch: FlankingPairMatch | null = null;
    let bestGeometricScore = Infinity;

    for (const sqA of attackerSquares) {
      const pA = getSquareCenter(sqA);
      for (const sqB of allySquares) {
        const pB = getSquareCenter(sqB);
        const check = checkLinePassesOppositeBorders(pA, pB, targetBounds);
        if (!check.passesOpposite || !check.mode) continue;

        const distSq = (pA.x - pB.x) ** 2 + (pA.y - pB.y) ** 2;
        const midX = (pA.x + pB.x) / 2;
        const midY = (pA.y + pB.y) / 2;
        const centerDriftSq = (midX - targetCenter.x) ** 2 + (midY - targetCenter.y) ** 2;
        const score = distSq + centerDriftSq * 0.01;

        if (score < bestGeometricScore) {
          bestGeometricScore = score;
          bestGeometricMatch = {
            allyId: ally.id,
            mode: check.mode,
            bonus,
            outflankActive,
            attackerSquare: sqA,
            allySquare: sqB,
            attackerPoint: pA,
            allyPoint: pB,
            entryPoint: check.entryPoint,
            exitPoint: check.exitPoint,
            entryBorders: check.entryBorders,
            exitBorders: check.exitBorders,
          };
        }
      }
    }

    if (bestGeometricMatch) {
      allMatches.push(bestGeometricMatch);
      continue;
    }

    // 2. Pack Flanking companion exception (ACG p. 153): adjacent or shared square + both threaten target.
    if (hasPackFlankingBond(attacker, ally)) {
      const sqA = attackerSquares[0]!;
      const sqB = allySquares[0]!;
      allMatches.push({
        allyId: ally.id,
        mode: "pack-flanking",
        bonus,
        outflankActive,
        attackerSquare: sqA,
        allySquare: sqB,
        attackerPoint: getTokenCenter(attacker),
        allyPoint: getTokenCenter(ally),
        entryPoint: null,
        exitPoint: null,
        entryBorders: [],
        exitBorders: [],
      });
      continue;
    }

    rejectedAllies.push({ allyId: ally.id, reason: "not-opposite-sides" });
  }

  // 3. Gang Up (APG p. 161): attacker flanks target whenever at least 2 qualifying allies threaten target.
  if (attacker.hasGangUp === true && qualifyingThreateningAllies.length >= 2) {
    const matchedAllyIds = new Set(allMatches.map((m) => m.allyId));
    const gangUpMatchedIds = new Set<string>();
    const sqA = attackerSquares[0]!;
    for (const { ally, squares } of qualifyingThreateningAllies) {
      if (matchedAllyIds.has(ally.id)) continue;
      const outflankActive = isOutflankActiveForPair(attacker, ally);
      const bonus: 2 | 4 = outflankActive ? 4 : 2;
      allMatches.push({
        allyId: ally.id,
        mode: "gang-up",
        bonus,
        outflankActive,
        attackerSquare: sqA,
        allySquare: squares[0]!,
        attackerPoint: getTokenCenter(attacker),
        allyPoint: getTokenCenter(ally),
        entryPoint: null,
        exitPoint: null,
        entryBorders: [],
        exitBorders: [],
      });
      gangUpMatchedIds.add(ally.id);
    }
    if (gangUpMatchedIds.size > 0) {
      for (let i = rejectedAllies.length - 1; i >= 0; i -= 1) {
        if (gangUpMatchedIds.has(rejectedAllies[i]!.allyId)) {
          rejectedAllies.splice(i, 1);
        }
      }
    }
  }

  if (allMatches.length === 0) {
    return fail("no-qualifying-ally", { attackerEligible: true, bypassedImprovedUncannyDodge, rejectedAllies });
  }

  // Pick the highest-bonus match (Outflank +4 over +2), preferring geometric opposite-sides on ties.
  const modePriority = (m: FlankingMode): number =>
    m === "opposite-borders" || m === "opposite-corners" ? 0 : m === "pack-flanking" ? 1 : 2;
  allMatches.sort((a, b) => {
    if (b.bonus !== a.bonus) return b.bonus - a.bonus;
    const pDiff = modePriority(a.mode) - modePriority(b.mode);
    if (pDiff !== 0) return pDiff;
    return a.allyId.localeCompare(b.allyId);
  });

  const winningMatch = allMatches[0]!;
  const outflankActive = winningMatch.outflankActive;
  const packFlankingActive = winningMatch.mode === "pack-flanking";
  const gangUpActive = winningMatch.mode === "gang-up";
  const flankingBonus: 2 | 4 = winningMatch.bonus;

  const predicateOptions: string[] = ["attack:flanking"];
  if (outflankActive) {
    predicateOptions.push("attack:outflank");
  }
  if (packFlankingActive) {
    predicateOptions.push("attack:pack-flanking");
  }
  if (gangUpActive) {
    predicateOptions.push("attack:gang-up");
  }

  const fromGrid = winningMatch.attackerPoint;
  const toGrid = winningMatch.allyPoint;
  const renderSegment: OverlayLineDescriptor = {
    kind: "flanking-line",
    fromGrid,
    toGrid,
    fromPx: gridPointToPixels(fromGrid, gridSizePx),
    toPx: gridPointToPixels(toGrid, gridSizePx),
    color: outflankActive ? 0x6eb8cc : 0x4b93a8,
    alpha: 0.72,
    widthPx: 2,
    dashed: packFlankingActive || gangUpActive,
  };

  const badgePosGrid: Point2D = {
    x: targetCenter.x,
    y: targetBounds.minY - 0.15,
  };
  const badge: OverlayBadgeDescriptor = {
    kind: "flanking-badge",
    positionGrid: badgePosGrid,
    positionPx: gridPointToPixels(badgePosGrid, gridSizePx),
    text: outflankActive ? `+${flankingBonus} Outflank` : `+${flankingBonus} Flank`,
    tone: "steel",
  };

  return {
    isFlanking: true,
    flankingBonus,
    outflankActive,
    packFlankingActive,
    gangUpActive,
    bypassedImprovedUncannyDodge,
    targetCannotBeFlanked: false,
    attackerEligible: true,
    ineligibilityReason: null,
    flankingAllyIds: allMatches.map((m) => m.allyId),
    winningMatch,
    allMatches,
    rejectedAllies,
    predicateOptions,
    renderSegment,
    badge,
    citation,
  };
}

export interface OneStepFlankCandidate {
  readonly square: GridCoord;
  readonly bonus: 2 | 4;
  readonly outflankActive: boolean;
  readonly allyId: string;
}

export interface FindOneStepFlankOptions extends EvaluateFlankingOptions {
  /** Optional full list of tokens whose occupied squares cannot be stepped into. Defaults to `[target, ...allies]`. */
  readonly blockingTokens?: readonly TacticalToken[];
}

/**
 * Find at most ONE reachable 5-foot step square from which `attacker` would achieve strict PF1e flanking
 * against `target` with one of `allies`. Returns `null` if already flanking or if no single 5-ft step works.
 */
export function findBestOneStepFlankSquare(
  attacker: TacticalToken,
  target: TacticalToken,
  allies: readonly TacticalToken[],
  options: FindOneStepFlankOptions = {},
): OneStepFlankCandidate | null {
  if (isTokenIncapacitated(attacker)) return null;
  const current = evaluateFlanking(attacker, target, allies, options);
  if (current.isFlanking) return null;

  const walls = options.walls ?? [];
  const blockers = options.blockingTokens ?? [target, ...allies];
  const occupiedKeys = new Set<string>();
  for (const tok of blockers) {
    if (tok.id === attacker.id) continue;
    for (const sq of getTokenOccupiedSquares(tok)) {
      occupiedKeys.add(coordKey(sq.x, sq.y));
    }
  }

  const startCenter = getTokenCenter(attacker);
  const candidates: Array<OneStepFlankCandidate & { readonly isDiagonal: boolean }> = [];

  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      if (dx === 0 && dy === 0) continue;
      const candX = attacker.x + dx;
      const candY = attacker.y + dy;
      const shifted: TacticalToken = { ...attacker, x: candX, y: candY };
      const shiftedSquares = getTokenOccupiedSquares(shifted);
      if (shiftedSquares.some((sq) => occupiedKeys.has(coordKey(sq.x, sq.y)))) {
        continue;
      }

      // Check step does not pass through a solid wall segment
      const endCenter = getTokenCenter(shifted);
      let wallBlocked = false;
      for (const w of walls) {
        if (w.blocksLineOfEffect === false) continue;
        const p3: Point2D = { x: w.x1, y: w.y1 };
        const p4: Point2D = { x: w.x2, y: w.y2 };
        const ccw = (a: Point2D, b: Point2D, c: Point2D): number =>
          (c.y - a.y) * (b.x - a.x) - (b.y - a.y) * (c.x - a.x);
        const d1 = ccw(startCenter, endCenter, p3);
        const d2 = ccw(startCenter, endCenter, p4);
        const d3 = ccw(p3, p4, startCenter);
        const d4 = ccw(p3, p4, endCenter);
        if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
          wallBlocked = true;
          break;
        }
      }
      if (wallBlocked) continue;

      const evalRes = evaluateFlanking(shifted, target, allies, options);
      if (evalRes.isFlanking && evalRes.winningMatch) {
        candidates.push({
          square: { x: candX, y: candY },
          bonus: evalRes.winningMatch.bonus,
          outflankActive: evalRes.outflankActive,
          allyId: evalRes.winningMatch.allyId,
          isDiagonal: dx !== 0 && dy !== 0,
        });
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (b.bonus !== a.bonus) return b.bonus - a.bonus;
    if (a.isDiagonal !== b.isDiagonal) return a.isDiagonal ? 1 : -1;
    if (a.square.x !== b.square.x) return a.square.x - b.square.x;
    return a.square.y - b.square.y;
  });

  const best = candidates[0]!;
  return {
    square: best.square,
    bonus: best.bonus,
    outflankActive: best.outflankActive,
    allyId: best.allyId,
  };
}

/* -------------------------------------------------------------------------- */
/*  Subsystem 2: CRB p. 195 Corner-to-Corner Cover & Soft Cover Raycaster     */
/* -------------------------------------------------------------------------- */

export type CoverLevel = "none" | "partial" | "soft" | "cover" | "improved" | "total";

export interface CoverRayResult {
  readonly attackerCorner: Point2D;
  readonly targetCorner: Point2D;
  readonly blockedByWall: boolean;
  readonly blockedLineOfEffect: boolean;
  readonly blockedByCreature: boolean;
  readonly blockingWallIds: readonly string[];
  readonly blockingCreatureIds: readonly string[];
}

export interface EvaluateCoverOptions {
  readonly attackKind?: TacticalAttackKind;
  readonly walls?: readonly WallSegment[];
  readonly creatures?: readonly TacticalToken[];
  /** Soft Cover AC bonus (defaults to `4` per PF1e CRB p. 195). */
  readonly softCoverAcBonus?: number;
  /** Optional explicit cover degree override (CRB p. 196 Partial +2/+1 or Improved +8/+4). */
  readonly coverDegreeOverride?: "partial" | "improved";
  readonly gridSizePx?: number;
}

export interface CoverEvaluationResult {
  readonly rawCoverLevel: CoverLevel;
  readonly effectiveCoverLevel: CoverLevel;
  readonly acBonus: number;
  readonly reflexSaveBonus: number;
  readonly canAttack: boolean;
  readonly ignoredByImprovedPreciseShot: boolean;
  readonly softCoverApplicable: boolean;
  readonly chosenAttackerSquare: GridCoord;
  readonly chosenAttackerCorner: Point2D;
  readonly chosenTargetSquare: GridCoord;
  readonly rays: readonly CoverRayResult[];
  readonly wallBlockedRayCount: number;
  readonly lineOfEffectBlockedRayCount: number;
  readonly softCoverBlockedRayCount: number;
  readonly predicateOptions: readonly string[];
  /** Render descriptors for the 4 rays (empty when effective cover is "none" unless inspected). */
  readonly renderRays: readonly OverlayLineDescriptor[];
  readonly badge: OverlayBadgeDescriptor | null;
  readonly citation: RuleCitation;
}

function cross2D(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function signedSideOfLine(p: Point2D, a: Point2D, b: Point2D): number {
  return cross2D(b.x - a.x, b.y - a.y, p.x - a.x, p.y - a.y);
}

/**
 * Checks whether two closed segments `p1-p2` and `q1-q2` properly intersect
 * (strictly crossing, or hitting the interior of the wall segment).
 */
function segmentsIntersectInterior(p1: Point2D, p2: Point2D, q1: Point2D, q2: Point2D): boolean {
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const sx = q2.x - q1.x;
  const sy = q2.y - q1.y;
  const rxs = cross2D(rx, ry, sx, sy);
  const qpx = q1.x - p1.x;
  const qpy = q1.y - p1.y;

  if (Math.abs(rxs) <= EPSILON) {
    return false;
  }

  const t = cross2D(qpx, qpy, sx, sy) / rxs;
  const u = cross2D(qpx, qpy, rx, ry) / rxs;

  return t > EPSILON && t < 1 - EPSILON && u > EPSILON && u < 1 - EPSILON;
}

/**
 * Checks whether exact segment `a-b` is collinear with wall `c-d` with positive
 * overlap length while `attackerCenter` and `targetCenter` lie on opposite sides of the wall.
 */
function collinearSeparatingWallOverlap(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D,
  attackerCenter: Point2D,
  targetCenter: Point2D,
): boolean {
  const wx = d.x - c.x;
  const wy = d.y - c.y;
  const wallLenSq = wx * wx + wy * wy;
  if (wallLenSq <= EPSILON) {
    return false;
  }

  // Must be collinear with the supporting line of the wall.
  if (
    Math.abs(signedSideOfLine(a, c, d)) > EPSILON * Math.sqrt(wallLenSq)
    || Math.abs(signedSideOfLine(b, c, d)) > EPSILON * Math.sqrt(wallLenSq)
  ) {
    return false;
  }

  // Project A and B onto the wall parameter u in [0, 1].
  const ua = ((a.x - c.x) * wx + (a.y - c.y) * wy) / wallLenSq;
  const ub = ((b.x - c.x) * wx + (b.y - c.y) * wy) / wallLenSq;
  const overlapStart = Math.max(0, Math.min(ua, ub));
  const overlapEnd = Math.min(1, Math.max(ua, ub));
  if (overlapEnd - overlapStart <= EPSILON) {
    return false;
  }

  // Only blocks if the attacker's square and target's square sit on opposite sides of the wall.
  const sideA = signedSideOfLine(attackerCenter, c, d);
  const sideT = signedSideOfLine(targetCenter, c, d);
  return sideA * sideT < -EPSILON;
}

function pointOnSegmentInteriorParam(
  p: Point2D,
  a: Point2D,
  b: Point2D,
): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= EPSILON) {
    return null;
  }
  if (Math.abs(cross2D(dx, dy, p.x - a.x, p.y - a.y)) > EPSILON * Math.sqrt(lenSq) * 10) {
    return null;
  }
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  if (t > EPSILON && t < 1 - EPSILON) {
    return t;
  }
  return null;
}

/**
 * Checks whether a nudged ray passes strictly through a shared vertex where two or more
 * wall segments meet on opposite sides of the ray (e.g., tiled Foundry wall seams or a
 * solid 1x1 pillar corner crossed diagonally). Grazing an exterior doorway corner where
 * all walls stay on one side of the ray remains unobstructed (CRB p. 195).
 */
function findBlockedWallJunctionIds(
  nudgedA: Point2D,
  nudgedB: Point2D,
  walls: readonly WallSegment[],
  checkLineOfEffectOnly: boolean,
): string[] {
  interface VertexIncident {
    readonly vertex: Point2D;
    hasLeft: boolean;
    hasRight: boolean;
    readonly wallIds: Set<string>;
  }

  const byVertex = new Map<string, VertexIncident>();

  for (let wi = 0; wi < walls.length; wi += 1) {
    const wall = walls[wi]!;
    const applies = checkLineOfEffectOnly
      ? !wall.isLowWall && wall.blocksLineOfEffect !== false
      : wall.blocksCover !== false;
    if (!applies) continue;

    const endpoints: readonly [Point2D, Point2D] = [
      { x: wall.x1, y: wall.y1 },
      { x: wall.x2, y: wall.y2 },
    ];
    const wallId = wall.id ?? `wall-${wi}`;

    for (let ei = 0; ei < 2; ei += 1) {
      const v = endpoints[ei]!;
      const other = endpoints[1 - ei]!;
      if (pointOnSegmentInteriorParam(v, nudgedA, nudgedB) === null) {
        continue;
      }
      const side = signedSideOfLine(other, nudgedA, nudgedB);
      if (Math.abs(side) <= EPSILON) {
        continue;
      }
      const key = `${Math.round(v.x * 1e6)},${Math.round(v.y * 1e6)}`;
      let entry = byVertex.get(key);
      if (!entry) {
        entry = { vertex: v, hasLeft: false, hasRight: false, wallIds: new Set<string>() };
        byVertex.set(key, entry);
      }
      if (side > 0) entry.hasLeft = true;
      if (side < 0) entry.hasRight = true;
      entry.wallIds.add(wallId);
    }
  }

  const blocked = new Set<string>();
  for (const entry of byVertex.values()) {
    if (entry.hasLeft && entry.hasRight) {
      for (const id of entry.wallIds) {
        blocked.add(id);
      }
    }
  }
  return Array.from(blocked);
}

function doesWallBlockRay(
  attackerCorner: Point2D,
  targetCorner: Point2D,
  attackerCenter: Point2D,
  targetCenter: Point2D,
  wall: WallSegment,
): boolean {
  const c: Point2D = { x: wall.x1, y: wall.y1 };
  const d: Point2D = { x: wall.x2, y: wall.y2 };

  // Nudge endpoints microscopically inward toward each square's center so rays crossing
  // a wall shared by attacker or target square register cleanly, while rays leaning
  // around a corner or running along a same-side hallway wall stay unobstructed.
  const nudgedA: Point2D = {
    x: attackerCorner.x + (attackerCenter.x - attackerCorner.x) * RAY_NUDGE,
    y: attackerCorner.y + (attackerCenter.y - attackerCorner.y) * RAY_NUDGE,
  };
  const nudgedB: Point2D = {
    x: targetCorner.x + (targetCenter.x - targetCorner.x) * RAY_NUDGE,
    y: targetCorner.y + (targetCenter.y - targetCorner.y) * RAY_NUDGE,
  };

  if (segmentsIntersectInterior(nudgedA, nudgedB, c, d)) {
    return true;
  }

  return collinearSeparatingWallOverlap(
    attackerCorner,
    targetCorner,
    c,
    d,
    attackerCenter,
    targetCenter,
  );
}

/**
 * Tests whether nudged ray `nudgedA -> nudgedB` passes strictly through the interior
 * of an intervening creature's grid footprint (granting Soft Cover).
 */
function doesCreatureFootprintBlockRay(
  attackerCorner: Point2D,
  targetCorner: Point2D,
  attackerCenter: Point2D,
  targetCenter: Point2D,
  box: GridBounds,
): boolean {
  const p: Point2D = {
    x: attackerCorner.x + (attackerCenter.x - attackerCorner.x) * RAY_NUDGE,
    y: attackerCorner.y + (attackerCenter.y - attackerCorner.y) * RAY_NUDGE,
  };
  const q: Point2D = {
    x: targetCorner.x + (targetCenter.x - targetCorner.x) * RAY_NUDGE,
    y: targetCorner.y + (targetCenter.y - targetCorner.y) * RAY_NUDGE,
  };

  const dx = q.x - p.x;
  const dy = q.y - p.y;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) <= EPSILON) {
    if (p.x <= box.minX + EPSILON || p.x >= box.maxX - EPSILON) return false;
  } else {
    const tx1 = (box.minX - p.x) / dx;
    const tx2 = (box.maxX - p.x) / dx;
    tMin = Math.max(tMin, Math.min(tx1, tx2));
    tMax = Math.min(tMax, Math.max(tx1, tx2));
  }

  if (Math.abs(dy) <= EPSILON) {
    if (p.y <= box.minY + EPSILON || p.y >= box.maxY - EPSILON) return false;
  } else {
    const ty1 = (box.minY - p.y) / dy;
    const ty2 = (box.maxY - p.y) / dy;
    tMin = Math.max(tMin, Math.min(ty1, ty2));
    tMax = Math.min(tMax, Math.max(ty1, ty2));
  }

  if (tMax <= tMin + EPSILON) {
    return false;
  }

  const tMid = (tMin + tMax) / 2;
  const midX = p.x + tMid * dx;
  const midY = p.y + tMid * dy;
  return (
    midX > box.minX + EPSILON
    && midX < box.maxX - EPSILON
    && midY > box.minY + EPSILON
    && midY < box.maxY - EPSILON
  );
}

const COVER_SEVERITY: Readonly<Record<CoverLevel, number>> = Object.freeze({
  none: 0,
  partial: 1,
  soft: 2,
  cover: 3,
  improved: 4,
  total: 5,
});

function resolveWallCoverTier(wall: WallSegment): "partial" | "standard" | "improved" {
  if (wall.coverTier === "improved" || wall.isImprovedCover) return "improved";
  if (wall.coverTier === "partial" || wall.isPartialCover) return "partial";
  return "standard";
}

function classifyCoverFromRayCounts(
  totalRays: number,
  loeBlocked: number,
  improvedWallBlocked: number,
  standardWallBlocked: number,
  partialWallBlocked: number,
  softBlocked: number,
  overrideDegree?: "partial" | "improved",
): CoverLevel {
  let rawLevel: CoverLevel = "none";
  if (loeBlocked === totalRays) {
    rawLevel = "total";
  } else if (improvedWallBlocked > 0) {
    rawLevel = "improved";
  } else if (standardWallBlocked > 0) {
    rawLevel = "cover";
  } else if (softBlocked > 0) {
    rawLevel = "soft";
  } else if (partialWallBlocked > 0) {
    rawLevel = "partial";
  }
  if (rawLevel === "cover" && (overrideDegree === "partial" || overrideDegree === "improved")) {
    return overrideDegree;
  }
  return rawLevel;
}

/**
 * Evaluates PF1e CRB pp. 195-196 corner-to-corner Cover (+4), Soft Cover (+4),
 * Partial Cover (+2/+1), Improved Cover (+8/+4), adjacent melee 16-corner worst-case Cover,
 * Total Cover, and Improved Precise Shot bypass against walls and intervening creatures.
 */
export function evaluateCover(
  attacker: TacticalToken,
  target: TacticalToken,
  options: EvaluateCoverOptions = {},
): CoverEvaluationResult {
  const attackKind: TacticalAttackKind = options.attackKind ?? "ranged";
  const walls = options.walls ?? [];
  const creatures = options.creatures ?? [];
  const softCoverAcBonus = options.softCoverAcBonus ?? 4;
  const gridSizePx = options.gridSizePx ?? DEFAULT_GRID_SIZE_PX;
  const citation = createRuleCitation("CRB", { page: 195 });

  const isRanged = attackKind === "ranged" || attackKind === "ranged-touch";
  const distanceFt = measureTokenDistanceFt(attacker, target);
  const isAdjacentMelee = !isRanged && distanceFt <= 5;
  // CRB pp. 195-196: Soft cover applies to ranged attacks and non-adjacent melee (reach) attacks.
  const softCoverApplicable = isRanged || distanceFt > 5;

  const interveningCreatures = softCoverApplicable
    ? creatures
        .filter((c) => c.id !== attacker.id && c.id !== target.id && !c.conditions?.includes("dead"))
        .map((c) => ({ id: c.id, bounds: getTokenFootprint(c) }))
    : [];

  const attackerSquares = getTokenOccupiedSquares(attacker);
  const targetSquares = getTokenOccupiedSquares(target);

  const traceSingleRay = (
    cornerA: Point2D,
    cornerT: Point2D,
    centerA: Point2D,
    centerT: Point2D,
  ): {
    readonly ray: CoverRayResult;
    readonly wallTier: "none" | "partial" | "standard" | "improved";
  } => {
    const blockingWallIdSet = new Set<string>();
    let rayBlockedWall = false;
    let rayBlockedLoE = false;
    let wallTier: "none" | "partial" | "standard" | "improved" = "none";
    const promoteTier = (tier: "partial" | "standard" | "improved"): void => {
      if (tier === "improved") wallTier = "improved";
      else if (tier === "standard" && wallTier !== "improved") wallTier = "standard";
      else if (tier === "partial" && wallTier === "none") wallTier = "partial";
    };

    for (let wi = 0; wi < walls.length; wi += 1) {
      const wall = walls[wi]!;
      const wallBlocksCover = wall.blocksCover !== false;
      const wallBlocksLoE = wall.isLowWall || wall.isImprovedCover || wall.isPartialCover
        ? false
        : wall.blocksLineOfEffect !== false;
      if (!wallBlocksCover && !wallBlocksLoE) continue;

      if (doesWallBlockRay(cornerA, cornerT, centerA, centerT, wall)) {
        if (wallBlocksCover) {
          rayBlockedWall = true;
          promoteTier(resolveWallCoverTier(wall));
        }
        if (wallBlocksLoE) rayBlockedLoE = true;
        blockingWallIdSet.add(wall.id ?? `wall-${wi}`);
      }
    }

    // Check shared wall vertices (Foundry tiled wall seams & solid pillar corners).
    if (walls.length >= 2) {
      const nudgedA: Point2D = {
        x: cornerA.x + (centerA.x - cornerA.x) * RAY_NUDGE,
        y: cornerA.y + (centerA.y - cornerA.y) * RAY_NUDGE,
      };
      const nudgedB: Point2D = {
        x: cornerT.x + (centerT.x - cornerT.x) * RAY_NUDGE,
        y: cornerT.y + (centerT.y - cornerT.y) * RAY_NUDGE,
      };
      if (!rayBlockedWall) {
        const coverJunctionIds = findBlockedWallJunctionIds(nudgedA, nudgedB, walls, false);
        if (coverJunctionIds.length > 0) {
          rayBlockedWall = true;
          promoteTier("standard");
          for (const id of coverJunctionIds) blockingWallIdSet.add(id);
        }
      }
      if (!rayBlockedLoE) {
        const loeJunctionIds = findBlockedWallJunctionIds(nudgedA, nudgedB, walls, true);
        if (loeJunctionIds.length > 0) {
          rayBlockedLoE = true;
          for (const id of loeJunctionIds) blockingWallIdSet.add(id);
        }
      }
    }

    const blockingWallIds = Array.from(blockingWallIdSet);

    const blockingCreatureIds: string[] = [];
    let rayBlockedCreature = false;
    for (const ic of interveningCreatures) {
      if (doesCreatureFootprintBlockRay(cornerA, cornerT, centerA, centerT, ic.bounds)) {
        rayBlockedCreature = true;
        blockingCreatureIds.push(ic.id);
      }
    }

    return {
      ray: {
        attackerCorner: cornerA,
        targetCorner: cornerT,
        blockedByWall: rayBlockedWall,
        blockedLineOfEffect: rayBlockedLoE,
        blockedByCreature: rayBlockedCreature,
        blockingWallIds,
        blockingCreatureIds,
      },
      wallTier,
    };
  };

  interface CandidateEvaluation {
    readonly attackerSquare: GridCoord;
    readonly attackerCorner: Point2D;
    readonly targetSquare: GridCoord;
    readonly rays: CoverRayResult[];
    readonly wallBlocked: number;
    readonly loeBlocked: number;
    readonly softBlocked: number;
    readonly rawLevel: CoverLevel;
    readonly distSq: number;
  }

  let best: CandidateEvaluation | null = null;

  if (isAdjacentMelee) {
    // CRB p. 195: Adjacent melee grants cover if ANY of the 16 corner-to-corner lines passes through a wall.
    const adjacentPairs: Array<{ readonly sqA: GridCoord; readonly sqT: GridCoord }> = [];
    for (const sqA of attackerSquares) {
      for (const sqT of targetSquares) {
        if (measurePf1DistanceFt(sqA, sqT) <= 5) {
          adjacentPairs.push({ sqA, sqT });
        }
      }
    }
    if (adjacentPairs.length === 0) {
      for (const sqA of attackerSquares) {
        for (const sqT of targetSquares) {
          adjacentPairs.push({ sqA, sqT });
        }
      }
    }

    for (const { sqA, sqT } of adjacentPairs) {
      const centerA = getSquareCenter(sqA);
      const centerT = getSquareCenter(sqT);
      const cornersA = getSquareCorners(sqA);
      const cornersT = getSquareCorners(sqT);

      const rays: CoverRayResult[] = [];
      let wallBlocked = 0;
      let loeBlocked = 0;
      let improvedWallBlocked = 0;
      let standardWallBlocked = 0;
      let partialWallBlocked = 0;
      let worstCornerA = cornersA[0]!;
      let worstCornerWallCount = -1;

      for (const cornerA of cornersA) {
        let cornerWallCount = 0;
        for (const cornerT of cornersT) {
          const { ray, wallTier } = traceSingleRay(cornerA, cornerT, centerA, centerT);
          rays.push(ray);
          if (ray.blockedByWall) {
            wallBlocked += 1;
            cornerWallCount += 1;
            if (wallTier === "improved") improvedWallBlocked += 1;
            else if (wallTier === "partial") partialWallBlocked += 1;
            else standardWallBlocked += 1;
          }
          if (ray.blockedLineOfEffect) loeBlocked += 1;
        }
        if (cornerWallCount > worstCornerWallCount) {
          worstCornerWallCount = cornerWallCount;
          worstCornerA = cornerA;
        }
      }

      const rawLevel = classifyCoverFromRayCounts(
        16,
        loeBlocked,
        improvedWallBlocked,
        standardWallBlocked,
        partialWallBlocked,
        0,
        options.coverDegreeOverride,
      );
      const distSq = (centerA.x - centerT.x) ** 2 + (centerA.y - centerT.y) ** 2;
      const isBetter =
        best === null
        || COVER_SEVERITY[rawLevel] < COVER_SEVERITY[best.rawLevel]
        || (
          COVER_SEVERITY[rawLevel] === COVER_SEVERITY[best.rawLevel]
          && (
            wallBlocked < best.wallBlocked
            || (wallBlocked === best.wallBlocked && distSq < best.distSq - EPSILON)
          )
        );
      if (isBetter) {
        best = {
          attackerSquare: sqA,
          attackerCorner: worstCornerA,
          targetSquare: sqT,
          rays,
          wallBlocked,
          loeBlocked,
          softBlocked: 0,
          rawLevel,
          distSq,
        };
      }
    }
  } else {
    // Ranged & non-adjacent reach attacks: attacker picks the single best corner (CRB p. 195).
    for (const sqA of attackerSquares) {
      const centerA = getSquareCenter(sqA);
      const cornersA = getSquareCorners(sqA);

      for (const sqT of targetSquares) {
        const centerT = getSquareCenter(sqT);
        const cornersT = getSquareCorners(sqT);

        for (const cornerA of cornersA) {
          const rays: CoverRayResult[] = [];
          let wallBlocked = 0;
          let loeBlocked = 0;
          let softBlocked = 0;
          let improvedWallBlocked = 0;
          let standardWallBlocked = 0;
          let partialWallBlocked = 0;

          for (const cornerT of cornersT) {
            const { ray, wallTier } = traceSingleRay(cornerA, cornerT, centerA, centerT);
            rays.push(ray);
            if (ray.blockedByWall) {
              wallBlocked += 1;
              if (wallTier === "improved") improvedWallBlocked += 1;
              else if (wallTier === "partial") partialWallBlocked += 1;
              else standardWallBlocked += 1;
            }
            if (ray.blockedLineOfEffect) loeBlocked += 1;
            if (ray.blockedByCreature) softBlocked += 1;
          }

          const rawLevel = classifyCoverFromRayCounts(
            4,
            loeBlocked,
            improvedWallBlocked,
            standardWallBlocked,
            partialWallBlocked,
            softBlocked,
            options.coverDegreeOverride,
          );

          const distSq = (cornerA.x - centerT.x) ** 2 + (cornerA.y - centerT.y) ** 2;

          const isBetter =
            best === null
            || COVER_SEVERITY[rawLevel] < COVER_SEVERITY[best.rawLevel]
            || (
              COVER_SEVERITY[rawLevel] === COVER_SEVERITY[best.rawLevel]
              && (
                wallBlocked + softBlocked < best.wallBlocked + best.softBlocked
                || (
                  wallBlocked + softBlocked === best.wallBlocked + best.softBlocked
                  && distSq < best.distSq - EPSILON
                )
              )
            );

          if (isBetter) {
            best = {
              attackerSquare: sqA,
              attackerCorner: cornerA,
              targetSquare: sqT,
              rays,
              wallBlocked,
              loeBlocked,
              softBlocked,
              rawLevel,
              distSq,
            };
          }
        }
      }
    }
  }

  // Guaranteed non-null because every token has at least 1 occupied square.
  const chosen = best!;
  const rawCoverLevel = chosen.rawLevel;

  // Improved Precise Shot (CRB p. 128): ranged attacks ignore anything less than Total Cover.
  const ignoredByImprovedPreciseShot =
    isRanged
    && attacker.hasImprovedPreciseShot === true
    && rawCoverLevel !== "none"
    && rawCoverLevel !== "total";

  const effectiveCoverLevel: CoverLevel = ignoredByImprovedPreciseShot ? "none" : rawCoverLevel;

  let acBonus = 0;
  let reflexSaveBonus = 0;
  let canAttack = true;
  const predicateOptions: string[] = [];

  switch (effectiveCoverLevel) {
    case "total":
      acBonus = 0;
      reflexSaveBonus = 0;
      canAttack = false;
      predicateOptions.push("target:cover:total");
      break;
    case "improved":
      acBonus = 8;
      reflexSaveBonus = 4;
      predicateOptions.push("target:cover", "target:cover:improved");
      break;
    case "cover":
      acBonus = 4;
      reflexSaveBonus = 2;
      predicateOptions.push("target:cover", "target:cover:standard");
      break;
    case "soft":
      acBonus = softCoverAcBonus;
      reflexSaveBonus = 0;
      predicateOptions.push("target:cover", "target:cover:soft");
      break;
    case "partial":
      acBonus = 2;
      reflexSaveBonus = 1;
      predicateOptions.push("target:cover", "target:cover:partial");
      break;
    case "none":
      break;
  }

  const renderRays: OverlayLineDescriptor[] = effectiveCoverLevel === "none"
    ? []
    : chosen.rays.map((ray): OverlayLineDescriptor => {
      if (ray.blockedByWall) {
        return {
          kind: "cover-ray-wall",
          fromGrid: ray.attackerCorner,
          toGrid: ray.targetCorner,
          fromPx: gridPointToPixels(ray.attackerCorner, gridSizePx),
          toPx: gridPointToPixels(ray.targetCorner, gridSizePx),
          color: 0xb54343,
          alpha: 0.7,
          widthPx: 1.5,
          dashed: true,
        };
      }
      if (ray.blockedByCreature) {
        return {
          kind: "cover-ray-soft",
          fromGrid: ray.attackerCorner,
          toGrid: ray.targetCorner,
          fromPx: gridPointToPixels(ray.attackerCorner, gridSizePx),
          toPx: gridPointToPixels(ray.targetCorner, gridSizePx),
          color: 0x6c8aa5,
          alpha: 0.6,
          widthPx: 1.5,
          dashed: true,
        };
      }
      return {
        kind: "cover-ray-clear",
        fromGrid: ray.attackerCorner,
        toGrid: ray.targetCorner,
        fromPx: gridPointToPixels(ray.attackerCorner, gridSizePx),
        toPx: gridPointToPixels(ray.targetCorner, gridSizePx),
        color: 0x53c987,
        alpha: 0.42,
        widthPx: 1,
        dashed: false,
      };
    });

  const targetCenter = getTokenCenter(target);
  const targetBounds = getTokenFootprint(target);
  const badgePosGrid: Point2D = { x: targetCenter.x, y: targetBounds.minY - 0.15 };

  let badge: OverlayBadgeDescriptor | null = null;
  if (effectiveCoverLevel === "total") {
    badge = {
      kind: "cover-badge",
      positionGrid: badgePosGrid,
      positionPx: gridPointToPixels(badgePosGrid, gridSizePx),
      text: "Total Cover",
      tone: "crimson",
    };
  } else if (effectiveCoverLevel === "improved") {
    badge = {
      kind: "cover-badge",
      positionGrid: badgePosGrid,
      positionPx: gridPointToPixels(badgePosGrid, gridSizePx),
      text: "+8 Improved Cover",
      tone: "crimson",
    };
  } else if (effectiveCoverLevel === "cover") {
    badge = {
      kind: "cover-badge",
      positionGrid: badgePosGrid,
      positionPx: gridPointToPixels(badgePosGrid, gridSizePx),
      text: "+4 Cover",
      tone: "crimson",
    };
  } else if (effectiveCoverLevel === "soft") {
    badge = {
      kind: "cover-badge",
      positionGrid: badgePosGrid,
      positionPx: gridPointToPixels(badgePosGrid, gridSizePx),
      text: `+${softCoverAcBonus} Soft Cover`,
      tone: "slate",
    };
  } else if (effectiveCoverLevel === "partial") {
    badge = {
      kind: "cover-badge",
      positionGrid: badgePosGrid,
      positionPx: gridPointToPixels(badgePosGrid, gridSizePx),
      text: "+2 Partial Cover",
      tone: "slate",
    };
  }

  return {
    rawCoverLevel,
    effectiveCoverLevel,
    acBonus,
    reflexSaveBonus,
    canAttack,
    ignoredByImprovedPreciseShot,
    softCoverApplicable,
    chosenAttackerSquare: chosen.attackerSquare,
    chosenAttackerCorner: chosen.attackerCorner,
    chosenTargetSquare: chosen.targetSquare,
    rays: chosen.rays,
    wallBlockedRayCount: chosen.wallBlocked,
    lineOfEffectBlockedRayCount: chosen.loeBlocked,
    softCoverBlockedRayCount: chosen.softBlocked,
    predicateOptions,
    renderRays,
    badge,
    citation,
  };
}

/* -------------------------------------------------------------------------- */
/*  Subsystem 4: Hover/Drag-Only AoO Movement Threat Preview (CRB pp. 180-193)*/
/* -------------------------------------------------------------------------- */

export type MovementActionMode = "normal" | "five-foot-step" | "withdraw";

export interface PreviewMovementAoOOptions {
  readonly movementMode?: MovementActionMode;
  readonly difficultTerrain?: boolean;
  /** Moving at full speed while using Acrobatics adds +10 to the DC (CRB p. 87). */
  readonly acrobaticsFullSpeed?: boolean;
  readonly walls?: readonly WallSegment[];
  /** Optional full list of creatures on the scene (allies + enemies) for Soft Cover AoO blocking (CRB p. 195). */
  readonly creatures?: readonly TacticalToken[];
  readonly gridSizePx?: number;
}

export interface ProvokingEnemyDetail {
  readonly enemyId: string;
  readonly enemyName: string;
  readonly cmd: number;
  readonly throughEnemySpace: boolean;
  readonly acrobaticsDc: number;
  readonly acrobaticsPrompt: string;
  readonly remainingAoOsBefore: number;
  readonly remainingAoOsAfter: number;
  readonly hasCombatReflexes: boolean;
}

export interface MovementAoOProvocation {
  readonly stepIndex: number;
  readonly fromSquare: GridCoord;
  readonly toSquare: GridCoord;
  readonly enemies: readonly ProvokingEnemyDetail[];
  /** Highest required Acrobatics DC to clear all provoking foes on this step. */
  readonly acrobaticsDc: number;
  readonly throughEnemySpace: boolean;
  readonly acrobaticsPrompt: string;
  readonly chevron: OverlayChevronDescriptor;
}

export interface MovementAoOPreviewResult {
  readonly moverId: string;
  readonly movementMode: MovementActionMode;
  readonly expandedPath: readonly GridCoord[];
  readonly totalDistanceFt: number;
  readonly isValidFiveFootStep: boolean;
  readonly withdrawFirstSquareProtected: boolean;
  readonly provokesAny: boolean;
  readonly totalProvokingSteps: number;
  readonly totalAoOsProvoked: number;
  readonly provocations: readonly MovementAoOProvocation[];
  /** Minimal red-chevron markers strictly along the dragged preview path. */
  readonly markers: readonly OverlayChevronDescriptor[];
  /** Remaining AoO budget per hostile token after this previewed movement. */
  readonly remainingAoOBudgetByEnemy: Readonly<Record<string, number>>;
  readonly citation: RuleCitation;
}

/**
 * Expands a dragged waypoint sequence into discrete adjacent grid steps
 * (step-by-step Chebyshev walk preserving diagonals).
 */
export function expandGridWaypoints(waypoints: readonly GridCoord[]): GridCoord[] {
  if (waypoints.length === 0) {
    return [];
  }
  const expanded: GridCoord[] = [{ x: waypoints[0]!.x, y: waypoints[0]!.y }];

  for (let i = 1; i < waypoints.length; i += 1) {
    const target = waypoints[i]!;
    let cur = expanded[expanded.length - 1]!;
    while (cur.x !== target.x || cur.y !== target.y) {
      const stepX = Math.sign(target.x - cur.x);
      const stepY = Math.sign(target.y - cur.y);
      cur = { x: cur.x + stepX, y: cur.y + stepY };
      expanded.push(cur);
    }
  }
  return expanded;
}

/**
 * Computes exact PF1e 1-2-1-2 movement cost in feet along an expanded step path.
 */
export function measurePathDistanceFt(expandedPath: readonly GridCoord[]): number {
  let diagonals = 0;
  let totalFt = 0;
  for (let i = 0; i < expandedPath.length - 1; i += 1) {
    const from = expandedPath[i]!;
    const to = expandedPath[i + 1]!;
    const isDiag = from.x !== to.x && from.y !== to.y;
    if (isDiag) {
      diagonals += 1;
      totalFt += diagonals % 2 === 0 ? 10 : 5;
    } else if (from.x !== to.x || from.y !== to.y) {
      totalFt += 5;
    }
  }
  return totalFt;
}

/**
 * Computes remaining Attacks of Opportunity for a creature this round (CRB pp. 119, 180-181).
 * Flat-footed creatures have 0 AoOs unless they possess Combat Reflexes.
 */
export function getRemainingAoOBudget(enemy: TacticalToken): number {
  if (isTokenIncapacitated(enemy)) {
    return 0;
  }
  if (enemy.isFlatFooted && !enemy.hasCombatReflexes) {
    return 0;
  }
  if (enemy.remainingAoOs !== undefined) {
    return Math.max(0, Math.floor(enemy.remainingAoOs));
  }
  const maxPerRound = enemy.hasCombatReflexes
    ? 1 + Math.max(0, Math.floor(enemy.dexMod ?? 0))
    : 1;
  const used = Math.max(0, Math.floor(enemy.aoosUsedThisRound ?? 0));
  return Math.max(0, maxPerRound - used);
}

function footprintsOverlap(a: GridBounds, b: GridBounds): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

/**
 * Previews EVERY square along a dragged movement waypoint path where leaving a
 * threatened square provokes an Attack of Opportunity (CRB pp. 180-181, 188, 193).
 *
 * Enforces:
 * - 5-foot step immunity (when 5 ft and not difficult terrain).
 * - Withdraw first-square immunity against visible enemies (second threatened square provokes!).
 * - One AoO per enemy per movement action (CRB p. 181).
 * - Combat Reflexes remaining AoO budget (and flat-footed AoO suppression without Combat Reflexes).
 * - Acrobatics DC `CMD` (threatened square) vs `CMD + 5` (moving through enemy space) + `+2` per extra foe.
 * - Wall Cover blocking melee AoOs (CRB p. 195).
 */
export function previewMovementAoOs(
  mover: TacticalToken,
  waypoints: readonly GridCoord[],
  enemies: readonly TacticalToken[],
  options: PreviewMovementAoOOptions = {},
): MovementAoOPreviewResult {
  const movementMode: MovementActionMode = options.movementMode ?? "normal";
  const gridSizePx = options.gridSizePx ?? DEFAULT_GRID_SIZE_PX;
  const citation = createRuleCitation("CRB", { page: 180 });

  const expandedPath = expandGridWaypoints(
    waypoints.length > 0 ? waypoints : [{ x: mover.x, y: mover.y }],
  );
  const totalDistanceFt = measurePathDistanceFt(expandedPath);

  const coverCreatures = options.creatures ?? [mover, ...enemies];
  const moverConds = new Set((mover.conditions ?? []).map((c) => c.toLowerCase()));
  const fiveFootBlockedByCondition =
    moverConds.has("prone") || moverConds.has("grappled") || moverConds.has("pinned");
  const isValidFiveFootStep =
    movementMode === "five-foot-step"
    && !options.difficultTerrain
    && !fiveFootBlockedByCondition
    && expandedPath.length <= 2
    && totalDistanceFt <= 5;

  // Prepare enemy threat rings & AoO budgets.
  const hostileEnemies = enemies.filter((e) => e.id !== mover.id && !areTokensAllied(mover, e));
  const budgetMap = new Map<string, number>();
  const ringMap = new Map<string, ReachRingResult>();
  const enemyFootprintMap = new Map<string, GridBounds>();

  for (const enemy of hostileEnemies) {
    budgetMap.set(enemy.id, getRemainingAoOBudget(enemy));
    ringMap.set(enemy.id, computeReachRing(enemy, { offTurnOnly: true, gridSizePx }));
    enemyFootprintMap.set(enemy.id, getTokenFootprint(enemy));
  }

  if (expandedPath.length < 2 || isValidFiveFootStep) {
    return {
      moverId: mover.id,
      movementMode,
      expandedPath,
      totalDistanceFt,
      isValidFiveFootStep,
      withdrawFirstSquareProtected: false,
      provokesAny: false,
      totalProvokingSteps: 0,
      totalAoOsProvoked: 0,
      provocations: [],
      markers: [],
      remainingAoOBudgetByEnemy: Object.fromEntries(budgetMap),
      citation,
    };
  }

  // CRB p. 181: Moving out of multiple squares threatened by the same opponent in one
  // movement action only provokes once from that opponent.
  const provokedEnemiesThisMove = new Set<string>();
  let totalEnemiesAvoidedCount = 0;
  let withdrawFirstSquareProtected = false;
  const provocations: MovementAoOProvocation[] = [];
  const markers: OverlayChevronDescriptor[] = [];
  let totalAoOsProvoked = 0;

  for (let stepIndex = 0; stepIndex < expandedPath.length - 1; stepIndex += 1) {
    const fromSquare = expandedPath[stepIndex]!;
    const toSquare = expandedPath[stepIndex + 1]!;
    const moverAtFrom: TacticalToken = { ...mover, x: fromSquare.x, y: fromSquare.y };
    const moverAtTo: TacticalToken = { ...mover, x: toSquare.x, y: toSquare.y };
    const fromBounds = getTokenFootprint(moverAtFrom);
    const toBounds = getTokenFootprint(moverAtTo);
    const fromSquares = getTokenOccupiedSquares(moverAtFrom);

    const stepProvokingEnemies: ProvokingEnemyDetail[] = [];

    for (const enemy of hostileEnemies) {
      if (provokedEnemiesThisMove.has(enemy.id)) {
        continue;
      }

      const remainingBefore = budgetMap.get(enemy.id) ?? 0;
      if (remainingBefore <= 0) {
        continue;
      }

      const enemyRing = ringMap.get(enemy.id)!;
      if (!enemyRing.canThreaten) {
        continue;
      }

      // Leaving a square threatened by `enemy` provokes (or moving through enemy's own space).
      const enemyFootprint = enemyFootprintMap.get(enemy.id)!;
      const leavesThreatenedSquare = fromSquares.some((sq) => enemyRing.threatenedKeySet.has(coordKey(sq.x, sq.y)));
      const entersEnemySpace = footprintsOverlap(toBounds, enemyFootprint);
      const leavesEnemySpace = footprintsOverlap(fromBounds, enemyFootprint);

      if (!leavesThreatenedSquare && !entersEnemySpace && !leavesEnemySpace) {
        continue;
      }

      // CRB p. 195: Cannot take AoOs against an opponent with wall Cover OR Soft Cover relative to you.
      const coverAtFrom = evaluateCover(enemy, moverAtFrom, {
        attackKind: "melee",
        walls: options.walls,
        creatures: coverCreatures,
      });
      if (coverAtFrom.rawCoverLevel !== "none") {
        continue;
      }

      // CRB p. 193: Withdraw protects the starting square (stepIndex === 0) from VISIBLE enemies.
      if (movementMode === "withdraw" && stepIndex === 0 && !enemy.invisible && !enemy.unseenByMover) {
        withdrawFirstSquareProtected = true;
        continue;
      }

      provokedEnemiesThisMove.add(enemy.id);
      const remainingAfter = Math.max(0, remainingBefore - 1);
      budgetMap.set(enemy.id, remainingAfter);

      totalEnemiesAvoidedCount += 1;
      const extraOpponentPenalty = Math.max(0, (totalEnemiesAvoidedCount - 1) * 2);
      const fullSpeedPenalty = options.acrobaticsFullSpeed ? 10 : 0;
      const pathEntersEnemySpace = expandedPath.some((sq, idx) =>
        idx >= stepIndex && footprintsOverlap(getTokenFootprint({ ...mover, x: sq.x, y: sq.y }), enemyFootprint),
      );
      const throughEnemySpace = entersEnemySpace || leavesEnemySpace || pathEntersEnemySpace;
      const baseCmd = enemy.cmd ?? 10;
      const spaceModifier = throughEnemySpace ? 5 : 0;
      const acrobaticsDc = baseCmd + spaceModifier + extraOpponentPenalty + fullSpeedPenalty;

      const dcParts: string[] = [throughEnemySpace ? "CMD + 5" : "CMD"];
      if (extraOpponentPenalty > 0) dcParts.push(`+${extraOpponentPenalty} foes`);
      if (fullSpeedPenalty > 0) dcParts.push("+10 full speed");
      const acrobaticsPrompt = `Acrobatics DC ${acrobaticsDc} (${dcParts.join(", ")})`;

      stepProvokingEnemies.push({
        enemyId: enemy.id,
        enemyName: enemy.name ?? enemy.id,
        cmd: baseCmd,
        throughEnemySpace,
        acrobaticsDc,
        acrobaticsPrompt,
        remainingAoOsBefore: remainingBefore,
        remainingAoOsAfter: remainingAfter,
        hasCombatReflexes: enemy.hasCombatReflexes === true,
      });
    }

    if (stepProvokingEnemies.length === 0) {
      continue;
    }

    totalAoOsProvoked += stepProvokingEnemies.length;

    // Pick peak DC & prompt for the minimal red chevron marker along this drag step.
    let highestDc = -Infinity;
    let peakPrompt = "";
    let anyThroughSpace = false;
    for (const detail of stepProvokingEnemies) {
      if (detail.throughEnemySpace) anyThroughSpace = true;
      if (detail.acrobaticsDc > highestDc) {
        highestDc = detail.acrobaticsDc;
        peakPrompt = detail.acrobaticsPrompt;
      }
    }

    const fromCenter = getTokenCenter(moverAtFrom);
    const toCenter = getTokenCenter(moverAtTo);
    const markerGrid: Point2D = {
      x: (fromCenter.x + toCenter.x) / 2,
      y: (fromCenter.y + toCenter.y) / 2,
    };
    const angleRad = Math.atan2(toCenter.y - fromCenter.y, toCenter.x - fromCenter.x);

    const chevron: OverlayChevronDescriptor = {
      kind: "aoo-chevron",
      positionGrid: markerGrid,
      positionPx: gridPointToPixels(markerGrid, gridSizePx),
      angleRad,
      color: 0xd9383a,
      alpha: 0.85,
      sizePx: Math.round(gridSizePx * 0.22),
      label: `AoO — ${peakPrompt}`,
      stepIndex,
    };

    markers.push(chevron);
    provocations.push({
      stepIndex,
      fromSquare,
      toSquare,
      enemies: stepProvokingEnemies,
      acrobaticsDc: highestDc,
      throughEnemySpace: anyThroughSpace,
      acrobaticsPrompt: peakPrompt,
      chevron,
    });
  }

  return {
    moverId: mover.id,
    movementMode,
    expandedPath,
    totalDistanceFt,
    isValidFiveFootStep: false,
    withdrawFirstSquareProtected,
    provokesAny: provocations.length > 0,
    totalProvokingSteps: provocations.length,
    totalAoOsProvoked,
    provocations,
    markers,
    remainingAoOBudgetByEnemy: Object.fromEntries(budgetMap),
    citation,
  };
}

/* -------------------------------------------------------------------------- */
/*  Opt-In / Hover-Triggered Render Plan Orchestrator & PIXI Adapter          */
/* -------------------------------------------------------------------------- */

export interface TacticalOverlaySceneInputs {
  readonly flanking?: FlankingEvaluationResult | null;
  readonly cover?: CoverEvaluationResult | null;
  readonly reach?: ReachRingResult | null;
  readonly movementAoO?: MovementAoOPreviewResult | null;
}

/**
 * Builds the final PIXI render descriptor frame while strictly enforcing the
 * Progressive Disclosure & Zero Clutter Rule:
 * - Emits ZERO render primitives when `settings.tacticalOverlaysEnabled` is `false` (default).
 * - Emits ZERO render primitives when `interaction.mode === "idle"` (never permanent map noise).
 * - Always preserves silent Stage-5 `predicateOptions` so rules math remains active even when
 *   visual canvas overlays are disabled.
 */
export function buildTacticalOverlayFrame(
  settings: Partial<TacticalOverlaySettings> | undefined,
  interaction: TacticalOverlayInteraction,
  inputs: TacticalOverlaySceneInputs,
): TacticalOverlayRenderPlan {
  const resolved: TacticalOverlaySettings = {
    ...DEFAULT_TACTICAL_OVERLAY_SETTINGS,
    ...settings,
  };

  // Collect silent Stage-5 predicates regardless of visual overlay visibility.
  const predicateSet = new Set<string>();
  if (inputs.flanking) {
    for (const opt of inputs.flanking.predicateOptions) predicateSet.add(opt);
  }
  if (inputs.cover) {
    for (const opt of inputs.cover.predicateOptions) predicateSet.add(opt);
  }
  const predicateOptions = Array.from(predicateSet);

  const emptyHidden = (
    suppressedReason: NonNullable<TacticalOverlayRenderPlan["suppressedReason"]>,
  ): TacticalOverlayRenderPlan => ({
    visible: false,
    interactionMode: interaction.mode,
    suppressedReason,
    lines: [],
    polygons: [],
    chevrons: [],
    badges: [],
    predicateOptions,
  });

  if (!resolved.tacticalOverlaysEnabled) {
    return emptyHidden("disabled-by-default");
  }

  if (interaction.mode === "idle") {
    return emptyHidden("idle-no-hover-or-drag");
  }

  if ((interaction.mode === "hover" || interaction.mode === "target-hover") && !resolved.showOnHover) {
    return emptyHidden("hover-disabled");
  }

  if (interaction.mode === "drag" && !resolved.showOnDrag) {
    return emptyHidden("drag-disabled");
  }

  const lines: OverlayLineDescriptor[] = [];
  const polygons: OverlayPolygonDescriptor[] = [];
  const chevrons: OverlayChevronDescriptor[] = [];
  const badges: OverlayBadgeDescriptor[] = [];

  if (interaction.mode === "hover") {
    if (resolved.showReach && inputs.reach) {
      polygons.push(...inputs.reach.renderPolygons);
    }
    if (resolved.showFlanking && inputs.flanking?.isFlanking && inputs.flanking.renderSegment) {
      lines.push(inputs.flanking.renderSegment);
      if (inputs.flanking.badge) badges.push(inputs.flanking.badge);
    }
    if (resolved.showCover && inputs.cover && inputs.cover.effectiveCoverLevel !== "none") {
      lines.push(...inputs.cover.renderRays);
      if (inputs.cover.badge) badges.push(inputs.cover.badge);
    }
  } else if (interaction.mode === "target-hover") {
    if (resolved.showFlanking && inputs.flanking?.isFlanking && inputs.flanking.renderSegment) {
      lines.push(inputs.flanking.renderSegment);
      if (inputs.flanking.badge) badges.push(inputs.flanking.badge);
    }
    if (resolved.showCover && inputs.cover && inputs.cover.effectiveCoverLevel !== "none") {
      lines.push(...inputs.cover.renderRays);
      if (inputs.cover.badge) badges.push(inputs.cover.badge);
    }
  } else if (interaction.mode === "drag") {
    if (resolved.showMovementAoO && inputs.movementAoO?.provokesAny) {
      chevrons.push(...inputs.movementAoO.markers);
    }
    if (resolved.showFlanking && inputs.flanking?.isFlanking && inputs.flanking.renderSegment) {
      lines.push(inputs.flanking.renderSegment);
      if (inputs.flanking.badge) badges.push(inputs.flanking.badge);
    }
  }

  const hasPrimitives =
    lines.length > 0 || polygons.length > 0 || chevrons.length > 0 || badges.length > 0;

  return {
    visible: hasPrimitives,
    interactionMode: interaction.mode,
    suppressedReason: null,
    lines,
    polygons,
    chevrons,
    badges,
    predicateOptions,
  };
}

/**
 * Pure PIXI graphics renderer adapter. Clears the graphics container first and paints
 * primitives ONLY when `plan.visible === true`.
 */
export function renderTacticalOverlayPlan(
  graphics: PixiGraphicsLike,
  plan: TacticalOverlayRenderPlan,
): void {
  graphics.clear();
  if (!plan.visible) {
    return;
  }

  for (const poly of plan.polygons) {
    const flatPoints: number[] = [];
    for (const pt of poly.pointsPx) {
      flatPoints.push(pt.x, pt.y);
    }
    graphics.lineStyle(poly.strokeWidthPx, poly.strokeColor, poly.strokeAlpha);
    graphics.beginFill(poly.fillColor, poly.fillAlpha);
    graphics.drawPolygon(flatPoints);
    graphics.endFill();
  }

  for (const line of plan.lines) {
    graphics.lineStyle(line.widthPx, line.color, line.alpha);
    graphics.moveTo(line.fromPx.x, line.fromPx.y);
    graphics.lineTo(line.toPx.x, line.toPx.y);
  }

  for (const chevron of plan.chevrons) {
    const { x, y } = chevron.positionPx;
    const s = chevron.sizePx;
    const cos = Math.cos(chevron.angleRad);
    const sin = Math.sin(chevron.angleRad);

    // Subtle directional chevron tip pointing along the dragged step direction.
    const tipX = x + cos * s * 0.55;
    const tipY = y + sin * s * 0.55;
    const backLeftX = x - cos * s * 0.45 - sin * s * 0.55;
    const backLeftY = y - sin * s * 0.45 + cos * s * 0.55;
    const backRightX = x - cos * s * 0.45 + sin * s * 0.55;
    const backRightY = y - sin * s * 0.45 - cos * s * 0.55;

    graphics.lineStyle(2.5, chevron.color, chevron.alpha);
    graphics.moveTo(backLeftX, backLeftY);
    graphics.lineTo(tipX, tipY);
    graphics.lineTo(backRightX, backRightY);
  }
}
