/**
 * PF1e-Next Authorized GM Socket Relay & Per-Combat Serialization for Ready & Delay Turn-Park Actions.
 *
 * When a non-GM player triggers Ready or acts from Delay and the placement requires updating
 * an unowned neighbor combatant (tied or 1-ULP adjacent initiative), Foundry v14 rejects direct
 * client writes on unowned embedded Combatants. This helper routes the request to the active GM
 * with strict server-side ownership, liveness, and per-combat serialization checks, and fails
 * closed cleanly when no active GM is connected.
 *
 * Provenance: original_book_verified: false.
 */

import { hasActiveGM, isActiveGmRuntime, type GmWriterRuntimeLike } from "./gm-writer";
import type { DelayActionResult } from "./apps/combat-tracker-state";

export const COMBAT_TURN_PARK_EVENT_TYPE = "pf1NextCombatTurnParkAction" as const;
export const COMBAT_TURN_PARK_REPLY_TYPE = "pf1NextCombatTurnParkReply" as const;

export interface CombatTurnParkExecutionOptions {
  readonly _lockHeld?: boolean;
  readonly expectedRound?: number;
  readonly expectedActiveCombatantId?: string | null;
}

interface AsyncLocalStorageLike<T> {
  getStore(): T | undefined;
  run<R>(store: T, callback: () => R): R;
}

function createTurnParkLocksAls(): AsyncLocalStorageLike<ReadonlySet<string>> | null {
  try {
    const proc = (globalThis as {
      process?: { getBuiltinModule?: (id: string) => { AsyncLocalStorage?: new <T>() => AsyncLocalStorageLike<T> } };
    }).process;
    const AsyncLocalStorageCtor = proc?.getBuiltinModule?.("node:async_hooks")?.AsyncLocalStorage;
    return typeof AsyncLocalStorageCtor === "function" ? new AsyncLocalStorageCtor<ReadonlySet<string>>() : null;
  } catch {
    return null;
  }
}

const COMBAT_TURN_PARK_LOCKS = new Map<string, Promise<void>>();
const TURN_PARK_HELD_ALS = createTurnParkLocksAls();
const TURN_PARK_BROWSER_FLOW_HELD = new Map<number, ReadonlySet<string>>();
const TURN_PARK_FLOW_FRAME_RE = /__pf1TurnParkLockFlow_(\d+)\b/g;
let turnParkFlowSeq = 0;

function getCurrentHeldTurnParkLocks(): ReadonlySet<string> {
  const fromAls = TURN_PARK_HELD_ALS?.getStore();
  if (fromAls) return fromAls;
  if (TURN_PARK_BROWSER_FLOW_HELD.size === 0) return new Set<string>();
  const stack = new Error().stack;
  if (!stack) return new Set<string>();
  const merged = new Set<string>();
  TURN_PARK_FLOW_FRAME_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TURN_PARK_FLOW_FRAME_RE.exec(stack)) !== null) {
    const flowSet = TURN_PARK_BROWSER_FLOW_HELD.get(Number(match[1]));
    if (!flowSet) continue;
    for (const k of flowSet) merged.add(k);
  }
  return merged;
}

/**
 * Serialize Ready/Delay turn-park operations per lock key (for example `exec:<combatId>` or
 * `relay:<combatId>`) so rapid double-clicks or concurrent multi-client requests cannot observe
 * the same un-cleared `turnPark` marker or interleave initiative/turn mutations.
 *
 * Re-entrant for the same async flow when already holding `lockKey` (so `_confirmDeferredRoundWrap`
 * can run cleanly inside `exec:<combatId>` without deadlocking).
 */
export async function withCombatTurnParkLock<T>(
  lockKey: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = lockKey || "combat-default";
  const currentHeld = getCurrentHeldTurnParkLocks();
  if (currentHeld.has(key)) {
    return await fn();
  }

  const prev = COMBAT_TURN_PARK_LOCKS.get(key) ?? Promise.resolve();
  let releaseCurrent!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const tail = prev.then(() => current, () => current);
  COMBAT_TURN_PARK_LOCKS.set(key, tail);
  await prev;
  const nextHeld = new Set<string>(currentHeld);
  nextHeld.add(key);
  try {
    if (TURN_PARK_HELD_ALS) {
      return await TURN_PARK_HELD_ALS.run(nextHeld, fn);
    }
    turnParkFlowSeq += 1;
    const flowId = turnParkFlowSeq;
    const markerName = `__pf1TurnParkLockFlow_${flowId}`;
    TURN_PARK_BROWSER_FLOW_HELD.set(flowId, nextHeld);
    const runner = {
      async [markerName](): Promise<T> {
        return await fn();
      },
    };
    try {
      return await runner[markerName]!();
    } finally {
      TURN_PARK_BROWSER_FLOW_HELD.delete(flowId);
    }
  } finally {
    releaseCurrent();
    if (COMBAT_TURN_PARK_LOCKS.get(key) === tail) {
      COMBAT_TURN_PARK_LOCKS.delete(key);
    }
  }
}

