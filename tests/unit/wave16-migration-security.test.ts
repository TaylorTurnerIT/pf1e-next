import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error .mjs runtime module without bundled .d.ts
import { LEGACY_SYSTEM_ID, MIGRATION_SCHEMA_VERSION, SYSTEM_ID } from "../../module/const.mjs";
import {
  canRollbackDocument,
  copyLegacyPf1FlagsToNext,
  importPf1Actor,
  importPf1Item,
  importPf1World,
  importStatblockLibraryEntry,
  rollbackImportedDocument,
  rollbackImportedWorld,
} from "../../module/compat/pf1-importer";
import {
  acquireGmWriterLease,
  clearGmWriterStateForTests,
  isActiveGmRuntime,
  isGmWriterLeaseActive,
  releaseGmWriterLease,
  withExclusiveGmWriter,
} from "../../module/ux-next/gm-writer";
import {
  clearLockStateForTests,
  getActorLockKey,
  withActorLock,
  withCardLock,
  withOrderedLocks,
} from "../../module/ux-next/actor-lock";
import {
  COMBAT_TURN_PARK_EVENT_TYPE,
  handleCombatTurnParkSocketMessage,
  requestGmCombatTurnParkAction,
  withCombatTurnParkLock,
} from "../../module/ux-next/combat-turn-park-socket";

vi.mock("@app/migration/migration-dialog.mjs", () => ({
  MigrationDialog: { initialize: vi.fn(async () => {}) },
}));

function getProperty(obj: Record<string, unknown>, keyPath: string): unknown {
  return keyPath.split(".").reduce<unknown>((acc, part) => {
    if (acc === null || acc === undefined || typeof acc !== "object") return undefined;
    return (acc as Record<string, unknown>)[part];
  }, obj);
}

function setProperty(obj: Record<string, unknown>, keyPath: string, value: unknown): boolean {
  const parts = keyPath.split(".");
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i]!;
    if (cur[part] === undefined || cur[part] === null || typeof cur[part] !== "object") {
      cur[part] = {};
    }
    cur = cur[part] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]!] = value;
  return true;
}

function isEmpty(obj: unknown): boolean {
  if (obj === null || obj === undefined) return true;
  if (typeof obj !== "object") return false;
  return Object.keys(obj).length === 0;
}

function isNewerVersion(v1: string, v0: string): boolean {
  const parse = (v: string) => String(v).split("-")[0]!.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(v1);
  const b = parse(v0);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av > bv;
  }
  return false;
}

function stubFoundryMigrationGlobals() {
  const _del = Symbol("delete");
  const settingsSet = vi.fn(async () => undefined);
  const capturedBatches: Array<Array<Record<string, any>>> = [];
  const modifyBatch = vi.fn(async (ops?: unknown) => {
    if (Array.isArray(ops)) {
      capturedBatches.push(ops.map((op) => ({ ...op, updates: op.updates ? structuredClone(op.updates) : undefined })));
    }
    return [];
  });
  const callOldHook = vi.fn();
  const callAll = vi.fn();
  const notifications = {
    info: vi.fn(() => ({ id: "n-info", update: vi.fn() })),
    warn: vi.fn(() => "n-warn"),
    error: vi.fn(() => "n-err"),
    success: vi.fn(() => "n-ok"),
    remove: vi.fn(),
  };

  class MockItem {
    id?: string;
    name?: string;
    type?: string;
    img?: string;
    system: Record<string, unknown>;
    flags: Record<string, unknown>;
    effects: Array<Record<string, unknown>>;
    parent: unknown;
    pack: unknown;
    actor: unknown;
    constructor(data: Record<string, unknown>) {
      this.id = data._id as string | undefined;
      this.name = data.name as string | undefined;
      this.type = data.type as string | undefined;
      this.img = data.img as string | undefined;
      this.system = (data.system as Record<string, unknown>) ?? {};
      this.flags = (data.flags as Record<string, unknown>) ?? {};
      this.effects = (data.effects as Array<Record<string, unknown>>) ?? [];
    }
    toObject() {
      return structuredClone({
        _id: this.id,
        name: this.name,
        type: this.type,
        img: this.img,
        system: this.system,
        flags: this.flags,
        effects: this.effects,
      });
    }
  }
  Object.assign(MockItem, { implementation: MockItem });

  const foundryMock = {
    utils: {
      isNewerVersion,
      getProperty,
      setProperty,
      deepClone: <T>(v: T): T => structuredClone(v),
      isEmpty,
      mergeObject: (target: Record<string, unknown>, source: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(source)) {
          if (k.includes(".")) setProperty(target, k, v);
          else target[k] = v;
        }
        return target;
      },
      logCompatibilityWarning: vi.fn(),
    },
    abstract: {
      EmbeddedCollection: class EmbeddedCollection {},
    },
    documents: {
      modifyBatch,
    },
    data: {
      operators: {
        ForcedReplacement: class ForcedReplacement {},
      },
    },
  };

  const gameMock: Record<string, any> = {
    system: {
      id: SYSTEM_ID,
      version: "0.1.0-alpha.1",
      documentTypes: {
        Actor: { character: {}, npc: {} },
        Item: { class: {}, equipment: {}, weapon: {}, feat: {}, buff: {}, loot: {}, skill: {}, container: {} },
      },
    },
    user: { isGM: true },
    users: { activeGM: { isSelf: true } },
    actors: Object.assign([], { size: 0, invalidDocumentIds: new Set<string>() }),
    items: Object.assign([], { size: 0, invalidDocumentIds: new Set<string>() }),
    scenes: Object.assign([], { size: 0, invalidDocumentIds: new Set<string>() }),
    messages: Object.assign([], { size: 0, invalidDocumentIds: new Set<string>() }),
    packs: Object.assign([], {
      get: vi.fn(() => undefined),
      filter: (fn: (p: any) => boolean) => [].filter(fn),
    }),
    settings: {
      get: vi.fn((ns: string, key: string) => {
        if (ns === SYSTEM_ID && key === "systemMigrationVersion") return "0.0.0";
        if (ns === SYSTEM_ID && key === "skills") return { background: false };
        return undefined;
      }),
      set: settingsSet,
      storage: { get: () => [] },
    },
  };

  const configMock = {
    Actor: {
      dataModels: {
        character: { pruneData: vi.fn() },
        npc: { pruneData: vi.fn() },
      },
    },
    Item: {
      dataModels: {
        class: { pruneData: vi.fn(), metadata: { isPhysical: false } },
        equipment: { pruneData: vi.fn(), metadata: { isPhysical: true } },
        weapon: { pruneData: vi.fn(), metadata: { isPhysical: true } },
        feat: { pruneData: vi.fn(), metadata: { isPhysical: false } },
        buff: { pruneData: vi.fn(), metadata: { isPhysical: false } },
        loot: { pruneData: vi.fn(), metadata: { isPhysical: true } },
        skill: { pruneData: vi.fn(), metadata: { isPhysical: false } },
        container: { pruneData: vi.fn(), metadata: { isPhysical: true } },
      },
    },
  };

  vi.stubGlobal("foundry", foundryMock);
  vi.stubGlobal("game", gameMock);
  vi.stubGlobal("ui", { notifications });
  vi.stubGlobal("Hooks", { callAll });
  vi.stubGlobal("CONFIG", configMock);
  vi.stubGlobal("Item", MockItem);
  vi.stubGlobal("CONST", { SORT_INTEGER_DENSITY: 100000, ACTIVE_EFFECT_SHOW_ICON: { ALWAYS: 1, CONDITIONAL: 2 } });
  vi.stubGlobal("_del", _del);
  vi.stubGlobal("_replace", (v: unknown) => v);
  vi.stubGlobal("_loc", (s: string) => s);

  return {
    _del,
    settingsSet,
    modifyBatch,
    capturedBatches,
    callOldHook,
    callAll,
    notifications,
    gameMock,
    MockItem,
  };
}

