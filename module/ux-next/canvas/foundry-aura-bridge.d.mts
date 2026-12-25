import type { PlacedZonePresetId, SpatialAuraSource, SpatialToken } from "../../combat-next/aura-manager";
import type {
  AreaDemoralizeResult,
  DemoralizeChatCardViewModel,
  PlacedAreaEffectRegionInput,
  PlacedAreaEffectRegionPayload,
} from "../../combat-next/demoralize-and-area-effects";

export const CANONICAL_RUNTIME_AURA_HANDLERS: ReadonlyArray<{
  readonly slug: string;
  readonly kind: "token-aura" | "placed-zone";
  readonly matchPattern: RegExp;
}>;
export function mapFoundryDisposition(raw: number | string | undefined): "friendly" | "neutral" | "hostile" | "secret";
export function isActorUnconsciousOrDead(actor: any): boolean;
export function extractActorBaseImmunities(actor: any): string[];
export function buildSpatialTokenFromPlaceable(tokenLike: any, gridSizePx?: number): SpatialToken;
export function collectTokenAuraSources(tokenLike: any, actor: any): SpatialAuraSource[];
export function collectSceneRegionAuraSources(
  scene: any,
  gridSizePx?: number,
  gridFeetPerSquare?: number,
): SpatialAuraSource[];
export function createFoundryAuraLoEPredicate(
  placeablesById: Map<string, any>,
  runtime?: Record<string, any>,
  placedOriginPxById?: Map<string, { x: number; y: number }> | null,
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
export function placeCanvasAuraRegion(
  options: Partial<PlacedAreaEffectRegionInput> & { scene?: any; name: string; slug: string; originPx: { x: number; y: number }; radiusFt: number },
  runtime?: Record<string, any>,
): Promise<{ created: boolean; region: any; payload: PlacedAreaEffectRegionPayload; syncResult: any }>;
export function placePresetCanvasZone(
  presetId: PlacedZonePresetId,
  options: Record<string, any>,
  runtime?: Record<string, any>,
): Promise<{ created: boolean; region: any; payload: PlacedAreaEffectRegionPayload; syncResult: any }>;
export function togglePlacedAuraRegion(
  regionDoc: any,
  active?: boolean,
  runtime?: Record<string, any>,
): Promise<{ toggled: boolean; active: boolean; syncResult: any }>;
export function executeLiveDemoralize(
  options: Record<string, any>,
  runtime?: Record<string, any>,
): Promise<{
  result: AreaDemoralizeResult;
  playerCard: DemoralizeChatCardViewModel;
  gmCard: DemoralizeChatCardViewModel;
  appliedTokenIds: string[];
}>;
