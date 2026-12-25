import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error .mjs runtime module without bundled .d.ts
import { LEGACY_SYSTEM_ID, MIGRATION_SCHEMA_VERSION, SYSTEM_ID } from "../../module/const.mjs";
import {
  PF1E_NEXT_ENGINE_VERSION,
  PF1E_NEXT_MIGRATION_SCHEMA_VERSION,
} from "../../module/engine/index";
import {
  IMPORTER_SCHEMA_VERSION,
  copyLegacyPf1FlagsToNext,
  importPf1Actor,
  importPf1Item,
  importPf1World,
  rollbackImportedDocument,
  rollbackImportedWorld,
} from "../../module/compat/pf1-importer";
import { PF1_NEXT_SYSTEM_VERSION } from "../../module/compat/roguelike-bridge";
import {
  PF1_NEXT_SYSTEM_ID as ASSEMBLER_SYSTEM_ID,
  PF1_NEXT_SYSTEM_VERSION as ASSEMBLER_SYSTEM_VERSION,
// @ts-expect-error .mjs runtime module without bundled .d.ts
} from "../../tools/ap_encounter_assembler.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * Minimal Foundry `isNewerVersion` implementation matching Foundry VTT v14 semantics
 * for dot-separated numeric versions with optional prerelease suffixes.
 */
function isNewerVersion(v1: string, v0: string): boolean {
  const parse = (v: string) => {
    const [core = "0", pre = ""] = String(v).split("-", 2);
    const nums = core.split(".").map((n) => Number.parseInt(n, 10) || 0);
    return { nums, pre };
  };
  const a = parse(v1);
  const b = parse(v0);
  const len = Math.max(a.nums.length, b.nums.length);
  for (let i = 0; i < len; i += 1) {
    const av = a.nums[i] ?? 0;
    const bv = b.nums[i] ?? 0;
    if (av !== bv) return av > bv;
  }
  if (a.pre === b.pre) return false;
  if (!a.pre) return true;
  if (!b.pre) return false;
  return a.pre > b.pre;
}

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

function deepClone<T>(value: T): T {
  return structuredClone(value);
}

function isEmpty(obj: unknown): boolean {
  if (obj === null || obj === undefined) return true;
  if (typeof obj !== "object") return false;
  return Object.keys(obj).length === 0;
}

interface SettingRecord {
  key: string;
  value: unknown;
  delete?: () => Promise<void>;
}

