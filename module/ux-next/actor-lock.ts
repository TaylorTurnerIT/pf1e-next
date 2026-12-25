/**
 * Pure-TypeScript PF1e-Next Concurrency & Lock Ordering Primitives (Layer 0b).
 *
 * Extracted from `module/ux-next/foundry-bindings.ts` in Wave 2.5 and hardened in Wave 5.
 * Strict DAG Leaf: zero imports from `L1`, `L2`, or `L3`.
 *
 * Global non-reentrant lock hierarchy (Master Spec v2.5 L8):
 *   `card:<messageId>` -> `actor:<storageKey>` (sorted lexicographically by storageKey)
 * - Independent concurrent async flows QUEUE cleanly without throwing.
 * - Same-flow re-entry or lock-order violations throw immediately (tracked via per-flow
 *   `AsyncLocalStorage` in Node/Vitest, synchronous call stack, and optional `parent: LockContext`
 *   in browser runtimes).
 * - `serializeSpellCardMutation` delegates directly to `withCardLock` (single canonical queue).
 */

interface AsyncLocalStorageLike<T> {
  getStore(): T | undefined;
  run<R>(store: T, callback: () => R): R;
}

export interface LockContext {
  readonly held: ReadonlySet<string>;
}

function createHeldLocksStorage(): AsyncLocalStorageLike<ReadonlySet<string>> | null {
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

const RESOURCE_LOCK_QUEUES = new Map<string, Promise<unknown>>();
const HELD_LOCKS_ALS = createHeldLocksStorage();
const SYNC_HELD_STACK: Array<ReadonlySet<string>> = [];
const BROWSER_FLOW_HELD = new Map<number, ReadonlySet<string>>();
const POST_LOCK_DEFERRED_CALLBACKS: Array<() => void | Promise<void>> = [];
const BROWSER_FLOW_FRAME_RE = /__pf1LockFlow_(\d+)\b/g;
const DEFAULT_BROWSER_LOCK_TIMEOUT_MS = 15_000;
let browserLockTimeoutMs = DEFAULT_BROWSER_LOCK_TIMEOUT_MS;
let browserFlowSeq = 0;
let activeLockHoldCount = 0;

function getBrowserStackHeldLocks(): ReadonlySet<string> | null {
  if (HELD_LOCKS_ALS || BROWSER_FLOW_HELD.size === 0) return null;
  const stack = new Error().stack;
  if (!stack) return null;
  let found: Set<string> | null = null;
  BROWSER_FLOW_FRAME_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BROWSER_FLOW_FRAME_RE.exec(stack)) !== null) {
    const flowId = Number(match[1]);
    const heldSet = BROWSER_FLOW_HELD.get(flowId);
    if (!heldSet) continue;
    found ??= new Set<string>();
    for (const key of heldSet) found.add(key);
  }
  return found;
}

function getCurrentHeldLocks(parent?: LockContext | null): ReadonlySet<string> {
  const fromAls = HELD_LOCKS_ALS?.getStore();
  const fromStack = SYNC_HELD_STACK.length > 0 ? SYNC_HELD_STACK[SYNC_HELD_STACK.length - 1] : undefined;
  const fromBrowserStack = getBrowserStackHeldLocks();
  const fromParent = parent?.held;
  if (!fromAls && !fromStack && !fromBrowserStack && !fromParent) return new Set<string>();
  if (fromAls && !fromStack && !fromBrowserStack && !fromParent) return fromAls;
  if (fromParent && !fromAls && !fromStack && !fromBrowserStack) return fromParent;
  const merged = new Set<string>();
  if (fromAls) for (const k of fromAls) merged.add(k);
  if (fromStack) for (const k of fromStack) merged.add(k);
  if (fromBrowserStack) for (const k of fromBrowserStack) merged.add(k);
  if (fromParent) for (const k of fromParent) merged.add(k);
  return merged;
}

export function serializeSpellCardMutation<T>(
  messageId: string | null,
  task: (ctx: LockContext) => Promise<T>,
  parent?: LockContext | null,
): Promise<T> {
  return withCardLock(messageId, task, parent);
}

export function getActorLockKey(actor: unknown): string {
  if (!actor || typeof actor !== "object") return "actor:unknown";
  const rec = actor as { uuid?: string | null; id?: string | null };
  const raw = (typeof rec.uuid === "string" && rec.uuid.length > 0 ? rec.uuid : null)
    ?? (typeof rec.id === "string" && rec.id.length > 0 ? rec.id : "unknown");
  return `actor:${raw}`;
}

