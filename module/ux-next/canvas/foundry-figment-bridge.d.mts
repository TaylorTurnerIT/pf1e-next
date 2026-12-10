import type { FigmentManagerState, FigmentMarker } from "../../combat-next/figment-manager";

export function projectFigmentOpacityByUser(
  marker: FigmentMarker,
  users?: Iterable<{ id: string; isGM?: boolean }>,
): Record<string, number>;
export function projectFigmentOpacityByObserver(
  marker: FigmentMarker,
  users?: Iterable<{ id: string; isGM?: boolean }>,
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
export function registerCanvasFigmentBridge(
  runtime?: Record<string, any>,
): { registered: boolean; dispose: () => void };
