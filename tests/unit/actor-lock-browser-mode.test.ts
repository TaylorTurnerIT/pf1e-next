import { afterEach, describe, expect, it, vi } from "vitest";

const originalGetBuiltinModule = (process as { getBuiltinModule?: unknown }).getBuiltinModule;

afterEach(() => {
  Object.defineProperty(process, "getBuiltinModule", {
    value: originalGetBuiltinModule,
    configurable: true,
    writable: true,
  });
  vi.resetModules();
});

async function loadBrowserModeActorLock() {
  Object.defineProperty(process, "getBuiltinModule", {
    value: undefined,
    configurable: true,
    writable: true,
  });
  vi.resetModules();
  return import("../../module/ux-next/actor-lock");
}

describe("actor-lock browser-mode (without AsyncLocalStorage)", () => {
  it("enforces post-await re-entrancy and lock ordering via explicit LockContext", async () => {
    const mod = await loadBrowserModeActorLock();
    mod.clearLockStateForTests();

    await mod.withCardLock("msg-browser-1", async (cardCtx) => {
      // Cross an async microtask boundary where SYNC_HELD_STACK has already unwound
      await Promise.resolve();
      expect(cardCtx.held.has("card:msg-browser-1")).toBe(true);

      // Re-entering the same card lock with explicit ctx must reject
      await expect(
        mod.withCardLock("msg-browser-1", async () => undefined, cardCtx),
      ).rejects.toThrow(/Lock re-entrancy violation/i);

      // Acquiring actor lock inside card lock (card -> actor) succeeds
      await mod.withActorLock(
        "Actor.beta",
        async (actorCtx) => {
          await Promise.resolve();
          expect(actorCtx.held.has("card:msg-browser-1")).toBe(true);
          expect(actorCtx.held.has("actor:Actor.beta")).toBe(true);

          // Acquiring card lock while holding actor lock (actor -> card) must reject
          await expect(
            mod.withCardLock("msg-browser-2", async () => undefined, actorCtx),
          ).rejects.toThrow(/Lock order violation/i);

          // Acquiring lexicographically earlier actor lock ("Actor.alpha" < "Actor.beta") must reject
          await expect(
            mod.withActorLock("Actor.alpha", async () => undefined, actorCtx),
          ).rejects.toThrow(/Lock order violation/i);

          // Acquiring lexicographically later actor lock ("Actor.gamma" > "Actor.beta") succeeds
          const nestedResult = await mod.withActorLock(
            "Actor.gamma",
            async (gammaCtx) => {
              await Promise.resolve();
              expect(gammaCtx.held.has("actor:Actor.gamma")).toBe(true);
              return "ok-nested";
            },
            actorCtx,
          );
          expect(nestedResult).toBe("ok-nested");
        },
        cardCtx,
      );
    });

    expect(mod.isAnyLockHeld()).toBe(false);
    mod.clearLockStateForTests();
  });

  it("queues independent concurrent flows in FIFO order and flushes deferAfterLocks once idle", async () => {
    const mod = await loadBrowserModeActorLock();
    mod.clearLockStateForTests();

    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const flow1 = mod.withActorLock("Actor.shared", async () => {
      events.push("flow1:start");
      mod.deferAfterLocks(() => {
        events.push("deferred:ran");
      });
      expect(mod.isAnyLockHeld()).toBe(true);
      await firstGate;
      events.push("flow1:end");
    });

    const flow2 = mod.withActorLock("Actor.shared", async () => {
      events.push("flow2:start");
      await Promise.resolve();
      events.push("flow2:end");
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(["flow1:start"]);

    releaseFirst();
    await Promise.all([flow1, flow2]);
    // Flush microtasks for deferAfterLocks
    await Promise.resolve();
    await Promise.resolve();

    expect(events.filter((e) => e.startsWith("flow"))).toEqual([
      "flow1:start",
      "flow1:end",
      "flow2:start",
      "flow2:end",
    ]);
    expect(events).toContain("deferred:ran");
    expect(events.indexOf("deferred:ran")).toBeGreaterThan(events.indexOf("flow1:end"));
    expect(mod.isAnyLockHeld()).toBe(false);
    mod.clearLockStateForTests();
  });
});
