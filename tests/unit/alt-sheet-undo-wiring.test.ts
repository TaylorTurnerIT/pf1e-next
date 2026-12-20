import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readActorResourceHistory,
  undoActorResource,
  // @ts-expect-error Wave-1 .mjs module intentionally has no sibling .d.mts file yet.
} from "../../module/applications/ux-next/alt-resource-history-app.mjs";
import {
  GM_NPC_RESOURCE_HISTORY_SETTING,
  HISTORY_REPLAY_UPDATE_OPTION,
  RESOURCE_HISTORY_FLAG_KEY,
  RESOURCE_HISTORY_FLAG_SCOPE,
  encodeHistoryStorageKey,
} from "../../module/ux-next/history/resource-history-engine";

const ROOT = path.resolve(__dirname, "../..");

const ORIGINAL_GAME = (globalThis as { game?: unknown }).game;
const ORIGINAL_UI = (globalThis as { ui?: unknown }).ui;
const ORIGINAL_WINDOW = (globalThis as { window?: unknown }).window;
const ORIGINAL_FOUNDRY = (globalThis as { foundry?: unknown }).foundry;

afterEach(() => {
  (globalThis as { game?: unknown }).game = ORIGINAL_GAME;
  (globalThis as { ui?: unknown }).ui = ORIGINAL_UI;
  (globalThis as { window?: unknown }).window = ORIGINAL_WINDOW;
  (globalThis as { foundry?: unknown }).foundry = ORIGINAL_FOUNDRY;
});

function setupGlobals(options: {
  isGM?: boolean;
  userId?: string;
  userName?: string;
  settingScope?: "client" | "world" | "user";
  worldId?: string;
} = {}) {
  const settingsData = new Map<string, unknown>();
  const settingMeta = new Map<string, { scope: string }>();
  const fullSettingKey = `${RESOURCE_HISTORY_FLAG_SCOPE}.${GM_NPC_RESOURCE_HISTORY_SETTING}`;
  settingMeta.set(fullSettingKey, { scope: options.settingScope ?? "client" });

  const warn = vi.fn();
  const info = vi.fn();
  const settingsGet = vi.fn((scope: string, key: string) => settingsData.get(`${scope}.${key}`));
  const settingsSet = vi.fn(async (scope: string, key: string, value: unknown) => {
    settingsData.set(`${scope}.${key}`, value);
  });

  (globalThis as { ui?: unknown }).ui = { notifications: { warn, info } };
  (globalThis as { window?: unknown }).window = { innerWidth: 1280, innerHeight: 800 };
  (globalThis as { game?: unknown }).game = {
    user: {
      id: options.userId ?? (options.isGM ? "gm-1" : "player-1"),
      name: options.userName ?? (options.isGM ? "GM" : "Player"),
      isGM: options.isGM === true,
    },
    world: { id: options.worldId ?? "test-world" },
    actors: new Map(),
    combat: { round: 2, turn: 1 },
    settings: {
      settings: settingMeta,
      get: settingsGet,
      set: settingsSet,
    },
  };
  (globalThis as { foundry?: unknown }).foundry = {
    applications: {
      api: {
        ApplicationV2: class {},
        HandlebarsApplicationMixin: (Base: new (...args: unknown[]) => object) => Base,
      },
    },
    utils: {
      mergeObject: (a: Record<string, unknown>, b: Record<string, unknown>) => ({ ...a, ...b }),
      getProperty: () => undefined,
      setProperty: () => undefined,
    },
  };

  return { warn, info, settingsData, settingsGet, settingsSet };
}

interface MockItem {
  id: string;
  name: string;
  type: string;
  system: Record<string, unknown>;
  update: ReturnType<typeof vi.fn>;
  setActive?: ReturnType<typeof vi.fn>;
}

