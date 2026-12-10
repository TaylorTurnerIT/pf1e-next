/**
 * PF1e-Next Foundry VTT v14 Creative Magic & Figment Canvas Bridge.
 *
 * Pure-bridge architecture (zero hard globals):
 * - Computes per-viewer ghost opacity (`0.3` ONLY for owners of disbelieving observers;
 *   `1.0` for believers, allies who have not disbelieved, and GMs).
 * - Projects ONLY a minimal `{ [userId]: 0.3 }` opacity map onto public Tile/Token
 *   documents so illusion DCs, Mind Blank status, and full observer belief maps NEVER
 *   leak to players.
 * - Exposes a GM-only `openDisbeliefTrackerForMarker` opener for `AltDisbeliefTrackerAppPF`
 *   so GMs can manage illusion disbelief on explicit request (never on hover, never for players).
 *
 * Provenance: original_book_verified: false.
 */

import {
  BELIEVED_OPACITY,
  DISBELIEVED_OPACITY,
  getUserCanvasOpacity,
} from "../../combat-next/figment-manager.ts";

/**
 * Computes the minimal privacy-safe per-user opacity projection for a Figment marker.
 * Only non-GM users whose owned observers have all disbelieved get an entry (`0.3`).
 * Zero DCs, spell names, or Mind Blank metadata are included.
 *
 * @param {import("../../combat-next/figment-manager.ts").FigmentMarker} marker
 * @param {Iterable<{ id: string, isGM?: boolean }>} [users]
 * @returns {Record<string, number>}
 */
export function projectFigmentOpacityByUser(marker, users = []) {
  const byUser = {};
  if (!marker || !marker.observers) return byUser;

  const userIds = new Set();
  for (const u of users ?? []) {
    if (u?.id && !u.isGM) userIds.add(String(u.id));
  }
  for (const obs of Object.values(marker.observers)) {
    for (const uid of obs.ownerUserIds ?? []) {
      if (uid) userIds.add(String(uid));
    }
  }

  for (const userId of userIds) {
    const opacity = getUserCanvasOpacity(marker, userId, { isGm: false });
    if (opacity < BELIEVED_OPACITY) {
      byUser[userId] = DISBELIEVED_OPACITY;
    }
  }
  return byUser;
}

/**
 * Computes the minimal privacy-safe per-observer opacity projection (`{ [observerId]: 0.3 }`)
 * filtered strictly to non-GM player-owned observers so NPC/hidden observer IDs, DCs, and
 * spell names NEVER leak onto public Tile flags (Master Spec v2.5 L7.1).
 *
 * @param {import("../../combat-next/figment-manager.ts").FigmentMarker} marker
 * @param {Iterable<{ id: string, isGM?: boolean }>} [users]
 * @returns {Record<string, number>}
 */
export function projectFigmentOpacityByObserver(marker, users = []) {
  const byObserver = {};
  if (!marker || !marker.observers) return byObserver;
  const userList = Array.from(users ?? []).filter((u) => u?.id);
  const gmIds = new Set(userList.filter((u) => u.isGM).map((u) => String(u.id)));
  const nonGmIds = new Set(userList.filter((u) => !u.isGM).map((u) => String(u.id)));
  const hasUserDirectory = userList.length > 0;

  for (const [observerId, obs] of Object.entries(marker.observers)) {
    if (obs?.beliefState !== "disbelieved") continue;
    if (obs?.hidden === true) continue;
    const owners = Array.isArray(obs?.ownerUserIds)
      ? obs.ownerUserIds.map(String).filter(Boolean)
      : [];
    if (owners.length === 0) continue;
    const hasNonGmPlayerOwner = owners.some((uid) => {
      if (gmIds.has(uid)) return false;
      return hasUserDirectory ? nonGmIds.has(uid) : true;
    });
    if (!hasNonGmPlayerOwner) continue;
    byObserver[observerId] = DISBELIEVED_OPACITY;
  }
  return byObserver;
}

/**
 * Computes the canvas opacity (`0.3` or `1.0`) for a placed Figment/Illusion marker
 * for the active client viewer.
 *
 * @param {any} placeableOrDoc
 * @param {Record<string, any>} [runtime]
 * @returns {number}
 */
export function computeMarkerOpacityForViewer(placeableOrDoc, runtime = {}) {
  const gameRef = runtime.game ?? globalThis.game;
  const canvasRef = runtime.canvas ?? globalThis.canvas;
  const isGm = Boolean(gameRef?.user?.isGM);
  if (isGm) return BELIEVED_OPACITY;

  const userId = String(gameRef?.user?.id ?? "");
  if (!userId) return BELIEVED_OPACITY;

  const doc = placeableOrDoc?.document ?? placeableOrDoc;
  const flags = doc?.flags?.["pf1-next"] ?? {};
  const controlledObserverIds = Array.from(
    canvasRef?.tokens?.controlled ?? [],
    (t) => String(t?.id ?? t?.document?.id ?? ""),
  ).filter(Boolean);

  // 1. Prefer full marker evaluation ONLY when supplied privately in runtime/tests (never from public document flags)
  const marker = runtime.marker ?? null;
  if (marker && typeof marker === "object" && marker.observers) {
    return getUserCanvasOpacity(marker, userId, {
      isGm: false,
      ...(controlledObserverIds.length > 0 ? { controlledObserverIds } : {}),
    });
  }

  // 2. When the player actively controls token(s) and per-observer projection exists, evaluate the active observer(s)
  const byObserver = flags.figmentOpacityByObserver;
  if (controlledObserverIds.length > 0 && byObserver && typeof byObserver === "object") {
    const allControlledDisbelieved = controlledObserverIds.every((id) => {
      const val = Number(byObserver[id]);
      return Number.isFinite(val) && val < BELIEVED_OPACITY;
    });
    return allControlledDisbelieved ? DISBELIEVED_OPACITY : BELIEVED_OPACITY;
  }

  // 3. Otherwise read the privacy-safe per-user opacity projection
  const byUser = flags.figmentOpacityByUser;
  if (byUser && typeof byUser === "object") {
    const projected = Number(byUser[userId]);
    if (Number.isFinite(projected) && projected < BELIEVED_OPACITY) {
      return DISBELIEVED_OPACITY;
    }
  }

  return BELIEVED_OPACITY;
}

