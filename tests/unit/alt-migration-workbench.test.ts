import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { canRollbackDocument, importPf1Actor, importPf1Item } from "../../module/compat/pf1-importer";
// @ts-expect-error Wave-1 .mjs module intentionally has no sibling .d.mts file yet.
import * as migrationWorkbenchRaw from "../../module/applications/ux-next/alt-migration-workbench-app.mjs";

interface ValidationResult {
  ok: boolean;
  code?: string;
  error?: string;
  inputKind?: "actor" | "item" | "pf1-content" | "world";
  payload?: unknown;
}

interface DryRunSummary {
  inputKind: "actor" | "item" | "pf1-content" | "world";
  actorCount: number;
  itemCount: number;
  packCount: number;
  liftedRulesCount: number;
  rewrittenUuidCount: number;
  brokenLinkCount: number;
  warningCount: number;
  collisionCount: number;
  hasCollisions: boolean;
  hasLegacyBackupSnapshot: boolean;
  backupVerifiedCount: number;
  originalBookVerified: false;
  original_book_verified: false;
  collisions: Array<{ docKind: string; matchBy: string; existingId: string; incomingName: string }>;
  warnings: Array<{ severity: string; title: string; message: string }>;
}

interface CommitResult {
  ok: boolean;
  skipped?: boolean;
  code?: string;
  createdActorsCount?: number;
  createdItemsCount?: number;
  rolledBackCount?: number;
  rollbackErrors?: string[];
  skippedPackCount?: number;
  errors?: string[];
}

interface RollbackCandidate {
  id: string;
  docType: "Actor" | "Item";
  name: string;
  sourceFormat: string;
}

interface RollbackResult {
  ok: boolean;
  cancelled?: boolean;
  code?: string;
  docType?: "Actor" | "Item";
  name?: string;
  restored?: Record<string, unknown>;
}

interface WorkbenchAppInstance {
  readonly rendered: boolean;
  readonly activeTab: "import" | "preview" | "rollback";
  readonly stagedSummary: DryRunSummary | null;
  readonly lastError: ValidationResult | null;
  render: (options?: { force?: boolean }, _options?: Record<string, unknown>) => Promise<WorkbenchAppInstance>;
  close: () => Promise<WorkbenchAppInstance>;
  _prepareContext: () => Promise<Record<string, unknown>>;
  dispatchAction: (action: string, event?: Record<string, unknown>, target?: Record<string, unknown>) => Promise<unknown>;
  switchTab: (tab: "import" | "preview" | "rollback") => Promise<string | null>;
  loadJsonText: (raw: string) => Promise<{ ok: boolean; dryRun?: boolean; code?: string; summary?: DryRunSummary }>;
  loadExportObject: (obj: unknown) => Promise<{ ok: boolean; dryRun?: boolean; code?: string; summary?: DryRunSummary }>;
  loadFile: (file: { name?: string; size?: number; text: () => Promise<string> }) => Promise<{ ok: boolean; code?: string; error?: string }>;
  commitStagedImport: () => Promise<CommitResult>;
  clearStagedImport: () => Promise<{ ok: boolean; code?: string } | null>;
  rollbackDocument: (docType: "Actor" | "Item", docId: string, options?: { confirmed?: boolean }) => Promise<RollbackResult>;
}

interface WorkbenchController {
  readonly isRegistered: boolean;
  open: () => WorkbenchAppInstance | null;
  close: () => void;
  getApp: () => WorkbenchAppInstance | null;
  handleSceneControlButtons: (buttons: unknown) => boolean;
  teardown: () => void;
}

interface MigrationWorkbenchModule {
  AltMigrationWorkbenchAppPF: {
    new (options?: {
      runtime?: unknown;
      maxBytes?: number;
      maxDepth?: number;
      maxItems?: number;
    }): WorkbenchAppInstance;
    DEFAULT_OPTIONS: { classes: string[] };
  };
  attachMigrationWorkbenchSceneControl: (buttons: unknown, options?: { runtime?: unknown; onClick?: () => void }) => boolean;
  collectRollbackCandidates: (runtime?: unknown) => RollbackCandidate[];
  isCurrentUserGm: (runtime?: unknown) => boolean;
  openMigrationWorkbench: (options?: { runtime?: unknown; freshInstance?: boolean }) => WorkbenchAppInstance | null;
  parseAndValidateImportJson: (raw: string, options?: { maxBytes?: number; maxDepth?: number; maxItems?: number }) => ValidationResult;
  registerMigrationWorkbenchUI: (runtime?: unknown) => WorkbenchController;
}

