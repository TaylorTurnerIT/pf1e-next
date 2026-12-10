/**
 * PF1e-Next Single-Tab Web-Lock GM Writer, Session Identity & Handover Gate (Layer 0c).
 *
 * Enforces Master Spec v2.5 §7 L7.1 & Wave 3A:
 * - Stable per-browser-profile `authoringGmSessionId` stored locally in `window.localStorage`.
 * - Exclusive Web Lock (`navigator.locks.request("pf1-next:gm-writer:${worldId}", { mode: "exclusive", ifAvailable: true })`)
 *   paired with `pf1-next:gm-writer-lease:${worldId}` and `BroadcastChannel` heartbeat/status.
 * - Fails closed when Web Locks are unavailable or another GM tab holds the exclusive lock,
 *   and toggles `setAuthoritativeSpatialWriterReady(...)` accordingly.
 * - Enforces manual-only legacy cards (missing `authoringGmSessionId`) and fail-closed
 *   cross-session handover stop rule BEFORE any automatic card write.
 *
 * Strict DAG Layer 0c: imports ONLY from `combat-next/aura-manager.ts` (zero imports from L1/L2/L3).
 * Provenance: original_book_verified: false.
 */

import { setAuthoritativeSpatialWriterReady } from "../combat-next/aura-manager";

export interface GmWriterRuntimeLike {
  readonly game?: {
    readonly world?: { readonly id?: string };
    readonly user?: { readonly id?: string; readonly isGM?: boolean; readonly isActiveGM?: boolean };
    readonly users?: {
      readonly activeGM?: { readonly id?: string; readonly isSelf?: boolean } | null;
      readonly [Symbol.iterator]?: () => Iterator<{ readonly id?: string; readonly isGM?: boolean; readonly active?: boolean }>;
    };
  };
  readonly navigator?: {
    readonly locks?: {
      readonly request?: (
        name: string,
        options: { mode?: "exclusive" | "shared"; ifAvailable?: boolean },
        callback: (lock: unknown | null) => Promise<unknown>,
      ) => Promise<unknown>;
    };
  };
  readonly localStorage?: {
    readonly getItem?: (key: string) => string | null;
    readonly setItem?: (key: string, value: string) => void;
    readonly removeItem?: (key: string) => void;
  };
  readonly BroadcastChannel?: new (name: string) => {
    postMessage?: (msg: unknown) => void;
    close?: () => void;
    onmessage?: ((ev: { data: unknown }) => void) | null;
  };
  /** When true, require explicit `isActiveGM === true` instead of falling back to `isGM`. */
  readonly requireExplicitActiveGM?: boolean;
  /** Force Web-Lock requirement check even in headless Node tests. */
  readonly requireWebLocks?: boolean;
}

export interface GmWriterLeaseResult {
  readonly acquired: boolean;
  readonly worldId: string;
  readonly sessionId: string;
  readonly reason: "ok" | "not-active-gm" | "web-locks-unavailable" | "held-by-another-tab";
  readonly message: string | null;
}

export interface CardAutomationEligibility {
  readonly allowed: boolean;
  readonly mode: "authoritative" | "manual-only" | "paused-handover";
  readonly reason: string | null;
}

const SESSION_STORAGE_KEY = "pf1-next:gm-session-id";

let inMemoryFallbackSessionId: string | null = null;
let activeLeaseState: {
  worldId: string;
  sessionId: string;
  releaseLock: (() => void) | null;
  channel: { postMessage?: (msg: unknown) => void; close?: () => void } | null;
  heartbeatTimer: ReturnType<typeof setInterval> | null;
} | null = null;
let pendingAcquire: {
  worldId: string;
  sessionId: string;
  promise: Promise<GmWriterLeaseResult>;
} | null = null;