describe("Wave 16A — Migration Crashes, Penalty Integrity, XSS & World-Swap Parity", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("handles frozen ESM migrations namespace, resets isMigrating in finally, gates systemMigrationVersion on zero errors, and fixes hook typos", async () => {
    const env = stubFoundryMigrationGlobals();
    // @ts-expect-error .mjs runtime module
    const migrationMod = await import("../../module/migration/migration.mjs");
    // @ts-expect-error .mjs runtime module
    const worldMod = await import("../../module/migration/world-migration.mjs");

    let observedMidMigration = false;
    const migrateActorsSpy = vi.fn(async ({ _state }: { _state: any }) => {
      observedMidMigration = migrationMod.getIsMigrating() && migrationMod.migrationState.isMigrating;
      // Record a document-level error to verify version stamping is skipped
      const cat = _state.createCategory("actors", "Actors", true);
      cat.recordError({ name: "Broken Actor" }, new Error("Actor migration error"));
    });

    // Freeze pf1.migrations to simulate an immutable ES module namespace object!
    const frozenMigrations = Object.freeze({
      ...migrationMod,
      check: vi.fn(() => ({ need: true, from: "11.8" })),
      settings: { migrate: vi.fn(async () => {}) },
      world: {
        migrateActors: migrateActorsSpy,
        migrateItems: vi.fn(async () => {}),
        migrateScenes: vi.fn(async () => {}),
      },
      chat: { migrate: vi.fn(async () => {}) },
      migrateCompendiums: vi.fn(async () => {}),
    });

    vi.stubGlobal("pf1", {
      utils: {
        yieldRender: vi.fn(async () => {}),
        internal: { callOldHook: env.callOldHook },
      },
      migrations: frozenMigrations,
    });

    // Must NOT throw TypeError on frozen namespace, must flip isMigrating true -> false, and must NOT stamp version on errors!
    await expect(worldMod.migrate({ from: "11.8", dialog: false })).resolves.toBeUndefined();
    expect(observedMidMigration).toBe(true);
    expect(migrationMod.getIsMigrating()).toBe(false);
    expect(migrationMod.migrationState.isMigrating).toBe(false);
    expect(env.settingsSet).not.toHaveBeenCalledWith(SYSTEM_ID, "systemMigrationVersion", MIGRATION_SCHEMA_VERSION);
    expect(env.notifications.warn).toHaveBeenCalledWith("PF1.Migration.EndWithErrors", expect.any(Object));

    // Also verify rejected sub-migration resets isMigrating in finally and blocks stamping
    migrateActorsSpy.mockRejectedValueOnce(new Error("Actor sub-migration crashed"));
    await expect(worldMod.migrate({ from: "11.8", dialog: false })).resolves.toBeUndefined();
    expect(migrationMod.getIsMigrating()).toBe(false);
    expect(env.settingsSet).not.toHaveBeenCalledWith(SYSTEM_ID, "systemMigrationVersion", MIGRATION_SCHEMA_VERSION);

    // Clean run with zero errors stamps systemMigrationVersion
    migrateActorsSpy.mockResolvedValueOnce(undefined);
    await worldMod.migrate({ from: "11.8", dialog: false });
    expect(migrationMod.getIsMigrating()).toBe(false);
    expect(env.settingsSet).toHaveBeenCalledWith(SYSTEM_ID, "systemMigrationVersion", MIGRATION_SCHEMA_VERSION);

    // Verify no misspelled "pf1.migation.finished" hook in migrateActors / migrateItems / migrateScenes
    env.callOldHook.mockClear();
    await worldMod.migrateActors({ dialog: null });
    await worldMod.migrateItems({ dialog: null });
    await worldMod.migrateScenes({ dialog: null });
    const hookNames = env.callOldHook.mock.calls.map((c) => c[1]);
    expect(hookNames).not.toContain("pf1.migation.finished");
    expect(hookNames.filter((h) => h === "pf1.migration.finished")).toHaveLength(3);
  });

  it("merges linked-charge resourceUpdates safely on actor-migration and null-guards migratedFor flags on unlinked tokens", async () => {
    const env = stubFoundryMigrationGlobals();
    // @ts-expect-error .mjs runtime module
    const actorMod = await import("../../module/migration/actor-migration.mjs");

    const childItem = new env.MockItem({
      _id: "child-1",
      name: "Ki Ability",
      type: "feat",
      system: { uses: {} },
      flags: { [SYSTEM_ID]: { migration: MIGRATION_SCHEMA_VERSION } },
    });
    const parentPool = new env.MockItem({
      _id: "pool-1",
      name: "Ki Pool",
      type: "feat",
      system: {
        tag: "kiPool",
        _pending: { charges: [{ uuid: ".Item.child-1" }] },
      },
      flags: { [SYSTEM_ID]: { migration: MIGRATION_SCHEMA_VERSION } },
    });

    vi.stubGlobal("fromUuid", vi.fn(async (uuid: string) => (uuid === ".Item.child-1" ? childItem : null)));
    vi.stubGlobal("pf1", {
      utils: { internal: { uniformUuid: (u: string) => u } },
      migrations: { moved: {} },
      models: {
        item: {
          SpellcastingModel: {
            fromActorData: () => [
              { type: "spellcasting", name: "Primary", system: { identifier: "primary", class: "wizard" } },
              { type: "feat", name: "Wizard Cantrips", system: { identifier: "cantrips" } },
            ],
          },
        },
      },
    });

    const unlinkedActor: any = {
      id: "actor-linked-1",
      uuid: "Scene.s1.Token.t1.Actor.actor-linked-1",
      name: "Unlinked Monk-Wizard",
      type: "character",
      parent: null,
      pack: null,
      token: { id: "t1" },
      items: [parentPool, childItem],
      itemTypes: {
        spellcasting: [{ _id: "sc-1", system: { identifier: "primary", class: "wizard" } }],
        spell: [{ system: { profile: "primary" } }],
        feat: [
          // Feat WITHOUT migratedFor flag -> previously crashed with TypeError reading f.class!
          { _id: "feat-no-flag", getFlag: () => undefined },
          { _id: "feat-matching", getFlag: (ns: string, k: string) => (ns === SYSTEM_ID && k === "migratedFor" ? { class: "wizard", identifier: "primary" } : undefined) },
        ],
      },
      effects: [],
      system: {
        traits: {},
        attributes: {},
        _pending: {
          spells: {
            primary: { class: "wizard", inUse: true },
          },
        },
      },
      flags: { [SYSTEM_ID]: { migration: MIGRATION_SCHEMA_VERSION } },
      toObject() {
        return structuredClone({
          _id: this.id,
          name: this.name,
          type: this.type,
          system: this.system,
          items: [parentPool.toObject(), childItem.toObject()],
          effects: [],
          flags: this.flags,
          prototypeToken: { flags: {} },
        });
      },
    };
    parentPool.parent = unlinkedActor;
    childItem.parent = unlinkedActor;

    const ops = await actorMod.migrate(unlinkedActor, { commit: false, marker: true });
    expect(Array.isArray(ops)).toBe(true);
    const allItemUpdates = ops
      .filter((op: any) => op.action === "update" && op.documentName === "Item")
      .flatMap((op: any) => op.updates);
    expect(allItemUpdates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ _id: "child-1", "system.uses.source": "kiPool" }),
        expect.objectContaining({ _id: "pool-1", system: expect.objectContaining({ _pending: expect.objectContaining({ charges: env._del }) }) }),
        expect.objectContaining({ _id: "feat-matching" }),
      ]),
    );
  });

  it("preserves non-ability penalty targets, converts ABILITY_KEYS penalties, merges supplements, rewrites pf1 paths/UUIDs, and fixes armor.material", async () => {
    const env = stubFoundryMigrationGlobals();
    // @ts-expect-error .mjs runtime module
    const itemMod = await import("../../module/migration/item-migration.mjs");
    // @ts-expect-error .mjs runtime module
    const dataMod = await import("../../module/migration/migration-data.mjs");

    vi.stubGlobal("pf1", {
      utils: { internal: { uniformUuid: (u: string) => u } },
      migrations: { moved: dataMod.moved, assets: dataMod.movedAssets },
    });

    // 1. Penalty target boundary: non-ability targets MUST NOT become *Pen; all 6 ABILITY_KEYS MUST become *Pen
    const penaltyItem = new env.MockItem({
      _id: "item-pen-1",
      name: "Curse of Clumsiness",
      type: "buff",
      img: "systems/pf1/icons/conditions/bleed.png",
      system: {
        description: {
          value: "See @Compendium[pf1.pf1e-rules.JournalEntry.abc] and Compendium.pf1.commonbuffs.Item.xyz and systems/pf1/icons/foo.webp",
        },
        changes: {
          cAc: { target: "ac", type: "penalty", formula: "-2" },
          cSave: { target: "allSavingThrows", type: "penalty", formula: "-1" },
          cAtk: { target: "attack", type: "penalty", formula: "-2" },
          cStr: { target: "str", type: "penalty", formula: "-2" },
          cDex: { target: "dex", type: "penalty", formula: "-2" },
          cCon: { target: "con", type: "penalty", formula: "-2" },
          cInt: { target: "int", type: "penalty", formula: "-2" },
          cWis: { target: "wis", type: "penalty", formula: "-2" },
          cCha: { target: "cha", type: "penalty", formula: "-2" },
        },
        links: {
          supplements: [
            { uuid: "Compendium.pf1.racialhd.Item.rhd123" },
            { uuid: "Compendium.pf1.class-abilities.Item.OhHKCLQXoMlYNodk" },
          ],
        },
      },
      flags: { core: { sheetClass: "pf1.BuffSheetPF" } },
    });

    const penOps = await itemMod.migrate(penaltyItem, { commit: false, marker: true });
    const penPatch = penOps[0].updates[0];
    // Non-ability targets kept intact
    expect(getProperty(penPatch, "system.changes.cAc.target")).toBeUndefined();
    expect(getProperty(penPatch, "system.changes.cAc.type")).toBe("untyped");
    expect(getProperty(penPatch, "system.changes.cSave.target")).toBeUndefined();
    expect(getProperty(penPatch, "system.changes.cSave.type")).toBe("untyped");
    expect(getProperty(penPatch, "system.changes.cAtk.target")).toBeUndefined();
    expect(getProperty(penPatch, "system.changes.cAtk.type")).toBe("untyped");
    // All 6 ability score targets converted to <ability>Pen
    for (const [k, ab] of [["cStr", "str"], ["cDex", "dex"], ["cCon", "con"], ["cInt", "int"], ["cWis", "wis"], ["cCha", "cha"]]) {
      expect(getProperty(penPatch, `system.changes.${k}.target`)).toBe(`${ab}Pen`);
      expect(getProperty(penPatch, `system.changes.${k}.type`)).toBe("untyped");
    }
    // Moved asset & legacy pf1 paths/UUIDs rewritten
    expect(penPatch.img).toBe("systems/pf1-next/icons/conditions/bleed.svg");
    expect(getProperty(penPatch, "system.description.value")).toBe(
      "See @Compendium[pf1-next.rules.JournalEntry.abc] and Compendium.pf1-next.buffs.Item.xyz and systems/pf1-next/icons/foo.webp",
    );
    expect(getProperty(penPatch, "system.links.supplements")).toEqual([
      { uuid: "Compendium.pf1-next.racial-hd.Item.rhd123" },
      { uuid: "Compendium.pf1-next.class-abilities.Item.pEODJDoTk7uhCZY7" },
    ]);
    expect(getProperty(penPatch, "flags.core.sheetClass")).toBe("pf1-next.BuffSheetPF");

    // 2. Class supplements preservation when merging _pending.classAssociations
    const classItem = new env.MockItem({
      _id: "cls-1",
      name: "Fighter",
      type: "class",
      system: {
        links: {
          supplements: [{ uuid: "Compendium.pf1-next.class-abilities.Item.existing1", level: 1 }],
        },
        _pending: {
          classAssociations: [{ uuid: "Compendium.pf1.class-abilities.Item.bonusFeat1", level: 2 }],
        },
      },
    });
    const clsOps = await itemMod.migrate(classItem, { commit: false, marker: true });
    const clsPatch = clsOps[0].updates[0];
    expect(getProperty(clsPatch, "system.links.supplements")).toEqual([
      { uuid: "Compendium.pf1-next.class-abilities.Item.existing1", level: 1 },
      { uuid: "Compendium.pf1-next.class-abilities.Item.bonusFeat1", level: 2 },
    ]);

    // 3. armor.material throneglass promotion when top-level material.normal.value is already set
    const armorItem = new env.MockItem({
      _id: "arm-1",
      name: "Throneglass Armor",
      type: "equipment",
      system: {
        material: { normal: { value: "steel" }, addon: [] },
        armor: { material: { normal: { value: "" }, addon: ["throneglass"] } },
      },
    });
    const armOps = await itemMod.migrate(armorItem, { commit: false, marker: true });
    const armPatch = armOps[0].updates[0];
    expect(getProperty(armPatch, "system.armor.material.addon")).toEqual([]);
    expect(getProperty(armPatch, "system.armor.material.normal.value")).toBe("throneglass");
  });

  it("fixes chat-migration inline-roll guard, parses untrusted HTML via inert DOMParser (never document.createElement innerHTML), and fixes hooks & target-image modified flag", async () => {
    const env = stubFoundryMigrationGlobals();
    // @ts-expect-error .mjs runtime module
    const chatMod = await import("../../module/migration/chat-migration.mjs");

    // Trap: if code calls document.createElement("div") to set innerHTML, fail immediately!
    const createElementTrap = vi.fn(() => {
      throw new Error("XSS trap: chat-migration must NOT assign untrusted HTML to document.createElement('div').innerHTML");
    });
    vi.stubGlobal("document", { createElement: createElementTrap });

    // Minimal inert DOMParser stub supporting inline-roll, icon, and card-action queries
    const parseCalls: string[] = [];
    class MockDOMParser {
      parseFromString(html: string) {
        parseCalls.push(html);
        const inlineRollMatch = html.match(/data-roll="([^"]*)"/);
        const inlineNodes = html.includes("inline-roll inline-result")
          ? [{ dataset: inlineRollMatch ? { roll: inlineRollMatch[1]! } : {} }]
          : [];
        const targetImg = { dataset: {} as Record<string, string> };
        const hasCard = html.includes("pf1 chat-card");
        return {
          body: {
            querySelectorAll(sel: string) {
              if (sel === ".inline-roll.inline-result") return inlineNodes;
              return [];
            },
            querySelector(sel: string) {
              if (sel === ".pf1.chat-card" && hasCard) {
                return {
                  querySelector(sub: string) {
                    if (sub === ".attack-targets") {
                      return {
                        querySelectorAll(subSel: string) {
                          if (subSel === ".target-image") return [targetImg];
                          return [];
                        },
                      };
                    }
                    return null;
                  },
                };
              }
              return null;
            },
            get innerHTML() {
              if (inlineNodes.length > 0 && inlineNodes[0]!.dataset.roll) {
                return `<a class="inline-roll inline-result" data-roll="${inlineNodes[0]!.dataset.roll}">15</a>`;
              }
              if (hasCard) {
                return `<div class="pf1 chat-card"><div class="attack-targets"><img class="target-image" data-action="${targetImg.dataset.action ?? ""}"></div></div>`;
              }
              return html;
            },
          },
        };
      }
    }
    vi.stubGlobal("DOMParser", MockDOMParser);
    vi.stubGlobal("pf1", {
      utils: { yieldRender: vi.fn(async () => {}), internal: { callOldHook: env.callOldHook } },
      migrations: { UPDATE_CHUNK_SIZE: 50 },
    });

    // 1. Valid inline roll with corrupt RollPF2 class IS migrated (previously skipped!)
    const encodedRoll = encodeURIComponent(JSON.stringify({ class: "RollPF2", terms: [] }));
    const migratedValid = chatMod._migrateMessageData({
      content: `<img src=x onerror="alert(1)"><a class="inline-roll inline-result" data-roll="${encodedRoll}">12</a>`,
    });
    expect(createElementTrap).not.toHaveBeenCalled();
    expect(parseCalls.length).toBeGreaterThan(0);
    expect(migratedValid.content).toContain(encodeURIComponent(JSON.stringify({ class: "RollPF", terms: [] })));

    // 2. Missing dataset.roll on inline-roll is safely skipped (previously threw JSON.parse("undefined")!)
    expect(() => chatMod._migrateMessageData({
      content: `<a class="inline-roll inline-result">missing</a>`,
    })).not.toThrow();

    // 3. _migrateCardActions sets data-action="focusToken" AND modified = true
    const cardUpdate = chatMod._migrateCardActions({
      content: `<div class="pf1 chat-card"><div class="attack-targets"><img class="target-image"></div></div>`,
    });
    expect(cardUpdate).not.toBeNull();
    expect(cardUpdate.content).toContain('data-action="focusToken"');

    // 4. Hooks emit pf1.migration.start / pf1.migration.finished (never pf.migration.*)
    env.callAll.mockClear();
    await chatMod.migrate({ dialog: null });
    const hookEvents = env.callAll.mock.calls.map((c) => c[0]);
    expect(hookEvents).toContain("pf1.migration.start");
    expect(hookEvents).toContain("pf1.migration.finished");
    expect(hookEvents).not.toContain("pf.migration.start");
    expect(hookEvents).not.toContain("pf.migration.finished");
  });

  it("fixes action-migration subTarget typo and uses modUpdate.subTarget = _del without mutating source modifier", async () => {
    const env = stubFoundryMigrationGlobals();
    vi.stubGlobal("pf1", { models: { components: { Action: class MockAction {} } } });
    // @ts-expect-error .mjs runtime module
    const actionMod = await import("../../module/migration/action-migration.mjs");

    const sourceAction = {
      _id: "act1",
      duration: {},
      conditionals: {
        c1: {
          _id: "c1",
          modifiers: {
            m1: { _id: "m1", target: "attack", subTarget: "attack.2" },
            m2: { _id: "m2", target: "dc", subTarget: "legacySub" },
          },
        },
      },
    };

    const update = actionMod.migrate(sourceAction, { itemData: { type: "weapon" } });
    expect(getProperty(update, "conditionals.c1.modifiers.m1.subTarget")).toBe("attack_2");
    expect(getProperty(update, "conditionals.c1.modifiers.m2.subTarget")).toBe(env._del);
    // Input object MUST NOT be mutated!
    expect(sourceAction.conditionals.c1.modifiers.m2.subTarget).toBe("legacySub");
  });

  it("migrates core.sheetClasses.Item, preserves pf1.allowBackgroundSkills, and supports RollTable/Macro/JournalEntry with try/finally pack re-locking", async () => {
    const env = stubFoundryMigrationGlobals();
    const deleteBgsk = vi.fn(async () => {});
    let coreSheets: Record<string, Record<string, string>> = {
      Actor: { character: "pf1.ActorSheetPFCharacter" },
      Item: {
        weapon: "pf1.WeaponSheetPF",
        container: "pf1.ItemSheetPF_Container",
        custom: "pf1.ThirdPartyItemSheet",
      },
    };
    const storedSkills = { background: false };
    env.gameMock.settings.storage.get = () => [
      { key: `${LEGACY_SYSTEM_ID}.allowBackgroundSkills`, value: JSON.stringify(true), delete: deleteBgsk },
    ];
    env.gameMock.settings.get = vi.fn((ns: string, key: string) => {
      if (ns === "core" && key === "sheetClasses") return structuredClone(coreSheets);
      if (ns === SYSTEM_ID && key === "skills") return structuredClone(storedSkills);
      return undefined;
    });
    env.gameMock.settings.set = vi.fn(async (ns: string, key: string, val: any) => {
      if (ns === "core" && key === "sheetClasses") coreSheets = val;
      if (ns === SYSTEM_ID && key === "skills") Object.assign(storedSkills, val);
    });

    // @ts-expect-error .mjs runtime module
    const settingMod = await import("../../module/migration/setting-migration.mjs");
    await settingMod.migrate();
    expect(storedSkills.background).toBe(true);
    expect(deleteBgsk).not.toHaveBeenCalled();
    expect(coreSheets.Item).toEqual({
      weapon: `${SYSTEM_ID}.WeaponSheetPF`,
      container: `${SYSTEM_ID}.ContainerSheetPF`,
      custom: "pf1.ThirdPartyItemSheet",
    });

    // Pack migration: missing string pack ID logs the requested ID (not "undefined")
    // @ts-expect-error .mjs runtime module
    const packMod = await import("../../module/migration/pack-migration.mjs");
    vi.stubGlobal("pf1", {
      utils: { yieldRender: vi.fn(async () => {}), internal: { callOldHook: env.callOldHook } },
      migrations: { UPDATE_CHUNK_SIZE: 50 },
    });
    await expect(packMod.migrate("world.missing-pack")).rejects.toThrow('Compendium "world.missing-pack" not found.');

    // Locked pack that fails mid-migration MUST be re-locked in finally!
    const configureCalls: Array<{ locked: boolean }> = [];
    const failingLockedPack = {
      collection: "world.locked-tables",
      locked: true,
      index: { size: 1 },
      metadata: { packageType: "world", type: "RollTable", label: "Loot Tables", id: "world.locked-tables" },
      configure: vi.fn(async (cfg: { locked: boolean }) => {
        configureCalls.push(cfg);
        failingLockedPack.locked = cfg.locked;
      }),
      migrate: vi.fn(async () => {
        throw new Error("Server migrate boom");
      }),
      getDocuments: vi.fn(async () => []),
    };
    await expect(packMod.migrate(failingLockedPack, { unlock: true, server: true })).rejects.toThrow("Server migrate boom");
    expect(configureCalls).toEqual([{ locked: false }, { locked: true }]);
    expect(failingLockedPack.locked).toBe(true);

    // RollTable, Macro, and JournalEntry packs migrate legacy pf1 refs & stamp pf1-next.migration
    const rollTableData = {
      _id: "rt-1",
      pack: "world.tables",
      img: "systems/pf1/icons/conditions/bleed.png",
      description: "See Compendium.pf1.pf1e-rules.JournalEntry.rule1",
      results: [
        { _id: "res-1", documentCollection: "pf1.commonbuffs", documentUuid: "Compendium.pf1.commonbuffs.Item.b1", img: "systems/pf1/icons/x.webp" },
      ],
      flags: { pf1: { customNote: "keep" } },
    };
    const rollTableDoc = {
      ...rollTableData,
      id: rollTableData._id,
      toObject: () => structuredClone(rollTableData),
    };
    const macroData = {
      _id: "mac-1",
      pack: "world.macros",
      img: "systems/pf1/icons/m.png",
      command: 'await fromUuid("Compendium.pf1.sample-macros.Macro.m1")',
      flags: {},
    };
    const macroDoc = {
      ...macroData,
      id: macroData._id,
      toObject: () => structuredClone(macroData),
    };
    const journalData = {
      _id: "jrn-1",
      pack: "world.journals",
      pages: [
        { _id: "pg-1", src: "systems/pf1/icons/p.png", text: { content: "@Compendium[pf1.racialhd.Item.r1]" }, flags: {} },
      ],
      flags: {},
    };
    const journalDoc = {
      ...journalData,
      id: journalData._id,
      toObject: () => structuredClone(journalData),
    };

    for (const [docType, doc] of [["RollTable", rollTableDoc], ["Macro", macroDoc], ["JournalEntry", journalDoc]] as const) {
      env.modifyBatch.mockClear();
      env.capturedBatches.length = 0;
      const pack = {
        collection: `world.${docType.toLowerCase()}`,
        locked: false,
        index: { size: 1 },
        metadata: { packageType: "world", type: docType, label: docType, id: `world.${docType.toLowerCase()}` },
        configure: vi.fn(async () => {}),
        getDocuments: vi.fn(async () => [doc]),
      };
      await packMod.migrate(pack, { unlock: true });
      expect(env.modifyBatch).toHaveBeenCalledTimes(1);
      const batchOps = env.capturedBatches[0] ?? [];
      expect(batchOps.some((op) => op.documentName === docType)).toBe(true);
      const mainUpdate = batchOps.find((op) => op.documentName === docType)!.updates[0];
      expect(getProperty(mainUpdate, `flags.${SYSTEM_ID}.migration`)).toBe(MIGRATION_SCHEMA_VERSION);
      if (docType === "RollTable") {
        const resOp = batchOps.find((op) => op.documentName === "TableResult");
        expect(resOp?.updates[0]).toMatchObject({
          _id: "res-1",
          documentCollection: "pf1-next.buffs",
          documentUuid: "Compendium.pf1-next.buffs.Item.b1",
          img: "systems/pf1-next/icons/x.webp",
        });
      }
      if (docType === "Macro") {
        expect(mainUpdate.command).toContain("Compendium.pf1-next.macros.Macro.m1");
      }
      if (docType === "JournalEntry") {
        const pageOp = batchOps.find((op) => op.documentName === "JournalEntryPage");
        expect(getProperty(pageOp?.updates[0], "text.content")).toBe("@Compendium[pf1-next.racial-hd.Item.r1]");
      }
    }
  });
});

