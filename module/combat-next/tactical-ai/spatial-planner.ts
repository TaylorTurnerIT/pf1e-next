/**
 * Pure-TS Spatial Geometry, Multi-Square Footprints, 3D Altitude, Dijkstra Pathfinding
 * with Path-Level AoOs, Full-Grid Zero-FF AoE/Terrain Placement, and Incremental Threat Grid.
 *
 * Dual-wall support:
 * - Supports integer tile walls (for 100% parity with Python `engine/spatial.py` golden vectors).
 * - Supports Foundry v14 continuous vector `WallSegment[]` (via `SceneWallCache` / `WallSegment`),
 *   blocking movement step transitions, LoS, and Cover along exact cell edges and doors.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 */

import type { WallSegment } from "../../ux-next/canvas/tactical-overlays";
import {
  isUnitAlive,
  unitBuffConcealment,
  unitCanAct,
  unitFootprintTiles,
  unitSpeedMultiplier,
  type TacticalAoESpec,
  type TacticalBattleMapInput,
  type TacticalCreatureSpec,
  type TacticalTerrainSpec,
  type TacticalTileModifier,
  type TacticalUnit,
} from "./types";

export function tileKey(x: number, y: number): string {
  return `${x},${y}`;
}

function parseTileKey(key: string): [number, number] {
  const idx = key.indexOf(",");
  return [Number(key.slice(0, idx)), Number(key.slice(idx + 1))];
}

function popcount(n: number): number {
  let x = n >>> 0;
  let c = 0;
  while (x !== 0) {
    x &= x - 1;
    c += 1;
  }
  return c;
}

function segmentsProperlyIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number): number =>
    (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x);
  const d1 = ccw(ax, ay, bx, by, cx, cy);
  const d2 = ccw(ax, ay, bx, by, dx, dy);
  const d3 = ccw(cx, cy, dx, dy, ax, ay);
  const d4 = ccw(cx, cy, dx, dy, bx, by);
  if (((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9))
    && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9))) {
    return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/*  1. TacticalBattleMap (Tile Walls + Foundry Vector WallSegments)           */
/* -------------------------------------------------------------------------- */

export class TacticalBattleMap {
  readonly width: number;
  readonly height: number;
  readonly walls: Set<string>;
  readonly wallSegments: readonly WallSegment[];
  readonly modifiers: Map<string, TacticalTileModifier>;
  readonly objectives: Map<string, number>;

  constructor(input: TacticalBattleMapInput) {
    this.width = Math.max(1, Math.trunc(input.width));
    this.height = Math.max(1, Math.trunc(input.height));
    this.walls = new Set((input.walls ?? []).map(([x, y]) => tileKey(x, y)));
    this.wallSegments = input.wallSegments ? [...input.wallSegments] : [];
    this.modifiers = new Map();
    for (const m of input.modifiers ?? []) {
      this.modifiers.set(tileKey(m.x, m.y), {
        kind: m.kind,
        difficult: m.difficult,
        concealment: m.concealment,
        blocksMove: m.blocksMove,
        blocksLos: m.blocksLos,
        turnsLeft: m.turnsLeft,
        ownerTeam: m.ownerTeam,
      });
    }
    this.objectives = new Map();
    for (const o of input.objectives ?? []) {
      this.objectives.set(tileKey(o.x, o.y), o.weight);
    }
  }

  inBounds(x: number, y: number, footprint = 1): boolean {
    return x >= 0 && y >= 0 && x + footprint <= this.width && y + footprint <= this.height;
  }

  isBlocked(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return true;
    const k = tileKey(x, y);
    if (this.walls.has(k)) return true;
    return Boolean(this.modifiers.get(k)?.blocksMove);
  }

  footprintBlocked(x: number, y: number, footprint = 1): boolean {
    if (!this.inBounds(x, y, footprint)) return true;
    for (let dx = 0; dx < footprint; dx += 1) {
      for (let dy = 0; dy < footprint; dy += 1) {
        if (this.isBlocked(x + dx, y + dy)) return true;
      }
    }
    return false;
  }

  blocksLosTile(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return true;
    const k = tileKey(x, y);
    if (this.walls.has(k)) return true;
    return Boolean(this.modifiers.get(k)?.blocksLos);
  }

  /**
   * True when a continuous Foundry `WallSegment` blocks movement or line-of-effect between
   * two grid centers `(x1 + 0.5, y1 + 0.5)` and `(x2 + 0.5, y2 + 0.5)`.
   */
  segmentBlockedByVectorWall(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    requireLoEBlock = false,
  ): boolean {
    if (this.wallSegments.length === 0) return false;
    for (const w of this.wallSegments) {
      if (requireLoEBlock && w.blocksLineOfEffect === false) continue;
      if (segmentsProperlyIntersect(x1, y1, x2, y2, w.x1, w.y1, w.x2, w.y2)) {
        return true;
      }
    }
    return false;
  }

  tileConcealment(x: number, y: number): number {
    return this.modifiers.get(tileKey(x, y))?.concealment ?? 0;
  }
}

/* -------------------------------------------------------------------------- */
/*  2. Multi-Square Distance, LoS, Cover, Concealment, Reach & Flanking       */
/* -------------------------------------------------------------------------- */

export function footprintDist2d(
  ax: number,
  ay: number,
  afp: number,
  bx: number,
  by: number,
  bfp: number,
): number {
  const dx = Math.max(0, bx - (ax + afp - 1), ax - (bx + bfp - 1));
  const dy = Math.max(0, by - (ay + afp - 1), ay - (by + bfp - 1));
  return Math.max(dx, dy);
}

export function unitDist2d(
  a: TacticalUnit,
  b: TacticalUnit,
  ax = a.x,
  ay = a.y,
  bx = b.x,
  by = b.y,
): number {
  return footprintDist2d(ax, ay, a.spec.footprint, bx, by, b.spec.footprint);
}

export function unitDist3d(
  a: TacticalUnit,
  b: TacticalUnit,
  ax = a.x,
  ay = a.y,
  az = a.z,
  bx = b.x,
  by = b.y,
  bz = b.z,
): number {
  return Math.max(unitDist2d(a, b, ax, ay, bx, by), Math.abs(az - bz));
}

function bresenhamCells(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const cells: [number, number][] = [];
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let cx = x0;
  let cy = y0;
  while (true) {
    cells.push([cx, cy]);
    if (cx === x1 && cy === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }
  return cells;
}

export function hasLos(
  bmap: TacticalBattleMap,
  ax: number,
  ay: number,
  afp: number,
  bx: number,
  by: number,
  bfp: number,
): boolean {
  if (bmap.wallSegments.length > 0) {
    if (
      bmap.segmentBlockedByVectorWall(
        ax + 0.5 * afp,
        ay + 0.5 * afp,
        bx + 0.5 * bfp,
        by + 0.5 * bfp,
        true,
      )
    ) {
      return false;
    }
  }
  if (bmap.walls.size === 0 && bmap.modifiers.size === 0) return true;
  const x0 = ax + Math.floor(afp / 2);
  const y0 = ay + Math.floor(afp / 2);
  const x1 = bx + Math.floor(bfp / 2);
  const y1 = by + Math.floor(bfp / 2);
  const cells = bresenhamCells(x0, y0, x1, y1);
  if (cells.length <= 2) return true;
  for (let i = 1; i < cells.length - 1; i += 1) {
    const [cx, cy] = cells[i]!;
    if (cx >= ax && cx < ax + afp && cy >= ay && cy < ay + afp) continue;
    if (cx >= bx && cx < bx + bfp && cy >= by && cy < by + bfp) continue;
    if (bmap.blocksLosTile(cx, cy)) return false;
  }
  return true;
}

export function hasCover(
  bmap: TacticalBattleMap,
  ax: number,
  ay: number,
  afp: number,
  bx: number,
  by: number,
  bfp: number,
  units: readonly TacticalUnit[],
  ignoreUids?: ReadonlySet<number>,
): boolean {
  if (footprintDist2d(ax, ay, afp, bx, by, bfp) < 2) return false;
  if (bmap.wallSegments.length > 0) {
    if (
      bmap.segmentBlockedByVectorWall(
        ax + 0.5 * afp,
        ay + 0.5 * afp,
        bx + 0.5 * bfp,
        by + 0.5 * bfp,
        false,
      )
    ) {
      return true;
    }
  }
  const x0 = ax + Math.floor(afp / 2);
  const y0 = ay + Math.floor(afp / 2);
  const x1 = bx + Math.floor(bfp / 2);
  const y1 = by + Math.floor(bfp / 2);
  const cells = bresenhamCells(x0, y0, x1, y1);
  if (cells.length <= 2) return false;
  const midSet = new Set<string>();
  for (let i = 1; i < cells.length - 1; i += 1) {
    const [cx, cy] = cells[i]!;
    if (cx >= ax && cx < ax + afp && cy >= ay && cy < ay + afp) continue;
    if (cx >= bx && cx < bx + bfp && cy >= by && cy < by + bfp) continue;
    if (bmap.isBlocked(cx, cy)) return true;
    midSet.add(tileKey(cx, cy));
  }
  if (midSet.size === 0) return false;
  for (const u of units) {
    if (!isUnitAlive(u) || ignoreUids?.has(u.uid) || u.z > 0) continue;
    const fp = u.spec.footprint;
    for (let dx = 0; dx < fp; dx += 1) {
      for (let dy = 0; dy < fp; dy += 1) {
        if (midSet.has(tileKey(u.x + dx, u.y + dy))) return true;
      }
    }
  }
  return false;
}

export function totalConcealment(
  bmap: TacticalBattleMap,
  attacker: TacticalUnit,
  target: TacticalUnit,
): number {
  let best = unitBuffConcealment(target);
  if (bmap.modifiers.size > 0) {
    const d2 = unitDist2d(attacker, target);
    let mistHit = false;
    for (const [tx, ty] of unitFootprintTiles(target)) {
      const c = bmap.tileConcealment(tx, ty);
      if (c > 0) {
        mistHit = true;
        const eff = d2 <= 1 ? 0.2 : c;
        if (eff > best) best = eff;
      }
    }
    if (!mistHit) {
      for (const [tx, ty] of unitFootprintTiles(attacker)) {
        const c = bmap.tileConcealment(tx, ty);
        if (c > 0) {
          mistHit = true;
          const eff = d2 <= 1 ? 0.2 : c;
          if (eff > best) best = eff;
        }
      }
    }
    if (!mistHit && d2 >= 2) {
      const x0 = attacker.x + Math.floor(attacker.spec.footprint / 2);
      const y0 = attacker.y + Math.floor(attacker.spec.footprint / 2);
      const x1 = target.x + Math.floor(target.spec.footprint / 2);
      const y1 = target.y + Math.floor(target.spec.footprint / 2);
      const cells = bresenhamCells(x0, y0, x1, y1);
      for (let i = 1; i < cells.length - 1; i += 1) {
        const [cx, cy] = cells[i]!;
        const c = bmap.tileConcealment(cx, cy);
        if (c > best) best = c;
      }
    }
  }
  return Math.min(0.5, best);
}

const REACH_WEAPON_TOKENS = [
  "guisarme", "glaive", "longspear", "ranseur", "bardiche", "fauchard",
  "lucerne", "bec de corbin", "horsechopper", "naginata", "awl pike",
  "spetum", "lance", "bill", "reach", "pike", "polearm",
] as const;

export function effectiveMinReachSq(spec: TacticalCreatureSpec): number {
  if (spec.minReachSq !== null) return Math.max(1, Math.trunc(spec.minReachSq));
  const reachSq = Math.max(1, Math.trunc(spec.reachSq));
  const fp = Math.max(1, Math.trunc(spec.footprint));
  const tagsL = new Set(spec.tags.map((t) => t.toLowerCase()));
  if (tagsL.has("adjacent_threat") || tagsL.has("natural_reach") || tagsL.has("armor_spikes")) {
    return 1;
  }
  if (fp === 1 && reachSq >= 2) {
    const allMelee = [...(spec.meleeSingle ? [spec.meleeSingle] : []), ...spec.meleeFull];
    const hasReachWeapon = allMelee.some(
      (a) =>
        a.attackKind !== "natural"
        && REACH_WEAPON_TOKENS.some((tok) => a.name.toLowerCase().includes(tok)),
    );
    const hasAdjacentBackup = allMelee.some(
      (a) => !REACH_WEAPON_TOKENS.some((tok) => a.name.toLowerCase().includes(tok)),
    );
    if (hasReachWeapon && !hasAdjacentBackup) return 2;
  }
  return 1;
}

export function pf1WithinReach(dx: number, dy: number, reachSq: number, minReachSq = 1): boolean {
  const cheb = Math.max(dx, dy);
  if (minReachSq > 1 && cheb < minReachSq) return false;
  if (reachSq === 2 && dx === 2 && dy === 2) return true;
  const pf1D = cheb + Math.floor(Math.min(dx, dy) / 2);
  return pf1D <= reachSq;
}

export function canMeleeReach(
  attacker: TacticalUnit,
  target: TacticalUnit,
  bmap: TacticalBattleMap,
  ax = attacker.x,
  ay = attacker.y,
  az = attacker.z,
): boolean {
  if (!attacker.spec.meleeSingle) return false;
  const reach = Math.max(1, attacker.spec.reachSq);
  const minReach = effectiveMinReachSq(attacker.spec);
  const dx = Math.max(0, target.x - (ax + attacker.spec.footprint - 1), ax - (target.x + target.spec.footprint - 1));
  const dy = Math.max(0, target.y - (ay + attacker.spec.footprint - 1), ay - (target.y + target.spec.footprint - 1));
  const dz = Math.abs(az - target.z);
  if (dz > reach) return false;
  if (dz === 0) {
    if (!pf1WithinReach(dx, dy, reach, minReach)) return false;
  } else {
    if (minReach > 1 && Math.max(dx, dy, dz) < minReach) return false;
    if (!pf1WithinReach(dx, dy, reach, 1)) return false;
  }
  return hasLos(bmap, ax, ay, attacker.spec.footprint, target.x, target.y, target.spec.footprint);
}

function oppositeSide(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  tx: number,
  ty: number,
): boolean {
  const v1x = ax - tx;
  const v1y = ay - ty;
  const v2x = bx - tx;
  const v2y = by - ty;
  const n1 = Math.hypot(v1x, v1y);
  const n2 = Math.hypot(v2x, v2y);
  if (n1 < 1e-6 || n2 < 1e-6) return false;
  return (v1x * v2x + v1y * v2y) / (n1 * n2) <= -0.35;
}

export function isFlankingV2(
  attacker: TacticalUnit,
  target: TacticalUnit,
  units: readonly TacticalUnit[],
  bmap: TacticalBattleMap,
  ax = attacker.x,
  ay = attacker.y,
  az = attacker.z,
): boolean {
  if (!attacker.spec.meleeSingle || attacker.grappledTurns > 0) return false;
  if (!canMeleeReach(attacker, target, bmap, ax, ay, az)) return false;
  const acx = ax + 0.5 * attacker.spec.footprint;
  const acy = ay + 0.5 * attacker.spec.footprint;
  const tcx = target.x + 0.5 * target.spec.footprint;
  const tcy = target.y + 0.5 * target.spec.footprint;

  for (const ally of units) {
    if (
      !isUnitAlive(ally)
      || ally.team !== attacker.team
      || ally.uid === attacker.uid
      || !ally.spec.meleeSingle
      || ally.debuffTurns > 0
      || ally.grappledTurns > 0
    ) {
      continue;
    }
    if (!canMeleeReach(ally, target, bmap)) continue;
    const bcx = ally.x + 0.5 * ally.spec.footprint;
    const bcy = ally.y + 0.5 * ally.spec.footprint;
    if (oppositeSide(acx, acy, bcx, bcy, tcx, tcy)) return true;
  }
  return false;
}

export function hasOpenOppositeLane(
  attacker: TacticalUnit,
  target: TacticalUnit,
  units: readonly TacticalUnit[],
  bmap: TacticalBattleMap,
  ax = attacker.x,
  ay = attacker.y,
): boolean {
  const acx = ax + 0.5 * attacker.spec.footprint;
  const acy = ay + 0.5 * attacker.spec.footprint;
  const tfp = target.spec.footprint;
  const tcx = target.x + 0.5 * tfp;
  const tcy = target.y + 0.5 * tfp;

  const occ = new Set<string>();
  for (const u of units) {
    if (isUnitAlive(u) && u.uid !== attacker.uid && u.z === target.z) {
      for (const [tx, ty] of unitFootprintTiles(u)) occ.add(tileKey(tx, ty));
    }
  }
  for (let dx = 0; dx < attacker.spec.footprint; dx += 1) {
    for (let dy = 0; dy < attacker.spec.footprint; dy += 1) {
      occ.add(tileKey(ax + dx, ay + dy));
    }
  }

  for (let cx = target.x - 1; cx <= target.x + tfp; cx += 1) {
    for (let cy = target.y - 1; cy <= target.y + tfp; cy += 1) {
      if (!bmap.inBounds(cx, cy, 1)) continue;
      if (footprintDist2d(cx, cy, 1, target.x, target.y, tfp) !== 1) continue;
      if (bmap.isBlocked(cx, cy) || occ.has(tileKey(cx, cy))) continue;
      if (oppositeSide(acx, acy, cx + 0.5, cy + 0.5, tcx, tcy)) return true;
    }
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/*  3. Incremental Threat Grid                                                */
/* -------------------------------------------------------------------------- */

export class IncrementalThreatGrid {
  readonly bmap: TacticalBattleMap;
  readonly unitThreat: Map<number, Set<string>> = new Map();
  readonly unitTeam: Map<number, 0 | 1> = new Map();
  readonly unitZ: Map<number, number> = new Map();
  readonly unitReach: Map<number, number> = new Map();
  readonly unitAooReady: Map<number, boolean> = new Map();
  readonly teamThreat: readonly [Map<string, Set<number>>, Map<string, Set<number>>] = [
    new Map(),
    new Map(),
  ];

  constructor(bmap: TacticalBattleMap, units: readonly TacticalUnit[]) {
    this.bmap = bmap;
    for (const u of units) this.updateUnit(u);
  }

  private computeThreatTiles(u: TacticalUnit): Set<string> {
    const tiles = new Set<string>();
    if (!isUnitAlive(u) || !u.spec.meleeSingle || u.grappledTurns > 0) return tiles;
    const r = Math.max(1, u.spec.reachSq);
    const minR = effectiveMinReachSq(u.spec);
    if (u.z > r) return tiles;
    const fp = u.spec.footprint;
    const own = new Set(unitFootprintTiles(u).map(([x, y]) => tileKey(x, y)));
    const xLo = Math.max(0, u.x - r);
    const xHi = Math.min(this.bmap.width - 1, u.x + fp - 1 + r);
    const yLo = Math.max(0, u.y - r);
    const yHi = Math.min(this.bmap.height - 1, u.y + fp - 1 + r);
    const hasWalls = this.bmap.walls.size > 0 || this.bmap.modifiers.size > 0 || this.bmap.wallSegments.length > 0;

    for (let tx = xLo; tx <= xHi; tx += 1) {
      for (let ty = yLo; ty <= yHi; ty += 1) {
        const k = tileKey(tx, ty);
        if (own.has(k)) continue;
        const dx = Math.max(0, tx - (u.x + fp - 1), u.x - tx);
        const dy = Math.max(0, ty - (u.y + fp - 1), u.y - ty);
        if (!pf1WithinReach(dx, dy, r, minR)) continue;
        if (hasWalls && this.bmap.isBlocked(tx, ty)) continue;
        if (hasWalls && !hasLos(this.bmap, u.x, u.y, fp, tx, ty, 1)) continue;
        tiles.add(k);
      }
    }
    return tiles;
  }

  removeUnit(uid: number): void {
    const oldTeam = this.unitTeam.get(uid);
    const oldTiles = this.unitThreat.get(uid);
    this.unitThreat.delete(uid);
    if (oldTiles && oldTeam !== undefined) {
      const tmap = this.teamThreat[oldTeam];
      for (const pos of oldTiles) {
        const s = tmap.get(pos);
        if (s) {
          s.delete(uid);
          if (s.size === 0) tmap.delete(pos);
        }
      }
    }
    this.unitTeam.delete(uid);
    this.unitZ.delete(uid);
    this.unitReach.delete(uid);
    this.unitAooReady.delete(uid);
  }

  updateUnit(u: TacticalUnit): void {
    this.removeUnit(u.uid);
    if (!isUnitAlive(u)) return;
    this.unitTeam.set(u.uid, u.team);
    this.unitZ.set(u.uid, u.z);
    this.unitReach.set(u.uid, Math.max(1, u.spec.reachSq));
    this.unitAooReady.set(u.uid, u.aooLeft > 0);
    const newTiles = this.computeThreatTiles(u);
    this.unitThreat.set(u.uid, newTiles);
    const tmap = this.teamThreat[u.team];
    for (const pos of newTiles) {
      let s = tmap.get(pos);
      if (!s) {
        s = new Set();
        tmap.set(pos, s);
      }
      s.add(u.uid);
    }
  }

  threatenersAt(
    enemyTeam: 0 | 1,
    x: number,
    y: number,
    footprint = 1,
    z = 0,
    requireAooReady = false,
  ): Set<number> {
    const tmap = this.teamThreat[enemyTeam];
    const found = new Set<number>();
    if (footprint === 1) {
      const s = tmap.get(tileKey(x, y));
      if (s) for (const uid of s) found.add(uid);
    } else {
      for (let dx = 0; dx < footprint; dx += 1) {
        for (let dy = 0; dy < footprint; dy += 1) {
          const s = tmap.get(tileKey(x + dx, y + dy));
          if (s) for (const uid of s) found.add(uid);
        }
      }
    }
    if (found.size === 0 || (z === 0 && !requireAooReady)) return found;
    const filtered = new Set<number>();
    for (const uid of found) {
      if (requireAooReady && !this.unitAooReady.get(uid)) continue;
      if (Math.abs((this.unitZ.get(uid) ?? 0) - z) <= (this.unitReach.get(uid) ?? 1)) {
        filtered.add(uid);
      }
    }
    return filtered;
  }

  isThreatened(
    enemyTeam: 0 | 1,
    x: number,
    y: number,
    footprint = 1,
    z = 0,
    requireAooReady = false,
  ): boolean {
    return this.threatenersAt(enemyTeam, x, y, footprint, z, requireAooReady).size > 0;
  }
}

/* -------------------------------------------------------------------------- */
/*  4. Dijkstra Move Map with Path-Level AoOs & Exact Path Reconstruction     */
/* -------------------------------------------------------------------------- */

const DIRS8: readonly (readonly [number, number])[] = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0], [1, 0],
  [-1, 1], [0, 1], [1, 1],
];

export interface DijkstraMoveEntry {
  readonly x: number;
  readonly y: number;
  readonly moveCost: number;
  readonly pathAoos: number;
  readonly parent: readonly [number, number] | null;
}

class MinHeap<T> {
  private readonly items: T[] = [];
  private readonly compare: (a: T, b: T) => number;

  constructor(compare: (a: T, b: T) => number) {
    this.compare = compare;
  }

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    this.items.push(item);
    let idx = this.items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.compare(this.items[idx]!, this.items[parent]!) >= 0) break;
      const tmp = this.items[idx]!;
      this.items[idx] = this.items[parent]!;
      this.items[parent] = tmp;
      idx = parent;
    }
  }

  pop(): T | undefined {
    const n = this.items.length;
    if (n === 0) return undefined;
    const top = this.items[0]!;
    const last = this.items.pop()!;
    if (n > 1) {
      this.items[0] = last;
      let idx = 0;
      while (true) {
        const l = 2 * idx + 1;
        const r = 2 * idx + 2;
        let smallest = idx;
        if (l < this.items.length && this.compare(this.items[l]!, this.items[smallest]!) < 0) {
          smallest = l;
        }
        if (r < this.items.length && this.compare(this.items[r]!, this.items[smallest]!) < 0) {
          smallest = r;
        }
        if (smallest === idx) break;
        const tmp = this.items[idx]!;
        this.items[idx] = this.items[smallest]!;
        this.items[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  }
}

export function dijkstraMoveMap(
  unit: TacticalUnit,
  units: readonly TacticalUnit[],
  bmap: TacticalBattleMap,
  threatGrid?: IncrementalThreatGrid,
  maxCost?: number,
  destZ = 0,
): Map<string, DijkstraMoveEntry> {
  const immobilized = unit.grappledTurns > 0
    || unit.activeConditions.has("grappled")
    || unit.activeConditions.has("pinned")
    || !unitCanAct(unit);

  let budget: number;
  if (immobilized) {
    budget = 0;
  } else if (maxCost !== undefined) {
    budget = maxCost;
  } else if (destZ > 0) {
    budget = Math.min(unit.spec.flySq, 12);
  } else {
    const spd = unit.spec.landSq > 0 ? unit.spec.landSq : unit.spec.flySq;
    budget = Math.min(spd, 14);
  }

  if (!immobilized && budget > 0 && maxCost === undefined) {
    const smult = unitSpeedMultiplier(unit);
    if (smult < 1.0) budget = Math.max(1, Math.trunc(budget * smult));
  }

  const zDelta = Math.abs(destZ - unit.z);
  if (zDelta > budget) return new Map();
  if (destZ > 0 && unit.spec.flySq <= 0) return new Map();

  const fp = unit.spec.footprint;
  const maxX = bmap.width - fp;
  const maxY = bmap.height - fp;
  const enemyTeam: 0 | 1 = unit.team === 0 ? 1 : 0;
  const flying = destZ > 0 || (unit.z > 0 && unit.spec.flySq > 0) || (unit.spec.landSq === 0 && unit.spec.flySq > 0);
  const tg = threatGrid ?? new IncrementalThreatGrid(bmap, units);

  const blockedTiles = new Set<string>(flying ? [] : bmap.walls);
  const diffTiles = new Set<string>();
  if (!flying && bmap.modifiers.size > 0) {
    for (const [pos, mod] of bmap.modifiers) {
      if (mod.blocksMove) blockedTiles.add(pos);
      if (mod.difficult) diffTiles.add(pos);
    }
  }

  const enemyOcc = new Set<string>();
  const allOcc = new Set<string>();
  for (const u of units) {
    if (!isUnitAlive(u) || u.uid === unit.uid) continue;
    if (u.z === destZ) {
      for (const [tx, ty] of unitFootprintTiles(u)) {
        const k = tileKey(tx, ty);
        allOcc.add(k);
        if (u.team !== unit.team) enemyOcc.add(k);
      }
    } else if (!flying && u.z === 0 && u.team !== unit.team) {
      for (const [tx, ty] of unitFootprintTiles(u)) enemyOcc.add(tileKey(tx, ty));
    }
  }

  const canTransit = (ax: number, ay: number): boolean => {
    if (ax < 0 || ay < 0 || ax > maxX || ay > maxY) return false;
    for (let dx = 0; dx < fp; dx += 1) {
      for (let dy = 0; dy < fp; dy += 1) {
        const k = tileKey(ax + dx, ay + dy);
        if (blockedTiles.has(k) || enemyOcc.has(k)) return false;
      }
    }
    return true;
  };

  const canStop = (ax: number, ay: number): boolean => {
    for (let dx = 0; dx < fp; dx += 1) {
      for (let dy = 0; dy < fp; dy += 1) {
        if (allOcc.has(tileKey(ax + dx, ay + dy))) return false;
      }
    }
    return true;
  };

  const stepCost = (ax: number, ay: number): number => {
    if (diffTiles.size === 0) return 1;
    for (let dx = 0; dx < fp; dx += 1) {
      for (let dy = 0; dy < fp; dy += 1) {
        if (diffTiles.has(tileKey(ax + dx, ay + dy))) return 2;
      }
    }
    return 1;
  };

  const hasVectorWalls = !flying && bmap.wallSegments.length > 0;
  const stepWallBlocked = (cx: number, cy: number, nx: number, ny: number): boolean => {
    if (!hasVectorWalls) return false;
    return bmap.segmentBlockedByVectorWall(
      cx + 0.5 * fp,
      cy + 0.5 * fp,
      nx + 0.5 * fp,
      ny + 0.5 * fp,
      false,
    );
  };

  const tmap = tg.teamThreat[enemyTeam];
  const readyUids = [...tg.unitAooReady.entries()]
    .filter(([, ready]) => ready)
    .map(([uid]) => uid)
    .sort((a, c) => a - c);
  const uidToBit = new Map<number, number>();
  for (let i = 0; i < Math.min(30, readyUids.length); i += 1) {
    uidToBit.set(readyUids[i]!, 1 << i);
  }
  const maskCache = new Map<string, number>();

  const leavingMask = (ax: number, ay: number): number => {
    if (tmap.size === 0 || uidToBit.size === 0) return 0;
    const k = tileKey(ax, ay);
    const cached = maskCache.get(k);
    if (cached !== undefined) return cached;
    let m = 0;
    for (let dx = 0; dx < fp; dx += 1) {
      for (let dy = 0; dy < fp; dy += 1) {
        const s = tmap.get(tileKey(ax + dx, ay + dy));
        if (!s) continue;
        for (const uid of s) {
          const bit = uidToBit.get(uid) ?? 0;
          if (bit !== 0 && (destZ === 0 || Math.abs((tg.unitZ.get(uid) ?? 0) - destZ) <= (tg.unitReach.get(uid) ?? 1))) {
            m |= bit;
          }
        }
      }
    }
    maskCache.set(k, m);
    return m;
  };

  const startKey = tileKey(unit.x, unit.y);
  const best = new Map<string, { aoos: number; cost: number; x: number; y: number; parent: [number, number] | null }>();
  best.set(startKey, { aoos: 0, cost: zDelta, x: unit.x, y: unit.y, parent: null });

  const bestStateCost = new Map<string, number>();
  bestStateCost.set(`${startKey}:${0}`, zDelta);
  const paretoStates = new Map<string, [number, number][]>();
  paretoStates.set(startKey, [[zDelta, 0]]);

  type HeapNode = readonly [number, number, number, number, number]; // aoos, cost, mask, x, y
  const pq = new MinHeap<HeapNode>((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  pq.push([0, zDelta, 0, unit.x, unit.y]);

  const fiveFtValid = new Set<string>();
  if (destZ === unit.z && budget >= 1) {
    for (const [ddx, ddy] of DIRS8) {
      const nx = unit.x + ddx;
      const ny = unit.y + ddy;
      if (canTransit(nx, ny) && !stepWallBlocked(unit.x, unit.y, nx, ny) && canStop(nx, ny) && stepCost(nx, ny) === 1) {
        fiveFtValid.add(tileKey(nx, ny));
      }
    }
  }

  while (pq.size > 0) {
    const [curAoos, curCost, curMask, cx, cy] = pq.pop()!;
    const stateKey = `${tileKey(cx, cy)}:${curMask}`;
    const prevState = bestStateCost.get(stateKey);
    if (prevState !== undefined && curCost > prevState) continue;
    if (curCost >= budget) continue;

    const leaveBits = leavingMask(cx, cy);
    const nmask = curMask | leaveBits;
    const naoos = nmask !== curMask ? popcount(nmask) : curAoos;

    for (const [ddx, ddy] of DIRS8) {
      const nx = cx + ddx;
      const ny = cy + ddy;
      if (!canTransit(nx, ny) || stepWallBlocked(cx, cy, nx, ny)) continue;
      const ncost = curCost + stepCost(nx, ny);
      if (ncost > budget) continue;

      const nk = tileKey(nx, ny);
      const nStateKey = `${nk}:${nmask}`;
      const oldSc = bestStateCost.get(nStateKey);
      if (oldSc !== undefined && oldSc <= ncost) continue;

      const plist = paretoStates.get(nk);
      if (plist && plist.some(([oc, om]) => oc <= ncost && (om & nmask) === om)) continue;

      bestStateCost.set(nStateKey, ncost);
      if (!plist) {
        paretoStates.set(nk, [[ncost, nmask]]);
      } else {
        paretoStates.set(
          nk,
          [...plist.filter(([oc, om]) => !(ncost <= oc && (nmask & om) === nmask)), [ncost, nmask]],
        );
      }

      const oldBest = best.get(nk);
      if (!oldBest || naoos < oldBest.aoos || (naoos === oldBest.aoos && ncost < oldBest.cost)) {
        best.set(nk, { aoos: naoos, cost: ncost, x: nx, y: ny, parent: [cx, cy] });
      }
      pq.push([naoos, ncost, nmask, nx, ny]);
    }
  }

  const result = new Map<string, DijkstraMoveEntry>();
  for (const [k, entry] of best) {
    if (k === startKey) {
      result.set(k, { x: unit.x, y: unit.y, moveCost: zDelta, pathAoos: 0, parent: null });
    } else if (canStop(entry.x, entry.y)) {
      if (fiveFtValid.has(k)) {
        result.set(k, { x: entry.x, y: entry.y, moveCost: 1, pathAoos: 0, parent: [unit.x, unit.y] });
      } else {
        result.set(k, { x: entry.x, y: entry.y, moveCost: entry.cost, pathAoos: entry.aoos, parent: entry.parent });
      }
    }
  }
  return result;
}

export function reconstructMovePath(
  dmap: ReadonlyMap<string, DijkstraMoveEntry>,
  dest: readonly [number, number],
): [number, number][] {
  const path: [number, number][] = [];
  let cur: readonly [number, number] | null = dest;
  let guard = 0;
  while (cur && guard < 64) {
    path.push([cur[0], cur[1]]);
    const entry = dmap.get(tileKey(cur[0], cur[1]));
    if (!entry) break;
    cur = entry.parent;
    guard += 1;
  }
  path.reverse();
  return path;
}

/* -------------------------------------------------------------------------- */
/*  5. Exact Zero-FF AoE & Terrain Placement Solvers                          */
/* -------------------------------------------------------------------------- */

export function aoeAffectedTiles(
  bmap: TacticalBattleMap,
  origin: readonly [number, number],
  center: readonly [number, number],
  spec: TacticalAoESpec,
): Set<string> {
  const tiles = new Set<string>();
  const r = Math.max(1, spec.radiusSq);

  if (spec.shape === "burst") {
    const [cx, cy] = center;
    const r2Lim = r * r + 1;
    for (let tx = Math.max(0, cx - r); tx < Math.min(bmap.width, cx + r + 1); tx += 1) {
      for (let ty = Math.max(0, cy - r); ty < Math.min(bmap.height, cy + r + 1); ty += 1) {
        const dx = tx - cx;
        const dy = ty - cy;
        if (dx * dx + dy * dy <= r2Lim && !bmap.isBlocked(tx, ty)) {
          if (hasLos(bmap, cx, cy, 1, tx, ty, 1)) tiles.add(tileKey(tx, ty));
        }
      }
    }
    return tiles;
  }

  const [ox, oy] = origin;
  const vx = center[0] - ox;
  const vy = center[1] - oy;
  const vlen = Math.hypot(vx, vy);
  if (vlen < 1e-6) return tiles;

  if (spec.shape === "line") {
    const ux = vx / vlen;
    const uy = vy / vlen;
    const endX = Math.round(ox + ux * r);
    const endY = Math.round(oy + uy * r);
    const cells = bresenhamCells(ox, oy, endX, endY);
    for (let i = 1; i < cells.length; i += 1) {
      const [tx, ty] = cells[i]!;
      if (!bmap.inBounds(tx, ty, 1) || bmap.blocksLosTile(tx, ty)) break;
      if (bmap.wallSegments.length > 0 && bmap.segmentBlockedByVectorWall(ox + 0.5, oy + 0.5, tx + 0.5, ty + 0.5, true)) {
        break;
      }
      if (Math.hypot(tx - ox, ty - oy) <= r + 0.5) tiles.add(tileKey(tx, ty));
    }
    return tiles;
  }

  if (spec.shape === "cone") {
    const ux = vx / vlen;
    const uy = vy / vlen;
    for (let tx = Math.max(0, ox - r); tx < Math.min(bmap.width, ox + r + 1); tx += 1) {
      for (let ty = Math.max(0, oy - r); ty < Math.min(bmap.height, oy + r + 1); ty += 1) {
        if (tx === ox && ty === oy) continue;
        const dx = tx - ox;
        const dy = ty - oy;
        const d = Math.hypot(dx, dy);
        if (d > r + 0.35) continue;
        if ((dx * ux + dy * uy) / d >= 0.7071) {
          if (!bmap.isBlocked(tx, ty) && hasLos(bmap, ox, oy, 1, tx, ty, 1)) {
            tiles.add(tileKey(tx, ty));
          }
        }
      }
    }
  }

  return tiles;
}

export interface BestAoEResult {
  readonly center: readonly [number, number];
  readonly hitEnemies: readonly number[];
  readonly hitAllies: readonly number[];
  readonly score: number;
}

export function findBestAoEV2(
  caster: TacticalUnit,
  spec: TacticalAoESpec,
  units: readonly TacticalUnit[],
  bmap: TacticalBattleMap,
  enemyWeights?: ReadonlyMap<number, number>,
  allowFf = false,
): BestAoEResult | null {
  const alive = units.filter((u) => isUnitAlive(u));
  const enemies = alive.filter((u) => u.team !== caster.team);
  if (enemies.length === 0) return null;

  const ox = caster.x + Math.floor(caster.spec.footprint / 2);
  const oy = caster.y + Math.floor(caster.spec.footprint / 2);
  const origin: readonly [number, number] = [ox, oy];
  const unitTiles = new Map<number, Set<string>>();
  for (const u of alive) {
    unitTiles.set(u.uid, new Set(unitFootprintTiles(u).map(([x, y]) => tileKey(x, y))));
  }
  const zLim = Math.max(2, spec.radiusSq);

  const candidates: [number, number][] = [];
  if (spec.shape === "burst") {
    let exMin = Infinity;
    let exMax = -Infinity;
    let eyMin = Infinity;
    let eyMax = -Infinity;
    for (const u of enemies) {
      if (u.x < exMin) exMin = u.x;
      if (u.x + u.spec.footprint - 1 > exMax) exMax = u.x + u.spec.footprint - 1;
      if (u.y < eyMin) eyMin = u.y;
      if (u.y + u.spec.footprint - 1 > eyMax) eyMax = u.y + u.spec.footprint - 1;
    }
    const x0 = Math.max(0, exMin - spec.radiusSq);
    const x1 = Math.min(bmap.width - 1, exMax + spec.radiusSq);
    const y0 = Math.max(0, eyMin - spec.radiusSq);
    const y1 = Math.min(bmap.height - 1, eyMax + spec.radiusSq);
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cy = y0; cy <= y1; cy += 1) {
        if (footprintDist2d(caster.x, caster.y, caster.spec.footprint, cx, cy, 1) > spec.rangeSq) continue;
        if (bmap.isBlocked(cx, cy)) continue;
        if (!hasLos(bmap, caster.x, caster.y, caster.spec.footprint, cx, cy, 1)) continue;
        candidates.push([cx, cy]);
      }
    }
  } else {
    const candKeys = new Set<string>();
    for (const e of enemies) {
      for (const k of unitTiles.get(e.uid) ?? []) {
        const [tx, ty] = parseTileKey(k);
        if (tx !== ox || ty !== oy) candKeys.add(k);
      }
    }
    const ring = Math.min(Math.max(3, spec.radiusSq), 5);
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) === ring) {
          const tx = ox + dx;
          const ty = oy + dy;
          if (bmap.inBounds(tx, ty, 1)) candKeys.add(tileKey(tx, ty));
        }
      }
    }
    for (const k of candKeys) candidates.push(parseTileKey(k));
  }

  let bestRes: BestAoEResult | null = null;
  let bestScore = 0.0;

  for (const center of candidates) {
    const affected = aoeAffectedTiles(bmap, origin, center, spec);
    if (affected.size === 0) continue;
    const hitE: number[] = [];
    const hitA: number[] = [];
    let aborted = false;
    for (const u of alive) {
      if (Math.abs(u.z - caster.z) > zLim) continue;
      if (u.uid === caster.uid && (spec.shape === "line" || spec.shape === "cone")) continue;
      const ut = unitTiles.get(u.uid)!;
      let overlaps = false;
      for (const tk of ut) {
        if (affected.has(tk)) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) {
        if (u.team !== caster.team) {
          hitE.push(u.uid);
        } else {
          if (!allowFf) {
            aborted = true;
            break;
          }
          hitA.push(u.uid);
        }
      }
    }
    if (aborted || hitE.length === 0) continue;
    const eVal = enemyWeights
      ? hitE.reduce((s, uid) => s + (enemyWeights.get(uid) ?? 1.0), 0)
      : hitE.length;
    const ffPen = allowFf ? 2.5 * hitA.length : 0.0;
    const score = eVal - ffPen + 0.01 * hitE.length;
    if (score > bestScore) {
      bestScore = score;
      bestRes = { center, hitEnemies: hitE, hitAllies: hitA, score };
    }
  }

  return bestRes;
}

