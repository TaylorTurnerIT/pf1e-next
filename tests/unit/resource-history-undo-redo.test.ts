import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearLockStateForTests } from "../../module/ux-next/actor-lock";
import {
  GM_NPC_RESOURCE_HISTORY_SETTING,
  HISTORY_REPLAY_UPDATE_OPTION,
  RESOURCE_HISTORY_APP_CONFIG,
  RESOURCE_HISTORY_FLAG_KEY,
  RESOURCE_HISTORY_FLAG_PATH,
  RESOURCE_HISTORY_FLAG_SCOPE,
  RESOURCE_HISTORY_LIMIT,
  buildHistoryViewModel,
  canAccessActorHistory,
  classifyHistoryKeyEvent,
  createEmptyHistoryState,
  detectResourceDrift,
  encodeHistoryStorageKey,
  minimizeHistoryEntry,
  planJumpToEntry,
  planRedoStep,
  planUndoStep,
  recordResourceChange,
  shouldIgnoreHistoryShortcutTarget,
  type ResourceChangePatch,
} from "../../module/ux-next/history/resource-history-engine";
import {
  AltResourceHistoryAppPF,
  applyPlannedResourcePatches,
  bindSheetResourceHistoryControls,
  handleResourceHistoryKeydown,
  jumpActorResourceHistory,
  openResourceHistory,
  readActorResourceHistory,
  recordActorResourceChange,
  redoActorResource,
  registerResourceHistoryUI,
  undoActorResource,
  // @ts-expect-error Wave-1 .mjs module intentionally has no sibling .d.mts file yet.
} from "../../module/applications/ux-next/alt-resource-history-app.mjs";

function setByDotPath(obj: Record<string, unknown>, pathStr: string, value: unknown): void {
  const parts = pathStr.split(".");
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (!cur[key] || typeof cur[key] !== "object") {
      cur[key] = {};
    }
    cur = cur[key] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1]!;
  if (value && typeof value === "object" && "__forcedReplacement" in (value as Record<string, unknown>)) {
    cur[last] = (value as { value: unknown }).value;
  } else {
    cur[last] = value;
  }
}

function getByDotPath(obj: Record<string, unknown>, pathStr: string): unknown {
  const parts = pathStr.split(".");
  let cur: unknown = obj;
  for (const part of parts) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

interface MockItem {
  id: string;
  name: string;
  type: string;
  system: Record<string, unknown>;
  update: ReturnType<typeof vi.fn>;
}

interface MockActor {
  id: string;
  uuid: string;
  name: string;
  type: string;
  isOwner: boolean;
  system: Record<string, unknown>;
  flags: Record<string, Record<string, unknown>>;
  items: MockItem[] & { get: (id: string) => MockItem | undefined };
  getFlag: (scope: string, key: string) => unknown;
  setFlag: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  updateCalls: Array<{ data: Record<string, unknown>; options: Record<string, unknown> }>;
}

function createMockActor(options: {
  id?: string;
  uuid?: string;
  name?: string;
  type?: string;
  isOwner?: boolean;
  hp?: number;
  temp?: number;
  nonlethal?: number;
  spell3?: number;
  wandUses?: number;
  arrows?: number;
  hasteActive?: boolean;
  shaken?: boolean;
  activeStances?: string[];
  drPools?: Record<string, number>;
  updateDelayMs?: number;
} = {}): MockActor {
  const id = options.id ?? "actor1";
  const uuid = options.uuid ?? `Actor.${id}`;
  const updateCalls: Array<{ data: Record<string, unknown>; options: Record<string, unknown> }> = [];

  const wandItem: MockItem = {
    id: "wand1",
    name: "Wand of CLW",
    type: "consumable",
    system: { uses: { value: options.wandUses ?? 10 } },
    update: vi.fn(async (data: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(data)) {
        setByDotPath(wandItem as unknown as Record<string, unknown>, k, v);
      }
    }),
  };

  const ammoItem: MockItem = {
    id: "arrow1",
    name: "Arrows",
    type: "loot",
    system: { quantity: options.arrows ?? 20 },
    update: vi.fn(async (data: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(data)) {
        setByDotPath(ammoItem as unknown as Record<string, unknown>, k, v);
      }
    }),
  };

  const buffItem: MockItem = {
    id: "buff1",
    name: "Haste",
    type: "buff",
    system: { active: options.hasteActive ?? false },
    update: vi.fn(async (data: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(data)) {
        setByDotPath(buffItem as unknown as Record<string, unknown>, k, v);
      }
    }),
  };

  const rawItems = [wandItem, ammoItem, buffItem] as MockItem[] & { get: (itemId: string) => MockItem | undefined };
  rawItems.get = (itemId: string) => rawItems.find((i) => i.id === itemId);

  const actor: MockActor = {
    id,
    uuid,
    name: options.name ?? "Valeros",
    type: options.type ?? "character",
    isOwner: options.isOwner ?? true,
    system: {
      attributes: {
        hp: {
          value: options.hp ?? 40,
          temp: options.temp ?? 0,
          nonlethal: options.nonlethal ?? 0,
        },
        conditions: {
          shaken: options.shaken ?? false,
        },
        spells: {
          spellbooks: {
            primary: {
              spells: {
                spell3: { value: options.spell3 ?? 3, max: 3 },
              },
            },
          },
        },
      },
    },
    flags: {
      [RESOURCE_HISTORY_FLAG_SCOPE]: {
        activeStances: options.activeStances ?? [],
        ...(options.drPools ? { drPoolRemaining: { ...options.drPools } } : {}),
      },
    },
    items: rawItems,
    getFlag(scope: string, key: string) {
      return actor.flags[scope]?.[key];
    },
    setFlag: vi.fn(async (scope: string, key: string, value: unknown) => {
      if (!actor.flags[scope]) actor.flags[scope] = {};
      actor.flags[scope][key] = structuredClone(value);
    }),
    update: vi.fn(async (data: Record<string, unknown>, opts: Record<string, unknown> = {}) => {
      updateCalls.push({ data, options: opts });
      if (options.updateDelayMs && options.updateDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, options.updateDelayMs));
      }
      for (const [k, v] of Object.entries(data)) {
        const unpacked = v && typeof v === "object" && "__forcedReplacement" in (v as Record<string, unknown>)
          ? structuredClone((v as { value: unknown }).value)
          : structuredClone(v);
        setByDotPath(actor as unknown as Record<string, unknown>, k, unpacked);
      }
    }),
    updateCalls,
  };

  return actor;
}

