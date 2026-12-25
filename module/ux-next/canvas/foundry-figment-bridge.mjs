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
  SHADOW_GAMBIT_DAMAGE_TYPES,
  buildConcealSpellCardPayload,
  canUseShadowGambit,
  dismissFigmentMarker,
  getUserCanvasOpacity,
  resolveConcealSpellCheck,
  resolveShadowGambit,
} from "../../combat-next/figment-manager.ts";

/**
 * GM-local private registry mapping placed Tile/Token document IDs (or object refs)
 * to secret illusion marker IDs so public Tile/Token flags NEVER expose `isFigmentMarker`
 * or `figmentMarkerId` to players.
 */
const privateFigmentPlaceableById = new Map();
const privateFigmentPlaceableByRef = new WeakMap();

export function registerPrivateFigmentPlaceable(placeableOrDoc, markerId) {
  const doc = placeableOrDoc?.document ?? placeableOrDoc;
  const id = String(markerId ?? "").trim();
  if (!doc || !id) return;
  if (typeof doc === "object") {
    privateFigmentPlaceableByRef.set(doc, id);
  }
  const docId = String(doc?.uuid ?? doc?.id ?? "").trim();
  if (docId) {
    privateFigmentPlaceableById.set(docId, id);
  }
}

export function getPrivateFigmentMarkerId(placeableOrDoc) {
  const doc = placeableOrDoc?.document ?? placeableOrDoc;
  if (!doc) return null;
  if (typeof doc === "object" && privateFigmentPlaceableByRef.has(doc)) {
    return privateFigmentPlaceableByRef.get(doc) ?? null;
  }
  const docId = String(doc?.uuid ?? doc?.id ?? "").trim();
  if (docId && privateFigmentPlaceableById.has(docId)) {
    return privateFigmentPlaceableById.get(docId) ?? null;
  }
  return null;
}