export interface BestTerrainResult {
  readonly center: readonly [number, number];
  readonly tiles: Set<string>;
  readonly score: number;
}

export function findBestTerrainV2(
  caster: TacticalUnit,
  spec: TacticalTerrainSpec,
  units: readonly TacticalUnit[],
  bmap: TacticalBattleMap,
): BestTerrainResult | null {
  const alive = units.filter((u) => isUnitAlive(u));
  const enemies = alive.filter((u) => u.team !== caster.team);
  const allies = alive.filter((u) => u.team === caster.team);
  if (enemies.length === 0) return null;

  if (spec.blocksMove) {
    const nearestE = enemies.reduce((best, cur) => (unitDist2d(caster, cur) < unitDist2d(caster, best) ? cur : best));
    const mx = Math.floor((caster.x + nearestE.x) / 2);
    const my = Math.floor((caster.y + nearestE.y) / 2);
    const occ = new Set<string>();
    for (const u of alive) {
      if (u.z === 0) {
        for (const [tx, ty] of unitFootprintTiles(u)) occ.add(tileKey(tx, ty));
      }
    }
    const dx = nearestE.x - caster.x;
    const dy = nearestE.y - caster.y;
    const horiz: [number, number][] = [-1, 0, 1].map((k) => [mx + k, my]);
    const vert: [number, number][] = [-1, 0, 1].map((k) => [mx, my + k]);
    const segs = Math.abs(dx) >= Math.abs(dy) ? [vert, horiz] : [horiz, vert];
    for (const seg of segs) {
      const valid = new Set<string>();
      for (const [tx, ty] of seg) {
        if (
          bmap.inBounds(tx, ty, 1)
          && !bmap.isBlocked(tx, ty)
          && !occ.has(tileKey(tx, ty))
          && footprintDist2d(caster.x, caster.y, caster.spec.footprint, tx, ty, 1) <= spec.rangeSq
        ) {
          valid.add(tileKey(tx, ty));
        }
      }
      if (valid.size >= 2) return { center: [mx, my], tiles: valid, score: valid.size };
    }
    return null;
  }

  const dummyAoe: TacticalAoESpec = {
    name: spec.name,
    shape: "burst",
    radiusSq: spec.radiusSq,
    rangeSq: spec.rangeSq,
    dmg: 0,
    dmgType: "force",
    dc: spec.dc,
    saveType: spec.saveType,
    halfOnSave: false,
    isSpell: true,
    subjectToSr: false,
    uses: spec.uses,
    cooldown: 0,
    spellLevel: spec.spellLevel,
  };

  if (spec.concealment > 0 && !spec.difficult) {
    const bestC: readonly [number, number] = [caster.x, caster.y];
    const bestTiles = aoeAffectedTiles(bmap, bestC, bestC, dummyAoe);
    if (bestTiles.size === 0) return null;
    let covered = 0;
    for (const a of allies) {
      if (unitFootprintTiles(a).some(([tx, ty]) => bestTiles.has(tileKey(tx, ty)))) covered += 1;
    }
    return { center: bestC, tiles: bestTiles, score: covered };
  }

  const res = findBestAoEV2(caster, dummyAoe, units, bmap, undefined, false);
  if (!res) return null;
  const tiles = aoeAffectedTiles(bmap, [caster.x, caster.y], res.center, dummyAoe);
  return { center: res.center, tiles, score: res.score };
}
