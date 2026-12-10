/**
 * Pure-TypeScript PF1e-Next Concurrency & Lock Ordering Primitives (Layer 0b).
 *
 * Extracted from `module/ux-next/foundry-bindings.ts` in Wave 2.5 (zero behavior change).
 * Strict DAG Leaf: zero imports from `L1`, `L2`, or `L3`.
 *
 * Global non-reentrant lock hierarchy (Master Spec v2.5 L8):
 *   `card:<messageId>` -> `actor:<storageKey>` (sorted lexicographically by storageKey)
 * Never acquire a card lock while holding an actor lock; never re-enter the same key.
 */

const SPELL_CARD_MUTATION_QUEUE = new Map<string, Promise<unknown>>();
const RESOURCE_LOCK_QUEUES = new Map<string, Promise<unknown>>();
const HELD_LOCKS = new Set<string>();
const POST_LOCK_DEFERRED_CALLBACKS: Array<() => void | Promise<void>> = [];

export function serializeSpellCardMutation<T>(
  messageId: string | null,
  task: () => Promise<T>,
): Promise<T> {
  if (!messageId) return task();
  const prev = SPELL_CARD_MUTATION_QUEUE.get(messageId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  SPELL_CARD_MUTATION_QUEUE.set(messageId, next);
  void next.finally(() => {
    if (SPELL_CARD_MUTATION_QUEUE.get(messageId) === next) {
      SPELL_CARD_MUTATION_QUEUE.delete(messageId);
    }
  });
  return next;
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
  if (HELD_LOCKS.size === 0) {
    void Promise.resolve().then(callback);
    return;
  }
  POST_LOCK_DEFERRED_CALLBACKS.push(callback);
}

function flushDeferredCallbacksIfIdle(): void {
  if (HELD_LOCKS.size > 0 || POST_LOCK_DEFERRED_CALLBACKS.length === 0) return;
  const queued = POST_LOCK_DEFERRED_CALLBACKS.splice(0, POST_LOCK_DEFERRED_CALLBACKS.length);
  for (const fn of queued) {
    void Promise.resolve().then(fn);
  }
}

async function acquireOrderedKeys<T>(
  keys: readonly string[],
  idx: number,
  task: () => Promise<T>,
): Promise<T> {
  if (idx >= keys.length) {
    return task();
  }
  const key = keys[idx]!;
  if (HELD_LOCKS.has(key)) {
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
  HELD_LOCKS.add(key);
  try {
    return await acquireOrderedKeys(keys, idx + 1, task);
  } finally {
    HELD_LOCKS.delete(key);
    releaseCurrent();
    if (RESOURCE_LOCK_QUEUES.get(key) === tail) {
      RESOURCE_LOCK_QUEUES.delete(key);
    }
    flushDeferredCallbacksIfIdle();
  }
}

/**
 * Acquires locks in strict global canonical order:
 * 1. Optional `card:<messageId>` FIRST (fails if caller already holds any `actor:*` lock).
 * 2. Distinct `actor:<storageKey>` locks sorted lexicographically.
 */
export function withOrderedLocks<T>(
  params: {
    readonly cardMessageId?: string | null;
    readonly actorKeys?: readonly string[];
  },
  task: () => Promise<T>,
): Promise<T> {
  const ordered: string[] = [];
  if (params.cardMessageId) {
    for (const held of HELD_LOCKS) {
      if (held.startsWith("actor:")) {
        return Promise.reject(
          new Error(`Lock order violation: cannot acquire card lock "${params.cardMessageId}" while holding "${held}".`),
        );
      }
    }
    ordered.push(getCardLockKey(params.cardMessageId));
  }
  const uniqueActors = Array.from(new Set((params.actorKeys ?? []).filter(Boolean)))
    .map((k) => (k.startsWith("actor:") ? k : `actor:${k}`))
    .sort((a, b) => a.localeCompare(b));
  ordered.push(...uniqueActors);

  if (ordered.length === 0) return task();
  return acquireOrderedKeys(ordered, 0, task);
}

export function withCardLock<T>(messageId: string | null, task: () => Promise<T>): Promise<T> {
  if (!messageId) return task();
  return withOrderedLocks({ cardMessageId: messageId }, task);
}

export function withActorLock<T>(actorKey: string | null, task: () => Promise<T>): Promise<T> {
  if (!actorKey) return task();
  return withOrderedLocks({ actorKeys: [actorKey] }, task);
}

export function isAnyLockHeld(): boolean {
  return HELD_LOCKS.size > 0;
}

export function clearLockStateForTests(): void {
  SPELL_CARD_MUTATION_QUEUE.clear();
  RESOURCE_LOCK_QUEUES.clear();
  HELD_LOCKS.clear();
  POST_LOCK_DEFERRED_CALLBACKS.length = 0;
}
