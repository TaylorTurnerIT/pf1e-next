/**
 * GM-Only Hover Canvas Preview Controller (`module/ux-next/canvas/gm-tactical-preview-controller.ts`).
 *
 * Renders temporary, hover-only tactical previews on Foundry v14's `canvas.interface` layer
 * when the GM hovers a suggested candidate inside the NPC Tactical Advisor:
 * - Movement path (steel-blue when 0 AoOs, muted crimson when provoking)
 * - Destination footprint rectangle (green accent) with elevation / AoO pill
 * - Target engagement dashed line (destination -> target token center)
 * - Zero-friendly-fire AoE / terrain tile footprint + center marker
 *
 * Non-negotiable invariants:
 * - Strictly GM-only (`game.user.isGM === true`); non-GM calls are no-ops.
 * - Strictly hover/focus-triggered and cleared immediately on mouseout, blur, sheet close, or teardown.
 * - Zero amber/gold colors (strict cool steel / emerald / muted crimson / slate palette).
 * - Compatible with both PIXI v7 legacy methods and PIXI v8 fluent methods.
 */

import type { TacticalCanvasPreview } from "../../combat-next/tactical-ai/index";
import type {
  PixiContainerLike,
  PixiFactoryLike,
  PixiGraphicsLike,
  PixiTextLike,
} from "./tactical-overlay-controller";

export const GM_TACTICAL_PREVIEW_LAYER_NAME = "pf1-next-gm-tactical-preview" as const;

const COLOR_DEST = 0x53c987; // Emerald green — suggested destination tile
const COLOR_PATH_SAFE = 0x6eb8cc; // Steel blue — 0-AoO movement path
const COLOR_PATH_AOO = 0xb54343; // Muted crimson — provoking path / AoE zone
const COLOR_TARGET_LINE = 0x6c8aa5; // Slate — target engagement line

export interface GmPreviewTokenLike {
  readonly id?: string;
  readonly x?: number;
  readonly y?: number;
  readonly document?: {
    readonly id?: string;
    readonly x?: number;
    readonly y?: number;
    readonly width?: number;
    readonly height?: number;
  };
}

export interface GmTacticalPreviewRuntimeLike {
  readonly game?: { readonly user?: { readonly isGM?: boolean } };
  readonly canvas?: {
    readonly grid?: { readonly size?: number };
    readonly scene?: { readonly grid?: { readonly size?: number } } | null;
    readonly interface?: {
      addChild?: (child: unknown) => void;
      removeChild?: (child: unknown) => void;
    } | null;
    readonly tokens?: { readonly placeables?: readonly GmPreviewTokenLike[] };
  };
  readonly PIXI?: {
    readonly Container?: new () => PixiContainerLike;
    readonly Graphics?: new () => PixiGraphicsLike;
    readonly Text?: new (text: string, style?: Record<string, unknown>) => PixiTextLike;
  };
}

export interface ShowGmPreviewOptions {
  readonly label?: string;
  readonly footprintSq?: number;
  readonly gridSizePx?: number;
}

function createRuntimePixiFactory(runtime: GmTacticalPreviewRuntimeLike): PixiFactoryLike | null {
  const pixi = runtime.PIXI ?? (globalThis as { PIXI?: GmTacticalPreviewRuntimeLike["PIXI"] & { VERSION?: string; TextStyle?: new (s: Record<string, unknown>) => unknown } }).PIXI;
  if (!pixi?.Container || !pixi?.Graphics || !pixi?.Text) return null;
  const ContainerCtor = pixi.Container;
  const GraphicsCtor = pixi.Graphics;
  const TextCtor = pixi.Text;
  const isV8 = typeof (pixi as { VERSION?: string }).VERSION === "string"
    && Number.parseInt((pixi as { VERSION?: string }).VERSION!.split(".")[0] ?? "7", 10) >= 8;
  return {
    createContainer: () => new ContainerCtor(),
    createGraphics: () => new GraphicsCtor(),
    createText: (text, style) => {
      if (isV8) {
        return new (TextCtor as unknown as new (opts: { text: string; style: Record<string, unknown> }) => PixiTextLike)({ text, style });
      }
      const v7Style: Record<string, unknown> = {
        ...style,
        fill: "#f4f7fa",
        stroke: "#0e1318",
        strokeThickness: 4,
      };
      return new TextCtor(text, v7Style);
    },
  };
}