export function clearPrivateFigmentPlaceables() {
  privateFigmentPlaceableById.clear();
}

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
export function projectFigmentOpacityByObserver(marker, users = [], options = {}) {
  const byObserver = {};
  if (!marker || !marker.observers) return byObserver;
  // CRB p. 299: Non-caster disbelievers cannot see through Illusory Wall.
  if (marker.opaqueToDisbelievers) return byObserver;
  const userList = Array.from(users ?? []).filter((u) => u?.id);
  const gmIds = new Set(userList.filter((u) => u.isGM).map((u) => String(u.id)));
  const nonGmIds = new Set(userList.filter((u) => !u.isGM).map((u) => String(u.id)));
  const hasUserDirectory = userList.length > 0;
  const viewerUserId = options?.viewerUserId ? String(options.viewerUserId) : null;

  for (const [observerId, obs] of Object.entries(marker.observers)) {
    if (obs?.beliefState !== "disbelieved") continue;
    if (obs?.hidden === true) continue;
    if (typeof obs?.opacity === "number" && obs.opacity >= BELIEVED_OPACITY) continue;
    const owners = Array.isArray(obs?.ownerUserIds)
      ? obs.ownerUserIds.map(String).filter(Boolean)
      : [];
    if (owners.length === 0) continue;
    if (viewerUserId && !owners.includes(viewerUserId)) continue;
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

  // 2. Neutral privacy-safe viewer alpha map (no illusion metadata leaked in flag keys)
  const viewerAlpha = flags.viewerAlpha;
  if (viewerAlpha && typeof viewerAlpha === "object") {
    const projected = Number(viewerAlpha[userId]);
    if (Number.isFinite(projected) && projected < BELIEVED_OPACITY) {
      return DISBELIEVED_OPACITY;
    }
  }

  // 3. When the player actively controls token(s) and per-observer projection exists, evaluate the active observer(s)
  const byObserver = flags.figmentOpacityByObserver;
  if (controlledObserverIds.length > 0 && byObserver && typeof byObserver === "object") {
    const allControlledDisbelieved = controlledObserverIds.every((id) => {
      const val = Number(byObserver[id]);
      return Number.isFinite(val) && val < BELIEVED_OPACITY;
    });
    return allControlledDisbelieved ? DISBELIEVED_OPACITY : BELIEVED_OPACITY;
  }

  // 4. Legacy per-user opacity projection fallback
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
  const hasViewerAlpha = Boolean(flags?.viewerAlpha && typeof flags.viewerAlpha === "object");
  if (
    !hasViewerAlpha
    && !flags?.isFigmentMarker
    && !flags?.figmentMarkerId
    && !getPrivateFigmentMarkerId(placeable)
    && !runtime.marker
  ) {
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
    ?? getPrivateFigmentMarkerId(doc)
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
 * Checks whether a Token/Tile placeable or document carries figment marker flags.
 *
 * @param {any} placeableOrDoc
 * @returns {boolean}
 */
function isFigmentPlaceable(placeableOrDoc) {
  if (getPrivateFigmentMarkerId(placeableOrDoc)) return true;
  const doc = placeableOrDoc?.document ?? placeableOrDoc;
  const flags = doc?.flags?.["pf1-next"];
  return Boolean(flags?.isFigmentMarker || flags?.figmentMarkerId);
}

/**
 * Verifies strict GM or owning-caster authorization for Tier-C creative magic triggers.
 * Never trusts caller-supplied `ownerUserIds` or spoofed `casterId`.
 *
 * @param {string} casterId
 * @param {Record<string, any>} [options]
 * @param {Record<string, any>} [runtime]
 * @returns {{ ok: boolean, isGm: boolean, reason: string | null }}
 */
function checkCreativeMagicAuthorization(casterId, options = {}, runtime = {}) {
  const gameRef = runtime.game ?? globalThis.game;
  const user = gameRef?.user ?? null;
  if (!user) return { ok: false, isGm: false, reason: "unauthorized" };
  if (user.isGM === true) return { ok: true, isGm: true, reason: null };

  const targetCasterId = String(casterId ?? "").trim();
  if (!targetCasterId) return { ok: false, isGm: false, reason: "forbidden" };

  const actor = options.actor ?? runtime.actor ?? null;
  if (actor && String(actor.id ?? "") === targetCasterId && actor.isOwner === true) {
    return { ok: true, isGm: false, reason: null };
  }

  const resolvedActor = gameRef?.actors?.get?.(targetCasterId);
  if (resolvedActor?.isOwner === true) {
    return { ok: true, isGm: false, reason: null };
  }

  return { ok: false, isGm: false, reason: "forbidden" };
}

/**
 * Attaches a **strictly GM-only** Token/Tile/Canvas HUD launcher hook invoking
 * `openDisbeliefTrackerForMarker` for placed figment markers.
 * Completely invisible and blocked for non-GM players (zero hooks registered, zero DOM added).
 * Safe to call during Foundry `init` before `game.user` exists (defers attachment to `ready`).
 *
 * @param {import("../../combat-next/figment-manager.ts").FigmentManagerState | (() => import("../../combat-next/figment-manager.ts").FigmentManagerState)} managerStateOrGetter
 * @param {Record<string, any>} [runtime]
 * @returns {{ attached: boolean, deferred?: boolean, reason: string | null, invokeForPlaceable: (placeableOrDoc: any, extraRuntime?: Record<string, any>) => Promise<{ opened: boolean, reason: string | null, app: any }>, dispose: () => void }}
 */
export function attachDisbeliefTrackerLauncher(managerStateOrGetter, runtime = {}) {
  const getGame = () => runtime.game ?? globalThis.game;
  const noop = () => {};
  const deny = async () => ({ opened: false, reason: "gm-only", app: null });

  const initialUser = getGame()?.user;
  if (initialUser && !initialUser.isGM) {
    return {
      attached: false,
      deferred: false,
      reason: "gm-only",
      invokeForPlaceable: deny,
      dispose: noop,
    };
  }

  const hooksRef = runtime.Hooks ?? globalThis.Hooks;
  const abortController = new AbortController();
  const hookRecords = [];
  let hudAttached = false;
  let disposed = false;

  const resolveState = () => (typeof managerStateOrGetter === "function"
    ? managerStateOrGetter()
    : managerStateOrGetter);

  const invokeForPlaceable = async (placeableOrDoc, extraRuntime = {}) => {
    const liveRuntime = { ...runtime, ...extraRuntime };
    const liveGame = liveRuntime.game ?? globalThis.game;
    if (!liveGame?.user?.isGM) {
      return { opened: false, reason: "gm-only", app: null };
    }
    return openDisbeliefTrackerForMarker(placeableOrDoc, resolveState(), liveRuntime);
  };

  const injectHudButton = (hud, html) => {
    if (disposed || !getGame()?.user?.isGM) return;
    const placeable = hud?.object ?? hud?.document ?? null;
    if (!isFigmentPlaceable(placeable)) return;

    const root = html?.querySelector ? html : (html?.[0] ?? null);
    if (!root || typeof root.querySelector !== "function") return;
    if (root.querySelector('[data-action="openDisbeliefTracker"]')) return;

    const docRef = runtime.document ?? globalThis.document;
    if (!docRef?.createElement) return;

    const col = root.querySelector(".col.right") ?? root.querySelector(".col.middle") ?? root;
    const btn = docRef.createElement("button");
    btn.type = "button";
    btn.className = "control-icon";
    btn.dataset.action = "openDisbeliefTracker";
    btn.title = "Disbelief Tracker (GM)";
    btn.setAttribute?.("aria-label", "Disbelief Tracker (GM)");
    const icon = docRef.createElement("i");
    icon.className = "fa-solid fa-eye";
    btn.append(icon);
    btn.addEventListener?.("click", (ev) => {
      ev?.preventDefault?.();
      ev?.stopPropagation?.();
      void invokeForPlaceable(placeable);
    }, { signal: abortController.signal });
    col.append?.(btn);
  };

  const onHook = (event, fn) => {
    if (typeof hooksRef?.on !== "function") return;
    const id = hooksRef.on(event, fn);
    hookRecords.push([event, id ?? fn]);
  };

  const attachHudHooks = () => {
    if (disposed || hudAttached) return;
    if (!getGame()?.user?.isGM) return;
    hudAttached = true;
    onHook("renderTileHUD", injectHudButton);
    onHook("renderTokenHUD", injectHudButton);
  };

  let deferred = false;
  if (initialUser?.isGM) {
    attachHudHooks();
  }
  else {
    deferred = true;
    const onReady = () => {
      if (disposed) return;
      if (getGame()?.user?.isGM) attachHudHooks();
    };
    if (typeof hooksRef?.once === "function") {
      const id = hooksRef.once("ready", onReady);
      hookRecords.push(["ready", id ?? onReady]);
    }
    else {
      onHook("ready", onReady);
    }
  }

  const dispose = () => {
    disposed = true;
    abortController.abort();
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
    attached: true,
    deferred,
    reason: null,
    invokeForPlaceable,
    dispose,
  };
}

/**
 * Pure-validated trigger helper for dismissing a `Fleeting Spell` illusion marker as a swift action.
 * Enforces owner/GM authorization, active marker state, and `canSwiftDismiss === true`.
 *
 * @param {import("../../combat-next/figment-manager.ts").FigmentManagerState} state
 * @param {string} markerId
 * @param {Record<string, any>} [options]
 * @param {Record<string, any>} [runtime]
 * @returns {object}
 */
export function dismissFleetingSpell(state, markerId, options = {}, runtime = {}) {
  const id = String(markerId ?? "").trim();
  const marker = id ? state?.markers?.[id] : null;
  if (!marker) {
    return {
      ok: false,
      reason: "marker-not-found",
      state,
      marker: null,
      actionCostUsed: "none",
      lingerTriggered: false,
      lingerRemainingRounds: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: `Figment marker "${id}" not found.`,
    };
  }

  const auth = checkCreativeMagicAuthorization(marker.casterId, options, runtime);
  if (!auth.ok) {
    return {
      ok: false,
      reason: auth.reason,
      state,
      marker,
      actionCostUsed: "none",
      lingerTriggered: false,
      lingerRemainingRounds: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: "Not authorized to dismiss this figment marker.",
    };
  }

  if (marker.status !== "active" && marker.status !== "lingering") {
    return {
      ok: false,
      reason: "marker-inactive",
      state,
      marker,
      actionCostUsed: "none",
      lingerTriggered: false,
      lingerRemainingRounds: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: `Figment marker "${id}" is already ${marker.status}.`,
    };
  }

  if (!marker.canSwiftDismiss) {
    return {
      ok: false,
      reason: "requires-fleeting-spell",
      state,
      marker,
      actionCostUsed: "none",
      lingerTriggered: false,
      lingerRemainingRounds: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: "Swift dismiss requires Fleeting Spell metamagic.",
    };
  }

  const result = dismissFigmentMarker(state, id, { swift: true });
  return {
    ...result,
    reason: result.ok ? null : (result.error ?? "rejected"),
  };
}

/**
 * Pure-validated trigger helper for `Shadow Gambit` snap attacks against an active figment.
 * Enforces owner/GM auth, valid energy type, target presence, and figment eligibility.
 *
 * @param {import("../../combat-next/figment-manager.ts").FigmentManagerState} state
 * @param {import("../../combat-next/figment-manager.ts").ShadowGambitInput & { actor?: any, ownerUserIds?: string[] }} input
 * @param {Record<string, any>} [runtime]
 * @returns {object}
 */
export function resolveShadowGambitTrigger(state, input, runtime = {}) {
  const markerId = String(input?.markerId ?? "").trim();
  const marker = markerId ? state?.markers?.[markerId] : null;
  if (!marker) {
    return {
      ok: false,
      reason: "marker-not-found",
      state,
      marker: null,
      figmentConsumed: false,
      finalHpDamage: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: `Figment marker "${markerId}" not found.`,
    };
  }

  if (!input?.caster?.id) {
    return {
      ok: false,
      reason: "invalid-caster",
      state,
      marker,
      figmentConsumed: false,
      finalHpDamage: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: "Valid caster profile is required.",
    };
  }

  const auth = checkCreativeMagicAuthorization(marker.casterId, input, runtime);
  if (!auth.ok) {
    return {
      ok: false,
      reason: auth.reason,
      state,
      marker,
      figmentConsumed: false,
      finalHpDamage: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: "Not authorized to trigger Shadow Gambit on this figment.",
    };
  }

  if (String(input.caster.id) !== String(marker.casterId)) {
    return {
      ok: false,
      reason: "caster-mismatch",
      state,
      marker,
      figmentConsumed: false,
      finalHpDamage: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: "Shadow Gambit caster must match the figment owner.",
    };
  }

  const chosenDamageType = input.damageType ?? input.energyType;
  if (!SHADOW_GAMBIT_DAMAGE_TYPES.includes(chosenDamageType)) {
    return {
      ok: false,
      reason: "invalid-energy-type",
      state,
      marker,
      figmentConsumed: false,
      finalHpDamage: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: `Invalid damage type "${String(chosenDamageType ?? "")}".`,
    };
  }

  if (!input?.target?.id) {
    return {
      ok: false,
      reason: "invalid-target",
      state,
      marker,
      figmentConsumed: false,
      finalHpDamage: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: "Valid target is required.",
    };
  }

  const eligibility = canUseShadowGambit(input.caster, marker, {
    targetVisible: input.target.visible,
    targetAdjacentOrWithin: input.target.adjacentOrWithinFigment,
    targetDistanceToFigmentFt: input.target.distanceToFigmentFt,
  });
  if (!eligibility.eligible) {
    return {
      ok: false,
      reason: "ineligible",
      state,
      marker,
      figmentConsumed: false,
      finalHpDamage: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: eligibility.reason ?? "Shadow Gambit is not eligible for this marker.",
    };
  }

  const result = resolveShadowGambit(state, input);
  return {
    ...result,
    reason: result.ok ? null : (result.error ?? "rejected"),
  };
}

/**
 * Pure-validated helper that computes `Conceal Spell` / `Cunning Caster` state and returns
 * a viewer-redacted chat payload. Viewer role is derived strictly from `runtime.game.user.isGM`
 * (never trusted from caller input) so non-GM players never receive secret Bluff/Sleight rolls
 * or NPC observer checks.
 *
 * @param {import("../../combat-next/figment-manager.ts").ConcealSpellInput & { actor?: any, ownerUserIds?: string[] }} input
 * @param {Record<string, any>} [runtime]
 * @returns {object}
 */
export function buildConcealSpellState(input, runtime = {}) {
  const spellName = String(input?.spellName ?? "").trim();
  const spellLevel = Number(input?.spellLevel);
  const casterId = String(input?.caster?.id ?? "").trim();
  if (!spellName || !Number.isFinite(spellLevel) || spellLevel < 0 || !casterId) {
    return {
      ok: false,
      reason: "invalid-input",
      viewer: "player",
      cardPayload: null,
      resolution: null,
      originalBookVerified: false,
    };
  }

  const auth = checkCreativeMagicAuthorization(casterId, input, runtime);
  if (!auth.ok) {
    return {
      ok: false,
      reason: auth.reason,
      viewer: "player",
      cardPayload: null,
      resolution: null,
      originalBookVerified: false,
    };
  }

  const resolution = resolveConcealSpellCheck(input);
  const viewer = auth.isGm ? "gm" : "player";
  const cardPayload = buildConcealSpellCardPayload(resolution, { viewer });

  return {
    ok: true,
    reason: null,
    viewer,
    cardPayload,
    resolution: auth.isGm ? resolution : null,
    originalBookVerified: false,
  };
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