export interface CombatTurnParkSocketRuntime extends GmWriterRuntimeLike {
  readonly systemId?: string;
  readonly game?: GmWriterRuntimeLike["game"] & {
    readonly system?: { readonly id?: string };
    readonly socket?: {
      readonly emit?: (
        channel: string,
        data: unknown,
        options?: { readonly recipients?: readonly string[] },
        ack?: () => void,
      ) => void;
    };
    readonly users?: {
      readonly activeGM?: { readonly id?: string; readonly isSelf?: boolean } | null;
      readonly get?: (id: string) => { readonly id?: string; readonly isGM?: boolean; readonly active?: boolean } | undefined;
      readonly [Symbol.iterator]?: () => Iterator<{ readonly id?: string; readonly isGM?: boolean; readonly active?: boolean }>;
    };
    readonly combats?: {
      readonly get?: (id: string) => {
        readonly id?: string;
        readonly started?: boolean;
        readonly round?: number;
        readonly combatant?: { readonly id?: string } | null;
        readonly combatants?: {
          readonly get?: (cid: string) => {
            readonly id?: string;
            readonly flags?: Record<string, Record<string, unknown> | undefined>;
            readonly getFlag?: (scope: string, key: string) => unknown;
            readonly testUserPermission?: (user: unknown, level: string) => boolean;
            readonly actor?: { readonly testUserPermission?: (user: unknown, level: string) => boolean } | null;
          } | undefined;
        };
        readonly actFromDelay?: (
          combatantId: string,
          placement?: "before" | "after",
          options?: CombatTurnParkExecutionOptions,
        ) => Promise<DelayActionResult | null>;
        readonly triggerReady?: (
          combatantId: string,
          options?: CombatTurnParkExecutionOptions,
        ) => Promise<DelayActionResult | null>;
        readonly nextTurn?: (
          options?: CombatTurnParkExecutionOptions,
        ) => Promise<unknown>;
        readonly _confirmDeferredRoundWrap?: (
          wrapCheck: { readonly expectedRound: number; readonly expectedTurn: number | null; readonly expectedActiveId: string | null },
        ) => Promise<unknown>;
      } | undefined;
    };
  };
}

export interface CombatTurnParkDelegationResult {
  readonly delegated: boolean;
  readonly ok: boolean;
  readonly plan: DelayActionResult | null;
  readonly reason?: string;
}