function fillAndStrokeRect(
  gfx: PixiGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  fillColor: number,
  fillAlpha: number,
  strokeColor: number,
  strokeAlpha: number,
  strokeWidth: number,
): void {
  if (typeof gfx.rect === "function" && typeof gfx.fill === "function" && typeof gfx.stroke === "function") {
    gfx.rect(x, y, w, h);
    gfx.fill({ color: fillColor, alpha: fillAlpha });
    gfx.stroke({ width: strokeWidth, color: strokeColor, alpha: strokeAlpha });
    return;
  }
  gfx.lineStyle?.(strokeWidth, strokeColor, strokeAlpha);
  gfx.beginFill?.(fillColor, fillAlpha);
  gfx.drawRect?.(x, y, w, h);
  gfx.endFill?.();
}

function strokePolyline(
  gfx: PixiGraphicsLike,
  points: readonly (readonly [number, number])[],
  color: number,
  alpha: number,
  width: number,
  dashed = false,
): void {
  if (points.length < 2) return;
  const useV8 = typeof gfx.stroke === "function" && typeof gfx.drawRect !== "function";
  if (!useV8) {
    gfx.lineStyle?.(width, color, alpha);
  }
  for (let i = 0; i < points.length - 1; i += 1) {
    const [x1, y1] = points[i]!;
    const [x2, y2] = points[i + 1]!;
    if (!dashed) {
      gfx.moveTo?.(x1, y1);
      gfx.lineTo?.(x2, y2);
    } else {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dist = Math.hypot(dx, dy);
      if (dist < 1e-3) continue;
      const ux = dx / dist;
      const uy = dy / dist;
      const dashLen = 10;
      const gapLen = 7;
      let pos = 0;
      while (pos < dist) {
        const end = Math.min(pos + dashLen, dist);
        gfx.moveTo?.(x1 + ux * pos, y1 + uy * pos);
        gfx.lineTo?.(x1 + ux * end, y1 + uy * end);
        pos += dashLen + gapLen;
      }
    }
  }
  if (useV8) {
    gfx.stroke?.({ width, color, alpha });
  }
}

export class GmTacticalPreviewController {
  readonly #runtime: GmTacticalPreviewRuntimeLike;
  readonly #pixiFactoryOverride: PixiFactoryLike | null;
  #container: PixiContainerLike | null = null;
  #gfx: PixiGraphicsLike | null = null;
  #labels: PixiTextLike[] = [];
  #activePreview: TacticalCanvasPreview | null = null;
  #drawCount = 0;

  constructor(
    runtime: GmTacticalPreviewRuntimeLike,
    options: { readonly pixiFactory?: PixiFactoryLike } = {},
  ) {
    this.#runtime = runtime;
    this.#pixiFactoryOverride = options.pixiFactory ?? null;
  }

  get isMounted(): boolean {
    return this.#container !== null;
  }

