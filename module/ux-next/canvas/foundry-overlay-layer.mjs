/**
 * PF1e-Next Opt-In Hover-Triggered Canvas Tactical & Aura Overlay Renderer.
 *
 * Strictly enforces Progressive Disclosure & Zero Clutter:
 * - Renders ZERO PIXI primitives when `pf1.tacticalOverlaysEnabled` is `false` (default).
 * - Renders ONLY on explicit token hover (`hoverToken`) — NEVER idle permanent map lines.
 * - Respects strict viewer privacy: hidden / `SECRET` (-2) tokens never draw overlays for players.
 * - Uses calm steel-blue / slate-grey palette matching the Alt-Sheet theme.
 *
 * Provenance: original_book_verified: false.
 */

import * as PF1CONST from "../../const.mjs";
import {
  buildTacticalOverlayFrame,
  computeReachRing,
  renderTacticalOverlayPlan,
} from "./tactical-overlays.ts";
import { getVisibleHoverAurasForToken } from "./foundry-aura-bridge.mjs";

const SIZE_CODE_BY_PF1_SIZE = {
  0: "fine",
  1: "dim",
  2: "tiny",
  3: "sm",
  4: "med",
  5: "lg",
  6: "huge",
  7: "grg",
  8: "col",
  fine: "fine",
  dim: "dim",
  tiny: "tiny",
  sm: "sm",
  med: "med",
  lg: "lg",
  huge: "huge",
  grg: "grg",
  col: "col",
};

function decodeOverlaySize(rawSize) {
  if (rawSize && typeof rawSize === "object") {
    return decodeOverlaySize(rawSize.base ?? rawSize.value ?? "med");
  }
  const key = String(rawSize ?? "med").trim().toLowerCase();
  return SIZE_CODE_BY_PF1_SIZE[key] ?? "med";
}

/**
 * Checks whether the user has explicitly enabled opt-in canvas tactical overlays.
 * Always defaults to `false`.
 *
 * @param {Record<string, any>} [runtime]
 * @returns {boolean}
 */
export function isTacticalOverlaysEnabled(runtime = {}) {
  const gameRef = runtime.game ?? globalThis.game;
  try {
    if (typeof gameRef?.settings?.get === "function") {
      return Boolean(gameRef.settings.get(PF1CONST.SYSTEM_ID, "tacticalOverlaysEnabled"));
    }
  }
  catch {
    // Setting not registered in partial mock
  }
  return Boolean(globalThis.pf1?.settings?.tacticalOverlaysEnabled ?? false);
}

function toTacticalToken(tokenLike, gridSizePx) {
  const doc = tokenLike?.document ?? tokenLike;
  const actor = tokenLike?.actor ?? doc?.actor ?? null;
  const px = Number.isFinite(gridSizePx) && gridSizePx > 0 ? gridSizePx : 100;
  const size = decodeOverlaySize(actor?.system?.traits?.size);
  const dispNum = Number(doc?.disposition ?? 0);
  const disposition = dispNum === 1 ? "friendly" : (dispNum === -1 ? "hostile" : "neutral");
  const rawReach = actor?.pf1eNext?.stage4?.derived?.reach?.melee
    ?? actor?.pf1eNext?.stage4?.derived?.reachFt
    ?? actor?.system?.traits?.reach?.total?.melee
    ?? actor?.system?.traits?.reach?.melee;
  const parsedReach = Number(rawReach);
  const defaultReach = (size === "fine" || size === "dim" || size === "tiny")
    ? 0
    : (Number(doc?.width ?? 1) >= 2 ? 10 : 5);
  const reachFt = rawReach !== undefined && rawReach !== null && Number.isFinite(parsedReach) && parsedReach >= 0
    ? parsedReach
    : defaultReach;

  return {
    id: String(doc?.id ?? tokenLike?.id ?? ""),
    name: String(doc?.name ?? tokenLike?.name ?? "Token"),
    x: Math.round(Number(doc?.x ?? tokenLike?.x ?? 0) / px),
    y: Math.round(Number(doc?.y ?? tokenLike?.y ?? 0) / px),
    size,
    widthSquares: Math.max(1, Math.round(Number(doc?.width ?? 1))),
    heightSquares: Math.max(1, Math.round(Number(doc?.height ?? doc?.width ?? 1))),
    disposition,
    reachFt,
  };
}

