import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { FOUNDRY_APP_DIR } from "../../tools/foundry-headless/boot.mjs";
import {
  CLASSIFICATION,
  fingerprintMismatch,
  generateVitestSnippet,
  measureCaseComplexity,
  shrinkCase,
} from "../../tools/differential-fuzzer/shrinker.mjs";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const TRACK_B_DIR = "/Users/taylor/.t3/scratch/2026-12-05-i-ve-got-two-zip-87f2a769";
const PYTHON_BIN = path.join(TRACK_B_DIR, ".venv/bin/python");
const HAS_LOCAL_FOUNDRY = fs.existsSync(FOUNDRY_APP_DIR);
const HAS_TRACK_B = fs.existsSync(PYTHON_BIN) && fs.existsSync(path.join(TRACK_B_DIR, "pf1_sys/differential_fuzz_oracle.py"));
const CLI_PATH = path.join(REPO_ROOT, "tools/differential-fuzzer/cli.mjs");
const REPORT_PATH = path.join(REPO_ROOT, "out/fuzz_triage_report.json");

describe("Differential fuzzer fingerprinting, shrinking, and snippet generation", () => {
  it("computes deterministic root-cause fingerprints across tiers", () => {
    const record = { family: "legality", subfamily: "missing_bab_power_attack" };
    const mismatch = {
      field: "z3Status",
      expected: "PROVEN_ILLEGAL_UNSAT",
      actual: "PROVEN_LEGAL",
      triggeringRuleOrItem: "A_FEAT_02 BAB Gate",
    };
    const fp1 = fingerprintMismatch(record, mismatch, "pure_ts");
    const fp2 = fingerprintMismatch(record, mismatch, "pure_ts");
    const fpFoundry = fingerprintMismatch(record, mismatch, "foundry_v14");

    expect(fp1).toBe(fp2);
    expect(fp1).toBe("legality::missing_bab_power_attack::pure_ts::z3Status::a_feat_02_bab_gate");
    expect(fpFoundry).not.toBe(fp1);
    expect(fpFoundry).toContain("::foundry_v14::");
  });

  it("delta-debug shrinks a failing legality case to the exact minimal counterexample", () => {
    const bloated = {
      family: "legality",
      subfamily: "missing_bab_power_attack",
      original_book_verified: false,
      input: {
        name: "BloatedTrap",
        level: 1,
        feats: ["Toughness", "Alertness", "Iron Will", "Power Attack", "Improved Initiative"],
        pinnedFeatLevels: {
          Toughness: 1,
          Alertness: 1,
          "Iron Will": 1,
          "Power Attack": 1,
          "Improved Initiative": 1,
        },
        traits: ["Reactionary", "Indomitable Faith"],
        alternateRacialTraits: ["Sacred Tattoo"],
        archetypes: [],
        items: [{ name: "Longsword", slot: "hand", costGp: 15 }],
        metamagicClaims: [],
      },
      expected: {
        z3Status: "PROVEN_ILLEGAL_UNSAT",
        unsatAxiomIds: ["A_FEAT_02"],
      },
    };

    const syntheticEval = (cand: Record<string, unknown>) => {
      const feats = ((cand.input as { feats?: string[] }).feats ?? []);
      if (feats.includes("Power Attack")) {
        return {
          status: CLASSIFICATION.REAL_DIVERGENCE,
          mismatches: [{
            field: "z3Status",
            expected: "PROVEN_ILLEGAL_UNSAT",
            actual: "PROVEN_LEGAL",
            triggeringRuleOrItem: "A_FEAT_02",
          }],
        };
      }
      return { status: CLASSIFICATION.MATCH, mismatches: [] };
    };

    const out = shrinkCase(bloated, syntheticEval, {
      tier: "pure_ts",
      maxShrink: 60,
    });

    const minInput = out.minimalRecord.input as {
      feats: string[];
      pinnedFeatLevels: Record<string, number>;
      traits: string[];
      alternateRacialTraits: string[];
      items: unknown[];
    };

    expect(out.reduced).toBe(true);
    expect(out.minimalComplexity).toBeLessThan(out.originalComplexity);
    expect(measureCaseComplexity(out.minimalRecord)).toBe(out.minimalComplexity);
    expect(minInput.feats).toEqual(["Power Attack"]);
    expect(Object.keys(minInput.pinnedFeatLevels)).toEqual(["Power Attack"]);
    expect(minInput.traits).toEqual([]);
    expect(minInput.alternateRacialTraits).toEqual([]);
    expect(minInput.items).toEqual([]);
  });

  it("shrinks combat_spell unrelated energy entries while preserving oracle-consistent expected values", () => {
    const rec = {
      family: "combat_spell",
      subfamily: "energy_resist_vuln",
      input: {
        kind: "energy_resist_vuln",
        rawDamage: 20,
        damageType: "fire",
        energyResist: [["cold", 10], ["fire", 10], ["acid", 5]],
        energyImmune: ["electricity"],
        energyVulnerable: ["fire", "cold"],
      },
      expected: {
        damageDealt: 15,
      },
    };

    const ev = (cand: Record<string, unknown>) => {
      const inp = cand.input as { energyResist: [string, number][]; energyVulnerable: string[] };
      const hasFireRes = inp.energyResist.some(([t, v]) => t === "fire" && v === 10);
      const hasFireVuln = inp.energyVulnerable.includes("fire");
      if (hasFireRes && hasFireVuln) {
        return {
          status: CLASSIFICATION.REAL_DIVERGENCE,
          mismatches: [{
            field: "damageDealt",
            expected: 15,
            actual: 20,
            triggeringRuleOrItem: "fire_er_vuln",
          }],
        };
      }
      return { status: CLASSIFICATION.MATCH, mismatches: [] };
    };

    const out = shrinkCase(rec, ev, { maxShrink: 40 });
    const minInp = out.minimalRecord.input as {
      energyResist: [string, number][];
      energyImmune: string[];
      energyVulnerable: string[];
    };

    expect(out.reduced).toBe(true);
    expect(minInp.energyResist).toEqual([["fire", 10]]);
    expect(minInp.energyImmune).toEqual([]);
    expect(minInp.energyVulnerable).toEqual(["fire"]);
  });

  it("generates ready-to-paste Vitest regression snippets with strict provenance", () => {
    const snippet = generateVitestSnippet(
      { family: "combat_spell", subfamily: "energy_resist_vuln", input: { rawDamage: 20 } },
      { field: "damageDealt", expected: 15, actual: 20 },
      "combat_spell::energy_resist_vuln::pure_ts::damageDealt::fire_er_vuln",
    );
    expect(snippet).toContain('it("regression: combat_spell::energy_resist_vuln::pure_ts::damageDealt::fire_er_vuln"');
    expect(snippet).toContain("original_book_verified: false");
    expect(snippet).toContain("evaluateCasePureTs");
    expect(snippet).toContain("expected 15, actual 20");
  });
});

