import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { FOUNDRY_APP_DIR } from "../../tools/foundry-headless/boot.mjs";
import {
  auditSemanticEntries,
  auditSingleEntry,
  runSemanticDeltaAuditFromRepo,
  type AuditablePackEntry,
  type SemanticDeltaAuditReport,
} from "../../tools/statblock-replay/semantic-delta-auditor";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const TRACK_B_DIR = "/Users/taylor/.t3/scratch/2026-12-05-i-ve-got-two-zip-87f2a769";
const HEATMAP_PATH = path.join(REPO_ROOT, "out/statblock_replay_heatmap.json");
const PACKETS_PATH = path.join(REPO_ROOT, "out/semantic_delta_packets.json");
const REPLAY_CLI = path.join(REPO_ROOT, "tools/statblock-replay/replay.mjs");

const HAS_LOCAL_FOUNDRY = fs.existsSync(FOUNDRY_APP_DIR);
const HAS_TRACK_B = fs.existsSync(path.join(TRACK_B_DIR, "builds/standard_30/entries"));

describe("Stage 2B: Prose-vs-Live-Stat-Delta Semantic Auditor", () => {
  it("detects all four anomaly kinds deterministically on synthetic entries and avoids false positives", () => {
    const syntheticEntries: AuditablePackEntry[] = [
      // 1. Missing numeric bonus despite compiled FlatModifier claiming AC +1
      {
        id: "syn-num",
        pack: "feats",
        name: "Iron Ward",
        prose: "You gain a +4 deflection bonus to AC at all times.",
        yamlAbilityType: "ex",
        compiledAbilityType: "ex",
        classes: ["Fighter"],
        source: "curated",
        rules: [
          {
            key: "FlatModifier",
            id: "syn-num-ac",
            label: "Iron Ward",
            sourceTag: "feat:iron-ward",
            selector: "ac",
            value: 1,
            bonusType: "deflection",
          },
        ],
      },
      // 2. Level-gate mismatch: prose gates at 5th level, rule fires flat at L1
      {
        id: "syn-lvl",
        pack: "class-abilities",
        name: "Shield Mastery Test",
        prose: "At 5th level, you gain a +2 bonus to Armor Class.",
        yamlAbilityType: "ex",
        compiledAbilityType: "ex",
        classes: ["Fighter"],
        source: "compiled",
        rules: [
          {
            key: "FlatModifier",
            id: "syn-lvl-ac",
            label: "Shield Mastery Test",
            sourceTag: "class-feature:shield-mastery",
            selector: "ac",
            value: 2,
            bonusType: "dodge",
          },
        ],
      },
      // 3. Missing DR despite prose granting DR 10/adamantine
      {
        id: "syn-dr",
        pack: "monster-abilities",
        name: "Stone Hide Test",
        prose: "A creature with this ability gains DR 10/adamantine.",
        yamlAbilityType: "ex",
        compiledAbilityType: "ex",
        classes: [],
        source: "compiled",
        rules: [],
      },
      // 4. AMF tag mismatch: parenthetical (Su) vs compiled ex
      {
        id: "syn-amf",
        pack: "class-abilities",
        name: "Mystic Strike Test",
        prose: "Mystic Strike (Su): Your strikes shimmer with arcane power.",
        yamlAbilityType: "ex",
        compiledAbilityType: "ex",
        classes: ["Paladin"],
        source: "curated",
        rules: [],
      },
      // Negative 1: Exact matching numeric bonus (must NOT flag PROSE_NUMERIC_BONUS_MISSING_IN_DELTA)
      {
        id: "syn-clean",
        pack: "feats",
        name: "Exact Dodge Test",
        prose: "You gain a +2 dodge bonus to AC.",
        yamlAbilityType: "ex",
        compiledAbilityType: "ex",
        classes: [],
        source: "curated",
        rules: [
          {
            key: "FlatModifier",
            id: "syn-clean-ac",
            label: "Exact Dodge Test",
            sourceTag: "feat:exact-dodge",
            selector: "ac",
            value: 2,
            bonusType: "dodge",
          },
        ],
      },
      // Negative 2: Bare prose words ("extraordinary", "bypasses DR 10/evil") must NOT trigger AMF or DR anomalies
      {
        id: "syn-neg-words",
        pack: "feats",
        name: "Smite Foe Test",
        prose: "Your extraordinary focus bypasses DR 10/evil on every strike.",
        yamlAbilityType: "ex",
        compiledAbilityType: "ex",
        classes: [],
        source: "compiled",
        rules: [],
      },
    ];

    const report = auditSemanticEntries(syntheticEntries, {
      topN: 20,
      corpusFrequency: { "iron ward": 5 },
    });

    expect(report.original_book_verified).toBe(false);
    expect(report.countsByKind.PROSE_NUMERIC_BONUS_MISSING_IN_DELTA).toBe(1);
    expect(report.countsByKind.PROSE_LEVEL_GATE_MISMATCH).toBe(1);
    expect(report.countsByKind.PROSE_DR_OR_RESIST_MISSING).toBe(1);
    expect(report.countsByKind.PROSE_AMF_TAG_SUSPECT).toBe(1);
    expect(report.packets[0]?.name).toBe("Iron Ward");
    expect(report.packets[0]?.liveStatDelta.L20.ac).toBe(1);

    const cleanPackets = auditSingleEntry(syntheticEntries[4]!);
    expect(cleanPackets).toEqual([]);
    const negWordPackets = auditSingleEntry(syntheticEntries[5]!);
    expect(negWordPackets).toEqual([]);

    // S1 regression: ChoiceSet-gated Weapon Focus, CriticalSpec-backed Critical Focus,
    // and RollOption/predicate-gated Power Attack must NOT emit false positives.
    const gatedEntries: AuditablePackEntry[] = [
      {
        id: "syn-wf",
        pack: "feats",
        name: "Weapon Focus",
        prose: "Benefits: You gain a +1 bonus on all attack rolls you make using the selected weapon.",
        yamlAbilityType: "ex",
        compiledAbilityType: "ex",
        classes: [],
        source: "curated",
        rules: [
          {
            key: "ChoiceSet",
            id: "wf-choice",
            label: "Weapon Focus",
            sourceTag: "feat:weapon-focus",
            flag: "weaponFocusWeapon",
            prompt: "Choose a weapon",
            choices: { query: "weapons" },
          },
          {
            key: "FlatModifier",
            id: "wf-atk",
            label: "Weapon Focus",
            sourceTag: "feat:weapon-focus",
            selector: "weapon-attack",
            value: 1,
            bonusType: "untyped",
            predicate: ["item:matches:weapon-focus"],
          },
        ],
      },
      {
        id: "syn-cf",
        pack: "feats",
        name: "Critical Focus",
        prose: "Benefits: You receive a +4 circumstance bonus on attack rolls made to confirm critical hits.",
        yamlAbilityType: "ex",
        compiledAbilityType: "ex",
        classes: [],
        source: "curated",
        rules: [
          {
            key: "CriticalSpec",
            id: "cf-spec",
            label: "Critical Focus",
            sourceTag: "feat:critical-focus",
            selector: "weapon-attack",
            confirmBonus: 4,
          },
        ],
      },
      {
        id: "syn-pa",
        pack: "feats",
        name: "Power Attack",
        prose: "You can choose to take a -1 penalty on all melee attack rolls to gain a +2 bonus on all melee damage rolls.",
        yamlAbilityType: "ex",
        compiledAbilityType: "ex",
        classes: [],
        source: "curated",
        rules: [
          {
            key: "RollOption",
            id: "pa-opt",
            label: "Power Attack",
            sourceTag: "feat:power-attack",
            domain: "attack",
            option: "self:mode:power-attack",
            toggleable: true,
            defaultValue: false,
            placement: "combat-dock",
          },
          {
            key: "FlatModifier",
            id: "pa-dmg",
            label: "Power Attack",
            sourceTag: "feat:power-attack",
            selector: "melee-damage",
            value: "(1 + floor(@attributes.bab.total / 4)) * 2",
            bonusType: "untyped",
            predicate: ["self:mode:power-attack", { not: "item:held:2h" }],
          },
        ],
      },
    ];
    for (const ge of gatedEntries) {
      expect(auditSingleEntry(ge).filter((p) => p.anomalyKind === "PROSE_NUMERIC_BONUS_MISSING_IN_DELTA")).toEqual([]);
    }
  });

  it("emits and validates compact real-pack audit packets in out/semantic_delta_packets.json", () => {
    const shouldWrite = process.env.WRITE_SEMANTIC_PACKETS === "1" || !fs.existsSync(PACKETS_PATH);
    const report: SemanticDeltaAuditReport = shouldWrite
      ? runSemanticDeltaAuditFromRepo(REPO_ROOT, {
          heatmapPath: HEATMAP_PATH,
          outPath: PACKETS_PATH,
          topN: 60,
        })
      : (JSON.parse(fs.readFileSync(PACKETS_PATH, "utf8")) as SemanticDeltaAuditReport);

    expect(report.original_book_verified).toBe(false);
    expect(report.totalDocsScanned).toBeGreaterThan(1000);
    expect(report.packetsEmitted).toBeGreaterThan(0);
    expect(report.packetsEmitted).toBeLessThanOrEqual(60);
    expect(report.packets.length).toBe(report.packetsEmitted);

    const validKinds = new Set([
      "PROSE_NUMERIC_BONUS_MISSING_IN_DELTA",
      "PROSE_LEVEL_GATE_MISMATCH",
      "PROSE_DR_OR_RESIST_MISSING",
      "PROSE_AMF_TAG_SUSPECT",
    ]);

    for (const pkt of report.packets) {
      expect(typeof pkt.id).toBe("string");
      expect(typeof pkt.pack).toBe("string");
      expect(typeof pkt.name).toBe("string");
      expect(validKinds.has(pkt.anomalyKind)).toBe(true);
      expect(typeof pkt.score).toBe("number");
      expect(typeof pkt.rawProseExcerpt).toBe("string");
      expect(typeof pkt.compiledRulesSummary).toBe("string");
      expect(pkt.liveStatDelta).toHaveProperty("L1");
      expect(pkt.liveStatDelta).toHaveProperty("L5");
      expect(pkt.liveStatDelta).toHaveProperty("L10");
      expect(pkt.liveStatDelta).toHaveProperty("L20");
      expect(pkt.original_book_verified).toBe(false);
    }
  }, 60_000);
});

