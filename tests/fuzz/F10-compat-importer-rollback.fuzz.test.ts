import fc from "fast-check";
import { describe, expect, it } from "vitest";
// @ts-expect-error Wave-1 .mjs module intentionally has no sibling .d.mts file yet.
import * as migrationWorkbenchRaw from "../../module/applications/ux-next/alt-migration-workbench-app.mjs";
import {
  adaptLegacyItem,
  normalizeLegacyBonusType,
  normalizeLegacyTarget,
  parseStaticNumericFormula,
  type LegacyItemDocumentInput,
} from "../../module/compat/legacy-change-adapter";
import {
  canRollbackDocument,
  importPf1Actor,
  importPf1Item,
  importPf1World,
  previewImportMigration,
  rollbackImportedDocument,
  rollbackImportedWorld,
  type Pf1WorldBundleInput,
} from "../../module/compat/pf1-importer";
import {
  exportPF1NextActorToRoguelikeCreature,
  importEngineBuildToPF1NextActor,
  verifyBridgeRoundTrip,
  type EngineBuildSpec,
} from "../../module/compat/roguelike-bridge";
import { assertAsyncFuzz, assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F10-compat-importer-rollback.fuzz.test.ts";

interface WorkbenchAppLike {
  loadJsonText: (raw: string) => Promise<{ ok: boolean; code?: string }>;
  commitStagedImport: () => Promise<{ ok: boolean; code?: string; errors?: string[]; createdActorsCount?: number; rolledBackCount?: number }>;
  rollbackDocument: (
    docType: "Actor" | "Item",
    docId: string,
    options?: { confirmed?: boolean },
  ) => Promise<{ ok: boolean; code?: string; error?: string }>;
}

interface WorkbenchModuleLike {
  AltMigrationWorkbenchAppPF: new (options: { runtime: unknown }) => WorkbenchAppLike;
}

const { AltMigrationWorkbenchAppPF } = migrationWorkbenchRaw as WorkbenchModuleLike;

const LEGACY_TARGETS = [
  "ac",
  "aac",
  "sac",
  "nac",
  "fort",
  "ref",
  "will",
  "allSavingThrows",
  "attack",
  "mattack",
  "rattack",
  "damage",
  "init",
  "cmd",
  "cmb",
  "str",
  "dex",
  "con",
  "int",
  "wis",
  "cha",
  "skill.per",
];

const LEGACY_BONUS_TYPES = [
  "enh",
  "deflection",
  "dodge",
  "morale",
  "luck",
  "sacred",
  "insight",
  "resistance",
  "natural",
  "untyped",
  "untypedPerm",
  "penalty",
  "haste",
  "circumstance",
  "size",
  "trait",
];

const dirtyLegacyChangeArb = fc.record({
  _id: fc.stringMatching(/^[a-z0-9]{4,8}$/),
  formula: fc.oneof(
    fc.integer({ min: -8, max: 10 }).map(String),
    fc.constantFrom("@attributes.bab.total", "floor(@classes.fighter.level / 2)", "-2", "1d6", ""),
  ),
  target: fc.oneof(
    fc.constantFrom(...LEGACY_TARGETS),
    fc.constantFrom("toString", "constructor", "valueOf", "__proto__", "skill.toString"),
    fc.string({ minLength: 0, maxLength: 16 }),
  ),
  type: fc.oneof(fc.constantFrom(...LEGACY_BONUS_TYPES), fc.string({ minLength: 0, maxLength: 14 })),
  operator: fc.constantFrom("add", "set"),
});

const dirtyLegacyItemArb = fc.record({
  _id: fc.stringMatching(/^[A-Za-z0-9]{8,14}$/),
  name: fc.string({ minLength: 1, maxLength: 32 }),
  type: fc.constantFrom("equipment", "buff", "feat", "weapon", "spell", "loot"),
  img: fc.constantFrom(
    "systems/pf1/icons/items/ring.webp",
    "systems/pf1-next/icons/items/sword.webp",
    "",
  ),
  asMapChanges: fc.boolean(),
  changes: fc.array(dirtyLegacyChangeArb, { minLength: 0, maxLength: 5 }),
  hasDrAnd: fc.boolean(),
  drAmount: fc.integer({ min: 0, max: 15 }),
  erAmount: fc.integer({ min: 0, max: 20 }),
  contextNoteText: fc.string({ minLength: 0, maxLength: 40 }),
  legacyPackRef: fc.constantFrom("spells", "feats", "buffs", "items", "commonbuffs"),
  refDocId: fc.stringMatching(/^[A-Za-z0-9]{8,12}$/),
  hasLegacyFlags: fc.boolean(),
}).map((r): Record<string, unknown> => {
  const changesField = r.asMapChanges
    ? Object.fromEntries(r.changes.map((c, idx) => [`chg${idx}`, c]))
    : r.changes;
  return {
    _id: r._id,
    name: r.name,
    type: r.type,
    img: r.img,
    system: {
      active: true,
      equipped: true,
      description: {
        value: `See @UUID[Compendium.pf1.${r.legacyPackRef}.Item.${r.refDocId}] and @Compendium[pf1.${r.legacyPackRef}.${r.refDocId}]`,
      },
      changes: changesField,
      changeFlags: { loseDexToAC: false, noStr: false },
      contextNotes: r.contextNoteText
        ? [{ target: "savingThrows", subTarget: "will", text: r.contextNoteText }]
        : [],
      ...(r.drAmount > 0
        ? {
            dr: [
              {
                amount: r.drAmount,
                types: r.hasDrAnd ? ["coldIron", "good"] : ["magic"],
                operator: !r.hasDrAnd,
              },
            ],
          }
        : {}),
      ...(r.erAmount > 0
        ? { eres: [{ amount: r.erAmount, types: ["fire"] }] }
        : {}),
    },
    ...(r.hasLegacyFlags
      ? { flags: { pf1: { customNote: `note-${r._id}` } } }
      : {}),
  };
});

const dirtyLegacyActorArb = fc.record({
  _id: fc.stringMatching(/^[A-Za-z0-9]{8,14}$/),
  name: fc.string({ minLength: 1, maxLength: 32 }),
  type: fc.constantFrom("character", "npc"),
  str: fc.integer({ min: 3, max: 24 }),
  dex: fc.integer({ min: 3, max: 24 }),
  con: fc.integer({ min: 3, max: 24 }),
  int: fc.integer({ min: 3, max: 24 }),
  wis: fc.integer({ min: 3, max: 24 }),
  cha: fc.integer({ min: 3, max: 24 }),
  bab: fc.integer({ min: 0, max: 20 }),
  size: fc.constantFrom("sm", "med", "lg"),
  hasSheetClass: fc.boolean(),
  items: fc.array(dirtyLegacyItemArb, { minLength: 0, maxLength: 4 }),
}).map((a): Record<string, unknown> => ({
  _id: a._id,
  name: a.name,
  type: a.type,
  img: "systems/pf1/icons/races/human.jpg",
  _stats: { systemId: "pf1", coreVersion: "12.331" },
  flags: {
    pf1: { legacyMarker: a._id },
    ...(a.hasSheetClass ? { core: { sheetClass: "pf1.ActorSheetPFCharacter" } } : {}),
  },
  system: {
    abilities: {
      str: { value: a.str },
      dex: { value: a.dex },
      con: { value: a.con },
      int: { value: a.int },
      wis: { value: a.wis },
      cha: { value: a.cha },
    },
    attributes: {
      bab: { total: a.bab },
      savingThrows: {
        fort: { base: 2 },
        ref: { base: 1 },
        will: { base: 1 },
      },
    },
    traits: { size: a.size },
  },
  items: a.items,
}));

describe("F10 — Legacy Change Adapter, Reversible Importer, Fault-Injection Rollback & Roguelike Bridge Fuzzing", () => {
  describe("F10.1 — LegacyChangeAdapter Robustness, Non-Mutation & RE-003/RE-008 Preservation", () => {
    it("never throws or mutates input on arbitrary dirty legacy items and preserves penalties and DR AND logic", () => {
      assertFuzz(
        fc.property(dirtyLegacyItemArb, (item) => {
          const snapshot = structuredClone(item);
          const adapted = adaptLegacyItem(item as LegacyItemDocumentInput);

          expect(item).toEqual(snapshot);
          expect(adapted.original_book_verified).toBe(false);
          expect(Array.isArray(adapted.rules)).toBe(true);

          // If input had explicit multi-trait DR with operator: false (PF1 AND semantics),
          // lifted ResistanceDR rule MUST preserve bypass.logic === "and" (guards RE-008)
          const rawDr = (item.system as Record<string, unknown>)?.dr as Array<{ operator?: boolean; types?: string[] }> | undefined;
          if (Array.isArray(rawDr) && rawDr[0]?.operator === false && (rawDr[0].types?.length ?? 0) >= 2) {
            const drRule = adapted.rules.find((r) => r.key === "ResistanceDR");
            expect(drRule).toBeDefined();
            if (drRule && drRule.key === "ResistanceDR") {
              expect(drRule.bypass?.logic).toBe("and");
            }
          }
        }),
        { baseRuns: 200, fileHint: FILE_HINT },
      );

      // Pure helper robustness against arbitrary strings + Object.prototype keys
      const protoOrRandomArb = fc.oneof(
        fc.constantFrom("toString", "constructor", "valueOf", "__proto__", "hasOwnProperty", "skill.toString"),
        fc.string({ minLength: 0, maxLength: 40 }),
      );
      assertFuzz(
        fc.property(protoOrRandomArb, (raw) => {
          const normTarget = normalizeLegacyTarget(raw);
          expect(typeof normTarget.selector).toBe("string");
          const normBonus = normalizeLegacyBonusType(raw);
          expect(typeof normBonus.bonusType).toBe("string");
          expect(() => parseStaticNumericFormula(raw)).not.toThrow();
        }),
        { baseRuns: 200, fileHint: FILE_HINT },
      );

      // Explicit Object.prototype keys in targets, changeFlags, DR bypass traits, and ER types must stay clone-safe
      assertFuzz(
        fc.property(
          fc.constantFrom("toString", "constructor", "valueOf", "__proto__", "hasOwnProperty"),
          (protoKey) => {
            const protoItem: Record<string, unknown> = {
              _id: "proto-item-1",
              name: "Prototype Key Stress Item",
              type: "equipment",
              system: {
                active: true,
                equipped: true,
                changes: [{ _id: "pc1", formula: "2", target: protoKey, type: protoKey, operator: "add" }],
                changeFlags: [protoKey],
                dr: [{ amount: 5, types: [protoKey], operator: true }],
                eres: [{ amount: 5, types: [protoKey] }],
              },
            };
            const adapted = adaptLegacyItem(protoItem as LegacyItemDocumentInput);
            expect(() => structuredClone(adapted.rules)).not.toThrow();
            const imported = importPf1Item(protoItem);
            expect(canRollbackDocument(imported.document)).toBe(true);
            expect(rollbackImportedDocument(imported.document)).toEqual(protoItem);
          },
        ),
        { baseRuns: 50, fileHint: FILE_HINT },
      );

      // Explicit penalty target preservation (guards RE-003)
      assertFuzz(
        fc.property(
          fc.constantFrom("ac", "fort", "ref", "will", "attack", "str"),
          fc.integer({ min: -10, max: -1 }),
          fc.constantFrom("morale", "penalty", "untyped", "circumstance"),
          (target, negVal, bonusType) => {
            const item: LegacyItemDocumentInput = {
              _id: "pen-item",
              name: "Debuff",
              type: "buff",
              system: {
                active: true,
                changes: [{ _id: "c1", formula: String(negVal), target, type: bonusType, operator: "add" }],
              },
            };
            const res = adaptLegacyItem(item);
            const flat = res.rules.find((r) => r.key === "FlatModifier");
            expect(flat).toBeDefined();
            if (flat && flat.key === "FlatModifier") {
              expect(flat.value).toBe(negVal);
            }
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });
  });

  describe("F10.2 — Pf1Importer Non-Mutation, Idempotent Backup Preservation & Lossless Rollback", () => {
    it("guarantees zero input mutation, lossless bit-for-bit rollback, and non-clobbering re-import across dirty legacy actors and items", () => {
      assertFuzz(
        fc.property(dirtyLegacyActorArb, (actor) => {
          const snapshot = structuredClone(actor);

          // Dry-run preview must not mutate input
          const preview = previewImportMigration(actor);
          expect(actor).toEqual(snapshot);
          expect(preview.original_book_verified).toBe(false);

          // First import
          const imported1 = importPf1Actor(actor);
          expect(actor).toEqual(snapshot);
          expect(canRollbackDocument(imported1.document)).toBe(true);

          // Bit-for-bit rollback of first import restores exact original actor
          const rolled1 = rollbackImportedDocument(imported1.document);
          expect(rolled1).toEqual(snapshot);

          // Re-importing an already-migrated actor MUST preserve original legacyBackup (never overwrite!)
          const imported2 = importPf1Actor(imported1.document);
          expect(canRollbackDocument(imported2.document)).toBe(true);
          const rolled2 = rollbackImportedDocument(imported2.document);
          expect(rolled2).toEqual(snapshot);
        }),
        { baseRuns: 120, fileHint: FILE_HINT },
      );

      assertFuzz(
        fc.property(dirtyLegacyItemArb, (item) => {
          const snapshot = structuredClone(item);
          const imported = importPf1Item(item);
          expect(item).toEqual(snapshot);
          expect(canRollbackDocument(imported.document)).toBe(true);
          expect(rollbackImportedDocument(imported.document)).toEqual(snapshot);

          const reimported = importPf1Item(imported.document);
          expect(rollbackImportedDocument(reimported.document)).toEqual(snapshot);
        }),
        { baseRuns: 120, fileHint: FILE_HINT },
      );

      // World bundle rollback round-trip
      assertFuzz(
        fc.property(
          fc.array(dirtyLegacyActorArb, { minLength: 1, maxLength: 2 }),
          fc.array(dirtyLegacyItemArb, { minLength: 1, maxLength: 2 }),
          (actors, items) => {
            const world: Pf1WorldBundleInput = {
              id: "legacy-fuzz-world",
              title: "Fuzz World",
              system: "pf1",
              actors,
              items,
            };
            const snapshot = structuredClone(world);
            const imported = importPf1World(world);
            expect(world).toEqual(snapshot);
            expect(rollbackImportedWorld(imported.world)).toEqual(snapshot);
          },
        ),
        { baseRuns: 60, fileHint: FILE_HINT },
      );
    });
  });

  describe("F10.3 — Async Write Fault Injection During Commit & Atomic Rollback", () => {
    it("preserves legacyBackup whenever an async write fails mid-rollback and rolls back partial commits on create faults", async () => {
      type FaultPoint = "delete-items" | "create-items" | "update-doc";

      await assertAsyncFuzz(
        fc.asyncProperty(
          dirtyLegacyActorArb,
          fc.constantFrom<FaultPoint>("delete-items", "create-items", "update-doc"),
          async (origActor, faultPoint) => {
            // Ensure actor has at least 1 item so embedded-item staging executes
            const baseActor: Record<string, unknown> = {
              ...structuredClone(origActor),
              items:
                Array.isArray(origActor.items) && origActor.items.length > 0
                  ? structuredClone(origActor.items)
                  : [{ _id: "fallbackItem01", name: "Torch", type: "loot", system: {} }],
            };

            const migrated: Record<string, unknown> = importPf1Actor(baseActor).document;
            let liveItems = structuredClone((migrated.items ?? []) as Array<Record<string, unknown>>);
            let liveEffects: Array<Record<string, unknown>> = [];
            let liveFlags = structuredClone((migrated.flags ?? {}) as Record<string, unknown>);
            let liveSystem = structuredClone((migrated.system ?? {}) as Record<string, unknown>);
            let failOnce = true;

            const liveDoc = {
              id: String(migrated._id ?? "act-1"),
              _id: String(migrated._id ?? "act-1"),
              name: String(migrated.name ?? "Fuzz Actor"),
              type: String(migrated.type ?? "character"),
              get items() {
                return liveItems;
              },
              get effects() {
                return liveEffects;
              },
              get flags() {
                return liveFlags;
              },
              get system() {
                return liveSystem;
              },
              deleteEmbeddedDocuments: async (embeddedName: string, ids: string[]) => {
                if (faultPoint === "delete-items" && embeddedName === "Item" && failOnce) {
                  failOnce = false;
                  throw new Error("Injected deleteEmbeddedDocuments fault");
                }
                const idSet = new Set(ids);
                if (embeddedName === "Item") {
                  liveItems = liveItems.filter((it) => !idSet.has(String(it._id ?? it.id ?? "")));
                } else if (embeddedName === "ActiveEffect") {
                  liveEffects = liveEffects.filter((ef) => !idSet.has(String(ef._id ?? ef.id ?? "")));
                }
                return [];
              },
              createEmbeddedDocuments: async (embeddedName: string, docs: Array<Record<string, unknown>>) => {
                if (faultPoint === "create-items" && embeddedName === "Item" && failOnce) {
                  failOnce = false;
                  throw new Error("Injected createEmbeddedDocuments fault");
                }
                if (embeddedName === "Item") {
                  liveItems = [...liveItems, ...structuredClone(docs)];
                } else if (embeddedName === "ActiveEffect") {
                  liveEffects = [...liveEffects, ...structuredClone(docs)];
                }
                return docs;
              },
              update: async (patch: Record<string, unknown>) => {
                if (faultPoint === "update-doc" && failOnce) {
                  failOnce = false;
                  throw new Error("Injected doc.update fault");
                }
                if (patch.system && typeof patch.system === "object") {
                  liveSystem = structuredClone(patch.system as Record<string, unknown>);
                }
                if (patch.flags && typeof patch.flags === "object") {
                  liveFlags = structuredClone(patch.flags as Record<string, unknown>);
                }
                return liveDoc;
              },
              unsetFlag: async (ns: string, key: string) => {
                const bucket = liveFlags[ns];
                if (bucket && typeof bucket === "object") {
                  delete (bucket as Record<string, unknown>)[key];
                }
                return liveDoc;
              },
            };

            const createdInRuntime: Array<{ id: string; deleted: boolean; delete: () => Promise<void> }> = [];
            let actorCreateCount = 0;
            const runtime = {
              game: {
                user: { id: "gm-1", isGM: true },
                actors: [liveDoc],
                items: [],
              },
              Actor: {
                create: async (data: Record<string, unknown>) => {
                  actorCreateCount += 1;
                  if (actorCreateCount === 2) {
                    throw new Error("Injected second-actor create fault");
                  }
                  const rec = {
                    id: `created-${actorCreateCount}`,
                    name: String(data.name ?? "Created"),
                    deleted: false,
                    delete: async () => {
                      rec.deleted = true;
                    },
                  };
                  createdInRuntime.push(rec);
                  return rec;
                },
              },
              Item: { create: async (data: Record<string, unknown>) => data },
              ui: { notifications: { info: () => {}, warn: () => {}, error: () => {} } },
              foundry: { applications: { api: { DialogV2: { confirm: async () => true } } } },
            };

            const app = new AltMigrationWorkbenchAppPF({ runtime });

            // 1. Mid-rollback fault MUST fail closed AND preserve flags["pf1-next"].legacyBackup!
            const failedRb = await app.rollbackDocument("Actor", liveDoc.id, { confirmed: true });
            expect(failedRb.ok).toBe(false);
            expect(failedRb.code).toBe("ROLLBACK_ERROR");
            expect(canRollbackDocument(liveDoc)).toBe(true);
            expect(liveItems.length).toBeGreaterThan(0);

            // 2. Subsequent rollback retry after transient fault clears MUST succeed and clear backup
            const retryRb = await app.rollbackDocument("Actor", liveDoc.id, { confirmed: true });
            expect(retryRb.ok).toBe(true);
            expect(canRollbackDocument(liveDoc)).toBe(false);

            // 3. Partial commit fault on multi-actor world bundle MUST delete previously created actors
            const worldBundle = {
              id: "fault-world",
              title: "Fault World",
              system: "pf1",
              actors: [
                { ...structuredClone(baseActor), _id: "fa-1", name: "First Actor" },
                { ...structuredClone(baseActor), _id: "fa-2", name: "Second Actor" },
              ],
              items: [],
            };
            const loaded = await app.loadJsonText(JSON.stringify(worldBundle));
            expect(loaded.ok).toBe(true);
            const commitRes = await app.commitStagedImport();
            expect(commitRes.ok).toBe(false);
            expect(commitRes.rolledBackCount).toBe(1);
            expect(createdInRuntime[0]?.deleted).toBe(true);
          },
        ),
        { baseRuns: 60, fileHint: FILE_HINT },
      );
    });
  });

  describe("F10.4 — Roguelike Bridge Bidirectional Round-Trip Fuzzing", () => {
    it("round-trips random EngineBuildSpecs through Actor -> CreatureV2 -> EngineBuild with zero NaN, zero input mutation, and honest provenance", () => {
      const buildSpecArb = fc.record({
        slug: fc.stringMatching(/^[a-z0-9_]{4,10}$/),
        level: fc.integer({ min: 1, max: 20 }),
        race: fc.constantFrom("Human", "Elf", "Dwarf", "Gnome", "Half-Orc", "Halfling"),
        cls: fc.constantFrom("fighter", "wizard", "cleric", "rogue", "paladin", "ranger", "barbarian", "monk"),
        alignment: fc.constantFrom("LG", "NG", "CG", "LN", "N", "CN"),
        ruleset: fc.constantFrom("paizo_1pp", "eitr_2021"),
        str: fc.integer({ min: 8, max: 18 }),
        dex: fc.integer({ min: 8, max: 18 }),
        con: fc.integer({ min: 8, max: 18 }),
        int: fc.integer({ min: 8, max: 18 }),
        wis: fc.integer({ min: 8, max: 18 }),
        cha: fc.integer({ min: 8, max: 18 }),
        hasCloak: fc.boolean(),
        hasRing: fc.boolean(),
      }).map((b): EngineBuildSpec => ({
        build_id: `fuzz_${b.slug}`,
        name: `Fuzz Hero ${b.slug}`,
        ruleset: b.ruleset,
        level: b.level,
        race: b.race,
        alignment: b.alignment,
        class_levels: { [`class:${b.cls}`]: b.level },
        base_abilities: {
          str: b.str,
          dex: b.dex,
          con: b.con,
          int: b.int,
          wis: b.wis,
          cha: b.cha,
        },
        feats_by_level: [
          { level: 1, feat: "Toughness" },
          ...(b.level >= 3 ? [{ level: 3, feat: "Iron Will" }] : []),
        ],
        items: [
          { name: "+1 Longsword", slot: "hand", base_enhancement: 1, cost_gp: 2315 },
          ...(b.hasCloak ? [{ name: "Cloak of Resistance +2", slot: "shoulders", cost_gp: 4000 }] : []),
          ...(b.hasRing ? [{ name: "Ring of Protection +1", slot: "ring", cost_gp: 2000 }] : []),
        ],
        original_book_verified: false,
      }));

      assertFuzz(
        fc.property(buildSpecArb, (buildSpec) => {
          const snapshot = structuredClone(buildSpec);
          const actor = importEngineBuildToPF1NextActor(buildSpec);
          expect(buildSpec).toEqual(snapshot);
          expect(actor.original_book_verified).toBe(false);

          const creature = exportPF1NextActorToRoguelikeCreature(actor);
          expect(creature.original_book_verified).toBe(false);
          expect(Number.isFinite(creature.hp) && creature.hp > 0).toBe(true);
          expect(Number.isFinite(creature.ac)).toBe(true);
          expect(Number.isFinite(creature.touch_ac)).toBe(true);
          expect(Number.isFinite(creature.flat_footed_ac)).toBe(true);
          expect(Number.isFinite(creature.fort)).toBe(true);
          expect(Number.isFinite(creature.ref)).toBe(true);
          expect(Number.isFinite(creature.will)).toBe(true);
          expect(Number.isFinite(creature.bab)).toBe(true);
          expect(Number.isFinite(creature.init_mod)).toBe(true);

          const report = verifyBridgeRoundTrip(buildSpec);
          expect(report.original_book_verified).toBe(false);
          expect(report.creature.name).toBe(buildSpec.name);
          expect(report.creature.hit_dice).toBe(buildSpec.level);
        }),
        { baseRuns: 80, fileHint: FILE_HINT },
      );
    });
  });
});
