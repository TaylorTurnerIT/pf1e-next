import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error .mjs runtime module without bundled .d.ts
import { LEGACY_SYSTEM_ID, MIGRATION_SCHEMA_VERSION, SYSTEM_ID } from "../../module/const.mjs";
// @ts-expect-error .mjs runtime module without bundled .d.ts
import { applyLivePolymorphForm } from "../../module/applications/ux-next/alt-polymorph-app.mjs";
import {
  resolveBuilderContentBatch,
  resolveBuilderContentItem,
  type CompendiumPackLike,
} from "../../module/ux-next/apps/content-resolver";
import {
  applyBuilderCommitToLiveActor,
  type BuilderItemResolutionRequest,
} from "../../module/ux-next/apps/actor-builder-commit-service";
import {
  allocateSkillRanks,
  createCharacterBuilderState,
  pickFeat,
  resolveChoiceSet,
  toggleBuilderSpell,
} from "../../module/ux-next/apps/character-builder";
import { createCompiledRuleIndex, type CompiledRuleIndex } from "../../module/rules/compiled-index";
import { PF1E_NEXT_MIGRATION_SCHEMA_VERSION } from "../../module/engine/index";

vi.mock("@app/migration/migration-dialog.mjs", () => ({
  MigrationDialog: { initialize: vi.fn(async () => {}) },
}));

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const SUBDOC_ID_RE = /^[a-zA-Z0-9]{8}$/;
const VALID_PF1_SPELL_SCHOOLS = new Set([
  "abj",
  "con",
  "div",
  "enc",
  "evo",
  "ill",
  "nec",
  "trs",
  "uni",
  "misc",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Foundry VTT v14-compatible `isNewerVersion` comparator for numeric dot versions
 * with optional prerelease suffixes.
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

function loadRealCompiledIndex(): CompiledRuleIndex {
  const dir = path.join(REPO_ROOT, "packs/next-overrides");
  const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
  return createCompiledRuleIndex({
    featsPrereqs: readJson("compiled_feats_prereqs.json"),
    spellEffectLinks: readJson("compiled_spell_effect_links.json"),
    itemRules: readJson("compiled_item_rules.json"),
    traitRules: readJson("compiled_trait_rules.json"),
    archetypeRules: readJson("compiled_archetype_rules.json"),
    eitrOverrides: readJson("eitr_2021_overrides.json"),
    manifest: readJson("manifest.json"),
  });
}

interface SettingRecord {
  key: string;
  value: unknown;
}

function createMigrationMockEnv(options: {
  systemVersion: string;
  activeMigration?: string;
  legacyMigration?: string;
}) {
  const values = new Map<string, unknown>();
  if (options.activeMigration !== undefined) {
    values.set(`${SYSTEM_ID}.systemMigrationVersion`, options.activeMigration);
  }
  const worldRecords: SettingRecord[] = [];
  if (options.legacyMigration !== undefined) {
    worldRecords.push({
      key: `${LEGACY_SYSTEM_ID}.systemMigrationVersion`,
      value: JSON.stringify(options.legacyMigration),
    });
  }

  const notifications = {
    info: vi.fn(() => "info-id"),
    warn: vi.fn(() => "warn-id"),
    error: vi.fn(() => "err-id"),
    success: vi.fn(() => "ok-id"),
    remove: vi.fn(),
  };

  const settingsSet = vi.fn(async (ns: string, key: string, value: unknown) => {
    const full = `${ns}.${key}`;
    values.set(full, value);
    const existing = worldRecords.find((r) => r.key === full);
    if (existing) existing.value = JSON.stringify(value);
    else worldRecords.push({ key: full, value: JSON.stringify(value) });
    return value;
  });

  const gameMock = {
    system: {
      id: SYSTEM_ID,
      version: options.systemVersion,
      documentTypes: {
        Actor: { character: {}, npc: {}, vehicle: {}, haunt: {}, trap: {} },
        Item: {
          attack: {},
          buff: {},
          class: {},
          consumable: {},
          container: {},
          equipment: {},
          feat: {},
          implant: {},
          loot: {},
          race: {},
          skill: {},
          spell: {},
          spellcasting: {},
          weapon: {},
        },
      },
    },
    user: { isGM: true },
    users: { activeGM: { isSelf: true } },
    packs: Object.assign([], { filter: () => [] }),
    settings: {
      get: vi.fn((ns: string, key: string) => {
        const full = `${ns}.${key}`;
        if (values.has(full)) return values.get(full);
        if (full === `${SYSTEM_ID}.systemMigrationVersion`) return "0.0.0";
        return undefined;
      }),
      set: settingsSet,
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

  vi.stubGlobal("foundry", {
    utils: {
      isNewerVersion,
      deepClone: <T>(v: T): T => structuredClone(v),
      isEmpty: (v: unknown) => v == null || (typeof v === "object" && Object.keys(v).length === 0),
      logCompatibilityWarning: vi.fn(),
    },
  });
  vi.stubGlobal("game", gameMock);
  vi.stubGlobal("ui", { notifications });
  vi.stubGlobal("pf1", pf1Mock);
  vi.stubGlobal("Hooks", { callAll: vi.fn() });
  vi.stubGlobal("_loc", (s: string) => s);

  return { gameMock, pf1Mock, notifications, settingsSet, values, worldRecords };
}

function assertV14ItemPayloadInvariants(
  payload: Record<string, unknown>,
  label: string,
  options: { requireSpellPreparation?: boolean } = {},
) {
  const sys = payload.system;
  expect(isPlainObject(sys), `${label}: system must be a plain object`).toBe(true);
  const system = sys as Record<string, unknown>;

  // Never emit legacy Array forms for TypedObjectField collections
  for (const field of ["changes", "actions", "contextNotes"] as const) {
    if (field in system && system[field] !== undefined) {
      expect(
        Array.isArray(system[field]),
        `${label}: system.${field} must NOT be an Array`,
      ).toBe(false);
      expect(
        isPlainObject(system[field]),
        `${label}: system.${field} must be a Record object`,
      ).toBe(true);

      const record = system[field] as Record<string, unknown>;
      for (const [key, entry] of Object.entries(record)) {
        expect(
          key,
          `${label}: system.${field} key '${key}' must match 8-char alphanumeric ID`,
        ).toMatch(SUBDOC_ID_RE);
        if (field === "changes" || field === "actions") {
          expect(
            isPlainObject(entry),
            `${label}: system.${field}.${key} must be an object`,
          ).toBe(true);
          expect(
            (entry as Record<string, unknown>)._id,
            `${label}: system.${field}.${key}._id must equal Record key '${key}'`,
          ).toBe(key);
        }
      }
    }
  }

  // RaceModel deletes subType
  if (payload.type === "race") {
    expect(
      "subType" in system,
      `${label}: race payload must NEVER emit system.subType`,
    ).toBe(false);
  }

  // SpellModel deletes tag, subType, and legacy spellbook; uses 3-letter school & { value, max } preparation
  if (payload.type === "spell") {
    expect(
      "tag" in system,
      `${label}: spell payload must NEVER emit system.tag`,
    ).toBe(false);
    expect(
      "subType" in system,
      `${label}: spell payload must NEVER emit system.subType`,
    ).toBe(false);
    expect(
      "spellbook" in system,
      `${label}: spell payload must NEVER emit legacy system.spellbook`,
    ).toBe(false);
    expect(
      VALID_PF1_SPELL_SCHOOLS.has(String(system.school)),
      `${label}: spell school '${String(system.school)}' must be a 3-letter PF1e code`,
    ).toBe(true);

    if (options.requireSpellPreparation || system.preparation !== undefined) {
      expect(
        isPlainObject(system.preparation),
        `${label}: spell system.preparation must be an object { value, max }`,
      ).toBe(true);
      const prep = system.preparation as Record<string, unknown>;
      expect(Number.isInteger(prep.value) && (prep.value as number) >= 0).toBe(true);
      expect(Number.isInteger(prep.max) && (prep.max as number) >= 0).toBe(true);
    }
  }
}

/**
 * Strip JS comments (`// ...`, `/* ... *\/`) while preserving string literals
 * so commented directives never poison AST-free config audits.
 */
function stripJsCommentsPreserveStrings(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];

    if (ch === "/" && next === "/") {
      out += "  ";
      i += 2;
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < source.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }

    if (ch === "\"" || ch === "'" || ch === "`") {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < source.length) {
        const c = source[i]!;
        out += c;
        i += 1;
        if (c === "\\" && i < source.length) {
          out += source[i]!;
          i += 1;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Parse every `game.settings.register(ns, "key", { ... })` call using comment- and
 * string-aware brace-depth scanning so only real top-level `scope` properties match.
 */
function parseRegisteredSettings(source: string): Array<{ key: string; scope: string | null }> {
  const cleaned = stripJsCommentsPreserveStrings(source);
  const results: Array<{ key: string; scope: string | null }> = [];
  const callRe = /game\.settings\.register\(\s*[^,]+,\s*(['"])([^'"]+)\1\s*,\s*\{/g;
  let match: RegExpExecArray | null;

  while ((match = callRe.exec(cleaned)) !== null) {
    const key = match[2]!;
    const openBraceIdx = match.index + match[0].length - 1;
    let depth = 1;
    let i = openBraceIdx + 1;
    let scope: string | null = null;

    while (i < cleaned.length && depth > 0) {
      const ch = cleaned[i]!;

      // Skip string literals while tracking brace depth
      if (ch === "\"" || ch === "'" || ch === "`") {
        const quote = ch;
        i += 1;
        while (i < cleaned.length) {
          const c = cleaned[i]!;
          i += 1;
          if (c === "\\" && i < cleaned.length) {
            i += 1;
            continue;
          }
          if (c === quote) break;
        }
        continue;
      }

      if (ch === "{") {
        depth += 1;
        i += 1;
        continue;
      }
      if (ch === "}") {
        depth -= 1;
        i += 1;
        continue;
      }

      // Only inspect `scope:` at top-level options object depth (depth === 1)
      if (depth === 1 && ch === "s") {
        const slice = cleaned.slice(i);
        const scopeMatch = slice.match(/^scope\s*:\s*(['"])([^'"]+)\1/);
        if (scopeMatch && (i === 0 || !/[a-zA-Z0-9_$]/.test(cleaned[i - 1]!))) {
          scope = scopeMatch[2]!;
          i += scopeMatch[0].length;
          continue;
        }
      }

      i += 1;
    }

    results.push({ key, scope });
  }

  return results;
}

function readMigrationConstantsFromSource(): {
  supportedMinimumVersion: string;
  mustCommitKeys: string[];
} {
  const src = fs.readFileSync(path.join(REPO_ROOT, "module/migration/migration.mjs"), "utf8");
  const minMatch = src.match(/const\s+SUPPORTED_MINIMUM_VERSION\s*=\s*"([^"]+)"/);
  expect(minMatch, "SUPPORTED_MINIMUM_VERSION must exist in module/migration/migration.mjs").not.toBeNull();
  const mustCommitMatch = src.match(/const\s+MUST_COMMIT\s*=\s*(?:\/\*\*[\s\S]*?\*\/\s*)?(?:\/\*\*?[\s\S]*?\*\/\s*)?\{([\s\S]*?)\n\}\)?;/);
  const blockMatch = src.match(/const\s+MUST_COMMIT\s*=[\s\S]*?\{([\s\S]*?)\n\}\);/);
  const block = blockMatch?.[1] ?? mustCommitMatch?.[1] ?? "";
  const keyMatches = [...block.matchAll(/^\s*(?:"([^"]+)"|([0-9]+(?:\.[0-9]+)?))\s*:\s*\{/gm)];
  const mustCommitKeys = keyMatches.map((m) => (m[1] ?? m[2])!);
  return {
    supportedMinimumVersion: minMatch![1]!,
    mustCommitKeys,
  };
}

describe("Stage 4 #13a — Schema-Freeze Matrix, Migration Matrix & Compatibility Policy", () => {
  const compiledIndex = loadRealCompiledIndex();

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("Multi-Version Migration Matrix", () => {
    const { supportedMinimumVersion, mustCommitKeys } = readMigrationConstantsFromSource();

    it("locks SUPPORTED_MINIMUM_VERSION, MUST_COMMIT keys, and pure-TS schema mirror", () => {
      expect(supportedMinimumVersion).toBe("0.82.5");
      expect(mustCommitKeys).toEqual(["11.5", "12.0"]);
      expect(PF1E_NEXT_MIGRATION_SCHEMA_VERSION).toBe(MIGRATION_SCHEMA_VERSION);
      expect(MIGRATION_SCHEMA_VERSION).toBe("12.0.0");
    });

    it.each([
      { legacy: "0.80.0", expectedFrom: "0.80.0", expectedNeed: true, unsupported: true },
      { legacy: "0.82.4", expectedFrom: "0.82.4", expectedNeed: true, unsupported: true },
      { legacy: "0.82.5", expectedFrom: "0.82.5", expectedNeed: true, unsupported: false },
      { legacy: "9.6", expectedFrom: "9.6", expectedNeed: true, unsupported: false },
      { legacy: "10.0", expectedFrom: "10.0", expectedNeed: true, unsupported: false },
      { legacy: "11.8", expectedFrom: "11.8", expectedNeed: true, unsupported: false },
      { legacy: "12.0", expectedFrom: "12.0", expectedNeed: true, unsupported: false },
      { legacy: "12.0.0", expectedFrom: "12.0.0", expectedNeed: true, unsupported: false },
      { legacy: "12.0.0-next.0", expectedFrom: "12.0.0-next.0", expectedNeed: true, unsupported: false },
    ])(
      "legacy pf1=$legacy with unset pf1-next.systemMigrationVersion requires migration (unsupported=$unsupported)",
      async ({ legacy, expectedFrom, expectedNeed, unsupported }) => {
        createMigrationMockEnv({
          systemVersion: "0.1.0-alpha.1",
          legacyMigration: legacy,
        });
        // @ts-expect-error .mjs runtime module without bundled .d.ts
        const migrationMod = await import("../../module/migration/migration.mjs");

        const result = migrationMod.check();
        expect(result).toEqual({ need: expectedNeed, from: expectedFrom });
        expect(isNewerVersion(supportedMinimumVersion, result.from)).toBe(unsupported);
      },
    );

    it.each(["11.8", "12.0.0"])(
      "migrates legacy pf1=%s world once via real check() and is idempotent on second boot",
      async (legacyVersion) => {
        const env = createMigrationMockEnv({
          systemVersion: "1.0.0",
          legacyMigration: legacyVersion,
        });
        // @ts-expect-error .mjs runtime module without bundled .d.ts
        const migrationMod = await import("../../module/migration/migration.mjs");
        // @ts-expect-error .mjs runtime module without bundled .d.ts
        const worldMod = await import("../../module/migration/world-migration.mjs");

        env.pf1Mock.migrations.check = migrationMod.check;

        const firstCheck = migrationMod.check();
        expect(firstCheck).toEqual({ need: true, from: legacyVersion });
        expect(isNewerVersion(supportedMinimumVersion, firstCheck.from)).toBe(false);

        await worldMod.migrate({ from: firstCheck.from, dialog: false });
        expect(env.settingsSet).toHaveBeenCalledWith(
          SYSTEM_ID,
          "systemMigrationVersion",
          MIGRATION_SCHEMA_VERSION,
        );
        expect(env.notifications.error).not.toHaveBeenCalled();

        // Second boot sees stamped pf1-next.systemMigrationVersion and ignores stale legacy pf1 entry
        expect(migrationMod.check()).toEqual({ need: false, from: MIGRATION_SCHEMA_VERSION });
      },
    );

    it("upgrades stamped pf1-next '12.0.0-next.0' once to '12.0.0' and skips stamped '12.0.0' without looping", async () => {
      // Prerelease '12.0.0-next.0' is older than release MUST_COMMIT key '12.0', so it upgrades once and stops
      const envPre = createMigrationMockEnv({
        systemVersion: "1.0.0",
        activeMigration: "12.0.0-next.0",
        legacyMigration: "11.8",
      });
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const migrationPre = await import("../../module/migration/migration.mjs");
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const worldPre = await import("../../module/migration/world-migration.mjs");

      envPre.pf1Mock.migrations.check = migrationPre.check;

      const preCheck = migrationPre.check();
      expect(preCheck).toEqual({ need: true, from: "12.0.0-next.0" });
      expect(isNewerVersion(supportedMinimumVersion, preCheck.from)).toBe(false);

      await worldPre.migrate({ from: preCheck.from, dialog: false });
      expect(envPre.settingsSet).toHaveBeenCalledWith(
        SYSTEM_ID,
        "systemMigrationVersion",
        MIGRATION_SCHEMA_VERSION,
      );
      expect(migrationPre.check()).toEqual({ need: false, from: MIGRATION_SCHEMA_VERSION });

      // Already-stamped '12.0.0' ignores stale legacy '11.8' immediately
      vi.resetModules();
      createMigrationMockEnv({
        systemVersion: "1.0.0",
        activeMigration: MIGRATION_SCHEMA_VERSION,
        legacyMigration: "11.8",
      });
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const migrationDone = await import("../../module/migration/migration.mjs");

      const doneCheck = migrationDone.check();
      expect(doneCheck).toEqual({ need: false, from: MIGRATION_SCHEMA_VERSION });
      expect(isNewerVersion(supportedMinimumVersion, doneCheck.from)).toBe(false);
    });

    it.each(["0.1.0-alpha.1", "0.1.0", "1.0.0"])(
      "fresh world with game.system.version=%s migrates once on first boot and is idempotent on second boot",
      async (systemVersion) => {
        const env = createMigrationMockEnv({ systemVersion });
        // @ts-expect-error .mjs runtime module without bundled .d.ts
        const migrationMod = await import("../../module/migration/migration.mjs");
        // @ts-expect-error .mjs runtime module without bundled .d.ts
        const worldMod = await import("../../module/migration/world-migration.mjs");

        env.pf1Mock.migrations.check = migrationMod.check;

        const firstCheck = migrationMod.check();
        expect(firstCheck).toEqual({ need: true, from: "0.0.0" });

        await worldMod.migrate({ from: firstCheck.from, dialog: false });

        expect(env.settingsSet).toHaveBeenCalledWith(
          SYSTEM_ID,
          "systemMigrationVersion",
          MIGRATION_SCHEMA_VERSION,
        );
        expect(env.notifications.error).not.toHaveBeenCalled();

        const secondCheck = migrationMod.check();
        expect(secondCheck).toEqual({ need: false, from: MIGRATION_SCHEMA_VERSION });
      },
    );

    it("normalizes single-part legacy versions cleanly (e.g. '10' -> '10.0', '12' -> '12.0')", async () => {
      createMigrationMockEnv({
        systemVersion: "0.1.0-alpha.1",
        legacyMigration: "10",
      });
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const mod10 = await import("../../module/migration/migration.mjs");
      expect(mod10.check()).toEqual({ need: true, from: "10.0" });

      vi.resetModules();
      createMigrationMockEnv({
        systemVersion: "0.1.0-alpha.1",
        legacyMigration: "12",
      });
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const mod12 = await import("../../module/migration/migration.mjs");
      expect(mod12.check()).toEqual({ need: true, from: "12.0" });
    });
  });

  describe("Live Foundry v14 Item Payload Schema Freeze", () => {
    it("content-resolver.ts satisfies v14 invariants across all 7 kinds (Tier 3 synthetic + Tier 1 hydration)", async () => {
      const batch = await resolveBuilderContentBatch(
        [
          { kind: "feat", id: "feat:weapon_focus", name: "Weapon Focus" },
          { kind: "trait", id: "trait:reactionary", name: "Reactionary" },
          { kind: "racial-trait", id: "racial_trait:human_bonus_feat", name: "Bonus Feat", raceSlug: "human" },
          { kind: "class", id: "fighter", name: "Fighter", level: 1 },
          { kind: "race", id: "human", name: "Human" },
          { kind: "spell", id: "spell:shield", name: "Shield", level: 1, school: "abj" },
          { kind: "item", id: "item:ring_of_protection", name: "Ring of Protection +1" },
        ],
        { compiledIndex, packs: [] },
      );

      expect(batch.items).toHaveLength(7);
      for (const resolved of batch.items) {
        expect(resolved.tier).toBe(3);
        expect(resolved.original_book_verified).toBe(false);
        assertV14ItemPayloadInvariants(
          resolved.itemData as Record<string, unknown>,
          `content-resolver:${resolved.request.kind}`,
        );
      }

      // Verify Tier 1 hydration strips deleted v14 fields on race and spell documents
      const legacyPacks: CompendiumPackLike[] = [
        {
          collection: "pf1-next.races",
          documentName: "Item",
          index: [{ _id: "race1234", name: "Human", type: "race" }],
          getDocument: async () => ({
            _id: "race1234",
            name: "Human",
            type: "race",
            system: { subType: "should-be-stripped", size: "med" },
          }),
        },
        {
          collection: "pf1-next.spells",
          documentName: "Item",
          index: [{ _id: "spel1234", name: "Shield", type: "spell" }],
          getDocument: async () => ({
            _id: "spel1234",
            name: "Shield",
            type: "spell",
            system: {
              tag: "should-be-stripped",
              subType: "should-be-stripped",
              school: "abj",
              level: 1,
              preparation: { value: 1, max: 1 },
            },
          }),
        },
      ];

      const hydratedRace = await resolveBuilderContentItem(
        { kind: "race", id: "human", name: "Human" },
        { compiledIndex, packs: legacyPacks },
      );
      expect(hydratedRace.tier).toBe(1);
      assertV14ItemPayloadInvariants(
        hydratedRace.itemData as Record<string, unknown>,
        "content-resolver:hydrated-race",
      );

      const hydratedSpell = await resolveBuilderContentItem(
        { kind: "spell", id: "spell:shield", name: "Shield", level: 1, school: "abj" },
        { compiledIndex, packs: legacyPacks },
      );
      expect(hydratedSpell.tier).toBe(1);
      assertV14ItemPayloadInvariants(
        hydratedSpell.itemData as Record<string, unknown>,
        "content-resolver:hydrated-spell",
        { requireSpellPreparation: true },
      );
    });

    it("actor-builder-commit-service.ts emits v14-compliant race, class, feat, spell, and embedded skill payloads", async () => {
      const createdPayloads: Array<Record<string, unknown>> = [];
      const actorUpdatePatches: Array<Record<string, unknown>> = [];
      const embeddedUpdateBatches: Array<Array<Record<string, unknown>>> = [];
      const itemsList: Array<{
        id: string;
        name: string;
        type: string;
        system: Record<string, unknown>;
        flags: Record<string, Record<string, unknown>>;
        toObject: () => Record<string, unknown>;
      }> = [
        {
          id: "skill-per",
          name: "Perception",
          type: "skill",
          system: { identifier: "perception", grouping: "", fullIdentifier: "perception", rank: 0 },
          flags: {},
          toObject() {
            return {
              _id: this.id,
              name: this.name,
              type: this.type,
              system: structuredClone(this.system),
              flags: structuredClone(this.flags),
            };
          },
        },
      ];
      let idSeq = 1;

      const actor = {
        id: "schema-freeze-actor",
        name: "Blank Sheet",
        isOwner: true,
        system: {
          details: { alignment: "tn" },
          abilities: {
            str: { value: 10 },
            dex: { value: 10 },
            con: { value: 10 },
            int: { value: 10 },
            wis: { value: 10 },
            cha: { value: 10 },
          },
        },
        flags: {} as Record<string, Record<string, unknown>>,
        get items() {
          return Object.assign([...itemsList], {
            get: (id: string) => itemsList.find((i) => i.id === id),
          });
        },
        getFlag(scope: string, key: string) {
          return this.flags[scope]?.[key];
        },
        setFlag: vi.fn(async (scope: string, key: string, value: unknown) => {
          actor.flags[scope] ??= {};
          actor.flags[scope]![key] = structuredClone(value);
        }),
        update: vi.fn(async (patch: Record<string, unknown>) => {
          actorUpdatePatches.push(structuredClone(patch));
        }),
        createEmbeddedDocuments: vi.fn(async (_type: string, docs: Array<Record<string, unknown>>) => {
          const out = [];
          for (const raw of docs) {
            createdPayloads.push(structuredClone(raw));
            const docId = `doc-${idSeq++}`;
            const doc = {
              id: docId,
              name: String(raw.name ?? ""),
              type: String(raw.type ?? ""),
              system: structuredClone((raw.system as Record<string, unknown>) ?? {}),
              flags: structuredClone((raw.flags as Record<string, Record<string, unknown>>) ?? {}),
              toObject() {
                return {
                  _id: this.id,
                  name: this.name,
                  type: this.type,
                  system: structuredClone(this.system),
                  flags: structuredClone(this.flags),
                };
              },
            };
            itemsList.push(doc);
            out.push(doc);
          }
          return out;
        }),
        updateEmbeddedDocuments: vi.fn(async (_type: string, updates: Array<Record<string, unknown>>) => {
          embeddedUpdateBatches.push(structuredClone(updates));
        }),
        deleteEmbeddedDocuments: vi.fn(async () => {}),
      };

      let state = createCharacterBuilderState({
        name: "Valeros",
        alignment: "N",
        raceId: "human",
        racialAbilityBonus: "str",
        primaryClassTag: "fighter",
        classLevels: { fighter: 1 },
        abilityGenMode: "point-buy",
        baseAbilities: { str: 15, dex: 14, con: 14, int: 10, wis: 10, cha: 8 },
        index: compiledIndex,
      });
      state = pickFeat(state, "feat:weapon_focus", { index: compiledIndex });
      const pick = state.selectedFeats[0]!;
      state = resolveChoiceSet(state, pick.pickId, "longsword", { pickId: pick.pickId, index: compiledIndex });
      state = allocateSkillRanks(state, { perception: 1 });
      state = toggleBuilderSpell(state, "spell:shield");

      // Inject dirty legacy fields on race and spell via custom resolver to verify finalization strips them
      const resolveItemPayload = (req: BuilderItemResolutionRequest) => {
        if (req.kind === "race") {
          return {
            name: req.name,
            type: "race",
            system: { subType: "legacy-race-subtype", changes: [{ formula: "1", target: "str" }] },
            flags: { pf1: { legacy: true } },
          };
        }
        if (req.kind === "spell") {
          return {
            name: req.name,
            type: "spell",
            system: {
              tag: "legacy-spell-tag",
              subType: "legacy-spell-subtype",
              spellbook: "legacy-book",
              school: "abjuration",
              level: 1,
            },
            flags: { pf1: { legacy: true } },
          };
        }
        return null;
      };

      const outcome = await applyBuilderCommitToLiveActor(actor, state, {
        index: compiledIndex,
        resolveItemPayload,
      });

      expect(outcome.applied).toBe(true);
      expect(outcome.rolledBack).toBe(false);
      expect(createdPayloads.map((p) => p.type).sort()).toEqual(["class", "feat", "race", "spell"]);

      for (const payload of createdPayloads) {
        assertV14ItemPayloadInvariants(
          payload,
          `actor-builder-commit:${String(payload.type)}`,
          { requireSpellPreparation: true },
        );
        expect(isPlainObject(payload.flags) && "pf1" in payload.flags).toBe(false);
      }

      const spellPayload = createdPayloads.find((p) => p.type === "spell")!;
      const spellSys = spellPayload.system as Record<string, unknown>;
      expect(spellSys.school).toBe("abj");
      expect(spellSys.profile).toBe("primary");
      expect(spellSys.preparation).toEqual({ value: 0, max: 0 });

      // Embedded skill item update is used instead of deprecated actor.system.skills
      expect(embeddedUpdateBatches.flat()).toContainEqual({
        _id: "skill-per",
        "system.rank": 1,
      });
      for (const patch of actorUpdatePatches) {
        for (const key of Object.keys(patch)) {
          expect(key.startsWith("system.skills"), `actor.update must not write ${key}`).toBe(false);
          expect(key.startsWith("system.attributes.spells"), `actor.update must not write ${key}`).toBe(false);
        }
      }
    });

    it("live v14 DataModels enforce deleted fields, TypedObjectField Records, and _preUpdate denials", async () => {
      class MockTypeDataModel {
        static defineSchema() {
          return {};
        }
        async _preUpdate() {
          return true;
        }
      }
      class MockField {
        opts: unknown;
        constructor(...args: unknown[]) {
          this.opts = args;
        }
      }
      class MockTypedObjectField extends MockField {}
      class MockArrayField extends MockField {}
      class MockSchemaField extends MockField {}
      class MockStringField extends MockField {}
      class MockNumberField extends MockField {}
      class MockBooleanField extends MockField {}
      class MockHTMLField extends MockField {}
      class MockSetField extends MockField {}
      class MockObjectField extends MockField {}
      class MockEmbeddedDataField extends MockField {}

      vi.stubGlobal("foundry", {
        abstract: { TypeDataModel: MockTypeDataModel },
        data: {
          fields: {
            TypedObjectField: MockTypedObjectField,
            ArrayField: MockArrayField,
            SchemaField: MockSchemaField,
            StringField: MockStringField,
            NumberField: MockNumberField,
            BooleanField: MockBooleanField,
            HTMLField: MockHTMLField,
            SetField: MockSetField,
            ObjectField: MockObjectField,
            EmbeddedDataField: MockEmbeddedDataField,
          },
          operators: {
            ForcedDeletion: class ForcedDeletion {},
            ForcedReplacement: class ForcedReplacement {},
          },
        },
        utils: {
          isNewerVersion,
          isEmpty: (v: unknown) => v == null || (typeof v === "object" && Object.keys(v).length === 0),
          deepClone: <T>(v: T): T => structuredClone(v),
          logCompatibilityWarning: vi.fn(),
        },
      });
      vi.stubGlobal("pf1", {
        models: {
          fields: {
            FormulaField: MockField,
            factory: {
              changes: () => changeFieldsMod.changes(),
              resistances: () => ({}),
            },
          },
          components: {
            Action: class Action {},
            Change: class Change {},
            ContextNote: class ContextNote {},
            LinkModel: class LinkModel {},
            ScriptCall: class ScriptCall {},
            SourceModel: class SourceModel {},
          },
        },
        config: {
          abilities: { str: {}, dex: {}, con: {}, int: {}, wis: {}, cha: {} },
          savingThrows: { fort: { ability: "con" }, ref: { ability: "dex" }, will: { ability: "wis" } },
          actorSizes: { med: "Medium" },
          ageCategories: { adult: "Adult" },
        },
      });
      vi.stubGlobal("Roll", class Roll {});
      vi.stubGlobal("_del", Symbol("del"));

      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const changeFieldsMod = await import("../../module/models/fields/factory/change-fields.mjs");
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const { RaceModel } = await import("../../module/models/item/race-model.mjs");
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const { SpellModel } = await import("../../module/models/item/spell-model.mjs");
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const { ActionItemModel } = await import("../../module/models/item/abstract/action-item-model.mjs");
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const { BaseCharacterModel } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      const raceSchema = RaceModel.defineSchema();
      expect("subType" in raceSchema).toBe(false);

      const spellSchema = SpellModel.defineSchema();
      expect("subType" in spellSchema).toBe(false);
      expect("tag" in spellSchema).toBe(false);
      expect("spellbook" in spellSchema).toBe(false);
      expect("profile" in spellSchema).toBe(true);
      expect("preparation" in spellSchema).toBe(true);

      const actionSchema = ActionItemModel.defineSchema({});
      expect(actionSchema.changes).toBeInstanceOf(MockTypedObjectField);
      expect(actionSchema.contextNotes).toBeInstanceOf(MockTypedObjectField);
      expect(actionSchema.actions).toBeInstanceOf(MockTypedObjectField);
      expect(actionSchema.changes).not.toBeInstanceOf(MockArrayField);
      expect(actionSchema.contextNotes).not.toBeInstanceOf(MockArrayField);
      expect(actionSchema.actions).not.toBeInstanceOf(MockArrayField);

      // Execute real BaseCharacterModel._preUpdate and assert legacy skill/spell paths are stripped
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const changed: { system: Record<string, unknown> } = {
        system: {
          skills: { per: { rank: 1 } },
          attributes: { spells: { spellbooks: { primary: { inUse: true } } } },
        },
      };
      await BaseCharacterModel.prototype._preUpdate.call(
        { _pending: undefined, _detectHealthChange: () => {} },
        changed,
        {},
        {},
      );
      expect(changed.system.skills).toBeUndefined();
      expect((changed.system.attributes as Record<string, unknown>).spells).toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(2);
    });

    it("ActorPF._updateTokenSize filters out null-id, cross-scene, duplicate, and staticSize tokens (PROD-V14-01)", async () => {
      const updateDocuments = vi.fn(async (updates: Array<Record<string, unknown>>) => updates);
      const activeScene = { id: "scene-active" };
      const otherScene = { id: "scene-other" };

      vi.stubGlobal("foundry", {
        documents: {
          Actor: class MockActor {},
        },
        utils: {
          isNewerVersion,
          deepClone: <T>(v: T): T => structuredClone(v),
          isEmpty: (v: unknown) => v == null || (typeof v === "object" && Object.keys(v).length === 0),
          logCompatibilityWarning: vi.fn(),
        },
      });
      vi.stubGlobal("Roll", class MockRoll {});
      vi.stubGlobal("canvas", { scene: activeScene });
      vi.stubGlobal("TokenDocument", {
        implementation: { updateDocuments },
      });

      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const { ActorPF } = await import("../../module/documents/actor.mjs");

      const fakeActor = {
        system: {
          getTokenSize: () => ({ w: 2, h: 2, scale: 1 }),
        },
        prototypeToken: { texture: { scaleX: 1, scaleY: 1 } },
        getDependentTokens: () => [
          { id: null, parent: activeScene, getFlag: () => false },
          { id: "", parent: activeScene, getFlag: () => false },
          { id: "tok-other", parent: otherScene, getFlag: () => false },
          { id: "tok-static", parent: activeScene, getFlag: (_s: string, k: string) => k === "staticSize" },
          { id: "tok-valid", parent: activeScene, getFlag: () => false },
          { id: "tok-valid", parent: activeScene, getFlag: () => false },
          { id: "tok-no-parent", getFlag: () => false },
        ],
      };

      const res = await ActorPF.prototype._updateTokenSize.call(fakeActor);
      expect(res).toHaveLength(2);
      expect(updateDocuments).toHaveBeenCalledTimes(1);
      expect(updateDocuments).toHaveBeenCalledWith(
        [
          { _id: "tok-valid", width: 2, height: 2, texture: { scaleX: 1, scaleY: 1 } },
          { _id: "tok-no-parent", width: 2, height: 2, texture: { scaleX: 1, scaleY: 1 } },
        ],
        { parent: activeScene },
      );

      // Returns null without calling updateDocuments when only null-id tokens exist
      updateDocuments.mockClear();
      const nullOnlyActor = {
        ...fakeActor,
        getDependentTokens: () => [{ id: null, parent: activeScene, getFlag: () => false }],
      };
      const emptyRes = await ActorPF.prototype._updateTokenSize.call(nullOnlyActor);
      expect(emptyRes).toBeNull();
      expect(updateDocuments).not.toHaveBeenCalled();
    });

    it("alt-polymorph-app.mjs emits v14-compliant buff changes and natural attack actions", async () => {
      const createdPayloads: Array<Record<string, unknown>> = [];
      const itemsList: Array<{ id: string; _id: string; name: string; type: string; system: Record<string, unknown>; flags: Record<string, Record<string, unknown>> }> = [];
      let idSeq = 1;

      const actor = {
        id: "poly-schema-actor",
        uuid: "Actor.poly-schema-actor",
        name: "Druid",
        isOwner: true,
        system: {
          traits: { size: "med" },
          abilities: {
            str: { value: 14 },
            dex: { value: 12 },
            con: { value: 14 },
            int: { value: 10 },
            wis: { value: 16 },
            cha: { value: 10 },
          },
          attributes: {
            bab: { total: 6 },
            naturalAC: 0,
            speed: { land: { total: 30, base: 30 } },
          },
        },
        prototypeToken: { width: 1, height: 1, texture: { scaleX: 1, scaleY: 1 } },
        items: itemsList,
        effects: [],
        flags: {} as Record<string, Record<string, unknown>>,
        getFlag(scope: string, key: string) {
          return this.flags[scope]?.[key];
        },
        setFlag: vi.fn(async (scope: string, key: string, value: unknown) => {
          actor.flags[scope] ??= {};
          actor.flags[scope]![key] = structuredClone(value);
        }),
        unsetFlag: vi.fn(async () => {}),
        update: vi.fn(async () => {}),
        createEmbeddedDocuments: vi.fn(async (_type: string, docs: Array<Record<string, unknown>>) => {
          const out = [];
          for (const raw of docs) {
            createdPayloads.push(structuredClone(raw));
            const docId = `poly-${idSeq++}`;
            const doc = {
              id: docId,
              _id: docId,
              name: String(raw.name ?? ""),
              type: String(raw.type ?? ""),
              system: structuredClone((raw.system as Record<string, unknown>) ?? {}),
              flags: structuredClone((raw.flags as Record<string, Record<string, unknown>>) ?? {}),
            };
            itemsList.push(doc);
            out.push(doc);
          }
          return out;
        }),
        deleteEmbeddedDocuments: vi.fn(async () => []),
        getActiveTokens: () => [],
      };

      const res = await applyLivePolymorphForm(actor, "beast-shape-2-tiger", {
        runtime: { game: { user: { isGM: true } }, canvas: { scene: { tokens: [] } } },
      });

      expect(res.applied).toBe(true);
      const buffs = createdPayloads.filter((p) => p.type === "buff");
      const attacks = createdPayloads.filter((p) => p.type === "attack");
      expect(buffs.length).toBeGreaterThanOrEqual(1);
      expect(attacks.length).toBeGreaterThanOrEqual(1);

      for (const payload of createdPayloads) {
        assertV14ItemPayloadInvariants(
          payload,
          `alt-polymorph:${String(payload.type)}:${String(payload.name)}`,
        );
      }

      const buffChanges = (buffs[0]!.system as Record<string, unknown>).changes as Record<string, unknown>;
      expect(Object.keys(buffChanges).length).toBeGreaterThanOrEqual(2);
      const attackActions = (attacks[0]!.system as Record<string, unknown>).actions as Record<string, unknown>;
      expect(Object.keys(attackActions).length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("Zero-Wire GM Settings Audit", () => {
    it("registers EVERY gm* setting in module/settings.mjs with scope: 'client'", () => {
      const settingsSource = fs.readFileSync(path.join(REPO_ROOT, "module/settings.mjs"), "utf8");
      const rawRegisterCount = (settingsSource.match(/game\.settings\.register\(/g) ?? []).length;
      const parsed = parseRegisteredSettings(settingsSource);

      expect(parsed.length).toBe(rawRegisterCount);
      expect(parsed.length).toBeGreaterThanOrEqual(50);

      for (const entry of parsed) {
        expect(entry.scope, `Setting '${entry.key}' must declare an explicit top-level scope`).not.toBeNull();
      }

      const gmSettings = parsed.filter((entry) => entry.key.toLowerCase().startsWith("gm"));
      expect(gmSettings.map((s) => s.key).sort()).toEqual([
        "gmAttackSnapshots",
        "gmNpcResourceHistory",
      ]);

      for (const entry of gmSettings) {
        expect(
          entry.scope,
          `GM setting '${entry.key}' MUST use scope: "client" (never "world" or "user")`,
        ).toBe("client");
      }
    });

    it("settings parser ignores commented/nested scope directives and catches real world scope", () => {
      const synthetic = `
        game.settings.register(NS, "gmTrapSetting", {
          // scope: "client",
          /* scope: "client", */
          type: new fields.SchemaField({ scope: "client" }),
          scope: 'world',
        });
      `;
      expect(parseRegisteredSettings(synthetic)).toEqual([
        { key: "gmTrapSetting", scope: "world" },
      ]);
    });
  });

  describe("Manifest & Namespace Freeze Check", () => {
    it("preserves public/system.json id, socket, and Foundry v14 compatibility bounds", async () => {
      const manifest = JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, "public/system.json"), "utf8"),
      ) as Record<string, unknown>;
      const compatibility = manifest.compatibility as Record<string, unknown>;

      expect(manifest.id).toBe("pf1-next");
      expect(manifest.socket).toBe(true);
      expect(compatibility.minimum).toBe("14.370");
      expect(compatibility.verified).toBe("14");
      expect(compatibility.maximum).toBe("14");

      expect(SYSTEM_ID).toBe("pf1-next");
      expect(MIGRATION_SCHEMA_VERSION).toBe("12.0.0");

      vi.stubGlobal("Hooks", { once: vi.fn(), on: vi.fn(), callAll: vi.fn() });
      vi.stubGlobal("game", { system: { id: "pf1-next" } });
      // @ts-expect-error .mjs runtime module without bundled .d.ts
      const socketMod = await import("../../module/socket.mjs");
      expect(socketMod.getSocketChannel()).toBe("system.pf1-next");
    });

    it("documents schema freeze, migration matrix, v15 policy, and original_book_verified: false", () => {
      const policyPath = path.join(REPO_ROOT, "docs/SCHEMA_AND_COMPATIBILITY_POLICY.md");
      const doc = fs.readFileSync(policyPath, "utf8");

      expect(doc).toContain('MIGRATION_SCHEMA_VERSION');
      expect(doc).toContain('"12.0.0"');
      expect(doc).toContain("system.pf1-next");
      expect(doc).toContain("gmAttackSnapshots");
      expect(doc).toContain("gmNpcResourceHistory");
      expect(doc).toContain("Foundry v15 Compatibility & Upgrade Policy");
      expect(doc).toContain("original_book_verified: false");
    });
  });
});
