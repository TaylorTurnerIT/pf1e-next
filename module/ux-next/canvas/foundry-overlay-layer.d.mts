export function isTacticalOverlaysEnabled(runtime?: Record<string, any>): boolean;
export function drawHoverAuraRings(
  graphics: any,
  tokenLike: any,
  auras: any[],
  gridSizePx: number,
  gridFeetPerSquare?: number,
): void;
export function renderHoverTokenOverlay(
  graphics: any,
  tokenLike: any,
  hovered: boolean,
  runtime?: Record<string, any>,
): { rendered: boolean; reason: string | null; auraRingCount: number };
export function registerCanvasOverlayLayer(
  runtime?: Record<string, any>,
): { registered: boolean; clear: () => void; dispose: () => void };