function createMockFoundry(options: {
  systemVersion?: string;
  registeredSettings?: string[];
  worldRecords?: SettingRecord[];
  initialValues?: Record<string, unknown>;
  coreSheetClasses?: Record<string, Record<string, string>>;
} = {}) {
  const systemVersion = options.systemVersion ?? "0.1.0-alpha.1";
  const worldRecords: SettingRecord[] = (options.worldRecords ?? []).map((r) => ({ ...r }));
  const values = new Map<string, unknown>(Object.entries(options.initialValues ?? {}));
  const registered = new Set<string>(
    options.registeredSettings ?? [
      `${SYSTEM_ID}.systemMigrationVersion`,
      `${SYSTEM_ID}.rulesetVariant`,
      `${SYSTEM_ID}.units`,
      `${SYSTEM_ID}.autoApplyDamage`,
      `${SYSTEM_ID}.skills`,
      `${SYSTEM_ID}.showNpcDcAndAc`,
    ],
  );
  const notifications = {
    info: vi.fn(() => ({ id: "info-id", update: vi.fn() })),
    warn: vi.fn(() => "warn-id"),
    error: vi.fn(() => "err-id"),
    success: vi.fn(() => "ok-id"),
    remove: vi.fn(),
  };

  let coreSheetClasses: Record<string, Record<string, string>> = deepClone(options.coreSheetClasses ?? {});

  const settingsGet = vi.fn((namespace: string, key: string) => {
    if (namespace === "core" && key === "sheetClasses") return deepClone(coreSheetClasses);
    const full = `${namespace}.${key}`;
    if (values.has(full)) return values.get(full);
    if (full === `${SYSTEM_ID}.systemMigrationVersion`) return "0.0.0";
    if (full === `${SYSTEM_ID}.skills`) return { background: false };
    return undefined;
  });

  const settingsSet = vi.fn(async (namespace: string, key: string, value: unknown) => {
    if (namespace === "core" && key === "sheetClasses") {
      coreSheetClasses = deepClone(value as Record<string, Record<string, string>>);
      return value;
    }
    const full = `${namespace}.${key}`;
    values.set(full, value);
    const existing = worldRecords.find((r) => r.key === full);
    if (existing) existing.value = JSON.stringify(value);
    else worldRecords.push({ key: full, value: JSON.stringify(value) });
    return value;
  });

  const _del = Symbol("delete");
  const foundryMock = {
    utils: {
      isNewerVersion,
      getProperty,
      setProperty,
      deepClone,
      isEmpty,
      mergeObject: (orig: Record<string, unknown>, other: Record<string, unknown>) => ({ ...orig, ...other }),
      logCompatibilityWarning: vi.fn(),
    },
    abstract: {
      EmbeddedCollection: class EmbeddedCollection {},
    },
    documents: {
      modifyBatch: vi.fn(async () => []),
    },
    data: {
      operators: {
        ForcedReplacement: class ForcedReplacement {},
      },
    },
  };

  class MockItem {
    id?: string;
    name?: string;
    type?: string;
    system: Record<string, unknown>;
    flags: Record<string, unknown>;
    effects: unknown[];
    parent: unknown;
    pack: unknown;
    actor: unknown;
    constructor(data: Record<string, unknown>) {
      this.id = data._id as string | undefined;
      this.name = data.name as string | undefined;
      this.type = data.type as string | undefined;
      this.system = (data.system as Record<string, unknown>) ?? {};
      this.flags = (data.flags as Record<string, unknown>) ?? {};
      this.effects = (data.effects as unknown[]) ?? [];
    }
    toObject() {
      return deepClone({
        _id: this.id,
        name: this.name,
        type: this.type,
        system: this.system,
        flags: this.flags,
        effects: this.effects,
      });
    }
  }
  Object.assign(MockItem, { implementation: MockItem });

  const configMock = {
    Actor: {
      dataModels: {
        character: { pruneData: vi.fn() },
        npc: { pruneData: vi.fn() },
      },
    },
    Item: {
      dataModels: {
        equipment: { pruneData: vi.fn() },
        loot: { pruneData: vi.fn() },
        weapon: { pruneData: vi.fn() },
        feat: { pruneData: vi.fn() },
        buff: { pruneData: vi.fn() },
        container: { pruneData: vi.fn() },
      },
    },
  };

  const gameMock = {
    system: {
      id: SYSTEM_ID,
      version: systemVersion,
      documentTypes: {
        Actor: { character: {}, npc: {} },
        Item: { equipment: {}, loot: {}, weapon: {}, feat: {}, buff: {}, container: {} },
      },
    },
    user: { isGM: true },
    users: { activeGM: { isSelf: true } },
    actors: Object.assign([], { size: 0, invalidDocumentIds: new Set<string>() }),
    items: Object.assign([], { size: 0, invalidDocumentIds: new Set<string>() }),
    scenes: Object.assign([], { size: 0, invalidDocumentIds: new Set<string>() }),
    messages: Object.assign([], { size: 0, invalidDocumentIds: new Set<string>() }),
    packs: Object.assign([], { filter: () => [] }),
    settings: {
      get: settingsGet,
      set: settingsSet,
      settings: registered,
      storage: {
        get: (scope: string) => (scope === "world" ? worldRecords : []),
      },
    },
  };

  const pf1Mock = {
    const: { SYSTEM_ID, LEGACY_SYSTEM_ID, MIGRATION_SCHEMA_VERSION },
    utils: {
      yieldRender: vi.fn(async () => {}),
      internal: { callOldHook: vi.fn() },
    },
    migrations: {
      check: vi.fn(() => ({ need: true, from: "0.0.0" })),
      isMigrating: false,
      settings: { migrate: vi.fn(async () => {}) },
      world: {
        migrate: vi.fn(async () => {}),
        migrateActors: vi.fn(async () => {}),
        migrateItems: vi.fn(async () => {}),
        migrateScenes: vi.fn(async () => {}),
      },
      chat: { migrate: vi.fn(async () => {}) },
      migrateCompendiums: vi.fn(async () => {}),
    },
  };

  const hooksMock = { callAll: vi.fn() };
  const constMock = { ACTIVE_EFFECT_SHOW_ICON: { ALWAYS: 1, CONDITIONAL: 2 } };
  const tokenDocMock = {
    schema: {
      getInitialValue: () => ({
        sight: { saturation: 0, brightness: 0, attenuation: 0, contrast: 0, range: 0, visionMode: "basic" },
      }),
    },
  };

  vi.stubGlobal("foundry", foundryMock);
  vi.stubGlobal("game", gameMock);
  vi.stubGlobal("ui", { notifications });
  vi.stubGlobal("pf1", pf1Mock);
  vi.stubGlobal("Hooks", hooksMock);
  vi.stubGlobal("CONST", constMock);
  vi.stubGlobal("TokenDocument", tokenDocMock);
  vi.stubGlobal("Item", MockItem);
  vi.stubGlobal("CONFIG", configMock);
  vi.stubGlobal("_del", _del);
  vi.stubGlobal("_loc", (s: string) => s);

  return {
    gameMock,
    foundryMock,
    notifications,
    pf1Mock,
    worldRecords,
    values,
    settingsGet,
    settingsSet,
    getCoreSheetClasses: () => coreSheetClasses,
    MockItem,
    _del,
  };
}