export function getCardLockKey(messageId: string): string {
  return `card:${messageId}`;
}

/**
 * Enqueue a PF1e-Next callback to execute after currently held locks release
 * (used when Foundry native document hooks fire inside awaited mutations).
 */
export function deferAfterLocks(callback: () => void | Promise<void>): void {
  if (activeLockHoldCount === 0) {
    void Promise.resolve().then(callback);
    return;
  }
  POST_LOCK_DEFERRED_CALLBACKS.push(callback);
}

function flushDeferredCallbacksIfIdle(): void {
  if (activeLockHoldCount > 0 || POST_LOCK_DEFERRED_CALLBACKS.length === 0) return;
  const queued = POST_LOCK_DEFERRED_CALLBACKS.splice(0, POST_LOCK_DEFERRED_CALLBACKS.length);
  for (const fn of queued) {
    void Promise.resolve().then(fn);
  }
}

async function waitForQueueSlot(
  prev: Promise<unknown>,
  key: string,
  timeoutMs?: number,
): Promise<void> {
  const effectiveTimeout = timeoutMs ?? (HELD_LOCKS_ALS ? 0 : browserLockTimeoutMs);
  if (!effectiveTimeout || effectiveTimeout <= 0 || !Number.isFinite(effectiveTimeout)) {
    await prev.catch(() => undefined);
    return;
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      prev.catch(() => undefined),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              `Lock acquisition timeout/deadlock on "${key}" after ${effectiveTimeout}ms (pass parent: ctx across await boundaries or use *_Unlocked helper).`,
            ),
          );
        }, effectiveTimeout);
        if (typeof (timer as { unref?: () => void }).unref === "function") {
          (timer as { unref: () => void }).unref();
        }
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function acquireOrderedKeys<T>(
  keys: readonly string[],
  idx: number,
  flowHeld: ReadonlySet<string>,
  task: (ctx: LockContext) => Promise<T>,
  timeoutMs?: number,
): Promise<T> {
  if (idx >= keys.length) {
    return await task(Object.freeze({ held: new Set<string>(flowHeld) }));
  }
  const key = keys[idx]!;
  if (flowHeld.has(key)) {
    throw new Error(`Lock re-entrancy violation on "${key}" (use *_Unlocked helper inside lock).`);
  }

  const existingPrev = RESOURCE_LOCK_QUEUES.get(key);
  let releaseCurrent!: () => void;
  const currentGate = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const tail = existingPrev ? existingPrev.catch(() => undefined).then(() => currentGate) : currentGate;
  RESOURCE_LOCK_QUEUES.set(key, tail);

  if (existingPrev) {
    try {
      await waitForQueueSlot(existingPrev, key, timeoutMs);
    } catch (waitErr) {
      releaseCurrent();
      if (RESOURCE_LOCK_QUEUES.get(key) === tail) {
        RESOURCE_LOCK_QUEUES.delete(key);
      }
      flushDeferredCallbacksIfIdle();
      throw waitErr;
    }
  } else {
    await Promise.resolve();
  }

  const nextHeld = new Set<string>(flowHeld);
  nextHeld.add(key);
  activeLockHoldCount += 1;
  try {
    if (HELD_LOCKS_ALS) {
      return await HELD_LOCKS_ALS.run(nextHeld, () => acquireOrderedKeys(keys, idx + 1, nextHeld, task, timeoutMs));
    }
    browserFlowSeq += 1;
    const flowId = browserFlowSeq;
    const markerName = `__pf1LockFlow_${flowId}`;
    BROWSER_FLOW_HELD.set(flowId, nextHeld);
    const runner = {
      async [markerName](): Promise<T> {
        SYNC_HELD_STACK.push(nextHeld);
        let nextPromise: Promise<T>;
        try {
          nextPromise = acquireOrderedKeys(keys, idx + 1, nextHeld, task, timeoutMs);
        } finally {
          SYNC_HELD_STACK.pop();
        }
        return await nextPromise;
      },
    };
    try {
      return await runner[markerName]!();
    } finally {
      BROWSER_FLOW_HELD.delete(flowId);
    }
  } finally {
    activeLockHoldCount = Math.max(0, activeLockHoldCount - 1);
    releaseCurrent();
    if (RESOURCE_LOCK_QUEUES.get(key) === tail) {
      RESOURCE_LOCK_QUEUES.delete(key);
    }
    flushDeferredCallbacksIfIdle();
  }
}

