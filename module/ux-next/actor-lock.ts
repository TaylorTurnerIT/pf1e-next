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
const POST_LOCK_DEFERRED_CALLBACKS: Array<() => void | Promise<void>> = [];
let activeLockHoldCount = 0;

function getCurrentHeldLocks(parent?: LockContext | null): ReadonlySet<string> {
  const fromAls = HELD_LOCKS_ALS?.getStore();
  const fromStack = SYNC_HELD_STACK.length > 0 ? SYNC_HELD_STACK[SYNC_HELD_STACK.length - 1] : undefined;
  const fromParent = parent?.held;
  if (!fromAls && !fromStack && !fromParent) return new Set<string>();
  if (fromAls && !fromStack && !fromParent) return fromAls;
  if (fromParent && !fromAls && !fromStack) return fromParent;
  const merged = new Set<string>();
  if (fromAls) for (const k of fromAls) merged.add(k);
  if (fromStack) for (const k of fromStack) merged.add(k);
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

async function acquireOrderedKeys<T>(
  keys: readonly string[],
  idx: number,
  flowHeld: ReadonlySet<string>,
  task: (ctx: LockContext) => Promise<T>,
): Promise<T> {
  if (idx >= keys.length) {
    return task(Object.freeze({ held: new Set<string>(flowHeld) }));
  }
  const key = keys[idx]!;
  if (flowHeld.has(key)) {
    throw new Error(`Lock re-entrancy violation on "${key}" (use *_Unlocked helper inside lock).`);
  }

  const prev = RESOURCE_LOCK_QUEUES.get(key) ?? Promise.resolve();
  let releaseCurrent!: () => void;
  const currentGate = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const tail = prev.catch(() => undefined).then(() => currentGate);
  RESOURCE_LOCK_QUEUES.set(key, tail);

  await prev.catch(() => undefined);
  const nextHeld = new Set<string>(flowHeld);
  nextHeld.add(key);
  activeLockHoldCount += 1;
  try {
    if (HELD_LOCKS_ALS) {
      return await HELD_LOCKS_ALS.run(nextHeld, () => acquireOrderedKeys(keys, idx + 1, nextHeld, task));
    }
    SYNC_HELD_STACK.push(nextHeld);
    let nextPromise: Promise<T>;
    try {
      nextPromise = acquireOrderedKeys(keys, idx + 1, nextHeld, task);
    } finally {
      SYNC_HELD_STACK.pop();
    }
    return await nextPromise;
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
 * 1. Optional `card:<messageId>` FIRST (fails if THIS flow already holds any `actor:*` lock).
 * 2. Distinct `actor:<storageKey>` locks sorted lexicographically.
 * Independent concurrent flows wait cleanly in FIFO queues without throwing.
 */
export function withOrderedLocks<T>(
  params: {
    readonly cardMessageId?: string | null;
    readonly actorKeys?: readonly string[];
    readonly parent?: LockContext | null;
  },
  task: (ctx: LockContext) => Promise<T>,
): Promise<T> {
  const held = getCurrentHeldLocks(params.parent);
  const ordered: string[] = [];
  if (params.cardMessageId) {
    const cardKey = getCardLockKey(params.cardMessageId);
    if (held.has(cardKey)) {
      return Promise.reject(
        new Error(`Lock re-entrancy violation on "${cardKey}" (use *_Unlocked helper inside lock).`),
      );
    }
    for (const h of held) {
      if (h.startsWith("actor:")) {
        return Promise.reject(
          new Error(`Lock order violation: cannot acquire card lock "${params.cardMessageId}" while holding "${h}".`),
        );
      }
    }
    ordered.push(cardKey);
  }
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
  return acquireOrderedKeys(ordered, 0, held, task);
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

export function clearLockStateForTests(): void {
  RESOURCE_LOCK_QUEUES.clear();
  SYNC_HELD_STACK.length = 0;
  POST_LOCK_DEFERRED_CALLBACKS.length = 0;
  activeLockHoldCount = 0;
}