/**
 * Draws hover aura rings (emanation circles or directional cone wedges) on a PIXI Graphics object.
 *
 * @param {any} graphics
 * @param {any} tokenLike
 * @param {Array<any>} auras
 * @param {number} gridSizePx
 * @param {number} gridFeetPerSquare
 */
export function drawHoverAuraRings(graphics, tokenLike, auras, gridSizePx, gridFeetPerSquare = 5) {
  if (!graphics || !Array.isArray(auras) || auras.length === 0) return;
  const doc = tokenLike?.document ?? tokenLike;
  const px = Number.isFinite(gridSizePx) && gridSizePx > 0 ? gridSizePx : 100;
  const stepFt = Number.isFinite(gridFeetPerSquare) && gridFeetPerSquare > 0 ? gridFeetPerSquare : 5;
  const wPx = Math.max(1, Number(doc?.width ?? 1)) * px;
  const hPx = Math.max(1, Number(doc?.height ?? doc?.width ?? 1)) * px;
  const cx = tokenLike?.center?.x ?? (Number(doc?.x ?? 0) + wPx / 2);
  const cy = tokenLike?.center?.y ?? (Number(doc?.y ?? 0) + hPx / 2);
  const baseRadiusPx = Math.max(wPx, hPx) / 2;

  for (const ring of auras) {
    const radiusPx = baseRadiusPx + (ring.radiusFt / stepFt) * px;
    graphics.lineStyle(1.75, ring.color, Math.min(0.75, ring.alpha * 3.2));
    graphics.beginFill(ring.color, ring.alpha);
    if (ring.shape === "cone") {
      const halfRad = ((ring.coneAngleDeg ?? 90) * Math.PI) / 360;
      const facingRad = ((ring.facingDeg ?? 0) * Math.PI) / 180;
      const steps = 16;
      const pts = [cx, cy];
      for (let i = 0; i <= steps; i += 1) {
        const angle = facingRad - halfRad + (2 * halfRad * i) / steps;
        pts.push(cx + Math.cos(angle) * radiusPx, cy + Math.sin(angle) * radiusPx);
      }
      pts.push(cx, cy);
      graphics.drawPolygon(pts);
    }
    else if (typeof graphics.drawCircle === "function") {
      graphics.drawCircle(cx, cy, radiusPx);
    }
    else {
      const steps = 32;
      const pts = [];
      for (let i = 0; i <= steps; i += 1) {
        const angle = (2 * Math.PI * i) / steps;
        pts.push(cx + Math.cos(angle) * radiusPx, cy + Math.sin(angle) * radiusPx);
      }
      graphics.drawPolygon(pts);
    }
    graphics.endFill();
  }
}

/**
 * Renders (or clears) the opt-in hover overlay for a single hovered token.
 * Emits ZERO draw primitives if `tacticalOverlaysEnabled` is false, `hovered` is false,
 * or the hovered token is hidden/SECRET to a non-GM viewer.
 *
 * @param {any} graphics
 * @param {any} tokenLike
 * @param {boolean} hovered
 * @param {Record<string, any>} [runtime]
 * @returns {{ rendered: boolean, reason: string | null, auraRingCount: number }}
 */
