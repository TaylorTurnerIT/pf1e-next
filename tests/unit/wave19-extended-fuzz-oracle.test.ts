import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import * as pf1eNextEngine from "../../module/engine/index";
import * as pf1eNextRules from "../../module/rules/index";
import * as pf1eNextCombat from "../../module/combat-next/index";
import { FOUNDRY_APP_DIR } from "../../tools/foundry-headless/boot.mjs";
import {
  EXTENDED_ORACLE_FAMILIES,
  ORACLE_FAMILIES,
  SUPPORTED_ORACLE_FAMILIES,
} from "../../tools/differential-fuzzer/protocol";
// @ts-expect-error ESM differential evaluator module has no .d.mts declaration
import { evaluateCasePureTs } from "../../tools/differential-fuzzer/evaluators.mjs";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const ORACLE_PATH = path.join(REPO_ROOT, "tools/foundry-harness/proof-oracle.json");
const TRAITS_PATH = path.join(REPO_ROOT, "packs/next-overrides/compiled_trait_rules.json");
const CLI_PATH = path.join(REPO_ROOT, "tools/differential-fuzzer/cli.mjs");
const TRACK_B_DIR = "/Users/taylor/.t3/scratch/2026-12-05-i-ve-got-two-zip-87f2a769";
const PYTHON_BIN = path.join(TRACK_B_DIR, ".venv/bin/python");
const HAS_LOCAL_FOUNDRY = fs.existsSync(FOUNDRY_APP_DIR);
const HAS_TRACK_B =
  fs.existsSync(PYTHON_BIN) && fs.existsSync(path.join(TRACK_B_DIR, "pf1_sys/differential_fuzz_oracle.py"));

const PURE_TS_NS = {
  engine: pf1eNextEngine,
  rules: pf1eNextRules,
  combat: pf1eNextCombat,
};

describe("Wave 19A: Golden Proof Oracle Sync & Secret Keeper Trait Split", () => {
  it("contains synced Wave 18 proof-oracle.json with 10 builds, 15 traps, 135 Z3 traps, 14 EitR checks, and 305 Lean witnesses", () => {
    const oracle = JSON.parse(fs.readFileSync(ORACLE_PATH, "utf8")) as {
      original_book_verified: boolean;
      build_count: number;
      negative_trap_count: number;
      builds: Array<{
        build_id: string;
        expected: { total_saves: { fort: number; ref: number; will: number } };
      }>;
      negative_traps: Array<{ trap_id: string }>;
      formal_prover_self_test: {
        legal_total: number;
        legal_passed_z3_and_lean: number;
        traps_total: number;
        traps_caught_with_exact_axiom: number;
        eitr_2021_checks: { total: number; passed: number };
        original_book_verified: boolean;
      };
      lean_theorem_witnesses: {
        theorem_count: number;
        sorry_count: number;
        original_book_verified: boolean;
      };
    };

    expect(oracle.original_book_verified).toBe(false);
    expect(oracle.build_count).toBe(10);
    expect(oracle.builds).toHaveLength(10);
    expect(oracle.negative_trap_count).toBe(15);
    expect(oracle.negative_traps).toHaveLength(15);

    expect(oracle.formal_prover_self_test.original_book_verified).toBe(false);
    expect(oracle.formal_prover_self_test.legal_total).toBe(20);
    expect(oracle.formal_prover_self_test.legal_passed_z3_and_lean).toBe(20);
    expect(oracle.formal_prover_self_test.traps_total).toBe(135);
    expect(oracle.formal_prover_self_test.traps_caught_with_exact_axiom).toBe(135);
    expect(oracle.formal_prover_self_test.eitr_2021_checks.total).toBe(14);
    expect(oracle.formal_prover_self_test.eitr_2021_checks.passed).toBe(14);

    expect(oracle.lean_theorem_witnesses.original_book_verified).toBe(false);
    expect(oracle.lean_theorem_witnesses.theorem_count).toBeGreaterThanOrEqual(319);
    expect(oracle.lean_theorem_witnesses.sorry_count).toBe(0);

    // Confirm all 3 fixed Iron Will Alchemists include +2 Will (9 total instead of 7)
    const ironWillAlchemists = [
      "alchemist12_valet_craft_potion_champion",
      "alchemist12_valet_craft_potion_eitr",
      "alchemist12_vivisectionist_potion_master",
    ];
    for (const bid of ironWillAlchemists) {
      const entry = oracle.builds.find((b) => b.build_id === bid);
      expect(entry, `Missing build ${bid}`).toBeDefined();
      expect(entry!.expected.total_saves.will).toBe(9);
    }
  });

  it("compiles both Secret-Keeper (social) and Secret Keeper (faith) cleanly without traitId collision", () => {
    const compiled = JSON.parse(fs.readFileSync(TRAITS_PATH, "utf8")) as {
      original_book_verified: boolean;
      traits: Array<{
        traitId: string;
        name: string;
        category: string;
        rules: Array<{ selector?: string; value?: number; bonusType?: string }>;
      }>;
    };

    expect(compiled.original_book_verified).toBe(false);
    const social = compiled.traits.find((t) => t.traitId === "trait:secret_keeper");
    const faith = compiled.traits.find((t) => t.traitId === "trait:secret_keeper_faith");

    expect(social).toBeDefined();
    expect(social!.name).toBe("Secret-Keeper");
    expect(social!.category).toBe("social");
    expect(social!.rules.some((r) => r.selector === "skill:bluff" && r.value === 1 && r.bonusType === "trait")).toBe(true);

    expect(faith).toBeDefined();
    expect(faith!.name).toBe("Secret Keeper");
    expect(faith!.category).toBe("faith");
  });
});