/**
 * Applies the viewer-specific ghost opacity (`0.3` or `1.0`) to a placed Tile/Token visual mesh.
 *
 * @param {any} placeable
 * @param {Record<string, any>} [runtime]
 * @returns {{ applied: boolean, opacity: number }}
 */
export function applyFigmentOpacityToPlaceable(placeable, runtime = {}) {
  const doc = placeable?.document ?? placeable;
  const flags = doc?.flags?.["pf1-next"];
  if (!flags?.isFigmentMarker && !flags?.figmentMarkerId && !runtime.marker) {
    return { applied: false, opacity: BELIEVED_OPACITY };
  }

  const opacity = computeMarkerOpacityForViewer(placeable, runtime);
  if (placeable?.mesh && typeof placeable.mesh === "object") {
    placeable.mesh.alpha = opacity;
    return { applied: true, opacity };
  }
  if (placeable && typeof placeable === "object" && "alpha" in placeable) {
    placeable.alpha = opacity;
    return { applied: true, opacity };
  }
  return { applied: false, opacity };
}

/**
 * Syncs per-observer ghost opacity across all placed illusion tiles and tokens on the active scene.
 *
 * @param {Record<string, any>} [runtime]
 * @returns {{ updatedCount: number }}
 */
export function syncCanvasFigmentOpacities(runtime = {}) {
  const canvasRef = runtime.canvas ?? globalThis.canvas;
  let updatedCount = 0;

  const candidates = [
    ...Array.from(canvasRef?.tiles?.placeables ?? []),
    ...Array.from(canvasRef?.tokens?.placeables ?? []),
  ];

  for (const placeable of candidates) {
    const res = applyFigmentOpacityToPlaceable(placeable, runtime);
    if (res.applied) updatedCount += 1;
  }

  return { updatedCount };
}

/**
 * Opens the GM-only `AltDisbeliefTrackerAppPF` for a placed Figment/Illusion marker.
 * Strictly refuses non-GM callers and never leaks illusion metadata to players.
 *
 * @param {any} placeableOrDoc
 * @param {import("../../combat-next/figment-manager.ts").FigmentManagerState} managerState
 * @param {Record<string, any>} [runtime]
 * @returns {Promise<{ opened: boolean, reason: string | null, app: any }>}
 */
export async function openDisbeliefTrackerForMarker(placeableOrDoc, managerState, runtime = {}) {
  const gameRef = runtime.game ?? globalThis.game;
  if (!gameRef?.user?.isGM) {
    return { opened: false, reason: "gm-only", app: null };
  }
  const doc = placeableOrDoc?.document ?? placeableOrDoc;
  const markerId = String(
    runtime.markerId
    ?? doc?.flags?.["pf1-next"]?.figmentMarkerId
    ?? doc?.id
    ?? "",
  );
  if (!markerId || !managerState?.markers?.[markerId]) {
    return { opened: false, reason: "marker-not-found", app: null };
  }
  const AppClass = runtime.AppClass
    ?? (await import("../../applications/actor/alt-next-apps.mjs")).AltDisbeliefTrackerAppPF;
  const app = new AppClass(markerId, managerState, {
    placeableDoc: doc,
    persistState: runtime.onStateChange ?? runtime.persistState,
    selectedObserverIds: runtime.selectedObserverIds ?? [],
    isGm: true,
  });
  await app.render({ force: true });
  return { opened: true, reason: null, app };
}

/**
 * Registers client-side hooks to maintain per-observer `0.3` ghost opacity on illusion markers.
 *
 * @param {Record<string, any>} [runtime]
 * @returns {{ registered: boolean, dispose: () => void }}
 */
export function registerCanvasFigmentBridge(runtime = {}) {
  const hooksRef = runtime.Hooks ?? globalThis.Hooks;
  const hookRecords = [];

  const onHook = (event, fn) => {
    if (typeof hooksRef?.on !== "function") return;
    const id = hooksRef.on(event, fn);
    hookRecords.push([event, id ?? fn]);
  };

  onHook("canvasReady", () => syncCanvasFigmentOpacities(runtime));
  onHook("refreshTile", (tile) => applyFigmentOpacityToPlaceable(tile, runtime));
  onHook("refreshToken", (token) => applyFigmentOpacityToPlaceable(token, runtime));
  onHook("updateTile", () => syncCanvasFigmentOpacities(runtime));
  onHook("updateToken", () => syncCanvasFigmentOpacities(runtime));
  onHook("controlToken", () => syncCanvasFigmentOpacities(runtime));

  const dispose = () => {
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
    dispose,
  };
}
