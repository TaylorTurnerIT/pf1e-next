import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as yaml from "js-yaml";
import { describe, expect, it } from "vitest";

import {
  Pf1Importer,
  canRollbackDocument,
  importPf1Actor,
  importPf1ContentItems,
  importPf1Item,
  importPf1World,
  importStatblockLibraryEntry,
  previewImportMigration,
  rollbackImportedDocument,
  rollbackImportedWorld,
  type Pf1WorldBundleInput,
} from "../../module/compat/index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

function loadPackYaml<T = Record<string, unknown>>(relativePath: string): T {
  const fullPath = path.join(REPO_ROOT, relativePath);
  return yaml.load(fs.readFileSync(fullPath, "utf8")) as T;
}

function buildAuditedPaladinActor(): Record<string, unknown> {
  const barkskin = loadPackYaml<Record<string, unknown>>(
    "packs/buffs/spells/barkskin.kG8EriOOSJmDmYZd.yaml",
  );
  // Set CL 6 so Barkskin formula clamp(2 + floor((6 - 3) / 3), 2, 5) evaluates to +3
  (barkskin.system as Record<string, unknown>).level = 6;
  (barkskin.system as Record<string, unknown>).active = true;

  const amulet = loadPackYaml<Record<string, unknown>>(
    "packs/items/magic-items/wondrous-items/neck/amulet-of-natural-armor-2.5F06HJzeAlqTOot1.yaml",
  );
  (amulet.system as Record<string, unknown>).equipped = true;

  const ring2 = loadPackYaml<Record<string, unknown>>(
    "packs/items/magic-items/rings/ring-of-protection-2.0AIz2Gk74uaiLQIh.yaml",
  );
  (ring2.system as Record<string, unknown>).equipped = true;

  const ring1 = loadPackYaml<Record<string, unknown>>(
    "packs/items/magic-items/rings/ring-of-protection-1.iCuo14damYkdjuD5.yaml",
  );
  (ring1.system as Record<string, unknown>).equipped = true;

  const haste = loadPackYaml<Record<string, unknown>>(
    "packs/buffs/spells/haste.NWImcWGTjCtw1Zf0.yaml",
  );
  (haste.system as Record<string, unknown>).active = true;

  const jingasa = loadPackYaml<Record<string, unknown>>(
    "packs/items/magic-items/wondrous-items/head/jingasa-of-the-fortunate-soldier.uq4FKIOYqIkw7TFP.yaml",
  );
  (jingasa.system as Record<string, unknown>).equipped = true;

  const cloak = loadPackYaml<Record<string, unknown>>(
    "packs/items/magic-items/wondrous-items/shoulders/cloak-of-resistance-2.PIbBQB3Ijy20VkcZ.yaml",
  );
  (cloak.system as Record<string, unknown>).equipped = true;

  const smiteEvil = loadPackYaml<Record<string, unknown>>(
    "packs/class-abilities/smite-evil.2TsDfK0SKC8IGVx4.yaml",
  );
  const dodge = loadPackYaml<Record<string, unknown>>(
    "packs/feats/dodge.JreaiTHdyWFNj3Tb.yaml",
  );
  const ironWill = loadPackYaml<Record<string, unknown>>(
    "packs/feats/iron-will.iAbIGhm7T2OK9Brt.yaml",
  );
  const waveStrike = loadPackYaml<Record<string, unknown>>(
    "packs/feats/wave-strike.TEK26tHXdje9NV4Y.yaml",
  );

  return {
    _id: "paladin6fixture01",
    name: "Seelah (Level 6 Paladin)",
    type: "character",
    img: "systems/pf1/icons/races/human.jpg",
    _stats: {
      systemId: "pf1",
      coreVersion: "14.370",
    },
    system: {
      abilities: {
        str: { value: 16 },
        dex: { value: 14 },
        con: { value: 14 },
        int: { value: 10 },
        wis: { value: 12 },
        cha: { value: 16 },
      },
      traits: {
        size: "med",
      },
    },
    items: [
      {
        _id: "clsPaladin000001",
        name: "Paladin",
        type: "class",
        system: {
          tag: "paladin",
          level: 6,
          bab: "high",
          savingThrows: {
            fort: { value: "high" },
            ref: { value: "low" },
            will: { value: "high" },
          },
        },
      },
      {
        _id: "armorBreastplate",
        name: "Breastplate",
        type: "equipment",
        system: {
          subType: "armor",
          slot: "armor",
          equipped: true,
          armor: { value: 6, enh: 1, dex: 3, acp: 4 },
        },
      },
      barkskin,
      amulet,
      ring2,
      ring1,
      haste,
      jingasa,
      cloak,
      smiteEvil,
      dodge,
      ironWill,
      waveStrike,
    ],
  };
}

