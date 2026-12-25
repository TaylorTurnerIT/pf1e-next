/**
 * Pure-TS Foundry v14 Scene WallDocument -> `WallSegment[]` Adapter (Phase A2 / B1).
 *
 * Converts Foundry canvas wall documents into grid-unit `WallSegment` records consumed by
 * `tactical-overlays.ts` (`evaluateCover`, `evaluateFlanking`, `previewMovementAoOs`).
 * Zero Foundry globals so Vitest executes headlessly in Node.
 */

import type { WallSegment } from "./tactical-overlays";

export interface FoundryWallDocLike {
  readonly id?: string | null;
  readonly c?: readonly number[] | null;
  /** Foundry wall movement restriction: 0 = NONE, 20 = NORMAL (or truthy). */
  readonly move?: number | null;
  /** Foundry wall door type: 0 = NONE, 1 = DOOR, 2 = SECRET. */
  readonly door?: number | null;
  /** Foundry door state: 0 = CLOSED, 1 = OPEN, 2 = LOCKED. */
  readonly ds?: number | null;
  /** Optional Foundry sight restriction (used to detect low walls / transparent barriers). */
  readonly sight?: number | null;
  /** Optional v14 level scope (multi-level scene support). */
  readonly levels?: ReadonlySet<string> | readonly string[] | null;
  readonly flags?: Record<string, Record<string, unknown> | undefined> | null;
}

export interface SceneWallAdapterOptions {
  readonly gridSizePx?: number;
  /** Optional active scene level ID; walls restricted to other levels are skipped. */
  readonly levelId?: string | null;
}

function wallMatchesLevel(wall: FoundryWallDocLike, levelId: string | null | undefined): boolean {
  if (!levelId || !wall.levels) return true;
  if (wall.levels instanceof Set) {
    return wall.levels.size === 0 || wall.levels.has(levelId);
  }
  if (Array.isArray(wall.levels)) {
    return wall.levels.length === 0 || wall.levels.includes(levelId);
  }
  return true;
}

/**
 * Convert Foundry `WallDocument` entries into grid-coordinate `WallSegment[]`.
 * Filters out open doors (`door > 0 && ds === 1`), non-blocking walls (`move === 0`),
 * degenerate zero-length walls, and walls outside `options.levelId`.
 */
export function adaptFoundryWallsToSegments(
  wallDocs: Iterable<FoundryWallDocLike> | null | undefined,
  options: SceneWallAdapterOptions = {},
): readonly WallSegment[] {
  if (!wallDocs) return [];
  const gridSizePx = Number(options.gridSizePx) > 0 ? Number(options.gridSizePx) : 100;
  const out: WallSegment[] = [];

  for (const raw of wallDocs) {
    if (!raw || !Array.isArray(raw.c) || raw.c.length < 4) continue;
    if (!wallMatchesLevel(raw, options.levelId)) continue;

    // Open door provides neither cover nor line-of-effect block
    const doorType = Number(raw.door ?? 0);
    const doorState = Number(raw.ds ?? 0);
    if (doorType > 0 && doorState === 1) continue;

    // Movement-none walls (e.g. ethereal visual curtains) do not provide physical cover
    const moveVal = raw.move === undefined || raw.move === null ? 20 : Number(raw.move);
    if (moveVal === 0) continue;

    const x1 = Number(raw.c[0]) / gridSizePx;
    const y1 = Number(raw.c[1]) / gridSizePx;
    const x2 = Number(raw.c[2]) / gridSizePx;
    const y2 = Number(raw.c[3]) / gridSizePx;
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
      continue;
    }
    if (Math.abs(x2 - x1) < 1e-6 && Math.abs(y2 - y1) < 1e-6) continue;

    const pf1Flags = raw.flags?.["pf1-next"] ?? raw.flags?.pf1;
    // Require an explicit low-wall flag instead of inferring from `sight === 0` (so glass windows / Wall of Force block LoE!).
    const isLowWall = Boolean(pf1Flags?.isLowWall);
    const isPartialCover = Boolean(pf1Flags?.isPartialCover);
    const isImprovedCover = Boolean(pf1Flags?.isImprovedCover);
    const rawCoverTier = typeof pf1Flags?.coverTier === "string" ? pf1Flags.coverTier : undefined;
    const coverTier = rawCoverTier === "partial" || rawCoverTier === "standard" || rawCoverTier === "improved"
      ? rawCoverTier
      : undefined;

    out.push({
      id: typeof raw.id === "string" ? raw.id : undefined,
      x1,
      y1,
      x2,
      y2,
      blocksCover: true,
      blocksLineOfEffect: !isLowWall && !isImprovedCover && !isPartialCover,
      isLowWall,
      ...(isPartialCover ? { isPartialCover } : {}),
      ...(isImprovedCover ? { isImprovedCover } : {}),
      ...(coverTier ? { coverTier } : {}),
    });
  }

  return out;
}

/**
 * Lightweight scene-scoped cache for adapted `WallSegment[]`, invalidated on wall hooks or scene change.
 */
export class SceneWallCache {
  #sceneId: string | null = null;
  #levelId: string | null = null;
  #gridSizePx = 100;
  #segments: readonly WallSegment[] | null = null;

  getSegments(
    sceneId: string | null,
    wallDocs: Iterable<FoundryWallDocLike> | null | undefined,
    options: SceneWallAdapterOptions = {},
  ): readonly WallSegment[] {
    const levelId = options.levelId ?? null;
    const gridSizePx = Number(options.gridSizePx) > 0 ? Number(options.gridSizePx) : 100;
    if (
      this.#segments !== null
      && this.#sceneId === sceneId
      && this.#levelId === levelId
      && this.#gridSizePx === gridSizePx
    ) {
      return this.#segments;
    }
    this.#sceneId = sceneId;
    this.#levelId = levelId;
    this.#gridSizePx = gridSizePx;
    this.#segments = adaptFoundryWallsToSegments(wallDocs, { gridSizePx, levelId });
    return this.#segments;
  }

  invalidate(): void {
    this.#segments = null;
  }

  clear(): void {
    this.#sceneId = null;
    this.#levelId = null;
    this.#segments = null;
  }
}