// Mock @app/migration/migration-dialog.mjs imported by migration-utils.mjs
vi.mock("@app/migration/migration-dialog.mjs", () => ({
  MigrationDialog: { initialize: vi.fn(async () => {}) },
}));

describe("Migration decoupling, marker unification, and legacy copy", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("exposes a single canonical MIGRATION_SCHEMA_VERSION with zero 12.0.0-next.0 literals in owned files", () => {
    expect(MIGRATION_SCHEMA_VERSION).toBe("12.0.0");
    expect(PF1E_NEXT_MIGRATION_SCHEMA_VERSION).toBe(MIGRATION_SCHEMA_VERSION);
    expect(PF1E_NEXT_ENGINE_VERSION).toBe(MIGRATION_SCHEMA_VERSION);
    expect(IMPORTER_SCHEMA_VERSION).toBe(MIGRATION_SCHEMA_VERSION);
    expect(PF1_NEXT_SYSTEM_VERSION).toBe(MIGRATION_SCHEMA_VERSION);
    expect(ASSEMBLER_SYSTEM_ID).toBe(SYSTEM_ID);
    expect(ASSEMBLER_SYSTEM_VERSION).toBe(MIGRATION_SCHEMA_VERSION);

    const ownedFiles = [
      "module/engine/index.ts",
      "module/compat/pf1-importer.ts",
      "module/compat/roguelike-bridge.ts",
      "tools/ap_encounter_assembler.mjs",
      "tools/foundry-harness/seed-world.mjs",
    ];
    for (const rel of ownedFiles) {
      const src = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
      expect(src, `${rel} must not hard-code 12.0.0-next.0`).not.toContain("12.0.0-next.0");
    }
  });

  it.each(["0.1.0-alpha.1", "0.1.0"])(
    "decouples check() and world.migrate() from game.system.version=%s on fresh boot and second boot",
    async (systemVersion) => {
      const env = createMockFoundry({ systemVersion });
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const migrationMod = await import("../../module/migration/migration.mjs");
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const worldMod = await import("../../module/migration/world-migration.mjs");

      // First boot on fresh world: unset pf1-next.systemMigrationVersion defaults to 0.0.0
      const firstCheck = migrationMod.check();
      expect(firstCheck).toEqual({ need: true, from: "0.0.0" });

      env.pf1Mock.migrations.check = vi.fn(() => firstCheck);
      await worldMod.migrate({ from: "0.0.0", dialog: false });

      expect(env.settingsSet).toHaveBeenCalledWith(SYSTEM_ID, "systemMigrationVersion", MIGRATION_SCHEMA_VERSION);
      expect(env.pf1Mock.migrations.settings.migrate).toHaveBeenCalledTimes(1);
      expect(env.notifications.error).not.toHaveBeenCalled();

      // Second boot with public version 0.1.0-alpha.1 / 0.1.0 must NOT loop or report Unsupported
      const secondCheck = migrationMod.check();
      expect(secondCheck).toEqual({ need: false, from: MIGRATION_SCHEMA_VERSION });
      expect(isNewerVersion("0.82.5", secondCheck.from)).toBe(false);
    },
  );

  it("detects legacy pf1 world versions (10.0, 11.8, and unsupported 0.80.0) without clobbering stamped pf1-next worlds", async () => {
    // Legacy 10.0 world
    createMockFoundry({
      systemVersion: "0.1.0-alpha.1",
      worldRecords: [{ key: "pf1.systemMigrationVersion", value: JSON.stringify("10.0") }],
    });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const mod10 = await import("../../module/migration/migration.mjs");
    expect(mod10.check()).toEqual({ need: true, from: "10.0" });
    expect(isNewerVersion("0.82.5", "10.0")).toBe(false);

    // Legacy 11.8 world
    vi.resetModules();
    createMockFoundry({
      systemVersion: "0.1.0-alpha.1",
      worldRecords: [{ key: "pf1.systemMigrationVersion", value: JSON.stringify("11.8") }],
    });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const mod11 = await import("../../module/migration/migration.mjs");
    expect(mod11.check()).toEqual({ need: true, from: "11.8" });

    // Unsupported legacy 0.80.0 world
    vi.resetModules();
    createMockFoundry({
      systemVersion: "0.1.0-alpha.1",
      worldRecords: [{ key: "pf1.systemMigrationVersion", value: JSON.stringify("0.80.0") }],
    });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const modOld = await import("../../module/migration/migration.mjs");
    expect(modOld.check()).toEqual({ need: true, from: "0.80.0" });
    expect(isNewerVersion("0.82.5", "0.80.0")).toBe(true);

    // Already migrated pf1-next world ignores stale legacy pf1.systemMigrationVersion
    vi.resetModules();
    createMockFoundry({
      systemVersion: "0.1.0-alpha.1",
      initialValues: { [`${SYSTEM_ID}.systemMigrationVersion`]: MIGRATION_SCHEMA_VERSION },
      worldRecords: [{ key: "pf1.systemMigrationVersion", value: JSON.stringify("11.8") }],
    });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const modDone = await import("../../module/migration/migration.mjs");
    expect(modDone.check()).toEqual({ need: false, from: MIGRATION_SCHEMA_VERSION });
  });

  it("unifies migration markers onto flags['pf1-next'].migration with legacy read fallback and idempotency", async () => {
    createMockFoundry({ systemVersion: "0.1.0-alpha.1" });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const utils = await import("../../module/migration/migration-utils.mjs");

    // Legacy-only marker is readable for diagnostics but NOT considered migrated into pf1-next
    const legacyDoc = { flags: { pf1: { migration: "12.0.0", rollOptions: { all: { test: true } } } } };
    expect(utils.getMigratedVersion(legacyDoc)).toBe("12.0.0");
    expect(utils.isMigrated(legacyDoc)).toBe(false);
    expect(utils.hasCurrentMigrationMarker(legacyDoc)).toBe(false);

    // Stamp active marker and copy legacy flags into updateData
    const updateData: Record<string, unknown> = {};
    utils.copyLegacyDocumentFlags(legacyDoc, updateData);
    utils.setMigratedVersion(updateData);
    expect(getProperty(updateData, `flags.${SYSTEM_ID}.migration`)).toBe(MIGRATION_SCHEMA_VERSION);
    expect(getProperty(updateData, `flags.${SYSTEM_ID}.rollOptions`)).toEqual({ all: { test: true } });

    // Second pass sees active pf1-next marker and skips even when game.system.version is 0.1.0-alpha.1
    const migratedDoc = {
      flags: {
        pf1: { migration: "12.0.0", rollOptions: { all: { test: true } } },
        [SYSTEM_ID]: { migration: MIGRATION_SCHEMA_VERSION, rollOptions: { all: { test: true } } },
      },
    };
    expect(utils.isMigrated(migratedDoc)).toBe(true);
    expect(utils.hasCurrentMigrationMarker(migratedDoc)).toBe(true);
    expect(utils.getMigratedVersion(migratedDoc)).toBe(MIGRATION_SCHEMA_VERSION);

    // Does not overwrite existing pf1-next flags (including false / 0 / "")
    const conflictDoc = {
      flags: {
        pf1: { container: "old-bag", rollOptions: { legacy: true }, choices: { a: "old" } },
        [SYSTEM_ID]: { container: "new-bag", choices: "" },
      },
    };
    const conflictUpdate: Record<string, unknown> = {};
    const copied = utils.copyLegacyDocumentFlags(conflictDoc, conflictUpdate);
    expect(copied).toBe(1);
    expect(getProperty(conflictUpdate, `flags.${SYSTEM_ID}.rollOptions`)).toEqual({ legacy: true });
    expect(getProperty(conflictUpdate, `flags.${SYSTEM_ID}.container`)).toBeUndefined();
    expect(getProperty(conflictUpdate, `flags.${SYSTEM_ID}.choices`)).toBeUndefined();
  });

  it("migrates tokens, active effects, and scenes onto pf1-next markers cleanly and idempotently", async () => {
    const env = createMockFoundry({ systemVersion: "0.1.0-alpha.1" });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const tokenMod = await import("../../module/migration/token-migration.mjs");
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const aeMod = await import("../../module/migration/ae-migration.mjs");
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const sceneMod = await import("../../module/migration/scene-migration.mjs");
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const itemMod = await import("../../module/migration/item-migration.mjs");

    // Token migration: copies customVisionRules: true, deletes legacy lowLightVision, stamps pf1-next.migration
    let tokenUpdate: Record<string, unknown> | null = null;
    const token = {
      flags: {
        pf1: {
          migration: "11.8",
          lowLightVision: true,
          disableLowLight: false,
          customVisionRules: true,
        },
        [SYSTEM_ID]: {
          staticSize: true,
        },
      },
      toObject: () => ({ sight: { visionMode: "basic", range: 0 }, detectionModes: [] }),
      update: vi.fn(async (data: Record<string, unknown>) => {
        tokenUpdate = data;
        return data;
      }),
    };
    await tokenMod.migrate(token);
    expect(tokenUpdate).not.toBeNull();
    expect(getProperty(tokenUpdate!, `flags.${SYSTEM_ID}.migration`)).toBe(MIGRATION_SCHEMA_VERSION);
    expect(getProperty(tokenUpdate!, `flags.${SYSTEM_ID}.customVisionRules`)).toBe(true);
    expect(getProperty(tokenUpdate!, `flags.${SYSTEM_ID}.disableLowLight`)).toBeUndefined();
    expect(getProperty(tokenUpdate!, `flags.${LEGACY_SYSTEM_ID}.lowLightVision`)).toBe(env._del);

    // Already migrated token with only active flags produces null (idempotent)
    const cleanToken = {
      flags: {
        [SYSTEM_ID]: {
          migration: MIGRATION_SCHEMA_VERSION,
          customVisionRules: true,
        },
      },
      toObject: () => ({ sight: { visionMode: "basic", range: 0 }, detectionModes: [] }),
      update: vi.fn(),
    };
    expect(await tokenMod.migrate(cleanToken)).toBeNull();
    expect(cleanToken.update).not.toHaveBeenCalled();

    // ActiveEffect migration: converts pf1.show -> showIcon and copies other legacy flags without clobbering
    const ae = {
      statuses: ["pf1_blind"],
      flags: {
        pf1: { show: true, customNote: "from-pf1", existing: "legacy" },
        [SYSTEM_ID]: { existing: "keep-next" },
      },
    };
    const aeUpdate = await aeMod.migrate(ae, { commit: false }) as Record<string, unknown>;
    expect(aeUpdate.statuses).toEqual(["blind"]);
    expect(aeUpdate.showIcon).toBe(1);
    expect(getProperty(aeUpdate, `flags.${LEGACY_SYSTEM_ID}.show`)).toBe(env._del);
    expect(getProperty(aeUpdate, `flags.${SYSTEM_ID}.customNote`)).toBe("from-pf1");
    expect(getProperty(aeUpdate, `flags.${SYSTEM_ID}.existing`)).toBeUndefined();

    // Scene migration: stamps pf1-next.migration = MIGRATION_SCHEMA_VERSION
    const scene = {
      name: "Test Arena",
      uuid: "Scene.1",
      tokens: [{
        isOwner: true,
        isLinked: true,
        flags: { [SYSTEM_ID]: { migration: MIGRATION_SCHEMA_VERSION } },
      }],
      setFlag: vi.fn(async () => {}),
    };
    const migrated = await sceneMod.migrate(scene, { fast: true });
    expect(migrated).toBe(true);
    expect(scene.setFlag).toHaveBeenCalledWith(SYSTEM_ID, "migration", MIGRATION_SCHEMA_VERSION);

    // Item migration: stamps flags['pf1-next'].migration onto itemUpdate (not wrapper) and copies container
    const legacyItem = new env.MockItem({
      _id: "item-legacy-1",
      name: "Backpack Rope",
      type: "loot",
      system: { subType: "gear" },
      flags: {
        pf1: { migration: "11.8", container: "bag-old", customTag: "copied" },
        [SYSTEM_ID]: { customTag: "preserve-next" },
      },
      effects: [],
    });
    const itemOps = await itemMod.migrate(legacyItem, { commit: false, marker: true, legacy: true }) as Array<{ updates: Array<Record<string, unknown>> }>;
    expect(itemOps).toHaveLength(1);
    const itemPatch = itemOps[0]!.updates[0]!;
    expect(getProperty(itemPatch, `flags.${SYSTEM_ID}.migration`)).toBe(MIGRATION_SCHEMA_VERSION);
    expect(getProperty(itemPatch, `flags.${SYSTEM_ID}.container`)).toBe("bag-old");
    expect(getProperty(itemPatch, `flags.${SYSTEM_ID}.customTag`)).toBeUndefined();

    // Second pass on already-stamped item returns null (idempotent)
    const stampedItem = new env.MockItem({
      _id: "item-legacy-1",
      name: "Backpack Rope",
      type: "loot",
      system: { subType: "gear" },
      flags: {
        [SYSTEM_ID]: { migration: MIGRATION_SCHEMA_VERSION, container: "bag-old", customTag: "preserve-next" },
      },
      effects: [],
    });
    expect(await itemMod.migrate(stampedItem, { commit: false, marker: true, legacy: true })).toBeNull();
  });

  it("copies legacy pf1 world settings into pf1-next once without clobbering existing values", async () => {
    const deleteBgsk = vi.fn(async () => {});
    const env = createMockFoundry({
      systemVersion: "0.1.0-alpha.1",
      worldRecords: [
        { key: "pf1.rulesetVariant", value: JSON.stringify("eitr_2021") },
        { key: "pf1.units", value: JSON.stringify("metric") },
        { key: "pf1.autoApplyDamage", value: JSON.stringify(true) },
        { key: "pf1.showNpcDcAndAc", value: JSON.stringify("all") },
        { key: "pf1.unknownLegacyKey", value: JSON.stringify("ignored") },
        { key: "pf1.systemMigrationVersion", value: JSON.stringify("11.8") },
        { key: "pf1.allowBackgroundSkills", value: JSON.stringify(false), delete: deleteBgsk },
        // Existing pf1-next settings (including falsy false!) must NOT be overwritten
        { key: `${SYSTEM_ID}.autoApplyDamage`, value: JSON.stringify(false) },
        { key: `${SYSTEM_ID}.showNpcDcAndAc`, value: JSON.stringify("gm-only") },
      ],
      initialValues: {
        [`${SYSTEM_ID}.autoApplyDamage`]: false,
        [`${SYSTEM_ID}.showNpcDcAndAc`]: "gm-only",
        [`${SYSTEM_ID}.skills`]: { background: false },
      },
      // Missing sheetClasses.Actor must not throw
      coreSheetClasses: {},
    });

    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const settingMod = await import("../../module/migration/setting-migration.mjs");
    const copiedFirst = await settingMod.copyLegacyWorldSettings();
    expect(copiedFirst).toEqual(["rulesetVariant", "units"]);
    expect(env.values.get(`${SYSTEM_ID}.rulesetVariant`)).toBe("eitr_2021");
    expect(env.values.get(`${SYSTEM_ID}.units`)).toBe("metric");
    expect(env.values.get(`${SYSTEM_ID}.autoApplyDamage`)).toBe(false);
    expect(env.values.get(`${SYSTEM_ID}.showNpcDcAndAc`)).toBe("gm-only");
    expect(env.values.has(`${SYSTEM_ID}.unknownLegacyKey`)).toBe(false);
    expect(env.values.has(`${SYSTEM_ID}.systemMigrationVersion`)).toBe(false);

    // Legacy pf1 entries remain untouched as read-only backup
    expect(env.worldRecords.some((r) => r.key === "pf1.rulesetVariant")).toBe(true);

    // Running copy again is a strict no-op
    const copiedSecond = await settingMod.copyLegacyWorldSettings();
    expect(copiedSecond).toEqual([]);

    // Full migrate() handles JSON-string "false" allowBackgroundSkills safely and preserves legacy setting for rollback
    await settingMod.migrate();
    expect(env.values.get(`${SYSTEM_ID}.skills`)).toEqual({ background: false });
    expect(deleteBgsk).not.toHaveBeenCalled();
  });

  it("copies legacy flags in pf1-importer.ts without clobbering pf1-next values and preserves lossless rollback", () => {
    const legacyItem = {
      _id: "item-1",
      name: "Silver Dagger",
      type: "weapon",
      system: { equipped: true },
      flags: {
        pf1: {
          migration: "11.8",
          container: "bag-1",
          choices: { dmg: "piercing" },
        },
        "pf1-next": {
          container: "next-bag-override",
        },
      },
    };

    const copyRes = copyLegacyPf1FlagsToNext(legacyItem);
    expect(copyRes.copiedKeys).toEqual(["choices"]);
    expect(getProperty(copyRes.document, "flags.pf1-next.container")).toBe("next-bag-override");
    expect(getProperty(copyRes.document, "flags.pf1-next.choices")).toEqual({ dmg: "piercing" });
    expect(getProperty(copyRes.document, "flags.pf1-next.migration")).toBeUndefined();
    expect(getProperty(copyRes.document, "flags.pf1.container")).toBe("bag-1");

    const importedItem = importPf1Item(legacyItem);
    expect(getProperty(importedItem.document, "flags.pf1-next.container")).toBe("next-bag-override");
    expect(getProperty(importedItem.document, "flags.pf1-next.choices")).toEqual({ dmg: "piercing" });
    expect(getProperty(importedItem.document, "flags.pf1-next.migrationMeta.schemaVersion")).toBe(MIGRATION_SCHEMA_VERSION);
    expect(rollbackImportedDocument(importedItem.document)).toEqual(legacyItem);

    const legacyActor = {
      _id: "actor-1",
      name: "Ezren",
      type: "character",
      system: { abilities: { int: { value: 18 } } },
      flags: {
        pf1: {
          rollOptions: { all: { flanking: true } },
          choices: { deity: "none" },
        },
      },
      items: [legacyItem],
    };

    const importedActor = importPf1Actor(legacyActor);
    expect(getProperty(importedActor.document, "flags.pf1-next.rollOptions")).toEqual({ all: { flanking: true } });
    expect(getProperty(importedActor.document, "flags.pf1-next.choices")).toEqual({ deity: "none" });
    const embeddedItems = importedActor.document.items as Record<string, unknown>[];
    expect(getProperty(embeddedItems[0]!, "flags.pf1-next.choices")).toEqual({ dmg: "piercing" });
    expect(getProperty(embeddedItems[0]!, "flags.pf1-next.container")).toBe("next-bag-override");
    expect(rollbackImportedDocument(importedActor.document)).toEqual(legacyActor);

    const legacyWorld = {
      id: "legacy-world",
      system: "pf1",
      actors: [legacyActor],
      items: [legacyItem],
      flags: {
        pf1: { customWorldFlag: "hello" },
      },
    };
    const importedWorld = importPf1World(legacyWorld);
    expect(importedWorld.world.system).toBe(SYSTEM_ID);
    expect(getProperty(importedWorld.world, "flags.pf1-next.customWorldFlag")).toBe("hello");
    expect(rollbackImportedWorld(importedWorld.world)).toEqual(legacyWorld);
  });

  it("blocks non-GM clients from running world settings migration and skips non-world settings / tolerates set errors", async () => {
    const deleteBgsk = vi.fn(async () => {});
    const env = createMockFoundry({
      systemVersion: "0.1.0-alpha.1",
      worldRecords: [
        { key: "pf1.rulesetVariant", value: JSON.stringify("eitr_2021") },
        { key: "pf1.allowBackgroundSkills", value: JSON.stringify(true), delete: deleteBgsk },
      ],
      coreSheetClasses: { Actor: { character: "pf1.ActorSheetPFCharacter" } },
    });
    // Non-GM player (and another GM is active)
    env.gameMock.user.isGM = false;
    env.gameMock.users.activeGM = { isSelf: false };

    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const settingMod = await import("../../module/migration/setting-migration.mjs");
    await settingMod.migrate();
    expect(await settingMod.copyLegacyWorldSettings()).toEqual([]);
    expect(env.settingsSet).not.toHaveBeenCalled();
    expect(deleteBgsk).not.toHaveBeenCalled();

    // Active GM: client-scoped setting is skipped, failing set() warns and continues to next key
    env.gameMock.user.isGM = true;
    env.gameMock.users.activeGM = { isSelf: true };
    const metaMap = new Map<string, { scope: string }>([
      [`${SYSTEM_ID}.rulesetVariant`, { scope: "world" }],
      [`${SYSTEM_ID}.units`, { scope: "world" }],
      [`${SYSTEM_ID}.clientOnly`, { scope: "client" }],
    ]);
    Object.assign(env.gameMock.settings, { settings: metaMap });
    env.worldRecords.push(
      { key: "pf1.units", value: JSON.stringify("metric") },
      { key: "pf1.clientOnly", value: JSON.stringify(true) },
    );
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    env.settingsSet.mockImplementationOnce(async () => {
      throw new Error("Simulated invalid value");
    });

    const copied = await settingMod.copyLegacyWorldSettings();
    expect(copied).toEqual(["units"]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(env.values.get(`${SYSTEM_ID}.units`)).toBe("metric");
    expect(env.values.has(`${SYSTEM_ID}.clientOnly`)).toBe(false);
  });

  it("forces migration for imported legacy pf1 12.0.0 worlds until pf1-next.systemMigrationVersion is stamped", async () => {
    createMockFoundry({
      systemVersion: "0.1.0-alpha.1",
      worldRecords: [{ key: "pf1.systemMigrationVersion", value: JSON.stringify("12.0.0") }],
    });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const migrationMod = await import("../../module/migration/migration.mjs");
    expect(migrationMod.check()).toEqual({ need: true, from: "12.0.0" });

    // Once pf1-next.systemMigrationVersion is stamped, check() reports no migration needed
    vi.resetModules();
    createMockFoundry({
      systemVersion: "0.1.0-alpha.1",
      initialValues: { [`${SYSTEM_ID}.systemMigrationVersion`]: MIGRATION_SCHEMA_VERSION },
      worldRecords: [{ key: "pf1.systemMigrationVersion", value: JSON.stringify("12.0.0") }],
    });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const migrationModDone = await import("../../module/migration/migration.mjs");
    expect(migrationModDone.check()).toEqual({ need: false, from: MIGRATION_SCHEMA_VERSION });
  });

  it("remaps both v11 and v12 pf1 sheet overrides to pf1-next without trailing spaces", async () => {
    const env = createMockFoundry({
      systemVersion: "0.1.0-alpha.1",
      coreSheetClasses: {
        Actor: {
          character: "pf1.ActorSheetPFCharacter",
          npc: "pf1.CharacterSheetPF",
          custom: "pf1.ThirdPartySheet",
        },
      },
    });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const migrationData = await import("../../module/migration/migration-data.mjs");
    expect(migrationData.SHEET_RENAMES.ActorSheetPFCharacter).toBe("CharacterSheetPF");

    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const settingMod = await import("../../module/migration/setting-migration.mjs");
    await settingMod.migrate();
    expect(env.getCoreSheetClasses()).toEqual({
      Actor: {
        character: `${SYSTEM_ID}.CharacterSheetPF`,
        npc: `${SYSTEM_ID}.CharacterSheetPF`,
        custom: "pf1.ThirdPartySheet",
      },
    });
  });

  it("migrates legacy actor visionPermission/visionSharing directly to flags['pf1-next'].visionSharing without clobbering", async () => {
    const env = createMockFoundry({ systemVersion: "0.1.0-alpha.1" });
    Object.assign(env.gameMock.users, {
      get: (uid: string) => (uid === "u-valid" ? { id: uid } : undefined),
    });

    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const actorMod = await import("../../module/migration/actor-migration.mjs");

    // Legacy visionPermission + missing pf1-next.visionSharing -> writes normalized pf1-next.visionSharing
    const legacyActor = {
      id: "act-vis-1",
      name: "Scout",
      type: "character",
      system: { traits: {}, attributes: {} },
      items: [],
      effects: [],
      flags: {
        pf1: {
          migration: "11.8",
          visionPermission: {
            default: "yes",
            users: {
              "u-valid": { level: "true" },
              "u-stale": { level: "yes" },
              "u-junk": { level: "maybe" },
            },
          },
          rollOptions: { all: { legacyOpt: true } },
        },
        core: { sheetClass: "pf1.ActorSheetPFCharacter" },
      },
      prototypeToken: { flags: {} },
      toObject() {
        return deepClone({
          _id: this.id,
          name: this.name,
          type: this.type,
          system: this.system,
          items: this.items,
          effects: this.effects,
          flags: this.flags,
          prototypeToken: this.prototypeToken,
        });
      },
    };
    const ops = await actorMod.migrate(legacyActor, { commit: false, marker: true, legacy: true }) as Array<{ updates: Array<Record<string, unknown>> }>;
    const actorPatch = ops[0]!.updates[0]!;
    expect(getProperty(actorPatch, `flags.${SYSTEM_ID}.visionSharing`)).toEqual({
      default: true,
      users: { "u-valid": true },
    });
    expect(getProperty(actorPatch, `flags.${LEGACY_SYSTEM_ID}`)).toBeUndefined();
    expect(getProperty(actorPatch, `flags.${SYSTEM_ID}.rollOptions`)).toEqual({ all: { legacyOpt: true } });
    expect(getProperty(actorPatch, `flags.${SYSTEM_ID}.migration`)).toBe(MIGRATION_SCHEMA_VERSION);
    expect(getProperty(actorPatch, "flags.core.sheetClass")).toBe(`${SYSTEM_ID}.CharacterSheetPF`);

    // Existing pf1-next.visionSharing is never overwritten by legacy visionPermission or dirty visionSharing
    const preserveActor = {
      ...legacyActor,
      id: "act-vis-2",
      flags: {
        pf1: {
          visionPermission: { default: "yes", users: { "u-valid": { level: "true" } } },
          visionSharing: { default: "yes", users: { "u-valid": "yes" } },
        },
        [SYSTEM_ID]: {
          visionSharing: { default: false, users: {} },
        },
        core: { sheetClass: "pf1.CharacterSheetPF" },
      },
    };
    const preserveOps = await actorMod.migrate(preserveActor, { commit: false, marker: true, legacy: true }) as Array<{ updates: Array<Record<string, unknown>> }>;
    const preservePatch = preserveOps[0]!.updates[0]!;
    expect(getProperty(preservePatch, `flags.${SYSTEM_ID}.visionSharing`)).toBeUndefined();
    expect(getProperty(preservePatch, `flags.${LEGACY_SYSTEM_ID}`)).toBeUndefined();
    expect(getProperty(preservePatch, "flags.core.sheetClass")).toBe(`${SYSTEM_ID}.CharacterSheetPF`);
  });
});