describe.skipIf(!HAS_LOCAL_FOUNDRY || !HAS_TRACK_B)("Stage 2B: Real-World Statblock & Build Replay", () => {
  it("replays 10/10 inventory builds, 30 standard builds, 15 basic monsters, and 60 Bestiary CR 1-20 statblocks", async () => {
    const { stdout } = await execFileAsync(
      process.execPath,
      [REPLAY_CLI, "--out", HEATMAP_PATH, "--quiet"],
      {
        cwd: REPO_ROOT,
        env: process.env,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    expect(stdout).toBeDefined();
    expect(fs.existsSync(HEATMAP_PATH)).toBe(true);

    const report = JSON.parse(fs.readFileSync(HEATMAP_PATH, "utf8")) as {
      original_book_verified: boolean;
      summary: {
        corpus1Inventory10: string;
        corpus2Standard30Core: string;
        corpus2Standard30DagLegal: string;
        corpus3aBasicMonsters: string;
        corpus3bBestiary60: string;
      };
      corpus1Inventory10: { passed: number; total: number };
      corpus2Standard30: { coreStatsMatched: number; total: number };
      corpus3aBasicMonsters: { hydratedCleanly: number; crashed: number; total: number };
      corpus3bBestiary60: { total: number; swarm: { total: number; passed: number }; incorporeal: { total: number; passed: number } };
      heatmap: { topGaps: Array<{ kind: string; key: string; hitCount: number; weightedScore: number }> };
    };

    expect(report.original_book_verified).toBe(false);
    expect(report.corpus1Inventory10.total).toBe(10);
    expect(report.corpus1Inventory10.passed).toBe(10);
    expect(report.corpus2Standard30.total).toBe(30);
    expect(report.corpus2Standard30.coreStatsMatched).toBe(30);
    expect(report.corpus3aBasicMonsters.total).toBe(15);
    expect(report.corpus3aBasicMonsters.hydratedCleanly).toBe(15);
    expect(report.corpus3aBasicMonsters.crashed).toBe(0);
    expect(report.corpus3bBestiary60.total).toBe(60);
    expect(report.corpus3bBestiary60.swarm.passed).toBe(report.corpus3bBestiary60.swarm.total);
    expect(report.corpus3bBestiary60.incorporeal.passed).toBe(report.corpus3bBestiary60.incorporeal.total);
    expect(report.heatmap.topGaps.length).toBeGreaterThan(0);
  }, 90_000);
});
