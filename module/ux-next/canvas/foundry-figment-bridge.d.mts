import type {
  ConcealSpellInput,
  FigmentManagerState,
  FigmentMarker,
  ShadowGambitInput,
} from "../../combat-next/figment-manager";

export function registerPrivateFigmentPlaceable(placeableOrDoc: any, markerId: string): void;
export function getPrivateFigmentMarkerId(placeableOrDoc: any): string | null;
export function clearPrivateFigmentPlaceables(): void;
export function projectFigmentOpacityByUser(
  marker: FigmentMarker,
  users?: Iterable<{ id: string; isGM?: boolean }>,
): Record<string, number>;
export function projectFigmentOpacityByObserver(
  marker: FigmentMarker,
  users?: Iterable<{ id: string; isGM?: boolean }>,
  options?: { viewerUserId?: string },
): Record<string, number>;
export function computeMarkerOpacityForViewer(placeableOrDoc: any, runtime?: Record<string, any>): number;
export function applyFigmentOpacityToPlaceable(
  placeable: any,
  runtime?: Record<string, any>,
): { applied: boolean; opacity: number };
export function syncCanvasFigmentOpacities(runtime?: Record<string, any>): { updatedCount: number };
export function openDisbeliefTrackerForMarker(
  placeableOrDoc: any,
  managerState: FigmentManagerState,
  runtime?: Record<string, any>,
): Promise<{ opened: boolean; reason: string | null; app: any }>;
export function attachDisbeliefTrackerLauncher(
  managerStateOrGetter: FigmentManagerState | (() => FigmentManagerState),
  runtime?: Record<string, any>,
): {
  attached: boolean;
  deferred?: boolean;
  reason: string | null;
  invokeForPlaceable: (
    placeableOrDoc: any,
    extraRuntime?: Record<string, any>,
  ) => Promise<{ opened: boolean; reason: string | null; app: any }>;
  dispose: () => void;
};
export function dismissFleetingSpell(
  state: FigmentManagerState,
  markerId: string,
  options?: { actor?: any },
  runtime?: Record<string, any>,
): {
  ok: boolean;
  reason: string | null;
  state: FigmentManagerState;
  marker: FigmentMarker | null;
  actionCostUsed: string;
  lingerTriggered: boolean;
  lingerRemainingRounds: number;
  removedMarkerId: string | null;
  removedEffectIds: string[];
  error?: string;
};
export function resolveShadowGambitTrigger(
  state: FigmentManagerState,
  input: ShadowGambitInput & { actor?: any },
  runtime?: Record<string, any>,
): {
  ok: boolean;
  reason: string | null;
  state: FigmentManagerState;
  marker: FigmentMarker | null;
  figmentConsumed: boolean;
  finalHpDamage: number;
  removedMarkerId: string | null;
  removedEffectIds: string[];
  error?: string;
};
export function buildConcealSpellState(
  input: ConcealSpellInput & { actor?: any },
  runtime?: Record<string, any>,
): {
  ok: boolean;
  reason: string | null;
  viewer: "gm" | "player";
  cardPayload: Record<string, any> | null;
  resolution: Record<string, any> | null;
  originalBookVerified: false;
};
export function registerCanvasFigmentBridge(
  runtime?: Record<string, any>,
): { registered: boolean; dispose: () => void };