describe("Pf1Importer & Dry-Run Stat-Delta Workbench", () => {
  it("detects Barkskin vs Amulet of Natural Armor overlap, duplicate Ring of Protection, Haste non-RAW fix, Jingasa errata, and unmapped scriptCalls", () => {
    const paladin = buildAuditedPaladinActor();
    const originalCopy = structuredClone(paladin);

    const preview = previewImportMigration(paladin);

    // Dry-run never mutates the actor
    expect(paladin).toEqual(originalCopy);
    expect(preview.kind).toBe("actor");
    expect(preview.dryRun).toBe(true);
    expect(preview.originalBookVerified).toBe(false);
    expect(preview.original_book_verified).toBe(false);
    expect(preview.statSummary.originalBookVerified).toBe(false);
    expect(preview.statSummary.itemCount).toBe(13);
    expect(preview.statSummary.liftedRulesCount).toBeGreaterThanOrEqual(16);
    expect(preview.unmappedScriptCallCount).toBe(1);

    // Barkskin (+3 naturalArmorEnhancement at CL 6) shadows Amulet of Natural Armor +2 (+2)
    expect(preview.shadowedModifiers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: "ac",
          bonusType: "naturalArmorEnhancement",
          sourceLabel: "Amulet of Natural Armor +2",
          shadowedByLabel: "Barkskin",
          lostValue: 2,
          winningValue: 3,
          reason: "non-stacking-type",
        }),
      ]),
    );

    // Ring of Protection +2 shadows Ring of Protection +1 AND Jingasa (+1 deflection)
    expect(preview.shadowedModifiers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: "ac",
          bonusType: "deflection",
          sourceLabel: "Ring of Protection +1",
          shadowedByLabel: "Ring of Protection +2",
          lostValue: 1,
          winningValue: 2,
          reason: "non-stacking-type",
        }),
        expect.objectContaining({
          target: "ac",
          bonusType: "deflection",
          sourceLabel: "Jingasa of the Fortunate Soldier",
          shadowedByLabel: "Ring of Protection +2",
          lostValue: 1,
          winningValue: 2,
          reason: "non-stacking-type",
        }),
      ]),
    );

    // Haste non-RAW type fix alert & Jingasa post-2016 errata alert
    expect(preview.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "haste-non-raw-type-fix",
          category: "non-raw-fix",
        }),
        expect.objectContaining({
          code: "jingasa-post-2016-errata",
          category: "errata",
        }),
        expect.objectContaining({
          code: "unmapped-script-call",
          category: "unmapped-legacy",
        }),
      ]),
    );

    // Verify exact RAW stat summary:
    // AC = 10 + 2(Dex) + 6(Breastplate) + 1(armorEnh) + 3(Barkskin) + 2(Ring+2) + 1(Haste dodge) + 1(Dodge) = 26
    // BAB = 6
    // Fort = 5(base) + 2(Con) + 2(Cloak) = 9
    // Ref  = 2(base) + 2(Dex) + 2(Cloak) + 1(Haste dodge) = 7
    // Will = 5(base) + 1(Wis) + 2(Cloak) + 2(Iron Will) = 10
    expect(preview.statSummary.after).toEqual({
      ac: 26,
      fort: 9,
      ref: 7,
      will: 10,
      bab: 6,
    });
  });

  it("computes real before-vs-after stat deltas for RE-003 typed penalties, Trap_135 same-source stacking, Trap_118 double Cha AC, and RE-025 multi-armor exploit", () => {
    const buggyLegacyActor = {
      _id: "buggyLegacyActor1",
      name: "Adversarial Legacy Actor",
      type: "character",
      system: {
        abilities: {
          str: { value: 14 },
          dex: { value: 12 },
          con: { value: 14 },
          int: { value: 10 },
          wis: { value: 10 },
          cha: { value: 18 }, // +4 mod
        },
        traits: { size: "med" },
      },
      items: [
        // RE-003: +2 morale followed by -2 morale on Fort -> legacy pf1 drops -2 (+2), pf1-next gives 0 (delta -2)
        {
          name: "Heroism",
          type: "buff",
          system: {
            active: true,
            tag: "heroism",
            changes: [{ formula: "2", target: "fort", type: "morale" }],
          },
        },
        {
          name: "Crushing Despair",
          type: "buff",
          system: {
            active: true,
            tag: "crushing-despair",
            changes: [{ formula: "-2", target: "fort", type: "morale" }],
          },
        },
        // Trap_135: Duplicate same-source untyped Will bonus -> legacy +2, pf1-next +1 (delta -1)
        {
          name: "Duplicate Stone A",
          type: "equipment",
          system: {
            equipped: true,
            tag: "ioun-stone-same",
            changes: [{ formula: "1", target: "will", type: "untyped" }],
          },
        },
        {
          name: "Duplicate Stone B",
          type: "equipment",
          system: {
            equipped: true,
            tag: "ioun-stone-same",
            changes: [{ formula: "1", target: "will", type: "untyped" }],
          },
        },
        // Trap_118: Double untyped Cha-to-AC -> legacy +8, pf1-next +4 (delta -4)
        {
          name: "Scaled Fist AC Bonus",
          type: "feat",
          system: {
            tag: "scaled-fist-ac",
            changes: [{ formula: "@abilities.cha.mod", target: "ac", type: "untyped" }],
          },
        },
        {
          name: "Lunar Cha AC Bonus",
          type: "feat",
          system: {
            tag: "lunar-cha-ac",
            changes: [{ formula: "@abilities.cha.mod", target: "ac", type: "untyped" }],
          },
        },
        // RE-025: Dual armor exploit (Full Plate +9 base + Padded +1 base +5 enh) -> legacy +14, pf1-next +9 (delta -5)
        {
          name: "Full Plate",
          type: "equipment",
          system: {
            subType: "armor",
            slot: "armor",
            equipped: true,
            armor: { value: 9, enh: 0, dex: 1 },
          },
        },
        {
          name: "Padded Armor +5",
          type: "equipment",
          system: {
            subType: "armor",
            slot: "armor",
            equipped: true,
            armor: { value: 1, enh: 5, dex: 8 },
          },
        },
      ],
    };

    const preview = previewImportMigration(buggyLegacyActor);

    // Fort: before = 2(Con) + 2(dropped -2) = 4; after = 2(Con) + 0 = 2 (delta -2)
    expect(preview.statSummary.delta.fort).toBe(-2);
    // Will: before = 0 + 2 = 2; after = 0 + 1 = 1 (delta -1)
    expect(preview.statSummary.delta.will).toBe(-1);
    // AC: legacy got +8 Cha + 14 dual-armor; RAW gets +4 Cha + 9 Full Plate -> delta = -9
    expect(preview.statSummary.delta.ac).toBe(-9);

    expect(preview.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "illegal-stacking:same-source",
          category: "illegal-stacking",
        }),
        expect.objectContaining({
          code: "illegal-stacking:same-ability-untyped",
          category: "illegal-stacking",
        }),
        expect.objectContaining({
          code: "body-slot-conflict",
          category: "slot-conflict",
        }),
      ]),
    );
  });

  it("imports real Human Skeleton and Goblin Alchemist actors and proves bit-for-bit 1-click rollback", () => {
    const skeleton = loadPackYaml<Record<string, unknown>>(
      "packs/basic-monsters/human-skeleton.qFh0gRGK3cjczkiR.yaml",
    );
    const originalJson = JSON.stringify(skeleton);

    const imported = importPf1Actor(skeleton);

    // Source object untouched
    expect(JSON.stringify(skeleton)).toBe(originalJson);

    // Migrated actor rewrote paths/UUIDs and lifted rules + traits
    expect(imported.document.img).toBe("systems/pf1-next/icons/skills/red_28.jpg");
    expect(imported.rewrittenUuidCount).toBeGreaterThan(10);
    expect(imported.liftedRulesCount).toBeGreaterThan(5);
    expect(imported.originalBookVerified).toBe(false);
    expect(canRollbackDocument(imported.document)).toBe(true);

    const flags = imported.document.flags as Record<string, Record<string, unknown>>;
    expect(flags["pf1-next"]?.legacyBackup).toEqual(skeleton);

    // Bit-for-bit rollback restores exact original document
    const rolledBack = rollbackImportedDocument(imported.document);
    expect(rolledBack).toEqual(skeleton);
    expect(JSON.stringify(rolledBack)).toBe(originalJson);
    expect(canRollbackDocument(rolledBack)).toBe(false);
  });

  it("imports and rolls back a full pf1 World JSON bundle, pf1-content items, and pf1-statblock-library entries", () => {
    const goblin = loadPackYaml<Record<string, unknown>>(
      "packs/basic-monsters/goblin-alchemist.VTkTFJcOG7KjXxIH.yaml",
    );
    const barkskin = loadPackYaml<Record<string, unknown>>(
      "packs/buffs/spells/barkskin.kG8EriOOSJmDmYZd.yaml",
    );
    const feyBoon = loadPackYaml<Record<string, unknown>>(
      "packs/spells/transmutation/fey-boon.JYgzYISWlo5CQQg3.yaml",
    );

    const worldBundle: Pf1WorldBundleInput = {
      id: "rise-of-runelords",
      title: "Sandpoint Campaign",
      system: "pf1",
      systemVersion: "11.11.0",
      actors: [goblin],
      items: [barkskin, feyBoon],
    };
    const originalWorldJson = JSON.stringify(worldBundle);

    const worldResult = importPf1World(worldBundle);
    expect(worldResult.world.system).toBe("pf1-next");
    expect(worldResult.actorCount).toBe(1);
    expect(worldResult.itemCount).toBe(2);
    expect(worldResult.liftedRulesCount).toBeGreaterThan(5);
    expect(worldResult.brokenLinks.some((b) => b.pack === "commonbuffs")).toBe(true);
    expect(worldResult.originalBookVerified).toBe(false);

    // Exact bit-for-bit World rollback
    const restoredWorld = rollbackImportedWorld(worldResult.world);
    expect(restoredWorld).toEqual(worldBundle);
    expect(JSON.stringify(restoredWorld)).toBe(originalWorldJson);

    // pf1-content batch import with pack remapping
    const pfContentItems = [
      {
        _id: "pfContentFeat001",
        name: "Cleaving Finish (pf1-content)",
        type: "feat",
        img: "systems/pf1/icons/feats/cleave.jpg",
        system: {
          description: {
            value:
              "<p>Requires @UUID[Compendium.pf-content.pf-feats.Item.HdLIUDhskAwWcRBZ]{Cleave}.</p>",
          },
          changes: [{ formula: "1", target: "attack", type: "competence" }],
        },
      },
    ];
    const contentRes = importPf1ContentItems(pfContentItems, {
      uuidOptions: {
        pfContentMode: "remap",
        pfContentPackMap: { "pf-feats": "feats" },
      },
    });
    expect(contentRes.items).toHaveLength(1);
    expect(contentRes.liftedRulesCount).toBe(1);
    expect(JSON.stringify(contentRes.items[0])).toContain(
      "Compendium.pf1-next.feats.Item.HdLIUDhskAwWcRBZ",
    );
    expect(rollbackImportedDocument(contentRes.items[0]!)).toEqual(pfContentItems[0]);

    // pf1-statblock-library lightweight entry import + bit-for-bit rollback
    const statblockEntry = {
      _id: "sblGoblinCommando",
      name: "Goblin Commando",
      cr: 1,
      alignment: "NE",
      size: "sm",
      abilities: { str: 12, dex: 17, con: 14, int: 8, wis: 12, cha: 8 },
      bab: 1,
      saves: { fort: 2, ref: 0, will: 0 },
      dr: "5/cold iron and good",
      eres: "fire 5",
      statblock: "<p>See @Compendium[pf1.feats.Uuiu3p982omhMEPj]{Improved Initiative}.</p>",
    };
    const sblRes = importStatblockLibraryEntry(statblockEntry);
    expect(sblRes.document.type).toBe("npc");
    expect(sblRes.liftedRulesCount).toBe(2);
    expect(JSON.stringify(sblRes.document)).toContain(
      "@UUID[Compendium.pf1-next.feats.Item.Uuiu3p982omhMEPj]{Improved Initiative}",
    );
    expect(rollbackImportedDocument(sblRes.document)).toEqual(statblockEntry);
  });

  it("satisfies the Wave 0A Pf1WorldImporter contract and throws cleanly when rolling back an unmigrated doc", () => {
    const importer = new Pf1Importer();
    const dryPlan = importer.planImport("item", true);
    expect(dryPlan).toEqual({
      kind: "item",
      sourceSystemId: "pf1",
      targetSystemId: "pf1-next",
      preserveLegacyBackupFlag: true,
      dryRun: true,
    });

    const dodge = loadPackYaml<Record<string, unknown>>(
      "packs/feats/dodge.JreaiTHdyWFNj3Tb.yaml",
    );
    const dryResult = importer.executeImport(dryPlan, [dodge]);
    expect(dryResult.importedCount).toBe(0);
    expect(dryResult.rewrittenUuidCount).toBe(1);
    expect(dryResult.original_book_verified).toBe(false);

    const livePlan = importer.planImport("item", false);
    const liveResult = importer.executeImport(livePlan, [dodge]);
    expect(liveResult.importedCount).toBe(1);
    expect(liveResult.documents).toHaveLength(1);
    expect(rollbackImportedDocument(liveResult.documents[0]!)).toEqual(dodge);

    const singleImported = importPf1Item(dodge);
    expect(rollbackImportedDocument(singleImported.document)).toEqual(dodge);

    expect(() => rollbackImportedDocument({ name: "Raw Unmigrated" })).toThrow(
      /legacyBackup/,
    );
  });

  it("handles Magic Vestment shadowing armorEnhancement, pre-2016 luck Jingasa errata, and Stage 2 -> Stage 3 ability dependency", () => {
    const actor = {
      _id: "stage2To3Actor01",
      name: "Stage 2/3 & Errata Check",
      type: "character",
      system: {
        abilities: {
          str: { value: 10 },
          dex: { value: 12 }, // +1
          con: { value: 12 }, // +1
          int: { value: 10 },
          wis: { value: 10 },
          cha: { value: 14 }, // +2 base; +4 after Headband +4 -> +4 mod
        },
        traits: { size: "med" },
      },
      items: [
        {
          name: "Headband of Alluring Charisma +4",
          type: "equipment",
          system: {
            slot: "headband",
            equipped: true,
            changes: [{ formula: "4", target: "cha", type: "enh" }],
          },
        },
        {
          name: "Scaled Fist AC",
          type: "feat",
          system: {
            tag: "scaled-fist",
            changes: [{ formula: "@abilities.cha.mod", target: "ac", type: "untyped" }],
          },
        },
        {
          name: "Breastplate +1",
          type: "equipment",
          system: {
            subType: "armor",
            slot: "armor",
            equipped: true,
            armor: { value: 6, enh: 1, dex: 3 },
          },
        },
        {
          name: "Magic Vestment",
          type: "buff",
          system: {
            active: true,
            tag: "magic-vestment",
            changes: [{ formula: "3", target: "aac", type: "enh" }],
          },
        },
        {
          name: "Jingasa of the Fortunate Soldier (Pre-2016)",
          type: "equipment",
          system: {
            slot: "head",
            equipped: true,
            changes: [{ formula: "1", target: "ac", type: "luck" }],
          },
        },
      ],
    };

    const preview = previewImportMigration(actor);

    // AC = 10 + 1(Dex) + 4(buffed Cha mod!) + 6(Breastplate base) + 3(Magic Vestment shadowing +1 enh) + 1(pre-2016 luck) = 25
    expect(preview.statSummary.after.ac).toBe(25);
    expect(preview.shadowedModifiers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: "ac",
          bonusType: "armorEnhancement",
          shadowedByLabel: "Magic Vestment",
          lostValue: 1,
          winningValue: 3,
          reason: "non-stacking-type",
        }),
      ]),
    );
    expect(preview.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "jingasa-post-2016-errata",
          category: "errata",
          bonusType: "luck",
        }),
      ]),
    );
  });

  it("imports and bit-for-bit rolls back every real actor in packs/basic-monsters/*.yaml", () => {
    const monstersDir = path.join(REPO_ROOT, "packs", "basic-monsters");
    const files = fs
      .readdirSync(monstersDir)
      .filter((name) => name.endsWith(".yaml"))
      .sort();

    expect(files.length).toBeGreaterThanOrEqual(10);

    for (const file of files) {
      const actor = loadPackYaml<Record<string, unknown>>(
        path.join("packs", "basic-monsters", file),
      );
      const originalJson = JSON.stringify(actor);

      const imported = importPf1Actor(actor);
      expect(JSON.stringify(actor)).toBe(originalJson);
      expect(imported.originalBookVerified).toBe(false);
      expect(canRollbackDocument(imported.document)).toBe(true);

      const rolledBack = rollbackImportedDocument(imported.document);
      expect(JSON.stringify(rolledBack)).toBe(originalJson);
    }
  });
});