export function renderHoverTokenOverlay(graphics, tokenLike, hovered, runtime = {}) {
  if (!graphics || typeof graphics.clear !== "function") {
    return { rendered: false, reason: "no-graphics", auraRingCount: 0 };
  }

  graphics.clear();

  if (!hovered || !tokenLike) {
    return { rendered: false, reason: "idle", auraRingCount: 0 };
  }

  if (!isTacticalOverlaysEnabled(runtime)) {
    return { rendered: false, reason: "disabled-by-default", auraRingCount: 0 };
  }

  const gameRef = runtime.game ?? globalThis.game;
  const isGM = Boolean(gameRef?.user?.isGM);
  const doc = tokenLike?.document ?? tokenLike;
  if (!isGM && (doc?.hidden || Number(doc?.disposition) === -2)) {
    return { rendered: false, reason: "hidden-token", auraRingCount: 0 };
  }

  const canvasRef = runtime.canvas ?? globalThis.canvas;
  const gridSizePx = Number(canvasRef?.scene?.grid?.size ?? canvasRef?.grid?.size ?? 100) || 100;
  const gridFeetPerSquare = Number(canvasRef?.scene?.grid?.distance ?? canvasRef?.dimensions?.distance ?? 5) || 5;

  const tacticalTok = toTacticalToken(tokenLike, gridSizePx);
  const reach = computeReachRing(tacticalTok, { gridSizePx });
  const plan = buildTacticalOverlayFrame(
    {
      tacticalOverlaysEnabled: true,
      showOnHover: true,
      showReach: true,
      showFlanking: false,
      showCover: false,
    },
    { mode: "hover", activeTokenId: tacticalTok.id },
    { reach },
  );

  renderTacticalOverlayPlan(graphics, plan);

  const visibleAuras = getVisibleHoverAurasForToken(tokenLike, runtime);
  drawHoverAuraRings(graphics, tokenLike, visibleAuras, gridSizePx, gridFeetPerSquare);

  return {
    rendered: plan.visible || visibleAuras.length > 0,
    reason: null,
    auraRingCount: visibleAuras.length,
  };
}

/**
 * Registers opt-in hover overlay PIXI container hooks on the Foundry canvas.
 *
 * @param {Record<string, any>} [runtime]
 * @returns {{ registered: boolean, clear: () => void, dispose: () => void }}
 */
export function registerCanvasOverlayLayer(runtime = {}) {
  const hooksRef = runtime.Hooks ?? globalThis.Hooks;
  let graphics = null;
  const hookRecords = [];

  const ensureGraphics = () => {
    const canvasRef = runtime.canvas ?? globalThis.canvas;
    const pixiRef = runtime.PIXI ?? globalThis.PIXI;
    if (!canvasRef?.interface || typeof pixiRef?.Graphics !== "function") return null;
    if (graphics && !graphics.destroyed) return graphics;
    graphics = new pixiRef.Graphics();
    graphics.eventMode = "none";
    graphics.zIndex = 5;
    if (typeof canvasRef.interface.addChild === "function") {
      canvasRef.interface.addChild(graphics);
    }
    return graphics;
  };

  const clear = () => {
    if (graphics && !graphics.destroyed && typeof graphics.clear === "function") {
      graphics.clear();
    }
  };

  const onHook = (event, fn) => {
    if (typeof hooksRef?.on !== "function") return;
    const id = hooksRef.on(event, fn);
    hookRecords.push([event, id ?? fn]);
  };

  onHook("hoverToken", (token, hovered) => {
    if (!hovered || !isTacticalOverlaysEnabled(runtime)) {
      clear();
      return;
    }
    const gfx = ensureGraphics();
    if (!gfx) return;
    renderHoverTokenOverlay(gfx, token, true, runtime);
  });

  onHook("canvasTearDown", () => {
    clear();
    if (graphics && !graphics.destroyed && typeof graphics.destroy === "function") {
      graphics.destroy();
    }
    graphics = null;
  });

  const dispose = () => {
    clear();
    if (graphics && !graphics.destroyed && typeof graphics.destroy === "function") {
      graphics.destroy();
    }
    graphics = null;
    if (typeof hooksRef?.off === "function") {
      for (const [event, ref] of hookRecords) {
        try {
          hooksRef.off(event, ref);
        }
        catch {
          // Ignore teardown errors
        }
      }
    }
    hookRecords.length = 0;
  };

  return {
    registered: hookRecords.length > 0,
    clear,
    dispose,
  };
}