describe("Triage report structural integrity", () => {
  it.skipIf(!fs.existsSync(REPORT_PATH))("validates out/fuzz_triage_report.json schema and provenance", () => {
    const report = JSON.parse(fs.readFileSync(REPORT_PATH, "utf8")) as {
      original_book_verified: boolean;
      throughput: { casesPerSec: number; foundryActorsCreated: number; foundryActorsPerSec: number };
      summary: { totalCases: number; workerErrorCount: number; foundrySampled: number };
      uniqueRealDivergences: Array<{ original_book_verified: boolean; fingerprint: string; vitestSnippet: string }>;
      unimplementedGaps: Array<{ original_book_verified: boolean }>;
      hydrationGaps: Array<{ original_book_verified: boolean }>;
    };

    expect(report.original_book_verified).toBe(false);
    expect(report.summary.totalCases).toBeGreaterThanOrEqual(2000);
    expect(report.summary.workerErrorCount).toBe(0);
    expect(report.throughput.casesPerSec).toBeGreaterThan(0);
    expect(report.throughput.foundryActorsCreated).toBeGreaterThan(0);
    expect(report.summary.foundrySampled).toBeGreaterThan(0);

    for (const d of report.uniqueRealDivergences) {
      expect(d.original_book_verified).toBe(false);
      expect(d.fingerprint.length).toBeGreaterThan(0);
      expect(d.vitestSnippet).toContain("evaluateCasePureTs");
    }
    for (const g of report.unimplementedGaps) {
      expect(g.original_book_verified).toBe(false);
    }
    for (const h of report.hydrationGaps) {
      expect(h.original_book_verified).toBe(false);
    }
  });
});

describe.skipIf(!HAS_LOCAL_FOUNDRY || !HAS_TRACK_B)("Live Track B + Pure-TS + Headless Foundry differential smoke test", () => {
  it("streams cases across 2 Python oracle workers, evaluates both tiers, and produces zero worker errors", async () => {
    const tmpOut = path.join(REPO_ROOT, "out/.tmp_diff_fuzzer_smoke.json");
    try {
      await execFileAsync(
        process.execPath,
        [
          CLI_PATH,
          "--seed",
          "4242",
          "--count",
          "40",
          "--workers",
          "2",
          "--foundry-sample-rate",
          "0.25",
          "--max-shrink",
          "20",
          "--out",
          tmpOut,
          "--quiet",
        ],
        { cwd: REPO_ROOT, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
      );

      expect(fs.existsSync(tmpOut)).toBe(true);
      const report = JSON.parse(fs.readFileSync(tmpOut, "utf8")) as {
        original_book_verified: boolean;
        summary: { totalCases: number; workerErrorCount: number; foundrySampled: number };
        throughput: { casesPerSec: number; foundryActorsCreated: number };
        byFamily: Record<string, { total: number }>;
      };

      expect(report.original_book_verified).toBe(false);
      expect(report.summary.totalCases).toBe(40);
      expect(report.summary.workerErrorCount).toBe(0);
      expect(report.throughput.casesPerSec).toBeGreaterThan(0);
      expect(report.throughput.foundryActorsCreated).toBeGreaterThan(0);
      expect(report.summary.foundrySampled).toBeGreaterThan(0);
      expect(Object.keys(report.byFamily).length).toBe(4);
    }
    finally {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    }
  }, 120_000);
});