const {
  AltMigrationWorkbenchAppPF,
  attachMigrationWorkbenchSceneControl,
  collectRollbackCandidates,
  isCurrentUserGm,
  openMigrationWorkbench,
  parseAndValidateImportJson,
  registerMigrationWorkbenchUI,
} = migrationWorkbenchRaw as MigrationWorkbenchModule;

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace("#", "");
  const full = clean.length === 3
    ? clean.split("").map((c) => `${c}${c}`).join("")
    : clean.slice(0, 6);
  const r = Number.parseInt(full.slice(0, 2), 16) / 255;
  const g = Number.parseInt(full.slice(2, 4), 16) / 255;
  const b = Number.parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return { h: h * 360, s, l };
}

function makeLegacyActor(overrides: Record<string, unknown> = {}) {
  return {
    _id: "legacy-actor-1",
    name: "Valeros Legacy",
    type: "character",
    flags: {
      pf1: {
        customTag: "legacy-keep-me",
      },
    },
    system: {
      abilities: {
        str: { value: 16 },
        dex: { value: 14 },
        con: { value: 14 },
        int: { value: 10 },
        wis: { value: 12 },
        cha: { value: 10 },
      },
      attributes: {
        bab: { total: 4 },
        savingThrows: {
          fort: { base: 4 },
          ref: { base: 1 },
          will: { base: 1 },
        },
      },
      traits: { size: "med" },
    },
    items: [
      {
        _id: "item-ring-1",
        name: "Ring of Protection +2",
        type: "equipment",
        system: {
          equipped: true,
          carried: true,
          slot: "ring",
          description: { value: "See @Compendium[pf1.commonbuffs.abcd1234]{Shield}" },
          changes: [{ formula: "2", target: "ac", type: "deflection" }],
        },
      },
    ],
    ...overrides,
  };
}

function makeLegacyItem(overrides: Record<string, unknown> = {}) {
  return {
    _id: "legacy-item-1",
    name: "Haste Buff",
    type: "buff",
    flags: { pf1: { buffNote: "keep" } },
    system: {
      active: true,
      changes: [{ formula: "1", target: "ac", type: "haste" }],
    },
    ...overrides,
  };
}

interface MockDocRecord {
  id: string;
  _id: string;
  name: string;
  type: string;
  system: Record<string, unknown>;
  items?: Array<Record<string, unknown>>;
  flags: Record<string, unknown>;
  update: ReturnType<typeof vi.fn>;
  unsetFlag: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  deleteEmbeddedDocuments?: ReturnType<typeof vi.fn>;
  createEmbeddedDocuments?: ReturnType<typeof vi.fn>;
}

function wrapMockDoc(raw: Record<string, unknown>, id: string, options: { withEmbeddedApi?: boolean } = {}): MockDocRecord {
  const doc: MockDocRecord = {
    id,
    _id: id,
    name: String(raw.name ?? "Unnamed"),
    type: String(raw.type ?? "character"),
    system: structuredClone((raw.system ?? {}) as Record<string, unknown>),
    ...(Array.isArray(raw.items) ? { items: structuredClone(raw.items) as Array<Record<string, unknown>> } : {}),
    flags: structuredClone((raw.flags ?? {}) as Record<string, unknown>),
    update: vi.fn(async (data: Record<string, unknown>) => {
      if (data.name !== undefined) doc.name = String(data.name);
      if (data.type !== undefined) doc.type = String(data.type);
      if (data.system !== undefined) doc.system = structuredClone(data.system as Record<string, unknown>);
      if (data.items !== undefined) doc.items = structuredClone(data.items as Array<Record<string, unknown>>);
      if (data.flags !== undefined) doc.flags = structuredClone(data.flags as Record<string, unknown>);
      return doc;
    }),
    unsetFlag: vi.fn(async (ns: string, key: string) => {
      const bucket = doc.flags[ns];
      if (bucket && typeof bucket === "object") {
        delete (bucket as Record<string, unknown>)[key];
      }
      return doc;
    }),
    delete: vi.fn(async () => doc),
    ...(options.withEmbeddedApi
      ? {
          deleteEmbeddedDocuments: vi.fn(async (_embeddedName: string, ids: string[]) => {
            doc.items = (doc.items ?? []).filter((entry) => !ids.includes(String(entry.id ?? entry._id ?? "")));
            return ids;
          }),
          createEmbeddedDocuments: vi.fn(async (_embeddedName: string, data: Array<Record<string, unknown>>) => {
            const created = data.map((entry, idx) => ({ ...structuredClone(entry), id: `restored-item-${idx + 1}` }));
            doc.items = [...(doc.items ?? []), ...created];
            return created;
          }),
        }
      : {}),
  };
  return doc;
}