describe("Wave 19A: Extended Differential Fuzzer Protocol & Pure-TS Evaluators", () => {
  it("preserves backward-compatible ORACLE_FAMILIES while exposing EXTENDED_ORACLE_FAMILIES", () => {
    expect(ORACLE_FAMILIES).toEqual([
      "legality",
      "derived_sheet",
      "combat_spell",
      "stateful_mutation",
    ]);
    expect(EXTENDED_ORACLE_FAMILIES).toEqual([
      "concentration_psychic",
      "crit_and_immune",
      "polymorph_size_ladder",
      "kineticist_burn_overflow",
    ]);
    expect(SUPPORTED_ORACLE_FAMILIES).toHaveLength(17);
  });

  it("distinguishes targetInvisible from targetHidden under See Invisibility in miss_chance_mirror_image", () => {
    // Invisible (not hidden) + See Invisibility -> attacker sees target, Mirror Image stays active!
    const invisSeen = evaluateCasePureTs(
      {
        schemaVersion: "1.0.0",
        seed: 1,
        caseId: "mi_invis_seen",
        family: "combat_spell",
        subfamily: "miss_chance_mirror_image",
        profiles: ["spells_metamagic", "illusions_senses"],
        original_book_verified: false,
        input: {
          kind: "miss_chance_mirror_image",
          concealmentSources: [],
          mirrorImages: 4,
          attackRollTotal: 20,
          targetAc: 18,
          attackerTrueSeeing: false,
          attackerBlindsight: false,
          targetHidden: false,
          targetInvisible: true,
          attackerSeeInvisibility: true,
        },
        expected: {
          kind: "miss_chance_mirror_image",
          effectiveMissChancePct: 0,
          activeMirrorImages: 4,
          probHitRealTarget: 0.2,
          probHitMirrorImage: 0.8,
          nearMissPopsImage: false,
          original_book_verified: false,
        },
      },
      PURE_TS_NS,
    );
    expect(invisSeen.status).toBe("MATCH");

    // Mundane Stealth (targetHidden) + See Invisibility -> See Invisibility does NOT pierce Stealth; Mirror Image bypassed!
    const stealthHidden = evaluateCasePureTs(
      {
        schemaVersion: "1.0.0",
        seed: 1,
        caseId: "mi_stealth_hidden",
        family: "combat_spell",
        subfamily: "miss_chance_mirror_image",
        profiles: ["spells_metamagic", "illusions_senses"],
        original_book_verified: false,
        input: {
          kind: "miss_chance_mirror_image",
          concealmentSources: [],
          mirrorImages: 4,
          attackRollTotal: 15,
          targetAc: 18,
          attackerTrueSeeing: false,
          attackerBlindsight: false,
          targetHidden: true,
          targetInvisible: false,
          attackerSeeInvisibility: true,
        },
        expected: {
          kind: "miss_chance_mirror_image",
          effectiveMissChancePct: 0,
          activeMirrorImages: 0,
          probHitRealTarget: 1,
          probHitMirrorImage: 0,
          nearMissPopsImage: false,
          original_book_verified: false,
        },
      },
      PURE_TS_NS,
    );
    expect(stealthHidden.status).toBe("MATCH");
  });

  it("evaluates concentration_psychic (Logical vs Intuitive Spell + Thought +10 DC + Emotion blocking)", () => {
    // Logical Spell waives emotion component (casts while shaken), but Thought +10 still applies when uncentered
    const res = evaluateCasePureTs(
      {
        schemaVersion: "1.0.0",
        seed: 1,
        caseId: "conc_psy_1",
        family: "concentration_psychic",
        subfamily: "psychic_injury",
        profiles: ["spells_metamagic"],
        original_book_verified: false,
        input: {
          tradition: "psychic",
          trigger: "injury",
          spellLevel: 3,
          casterLevel: 10,
          castingStatMod: 5,
          extraConcentrationBonus: 2,
          damageTaken: 12,
          grapplerCmb: 0,
          distractingSpellSaveDc: 0,
          hasThoughtComponent: true,
          hasEmotionComponent: true,
          centered: false,
          hasLogicalSpell: true,
          hasIntuitiveSpell: false,
          hasEmotionImmunity: false,
          inSilence: true,
          armorAsfPct: 25,
          activeConditions: ["shaken"],
          d20Roll: 18,
        },
        expected: {
          canCast: true,
          blockedReason: null,
          ignoresAsf: true,
          ignoresSilence: true,
          effectiveAsfPct: 0,
          baseConcentrationDc: 25,
          thoughtDcPenalty: 10,
          concentrationCheckNeeded: true,
          concentrationDc: 35,
          concentrationBonus: 17,
          concentrationPassed: true,
          concentrationPassProb: 0.15,
          overallCastSuccessProb: 0.15,
          original_book_verified: false,
        },
      },
      PURE_TS_NS,
    );
    expect(res.status).toBe("MATCH");
  });

  it("evaluates crit_and_immune (Vital Strike dice-only non-multiplying + Ghost Touch vs Incorporeal)", () => {
    const res = evaluateCasePureTs(
      {
        schemaVersion: "1.0.0",
        seed: 1,
        caseId: "crit_1",
        family: "crit_and_immune",
        subfamily: "incorporeal_gt",
        profiles: ["combat_dr_er", "swarms_regen"],
        original_book_verified: false,
        input: {
          targetKind: "incorporeal_gt",
          targetType: "humanoid",
          targetIsSwarm: false,
          targetIsIncorporeal: true,
          weaponMaterials: ["ghost_touch", "magic"],
          attackBonus: 15,
          targetAc: 22,
          critRangeMin: 19,
          critMult: 3,
          hasCriticalFocus: true,
          confirmMiscBonus: 2,
          attackD20: 19,
          confirmD20: 10,
          weaponDiceRoll: 8,
          staticBonus: 6,
          bonusDiceDamage: 5,
          precisionDamage: 14,
          vitalStrikeMult: 2,
        },
        expected: {
          hits: true,
          isNat1AutoMiss: false,
          isNat20AutoHit: false,
          threatensCrit: true,
          targetCritImmune: false,
          confirmBonus: 21,
          confirmedCrit: true,
          vitalStrikeExtraDamage: 8,
          nonPrecisionDamage: 55, // (8 + 6) * 3 + 5 + 8
          precisionDamage: 14,
          totalDamage: 69,
          original_book_verified: false,
        },
      },
      PURE_TS_NS,
    );
    expect(res.status).toBe("MATCH");
  });

  it("evaluates polymorph_size_ladder (Cave Druid Ooze 0 NA, Enlarge suppression, Strong Jaw, Size FAQ)", () => {
    const res = evaluateCasePureTs(
      {
        schemaVersion: "1.0.0",
        seed: 1,
        caseId: "poly_1",
        family: "polymorph_size_ladder",
        subfamily: "cave_druid_ooze_carnivorous_crystal",
        profiles: ["core_stats", "combat_dr_er"],
        original_book_verified: false,
        input: {
          baseDie: "7d8",
          baseSize: "Medium",
          formId: "cave_druid_ooze_carnivorous_crystal",
          polymorphActive: true,
          formTargetSize: "Medium",
          formNaturalArmor: 0,
          enlargePersonActive: true,
          strongJawActive: true,
          leadBladesActive: false,
          racialNaturalArmor: 2,
          amuletNaturalArmorEnhancement: 4,
          armorBonus: 6,
          shieldBonus: 2,
          ringDeflection: 3,
        },
        expected: {
          enlargePersonSuppressedByPolymorph: true,
          actualSizeSteps: 0,
          effectiveSizeSteps: 2,
          totalSizeSteps: 2,
          effectiveSize: "Medium",
          scaledDieFromBase: "16d8",
          strongJawOnlyDie: "16d8",
          prePolymorphAdjustment: { str: 0, dex: 0, con: 0 },
          isCaveDruidOozeZeroNa: true,
          baseNaturalArmorNonStacking: 0,
          activeNaturalArmor: 4,
          activeArmorBonus: 0,
          activeShieldBonus: 0,
          effectiveAc: 17,
          touchAc: 13,
          original_book_verified: false,
        },
      },
      PURE_TS_NS,
    );
    expect(res.status).toBe("MATCH");
  });

  it("evaluates kineticist_burn_overflow (Internal Buffer <= 1, immuneNonlethal, Elemental Overflow)", () => {
    const res = evaluateCasePureTs(
      {
        schemaVersion: "1.0.0",
        seed: 1,
        caseId: "kin_1",
        family: "kineticist_burn_overflow",
        subfamily: "overflow_l16",
        profiles: ["spells_metamagic", "stateful_mutations"],
        original_book_verified: false,
        input: {
          kineticistLevel: 16,
          characterLevel: 16,
          conMod: 6,
          dexMod: 5,
          currentBurn: 6,
          isComposite: true,
          blastKind: "physical",
          rawInfusionBurn: 4,
          rawMetakinesisBurn: 1,
          gatherMode: "move",
          freeHands: 2,
          usedMoveActionThisTurn: false,
          internalBufferSpent: 1,
          immuneNonlethal: false,
        },
        expected: {
          canUseBlast: true,
          blockedReason: null,
          maxBurnPerRound: 5,
          dailyBurnCap: 9,
          infusionSpecialization: 4,
          internalBufferCap: 3,
          gatherPowerReduction: 2,
          netBurn: 0,
          totalBurnAfter: 6,
          unhealableNonlethalDamage: 96,
          overflowAttackBonus: 5,
          overflowDamageBonus: 10,
          overflowStatBonusesBefore: [4, 2, 2],
          overflowStatBonusesAfter: [4, 2, 2],
          overflowFortificationChancePct: 30,
          original_book_verified: false,
        },
      },
      PURE_TS_NS,
    );
    expect(res.status).toBe("MATCH");
  });
});