describe("Wave 16A — Atomic Rollback & Re-Import Backup Protection", () => {
  it("preserves original pf1 legacyBackup across repeated re-imports, honors preserveLegacyFields: false, and skips obsolete legacy flags", () => {
    const legacyItem = {
      _id: "item-orig-1",
      name: "Cloak of Resistance +2",
      type: "equipment",
      system: {
        equipped: true,
        changes: [{ formula: "2", target: "allSavingThrows", type: "resist" }],
        changeFlags: { heavyArmorFullSpeed: false },
        contextNotes: [{ text: "Note", target: "allSavingThrows" }],
        description: { value: "See Compendium.pf1.commonbuffs.Item.abc" },
      },
      flags: {
        pf1: {
          customKeep: "yes",
          visionPermission: { default: true },
          defaultAmmo: "arrow-1",
          metadata: { old: 1 },
          identifiedInfo: { name: "x" },
          subject: "attack",
        },
      },
    };

    // Obsolete flags skipped; custom flag copied
    const copied = copyLegacyPf1FlagsToNext(legacyItem);
    expect(copied.copiedKeys).toEqual(["customKeep"]);
    const nextFlags = (copied.document.flags as Record<string, Record<string, unknown>>)["pf1-next"]!;
    expect(nextFlags.visionPermission).toBeUndefined();
    expect(nextFlags.defaultAmmo).toBeUndefined();
    expect(nextFlags.metadata).toBeUndefined();
    expect(nextFlags.identifiedInfo).toBeUndefined();
    expect(nextFlags.subject).toBeUndefined();

    // Re-importing already-migrated Item preserves original pf1 backup (no nested legacyBackup bloat!)
    const firstItem = importPf1Item(legacyItem).document;
    const secondItem = importPf1Item(firstItem).document;
    expect(rollbackImportedDocument(secondItem)).toEqual(legacyItem);
    const secondBackup = ((secondItem.flags as Record<string, any>)["pf1-next"] as Record<string, any>).legacyBackup;
    expect(secondBackup.flags?.["pf1-next"]?.legacyBackup).toBeUndefined();

    // preserveLegacyFields: false strips lifted legacy fields on imported Actor & Item while keeping them in legacyBackup
    const legacyActor = {
      _id: "actor-orig-1",
      name: "Merisiel",
      type: "character",
      system: {
        abilities: { str: { value: 12 }, dex: { value: 18 }, con: { value: 12 }, int: { value: 10 }, wis: { value: 12 }, cha: { value: 10 } },
        traits: {
          size: "med",
          dr: { value: [{ amount: 5, types: ["magic"] }] },
          di: { value: ["poison"] },
        },
      },
      items: [legacyItem],
    };

    const strippedActor = importPf1Actor(legacyActor, { preserveLegacyFields: false }).document;
    const strippedTraits = ((strippedActor.system as Record<string, any>).traits) as Record<string, unknown>;
    expect(strippedTraits.dr).toBeUndefined();
    expect(strippedTraits.di).toBeUndefined();
    expect(Array.isArray((strippedActor.system as Record<string, any>).rules)).toBe(true);
    const strippedEmbedded = (strippedActor.items as Array<Record<string, any>>)[0]!;
    expect(strippedEmbedded.system.changes).toBeUndefined();
    expect(strippedEmbedded.system.changeFlags).toBeUndefined();
    expect(strippedEmbedded.system.contextNotes).toBeUndefined();
    expect(Array.isArray(strippedEmbedded.system.rules)).toBe(true);

    // Re-importing the already-migrated actor/world/statblock STILL rolls back to exact original legacyActor!
    const reimportedActor = importPf1Actor(strippedActor).document;
    expect(rollbackImportedDocument(reimportedActor)).toEqual(legacyActor);

    const legacyWorld = { id: "w-1", system: "pf1", actors: [legacyActor], items: [legacyItem] };
    const world1 = importPf1World(legacyWorld).world;
    const world2 = importPf1World(world1).world;
    expect(rollbackImportedWorld(world2)).toEqual(legacyWorld);

    const statblockEntry = { _id: "sb-1", name: "Goblin", abilities: { dex: 14 }, cr: 0.33 };
    const sb1 = importStatblockLibraryEntry(statblockEntry).document;
    const sb2 = importStatblockLibraryEntry(sb1).document;
    expect(rollbackImportedDocument(sb2)).toEqual(statblockEntry);
  });

  it("stages embedded Item and ActiveEffect rollback with keepId: true BEFORE clearing legacyBackup and survives mid-rollback failure", async () => {
    // @ts-expect-error .mjs runtime module
    const { AltMigrationWorkbenchAppPF } = await import("../../module/applications/ux-next/alt-migration-workbench-app.mjs");

    const origActor = {
      _id: "actor-atomic-1",
      name: "Container Hero",
      type: "character",
      system: { abilities: { str: { value: 14 } } },
      items: [
        { _id: "bag-orig-id", name: "Backpack", type: "container", system: {} },
        { _id: "potion-orig-id", name: "Healing Potion", type: "consumable", flags: { pf1: { container: "bag-orig-id" } }, system: {} },
      ],
      effects: [
        { _id: "eff-orig-id", name: "Heroism", origin: "Actor.actor-atomic-1.Item.potion-orig-id", statuses: [] },
      ],
    };
    const migrated = importPf1Actor(origActor).document as Record<string, any>;

    // Case 1: Mid-rollback createEmbeddedDocuments failure MUST leave existing items & legacyBackup untouched!
    const failingDoc: any = {
      id: "actor-atomic-1",
      _id: "actor-atomic-1",
      name: migrated.name,
      type: "character",
      system: structuredClone(migrated.system),
      flags: structuredClone(migrated.flags),
      items: [{ id: "live-only-item", _id: "live-only-item", name: "Live Item", type: "loot" }],
      effects: [{ id: "live-eff-1", _id: "live-eff-1", name: "Live Effect" }],
      update: vi.fn(async () => failingDoc),
      unsetFlag: vi.fn(async () => failingDoc),
      deleteEmbeddedDocuments: vi.fn(async () => []),
      createEmbeddedDocuments: vi.fn(async () => {
        throw new Error("Simulated DB create error");
      }),
    };

    const failRuntime = {
      game: { user: { id: "gm", isGM: true }, actors: { get: () => failingDoc, values: () => [failingDoc].values() }, items: [] },
      ui: { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
    };
    const failApp = new AltMigrationWorkbenchAppPF({ runtime: failRuntime });
    const failRes = await failApp.rollbackDocument("Actor", "actor-atomic-1", { confirmed: true });
    expect(failRes.ok).toBe(false);
    expect(failRes.code).toBe("ROLLBACK_ERROR");
    expect(failingDoc.update).not.toHaveBeenCalled();
    expect(failingDoc.unsetFlag).not.toHaveBeenCalled();
    expect(failingDoc.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(failingDoc.items).toHaveLength(1);
    expect(canRollbackDocument(failingDoc)).toBe(true);

    // Case 2: Successful rollback stages Items & ActiveEffects with keepId: true BEFORE parent update & backup unset!
    const callOrder: string[] = [];
    const okDoc: any = {
      id: "actor-atomic-1",
      _id: "actor-atomic-1",
      name: migrated.name,
      type: "character",
      system: structuredClone(migrated.system),
      flags: structuredClone(migrated.flags),
      items: [{ id: "bag-orig-id", _id: "bag-orig-id", name: "Mutated Backpack", type: "container" }, { id: "stale-item", _id: "stale-item", name: "Stale", type: "loot" }],
      effects: [{ id: "stale-eff", _id: "stale-eff", name: "Stale Effect" }],
      update: vi.fn(async (patch: any) => {
        callOrder.push("doc.update");
        if (patch.flags) okDoc.flags = structuredClone(patch.flags);
        return okDoc;
      }),
      unsetFlag: vi.fn(async (ns: string, key: string) => {
        callOrder.push(`unsetFlag:${key}`);
        delete okDoc.flags?.[ns]?.[key];
        return okDoc;
      }),
      deleteEmbeddedDocuments: vi.fn(async (embeddedName: string, ids: string[]) => {
        callOrder.push(`delete:${embeddedName}:${ids.join(",")}`);
        if (embeddedName === "Item") okDoc.items = okDoc.items.filter((i: any) => !ids.includes(i._id));
        if (embeddedName === "ActiveEffect") okDoc.effects = okDoc.effects.filter((e: any) => !ids.includes(e._id));
        return ids;
      }),
      createEmbeddedDocuments: vi.fn(async (embeddedName: string, data: any[], opts: any) => {
        callOrder.push(`create:${embeddedName}:keepId=${String(opts?.keepId)}`);
        if (embeddedName === "Item") okDoc.items.push(...structuredClone(data));
        if (embeddedName === "ActiveEffect") okDoc.effects.push(...structuredClone(data));
        return data;
      }),
    };

    const okRuntime = {
      game: { user: { id: "gm", isGM: true }, actors: { get: () => okDoc, values: () => [okDoc].values() }, items: [] },
      ui: { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
    };
    const okApp = new AltMigrationWorkbenchAppPF({ runtime: okRuntime });
    const okRes = await okApp.rollbackDocument("Actor", "actor-atomic-1", { confirmed: true });
    expect(okRes.ok).toBe(true);
    expect(okDoc.items.map((i: any) => i._id)).toEqual(["bag-orig-id", "potion-orig-id"]);
    expect(okDoc.effects.map((e: any) => e._id)).toEqual(["eff-orig-id"]);
    expect(callOrder.indexOf("create:Item:keepId=true")).toBeLessThan(callOrder.indexOf("doc.update"));
    expect(callOrder.indexOf("create:ActiveEffect:keepId=true")).toBeLessThan(callOrder.indexOf("doc.update"));
    expect(callOrder.indexOf("doc.update")).toBeLessThan(callOrder.indexOf("unsetFlag:legacyBackup"));
  });
});

describe("Wave 16A — Multi-GM Writer, Browser Actor-Lock, Socket Security & Turn-Park Socket", () => {
  afterEach(() => {
    clearGmWriterStateForTests();
    clearLockStateForTests();
    vi.restoreAllMocks();
  });

  it("enforces game.users.activeGM.isSelf first, serializes same-tab withExclusiveGmWriter, and guards releaseGmWriterLease epochs", async () => {
    // 1. Secondary GM on another machine (isGM: true, but activeGM.isSelf: false) MUST return false!
    expect(isActiveGmRuntime({
      game: {
        user: { id: "gm-2", isGM: true },
        users: { activeGM: { id: "gm-1", isSelf: false } },
      },
    })).toBe(false);
    expect(isActiveGmRuntime({
      game: {
        user: { id: "gm-1", isGM: true },
        users: { activeGM: { id: "gm-1", isSelf: true } },
      },
    })).toBe(true);
    expect(isActiveGmRuntime({
      game: {
        user: { id: "gm-1", isGM: true },
        users: { activeGM: null },
      },
    })).toBe(false);

    // 2. Concurrent same-tab withExclusiveGmWriter tasks serialize strictly FIFO without overlap
    const rt = {
      game: {
        world: { id: "w-serial" },
        user: { id: "gm-1", isGM: true },
        users: { activeGM: { id: "gm-1", isSelf: true } },
      },
    };
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => { releaseFirst = r; });

    const p1 = withExclusiveGmWriter(rt, async () => {
      events.push("t1:start");
      await firstGate;
      events.push("t1:end");
      return 1;
    });
    const p2 = withExclusiveGmWriter(rt, async () => {
      events.push("t2:start");
      events.push("t2:end");
      return 2;
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(events).toEqual(["t1:start"]);
    releaseFirst();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ executed: true, result: 1 });
    expect(r2).toEqual({ executed: true, result: 2 });
    expect(events).toEqual(["t1:start", "t1:end", "t2:start", "t2:end"]);

    // 3. releaseGmWriterLease racing an in-flight Web-Lock acquire MUST NOT leak the lock!
    clearGmWriterStateForTests();
    let deliverLock!: () => void;
    const lockDeliveryGate = new Promise<void>((r) => { deliverLock = r; });
    let lockCallbackCompleted = false;

    const webLockRt = {
      game: {
        world: { id: "w-epoch" },
        user: { id: "gm-1", isGM: true },
        users: { activeGM: { id: "gm-1", isSelf: true } },
      },
      navigator: {
        locks: {
          request: async (_name: string, _opts: any, cb: (lock: unknown) => Promise<unknown>) => {
            await lockDeliveryGate;
            await cb({ name: _name });
            lockCallbackCompleted = true;
          },
        },
      },
    };

    const inFlightAcquire = acquireGmWriterLease(webLockRt);
    // Release BEFORE locks.request delivers the lock!
    releaseGmWriterLease(webLockRt);
    deliverLock();

    const acquireResult = await inFlightAcquire;
    await new Promise((r) => setTimeout(r, 5));
    expect(acquireResult.acquired).toBe(false);
    expect(acquireResult.reason).toBe("lease-released");
    expect(isGmWriterLeaseActive("w-epoch")).toBe(false);
    expect(lockCallbackCompleted).toBe(true);
  });

  it("enforces lexicographical card:* lock ordering and catches post-await browser re-entrancy without parent: ctx", async () => {
    clearLockStateForTests();

    // 1. Lexicographical card:* ordering prevents AB-BA deadlocks
    await withCardLock("msg-b", async (ctx) => {
      await expect(withCardLock("msg-a", async () => undefined, ctx)).rejects.toThrow(/Lock order violation/i);
      const ok = await withCardLock("msg-c", async () => "ordered-ok", ctx);
      expect(ok).toBe("ordered-ok");
    });

    // Multi-card batch acquires in canonical sorted order
    await withOrderedLocks({ cardMessageIds: ["msg-z", "msg-a"] }, async (ctx) => {
      expect(ctx.held.has("card:msg-a")).toBe(true);
      expect(ctx.held.has("card:msg-z")).toBe(true);
    });

    // 2. Browser mode (no AsyncLocalStorage): nested re-entry AFTER await WITHOUT parent: ctx rejects immediately & flushes deferAfterLocks!
    const origGetBuiltin = (process as { getBuiltinModule?: unknown }).getBuiltinModule;
    try {
      Object.defineProperty(process, "getBuiltinModule", { value: undefined, configurable: true, writable: true });
      vi.resetModules();
      const browserLock = await import("../../module/ux-next/actor-lock");
      browserLock.clearLockStateForTests();

      const deferred: string[] = [];
      await browserLock.withActorLock("Actor.hero", async () => {
        browserLock.deferAfterLocks(() => {
          deferred.push("flushed");
        });
        await Promise.resolve();
        // Omitting parent: ctx after await MUST reject immediately instead of deadlocking forever!
        await expect(
          browserLock.withActorLock("Actor.hero", async () => undefined),
        ).rejects.toThrow(/Lock re-entrancy violation/i);
        // Out-of-order card lock after await without parent: ctx MUST also reject!
        await expect(
          browserLock.withCardLock("msg-1", async () => undefined),
        ).rejects.toThrow(/Lock order violation/i);
      });

      await Promise.resolve();
      await Promise.resolve();
      expect(browserLock.isAnyLockHeld()).toBe(false);
      expect(deferred).toEqual(["flushed"]);
    } finally {
      Object.defineProperty(process, "getBuiltinModule", { value: origGetBuiltin, configurable: true, writable: true });
      vi.resetModules();
    }
  });

  it("coordinates socket.mjs with shared withActorLock, checks supportsInventory(sourceActor), and blocks LIMITED recipients", async () => {
    const savedKeys = ["Hooks", "game", "CONST", "fromUuid", "Item", "pf1"] as const;
    const savedGlobals: Record<string, unknown> = {};
    for (const k of savedKeys) savedGlobals[k] = (globalThis as Record<string, unknown>)[k];

    try {
      const OWNERSHIP = { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 } as const;
      const gmUser = { id: "gm-1", isGM: true };
      const playerA = { id: "player-a", isGM: false };
      const users = new Map<string, any>([[gmUser.id, gmUser], [playerA.id, playerA]]);

      const order: string[] = [];
      const transferSpy = vi.fn(async () => {
        order.push("socket:transfer");
        return true;
      });
      const createDocsSpy = vi.fn(async () => [{ id: "created-1" }]);

      const makeTestActor = (opts: { id: string; owners?: string[]; limited?: string[]; noInv?: boolean; gp?: number }) => {
        const itemsMap = new Map<string, any>();
        const sys: any = { currency: { pp: 0, gp: opts.gp ?? 100, sp: 0, cp: 0 }, altCurrency: { pp: 0, gp: 0, sp: 0, cp: 0 } };
        if (opts.noInv) {
          Object.setPrototypeOf(sys, { constructor: { metadata: { inventory: false } } });
        }
        const actor: any = {
          id: opts.id,
          uuid: `Actor.${opts.id}`,
          documentName: "Actor",
          pack: null,
          inCompendium: false,
          system: sys,
          items: { get: (id: string) => itemsMap.get(id), _map: itemsMap },
          testUserPermission: (u: any, lvl: number) => {
            if (u.isGM) return true;
            if (opts.owners?.includes(u.id)) return lvl <= OWNERSHIP.OWNER;
            if (opts.limited?.includes(u.id)) return lvl <= OWNERSHIP.LIMITED;
            return false;
          },
        };
        const item = {
          id: `itm-${opts.id}`,
          uuid: `${actor.uuid}.Item.itm-${opts.id}`,
          documentName: "Item",
          pack: null,
          inCompendium: false,
          isPhysical: true,
          parent: actor,
          actor,
          system: { quantity: 1 },
          delete: vi.fn(async () => true),
        };
        itemsMap.set(item.id, item);
        return { actor, item };
      };

      const pcA = makeTestActor({ id: "pc-lock", owners: [playerA.id] });
      const ownedStash = makeTestActor({ id: "stash-owned", owners: [playerA.id] });
      const limitedNpc = makeTestActor({ id: "npc-lim", limited: [playerA.id] });
      const noInvSource = makeTestActor({ id: "haunt-src", owners: [playerA.id], noInv: true });

      const registry = new Map<string, any>([
        [pcA.actor.uuid, pcA.actor],
        [pcA.item.uuid, pcA.item],
        [ownedStash.actor.uuid, ownedStash.actor],
        [limitedNpc.actor.uuid, limitedNpc.actor],
        [noInvSource.actor.uuid, noInvSource.actor],
        [noInvSource.item.uuid, noInvSource.item],
      ]);

      (globalThis as any).CONST = { DOCUMENT_OWNERSHIP_LEVELS: OWNERSHIP, USER_PERMISSIONS: { SETTINGS_MODIFY: "SETTINGS_MODIFY" } };
      (globalThis as any).Hooks = { once: vi.fn() };
      (globalThis as any).game = {
        system: { id: "pf1-next" },
        user: gmUser,
        users: { activeGM: { id: gmUser.id, isSelf: true }, get: (id: string) => users.get(id) },
        socket: { on: vi.fn(), emit: vi.fn() },
      };
      (globalThis as any).fromUuid = async (uuid: string) => registry.get(uuid) ?? null;
      (globalThis as any).Item = { implementation: { createDocuments: createDocsSpy } };
      (globalThis as any).pf1 = {
        config: { currency: { base: "cp", rate: { pp: 10, gp: 1, sp: 0.1 } } },
        applications: { CurrencyTransfer: { order: ["pp", "gp", "sp", "cp"], transfer: transferSpy } },
        utils: { container: { getImportData: vi.fn(async () => [{ _id: "c1", name: "Item", type: "loot" }]) }, refreshActors: vi.fn() },
      };

      // @ts-expect-error .mjs runtime module
      const socketMod = await import("../../module/socket.mjs");
      const liveActorLock = await import("../../module/ux-next/actor-lock");
      vi.spyOn(console, "warn").mockImplementation(() => {});

      // 1. LIMITED recipient rejected for non-GM player on both giveItem and currencyTransfer
      expect(await socketMod.runSocketFunction({ eventType: "giveItem", uuid: pcA.item.uuid, target: limitedNpc.actor.uuid }, playerA.id)).toBe(false);
      expect(await socketMod.runSocketFunction({ eventType: "currencyTransfer", data: { sourceActor: pcA.actor.uuid, destActor: limitedNpc.actor.uuid, amount: { gp: 5 } } }, playerA.id)).toBe(false);
      // GM CAN still transfer to unowned NPC
      expect(await socketMod.runSocketFunction({ eventType: "currencyTransfer", data: { sourceActor: pcA.actor.uuid, destActor: limitedNpc.actor.uuid, amount: { gp: 5 } } }, gmUser.id)).toBe(true);

      // 2. Non-inventory sourceActor rejected on both giveItem and currencyTransfer
      expect(await socketMod.runSocketFunction({ eventType: "giveItem", uuid: noInvSource.item.uuid, target: ownedStash.actor.uuid }, playerA.id)).toBe(false);
      expect(await socketMod.runSocketFunction({ eventType: "currencyTransfer", data: { sourceActor: noInvSource.actor.uuid, destActor: ownedStash.actor.uuid, amount: { gp: 5 } } }, playerA.id)).toBe(false);

      // 3. Socket mutation strictly waits for an in-flight withActorLock on the same actor!
      order.length = 0;
      let releaseActorLock!: () => void;
      const actorGate = new Promise<void>((r) => { releaseActorLock = r; });
      const heldLockPromise = liveActorLock.withActorLock(liveActorLock.getActorLockKey(pcA.actor), async () => {
        order.push("actorLock:start");
        await actorGate;
        order.push("actorLock:end");
      });
      await new Promise((r) => setTimeout(r, 10));
      const socketPromise = socketMod.runSocketFunction(
        { eventType: "currencyTransfer", data: { sourceActor: pcA.actor.uuid, destActor: ownedStash.actor.uuid, amount: { gp: 10 } } },
        playerA.id,
      );
      await new Promise((r) => setTimeout(r, 15));
      // Socket transfer MUST NOT have started while actorLock is held!
      expect(order).toEqual(["actorLock:start"]);
      releaseActorLock();
      await Promise.all([heldLockPromise, socketPromise]);
      expect(order).toEqual(["actorLock:start", "actorLock:end", "socket:transfer"]);
    } finally {
      for (const k of savedKeys) {
        if (savedGlobals[k] === undefined) delete (globalThis as Record<string, unknown>)[k];
        else (globalThis as Record<string, unknown>)[k] = savedGlobals[k];
      }
    }
  });

  it("defaults combat-turn-park-socket channel to pf1-next, runs _confirmDeferredRoundWrap inside exec lock without deadlock, and returns ok: false on Stay in Round", async () => {
    const emitted: Array<{ channel: string; payload: any }> = [];
    const gmUser = { id: "gm-1", isGM: true };
    const playerUser = { id: "p-1", isGM: false };
    const users = new Map<string, any>([[gmUser.id, gmUser], [playerUser.id, playerUser]]);

    // 1. Default channel is system.pf1-next (never system.pf1)
    const reqPromise = requestGmCombatTurnParkAction({
      action: "nextTurn",
      combatId: "cmb-1",
      combatantId: "c-1",
      timeoutMs: 60,
      runtime: {
        game: {
          user: playerUser,
          users: { activeGM: { id: gmUser.id, isSelf: false } },
          socket: {
            emit: (channel, payload) => {
              emitted.push({ channel, payload });
            },
          },
        },
      },
    });
    expect(emitted[0]?.channel).toBe("system.pf1-next");
    await reqPromise;

    // 2. _confirmDeferredRoundWrap runs inside exec:<combatId> (blocks concurrent request) AND Stay-in-Round returns ok: false!
    emitted.length = 0;
    const timeline: string[] = [];
    let finishConfirm!: () => void;
    const confirmGate = new Promise<void>((r) => { finishConfirm = r; });

    const combatant = {
      id: "c-1",
      testUserPermission: (u: any) => u.id === playerUser.id,
      flags: { "pf1-next": { turnPark: { kind: "delay" } } },
    };
    const stayCombat: any = {
      id: "cmb-wrap",
      started: true,
      round: 1,
      combatant,
      combatants: { get: (id: string) => (id === "c-1" ? combatant : undefined) },
      nextTurn: vi.fn(async () => ({
        _needsConfirmRoundWrap: { expectedRound: 1, expectedTurn: 0, expectedActiveId: "c-1" },
      })),
      // Simulates real CombatPF#_confirmDeferredRoundWrap re-acquiring exec:<combatId> and returning `this` on Stay in Round!
      _confirmDeferredRoundWrap: vi.fn(async () => {
        timeline.push("confirm:start");
        await confirmGate;
        return await withCombatTurnParkLock("exec:cmb-wrap", async () => {
          timeline.push("confirm:stay-in-round");
          return stayCombat; // Truthy `this`, but round stayed at 1!
        });
      }),
      actFromDelay: vi.fn(async () => {
        timeline.push("concurrent:delay");
        return { ok: true } as any;
      }),
    };

    const gmRuntime: any = {
      game: {
        user: gmUser,
        users: { activeGM: { id: gmUser.id, isSelf: true }, get: (id: string) => users.get(id) },
        combats: { get: (id: string) => (id === "cmb-wrap" ? stayCombat : undefined) },
        socket: {
          emit: (channel: string, payload: any) => {
            emitted.push({ channel, payload });
          },
        },
      },
    };

    const pWrap = handleCombatTurnParkSocketMessage(
      { eventType: COMBAT_TURN_PARK_EVENT_TYPE, requestId: "req-stay", action: "nextTurn", combatId: "cmb-wrap", combatantId: "c-1", expectedRound: 1, expectedActiveCombatantId: "c-1" },
      playerUser.id,
      gmRuntime,
    );
    await new Promise((r) => setTimeout(r, 10));
    const pConcurrent = handleCombatTurnParkSocketMessage(
      { eventType: COMBAT_TURN_PARK_EVENT_TYPE, requestId: "req-delay", action: "actFromDelay", combatId: "cmb-wrap", combatantId: "c-1", expectedRound: 1 },
      playerUser.id,
      gmRuntime,
    );
    await new Promise((r) => setTimeout(r, 10));
    // Concurrent request MUST wait until _confirmDeferredRoundWrap completes inside exec:cmb-wrap!
    expect(timeline).toEqual(["confirm:start"]);
    finishConfirm();
    await Promise.all([pWrap, pConcurrent]);
    expect(timeline).toEqual(["confirm:start", "confirm:stay-in-round", "concurrent:delay"]);

    const stayReply = emitted.find((e) => e.payload?.requestId === "req-stay");
    expect(stayReply?.channel).toBe("system.pf1-next");
    expect(stayReply?.payload?.ok).toBe(false);
    expect(stayReply?.payload?.reason).toBe("round-wrap-cancelled");

    // 3. When GM clicks "Skip Held & Advance" (round advances 1 -> 2), reply returns ok: true!
    emitted.length = 0;
    stayCombat._confirmDeferredRoundWrap = vi.fn(async () => {
      return await withCombatTurnParkLock("exec:cmb-wrap", async () => {
        stayCombat.round = 2;
        return stayCombat;
      });
    });
    await handleCombatTurnParkSocketMessage(
      { eventType: COMBAT_TURN_PARK_EVENT_TYPE, requestId: "req-advance", action: "nextTurn", combatId: "cmb-wrap", combatantId: "c-1", expectedRound: 1, expectedActiveCombatantId: "c-1" },
      playerUser.id,
      gmRuntime,
    );
    const advReply = emitted.find((e) => e.payload?.requestId === "req-advance");
    expect(advReply?.payload?.ok).toBe(true);
  });
});