function createMockRuntime(options: {
  isGM?: boolean;
  userId?: string;
  userName?: string;
  settingsBacked?: boolean;
  settingScope?: "client" | "world" | "user";
  worldId?: string;
  setDelayMs?: number;
  round?: number;
  turn?: number;
} = {}) {
  const settingsData = new Map<string, unknown>();
  const registeredSettings = new Map<string, { scope: string; config: boolean }>([
    [
      `${RESOURCE_HISTORY_FLAG_SCOPE}.${GM_NPC_RESOURCE_HISTORY_SETTING}`,
      { scope: options.settingScope ?? "client", config: false },
    ],
  ]);
  const hookMap = new Map<string, Array<{ id: number; fn: (...args: unknown[]) => unknown }>>();
  let hookSeq = 1;
  const docListeners = new Map<string, Set<(...args: unknown[]) => unknown>>();
  const warnings: string[] = [];

  const runtime = {
    game: {
      world: options.worldId ? { id: options.worldId } : undefined,
      user: {
        id: options.userId ?? (options.isGM ? "gm-1" : "player-1"),
        name: options.userName ?? (options.isGM ? "Game Master" : "Player One"),
        isGM: options.isGM === true,
      },
      combat: options.round !== undefined
        ? { round: options.round, turn: options.turn ?? 0 }
        : null,
      settings: options.settingsBacked === false
        ? undefined
        : {
          settings: registeredSettings,
          get: vi.fn((scope: string, key: string) => settingsData.get(`${scope}.${key}`)),
          set: vi.fn(async (scope: string, key: string, value: unknown) => {
            if (options.setDelayMs && options.setDelayMs > 0) {
              await new Promise((resolve) => setTimeout(resolve, options.setDelayMs));
            }
            settingsData.set(`${scope}.${key}`, structuredClone(value));
          }),
        },
      actors: {
        get: vi.fn(() => undefined),
      },
    },
    CONST: {
      DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 },
    },
    ui: {
      notifications: {
        warn: vi.fn((msg: string) => {
          warnings.push(msg);
        }),
        info: vi.fn(),
      },
    },
    Hooks: {
      on: vi.fn((name: string, fn: (...args: unknown[]) => unknown) => {
        const id = hookSeq++;
        const list = hookMap.get(name) ?? [];
        list.push({ id, fn });
        hookMap.set(name, list);
        return id;
      }),
      off: vi.fn((name: string, idOrFn: number | ((...args: unknown[]) => unknown)) => {
        const list = hookMap.get(name);
        if (!list) return;
        hookMap.set(name, list.filter((e) => e.id !== idOrFn && e.fn !== idOrFn));
      }),
      emit: (name: string, ...args: unknown[]) => {
        for (const entry of hookMap.get(name) ?? []) {
          entry.fn(...args);
        }
      },
    },
    document: {
      activeElement: null as unknown,
      addEventListener: vi.fn((type: string, fn: (...args: unknown[]) => unknown) => {
        const set = docListeners.get(type) ?? new Set();
        set.add(fn);
        docListeners.set(type, set);
      }),
      removeEventListener: vi.fn((type: string, fn: (...args: unknown[]) => unknown) => {
        docListeners.get(type)?.delete(fn);
      }),
      dispatchEvent: (type: string, event: unknown) => {
        for (const fn of docListeners.get(type) ?? []) {
          fn(event);
        }
      },
    },
    settingsData,
    hookMap,
    docListeners,
    warnings,
  };

  return runtime;
}

