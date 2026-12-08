import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  BENCHPRESSING_ROLES,
  BenchpressingAdvisor,
  EMPIRICAL_BENCHPRESSING_BY_CR,
  evaluateBuilderUpgrade,
  evaluateCharacterBenchpressing,
} from "../../module/engine/index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const AUDIT_JSON_PATH = path.resolve(
  __dirname,
  "../../docs/audit/pf1_benchpressing_empirical_audit.json",
);

describe("BenchpressingAdvisor — Role-Aware Bench-Pressing & Defense-Imbalance Linter", () => {
  it("matches all 20 empirical CR curves verbatim against docs/audit/pf1_benchpressing_empirical_audit.json", () => {
    const raw = JSON.parse(fs.readFileSync(AUDIT_JSON_PATH, "utf8")) as {
      cr_1_to_20_audit: Record<
        string,
        {
          sample_size: number;
          calibrated_targets: Record<string, { orange: number; green: number; blue: number }>;
        }
      >;
    };

    expect(BENCHPRESSING_ROLES).toHaveLength(7);
    for (let cr = 1; cr <= 20; cr += 1) {
      const expected = raw.cr_1_to_20_audit[String(cr)]!;
      const actual = EMPIRICAL_BENCHPRESSING_BY_CR[cr]!;
      expect(actual.sampleSize).toBe(expected.sample_size);
      expect(actual.calibratedTargets.attack_bonus).toEqual(expected.calibrated_targets.attack_bonus);
      expect(actual.calibratedTargets.ac).toEqual(expected.calibrated_targets.ac);
      expect(actual.calibratedTargets.fort).toEqual(expected.calibrated_targets.fort);
      expect(actual.calibratedTargets.ref).toEqual(expected.calibrated_targets.ref);
      expect(actual.calibratedTargets.will).toEqual(expected.calibrated_targets.will);
      expect(actual.calibratedTargets.spell_dc_vs_will).toEqual(
        expected.calibrated_targets.spell_dc_vs_will,
      );
    }
  });

  it("enforces role exemptions (Wizard exempt from To-Hit/EDV; Fighter exempt from Spell DC)", () => {
    const wizardEval = evaluateCharacterBenchpressing({
      name: "Level 12 Illusionist Wizard",
      level: 12,
      role: "controller",
      stats: {
        attack_bonus: 5,
        edv: 4,
        spell_dc: 27,
        ac: 24,
        touch_ac: 14,
        fort: 11,
        ref: 10,
        will: 13,
        hp: 84,
        initiative: 11,
      },
      missChancePct: 50,
    });

    expect(wizardEval.exemptMetrics).toEqual(["attack_bonus", "edv"]);
    expect(wizardEval.grades.attack_bonus).toBeUndefined();
    expect(wizardEval.grades.edv).toBeUndefined();
    expect(wizardEval.grades.spell_dc?.grade).toBe("GREEN");
    // DEFENSE_FLEX concealment credit: raw AC 24 + 7 (50% miss chance) = 31 -> GREEN!
    expect(wizardEval.grades.ac?.effectiveValue).toBe(31);
    expect(wizardEval.grades.ac?.grade).toBe("GREEN");
    expect(wizardEval.defenseBalanceScore).toBe(100);

    const fighterEval = evaluateCharacterBenchpressing({
      name: "Level 12 Greatsword Fighter",
      level: 12,
      role: "frontliner",
      stats: {
        attack_bonus: 23,
        edv: 85,
        spell_dc: 10,
        ac: 31,
        fort: 15,
        ref: 11,
        will: 12,
        hp: 130,
        initiative: 6,
      },
    });
    expect(fighterEval.exemptMetrics).toEqual(["spell_dc"]);
    expect(fighterEval.grades.spell_dc).toBeUndefined();
    expect(fighterEval.grades.attack_bonus?.grade).toBe("GREEN");
    expect(fighterEval.grades.edv?.grade).toBe("BLUE");
  });

  it("matches Synthetic Glass Fortress Fighter 12 exact audit score (1.9/100) and downgrades over-investing upgrades", () => {
    const advisor = new BenchpressingAdvisor();
    const glassFortress = advisor.evaluate({
      name: "Synthetic Glass Fortress Fighter 12",
      level: 12,
      role: "tank",
      stats: {
        attack_bonus: 22,
        edv: 58,
        ac: 38,
        touch_ac: 12,
        fort: 19,
        ref: 9,
        will: 6,
        hp: 135,
        initiative: 2,
      },
    });

    expect(glassFortress.overInvestedDefenses).toEqual(["ac", "fort"]);
    expect(glassFortress.weakDefenses).toEqual(["ref", "will", "touch_ac"]);
    expect(glassFortress.defenseBalanceScore).toBe(1.9);
    expect(glassFortress.defenseImbalanceWarnings).toHaveLength(3);

    const willWarn = glassFortress.defenseImbalanceWarnings.find((w) => w.abandonedDefense === "will");
    expect(willWarn?.severity).toBe("CRITICAL_DEFENSE_IMBALANCE");
    expect(willWarn?.failureProbability).toBe(0.7);
    expect(willWarn?.reason).toContain("70%");

    // Upgrading AC (+3 Amulet) while Will is RED MUST be downgraded to NOT RECOMMENDED (Defense Imbalance)!
    const badUpgrade = advisor.evaluateUpgrade(glassFortress, {
      id: "item:amulet_na_3",
      name: "Amulet of Natural Armor +3",
      improvesMetrics: ["ac"],
    });
    expect(badUpgrade.badge).toBe("NOT RECOMMENDED (Defense Imbalance)");

    // Taking Iron Will or Cloak of Resistance MUST be promoted to RECOMMENDED (Closes Defense Hole)!
    const goodUpgrade = evaluateBuilderUpgrade(glassFortress, {
      id: "feat:iron_will",
      name: "Iron Will",
      improvesMetrics: ["will"],
    });
    expect(goodUpgrade.badge).toBe("RECOMMENDED (Closes Defense Hole)");
  });

  it("supports touch-attack chassis grading and 3-regime attrition nova warnings", () => {
    const alchemistBomber = evaluateCharacterBenchpressing({
      name: "Fast Bombs Alchemist 12",
      level: 12,
      role: "ranged",
      isTouchAttacker: true,
      sustainablePeakRoundsPerDay: 3,
      stats: {
        attack_bonus: 15,
        edv: 95,
        ac: 28,
        fort: 14,
        ref: 17,
        will: 12,
        hp: 108,
        initiative: 9,
      },
    });

    // Against Monster Touch AC (CR 12: orange 3 / green 7 / blue 11), +15 is BLUE!
    expect(alchemistBomber.grades.attack_bonus?.grade).toBe("BLUE");
    expect(alchemistBomber.grades.attack_bonus?.note).toContain("Monster Touch AC");
    expect(alchemistBomber.attritionOverlay?.shortDayCovered).toBe(false);
    expect(alchemistBomber.attritionOverlay?.normalDayCovered).toBe(false);
    expect(alchemistBomber.attritionOverlay?.warning).toContain("FIFTEEN_MINUTE_NOVA");
  });
});