/**
 * Acquires locks in strict global canonical order for this async flow:
 * 1. Distinct `card:<messageId>` locks FIRST, sorted lexicographically (fails if THIS flow
 *    already holds any `actor:*` lock or any lexicographically later `card:*` lock).
 * 2. Distinct `actor:<storageKey>` locks sorted lexicographically.
 * Independent concurrent flows wait cleanly in FIFO queues without throwing.
 */
export function withOrderedLocks<T>(
  params: {
    readonly cardMessageId?: string | null;
    readonly cardMessageIds?: readonly string[];
    readonly actorKeys?: readonly string[];
    readonly parent?: LockContext | null;
    readonly timeoutMs?: number;
  },
  task: (ctx: LockContext) => Promise<T>,
): Promise<T> {
  const held = getCurrentHeldLocks(params.parent);
  const ordered: string[] = [];

  const uniqueCards = Array.from(
    new Set(
      [
        ...(params.cardMessageId ? [params.cardMessageId] : []),
        ...(params.cardMessageIds ?? []),
      ].filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  )
    .map((id) => (id.startsWith("card:") ? id : getCardLockKey(id)))
    .sort((a, b) => a.localeCompare(b));

  for (const cardKey of uniqueCards) {
    if (held.has(cardKey)) {
      return Promise.reject(
        new Error(`Lock re-entrancy violation on "${cardKey}" (use *_Unlocked helper inside lock).`),
      );
    }
    for (const h of held) {
      if (h.startsWith("actor:")) {
        return Promise.reject(
          new Error(`Lock order violation: cannot acquire card lock "${cardKey}" while holding "${h}".`),
        );
      }
      if (h.startsWith("card:") && h.localeCompare(cardKey) > 0) {
        return Promise.reject(
          new Error(`Lock order violation: cannot acquire "${cardKey}" while holding "${h}".`),
        );
      }
    }
  }
  ordered.push(...uniqueCards);

  const uniqueActors = Array.from(new Set((params.actorKeys ?? []).filter(Boolean)))
    .map((k) => (k.startsWith("actor:") ? k : `actor:${k}`))
    .sort((a, b) => a.localeCompare(b));
  for (const actorKey of uniqueActors) {
    if (held.has(actorKey)) {
      return Promise.reject(
        new Error(`Lock re-entrancy violation on "${actorKey}" (use *_Unlocked helper inside lock).`),
      );
    }
    for (const h of held) {
      if (h.startsWith("actor:") && h.localeCompare(actorKey) > 0) {
        return Promise.reject(
          new Error(`Lock order violation: cannot acquire "${actorKey}" while holding "${h}".`),
        );
      }
    }
  }
  ordered.push(...uniqueActors);

  if (ordered.length === 0) {
    return task(Object.freeze({ held: new Set<string>(held) }));
  }
  return acquireOrderedKeys(ordered, 0, held, task, params.timeoutMs);
}

export function withCardLock<T>(
  messageId: string | null,
  task: (ctx: LockContext) => Promise<T>,
  parent?: LockContext | null,
): Promise<T> {
  if (!messageId) return task(Object.freeze({ held: new Set<string>(getCurrentHeldLocks(parent)) }));
  return withOrderedLocks({ cardMessageId: messageId, parent }, task);
}

export function withActorLock<T>(
  actorKey: string | null,
  task: (ctx: LockContext) => Promise<T>,
  parent?: LockContext | null,
): Promise<T> {
  if (!actorKey) return task(Object.freeze({ held: new Set<string>(getCurrentHeldLocks(parent)) }));
  return withOrderedLocks({ actorKeys: [actorKey], parent }, task);
}

export function isAnyLockHeld(): boolean {
  return activeLockHoldCount > 0;
}

export function setBrowserLockTimeoutMsForTests(timeoutMs: number): void {
  browserLockTimeoutMs = timeoutMs;
}

export function clearLockStateForTests(): void {
  RESOURCE_LOCK_QUEUES.clear();
  SYNC_HELD_STACK.length = 0;
  BROWSER_FLOW_HELD.clear();
  POST_LOCK_DEFERRED_CALLBACKS.length = 0;
  browserLockTimeoutMs = DEFAULT_BROWSER_LOCK_TIMEOUT_MS;
  activeLockHoldCount = 0;
}