  get isVisible(): boolean {
    return Boolean(this.#container?.visible);
  }

  get drawCount(): number {
    return this.#drawCount;
  }

  get activePreview(): TacticalCanvasPreview | null {
    return this.#activePreview;
  }

  get activeLabelTexts(): readonly string[] {
    return this.#labels.filter((l) => l.visible).map((l) => l.text);
  }

  #ensureMounted(): boolean {
    if (this.#container && this.#gfx) return true;
    const iface = this.#runtime.canvas?.interface;
    if (!iface || typeof iface.addChild !== "function") return false;
    const factory = this.#pixiFactoryOverride ?? createRuntimePixiFactory(this.#runtime);
    if (!factory) return false;

    const container = factory.createContainer();
    container.name = GM_TACTICAL_PREVIEW_LAYER_NAME;
    container.eventMode = "none";
    container.interactiveChildren = false;
    container.visible = false;

    const gfx = factory.createGraphics();
    container.addChild(gfx);

    const style: Record<string, unknown> = {
      fontFamily: "Inter, system-ui, sans-serif",
      fontSize: 13,
      fontWeight: "700",
      fill: "#f4f7fa",
      stroke: { color: "#0e1318", width: 4 },
      align: "center",
    };

    this.#labels = [];
    for (let i = 0; i < 3; i += 1) {
      const txt = factory.createText("", style);
      txt.visible = false;
      txt.anchor?.set?.(0.5, 0.5);
      container.addChild(txt);
      this.#labels.push(txt);
    }

    iface.addChild(container);
    this.#container = container;
    this.#gfx = gfx;
    return true;
  }

  #setLabel(slot: number, text: string, xPx: number, yPx: number): void {
    const lbl = this.#labels[slot];
    if (!lbl) return;
    lbl.text = text;
    lbl.x = xPx;
    lbl.y = yPx;
    lbl.visible = true;
    if (this.#gfx && text.length > 0) {
      const pillW = Math.max(76, text.length * 8.4 + 20);
      const pillH = 24;
      fillAndStrokeRect(
        this.#gfx,
        xPx - pillW * 0.5,
        yPx - pillH * 0.5,
        pillW,
        pillH,
        0x0e1318,
        0.92,
        COLOR_PATH_SAFE,
        0.85,
        1.5,
      );
    }
  }