describe("Pure-TS Resource History Engine", () => {
  beforeEach(() => {
    clearLockStateForTests();
  });

  it("evicts oldest entries beyond the 40-step ring buffer limit", () => {
    let state = createEmptyHistoryState("Actor.pc1");
    for (let i = 1; i <= 45; i += 1) {
      state = recordResourceChange(state, {
        id: `e-${i}`,
        label: `Step ${i}`,
        actorUuid: "Actor.pc1",
        timestamp: 1000 + i,
        changes: [{ category: "hp", key: "hp.value", before: 100 - i + 1, after: 100 - i }],
      });
    }

    expect(state.undoStack).toHaveLength(RESOURCE_HISTORY_LIMIT);
    expect(state.undoStack[0]?.id).toBe("e-6");
    expect(state.undoStack[state.undoStack.length - 1]?.id).toBe("e-45");
    expect(state.redoStack).toHaveLength(0);
  });

  it("truncates redoStack on new forward mutation (branching semantics)", () => {
    let state = createEmptyHistoryState("Actor.pc1");
    state = recordResourceChange(state, {
      id: "e1",
      label: "Hit 1",
      actorUuid: "Actor.pc1",
      changes: [{ category: "hp", key: "hp.value", before: 40, after: 35 }],
    });
    state = recordResourceChange(state, {
      id: "e2",
      label: "Hit 2",
      actorUuid: "Actor.pc1",
      changes: [{ category: "hp", key: "hp.value", before: 35, after: 28 }],
    });

    const undone = planUndoStep(state, { "hp.value": 28 });
    expect(undone.ok).toBe(true);
    expect(undone.nextState.undoStack).toHaveLength(1);
    expect(undone.nextState.redoStack).toHaveLength(1);

    const branched = recordResourceChange(undone.nextState, {
      id: "e3",
      label: "Heal",
      actorUuid: "Actor.pc1",
      changes: [{ category: "hp", key: "hp.value", before: 35, after: 40 }],
    });
    expect(branched.undoStack.map((e) => e.id)).toEqual(["e1", "e3"]);
    expect(branched.redoStack).toHaveLength(0);
  });

  it("enforces strict field minimization and strips HTML/invalid entries", () => {
    const cleaned = minimizeHistoryEntry({
      label: `<p><b>Fireball</b> ${"x".repeat(160)}</p>`,
      actorUuid: "Actor.pc1",
      source: "chat",
      extraDescription: "<section>huge HTML blob</section>",
      changes: [
        { category: "hp", key: "hp.value", before: 40, after: 26 },
        // No-op change must be filtered
        { category: "hp", key: "hp.temp", before: 5, after: 5 },
        // Non-resource / invalid category must be rejected
        { category: "biography" as never, key: "details.bio", before: 0, after: 1 },
        // Non-primitive value must be rejected
        { category: "buff", key: "buff:x", before: false, after: { html: "<b>bad</b>" } as never },
      ],
    });

    expect(cleaned).not.toBeNull();
    expect(cleaned!.label).not.toContain("<");
    expect(cleaned!.label.length).toBeLessThanOrEqual(96);
    expect("extraDescription" in cleaned!).toBe(false);
    expect(cleaned!.changes).toHaveLength(1);
    expect(cleaned!.changes[0]).toMatchObject({ category: "hp", key: "hp.value", before: 40, after: 26 });
  });

  it("detects out-of-band drift and applies delta revert without clobbering manual edits", () => {
    let state = createEmptyHistoryState("Actor.pc1");
    state = recordResourceChange(state, {
      id: "dmg1",
      label: "Arrow Hit",
      actorUuid: "Actor.pc1",
      changes: [{ category: "hp", key: "hp.value", before: 50, after: 40 }],
    });

    // External heal raised HP from 40 -> 45 before Undo
    const plan = planUndoStep(state, { "hp.value": 45 });
    expect(plan.ok).toBe(true);
    expect(plan.drift.hasDrift).toBe(true);
    expect(plan.drift.driftedKeys).toEqual(["hp.value"]);
    expect(plan.warningMessage).toContain("drift");
    // Delta is +10, so 45 + 10 = 55 (preserves the +5 external heal)
    expect(plan.patches[0]?.targetValue).toBe(55);
  });

  it("flags vanished defense pools as drifted and never resurrects them on Undo", () => {
    const entry = minimizeHistoryEntry({
      id: "dr-hit",
      label: "DR Absorbed",
      actorUuid: "Actor.pc1",
      changes: [{
        category: "defensePool",
        key: "pool:dr:stoneskin",
        label: "Stoneskin",
        poolKind: "dr",
        poolId: "stoneskin.v1",
        before: 50,
        after: 40,
      }],
    })!;

    const drift = detectResourceDrift(entry, { "pool:dr:stoneskin": undefined }, "undo");
    expect(drift.hasDrift).toBe(true);
    expect(drift.warnings[0]?.vanishedPool).toBe(true);
    expect(drift.warnings[0]?.message).toContain("will not be resurrected");

    let state = createEmptyHistoryState("Actor.pc1");
    state = recordResourceChange(state, entry);
    const plan = planUndoStep(state, { "pool:dr:stoneskin": undefined });
    expect(plan.patches[0]?.skippedVanishedPool).toBe(true);
  });

  it("supports multi-step jump planning across undo and redo stacks", () => {
    let state = createEmptyHistoryState("Actor.pc1");
    for (let i = 1; i <= 3; i += 1) {
      state = recordResourceChange(state, {
        id: `s${i}`,
        label: `Hit ${i}`,
        actorUuid: "Actor.pc1",
        changes: [{ category: "hp", key: "hp.value", before: 50 - (i - 1) * 5, after: 50 - i * 5 }],
      });
    }

    const jumpedBack = planJumpToEntry(state, "s2", { "hp.value": 35 });
    expect(jumpedBack.ok).toBe(true);
    expect(jumpedBack.direction).toBe("undo");
    expect(jumpedBack.stepCount).toBe(2);
    expect(jumpedBack.nextState.undoStack.map((e) => e.id)).toEqual(["s1"]);
    expect(jumpedBack.nextState.redoStack.map((e) => e.id)).toEqual(["s3", "s2"]);

    const jumpedFwd = planJumpToEntry(jumpedBack.nextState, "s3", { "hp.value": 45 });
    expect(jumpedFwd.ok).toBe(true);
    expect(jumpedFwd.direction).toBe("redo");
    expect(jumpedFwd.stepCount).toBe(2);
    expect(jumpedFwd.nextState.undoStack.map((e) => e.id)).toEqual(["s1", "s2", "s3"]);
    expect(jumpedFwd.nextState.redoStack).toHaveLength(0);
  });

  it("classifies Ctrl/Cmd shortcuts and strictly ignores focused editable targets", () => {
    expect(classifyHistoryKeyEvent({ ctrlKey: true, key: "z", target: { tagName: "DIV" } })).toBe("undo");
    expect(classifyHistoryKeyEvent({ metaKey: true, key: "z", target: { tagName: "BUTTON" } })).toBe("undo");
    expect(classifyHistoryKeyEvent({ ctrlKey: true, shiftKey: true, key: "Z", target: { tagName: "DIV" } })).toBe("redo");
    expect(classifyHistoryKeyEvent({ metaKey: true, shiftKey: true, key: "z", target: { tagName: "DIV" } })).toBe("redo");
    expect(classifyHistoryKeyEvent({ ctrlKey: true, key: "y", target: { tagName: "DIV" } })).toBe("redo");

    // Ignored editable fields
    expect(shouldIgnoreHistoryShortcutTarget({ tagName: "INPUT" })).toBe(true);
    expect(shouldIgnoreHistoryShortcutTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(shouldIgnoreHistoryShortcutTarget({ tagName: "SELECT" })).toBe(true);
    expect(shouldIgnoreHistoryShortcutTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(shouldIgnoreHistoryShortcutTarget({
      tagName: "SPAN",
      getAttribute: () => null,
      closest: () => ({ tagName: "DIV" }),
    })).toBe(true);

    expect(classifyHistoryKeyEvent({ ctrlKey: true, key: "z", target: { tagName: "INPUT" } })).toBeNull();
    expect(classifyHistoryKeyEvent({ metaKey: true, key: "z", target: { tagName: "TEXTAREA" } })).toBeNull();
    expect(classifyHistoryKeyEvent({ ctrlKey: true, shiftKey: true, key: "Z", target: { tagName: "DIV", isContentEditable: true } })).toBeNull();
  });

  it("enforces strict PC vs NPC access control matrix", () => {
    expect(canAccessActorHistory({ actorType: "character", isOwner: true, isGm: false })).toBe(true);
    expect(canAccessActorHistory({ actorType: "character", isOwner: false, isGm: true })).toBe(true);
    expect(canAccessActorHistory({ actorType: "character", isOwner: false, isGm: false })).toBe(false);

    // NPCs are STRICTLY GM-only even if isOwner were true!
    expect(canAccessActorHistory({ actorType: "npc", isOwner: true, isGm: false })).toBe(false);
    expect(canAccessActorHistory({ actorType: "npc", isOwner: false, isGm: false })).toBe(false);
    expect(canAccessActorHistory({ actorType: "npc", isOwner: false, isGm: true })).toBe(true);
  });
});

describe("Live Resource History App, Privacy Split & Concurrency", () => {
  beforeEach(() => {
    clearLockStateForTests();
    delete (globalThis as { foundry?: unknown }).foundry;
  });

  it("roundtrips undo and redo across HP, spell slots, uses, ammo, conditions, buffs, and stances", async () => {
    const runtime = createMockRuntime({ isGM: false, round: 2, turn: 1 });
    const pc = createMockActor({
      type: "character",
      isOwner: true,
      hp: 40,
      temp: 0,
      nonlethal: 0,
      spell3: 3,
      wandUses: 10,
      arrows: 20,
      hasteActive: false,
      shaken: false,
      activeStances: [],
    });

    const changes: readonly ResourceChangePatch[] = [
      { category: "hp", key: "hp.value", before: 40, after: 28 },
      { category: "hp", key: "hp.temp", before: 0, after: 5 },
      { category: "hp", key: "hp.nonlethal", before: 0, after: 3 },
      { category: "spellSlot", key: "spell:primary:3", spellbook: "primary", spellLevel: 3, slotField: "value", before: 3, after: 2 },
      { category: "itemUses", key: "item:wand1:uses", itemId: "wand1", label: "Wand of CLW", before: 10, after: 9 },
      { category: "ammo", key: "ammo:arrow1:qty", itemId: "arrow1", label: "Arrows", before: 20, after: 18 },
      { category: "condition", key: "cond:shaken", stateId: "shaken", label: "Shaken", before: false, after: true },
      { category: "buff", key: "buff:buff1", itemId: "buff1", label: "Haste", before: false, after: true },
      { category: "stance", key: "stance:power-attack", stateId: "power-attack", label: "Power Attack", before: false, after: true },
    ];

    // Simulate the forward mutations already applied on the actor
    (pc.system.attributes as Record<string, unknown>).hp = { value: 28, temp: 5, nonlethal: 3 };
    ((pc.system.attributes as Record<string, unknown>).conditions as Record<string, unknown>).shaken = true;
    setByDotPath(pc.system, "attributes.spells.spellbooks.primary.spells.spell3.value", 2);
    pc.items.get("wand1")!.system.uses = { value: 9 };
    pc.items.get("arrow1")!.system.quantity = 18;
    pc.items.get("buff1")!.system.active = true;
    pc.flags[RESOURCE_HISTORY_FLAG_SCOPE]!.activeStances = ["power-attack"];

    const rec = await recordActorResourceChange(
      pc,
      { label: "Full Turn Spend", changes },
      { runtime },
    );
    expect(rec.ok).toBe(true);
    expect(rec.isNpc).toBe(false);
    expect(pc.getFlag(RESOURCE_HISTORY_FLAG_SCOPE, RESOURCE_HISTORY_FLAG_KEY)).toBeTruthy();

    // Undo restores ALL fields and tags updates with replay flag
    const undone = await undoActorResource(pc, { runtime });
    expect(undone.ok).toBe(true);
    expect(getByDotPath(pc.system, "attributes.hp.value")).toBe(40);
    expect(getByDotPath(pc.system, "attributes.hp.temp")).toBe(0);
    expect(getByDotPath(pc.system, "attributes.hp.nonlethal")).toBe(0);
    expect(getByDotPath(pc.system, "attributes.spells.spellbooks.primary.spells.spell3.value")).toBe(3);
    expect(getByDotPath(pc.items.get("wand1")!.system, "uses.value")).toBe(10);
    expect(pc.items.get("arrow1")!.system.quantity).toBe(20);
    expect(getByDotPath(pc.system, "attributes.conditions.shaken")).toBe(false);
    expect(pc.items.get("buff1")!.system.active).toBe(false);
    expect(pc.getFlag(RESOURCE_HISTORY_FLAG_SCOPE, "activeStances")).toEqual([]);
    expect(pc.updateCalls.every((c) => c.options[HISTORY_REPLAY_UPDATE_OPTION] === true)).toBe(true);

    // Redo reapplies ALL fields identically
    const redone = await redoActorResource(pc, { runtime });
    expect(redone.ok).toBe(true);
    expect(getByDotPath(pc.system, "attributes.hp.value")).toBe(28);
    expect(getByDotPath(pc.system, "attributes.hp.temp")).toBe(5);
    expect(getByDotPath(pc.system, "attributes.hp.nonlethal")).toBe(3);
    expect(getByDotPath(pc.system, "attributes.spells.spellbooks.primary.spells.spell3.value")).toBe(2);
    expect(getByDotPath(pc.items.get("wand1")!.system, "uses.value")).toBe(9);
    expect(pc.items.get("arrow1")!.system.quantity).toBe(18);
    expect(getByDotPath(pc.system, "attributes.conditions.shaken")).toBe(true);
    expect(pc.items.get("buff1")!.system.active).toBe(true);
    expect(pc.getFlag(RESOURCE_HISTORY_FLAG_SCOPE, "activeStances")).toEqual(["power-attack"]);
  });

  it("uses Foundry v14 ForcedReplacement when writing PC history flags", async () => {
    const createSpy = vi.fn((val: unknown) => ({ __forcedReplacement: true, value: val }));
    (globalThis as Record<string, unknown>).foundry = {
      data: { operators: { ForcedReplacement: { create: createSpy } } },
    };

    const runtime = createMockRuntime({ isGM: false });
    const pc = createMockActor({ type: "character", isOwner: true, hp: 30 });
    await recordActorResourceChange(
      pc,
      { label: "Chip Damage", changes: [{ category: "hp", key: "hp.value", before: 35, after: 30 }] },
      { runtime },
    );

    expect(createSpy).toHaveBeenCalledTimes(1);
    const lastCall = pc.updateCalls[pc.updateCalls.length - 1]!;
    expect(lastCall.data[RESOURCE_HISTORY_FLAG_PATH]).toMatchObject({ __forcedReplacement: true });
    expect(lastCall.options[HISTORY_REPLAY_UPDATE_OPTION]).toBe(true);
  });

  it("STRICT PRIVACY: NPC history writes ZERO keys to actor.flags and denies non-GM players completely", async () => {
    const gmRuntime = createMockRuntime({ isGM: true });
    const npc = createMockActor({
      id: "boss-lich",
      uuid: "Scene.s1.Token.t1.Actor.boss-lich",
      name: "Hidden Lich",
      type: "npc",
      isOwner: true, // Even if a player somehow had owner bit, NPC history MUST stay GM-only
      hp: 120,
    });

    // GM records two mutations on the NPC
    const rec1 = await recordActorResourceChange(
      npc,
      {
        label: "Secret Contingency Damage",
        changes: [{ category: "hp", key: "hp.value", before: 140, after: 120 }],
      },
      { runtime: gmRuntime },
    );
    expect(rec1.ok).toBe(true);
    expect(rec1.isNpc).toBe(true);

    // Proof 1: ZERO keys written to actor.flags!
    expect(npc.setFlag).not.toHaveBeenCalled();
    expect(npc.getFlag(RESOURCE_HISTORY_FLAG_SCOPE, RESOURCE_HISTORY_FLAG_KEY)).toBeUndefined();
    expect(npc.updateCalls).toHaveLength(0);
    expect(JSON.stringify(npc.flags)).not.toContain("Secret Contingency Damage");
    expect(JSON.stringify(npc.flags)).not.toContain(RESOURCE_HISTORY_FLAG_KEY);

    // Stored exclusively inside GM-only world setting with dot-free encoded key
    const settingKey = `${RESOURCE_HISTORY_FLAG_SCOPE}.${GM_NPC_RESOURCE_HISTORY_SETTING}`;
    const storedMap = gmRuntime.settingsData.get(settingKey) as Record<string, unknown>;
    const encodedUuid = encodeHistoryStorageKey(npc.uuid);
    expect(storedMap).toBeTruthy();
    expect(encodedUuid).not.toContain(".");
    expect(storedMap[encodedUuid]).toBeTruthy();

    // GM undo updates HP ONLY (never touches flags.pf1-next.resourceHistory)
    const gmUndo = await undoActorResource(npc, { runtime: gmRuntime });
    expect(gmUndo.ok).toBe(true);
    expect(getByDotPath(npc.system, "attributes.hp.value")).toBe(140);
    expect(npc.getFlag(RESOURCE_HISTORY_FLAG_SCOPE, RESOURCE_HISTORY_FLAG_KEY)).toBeUndefined();
    for (const call of npc.updateCalls) {
      expect(Object.keys(call.data).some((k) => k.includes(RESOURCE_HISTORY_FLAG_KEY))).toBe(false);
    }

    // Proof 2: Non-GM player sharing the SAME runtime backing store gets ZERO data and is denied everywhere!
    const playerRuntime = createMockRuntime({ isGM: false, settingsBacked: false });
    // Even if the player shares the exact same settings map:
    (playerRuntime.game as { settings?: unknown }).settings = gmRuntime.game.settings;

    expect(readActorResourceHistory(npc, { runtime: playerRuntime })).toMatchObject({
      ok: false,
      denied: true,
      reason: "gm-only",
      state: null,
    });
    expect(await recordActorResourceChange(
      npc,
      { label: "Spoof", changes: [{ category: "hp", key: "hp.value", before: 140, after: 1 }] },
      { runtime: playerRuntime },
    )).toMatchObject({ ok: false, denied: true, reason: "gm-only", state: null });
    expect(await undoActorResource(npc, { runtime: playerRuntime })).toMatchObject({
      ok: false,
      denied: true,
      reason: "gm-only",
      plan: null,
      state: null,
    });
    expect(await redoActorResource(npc, { runtime: playerRuntime })).toMatchObject({
      ok: false,
      denied: true,
      reason: "gm-only",
      plan: null,
      state: null,
    });
    expect(await jumpActorResourceHistory(npc, "nonexistent", { runtime: playerRuntime })).toMatchObject({
      ok: false,
      denied: true,
      reason: "gm-only",
      plan: null,
      state: null,
    });
    expect(openResourceHistory(npc, { runtime: playerRuntime })).toBeNull();

    // Direct app instantiation also refuses to render or leak context to non-GM
    const npcApp = new AltResourceHistoryAppPF(npc, { runtime: playerRuntime });
    const deniedCtx = await npcApp._prepareContext();
    expect(deniedCtx.authorized).toBe(false);
    expect(deniedCtx.undoEntries).toEqual([]);
    expect(deniedCtx.redoEntries).toEqual([]);
    expect(deniedCtx.actorName).toBe("");
    await npcApp.render();
    expect(npcApp.rendered).toBe(false);
    expect(await npcApp.dispatchAction("history-redo")).toMatchObject({ ok: false, denied: true });

    // GM can open the drawer and view the NPC history cleanly
    const gmApp = openResourceHistory(npc, { runtime: gmRuntime, freshInstance: true });
    expect(gmApp).not.toBeNull();
    const gmCtx = await gmApp!._prepareContext();
    expect(gmCtx.authorized).toBe(true);
    expect(gmCtx.isNpc).toBe(true);
    expect(gmCtx.storageLabel).toBe("GM-Only Store");
    expect(gmCtx.redoEntries[0]?.label).toBe("Secret Contingency Damage");
  });

  it("serializes concurrent record/undo operations per actor via FIFO lock without losing steps", async () => {
    const runtime = createMockRuntime({ isGM: false });
    const pc = createMockActor({ type: "character", isOwner: true, hp: 50, updateDelayMs: 5 });

    // Launch 5 rapid concurrent forward mutations
    await Promise.all([1, 2, 3, 4, 5].map((i) =>
      recordActorResourceChange(
        pc,
        {
          id: `c-${i}`,
          label: `Concurrent Hit ${i}`,
          changes: [{ category: "hp", key: "hp.value", before: 50 - (i - 1), after: 50 - i }],
        },
        { runtime },
      ),
    ));

    const afterRecords = readActorResourceHistory(pc, { runtime });
    expect(afterRecords.ok).toBe(true);
    expect(afterRecords.state!.undoStack.map((e: { id: string }) => e.id)).toEqual([
      "c-1",
      "c-2",
      "c-3",
      "c-4",
      "c-5",
    ]);

    // Rapid double Undo + concurrent new check must also stay strictly consistent
    await Promise.all([
      undoActorResource(pc, { runtime, applyPatches: false }),
      undoActorResource(pc, { runtime, applyPatches: false }),
    ]);

    const afterUndos = readActorResourceHistory(pc, { runtime });
    expect(afterUndos.state!.undoStack).toHaveLength(3);
    expect(afterUndos.state!.redoStack).toHaveLength(2);
  });

  it("ignores keyboard shortcuts in focused text inputs and handles them on sheet focus", async () => {
    const runtime = createMockRuntime({ isGM: false });
    const pc = createMockActor({ type: "character", isOwner: true, hp: 30 });
    await recordActorResourceChange(
      pc,
      { label: "Trap Hit", changes: [{ category: "hp", key: "hp.value", before: 40, after: 30 }] },
      { runtime },
    );

    const inputRes = await handleResourceHistoryKeydown(
      { ctrlKey: true, key: "z", target: { tagName: "INPUT" }, preventDefault: vi.fn() },
      { runtime, actor: pc },
    );
    expect(inputRes.handled).toBe(false);
    expect(getByDotPath(pc.system, "attributes.hp.value")).toBe(30);

    const preventDefault = vi.fn();
    const undoRes = await handleResourceHistoryKeydown(
      { metaKey: true, key: "z", target: { tagName: "DIV" }, preventDefault },
      { runtime, actor: pc },
    );
    expect(undoRes.handled).toBe(true);
    expect(undoRes.direction).toBe("undo");
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(getByDotPath(pc.system, "attributes.hp.value")).toBe(40);
  });

  it("binds sheet header buttons safely and hides them for unauthorized NPC viewers", async () => {
    const makeBtn = () => {
      const attrs = new Map<string, string>();
      return {
        disabled: false,
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getAttribute: (k: string) => attrs.get(k),
        addEventListener: vi.fn(),
      };
    };

    const undoBtn = makeBtn();
    const redoBtn = makeBtn();
    const historyBtn = makeBtn();
    const container = {
      querySelector: (sel: string) => {
        if (sel.includes("resource-undo")) return undoBtn;
        if (sel.includes("resource-redo")) return redoBtn;
        if (sel.includes("open-resource-history")) return historyBtn;
        return null;
      },
    };

    const playerRuntime = createMockRuntime({ isGM: false });
    const npc = createMockActor({ type: "npc", isOwner: false });
    const res = bindSheetResourceHistoryControls(container, npc, { runtime: playerRuntime });
    expect(res.bound).toBe(false);
    expect(res.denied).toBe(true);
    expect(undoBtn.disabled).toBe(true);
    expect(historyBtn.getAttribute("aria-hidden")).toBe("true");
  });

  it("registers and tears down cleanly without themed outer class", () => {
    expect(RESOURCE_HISTORY_APP_CONFIG.classes).not.toContain("themed");
    expect(RESOURCE_HISTORY_APP_CONFIG.classes).not.toContain("pf1alt");
    expect(RESOURCE_HISTORY_APP_CONFIG.classes).not.toContain("app");
    expect(RESOURCE_HISTORY_APP_CONFIG.classes).toContain("pf1n-app");
    expect(RESOURCE_HISTORY_APP_CONFIG.classes).toContain("is-shell-managed");
    expect(AltResourceHistoryAppPF.DEFAULT_OPTIONS.classes).not.toContain("themed");
    expect(AltResourceHistoryAppPF.DEFAULT_OPTIONS.position).toEqual({ width: 420, height: "auto" });

    const runtime = createMockRuntime({ isGM: true });
    const controller = registerResourceHistoryUI(runtime);
    expect(controller.isRegistered).toBe(true);
    expect(runtime.docListeners.get("keydown")?.size).toBe(1);
    expect(runtime.hookMap.get("updateActor")?.length).toBe(1);

    controller.teardown();
    expect(controller.isRegistered).toBe(false);
    expect(runtime.docListeners.get("keydown")?.size ?? 0).toBe(0);
    expect(runtime.hookMap.get("updateActor")?.length ?? 0).toBe(0);
  });

  it("builds redacted empty view model when unauthorized", () => {
    const state = recordResourceChange(createEmptyHistoryState("Actor.npc1"), {
      label: "Secret Action",
      actorUuid: "Actor.npc1",
      changes: [{ category: "hp", key: "hp.value", before: 50, after: 40 }],
    });
    const vm = buildHistoryViewModel(state, { authorized: false, isNpc: true });
    expect(vm.authorized).toBe(false);
    expect(vm.undoEntries).toEqual([]);
    expect(vm.redoEntries).toEqual([]);
    expect(vm.canUndo).toBe(false);
    expect(vm.storageLabel).toBe("");

    let pcState = recordResourceChange(createEmptyHistoryState("Actor.pc1"), {
      id: "h1",
      label: "First Hit",
      actorUuid: "Actor.pc1",
      timestamp: Date.UTC(2026, 5, 1, 21, 20, 22),
      changes: [{ category: "hp", key: "hp.value", before: 50, after: 36 }],
    });
    pcState = recordResourceChange(pcState, {
      id: "h2",
      label: "Second Hit",
      actorUuid: "Actor.pc1",
      timestamp: Date.UTC(2026, 5, 1, 21, 21, 0),
      changes: [{ category: "hp", key: "hp.value", before: 36, after: 28 }],
    });
    const pcVm = buildHistoryViewModel(pcState, { authorized: true, isNpc: false, actorName: "Valeros" });
    expect(pcVm.storageLabel).toBe("Saved on character");
    expect(pcVm.undoEntries[0]?.isTop).toBe(true);
    expect(pcVm.undoEntries[0]?.showJumpButton).toBe(false);
    expect(pcVm.undoEntries[1]?.showJumpButton).toBe(true);
    expect(pcVm.undoEntries[1]?.deltaTone).toBe("danger");
    expect(pcVm.undoEntries[1]?.isNegativeDelta).toBe(true);
    expect(pcVm.undoEntries[1]?.timeLabel).not.toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(pcVm.undoEntries[1]?.timeLabel.length).toBeGreaterThan(0);
  });

  it("UR-01: refuses world/user scoped settings (Zero-Wire GM privacy) and namespaces keys by worldId", async () => {
    for (const badScope of ["world", "user"] as const) {
      const badRuntime = createMockRuntime({ isGM: true, settingScope: badScope, worldId: "campaign-a" });
      const npc = createMockActor({ id: "sneaky-npc", uuid: "Actor.sneaky-npc", type: "npc", hp: 50 });

      const rec = await recordActorResourceChange(
        npc,
        { label: "Hidden Ambush", changes: [{ category: "hp", key: "hp.value", before: 60, after: 50 }] },
        { runtime: badRuntime },
      );
      expect(rec.ok).toBe(true);
      expect(badRuntime.game.settings!.set).not.toHaveBeenCalled();
      expect(badRuntime.game.settings!.get).not.toHaveBeenCalled();
      expect(badRuntime.settingsData.size).toBe(0);
      expect(npc.setFlag).not.toHaveBeenCalled();
    }

    const clientRuntimeA = createMockRuntime({ isGM: true, settingScope: "client", worldId: "world.one" });
    const npcA = createMockActor({ id: "lich", uuid: "Actor.lich", type: "npc", hp: 80 });
    await recordActorResourceChange(
      npcA,
      { label: "World One Hit", changes: [{ category: "hp", key: "hp.value", before: 90, after: 80 }] },
      { runtime: clientRuntimeA },
    );
    const map = clientRuntimeA.settingsData.get(`${RESOURCE_HISTORY_FLAG_SCOPE}.${GM_NPC_RESOURCE_HISTORY_SETTING}`) as Record<string, unknown>;
    const keyA = encodeHistoryStorageKey("Actor.lich", "world.one");
    const keyB = encodeHistoryStorageKey("Actor.lich", "world.two");
    expect(keyA).not.toBe(keyB);
    expect(keyA).not.toContain(".");
    expect(map[keyA]).toBeTruthy();
    expect(map[keyB]).toBeUndefined();
  });

  it("UR-02: serializes concurrent writes to distinct NPCs without losing updates in the GM client store", async () => {
    const gmRuntime = createMockRuntime({ isGM: true, settingScope: "client", worldId: "aoe-world", setDelayMs: 8 });
    const npc1 = createMockActor({ id: "goblin1", uuid: "Scene.s1.Token.t1.Actor.goblin1", type: "npc", hp: 12 });
    const npc2 = createMockActor({ id: "goblin2", uuid: "Scene.s1.Token.t2.Actor.goblin2", type: "npc", hp: 14 });

    await Promise.all([
      recordActorResourceChange(
        npc1,
        { id: "g1-hit", label: "Fireball Goblin 1", changes: [{ category: "hp", key: "hp.value", before: 20, after: 12 }] },
        { runtime: gmRuntime },
      ),
      recordActorResourceChange(
        npc2,
        { id: "g2-hit", label: "Fireball Goblin 2", changes: [{ category: "hp", key: "hp.value", before: 22, after: 14 }] },
        { runtime: gmRuntime },
      ),
    ]);

    const read1 = readActorResourceHistory(npc1, { runtime: gmRuntime });
    const read2 = readActorResourceHistory(npc2, { runtime: gmRuntime });
    expect(read1.state!.undoStack.map((e: { id: string }) => e.id)).toEqual(["g1-hit"]);
    expect(read2.state!.undoStack.map((e: { id: string }) => e.id)).toEqual(["g2-hit"]);
  });

  it("UR-03: rejects non-whitelisted HP keys, dot-path/prototype segments, and skips empty-change writes", async () => {
    const injected = minimizeHistoryEntry({
      label: "Forged Patch",
      actorUuid: "Actor.pc1",
      changes: [
        { category: "hp", key: "ac.normal.total", before: 15, after: 99 },
        { category: "hp", key: "hp.max", before: 40, after: 999 },
        { category: "spellSlot", key: "spell:bad:1", spellbook: "primary.evil", spellLevel: 1, before: 3, after: 9 },
        { category: "condition", key: "cond:bad", stateId: "__proto__", before: false, after: true },
        { category: "stance", key: "stance:bad", stateId: "constructor", before: false, after: true },
        { category: "buff", key: "buff:bad", itemId: "a.b", before: false, after: true },
      ],
    });
    expect(injected).toBeNull();

    const runtime = createMockRuntime({ isGM: false });
    const pc = createMockActor({ type: "character", isOwner: true, hp: 40 });
    const rec = await recordActorResourceChange(
      pc,
      { label: "No-op", changes: [{ category: "hp", key: "ac.normal.total", before: 10, after: 50 }] },
      { runtime },
    );
    expect(rec).toMatchObject({ ok: false, recorded: false, reason: "empty-changes" });
    expect(pc.updateCalls).toHaveLength(0);

    // Direct applicator boundary also refuses forged patches
    await applyPlannedResourcePatches(pc, [
      {
        change: { category: "hp", key: "ac.normal.total", before: 10, after: 99 },
        previousCurrent: 10,
        targetValue: 99,
        delta: 89,
        skippedVanishedPool: false,
      },
      {
        change: { category: "spellSlot", key: "spell:evil:1", spellbook: "primary.bad", spellLevel: 1, before: 1, after: 9 },
        previousCurrent: 1,
        targetValue: 9,
        delta: 8,
        skippedVanishedPool: false,
      },
    ]);
    expect(pc.updateCalls).toHaveLength(0);
  });

  it("UR-04: handles ActiveEffect hook signatures (effect.parent + 2nd-arg options) and collapses toggleStatusEffect", async () => {
    const runtime = createMockRuntime({ isGM: true });
    const pc = createMockActor({ id: "hero", uuid: "Actor.hero", type: "character", isOwner: true });
    const controller = registerResourceHistoryUI(runtime);
    const app = controller.open(pc);
    const renderSpy = vi.spyOn(app, "render");

    // Replay-tagged effect hook (2nd arg options) must NOT trigger refresh
    runtime.Hooks.emit("createActiveEffect", { parent: pc }, { [HISTORY_REPLAY_UPDATE_OPTION]: true }, "gm-1");
    runtime.Hooks.emit("deleteActiveEffect", { parent: pc }, { [HISTORY_REPLAY_UPDATE_OPTION]: true }, "gm-1");
    expect(renderSpy).not.toHaveBeenCalled();

    // Real effect mutation (2nd arg without replay flag) MUST trigger refresh
    runtime.Hooks.emit("createActiveEffect", { parent: pc }, {}, "gm-1");
    expect(renderSpy).toHaveBeenCalledTimes(1);
    controller.teardown();

    // Multi-step condition toggles without system.attributes.conditions collapse per stateId & tag replay
    const toggleActor = {
      id: "cond-hero",
      uuid: "Actor.cond-hero",
      system: { attributes: {} },
      items: [],
      toggleStatusEffect: vi.fn(async () => undefined),
      update: vi.fn(async () => undefined),
    };
    await applyPlannedResourcePatches(toggleActor, [
      {
        change: { category: "condition", key: "cond:shaken", stateId: "shaken", before: false, after: true },
        previousCurrent: false,
        targetValue: true,
        delta: null,
        skippedVanishedPool: false,
      },
      {
        change: { category: "condition", key: "cond:shaken", stateId: "shaken", before: true, after: false },
        previousCurrent: true,
        targetValue: false,
        delta: null,
        skippedVanishedPool: false,
      },
    ]);
    expect(toggleActor.toggleStatusEffect).toHaveBeenCalledTimes(1);
    expect(toggleActor.toggleStatusEffect).toHaveBeenCalledWith("shaken", {
      active: false,
      [HISTORY_REPLAY_UPDATE_OPTION]: true,
    });
  });

  it("UR-05: disposes header listeners on re-bind, checks activeElement/empty stack, and honors explicit isOwner: false", async () => {
    const makeInteractiveBtn = () => {
      const attrs = new Map<string, string>();
      const listeners = new Set<(...args: unknown[]) => unknown>();
      return {
        disabled: false,
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getAttribute: (k: string) => attrs.get(k),
        addEventListener: vi.fn((_type: string, fn: (...args: unknown[]) => unknown, opts?: { signal?: AbortSignal }) => {
          listeners.add(fn);
          opts?.signal?.addEventListener("abort", () => listeners.delete(fn), { once: true });
        }),
        removeEventListener: vi.fn((_type: string, fn: (...args: unknown[]) => unknown) => {
          listeners.delete(fn);
        }),
        listenerCount: () => listeners.size,
      };
    };

    const undoBtn = makeInteractiveBtn();
    const redoBtn = makeInteractiveBtn();
    const historyBtn = makeInteractiveBtn();
    const container = {
      querySelector: (sel: string) => {
        if (sel.includes("resource-undo")) return undoBtn;
        if (sel.includes("resource-redo")) return redoBtn;
        if (sel.includes("open-resource-history")) return historyBtn;
        return null;
      },
    };

    const runtime = createMockRuntime({ isGM: false, userId: "player-1" });
    const pc = createMockActor({ type: "character", isOwner: true, hp: 40 });
    const b1 = bindSheetResourceHistoryControls(container, pc, { runtime });
    expect(undoBtn.listenerCount()).toBe(1);
    const b2 = bindSheetResourceHistoryControls(container, pc, { runtime });
    expect(undoBtn.listenerCount()).toBe(1); // Re-binding did NOT stack duplicate listeners
    b2.dispose();
    b1.dispose();
    expect(undoBtn.listenerCount()).toBe(0);

    // Explicit isOwner: false overrides ownership map
    const deniedPc = createMockActor({ type: "character", isOwner: false, hp: 40 }) as MockActor & { ownership: Record<string, number> };
    deniedPc.ownership = { "player-1": 3 };
    expect(readActorResourceHistory(deniedPc, { runtime })).toMatchObject({ ok: false, denied: true, reason: "not-owner" });

    // Empty stack does NOT preventDefault
    const emptyPrevent = vi.fn();
    const emptyRes = await handleResourceHistoryKeydown(
      { ctrlKey: true, key: "z", target: { tagName: "DIV" }, preventDefault: emptyPrevent },
      { runtime, actor: pc },
    );
    expect(emptyRes.handled).toBe(false);
    expect(emptyPrevent).not.toHaveBeenCalled();

    // Focused document.activeElement blocks shortcut even when event.target is DIV
    await recordActorResourceChange(
      pc,
      { label: "Hit", changes: [{ category: "hp", key: "hp.value", before: 45, after: 40 }] },
      { runtime },
    );
    runtime.document.activeElement = { tagName: "INPUT" };
    const activeElPrevent = vi.fn();
    const activeElRes = await handleResourceHistoryKeydown(
      { ctrlKey: true, key: "z", target: { tagName: "DIV" }, preventDefault: activeElPrevent },
      { runtime, actor: pc },
    );
    expect(activeElRes.handled).toBe(false);
    expect(activeElPrevent).not.toHaveBeenCalled();
  });

  it("keeps resource-history.css strictly free of amber, yellow, gold, orange, or parchment colors", () => {
    const cssPath = path.resolve(process.cwd(), "css/next/resource-history.css");
    const css = fs.readFileSync(cssPath, "utf8");

    // Must support both light and dark themes
    expect(css).toContain(".pf1-next-resource-history-window");
    expect(css).toContain(".theme-dark");

    // Strip comments before checking color tokens/names
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toMatch(/--rh-/);
    expect(stripped).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(stripped).not.toMatch(/\brgba?\s*\(/i);
    expect(stripped).not.toMatch(/\bhsla?\s*\(/i);
    expect(stripped).not.toMatch(/999px/i);
    expect(stripped).not.toMatch(/\bopacity\s*:\s*0?\.\d+/i);
    expect(stripped).not.toMatch(/\b(amber|yellow|gold|orange|parchment|sepia)\b/i);

    // Every hex color must NOT fall into warm yellow/amber/orange/gold hue band
    const hexes = stripped.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    for (const hex of hexes) {
      const raw = hex.slice(1);
      const norm = raw.length === 3
        ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`
        : raw.slice(0, 6);
      const r = Number.parseInt(norm.slice(0, 2), 16);
      const g = Number.parseInt(norm.slice(2, 4), 16);
      const b = Number.parseInt(norm.slice(4, 6), 16);
      // Flag warm yellow/amber/gold/orange (high R, medium-to-high G, noticeably lower B)
      const isWarmYellowOrGold = r > 150 && g > 95 && r > b + 45 && g > b + 20;
      expect(isWarmYellowOrGold, `Disallowed warm hex ${hex} in resource-history.css`).toBe(false);
    }
  });
});