function createMockRuntime(isGM: boolean, seed: { actors?: MockDocRecord[]; items?: MockDocRecord[] } = {}) {
  const actors = [...(seed.actors ?? [])];
  const items = [...(seed.items ?? [])];
  const handlers = new Map<string, Array<(...args: unknown[]) => void>>();
  const hookOffs: Array<{ name: string; fn: unknown }> = [];
  const notifications: Array<{ level: string; message: string }> = [];

  let actorSeq = actors.length;
  let itemSeq = items.length;

  const actorCreate = vi.fn(async (data: Record<string, unknown>) => {
    actorSeq += 1;
    const created = wrapMockDoc(data, `created-actor-${actorSeq}`);
    actors.push(created);
    return created;
  });

  const itemCreate = vi.fn(async (data: Record<string, unknown>) => {
    itemSeq += 1;
    const created = wrapMockDoc(data, `created-item-${itemSeq}`);
    items.push(created);
    return created;
  });

  const makeCollection = (list: MockDocRecord[]) => ({
    values: () => list.values(),
    get: (id: string) => list.find((d) => d.id === id) ?? undefined,
    [Symbol.iterator]: () => list[Symbol.iterator](),
  });

  const confirmMock = vi.fn(async () => true);

  const runtime = {
    game: {
      ready: true,
      user: { id: isGM ? "gm-1" : "player-1", isGM },
      actors: makeCollection(actors),
      items: makeCollection(items),
    },
    Actor: { create: actorCreate },
    Item: { create: itemCreate },
    foundry: {
      applications: {
        api: {
          DialogV2: { confirm: confirmMock },
        },
      },
    },
    ui: {
      notifications: {
        info: (message: string) => notifications.push({ level: "info", message }),
        warn: (message: string) => notifications.push({ level: "warn", message }),
        error: (message: string) => notifications.push({ level: "error", message }),
      },
    },
    Hooks: {
      on(name: string, fn: (...args: unknown[]) => void) {
        const list = handlers.get(name) ?? [];
        list.push(fn);
        handlers.set(name, list);
        return fn;
      },
      off(name: string, fn: unknown) {
        hookOffs.push({ name, fn });
        const list = handlers.get(name) ?? [];
        handlers.set(name, list.filter((entry) => entry !== fn));
      },
    },
  };

  const fire = (name: string, ...args: unknown[]) => {
    for (const fn of [...(handlers.get(name) ?? [])]) fn(...args);
  };

  return {
    runtime,
    actors,
    items,
    actorCreate,
    itemCreate,
    confirmMock,
    notifications,
    hookOffs,
    fire,
  };
}