describe.skipIf(!HAS_LOCAL_FOUNDRY || !HAS_TRACK_B)("Wave 19A: Live --include-extended 8-family smoke test", () => {
  it("streams all 8 families (4 core + 4 extended) with zero divergences, gaps, or worker errors", async () => {
    const tmpOut = path.join(REPO_ROOT, "out/.tmp_wave19a_extended_smoke.json");
    try {
      await execFileAsync(
        process.execPath,
        [
          CLI_PATH,
          "--seed",
          "20261919",
          "--count",
          "32",
          "--workers",
          "2",
          "--include-extended",
          "--foundry-sample-rate",
          "0",
          "--out",
          tmpOut,
          "--quiet",
        ],
        { cwd: REPO_ROOT, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
      );

      const report = JSON.parse(fs.readFileSync(tmpOut, "utf8")) as {
        original_book_verified: boolean;
        config: { includeExtended: boolean; families: string[] };
        summary: {
          totalCases: number;
          uniqueRealDivergenceCount: number;
          uniqueUnimplementedGapCount: number;
          uniqueHydrationGapCount: number;
          workerErrorCount: number;
        };
        byFamily: Record<string, { total: number; match: number }>;
      };

      expect(report.original_book_verified).toBe(false);
      expect(report.config.includeExtended).toBe(true);
      expect(report.config.families).toHaveLength(8);
      expect(report.summary.totalCases).toBe(32);
      expect(report.summary.uniqueRealDivergenceCount).toBe(0);
      expect(report.summary.uniqueUnimplementedGapCount).toBe(0);
      expect(report.summary.uniqueHydrationGapCount).toBe(0);
      expect(report.summary.workerErrorCount).toBe(0);
      expect(Object.keys(report.byFamily)).toHaveLength(8);
      for (const fam of [...ORACLE_FAMILIES, ...EXTENDED_ORACLE_FAMILIES]) {
        expect(report.byFamily[fam]?.total).toBeGreaterThanOrEqual(4);
        expect(report.byFamily[fam]?.match).toBe(report.byFamily[fam]?.total);
      }
    }
    finally {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    }
  }, 120_000);
});