function generateSessionId(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof cryptoObj?.randomUUID === "function") {
    return `gm-${cryptoObj.randomUUID()}`;
  }
  return `gm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function resolveLocalStorage(runtime?: GmWriterRuntimeLike): GmWriterRuntimeLike["localStorage"] | null {
  if (runtime?.localStorage) return runtime.localStorage;
  const g = globalThis as { window?: { localStorage?: GmWriterRuntimeLike["localStorage"] }; localStorage?: GmWriterRuntimeLike["localStorage"] };
  return g.window?.localStorage ?? g.localStorage ?? null;
}

function resolveNavigatorLocks(runtime?: GmWriterRuntimeLike): NonNullable<GmWriterRuntimeLike["navigator"]>["locks"] | null {
  if (runtime?.navigator && "locks" in runtime.navigator) {
    return runtime.navigator.locks ?? null;
  }
  const g = globalThis as { navigator?: GmWriterRuntimeLike["navigator"] };
  return g.navigator?.locks ?? null;
}

/**
 * Returns the persistent per-browser-profile GM session ID (`window.localStorage`).
 */
export function getLocalGmSessionId(runtime?: GmWriterRuntimeLike): string {
  const storage = resolveLocalStorage(runtime);
  if (storage && typeof storage.getItem === "function") {
    try {
      const existing = storage.getItem(SESSION_STORAGE_KEY);
      if (typeof existing === "string" && existing.trim().length > 0) {
        return existing.trim();
      }
      const created = generateSessionId();
      storage.setItem?.(SESSION_STORAGE_KEY, created);
      return created;
    } catch {
      // Fall through to in-memory session ID
    }
  }
  if (!inMemoryFallbackSessionId) {
    inMemoryFallbackSessionId = generateSessionId();
  }
  return inMemoryFallbackSessionId;
}

export function setLocalGmSessionIdForTests(sessionId: string | null): void {
  inMemoryFallbackSessionId = sessionId;
}

export function isActiveGmRuntime(runtime?: GmWriterRuntimeLike): boolean {
  const user = runtime?.game?.user;
  if (!user) return false;
  if (typeof user.isActiveGM === "boolean") return user.isActiveGM;
  return Boolean(user.isGM && !runtime?.requireExplicitActiveGM);
}

/**
 * Returns true if at least one active GM is connected to the world (`game.users.activeGM`
 * or an active GM user). Used as a pre-flight check before emitting player socket requests.
 */
export function hasActiveGM(runtime?: GmWriterRuntimeLike): boolean {
  const users = runtime?.game?.users;
  if (users) {
    if ("activeGM" in users) {
      if (users.activeGM) return true;
      // Explicit null `activeGM` means zero active GMs connected!
      if (users.activeGM === null) return false;
    }
    if (typeof users[Symbol.iterator] === "function") {
      for (const u of users as Iterable<{ isGM?: boolean; active?: boolean }>) {
        if (u?.isGM && u?.active !== false) return true;
      }
      return false;
    }
  }
  return Boolean(runtime?.game?.user?.isActiveGM ?? runtime?.game?.user?.isGM);
}

/**
 * Acquires the single-tab exclusive Web Lock (`pf1-next:gm-writer:${worldId}`) for an active GM tab.
 * Sets `setAuthoritativeSpatialWriterReady(true)` ONLY when acquired, failing closed when Web Locks
 * are unavailable or held by another tab.
 */
export async function acquireGmWriterLease(
  runtime: GmWriterRuntimeLike = {},
): Promise<GmWriterLeaseResult> {
  const worldId = String(runtime.game?.world?.id ?? "default-world");
  const sessionId = getLocalGmSessionId(runtime);

  if (!isActiveGmRuntime(runtime)) {
    releaseGmWriterLease(runtime);
    return Object.freeze({
      acquired: false,
      worldId,
      sessionId,
      reason: "not-active-gm",
      message: "Current user is not the active GM; authoritative automation disabled.",
    });
  }

  if (activeLeaseState && activeLeaseState.worldId === worldId && activeLeaseState.sessionId === sessionId) {
    setAuthoritativeSpatialWriterReady(true);
    return Object.freeze({
      acquired: true,
      worldId,
      sessionId,
      reason: "ok",
      message: null,
    });
  }

  if (pendingAcquire && pendingAcquire.worldId === worldId && pendingAcquire.sessionId === sessionId) {
    return pendingAcquire.promise;
  }

  const runAcquire = async (): Promise<GmWriterLeaseResult> => {
    releaseGmWriterLease(runtime);

    const lockName = `pf1-next:gm-writer:${worldId}`;
    const leaseKey = `pf1-next:gm-writer-lease:${worldId}`;
    const channelName = `pf1-next:gm-writer-channel:${worldId}`;
    const locks = resolveNavigatorLocks(runtime);
    const inBrowser = typeof (globalThis as { window?: unknown }).window !== "undefined";
    const storage = resolveLocalStorage(runtime);

    const publishLeaseMetadata = (): { postMessage?: (msg: unknown) => void; close?: () => void } | null => {
      const payload = JSON.stringify({ worldId, sessionId, updatedAt: Date.now() });
      try {
        storage?.setItem?.(leaseKey, payload);
      } catch {
        // Non-fatal
      }
      const ChannelCtor = runtime.BroadcastChannel
        ?? (globalThis as { BroadcastChannel?: GmWriterRuntimeLike["BroadcastChannel"] }).BroadcastChannel;
      if (typeof ChannelCtor === "function") {
        try {
          const ch = new ChannelCtor(channelName);
          ch.postMessage?.({ type: "gm-writer-lease", worldId, sessionId, active: true });
          return ch;
        } catch {
          return null;
        }
      }
      return null;
    };

    if (!locks || typeof locks.request !== "function") {
      if (runtime.requireWebLocks || inBrowser) {
        setAuthoritativeSpatialWriterReady(false);
        return Object.freeze({
          acquired: false,
          worldId,
          sessionId,
          reason: "web-locks-unavailable",
          message: "Exclusive Web Locks API is unavailable; automatic GM writes are disabled to prevent duplicate multi-tab mutations.",
        });
      }
      const ch = publishLeaseMetadata();
      activeLeaseState = {
        worldId,
        sessionId,
        releaseLock: null,
        channel: ch,
        heartbeatTimer: null,
      };
      setAuthoritativeSpatialWriterReady(true);
      return Object.freeze({
        acquired: true,
        worldId,
        sessionId,
        reason: "ok",
        message: null,
      });
    }

    let acquired = false;
    let releaseLockFn: (() => void) | null = null;
    const resolved = new Promise<void>((resolveDecision) => {
      void locks.request!(
        lockName,
        { mode: "exclusive", ifAvailable: true },
        async (lock) => {
          if (!lock) {
            acquired = false;
            resolveDecision();
            return;
          }
          acquired = true;
          const holdPromise = new Promise<void>((resolveRelease) => {
            releaseLockFn = resolveRelease;
          });
          resolveDecision();
          await holdPromise;
        },
      ).catch(() => {
        acquired = false;
        resolveDecision();
      });
    });

    await resolved;

    if (!isActiveGmRuntime(runtime)) {
      if (acquired) {
        (releaseLockFn as (() => void) | null)?.();
      }
      setAuthoritativeSpatialWriterReady(false);
      return Object.freeze({
        acquired: false,
        worldId,
        sessionId,
        reason: "not-active-gm",
        message: "Current user is no longer the active GM; authoritative automation disabled.",
      });
    }

    if (!acquired) {
      setAuthoritativeSpatialWriterReady(false);
      return Object.freeze({
        acquired: false,
        worldId,
        sessionId,
        reason: "held-by-another-tab",
        message: "Another GM browser tab already holds the exclusive writer lock; automatic writes are paused on this tab.",
      });
    }

    const ch = publishLeaseMetadata();
    const heartbeatTimer = typeof setInterval === "function"
      ? setInterval(() => {
          try {
            storage?.setItem?.(leaseKey, JSON.stringify({ worldId, sessionId, updatedAt: Date.now() }));
            ch?.postMessage?.({ type: "gm-writer-heartbeat", worldId, sessionId, updatedAt: Date.now() });
          } catch {
            // Non-fatal
          }
        }, 15_000)
      : null;
    if (heartbeatTimer && typeof (heartbeatTimer as { unref?: () => void }).unref === "function") {
      (heartbeatTimer as { unref: () => void }).unref();
    }

    activeLeaseState = {
      worldId,
      sessionId,
      releaseLock: releaseLockFn,
      channel: ch,
      heartbeatTimer,
    };
    setAuthoritativeSpatialWriterReady(true);

    return Object.freeze({
      acquired: true,
      worldId,
      sessionId,
      reason: "ok",
      message: null,
    });
  };

  const promise = runAcquire().finally(() => {
    if (pendingAcquire?.promise === promise) {
      pendingAcquire = null;
    }
  });
  pendingAcquire = { worldId, sessionId, promise };
  return promise;
}

export function releaseGmWriterLease(runtime?: GmWriterRuntimeLike): void {
  if (!activeLeaseState) {
    setAuthoritativeSpatialWriterReady(false);
    return;
  }
  const prev = activeLeaseState;
  activeLeaseState = null;
  setAuthoritativeSpatialWriterReady(false);
  if (prev.heartbeatTimer) clearInterval(prev.heartbeatTimer);
  try {
    prev.channel?.postMessage?.({ type: "gm-writer-release", worldId: prev.worldId, sessionId: prev.sessionId });
    prev.channel?.close?.();
  } catch {
    // Non-fatal
  }
  try {
    const storage = resolveLocalStorage(runtime);
    storage?.removeItem?.(`pf1-next:gm-writer-lease:${prev.worldId}`);
  } catch {
    // Non-fatal
  }
  prev.releaseLock?.();
}

export function isGmWriterLeaseActive(worldId?: string): boolean {
  if (!activeLeaseState) return false;
  if (worldId && activeLeaseState.worldId !== worldId) return false;
  return true;
}

/**
 * Executes an authoritative GM mutation only while holding the exclusive single-tab GM writer
 * lease AND after rechecking `isActiveGmRuntime(runtime)` immediately before dispatch.
 */
export async function withExclusiveGmWriter<T>(
  runtime: GmWriterRuntimeLike,
  task: () => Promise<T>,
): Promise<{ readonly executed: true; readonly result: T } | { readonly executed: false; readonly reason: string }> {
  const lease = await acquireGmWriterLease(runtime);
  if (!lease.acquired) {
    return { executed: false, reason: lease.message ?? lease.reason };
  }
  if (!isActiveGmRuntime(runtime)) {
    releaseGmWriterLease(runtime);
    return { executed: false, reason: "Lost active GM status before dispatch." };
  }
  const result = await task();
  return { executed: true, result };
}

/**
 * Wave 3A Zero-Bit-Leak Session Handover & Manual-Only Legacy Card Stop Rule (Master Spec v2.5 L7.1):
 * - Every card without `authoringGmSessionId` (legacy card without capture provenance) is strictly
 *   `"manual-only"` — NEVER classified as public-only.
 * - Every session-bound card whose `authoringGmSessionId !== localGmSessionId` OR whose local
 *   private snapshot is missing on a GM client stops fail-closed (`"paused-handover"`).
 */
export function evaluateCardAutomationEligibility(params: {
  readonly messageFlags?: Record<string, unknown> | null;
  readonly hasLocalSnapshot: boolean;
  readonly runtime?: GmWriterRuntimeLike;
}): CardAutomationEligibility {
  const flags = params.messageFlags ?? {};
  if (flags.captureUnavailable === true) {
    return Object.freeze({
      allowed: false,
      mode: "manual-only",
      reason: "Pre-publication AoE capture was unavailable or mismatched; automatic apply is blocked (use manual HP controls).",
    });
  }
  const rawSession = flags.authoringGmSessionId;
  const authoringGmSessionId = typeof rawSession === "string" && rawSession.trim().length > 0
    ? rawSession.trim()
    : null;

  if (!authoringGmSessionId) {
    return Object.freeze({
      allowed: false,
      mode: "manual-only",
      reason: "This legacy card has no capture provenance; automatic apply is disabled (use manual HP controls).",
    });
  }

  const localSessionId = getLocalGmSessionId(params.runtime);
  if (authoringGmSessionId !== localSessionId || !params.hasLocalSnapshot) {
    return Object.freeze({
      allowed: false,
      mode: "paused-handover",
      reason: "This card was captured on another GM browser session; auto-apply is paused to prevent missing hidden targets or duplicate damage.",
    });
  }

  return Object.freeze({
    allowed: true,
    mode: "authoritative",
    reason: null,
  });
}

export function clearGmWriterStateForTests(): void {
  releaseGmWriterLease();
  pendingAcquire = null;
  inMemoryFallbackSessionId = null;
}
