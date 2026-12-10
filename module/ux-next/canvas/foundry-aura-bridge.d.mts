import type { SpatialAuraSource, SpatialToken } from "../../combat-next/aura-manager";

export function mapFoundryDisposition(raw: number | string | undefined): "friendly" | "neutral" | "hostile" | "secret";
export function isActorUnconsciousOrDead(actor: any): boolean;
export function extractActorBaseImmunities(actor: any): string[];
export function buildSpatialTokenFromPlaceable(tokenLike: any, gridSizePx?: number): SpatialToken;
export function collectTokenAuraSources(tokenLike: any, actor: any): SpatialAuraSource[];
export function createFoundryAuraLoEPredicate(
  placeablesById: Map<string, any>,
  runtime?: Record<string, any>,
): ((emitter: SpatialToken, target: SpatialToken, aura: SpatialAuraSource) => boolean) | undefined;
export function migrateLegacyAuraManagedEffects(
  actors: Iterable<any>,
  runtime?: Record<string, any>,
): Promise<{
  migrated: boolean;
  cleanedActors: number;
  removedEffects: number;
  clearedFlags: number;
}>;
export function syncCanvasAuras(runtime?: Record<string, any>): Promise<{
  synced: boolean;
  sceneId: string;
  updatedTokens: number;
  updatedActors: number;
  evaluation: any;
  records: any[];
}>;
export function getVisibleHoverAurasForToken(
  tokenLike: any,
  runtime?: Record<string, any>,
): Array<{
  id: string;
  label: string;
  radiusFt: number;
  shape: string;
  coneAngleDeg: number;
  facingDeg: number;
  color: number;
  alpha: number;
}>;
export function registerCanvasAuraBridge(
  runtime?: Record<string, any>,
  options?: { debounceMs?: number },
): { registered: boolean; flush: () => Promise<any>; dispose: () => void };