interface PendingTurnParkEntry {
  readonly requestId: string;
  readonly expectedGmId: string;
  readonly resolve: (result: CombatTurnParkDelegationResult) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const PENDING_TURN_PARK_REQUESTS = new Map<string, PendingTurnParkEntry>();
let requestCounter = 0;

function resolveActiveGmId(gameObj: CombatTurnParkSocketRuntime["game"]): string | null {
  const users = gameObj?.users;
  if (!users) return null;
  if (users.activeGM?.id) return String(users.activeGM.id);
  if (typeof users[Symbol.iterator] === "function") {
    for (const u of users as Iterable<{ id?: string; isGM?: boolean; active?: boolean }>) {
      if (u?.isGM && u?.active !== false && u?.id) return String(u.id);
    }
  }
  return null;
}

/**
 * True when an active GM client and socket channel are available to serialize turn-park mutations
 * under the GM's single authoritative `exec:<combatId>` lock.
 */
export function hasActiveTurnParkGm(gameObj?: CombatTurnParkSocketRuntime["game"]): boolean {
  const g = gameObj ?? (globalThis as { game?: CombatTurnParkSocketRuntime["game"] }).game;
  if (!g || !hasActiveGM({ game: g })) return false;
  return Boolean(resolveActiveGmId(g) && typeof g.socket?.emit === "function");
}

export function requestGmCombatTurnParkAction(params: {
  readonly action: "actFromDelay" | "triggerReady" | "nextTurn";
  readonly combatId: string;
  readonly combatantId: string;
  readonly placement?: "before" | "after";
  readonly expectedRound?: number;
  readonly expectedActiveCombatantId?: string | null;
  readonly runtime?: CombatTurnParkSocketRuntime;
  readonly timeoutMs?: number;
}): Promise<CombatTurnParkDelegationResult> {
  const gameObj = params.runtime?.game
    ?? (globalThis as { game?: CombatTurnParkSocketRuntime["game"] }).game;
  if (!gameObj || !hasActiveGM({ game: gameObj })) {
    return Promise.resolve({ delegated: false, ok: false, plan: null, reason: "no-active-gm" });
  }
  const activeGmId = resolveActiveGmId(gameObj);
  const socket = gameObj.socket;
  if (!activeGmId || !socket || typeof socket.emit !== "function") {
    return Promise.resolve({ delegated: false, ok: false, plan: null, reason: "socket-unavailable" });
  }

  requestCounter += 1;
  const requestId = `ctp-${Date.now()}-${requestCounter}`;
  const systemId = String(gameObj.system?.id ?? params.runtime?.systemId ?? "pf1-next");
  const channel = `system.${systemId}`;
  const timeoutMs = Math.max(50, Number(params.timeoutMs ?? 4000));

  return new Promise<CombatTurnParkDelegationResult>((resolve) => {
    const timer = setTimeout(() => {
      PENDING_TURN_PARK_REQUESTS.delete(requestId);
      resolve({ delegated: true, ok: false, plan: null, reason: "timeout" });
    }, timeoutMs);
    if (typeof (timer as { unref?: () => void }).unref === "function") {
      (timer as { unref: () => void }).unref();
    }

    PENDING_TURN_PARK_REQUESTS.set(requestId, {
      requestId,
      expectedGmId: activeGmId,
      resolve,
      timer,
    });

    try {
      socket.emit!(
        channel,
        {
          eventType: COMBAT_TURN_PARK_EVENT_TYPE,
          requestId,
          action: params.action,
          combatId: params.combatId,
          combatantId: params.combatantId,
          ...(params.placement ? { placement: params.placement } : {}),
          ...(params.expectedRound !== undefined ? { expectedRound: params.expectedRound } : {}),
          ...(params.expectedActiveCombatantId !== undefined
            ? { expectedActiveCombatantId: params.expectedActiveCombatantId }
            : {}),
        },
        { recipients: [activeGmId] },
        () => {
          // Relay transport ack only; resolve exclusively on authenticated GM reply.
        },
      );
    } catch {
      clearTimeout(timer);
      PENDING_TURN_PARK_REQUESTS.delete(requestId);
      resolve({ delegated: true, ok: false, plan: null, reason: "socket-emit-failed" });
    }
  });
}

export function handleCombatTurnParkReplySocketMessage(payload: unknown, senderId?: string): boolean {
  if (!payload || typeof payload !== "object") return false;
  const msg = payload as Record<string, unknown>;
  if (msg.eventType !== COMBAT_TURN_PARK_REPLY_TYPE) return false;
  const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
  const pending = PENDING_TURN_PARK_REQUESTS.get(requestId);
  if (!pending) return false;
  if (pending.expectedGmId && senderId !== pending.expectedGmId) return false;

  clearTimeout(pending.timer);
  PENDING_TURN_PARK_REQUESTS.delete(requestId);
  pending.resolve({
    delegated: true,
    ok: Boolean(msg.ok),
    plan: (msg.plan && typeof msg.plan === "object" ? (msg.plan as DelayActionResult) : null),
    ...(typeof msg.reason === "string" ? { reason: msg.reason } : {}),
  });
  return true;
}

export async function handleCombatTurnParkSocketMessage(
  payload: unknown,
  senderId: string | undefined,
  runtime: CombatTurnParkSocketRuntime,
): Promise<boolean> {
  if (!payload || typeof payload !== "object") return false;
  const msg = payload as Record<string, unknown>;
  if (msg.eventType !== COMBAT_TURN_PARK_EVENT_TYPE) return false;
  if (!isActiveGmRuntime(runtime)) return false;

  const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
  const action = msg.action === "triggerReady" || msg.action === "actFromDelay" || msg.action === "nextTurn"
    ? msg.action
    : null;
  const combatId = typeof msg.combatId === "string" ? msg.combatId : "";
  const combatantId = typeof msg.combatantId === "string" ? msg.combatantId : "";
  const placement = msg.placement === "before" ? "before" : "after";
  const hasExpectedRound = typeof msg.expectedRound === "number" && Number.isFinite(msg.expectedRound);
  const expectedRound = hasExpectedRound ? Number(msg.expectedRound) : undefined;
  const hasExpectedActive = "expectedActiveCombatantId" in msg;
  const expectedActiveCombatantId = hasExpectedActive
    ? (typeof msg.expectedActiveCombatantId === "string" ? msg.expectedActiveCombatantId : null)
    : undefined;

  const systemId = String(runtime.game?.system?.id ?? runtime.systemId ?? "pf1-next");
  const channel = `system.${systemId}`;
  const sendReply = (ok: boolean, plan: DelayActionResult | null, reason?: string): void => {
    if (!senderId || typeof runtime.game?.socket?.emit !== "function") return;
    runtime.game.socket.emit(
      channel,
      {
        eventType: COMBAT_TURN_PARK_REPLY_TYPE,
        requestId,
        ok,
        plan,
        ...(reason ? { reason } : {}),
      },
      { recipients: [senderId] },
    );
  };

  if (!action || !combatId || !combatantId || !senderId) {
    sendReply(false, null, "invalid-request");
    return true;
  }

  const handled = await withCombatTurnParkLock<boolean>(`exec:${combatId}`, async () => {
    const combat = runtime.game?.combats?.get?.(combatId);
    const combatant = combat?.combatants?.get?.(combatantId);
    const senderUser = runtime.game?.users?.get?.(senderId);
    const authorized = Boolean(
      combat
      && combatant
      && senderUser
      && (
        senderUser.isGM
        || (typeof combatant.testUserPermission === "function" && combatant.testUserPermission(senderUser, "OWNER"))
        || (typeof combatant.actor?.testUserPermission === "function" && combatant.actor.testUserPermission(senderUser, "OWNER"))
      ),
    );
    if (!authorized || !combat || !combatant) {
      sendReply(false, null, "unauthorized");
      return true;
    }

    // Reject stale relayed requests if combat ended, moved rounds, or changed active combatant in flight!
    if (
      combat.started === false
      || (expectedRound !== undefined && Number(combat.round ?? 0) !== expectedRound)
      || (expectedActiveCombatantId !== undefined && (combat.combatant?.id ?? null) !== expectedActiveCombatantId)
    ) {
      sendReply(false, null, "stale-turn");
      return true;
    }

    const execOptions: CombatTurnParkExecutionOptions = {
      _lockHeld: true,
      ...(expectedRound !== undefined ? { expectedRound } : {}),
      ...(expectedActiveCombatantId !== undefined ? { expectedActiveCombatantId } : {}),
    };

    if (action === "nextTurn") {
      if ((combat.combatant?.id ?? null) !== combatantId) {
        sendReply(false, null, "stale-turn");
        return true;
      }
      try {
        const res = await combat.nextTurn?.(execOptions) as
          | { _needsConfirmRoundWrap?: { readonly expectedRound: number; readonly expectedTurn: number | null; readonly expectedActiveId: string | null } }
          | null
          | undefined;
        if (res && typeof res === "object" && res._needsConfirmRoundWrap) {
          const wrapCheck = res._needsConfirmRoundWrap;
          const preWrapRound = Number(combat.round ?? wrapCheck.expectedRound ?? 0);
          const wrapRes = await combat._confirmDeferredRoundWrap?.(wrapCheck);
          if (!wrapRes) {
            sendReply(false, null, "stale-turn");
            return true;
          }
          const resRound = (wrapRes && typeof wrapRes === "object" && "round" in wrapRes)
            ? Number((wrapRes as { round?: unknown }).round)
            : Number(combat.round ?? preWrapRound);
          const currentRound = Number(combat.round ?? preWrapRound);
          const roundAdvanced = (Number.isFinite(resRound) && resRound > preWrapRound)
            || (Number.isFinite(currentRound) && currentRound > preWrapRound);
          if (!roundAdvanced) {
            sendReply(false, null, "round-wrap-cancelled");
            return true;
          }
          sendReply(true, null);
          return true;
        }
        sendReply(Boolean(res), null, res ? undefined : "action-rejected");
      } catch {
        sendReply(false, null, "execution-error");
      }
      return true;
    }

    // Require an active matching Delay/Ready turnPark flag so consumed or absent parks can never replay!
    const parkFlag = (
      typeof combatant.getFlag === "function"
        ? combatant.getFlag("pf1-next", "turnPark")
        : combatant.flags?.["pf1-next"]?.turnPark
    ) as { kind?: string } | null | undefined;
    const requiredParkKind = action === "triggerReady" ? "ready" : "delay";
    if (parkFlag?.kind !== requiredParkKind) {
      sendReply(false, null, "turn-park-consumed");
      return true;
    }

    try {
      const plan = action === "triggerReady"
        ? await combat.triggerReady?.(combatantId, execOptions) ?? null
        : await combat.actFromDelay?.(combatantId, placement, execOptions) ?? null;
      sendReply(Boolean(plan), plan, plan ? undefined : "action-rejected");
    } catch {
      sendReply(false, null, "execution-error");
    }
    return true;
  });

  return handled;
}