describe("AltMigrationWorkbenchAppPF — GM-Only Legacy pf1 Migration Workbench", () => {
  it("denies non-GM players across every entry point and leaves zero hooks", async () => {
    const { runtime, actorCreate, itemCreate, fire } = createMockRuntime(false);

    expect(isCurrentUserGm(runtime)).toBe(false);
    expect(openMigrationWorkbench({ runtime, freshInstance: true })).toBeNull();
    expect(collectRollbackCandidates(runtime)).toEqual([]);

    const reg = registerMigrationWorkbenchUI(runtime);
    expect(reg.isRegistered).toBe(false);
    expect(reg.open()).toBeNull();
    expect(reg.getApp()).toBeNull();

    const buttons = { tokens: { tools: {} as Record<string, unknown> } };
    expect(attachMigrationWorkbenchSceneControl(buttons, { runtime })).toBe(false);
    fire("getSceneControlButtons", buttons);
    expect(Object.keys(buttons.tokens.tools)).toHaveLength(0);

    const app = new AltMigrationWorkbenchAppPF({ runtime });
    await app.render({ force: true });
    expect(app.rendered).toBe(false);

    const ctx = await app._prepareContext();
    expect(ctx.authorized).toBe(false);
    expect(ctx.rollbackCandidates).toEqual([]);

    expect((await app.loadJsonText(JSON.stringify(makeLegacyActor()))).code).toBe("UNAUTHORIZED");
    expect((await app.loadExportObject(makeLegacyItem())).code).toBe("UNAUTHORIZED");
    expect((await app.commitStagedImport()).code).toBe("UNAUTHORIZED");
    expect((await app.rollbackDocument("Actor", "any", { confirmed: true })).code).toBe("UNAUTHORIZED");
    expect(await app.dispatchAction("switch-mw-tab", {}, { dataset: { tab: "preview" } })).toBeNull();
    expect(actorCreate).not.toHaveBeenCalled();
    expect(itemCreate).not.toHaveBeenCalled();
  });

  it("rejects malformed, oversized, deeply nested, prototype-polluting, and invalid-shape JSON cleanly", () => {
    expect(parseAndValidateImportJson("").code).toBe("EMPTY_INPUT");
    expect(parseAndValidateImportJson("{not json").code).toBe("MALFORMED_JSON");
    expect(parseAndValidateImportJson('"just a string"').code).toBe("INVALID_ROOT");
    expect(parseAndValidateImportJson("[]").code).toBe("EMPTY_ARRAY");
    expect(parseAndValidateImportJson('{"foo": 1}').code).toBe("INVALID_SHAPE");
    expect(parseAndValidateImportJson('{"name": "foo", "version": "1.0.0"}').code).toBe("INVALID_SHAPE");
    expect(parseAndValidateImportJson('{"system": "dnd5e", "actors": []}').code).toBe("UNSUPPORTED_SYSTEM");

    const protoJson = '{"name":"Evil","type":"character","__proto__":{"polluted":true}}';
    const protoRes = parseAndValidateImportJson(protoJson);
    expect(protoRes.ok).toBe(false);
    expect(protoRes.code).toBe("FORBIDDEN_KEY");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const ctorJson = '{"name":"Evil","type":"item","constructor":{"prototype":{"x":1}}}';
    expect(parseAndValidateImportJson(ctorJson).code).toBe("FORBIDDEN_KEY");

    const oversized = JSON.stringify(makeLegacyItem({ description: "x".repeat(256) }));
    expect(parseAndValidateImportJson(oversized, { maxBytes: 128 }).code).toBe("MAX_BYTES");

    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 40; i += 1) deep = { child: deep };
    const deepRes = parseAndValidateImportJson(JSON.stringify({ name: "Deep", type: "loot", system: deep }), {
      maxDepth: 16,
    });
    expect(deepRes.ok).toBe(false);
    expect(deepRes.code).toBe("MAX_DEPTH");

    const tooManyItems = Array.from({ length: 5 }, (_, i) => ({ name: `Item ${i}`, type: "loot" }));
    expect(parseAndValidateImportJson(JSON.stringify(tooManyItems), { maxItems: 3 }).code).toBe("MAX_ITEMS");
  });

  it("performs dry-run preview with zero DB writes, detects collisions, and reports backup badge", async () => {
    const existingActor = wrapMockDoc({ name: "Valeros Legacy", type: "character", system: {} }, "legacy-actor-1");
    const { runtime, actorCreate, itemCreate } = createMockRuntime(true, { actors: [existingActor] });
    const app = new AltMigrationWorkbenchAppPF({ runtime });

    const previewRes = await app.loadJsonText(JSON.stringify(makeLegacyActor()));
    expect(previewRes.ok).toBe(true);
    expect(previewRes.dryRun).toBe(true);
    expect(app.activeTab).toBe("preview");
    expect(actorCreate).not.toHaveBeenCalled();
    expect(itemCreate).not.toHaveBeenCalled();

    const summary = previewRes.summary!;
    expect(summary.inputKind).toBe("actor");
    expect(summary.actorCount).toBe(1);
    expect(summary.liftedRulesCount).toBeGreaterThan(0);
    expect(summary.hasLegacyBackupSnapshot).toBe(true);
    expect(summary.backupVerifiedCount).toBe(1);
    expect(summary.hasCollisions).toBe(true);
    expect(summary.collisions[0]?.matchBy).toBe("id");
    expect(summary.original_book_verified).toBe(false);
  });

  it("commits single Actor, single Item, pf-content array, and World bundle cleanly with legacyBackup intact", async () => {
    const { runtime, actorCreate, itemCreate } = createMockRuntime(true);
    const app = new AltMigrationWorkbenchAppPF({ runtime });

    // 1. Single Actor
    await app.loadJsonText(JSON.stringify(makeLegacyActor()));
    const actorCommit = await app.commitStagedImport();
    expect(actorCommit.ok).toBe(true);
    expect(actorCommit.createdActorsCount).toBe(1);
    expect(actorCreate).toHaveBeenCalledTimes(1);
    const createdActorArg = actorCreate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(createdActorArg._id).toBeUndefined();
    expect((createdActorArg.items as Array<Record<string, unknown>>)?.[0]?._id).toBeUndefined();
    expect(canRollbackDocument(createdActorArg)).toBe(true);
    const nextActorFlags = (createdActorArg.flags as Record<string, Record<string, unknown>>)["pf1-next"];
    expect(nextActorFlags?.customTag).toBe("legacy-keep-me");

    // 2. Single Item
    await app.loadJsonText(JSON.stringify(makeLegacyItem()));
    const itemCommit = await app.commitStagedImport();
    expect(itemCommit.ok).toBe(true);
    expect(itemCommit.createdItemsCount).toBe(1);
    expect(itemCreate).toHaveBeenCalledTimes(1);

    // 3. pf-content item array
    const contentArr = [
      makeLegacyItem({ _id: "c1", name: "Content Buff A" }),
      makeLegacyItem({ _id: "c2", name: "Content Buff B" }),
    ];
    await app.loadJsonText(JSON.stringify(contentArr));
    const contentCommit = await app.commitStagedImport();
    expect(contentCommit.ok).toBe(true);
    expect(contentCommit.createdItemsCount).toBe(2);

    // 4. World bundle (actors + items + packs notice)
    const worldBundle = {
      id: "legacy-world",
      title: "Legacy Campaign",
      system: "pf1",
      actors: [makeLegacyActor({ _id: "wa-1", name: "World Fighter" })],
      items: [makeLegacyItem({ _id: "wi-1", name: "World Buff" })],
      packs: [{ _id: "wp-1", name: "Pack Entry", type: "loot" }],
    };
    const worldPreview = await app.loadJsonText(JSON.stringify(worldBundle));
    expect(worldPreview.summary?.packCount).toBe(1);
    const worldCommit = await app.commitStagedImport();
    expect(worldCommit.ok).toBe(true);
    expect(worldCommit.createdActorsCount).toBe(1);
    expect(worldCommit.createdItemsCount).toBe(1);
    expect(worldCommit.skippedPackCount).toBe(1);
  });

  it("serializes concurrent double-click commits so documents are created only once and allows retry after error", async () => {
    const { runtime, actorCreate } = createMockRuntime(true);
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((res) => {
      releaseFirst = res;
    });

    let callCount = 0;
    actorCreate.mockImplementationOnce(async () => {
      callCount += 1;
      await firstGate;
      return wrapMockDoc({ name: "Race Safe", type: "character", system: {} }, `actor-${callCount}`);
    });

    const app = new AltMigrationWorkbenchAppPF({ runtime });
    await app.loadJsonText(JSON.stringify(makeLegacyActor({ name: "Race Safe" })));

    const p1 = app.commitStagedImport();
    const p2 = app.commitStagedImport();
    releaseFirst();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(actorCreate).toHaveBeenCalledTimes(1);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(false);
    expect(r2.skipped).toBe(true);
    expect(r2.code).toBe("ALREADY_COMMITTED");

    // Failed commit must remain retryable
    actorCreate.mockRejectedValueOnce(new Error("DB write failed"));
    await app.loadJsonText(JSON.stringify(makeLegacyActor({ _id: "retry-1", name: "Retry Actor" })));
    const failed = await app.commitStagedImport();
    expect(failed.ok).toBe(false);
    expect(failed.errors?.[0]).toContain("DB write failed");

    const retried = await app.commitStagedImport();
    expect(retried.ok).toBe(true);
    expect(retried.createdActorsCount).toBe(1);
  });

  it("rolls back legacyBackup bit-for-bit with confirm gate and clears migration flags", async () => {
    const origActor = makeLegacyActor({ _id: "rb-a1", name: "Original Fighter" });
    const migratedActor = importPf1Actor(origActor).document;
    const origItem = makeLegacyItem({ _id: "rb-i1", name: "Original Buff" });
    const migratedItem = importPf1Item(origItem).document;

    const liveActor = wrapMockDoc(migratedActor, "rb-a1");
    const liveItem = wrapMockDoc(migratedItem, "rb-i1");

    const { runtime, confirmMock } = createMockRuntime(true, {
      actors: [liveActor],
      items: [liveItem],
    });
    const app = new AltMigrationWorkbenchAppPF({ runtime });

    const candidates = collectRollbackCandidates(runtime);
    expect(candidates).toHaveLength(2);

    // Cancel confirmation gate -> no update occurs
    confirmMock.mockResolvedValueOnce(false);
    const cancelled = await app.rollbackDocument("Actor", "rb-a1");
    expect(cancelled.ok).toBe(false);
    expect(cancelled.cancelled).toBe(true);
    expect(liveActor.update).not.toHaveBeenCalled();

    // Confirm rollback on Actor -> restores exact legacy fields and unsets backup/meta flags
    confirmMock.mockResolvedValueOnce(true);
    const actorRb = await app.rollbackDocument("Actor", "rb-a1");
    expect(actorRb.ok).toBe(true);
    expect(liveActor.update).toHaveBeenCalledTimes(1);
    expect(liveActor.unsetFlag).toHaveBeenCalledWith("pf1-next", "legacyBackup");
    expect(liveActor.unsetFlag).toHaveBeenCalledWith("pf1-next", "migrationMeta");
    expect(canRollbackDocument(liveActor)).toBe(false);
    expect((liveActor.flags.pf1 as Record<string, unknown>).customTag).toBe("legacy-keep-me");
    expect((liveActor.system as Record<string, unknown>).rules).toBeUndefined();

    // Confirm rollback on Item (concurrent double-click serialized -> updates only once)
    const [itemRb1, itemRb2] = await Promise.all([
      app.rollbackDocument("Item", "rb-i1", { confirmed: true }),
      app.rollbackDocument("Item", "rb-i1", { confirmed: true }),
    ]);
    expect(itemRb1.ok).toBe(true);
    expect(itemRb2.ok).toBe(false);
    expect(itemRb2.code).toBe("NO_BACKUP");
    expect(liveItem.update).toHaveBeenCalledTimes(1);
    expect(canRollbackDocument(liveItem)).toBe(false);
  });

  it("supports init-safe deferred registration, non-GM teardown, clean window classes, and unified singleton", async () => {
    const outerClasses = AltMigrationWorkbenchAppPF.DEFAULT_OPTIONS.classes;
    expect(outerClasses).not.toContain("themed");
    expect(outerClasses).not.toContain("pf1-next-migration-workbench");
    expect(outerClasses).toContain("pf1-next-migration-workbench-window");

    const makeDeferred = () => {
      const handlers = new Map<string, Array<(...args: unknown[]) => void>>();
      const hookOffs: Array<{ name: string; fn: unknown }> = [];
      const runtime = {
        game: {
          ready: false,
          user: null as null | { id: string; isGM: boolean },
          actors: [],
          items: [],
        },
        Hooks: {
          on(name: string, fn: (...args: unknown[]) => void) {
            const list = handlers.get(name) ?? [];
            list.push(fn);
            handlers.set(name, list);
            return fn;
          },
          off(name: string, fn: unknown) {
            hookOffs.push({ name, fn });
            const list = handlers.get(name) ?? [];
            handlers.set(name, list.filter((entry) => entry !== fn));
          },
        },
      };
      const fire = (name: string, ...args: unknown[]) => {
        for (const fn of [...(handlers.get(name) ?? [])]) fn(...args);
      };
      return { runtime, hookOffs, fire };
    };

    // Player resolves after init -> tears down cleanly with zero buttons
    const pEnv = makeDeferred();
    const pReg = registerMigrationWorkbenchUI(pEnv.runtime);
    pEnv.runtime.game.user = { id: "p-1", isGM: false };
    const pButtons = { tokens: { tools: {} as Record<string, unknown> } };
    pEnv.fire("getSceneControlButtons", pButtons);
    expect(Object.keys(pButtons.tokens.tools)).toHaveLength(0);
    pEnv.runtime.game.ready = true;
    pEnv.fire("ready");
    expect(pReg.isRegistered).toBe(false);
    expect(pEnv.hookOffs.length).toBeGreaterThanOrEqual(2);

    // GM resolves after init -> attaches onChange-only tool (v13/v14) and shares singleton
    const gEnv = makeDeferred();
    const gReg = registerMigrationWorkbenchUI(gEnv.runtime);
    gEnv.runtime.game.user = { id: "gm-1", isGM: true };
    const gButtons = { tokens: { tools: {} as Record<string, { onChange?: () => void; onClick?: () => void }> } };
    gEnv.fire("getSceneControlButtons", gButtons);
    expect(gButtons.tokens.tools.migrationWorkbench?.onChange).toBeTypeOf("function");
    expect(gButtons.tokens.tools.migrationWorkbench?.onClick).toBeUndefined();
    gEnv.runtime.game.ready = true;
    gEnv.fire("ready");
    expect(gReg.isRegistered).toBe(true);

    const viaLauncher = openMigrationWorkbench({ runtime: gEnv.runtime });
    const viaController = gReg.open();
    expect(viaLauncher).not.toBeNull();
    expect(viaController).toBe(viaLauncher);

    // Legacy array shape attaches onClick only
    const legacyButtons = [{ name: "token", tools: [] as Array<{ name?: string; onChange?: () => void; onClick?: () => void }> }];
    expect(attachMigrationWorkbenchSceneControl(legacyButtons, { runtime: gEnv.runtime, onClick: () => {} })).toBe(true);
    expect(legacyButtons[0]?.tools[0]?.onClick).toBeTypeOf("function");
    expect(legacyButtons[0]?.tools[0]?.onChange).toBeUndefined();

    gReg.teardown();
    expect(gReg.getApp()).toBeNull();
  });

  it("keeps migration-workbench.css pure on root --pf1n-* tokens and cleans visible developer badges in migration-workbench.hbs", () => {
    const cssPath = resolve(process.cwd(), "css/next/migration-workbench.css");
    const css = readFileSync(cssPath, "utf8");
    const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(cssNoComments).not.toMatch(/@scope\b/);
    expect(cssNoComments).not.toMatch(/\.themed\b/);
    expect(cssNoComments).not.toMatch(/--pf1n-amber\b/);
    expect(cssNoComments).not.toMatch(/--pf1n-gold\b/);
    expect(cssNoComments.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(cssNoComments.match(/\brgba?\s*\(/gi) ?? []).toEqual([]);
    expect(cssNoComments.match(/\bhsla?\s*\(/gi) ?? []).toEqual([]);
    expect(cssNoComments.match(/--mw-/g) ?? []).toEqual([]);
    expect(cssNoComments.match(/999px/gi) ?? []).toEqual([]);
    expect(cssNoComments.match(/\bopacity\s*:\s*0?\.\d+|\bopacity\s*:\s*0\b/gi) ?? []).toEqual([]);
    expect(hexToHsl("#2c606d").h).toBeGreaterThan(68);

    const outerClasses = AltMigrationWorkbenchAppPF.DEFAULT_OPTIONS.classes;
    expect(outerClasses).toContain("is-shell-managed");
    expect((AltMigrationWorkbenchAppPF.DEFAULT_OPTIONS as { position?: { height?: unknown } }).position?.height).toBe("auto");

    const hbsPath = resolve(process.cwd(), "public/templates/ux-next/migration-workbench.hbs");
    const hbs = readFileSync(hbsPath, "utf8");
    expect(hbs).toContain("{{#if authorized}}");
    expect(hbs).toContain("pf1n-app-shell");
    expect(hbs).toContain("pf1n-app-footer");
    expect(hbs).toContain("pf1n-tag pf1n-tag--neutral");
    expect(hbs).toContain("Backup Verified");
    expect(hbs).toContain('data-original-book-verified="false"');
    expect(hbs).not.toContain("legacyBackup Verified");
    expect(hbs).not.toContain("original_book_verified: false");
    expect(hbs).not.toContain("Unverified Source");
    expect(hbs).not.toContain("physical or official Paizo sourcebooks");
    expect(hbs).not.toMatch(/\btitle="/);
    expect(hbs).not.toMatch(/\bstyle\s*=/i);
    expect(hbs).not.toContain("{{{");
  });

  it("rolls back created docs on mid-batch failure, guards in-flight commits, handles DAGs & file read errors, and restores embedded items & copied flags", async () => {
    // IU-01: Mid-batch failure rolls back already-created doc so retry creates zero duplicates
    const createdRefs: MockDocRecord[] = [];
    const { runtime, itemCreate } = createMockRuntime(true);
    itemCreate
      .mockImplementationOnce(async (data: Record<string, unknown>) => {
        const doc = wrapMockDoc(data, "mid-1");
        createdRefs.push(doc);
        return doc;
      })
      .mockRejectedValueOnce(new Error("Second item failed"));

    const app = new AltMigrationWorkbenchAppPF({ runtime });
    await app.loadJsonText(JSON.stringify([
      makeLegacyItem({ _id: "i1", name: "First Item" }),
      makeLegacyItem({ _id: "i2", name: "Second Item" }),
    ]));
    const midFail = await app.commitStagedImport();
    expect(midFail.ok).toBe(false);
    expect(midFail.rolledBackCount).toBe(1);
    expect(midFail.createdItemsCount).toBe(0);
    expect(createdRefs[0]?.delete).toHaveBeenCalledTimes(1);

    const retryOk = await app.commitStagedImport();
    expect(retryOk.ok).toBe(true);
    expect(retryOk.createdItemsCount).toBe(2);

    // IU-03: Staging or clearing during an in-flight commit is rejected cleanly
    const raceEnv = createMockRuntime(true);
    let releaseRace!: () => void;
    const raceGate = new Promise<void>((res) => {
      releaseRace = res;
    });
    raceEnv.actorCreate.mockImplementationOnce(async (data: Record<string, unknown>) => {
      await raceGate;
      return wrapMockDoc(data, "race-actor-1");
    });
    const raceApp = new AltMigrationWorkbenchAppPF({ runtime: raceEnv.runtime });
    await raceApp.loadJsonText(JSON.stringify(makeLegacyActor({ name: "In-Flight" })));
    const commitPromise = raceApp.commitStagedImport();
    expect((await raceApp.loadJsonText(JSON.stringify(makeLegacyItem()))).code).toBe("COMMIT_IN_FLIGHT");
    expect((await raceApp.loadExportObject(makeLegacyItem())).code).toBe("COMMIT_IN_FLIGHT");
    expect((await raceApp.clearStagedImport())?.code).toBe("COMMIT_IN_FLIGHT");
    releaseRace();
    expect((await commitPromise).ok).toBe(true);

    // IU-04: Shared DAG sub-object passes; true circular ref fails
    const sharedSub = { value: 14 };
    const dagActor = {
      name: "DAG Hero",
      type: "character",
      system: { abilities: { str: sharedSub, con: sharedSub } },
    };
    const dagRes = await raceApp.loadExportObject(dagActor);
    expect(dagRes.ok).toBe(true);
    const cyclicActor: Record<string, unknown> = { name: "Cycle", type: "character", system: {} };
    cyclicActor.self = cyclicActor;
    expect((await raceApp.loadExportObject(cyclicActor)).code).toBe("CIRCULAR_REF");

    // IU-05: Unreadable file returns FILE_READ_ERROR cleanly
    const badFileRes = await raceApp.loadFile({
      name: "broken.json",
      size: 64,
      text: async () => {
        throw new Error("Permission denied");
      },
    });
    expect(badFileRes.ok).toBe(false);
    expect(badFileRes.code).toBe("FILE_READ_ERROR");

    // IU-02: Rollback restores embedded Actor items via embedded API, unsets copied flags, and handles DB error
    const origActor = makeLegacyActor({ _id: "emb-a1", name: "Embedded Hero" });
    const migratedActor = importPf1Actor(origActor).document;
    const liveEmbedded = wrapMockDoc(migratedActor, "emb-a1", { withEmbeddedApi: true });
    liveEmbedded.items = [{ id: "live-item-1", _id: "live-item-1", name: "Migrated Ring", type: "equipment" }];
    const rbEnv = createMockRuntime(true, { actors: [liveEmbedded] });
    const rbApp = new AltMigrationWorkbenchAppPF({ runtime: rbEnv.runtime });
    const rbRes = await rbApp.rollbackDocument("Actor", "emb-a1", { confirmed: true });
    expect(rbRes.ok).toBe(true);
    expect(liveEmbedded.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["live-item-1"]);
    expect(liveEmbedded.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const recreatedItem = (liveEmbedded.createEmbeddedDocuments?.mock.calls[0]?.[1] as Array<Record<string, unknown>>)?.[0];
    const createOpts = liveEmbedded.createEmbeddedDocuments?.mock.calls[0]?.[2] as Record<string, unknown> | undefined;
    expect(recreatedItem?._id).toBe("item-ring-1");
    expect(createOpts).toEqual({ keepId: true });
    expect(liveEmbedded.unsetFlag).toHaveBeenCalledWith("pf1-next", "customTag");
    expect(liveEmbedded.unsetFlag).toHaveBeenCalledWith("pf1-next", "legacyBackup");
    expect(liveEmbedded.unsetFlag).toHaveBeenCalledWith("pf1-next", "migrationMeta");

    // Rollback DB failure returns ROLLBACK_ERROR instead of unhandled rejection
    const failActor = wrapMockDoc(importPf1Actor(makeLegacyActor({ _id: "fail-rb-1" })).document, "fail-rb-1");
    failActor.update.mockRejectedValueOnce(new Error("Write rejected"));
    const failEnv = createMockRuntime(true, { actors: [failActor] });
    const failApp = new AltMigrationWorkbenchAppPF({ runtime: failEnv.runtime });
    const failRes = await failApp.rollbackDocument("Actor", "fail-rb-1", { confirmed: true });
    expect(failRes.ok).toBe(false);
    expect(failRes.code).toBe("ROLLBACK_ERROR");
  });
});