  showPreview(
    preview: TacticalCanvasPreview | null | undefined,
    options: ShowGmPreviewOptions = {},
  ): boolean {
    if (!this.#runtime.game?.user?.isGM) return false;
    if (!preview) {
      this.clearPreview();
      return false;
    }
    if (!this.#ensureMounted() || !this.#gfx || !this.#container) return false;

    const gridSizePx = Number(
      options.gridSizePx
      ?? this.#runtime.canvas?.grid?.size
      ?? this.#runtime.canvas?.scene?.grid?.size
      ?? 100,
    ) || 100;
    const fp = Math.max(1, Math.trunc(options.footprintSq ?? 1));

    this.#gfx.clear();
    for (const lbl of this.#labels) lbl.visible = false;

    // 1. AoE / Terrain tile footprint (zero-FF template preview)
    if (preview.aoeTiles.length > 0) {
      for (const [tx, ty] of preview.aoeTiles) {
        fillAndStrokeRect(
          this.#gfx,
          tx * gridSizePx + 3,
          ty * gridSizePx + 3,
          gridSizePx - 6,
          gridSizePx - 6,
          COLOR_PATH_AOO,
          0.22,
          COLOR_PATH_AOO,
          0.82,
          2,
        );
      }
      if (preview.aoeCenter && preview.aoeCenter[0] >= 0 && preview.aoeCenter[1] >= 0) {
        const [cx, cy] = preview.aoeCenter;
        fillAndStrokeRect(
          this.#gfx,
          cx * gridSizePx + gridSizePx * 0.2,
          cy * gridSizePx + gridSizePx * 0.2,
          gridSizePx * 0.6,
          gridSizePx * 0.6,
          COLOR_PATH_AOO,
          0.38,
          0xf4f7fa,
          0.95,
          2.5,
        );
        this.#setLabel(
          1,
          "AoE Center",
          (cx + 0.5) * gridSizePx,
          (cy + 0.5) * gridSizePx,
        );
      }
    }

    // 2. Movement path waypoints
    const pathColor = preview.pathAoos > 0 ? COLOR_PATH_AOO : COLOR_PATH_SAFE;
    if (preview.movePath.length >= 2) {
      const pts: [number, number][] = preview.movePath.map(([gx, gy]) => [
        (gx + fp * 0.5) * gridSizePx,
        (gy + fp * 0.5) * gridSizePx,
      ]);
      strokePolyline(this.#gfx, pts, pathColor, 0.9, 4, false);
      for (let i = 1; i < preview.movePath.length - 1; i += 1) {
        const [gx, gy] = preview.movePath[i]!;
        fillAndStrokeRect(
          this.#gfx,
          (gx + fp * 0.5) * gridSizePx - 5,
          (gy + fp * 0.5) * gridSizePx - 5,
          10,
          10,
          pathColor,
          0.85,
          0xf4f7fa,
          0.9,
          1.5,
        );
      }
    }

    // 3. Suggested destination footprint
    const [dx, dy] = preview.dest;
    const destPxX = dx * gridSizePx;
    const destPxY = dy * gridSizePx;
    const destW = fp * gridSizePx;
    const destH = fp * gridSizePx;
    fillAndStrokeRect(
      this.#gfx,
      destPxX + 3,
      destPxY + 3,
      destW - 6,
      destH - 6,
      COLOR_DEST,
      0.24,
      COLOR_DEST,
      0.95,
      3.5,
    );

    const destCenterX = destPxX + destW * 0.5;
    const destCenterY = destPxY + destH * 0.5;
    const tagParts: string[] = [];
    if (options.label) tagParts.push(options.label);
    if (preview.destZ > 0) tagParts.push(`${preview.destZ * 5} ft aloft`);
    if (preview.pathAoos > 0) tagParts.push(`${preview.pathAoos} AoO`);
    const destLabel = tagParts.length > 0 ? tagParts.join(" · ") : "Suggested Tile";
    this.#setLabel(0, destLabel, destCenterX, destPxY - 12);

    // 4. Target engagement dashed line (when target token is on the canvas)
    if (preview.targetTokenId) {
      const targetTok = (this.#runtime.canvas?.tokens?.placeables ?? []).find(
        (t) => (t.document?.id ?? t.id) === preview.targetTokenId,
      );
      if (targetTok) {
        const txPx = Number(targetTok.document?.x ?? targetTok.x ?? 0);
        const tyPx = Number(targetTok.document?.y ?? targetTok.y ?? 0);
        const tw = Math.max(1, Number(targetTok.document?.width ?? 1)) * gridSizePx;
        const th = Math.max(1, Number(targetTok.document?.height ?? 1)) * gridSizePx;
        const tcx = txPx + tw * 0.5;
        const tcy = tyPx + th * 0.5;
        strokePolyline(
          this.#gfx,
          [
            [destCenterX, destCenterY],
            [tcx, tcy],
          ],
          COLOR_TARGET_LINE,
          0.85,
          2.5,
          true,
        );
      }
    }

    this.#container.visible = true;
    this.#activePreview = preview;
    this.#drawCount += 1;
    return true;
  }

  clearPreview(): void {
    this.#activePreview = null;
    if (this.#gfx) this.#gfx.clear();
    for (const lbl of this.#labels) lbl.visible = false;
    if (this.#container) this.#container.visible = false;
  }

  teardown(): void {
    this.clearPreview();
    if (this.#container) {
      this.#runtime.canvas?.interface?.removeChild?.(this.#container);
      this.#container.destroy?.({ children: true });
      this.#container = null;
    }
    this.#gfx = null;
    this.#labels = [];
  }
}

const sharedPreviewControllers = new WeakMap<object, GmTacticalPreviewController>();

export function getSharedGmTacticalPreviewController(
  runtime: GmTacticalPreviewRuntimeLike,
): GmTacticalPreviewController {
  const key = runtime as unknown as object;
  let ctrl = sharedPreviewControllers.get(key);
  if (!ctrl) {
    ctrl = new GmTacticalPreviewController(runtime);
    sharedPreviewControllers.set(key, ctrl);
  }
  return ctrl;
}