function createMockActor(options: {
  id?: string;
  type?: string;
  name?: string;
  isOwner?: boolean;
  items?: MockItem[];
  initialFlags?: Record<string, unknown>;
} = {}) {
  const id = options.id ?? "actor-1";
  const flags: Record<string, Record<string, unknown>> = {
    [RESOURCE_HISTORY_FLAG_SCOPE]: { ...(options.initialFlags ?? {}) },
  };
  const items = new Map<string, MockItem>();
  for (const item of options.items ?? []) {
    items.set(item.id, item);
  }

  const updateCalls: Array<{ data: Record<string, unknown>; opts: Record<string, unknown> }> = [];

  const applyDotPath = (target: Record<string, unknown>, dotPath: string, value: unknown) => {
    const parts = dotPath.split(".");
    let cur = target;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]!;
      if (!cur[part] || typeof cur[part] !== "object") cur[part] = {};
      cur = cur[part] as Record<string, unknown>;
    }
    const last = parts[parts.length - 1]!;
    if (value && typeof value === "object" && "value" in (value as Record<string, unknown>) && (value as { _replace?: boolean })._replace) {
      cur[last] = (value as { value: unknown }).value;
    }
    else {
      cur[last] = value;
    }
  };

  const actor = {
    id,
    uuid: `Actor.${id}`,
    name: options.name ?? "Test Actor",
    type: options.type ?? "character",
    isOwner: options.isOwner ?? true,
    flags,
    system: {
      traits: { size: { base: "med", value: 4 } },
      abilities: { str: { mod: 2, value: 14, total: 14 }, dex: { mod: 2, value: 14, total: 14 } },
      attributes: { bab: { total: 4 }, cmd: { total: 16, flatFootedTotal: 14 } },
    },
    items,
    updateCalls,
    getFlag(scope: string, key: string) {
      return flags[scope]?.[key];
    },
    setFlag: vi.fn(async (scope: string, key: string, value: unknown) => {
      if (!flags[scope]) flags[scope] = {};
      flags[scope][key] = value;
    }),
    update: vi.fn(async (data: Record<string, unknown>, opts: Record<string, unknown> = {}) => {
      updateCalls.push({ data, opts });
      for (const [k, v] of Object.entries(data)) {
        applyDotPath(actor as unknown as Record<string, unknown>, k, v);
      }
      return actor;
    }),
    updateEmbeddedDocuments: vi.fn(async (_docType: string, updates: Array<Record<string, unknown>>) => {
      for (const patch of updates) {
        const itemId = String(patch._id ?? "");
        const item = items.get(itemId);
        if (!item) continue;
        for (const [k, v] of Object.entries(patch)) {
          if (k === "_id") continue;
          applyDotPath(item as unknown as Record<string, unknown>, k, v);
        }
      }
      return updates;
    }),
  };

  return actor;
}

function createMockItem(overrides: Partial<MockItem> & { id: string; name: string; type: string; system: Record<string, unknown> }): MockItem {
  const item: MockItem = {
    ...overrides,
    update: vi.fn(async (data: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(data)) {
        const parts = k.split(".");
        let cur: Record<string, unknown> = item as unknown as Record<string, unknown>;
        for (let i = 0; i < parts.length - 1; i++) {
          const part = parts[i]!;
          if (!cur[part] || typeof cur[part] !== "object") cur[part] = {};
          cur = cur[part] as Record<string, unknown>;
        }
        cur[parts[parts.length - 1]!] = v;
      }
      return item;
    }),
  };
  return item;
}

function createInteractiveButton() {
  const attrs = new Map<string, string>();
  const listeners = new Set<(...args: unknown[]) => unknown>();
  return {
    disabled: false,
    setAttribute: vi.fn((k: string, v: string) => attrs.set(k, v)),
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
}

async function makeSheetClass(superOnChange = vi.fn(async (_ev: unknown, _target: unknown) => true)) {
  const mixinModPath = "../../module/applications/actor/alt-sheet-mixin.mjs";
  const { AltSheetMixin } = (await import(mixinModPath)) as {
    AltSheetMixin: (Base: unknown) => unknown;
  };
  class DummyBase {
    static PARTS = {};
    actor: Record<string, unknown>;
    element: Record<string, unknown> | null = null;
    constructor(actor: Record<string, unknown>) {
      this.actor = actor;
    }
    render = vi.fn();
    async _prepareContext() {
      return { system: this.actor.system, editable: true, play: true };
    }
    async _preparePartContext(_partId: string, context: Record<string, unknown>) {
      return context;
    }
    async _onChange(ev: unknown, target: unknown) {
      return superOnChange(ev, target);
    }
    _onRender() {}
    _onClose() {}
  }

  return AltSheetMixin(DummyBase) as unknown as {
    new (actor: Record<string, unknown>): Record<string, unknown> & {
      element: Record<string, unknown> | null;
      _prepareContext: (opts?: unknown) => Promise<{ pf1Next: { showResourceHistoryControls: boolean } }>;
      _onRender: (ctx: Record<string, unknown>, opts?: unknown) => void;
      _onClose: (opts?: unknown) => void;
      _onChange: (ev: unknown, target: unknown) => Promise<unknown>;
    };
    DEFAULT_OPTIONS: {
      actions: Record<string, (this: Record<string, unknown>, ev: unknown, target: unknown) => Promise<unknown> | unknown>;
    };
  };
}

describe("Alt Sheet Undo/Redo Header Wiring & Automatic Mutation Recording", () => {
  it("gates .pf1alt-resource-history-controls strictly in alt-sheet.hbs with accessible buttons, sidebar placement, and data-actor-uuid", () => {
    const hbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/alt-sheet.hbs"), "utf8");
    expect(hbs).toContain('{{#if actor.uuid}} data-actor-uuid="{{actor.uuid}}"{{/if}}');

    const sidebarOpenIdx = hbs.indexOf('<div class="sidebar-body">');
    const gateStart = hbs.indexOf("{{#if pf1Next.showResourceHistoryControls}}");
    expect(sidebarOpenIdx).toBeGreaterThan(-1);
    expect(gateStart).toBeGreaterThan(sidebarOpenIdx);
    const gateEnd = hbs.indexOf("{{/if}}", gateStart);
    expect(gateEnd).toBeGreaterThan(gateStart);

    const gatedBlock = hbs.slice(gateStart, gateEnd);
    expect(gatedBlock).toContain('class="pf1alt-resource-history-controls pf1alt-next-header-tools noflex"');
    expect(gatedBlock).toContain('role="group"');
    expect(gatedBlock).toContain('aria-label="Resource History"');
    expect(gatedBlock).toContain("data-action='resource-undo'");
    expect(gatedBlock).toContain("data-action='resource-redo'");
    expect(gatedBlock).toContain("data-action='open-resource-history'");
  });

  it("sets pf1Next.showResourceHistoryControls accurately across PC/NPC and owner/GM/read-only combinations", async () => {
    setupGlobals({ isGM: false });
    const Mixed = await makeSheetClass();

    const check = async (actorOpts: Parameters<typeof createMockActor>[0], isGM: boolean, ctxOverrides: Record<string, unknown> = {}) => {
      setupGlobals({ isGM });
      const actor = createMockActor(actorOpts);
      const sheet = new Mixed(actor);
      const origPrepare = Object.getPrototypeOf(Object.getPrototypeOf(sheet))._prepareContext;
      if (Object.keys(ctxOverrides).length > 0) {
        (sheet as unknown as Record<string, unknown>).actor = actor;
        Object.getPrototypeOf(Object.getPrototypeOf(sheet))._prepareContext = async () => ({
          system: actor.system,
          ...ctxOverrides,
        });
      }
      try {
        const ctx = await sheet._prepareContext({});
        return ctx.pf1Next.showResourceHistoryControls;
      }
      finally {
        Object.getPrototypeOf(Object.getPrototypeOf(sheet))._prepareContext = origPrepare;
      }
    };

    expect(await check({ type: "character", isOwner: true }, false)).toBe(true);
    expect(await check({ type: "character", isOwner: true }, true)).toBe(true);
    expect(await check({ type: "character", isOwner: false }, false)).toBe(false);
    expect(await check({ type: "npc", isOwner: true }, true)).toBe(true);
    // Non-GM player on NPC MUST remain strictly false even when isOwner: true
    expect(await check({ type: "npc", isOwner: true }, false)).toBe(false);
    expect(await check({ type: "npc", isOwner: false }, false)).toBe(false);
    // Read-only PC sheet suppresses controls
    expect(await check({ type: "character", isOwner: true }, false, { editable: false, play: false })).toBe(false);
  });

  it("binds header controls on _onRender and disposes cleanly on re-render and _onClose with zero listener stacking", async () => {
    setupGlobals({ isGM: false });
    const Mixed = await makeSheetClass();
    const pc = createMockActor({ type: "character", isOwner: true });
    const sheet = new Mixed(pc);

    const undoBtn = createInteractiveButton();
    const redoBtn = createInteractiveButton();
    const historyBtn = createInteractiveButton();
    const controlsEl = {
      querySelector: (sel: string) => {
        if (sel.includes("resource-undo")) return undoBtn;
        if (sel.includes("resource-redo")) return redoBtn;
        if (sel.includes("open-resource-history")) return historyBtn;
        return null;
      },
    };

    sheet.element = {
      addEventListener: vi.fn(),
      querySelector: (sel: string) => (sel === ".pf1alt-resource-history-controls" ? controlsEl : null),
      querySelectorAll: () => [],
    };

    sheet._onRender({}, {});
    expect(undoBtn.listenerCount()).toBe(1);
    expect(redoBtn.listenerCount()).toBe(1);
    expect(historyBtn.listenerCount()).toBe(1);

    // Re-render must dispose previous binding and avoid stacking duplicate listeners
    sheet._onRender({}, {});
    expect(undoBtn.listenerCount()).toBe(1);
    expect(redoBtn.listenerCount()).toBe(1);
    expect(historyBtn.listenerCount()).toBe(1);

    // Closing the sheet must dispose all active listeners
    sheet._onClose({});
    expect(undoBtn.listenerCount()).toBe(0);
    expect(redoBtn.listenerCount()).toBe(0);
    expect(historyBtn.listenerCount()).toBe(0);
  });

  it("records reversible history for quantity, spell prepare, buff toggle, and stance toggle while skipping zero-delta, replay, and unowned mutations", async () => {
    setupGlobals({ isGM: false });
    const arrows = createMockItem({ id: "arrows-1", name: "Arrows", type: "loot", system: { quantity: 10 } });
    const spell = createMockItem({
      id: "sp-fb",
      name: "Fireball",
      type: "spell",
      system: { level: 3, profile: "primary", preparation: { value: 1, max: 2 } },
    });
    const haste = createMockItem({ id: "buff-haste", name: "Haste", type: "buff", system: { active: false } });

    const pc = createMockActor({
      type: "character",
      isOwner: true,
      items: [arrows, spell, haste],
      initialFlags: { activeStances: ["self:mode:fighting-defensively"] },
    });

    const superOnChange = vi.fn(async (_ev: unknown, target: unknown) => {
      const t = target as { dataset?: { for?: string }; checked?: boolean };
      if (t.dataset?.for === "item.buff-haste.active" && typeof t.checked === "boolean") {
        haste.system.active = t.checked;
      }
      return true;
    });
    const Mixed = await makeSheetClass(superOnChange);
    const sheet = new Mixed(pc);
    const actions = Mixed.DEFAULT_OPTIONS.actions;

    // 1. Quantity adjustment (-2 Arrows: 10 -> 8)
    await actions.playAdjustQuantity!.call(sheet, {}, { dataset: { itemId: "arrows-1", quantity: "-2" } });
    // Zero-delta adjustment (clamp at 0 on empty) must NOT record
    const emptyItem = createMockItem({ id: "flask-0", name: "Empty Flask", type: "consumable", system: { quantity: 0 } });
    pc.items.set("flask-0", emptyItem);
    await actions.playAdjustQuantity!.call(sheet, {}, { dataset: { itemId: "flask-0", quantity: "-1" } });

    // 2. Spell preparation adjustment (+1 Fireball: 1 -> 2)
    await actions.playAdjustPrepare!.call(sheet, {}, { dataset: { itemId: "sp-fb", delta: "1" } });
    // Already at max (2 -> 2) must NOT record
    await actions.playAdjustPrepare!.call(sheet, {}, { dataset: { itemId: "sp-fb", delta: "1" } });

    // 3. Buff active toggle via _onChange (Haste: false -> true)
    await sheet._onChange({}, { dataset: { for: "item.buff-haste.active" }, type: "checkbox", checked: true });
    // Unchanged state (true -> true) must NOT record
    await sheet._onChange({}, { dataset: { for: "item.buff-haste.active" }, type: "checkbox", checked: true });

    // 4. Stance toggle with exclusivity (Total Defense disables Fighting Defensively)
    await actions.toggleStance!.call(sheet, {}, {
      dataset: { option: "self:mode:total-defense" },
      textContent: "Total Defense",
    });

    // 5. Replay-tagged mutation must NOT record
    await actions.playAdjustQuantity!.call(
      sheet,
      { [HISTORY_REPLAY_UPDATE_OPTION]: true },
      { dataset: { itemId: "arrows-1", quantity: "1" } },
    );

    const history = readActorResourceHistory(pc, { runtime: globalThis });
    expect(history.ok).toBe(true);
    expect(history.state?.undoStack).toHaveLength(4);

    const [qtyEntry, prepEntry, buffEntry, stanceEntry] = history.state!.undoStack;
    expect(qtyEntry!.changes[0]).toMatchObject({
      category: "ammo",
      itemId: "arrows-1",
      before: 10,
      after: 8,
    });
    expect(prepEntry!.changes[0]).toMatchObject({
      category: "spellSlot",
      itemId: "sp-fb",
      spellbook: "primary",
      spellLevel: 3,
      slotField: "prepared",
      before: 1,
      after: 2,
    });
    expect(buffEntry!.changes[0]).toMatchObject({
      category: "buff",
      itemId: "buff-haste",
      before: false,
      after: true,
    });
    expect(stanceEntry!.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({
        category: "stance",
        stateId: "self:mode:fighting-defensively",
        before: true,
        after: false,
      }),
      expect.objectContaining({
        category: "stance",
        stateId: "self:mode:total-defense",
        before: false,
        after: true,
      }),
    ]));

    // Verify undo reverses stance toggle with replay flag and restores previous active stance
    const undoStance = await undoActorResource(pc, { runtime: globalThis });
    expect(undoStance.ok).toBe(true);
    expect(pc.getFlag("pf1-next", "activeStances")).toEqual(["self:mode:fighting-defensively"]);
    const lastActorUpdate = pc.updateCalls[pc.updateCalls.length - 1]!;
    expect(lastActorUpdate.opts[HISTORY_REPLAY_UPDATE_OPTION]).toBe(true);

    // Undo buff toggle restores Haste to inactive with replay flag
    const undoBuff = await undoActorResource(pc, { runtime: globalThis });
    expect(undoBuff.ok).toBe(true);
    expect(haste.system.active).toBe(false);
    expect(haste.update).toHaveBeenCalledWith(
      { "system.active": false },
      { [HISTORY_REPLAY_UPDATE_OPTION]: true },
    );

    // Undo spell prep entry must revert embedded spell.system.preparation.value with zero actor spellbook corruption or false drift
    const undoPrep = await undoActorResource(pc, { runtime: globalThis });
    expect(undoPrep.ok).toBe(true);
    expect(undoPrep.warningMessage).toBeNull();
    expect((spell.system.preparation as { value: number }).value).toBe(1);
    expect(spell.update).toHaveBeenCalledWith(
      { "system.preparation.value": 1 },
      { [HISTORY_REPLAY_UPDATE_OPTION]: true },
    );
    expect((pc.system.attributes as Record<string, unknown>).spells).toBeUndefined();

    arrows.system.quantity = 8;
    const undoQty = await undoActorResource(pc, { runtime: globalThis });
    expect(undoQty.ok).toBe(true);
    expect(arrows.system.quantity).toBe(10);
    expect(arrows.update).toHaveBeenCalledWith(
      { "system.quantity": 10 },
      { [HISTORY_REPLAY_UPDATE_OPTION]: true },
    );

    // Unowned actor denies and never records
    pc.isOwner = false;
    const beforeCount = readActorResourceHistory(pc, { runtime: globalThis }).state?.undoStack.length ?? 0;
    await actions.playAdjustQuantity!.call(sheet, {}, { dataset: { itemId: "arrows-1", quantity: "-1" } });
    await actions.toggleStance!.call(sheet, {}, { dataset: { option: "self:mode:power-attack" } });
    expect(beforeCount).toBe(0);
    expect(pc.flags[RESOURCE_HISTORY_FLAG_SCOPE]?.[RESOURCE_HISTORY_FLAG_KEY]).toBeDefined();
    expect((pc.flags[RESOURCE_HISTORY_FLAG_SCOPE]?.[RESOURCE_HISTORY_FLAG_KEY] as { undoStack: unknown[] }).undoStack).toHaveLength(0);
  });

  it("records GM play-mode buff toggles and NPC edits exclusively in client-scoped GM store without touching npc.flags", async () => {
    const { settingsData, settingsSet } = setupGlobals({ isGM: true, settingScope: "client", worldId: "gm-world" });
    const bolts = createMockItem({ id: "bolts-1", name: "Bolts", type: "loot", system: { quantity: 20 } });
    const shieldBuff = createMockItem({
      id: "buff-shield",
      name: "Shield",
      type: "buff",
      system: { active: false },
      setActive: vi.fn(async (next: boolean) => {
        shieldBuff.system.active = next;
      }),
    });
    const npc = createMockActor({
      id: "npc-goblin",
      type: "npc",
      isOwner: true,
      items: [bolts, shieldBuff],
    });

    const Mixed = await makeSheetClass();
    const sheet = new Mixed(npc);
    const actions = Mixed.DEFAULT_OPTIONS.actions;

    await actions.playAdjustQuantity!.call(sheet, {}, { dataset: { itemId: "bolts-1", quantity: "-1" } });
    await actions.playToggleBuff!.call(sheet, {}, { dataset: { itemId: "buff-shield" } });

    expect(npc.flags[RESOURCE_HISTORY_FLAG_SCOPE]?.[RESOURCE_HISTORY_FLAG_KEY]).toBeUndefined();
    expect(npc.setFlag).not.toHaveBeenCalledWith(RESOURCE_HISTORY_FLAG_SCOPE, RESOURCE_HISTORY_FLAG_KEY, expect.anything());
    expect(settingsSet).toHaveBeenCalled();

    const storedMap = settingsData.get(`${RESOURCE_HISTORY_FLAG_SCOPE}.${GM_NPC_RESOURCE_HISTORY_SETTING}`) as Record<string, { undoStack: unknown[] }>;
    const key = encodeHistoryStorageKey("Actor.npc-goblin", "gm-world");
    expect(storedMap[key]?.undoStack).toHaveLength(2);

    // Non-GM player on NPC (even with isOwner: true) must NOT record or read NPC history
    setupGlobals({ isGM: false });
    await actions.playAdjustQuantity!.call(sheet, {}, { dataset: { itemId: "bolts-1", quantity: "-1" } });
    expect(readActorResourceHistory(npc, { runtime: globalThis })).toMatchObject({ ok: false, denied: true, reason: "gm-only" });
    expect(npc.flags[RESOURCE_HISTORY_FLAG_SCOPE]?.[RESOURCE_HISTORY_FLAG_KEY]).toBeUndefined();
  });

  it("swallows resource history persistence errors without blocking sheet mutations", async () => {
    setupGlobals({ isGM: false });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const potion = createMockItem({ id: "pot-1", name: "Potion", type: "consumable", system: { quantity: 3 } });
    const pc = createMockActor({ type: "character", isOwner: true, items: [potion] });
    pc.update.mockRejectedValueOnce(new Error("history write failed"));

    const Mixed = await makeSheetClass();
    const sheet = new Mixed(pc);
    await Mixed.DEFAULT_OPTIONS.actions.playAdjustQuantity!.call(sheet, {}, { dataset: { itemId: "pot-1", quantity: "-1" } });

    expect(potion.system.quantity).toBe(2);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("Resource history recording failed"),
      expect.any(Error),
    );
    warnSpy.mockRestore();
  });
});
