import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import * as pf1eNextEngine from "../../module/engine/index";
import * as pf1eNextRules from "../../module/rules/index";
import * as pf1eNextCombat from "../../module/combat-next/index";
import * as pf1eNextUx from "../../module/ux-next/index";
import * as pf1eNextHpAdjustment from "../../module/combat-next/hp-adjustment";
import * as pf1eNextHpStateMachine from "../../module/combat-next/hp-state-machine";
import * as pf1eNextClassActions from "../../module/combat-next/class-actions-engine";
import {
  buildMovementResolutionPayloads,
  cloneMutableMovementAooFlagPayload,
} from "../../module/ux-next/chat/movement-aoo-card";
import { FOUNDRY_APP_DIR } from "../../tools/foundry-headless/boot.mjs";
import {
  EXTENDED_ORACLE_FAMILIES,
  ORACLE_FAMILIES,
  OVERLAP_ORACLE_FAMILIES,
  SUPPORTED_ORACLE_FAMILIES,
  isOverlapAbpAttunementRecord,
  isOverlapAll54ClassSignaturesRecord,
  isOverlapConditionsAurasIllusionsRecord,
  isOverlapFullAttackPrecisionDrRecord,
  isOverlapHpRegenBurnDeathRecord,
  isOverlapLockoutActionEconomyRecord,
  isOverlapMulticlassCompanionsRecord,
  isOverlapPolymorphSizeMartialRecord,
  isOverlapStackingStatReplaceRecord,
  type OverlapAbpAttunementOracleRecord,
  type OverlapAll54ClassSignaturesOracleRecord,
  type OverlapConditionsAurasIllusionsOracleRecord,
  type OverlapFullAttackPrecisionDrOracleRecord,
  type OverlapHpRegenBurnDeathOracleRecord,
  type OverlapLockoutActionEconomyOracleRecord,
  type OverlapMulticlassCompanionsOracleRecord,
  type OverlapPolymorphSizeMartialOracleRecord,
  type OverlapStackingStatReplaceOracleRecord,
} from "../../tools/differential-fuzzer/protocol";
// @ts-expect-error ESM differential evaluator module has no .d.mts declaration
import { evaluateCasePureTs } from "../../tools/differential-fuzzer/evaluators.mjs";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const CLI_PATH = path.join(REPO_ROOT, "tools/differential-fuzzer/cli.mjs");
const TRACK_B_DIR = "/Users/taylor/.t3/scratch/2026-12-05-i-ve-got-two-zip-87f2a769";
const PYTHON_BIN = path.join(TRACK_B_DIR, ".venv/bin/python");
const ORACLE_SCRIPT = path.join(TRACK_B_DIR, "pf1_sys/differential_fuzz_oracle.py");
const HAS_LOCAL_FOUNDRY = fs.existsSync(FOUNDRY_APP_DIR);
const HAS_TRACK_B = fs.existsSync(PYTHON_BIN) && fs.existsSync(ORACLE_SCRIPT);
const TRACK_B_SUPPORTS_OVERLAP =
  HAS_TRACK_B
  && fs.readFileSync(ORACLE_SCRIPT, "utf8").includes("--overlap")
  && fs.readFileSync(ORACLE_SCRIPT, "utf8").includes("overlap_abp_attunement");

const PURE_TS_NS = {
  engine: pf1eNextEngine,
  rules: pf1eNextRules,
  combat: pf1eNextCombat,
  ux: pf1eNextUx,
  hpAdjustment: pf1eNextHpAdjustment,
  hpStateMachine: pf1eNextHpStateMachine,
  classActions: pf1eNextClassActions,
};

function baseRecord<F extends (typeof OVERLAP_ORACLE_FAMILIES)[number]>(family: F, caseId: string, subfamily: string) {
  return {
    schemaVersion: "1.0.0" as const,
    seed: 20261225,
    caseId,
    family,
    subfamily,
    profiles: ["core_stats"] as const,
    original_book_verified: false as const,
  };
}

describe("Wave C: Overlap Oracle Protocol & Backward Compatibility", () => {
  it("preserves ORACLE_FAMILIES (4) and EXTENDED_ORACLE_FAMILIES (4) while exporting 9 OVERLAP_ORACLE_FAMILIES (17 total)", () => {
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
    expect(OVERLAP_ORACLE_FAMILIES).toEqual([
      "overlap_stacking_stat_replace",
      "overlap_polymorph_size_martial",
      "overlap_lockout_action_economy",
      "overlap_full_attack_precision_dr",
      "overlap_hp_regen_burn_death",
      "overlap_conditions_auras_illusions",
      "overlap_multiclass_companions",
      "overlap_all54_class_signatures",
      "overlap_abp_attunement",
    ]);
    expect(SUPPORTED_ORACLE_FAMILIES).toHaveLength(17);
  });
});

describe("Wave C: Real pf1e-next Pure-TS Evaluators for All 9 Overlap Families", () => {
  it("1) overlap_stacking_stat_replace: Drain-before-Penalty, Paralyzed Str/Dex=0 (-5), maxDex, Dex-denied, FAQ June 2013", () => {
    const paralyzedRec: OverlapStackingStatReplaceOracleRecord = {
      ...baseRecord("overlap_stacking_stat_replace", "ov_stack_1", "paralyzed_drain_pen"),
      input: {
        baseAbilities: { str: 16, dex: 18, con: 12, int: 10, wis: 14, cha: 16 },
        drain: { con: 4 },
        penalty: { con: 10 }, // 12 - 4 = 8; penalty floors at 1 (non-paralyzed)
        paralyzed: true,
        baseBab: 8,
        size: "Medium",
        armorBonus: 6,
        armorMaxDex: 2,
        shieldBonus: 2,
        dexDenied: false,
        modifiers: [
          { target: "ac", value: 2, bonusType: "deflection", source: "ring_prot" },
          { target: "ac", value: 1, bonusType: "dodge", source: "dodge_feat" },
          { target: "ac", value: 3, bonusType: "untyped", source: "scaled_fist", abilitySource: "cha" },
          { target: "ac", value: 3, bonusType: "untyped", source: "oracle_sidestep", abilitySource: "cha" }, // duplicate abilitySource blocked
          { target: "ac", value: -2, bonusType: "penalty", source: "charge_pen" },
          { target: "ac", value: -1, bonusType: "penalty", source: "sickened_pen" },
        ],
      },
      expected: {
        effectiveAbilities: { str: 0, dex: 0, con: 1, int: 10, wis: 14, cha: 16 },
        abilityMods: { str: -5, dex: -5, con: -5, int: 0, wis: 2, cha: 3 },
        effectiveDexToAc: -5,
        // AC = 10 + (-5 dex) + 6 armor + 2 shield + 2 defl + 0 dodge (paralyzed denies dodge) + 3 cha + (-3 pen) = 15
        ac: 15,
        // Touch = 10 + (-5) + 2 defl + 3 cha - 3 pen = 7
        touchAc: 7,
        // FF = 15
        flatFootedAc: 15,
        // CMD = 10 + 8 bab + (-5 str) + (-5 dex) + 2 defl + 3 cha - 3 pen = 10
        cmd: 10,
        flatFootedCmd: 10,
        original_book_verified: false,
      },
    };
    expect(isOverlapStackingStatReplaceRecord(paralyzedRec)).toBe(true);
    const res1 = evaluateCasePureTs(paralyzedRec, PURE_TS_NS);
    expect(res1.status, JSON.stringify(res1.mismatches)).toBe("MATCH");

    const dexCapRec: OverlapStackingStatReplaceOracleRecord = {
      ...baseRecord("overlap_stacking_stat_replace", "ov_stack_2", "max_dex_and_ff_cmd"),
      input: {
        baseAbilities: { str: 14, dex: 20, con: 14, int: 10, wis: 12, cha: 10 },
        drain: {},
        penalty: {},
        paralyzed: false,
        baseBab: 6,
        size: "Large",
        armorBonus: 8,
        armorMaxDex: 2,
        shieldBonus: 0,
        dexDenied: false,
        modifiers: [
          { target: "ac", value: 2, bonusType: "deflection", source: "ring" },
          { target: "ac", value: 2, bonusType: "dodge", source: "haste_dodge" },
        ],
      },
      expected: {
        effectiveAbilities: { str: 14, dex: 20, con: 14, int: 10, wis: 12, cha: 10 },
        abilityMods: { str: 2, dex: 5, con: 2, int: 0, wis: 1, cha: 0 },
        effectiveDexToAc: 2, // capped by armorMaxDex=2
        // AC = 10 - 1 size + 2 dex + 8 armor + 2 defl + 2 dodge = 23
        ac: 23,
        // Touch = 10 - 1 + 2 + 2 + 2 = 15
        touchAc: 15,
        // FF = 10 - 1 + 0 + 8 + 2 + 0 = 19
        flatFootedAc: 19,
        // CMD = 10 + 6 + 1 size + 2 str + 5 dex + 2 defl + 2 dodge = 28
        cmd: 28,
        // FF-CMD = 10 + 6 + 1 + 2 str + 0 dex + 2 defl + 0 dodge = 21
        flatFootedCmd: 21,
        original_book_verified: false,
      },
    };
    const res2 = evaluateCasePureTs(dexCapRec, PURE_TS_NS);
    expect(res2.status, JSON.stringify(res2.mismatches)).toBe("MATCH");
  });

  it("2) overlap_polymorph_size_martial: Wild armor on Beast Shape II, 0 form NA replacing base NA, Enlarge suppression, Strong Jaw & Lead Blades", () => {
    const wildRec: OverlapPolymorphSizeMartialOracleRecord = {
      ...baseRecord("overlap_polymorph_size_martial", "ov_poly_1", "beast_shape_wild_strong_jaw"),
      input: {
        baseSize: "Medium",
        targetSize: "Large",
        spell: "beast_shape_2",
        baseNaturalArmor: 3,
        formNaturalArmor: 0,
        armorBonus: 8,
        armorHasWild: true,
        armorMaxDex: 1,
        weaponBaseDice: "1d8",
        weaponBaseSize: "Medium",
        enlargeActive: true,
        leadBladesActive: false,
        strongJawActive: true,
        isNaturalWeapon: true,
      },
      expected: {
        effectiveArmorBonus: 8,
        effectiveMaxDex: null,
        effectiveNaturalArmor: 0,
        effectiveSize: "Large",
        effectiveWeaponDice: "4d6", // Medium 1d8 + 1 actual (Large -> 2d6) + 2 effective (Strong Jaw -> 4d6)
        sizeChangesCount: 2,
        original_book_verified: false,
      },
    };
    expect(isOverlapPolymorphSizeMartialRecord(wildRec)).toBe(true);
    const res1 = evaluateCasePureTs(wildRec, PURE_TS_NS);
    expect(res1.status, JSON.stringify(res1.mismatches)).toBe("MATCH");

    const dragonRec: OverlapPolymorphSizeMartialOracleRecord = {
      ...baseRecord("overlap_polymorph_size_martial", "ov_poly_2", "dragon_form_wild_melded"),
      input: {
        baseSize: "Medium",
        targetSize: "Medium",
        spell: "dragon_form_1",
        baseNaturalArmor: 5,
        formNaturalArmor: 4,
        armorBonus: 9,
        armorHasWild: true, // Wild does NOT work on non-Wild-Shape polymorph spells
        armorMaxDex: 2,
        weaponBaseDice: "1d8",
        weaponBaseSize: "Medium",
        enlargeActive: true, // suppressed by polymorph
        leadBladesActive: true,
        strongJawActive: false,
        isNaturalWeapon: false,
      },
      expected: {
        effectiveArmorBonus: 0,
        effectiveMaxDex: null,
        effectiveNaturalArmor: 4,
        effectiveSize: "Medium",
        effectiveWeaponDice: "2d6", // Lead Blades +1 effective step on manufactured 1d8 -> 2d6
        sizeChangesCount: 1,
        original_book_verified: false,
      },
    };
    const res2 = evaluateCasePureTs(dragonRec, PURE_TS_NS);
    expect(res2.status, JSON.stringify(res2.mismatches)).toBe("MATCH");
  });

  it("3) overlap_lockout_action_economy: Brawler L2 shield flurry, Monk shield block, Heighten non-reduction, Spell Perfection 9th cap, spontaneous Quicken", () => {
    const brawlerRec: OverlapLockoutActionEconomyOracleRecord = {
      ...baseRecord("overlap_lockout_action_economy", "ov_lock_1", "brawler_shield_flurry_and_sp_cap"),
      input: {
        classLevels: { brawler: 8 },
        bab: 8,
        flurryActive: true,
        feralCombatTraining: false,
        usingNaturalWeapon: false,
        twfOffhandRequested: true,
        secondaryNaturalsRequested: true,
        wearingShield: true,
        hasteActive: true,
        inRage: false,
        inAntimagicField: false,
        isPolymorphed: false,
        hasNaturalSpell: false,
        spellLevel: 6,
        isSpontaneous: true,
        metamagicAdjustments: [2],
        reducerTotal: 1,
        isHeighten: false,
        heightenTargetLevel: null,
        spellPerfectionActive: true,
        spellPerfectionFreeAdj: 4, // 6 + 4 + 2 - 1 = 11 > 9 -> blocked!
        quickenApplied: true,
        swiftActionAlreadyUsed: false,
      },
      expected: {
        flurryLegal: true,
        flurryUsesCount: 5, // 2 BAB iteratives + 2 Brawler L8 flurry extras + 1 Haste = 5
        twfAllowed: false,
        secondaryNaturalsAllowed: false,
        canCastSpell: true,
        effectiveSpellLevel: 7,
        spellLegalUnder9thCap: false,
        castAction: "blocked",
        original_book_verified: false,
      },
    };
    expect(isOverlapLockoutActionEconomyRecord(brawlerRec)).toBe(true);
    const res1 = evaluateCasePureTs(brawlerRec, PURE_TS_NS);
    expect(res1.status, JSON.stringify(res1.mismatches)).toBe("MATCH");

    const monkHeightenRec: OverlapLockoutActionEconomyOracleRecord = {
      ...baseRecord("overlap_lockout_action_economy", "ov_lock_2", "uc_monk_shield_block_and_heighten"),
      input: {
        classLevels: { unchained_monk: 11 },
        bab: 11,
        flurryActive: true,
        feralCombatTraining: true,
        usingNaturalWeapon: true,
        twfOffhandRequested: true,
        secondaryNaturalsRequested: true,
        wearingShield: true, // blocks Monk flurry!
        hasteActive: false,
        inRage: false,
        inAntimagicField: false,
        isPolymorphed: true,
        hasNaturalSpell: true,
        spellLevel: 3,
        isSpontaneous: true,
        metamagicAdjustments: [],
        reducerTotal: 2, // Heighten cannot be reduced!
        isHeighten: true,
        heightenTargetLevel: 6,
        spellPerfectionActive: false,
        spellPerfectionFreeAdj: 0,
        quickenApplied: false,
        swiftActionAlreadyUsed: false,
      },
      expected: {
        flurryLegal: false,
        flurryUsesCount: 0,
        twfAllowed: true,
        secondaryNaturalsAllowed: true,
        canCastSpell: true,
        effectiveSpellLevel: 6,
        spellLegalUnder9thCap: true,
        castAction: "full-round",
        original_book_verified: false,
      },
    };
    const res2 = evaluateCasePureTs(monkHeightenRec, PURE_TS_NS);
    expect(res2.status, JSON.stringify(res2.mismatches)).toBe("MATCH");
  });

  it("4) overlap_full_attack_precision_dr: +5 cap + Bane +7, PA 2H, Spirited Charge vs crit-immune, Vulnerability-before-ER, compound DR AND, Hardness < 20", () => {
    const rec: OverlapFullAttackPrecisionDrOracleRecord = {
      ...baseRecord("overlap_full_attack_precision_dr", "ov_combat_1", "bane_vuln_before_er_dr_and"),
      input: {
        attackBonus: 18,
        bab: 12,
        powerAttackActive: true,
        weaponTwoHanded: true,
        weaponOffHand: false,
        weaponBaseEnh: 4,
        baneMatching: true,
        arcaneOrSacredEnhAdd: 3, // min(5, 4+3)=5 + 2 bane = 7
        formulaIncludesEnh: false,
        isCharging: true,
        spiritedCharge: true,
        isVitalStrike: true, // blocked on charge!
        isFullAttack: false,
        rayCount: 3,
        sneakAttackDice: 5,
        targetImmuneCritical: true, // does NOT block Spirited Charge!
        targetImmunePrecision: false,
        targetVulnerabilityFire: true,
        targetFireResistance: 10,
        rawFireDamage: 20, // floor(20 * 1.5) = 30, then -10 ER = 20!
        rawWeaponDamage: 30,
        weaponMaterials: ["adamantine"],
        targetDrValue: 10,
        targetDrBypass: "cold_iron and good",
        targetDrOperator: "and", // +7 effective enh bypasses both coldIron (+3) AND good (+5)!
        targetHardness: 15, // < 20 bypassed by actual adamantine!
      },
      expected: {
        effectiveEnhancement: 7,
        weaponEnhBypassTier: 5,
        powerAttackAttackPenalty: -4,
        powerAttackDamageBonus: 12,
        effectiveCritMultiplier: 2,
        precisionAppliedOnHit: true,
        maxPrecisionRays: 1,
        vitalStrikeApplied: false,
        fireDamageAfterVulnAndEr: 20,
        weaponDamageAfterDrOrHardness: 30,
        original_book_verified: false,
      },
    };
    expect(isOverlapFullAttackPrecisionDrRecord(rec)).toBe(true);
    const res = evaluateCasePureTs(rec, PURE_TS_NS);
    expect(res.status, JSON.stringify(res.mismatches)).toBe("MATCH");
  });

  it("5) overlap_hp_regen_burn_death: Priority temp drain + Synthesist banish + Kineticist Burn floor + Ex bleed persistence + Hard to Kill", () => {
    const rec: OverlapHpRegenBurnDeathOracleRecord = {
      ...baseRecord("overlap_hp_regen_burn_death", "ov_hp_1", "temp_priority_burn_floor_bleed"),
      input: {
        maxHp: 60,
        currentHp: 30,
        conScore: 14,
        nonlethal: 25,
        characterLevel: 8,
        burnPoints: 2, // floor = 16
        tempPools: [
          { source: "unchained_rage", amount: 16, priority: "rage_first" },
          { source: "synthesist_eidolon", amount: 10, priority: "eidolon" },
          { source: "false_life", amount: 12, priority: "standard" },
          { source: "false_life", amount: 8, priority: "standard" }, // same source -> max(12, 8) = 12
        ],
        incomingDamage: 30, // drains 16 rage -> 10 eidolon (banished!) -> 4 standard (8 left)
        incomingHealing: 20, // HP 30->50, nonlethal 25->max(16, 5)=16 (burn floor enforced!)
        healingIsMundaneEx: true, // Ex regen/fast healing does NOT clear bleed!
        hasBleed: true,
        hasHardToKill: true,
        hasDiehard: false,
        hasFerocity: false,
        hasOrcFerocity: false,
        orcFerocityUsedToday: false,
      },
      expected: {
        deathThreshold: -28,
        tempHpAfterDamage: 8,
        synthesistBanished: true,
        hpAfterCycle: 50,
        nonlethalAfterCycle: 16,
        bleedCleared: false,
        condition: "conscious",
        burnFloorEnforced: true,
        original_book_verified: false,
      },
    };
    expect(isOverlapHpRegenBurnDeathRecord(rec)).toBe(true);
    const res = evaluateCasePureTs(rec, PURE_TS_NS);
    expect(res.status, JSON.stringify(res.mismatches)).toBe("MATCH");
  });

  it("6) overlap_conditions_auras_illusions: Aura of Cowardice vs Undead, Psychic Inception, Dirge CRB p.36 order, True Seeing vs Darkness/Fog, Lifesense LoE, Mirror Image & Blink", () => {
    const dirgeFirstRec: OverlapConditionsAurasIllusionsOracleRecord = {
      ...baseRecord("overlap_conditions_auras_illusions", "ov_cond_1", "dirge_first_true_seeing_blink"),
      input: {
        targetCreatureType: "humanoid",
        hasAuraOfCowardice: false,
        hasPsychicInception: false,
        existingFearStage: 0,
        dirgeOfDoomActive: true,
        escalatingShakenApplied: true,
        orderDirgeFirst: true,
        attackerHasTrueSeeing: true,
        attackerHasSeeInvisibility: false,
        attackerHasLifesense: true,
        hasLineOfEffect: true,
        inDeeperDarkness: true,
        inFogCloud: false,
        defenderMirrorImages: 4,
        defenderBlinking: true,
      },
      expected: {
        targetImmuneToFear: false,
        targetImmuneToMindAffecting: false,
        finalFearStage: 2, // Dirge first (1) -> escalating shaken (2 = Frightened)
        trueSeeingPiercesDarkness: true,
        lifesenseDetectsTarget: true,
        mirrorImageApplies: false, // bypassed by True Seeing
        missChancePct: 20, // Blink 20% ethereal with True Seeing
        original_book_verified: false,
      },
    };
    expect(isOverlapConditionsAurasIllusionsRecord(dirgeFirstRec)).toBe(true);
    const res1 = evaluateCasePureTs(dirgeFirstRec, PURE_TS_NS);
    expect(res1.status, JSON.stringify(res1.mismatches)).toBe("MATCH");

    const reverseOrderUndeadRec: OverlapConditionsAurasIllusionsOracleRecord = {
      ...baseRecord("overlap_conditions_auras_illusions", "ov_cond_2", "undead_cowardice_pi_dirge_second"),
      input: {
        targetCreatureType: "undead",
        hasAuraOfCowardice: true,
        hasPsychicInception: true,
        existingFearStage: 0,
        dirgeOfDoomActive: true,
        escalatingShakenApplied: true,
        orderDirgeFirst: false, // escalating first (1) -> Dirge cannot escalate (stays 1)!
        attackerHasTrueSeeing: false,
        attackerHasSeeInvisibility: true,
        attackerHasLifesense: true,
        hasLineOfEffect: true,
        inDeeperDarkness: false,
        inFogCloud: true,
        defenderMirrorImages: 3,
        defenderBlinking: true,
      },
      expected: {
        targetImmuneToFear: false,
        targetImmuneToMindAffecting: false,
        finalFearStage: 1,
        trueSeeingPiercesDarkness: false,
        lifesenseDetectsTarget: false, // Lifesense never detects Undead
        mirrorImageApplies: false, // Fog Cloud obscures target
        missChancePct: 50, // max(50 fog, 20 blink w/ See Invisibility)
        original_book_verified: false,
      },
    };
    const res2 = evaluateCasePureTs(reverseOrderUndeadRec, PURE_TS_NS);
    expect(res2.status, JSON.stringify(res2.mismatches)).toBe("MATCH");
  });

  it("7) overlap_multiclass_companions: Animal Companion EDL + Boon, Familiar + Bonded Object, Unchained Eidolon +4/+8, Synthesist BAB, Sneak Attack stacking, Warpriest slot, Dragon Disciple CL", () => {
    const rec: OverlapMulticlassCompanionsOracleRecord = {
      ...baseRecord("overlap_multiclass_companions", "ov_multi_1", "edl_familiar_eidolon_warpriest_dd"),
      input: {
        classLevels: {
          druid: 3,
          ranger: 5, // +2
          fighter: 4,
          wizard: 3,
          witch: 2,
          rogue: 3, // 2d6
          slayer: 6, // +2d6
          assassin: 3, // +2d6
        },
        hasBoonCompanion: true,
        isSylvanSorcerer: false,
        isMasterSummoner: false,
        isSynthesist: true,
        eidolonSize: "Huge",
        isUnchainedSummoner: true, // PU p. 28: +8 Str for Huge (half of Chained +16)
        eidolonBab: 6,
        otherClassesBab: 4,
        hasFamiliar: true,
        hasWizardBondedObject: true, // illegal with familiar!
        warpriestBonusFeatLevel: 8,
        isWarpriestBonusSlot: true,
        fighterLevelReq: 8,
        prestigeName: "dragon_disciple",
        prestigeLevels: 6, // skips L1 & L5 -> +4 CL
        baseCasterLevel: 5,
      },
      expected: {
        animalCompanionEdl: 9, // 3 + 2 = 5, +4 Boon = 9 (<= totalLevel 26)
        familiarMasterLevel: 5, // 3 wizard + 2 witch
        familiarLegalWithBondedObject: false,
        eidolonLargeStrBonus: 8,
        synthesistEffectiveBab: 10,
        sneakAttackDice: 6, // 2 + 2 + 2
        warpriestMeetsFighterReq: true,
        prestigeAdvancedCl: 9, // 5 + 4
        original_book_verified: false,
      },
    };
    expect(isOverlapMulticlassCompanionsRecord(rec)).toBe(true);
    const res = evaluateCasePureTs(rec, PURE_TS_NS);
    expect(res.status, JSON.stringify(res.mismatches)).toBe("MATCH");
  });

  it("8) overlap_all54_class_signatures: evaluates ALL 54 PF1e classes + camelCase Unchained tags + Vigilante Avenger/Stalker with 100% MATCH", () => {
    const level = 10;
    const mod = 4;
    const cases: Array<{
      classTag: string;
      canonicalTag: string;
      bab: number;
      metricName: string;
      metricVal: number;
      sec: boolean;
      subtypeOption?: string | null;
      hexed?: boolean;
      opp?: boolean;
    }> = [
      // Core (11)
      { classTag: "barbarian", canonicalTag: "barbarian", bab: 10, metricName: "rage_str_bonus", metricVal: 4, sec: false },
      { classTag: "bard", canonicalTag: "bard", bab: 7, metricName: "inspire_courage_bonus", metricVal: 2, sec: false },
      { classTag: "cleric", canonicalTag: "cleric", bab: 7, metricName: "channel_dice", metricVal: 5, sec: true },
      { classTag: "druid", canonicalTag: "druid", bab: 7, metricName: "animal_companion_edl", metricVal: 10, sec: true },
      { classTag: "fighter", canonicalTag: "fighter", bab: 10, metricName: "weapon_training_bonus", metricVal: 2, sec: true },
      { classTag: "monk", canonicalTag: "monk", bab: 7, metricName: "ki_pool_max", metricVal: 9, sec: true },
      { classTag: "paladin", canonicalTag: "paladin", bab: 10, metricName: "smite_evil_damage", metricVal: 10, sec: true },
      { classTag: "ranger", canonicalTag: "ranger", bab: 10, metricName: "favored_enemy_bonus", metricVal: 6, sec: true },
      { classTag: "rogue", canonicalTag: "rogue", bab: 7, metricName: "sneak_attack_dice", metricVal: 5, sec: true },
      { classTag: "sorcerer", canonicalTag: "sorcerer", bab: 5, metricName: "bloodline_power_tier", metricVal: 3, sec: true },
      { classTag: "wizard", canonicalTag: "wizard", bab: 5, metricName: "opposition_slot_cost", metricVal: 2, sec: true, opp: true },
      // Base & Alt (11)
      { classTag: "alchemist", canonicalTag: "alchemist", bab: 7, metricName: "bomb_dice", metricVal: 5, sec: true },
      { classTag: "antipaladin", canonicalTag: "antipaladin", bab: 10, metricName: "smite_good_daily_uses", metricVal: 4, sec: true },
      { classTag: "cavalier", canonicalTag: "cavalier", bab: 10, metricName: "challenge_damage", metricVal: 10, sec: true },
      { classTag: "gunslinger", canonicalTag: "gunslinger", bab: 10, metricName: "grit_pool_max", metricVal: 4, sec: true },
      { classTag: "inquisitor", canonicalTag: "inquisitor", bab: 7, metricName: "max_simultaneous_judgments", metricVal: 2, sec: true },
      { classTag: "magus", canonicalTag: "magus", bab: 7, metricName: "arcane_pool_enh_budget", metricVal: 3, sec: true },
      { classTag: "ninja", canonicalTag: "ninja", bab: 7, metricName: "sneak_attack_dice", metricVal: 5, sec: true },
      { classTag: "oracle", canonicalTag: "oracle", bab: 7, metricName: "revelations_count", metricVal: 3, sec: true },
      { classTag: "samurai", canonicalTag: "samurai", bab: 10, metricName: "challenge_damage", metricVal: 10, sec: true },
      { classTag: "summoner", canonicalTag: "summoner", bab: 7, metricName: "eidolon_evolution_pool", metricVal: 14, sec: false },
      { classTag: "witch", canonicalTag: "witch", bab: 5, metricName: "hex_save_dc", metricVal: 19, sec: true, hexed: true },
      // Unchained (4 — testing camelCase legacy input normalization!)
      { classTag: "barbarianUnchained", canonicalTag: "unchained_barbarian", bab: 10, metricName: "unchained_rage_temp_hp", metricVal: 20, sec: true },
      { classTag: "monkUnchained", canonicalTag: "unchained_monk", bab: 10, metricName: "ki_pool_max", metricVal: 9, sec: true },
      { classTag: "rogueUnchained", canonicalTag: "unchained_rogue", bab: 7, metricName: "sneak_attack_dice", metricVal: 5, sec: true },
      { classTag: "summonerUnchained", canonicalTag: "unchained_summoner", bab: 7, metricName: "eidolon_evolution_pool", metricVal: 8, sec: true },
      // Hybrid (10)
      { classTag: "arcanist", canonicalTag: "arcanist", bab: 5, metricName: "arcane_reservoir_max", metricVal: 13, sec: true },
      { classTag: "bloodrager", canonicalTag: "bloodrager", bab: 10, metricName: "rage_str_bonus", metricVal: 4, sec: true },
      { classTag: "brawler", canonicalTag: "brawler", bab: 10, metricName: "martial_flexibility_uses", metricVal: 8, sec: true },
      { classTag: "hunter", canonicalTag: "hunter", bab: 7, metricName: "animal_companion_edl", metricVal: 10, sec: true },
      { classTag: "investigator", canonicalTag: "investigator", bab: 7, metricName: "inspiration_pool_max", metricVal: 9, sec: true },
      { classTag: "shaman", canonicalTag: "shaman", bab: 7, metricName: "hex_save_dc", metricVal: 19, sec: false, hexed: false },
      { classTag: "skald", canonicalTag: "skald", bab: 7, metricName: "inspired_rage_str_bonus", metricVal: 4, sec: true },
      { classTag: "slayer", canonicalTag: "slayer", bab: 10, metricName: "sneak_attack_dice", metricVal: 3, sec: false },
      { classTag: "swashbuckler", canonicalTag: "swashbuckler", bab: 10, metricName: "panache_pool_max", metricVal: 4, sec: true },
      { classTag: "warpriest", canonicalTag: "warpriest", bab: 7, metricName: "sacred_weapon_enh_budget", metricVal: 2, sec: true },
      // Occult & Wilderness (8 + both Vigilante specializations)
      { classTag: "kineticist", canonicalTag: "kineticist", bab: 7, metricName: "max_burn_per_round", metricVal: 3, sec: true },
      { classTag: "medium", canonicalTag: "medium", bab: 7, metricName: "spirit_bonus", metricVal: 3, sec: true },
      { classTag: "mesmerist", canonicalTag: "mesmerist", bab: 7, metricName: "painful_stare_flat", metricVal: 5, sec: true },
      { classTag: "occultist", canonicalTag: "occultist", bab: 7, metricName: "mental_focus_max", metricVal: 14, sec: true },
      { classTag: "psychic", canonicalTag: "psychic", bab: 5, metricName: "phrenic_pool_max", metricVal: 9, sec: true },
      { classTag: "shifter", canonicalTag: "shifter", bab: 10, metricName: "shifter_ac_bonus", metricVal: 6, sec: true },
      { classTag: "spiritualist", canonicalTag: "spiritualist", bab: 7, metricName: "phantom_edl", metricVal: 10, sec: true },
      { classTag: "vigilante", canonicalTag: "vigilante", bab: 10, metricName: "hidden_strike_dice", metricVal: 0, sec: true, subtypeOption: "avenger" },
      { classTag: "vigilante", canonicalTag: "vigilante", bab: 7, metricName: "hidden_strike_dice", metricVal: 5, sec: false, subtypeOption: "stalker" },
      // Prestige (10)
      { classTag: "arcane_trickster", canonicalTag: "arcane_trickster", bab: 5, metricName: "prestige_cl_advancement", metricVal: 10, sec: true },
      { classTag: "assassin", canonicalTag: "assassin", bab: 7, metricName: "sneak_attack_dice", metricVal: 5, sec: true },
      { classTag: "dragon_disciple", canonicalTag: "dragon_disciple", bab: 7, metricName: "prestige_cl_advancement", metricVal: 7, sec: true },
      { classTag: "duelist", canonicalTag: "duelist", bab: 10, metricName: "canny_defense_cap", metricVal: 4, sec: true },
      { classTag: "eldritch_knight", canonicalTag: "eldritch_knight", bab: 10, metricName: "prestige_cl_advancement", metricVal: 9, sec: true },
      { classTag: "hellknight", canonicalTag: "hellknight", bab: 10, metricName: "smite_chaos_uses", metricVal: 4, sec: true },
      { classTag: "horizon_walker", canonicalTag: "horizon_walker", bab: 10, metricName: "favored_terrain_count", metricVal: 6, sec: true },
      { classTag: "mystic_theurge", canonicalTag: "mystic_theurge", bab: 5, metricName: "prestige_cl_advancement", metricVal: 10, sec: true },
      { classTag: "shadowdancer", canonicalTag: "shadowdancer", bab: 7, metricName: "shadow_companion_unlocked", metricVal: 1, sec: true },
      { classTag: "stalwart_defender", canonicalTag: "stalwart_defender", bab: 10, metricName: "defensive_stance_rounds", metricVal: 26, sec: true },
    ];

    const uniqueCanonical = new Set(cases.map((c) => c.canonicalTag));
    expect(uniqueCanonical.size).toBe(54);

    for (const c of cases) {
      const rec: OverlapAll54ClassSignaturesOracleRecord = {
        ...baseRecord("overlap_all54_class_signatures", `ov_c54_${c.classTag}_${c.subtypeOption ?? "std"}`, c.canonicalTag),
        input: {
          classTag: c.classTag,
          level,
          abilityMod: mod,
          weaponSize: "Medium",
          subtypeOption: c.subtypeOption ?? null,
          targetAlreadyHexed24h: Boolean(c.hexed),
          isOppositionSchool: Boolean(c.opp),
        },
        expected: {
          canonicalTag: c.canonicalTag,
          bab: c.bab,
          primaryMetricName: c.metricName,
          primaryMetricValue: c.metricVal,
          secondaryFlag: c.sec,
          original_book_verified: false,
        },
      };
      expect(isOverlapAll54ClassSignaturesRecord(rec)).toBe(true);
      const res = evaluateCasePureTs(rec, PURE_TS_NS);
      expect(res.status, `Class ${c.classTag} (${c.canonicalTag}): ${JSON.stringify(res.mismatches)}`).toBe("MATCH");
    }
  });

  it("9) overlap_abp_attunement: evaluates Table 5-2, raw_subtract vs separate_budget vs no_weapon_armor_abp, no_magic_items +2 shift, Legendary gifts, Big Six suppression, companions & WBL", () => {
    // (a) Standard L9 raw_subtract: Flaming (+1) legal on single (+2 -> +1 flat); split armor (+1) vs +3 special illegal; stacking_only takes max(ABP, Big Six)
    const stdL9Rec: OverlapAbpAttunementOracleRecord = {
      ...baseRecord("overlap_abp_attunement", "ov_abp_1", "std_l9_raw_subtract_stacking"),
      input: {
        characterLevel: 9,
        mode: "standard",
        specialAbilityTaxMode: "raw_subtract",
        weaponScope: "raw_single_or_split",
        weaponSplit: false,
        weaponSpecialEquiv: 1,
        armorScope: "raw_single_or_split",
        armorSplit: true,
        armorSpecialEquiv: 3,
        isLegendaryWeapon: true, // ignored at eff < 19
        isLegendaryArmor: true,  // ignored at eff < 19
        companionAbpMode: "edl_minus_4",
        companionEdl: 9,
        bigSixPolicy: "stacking_only",
        cloakResistanceBonus: 4, // > ABP +2 -> wins at +4
        ringDeflectionBonus: 1,  // == ABP +1 -> +1
        amuletNaturalArmorBonus: 0, // < ABP +1 -> ABP +1 wins
        baseWblGp: 46_000,
      },
      expected: {
        effectiveAbpLevel: 9,
        resistance: 2,
        deflection: 1,
        toughening: 1,
        rawWeaponAttunement: 2,
        rawArmorAttunement: 1,
        effectiveWeaponEnhancement: 1,
        effectiveArmorEnhancement: 0,
        weaponLegalUnderAbp: true,
        armorLegalUnderAbp: false,
        physicalProwessMaxSingle: 2,
        mentalProwessMaxSingle: 2,
        legendaryGiftSlots: 0,
        effectiveResistanceBonus: 4,
        effectiveDeflectionBonus: 1,
        effectiveNaturalArmorEnhancement: 1,
        companionEffectiveAbpLevel: 5,
        abpAdjustedWblGp: 23_000,
        original_book_verified: false,
      },
    };
    expect(isOverlapAbpAttunementRecord(stdL9Rec)).toBe(true);
    const res1 = evaluateCasePureTs(stdL9Rec, PURE_TS_NS);
    expect(res1.status, JSON.stringify(res1.mismatches)).toBe("MATCH");

    // (b) no_magic_items L20 (+2 shift -> eff 22, 12 Legendary slots), separate_budget, TWF/Shield full parity, Legendary Weapon/Armor, suppress_big_six_bonuses, shared_master_attunement
    const noMagicL20Rec: OverlapAbpAttunementOracleRecord = {
      ...baseRecord("overlap_abp_attunement", "ov_abp_2", "no_magic_l20_legendary_suppress"),
      input: {
        characterLevel: 20,
        mode: "no_magic_items",
        specialAbilityTaxMode: "separate_budget",
        weaponScope: "twf_full_parity",
        weaponSplit: true,
        weaponSpecialEquiv: 5,
        armorScope: "shield_full_parity",
        armorSplit: false,
        armorSpecialEquiv: 4,
        isLegendaryWeapon: true, // split +1 on parity single 5 -> 6, flat capped at 5
        isLegendaryArmor: true,  // single +2 on 5 -> 7, flat capped at 5
        companionAbpMode: "shared_master_attunement",
        companionEdl: 20,
        bigSixPolicy: "suppress_big_six_bonuses",
        cloakResistanceBonus: 5,
        ringDeflectionBonus: 5,
        amuletNaturalArmorBonus: 5,
        baseWblGp: 880_000,
      },
      expected: {
        effectiveAbpLevel: 22,
        resistance: 5,
        deflection: 5,
        toughening: 5,
        rawWeaponAttunement: 6,
        rawArmorAttunement: 7,
        effectiveWeaponEnhancement: 5,
        effectiveArmorEnhancement: 5,
        weaponLegalUnderAbp: true,
        armorLegalUnderAbp: true,
        physicalProwessMaxSingle: 6,
        mentalProwessMaxSingle: 6,
        legendaryGiftSlots: 12,
        effectiveResistanceBonus: 5,
        effectiveDeflectionBonus: 5,
        effectiveNaturalArmorEnhancement: 5,
        companionEffectiveAbpLevel: 22,
        abpAdjustedWblGp: 0,
        original_book_verified: false,
      },
    };
    const res2 = evaluateCasePureTs(noMagicL20Rec, PURE_TS_NS);
    expect(res2.status, JSON.stringify(res2.mismatches)).toBe("MATCH");

    // (c) Low-level split before L8 (eff=6 -> raw split=0, specialEquiv=1 illegal under raw_subtract), edl_minus_4 floored at 0 even under no_magic_items, Big Six suppressed
    const preSplitRec: OverlapAbpAttunementOracleRecord = {
      ...baseRecord("overlap_abp_attunement", "ov_abp_3", "pre_l8_split_and_edl_floor"),
      input: {
        characterLevel: 4,
        mode: "no_magic_items", // eff = 6 (< 8)
        specialAbilityTaxMode: "raw_subtract",
        weaponScope: "twf_full_parity",
        weaponSplit: true, // split not unlocked before eff 8 -> raw=0
        weaponSpecialEquiv: 1,
        armorScope: "raw_single_or_split",
        armorSplit: false,
        armorSpecialEquiv: 0,
        isLegendaryWeapon: false,
        isLegendaryArmor: false,
        companionAbpMode: "edl_minus_4",
        companionEdl: 4, // max(0, 4-4) = 0 -> stays 0 even under no_magic_items
        bigSixPolicy: "suppress_big_six_bonuses",
        cloakResistanceBonus: 5, // suppressed -> ABP +1 only!
        ringDeflectionBonus: 4,  // suppressed -> ABP +1 only!
        amuletNaturalArmorBonus: 3, // suppressed -> ABP 0 only!
        baseWblGp: 6_000,
      },
      expected: {
        effectiveAbpLevel: 6,
        resistance: 1,
        deflection: 1,
        toughening: 0,
        rawWeaponAttunement: 0,
        rawArmorAttunement: 1,
        effectiveWeaponEnhancement: 0,
        effectiveArmorEnhancement: 1,
        weaponLegalUnderAbp: false,
        armorLegalUnderAbp: true,
        physicalProwessMaxSingle: 0,
        mentalProwessMaxSingle: 2,
        legendaryGiftSlots: 0,
        effectiveResistanceBonus: 1,
        effectiveDeflectionBonus: 1,
        effectiveNaturalArmorEnhancement: 0,
        companionEffectiveAbpLevel: 0,
        abpAdjustedWblGp: 0,
        original_book_verified: false,
      },
    };
    const res3 = evaluateCasePureTs(preSplitRec, PURE_TS_NS);
    expect(res3.status, JSON.stringify(res3.mismatches)).toBe("MATCH");

    // (d) Big-Four-Only (no_weapon_armor_abp) -> 75% WBL, raw=0, enh=0, legal=true, companion_items_allowed -> 0
    const bigFourRec: OverlapAbpAttunementOracleRecord = {
      ...baseRecord("overlap_abp_attunement", "ov_abp_4", "big_four_only_75pct_wbl"),
      input: {
        characterLevel: 10,
        mode: "standard",
        specialAbilityTaxMode: "no_weapon_armor_abp",
        weaponScope: "raw_single_or_split",
        weaponSplit: false,
        weaponSpecialEquiv: 3,
        armorScope: "raw_single_or_split",
        armorSplit: false,
        armorSpecialEquiv: 2,
        isLegendaryWeapon: false,
        isLegendaryArmor: false,
        companionAbpMode: "companion_items_allowed",
        companionEdl: 10,
        bigSixPolicy: "stacking_only",
        cloakResistanceBonus: 1,
        ringDeflectionBonus: 3,
        amuletNaturalArmorBonus: 2,
        baseWblGp: 62_000,
      },
      expected: {
        effectiveAbpLevel: 10,
        resistance: 3,
        deflection: 2,
        toughening: 1,
        rawWeaponAttunement: 0,
        rawArmorAttunement: 0,
        effectiveWeaponEnhancement: 0,
        effectiveArmorEnhancement: 0,
        weaponLegalUnderAbp: true,
        armorLegalUnderAbp: true,
        physicalProwessMaxSingle: 2,
        mentalProwessMaxSingle: 2,
        legendaryGiftSlots: 0,
        effectiveResistanceBonus: 3,
        effectiveDeflectionBonus: 3,
        effectiveNaturalArmorEnhancement: 2,
        companionEffectiveAbpLevel: 0,
        abpAdjustedWblGp: 46_500,
        original_book_verified: false,
      },
    };
    const res4 = evaluateCasePureTs(bigFourRec, PURE_TS_NS);
    expect(res4.status, JSON.stringify(res4.mismatches)).toBe("MATCH");
  });

  it("10) Wave D sealed cracks: Heighten+SP+reducer floor, CRB p.189 death-before-healing & Orc Ferocity, Undead PI fear, Boon+Prestige, Poly size combos, Iron Knight alias, mutable Movement AoO flags", () => {
    // (a) Iron Knight OGL alias -> hellknight
    expect(pf1eNextEngine.normalizeClassTag("Iron Knight")).toBe("hellknight");
    expect(pf1eNextEngine.normalizeClassTag("iron knight")).toBe("hellknight");
    expect(pf1eNextEngine.normalizeClassTag("iron_knight")).toBe("hellknight");
    expect(pf1eNextEngine.normalizeClassTag("ironknight")).toBe("hellknight");

    // (b) conditions-next: Undead/Construct/Ooze/Plant/Vermin under Psychic Inception -> false for BOTH shaken & fear
    for (const ctype of ["undead", "construct", "ooze", "plant", "vermin"] as const) {
      const opts = {
        creatureTypes: [ctype],
        ...(ctype === "vermin" ? { isMindless: true } : {}),
        mesmeristHypnoticStareActive: true,
        mesmeristPsychicInception: true,
        fearImmunitySuppressed: false,
      };
      expect(pf1eNextCombat.hasImmunityToCondition("shaken", opts)).toBe(false);
      expect(pf1eNextCombat.isConditionOrTraitImmune("fear", [], opts)).toBe(false);
    }
    // Explicit Paladin fear immunity still holds under Psychic Inception unless fearImmunitySuppressed
    expect(
      pf1eNextCombat.isConditionOrTraitImmune("fear", ["fear"], {
        creatureTypes: ["humanoid"],
        mesmeristHypnoticStareActive: true,
        mesmeristPsychicInception: true,
        fearImmunitySuppressed: false,
      }),
    ).toBe(true);
    expect(
      pf1eNextCombat.isConditionOrTraitImmune("fear", ["fear"], {
        creatureTypes: ["humanoid"],
        fearImmunitySuppressed: true,
      }),
    ).toBe(false);

    // (c) Strict Heighten Floor + Spell Perfection + Reducer parity
    const spHeightenOk = pf1eNextEngine.resolveMetamagic({
      spellName: "Chain Lightning",
      baseSpellLevel: 6,
      heightenTargetLevel: 8,
      appliedMetamagic: ["heighten spell", "empower spell"],
      ownedMetamagicFeats: ["heighten spell", "empower spell", "maximize spell"],
      extraBackedReducer: 1,
      claimedReducer: 1,
      spellPerfection: {
        spellName: "Chain Lightning",
        spellcraftRanks: 15,
        ownedMetamagicFeats: ["heighten spell", "empower spell", "maximize spell"],
        freeMetamagicFeat: "empower spell",
      },
      maxCastableSpellLevel: 9,
    });
    expect(spHeightenOk.legal).toBe(true);
    expect(spHeightenOk.effectiveSlotLevel).toBe(8);

    const spHeightenOver = pf1eNextEngine.resolveMetamagic({
      spellName: "Chain Lightning",
      baseSpellLevel: 6,
      heightenTargetLevel: 8,
      appliedMetamagic: ["heighten spell", "maximize spell"],
      ownedMetamagicFeats: ["heighten spell", "empower spell", "maximize spell"],
      extraBackedReducer: 1,
      claimedReducer: 1,
      spellPerfection: {
        spellName: "Chain Lightning",
        spellcraftRanks: 15,
        ownedMetamagicFeats: ["heighten spell", "empower spell", "maximize spell"],
        freeMetamagicFeat: "maximize spell",
      },
      maxCastableSpellLevel: 9,
    });
    expect(spHeightenOver.legal).toBe(false);
    expect(spHeightenOver.violations.some((v) => v.code === "SPELL_PERFECTION_EXCEEDS_9TH")).toBe(true);

    // (d) CRB p. 189 instant death BEFORE healing (healing does NOT revive!)
    const instantDeathRec: OverlapHpRegenBurnDeathOracleRecord = {
      ...baseRecord("overlap_hp_regen_burn_death", "ov_hp_dead_first", "instant_death_no_revive"),
      input: {
        maxHp: 40,
        currentHp: 10,
        conScore: 12, // deathThreshold = -12
        nonlethal: 15,
        characterLevel: 5,
        burnPoints: 0,
        tempPools: [],
        incomingDamage: 30, // hpAfterDmg = -20 <= -12 -> DEAD!
        incomingHealing: 25, // cannot revive dead creature
        healingIsMundaneEx: false,
        hasBleed: true,
        hasHardToKill: false,
        hasDiehard: false,
        hasFerocity: false,
        hasOrcFerocity: true,
        orcFerocityUsedToday: false,
      },
      expected: {
        deathThreshold: -12,
        tempHpAfterDamage: 0,
        synthesistBanished: false,
        hpAfterCycle: -20,
        nonlethalAfterCycle: 15,
        bleedCleared: false,
        condition: "dead",
        burnFloorEnforced: false,
        original_book_verified: false,
      },
    };
    const deadRes = evaluateCasePureTs(instantDeathRec, PURE_TS_NS);
    expect(deadRes.status, JSON.stringify(deadRes.mismatches)).toBe("MATCH");

    // (e) Orc Ferocity triggers cleanly when damage drops HP >= 0 -> < 0 (> deathThreshold) even with partial healing leaving HP < 0
    const orcFerocityRec: OverlapHpRegenBurnDeathOracleRecord = {
      ...baseRecord("overlap_hp_regen_burn_death", "ov_hp_orc_partial_heal", "orc_ferocity_partial_heal"),
      input: {
        maxHp: 40,
        currentHp: 10,
        conScore: 14, // deathThreshold = -14
        nonlethal: 0,
        characterLevel: 5,
        burnPoints: 0,
        tempPools: [],
        incomingDamage: 20, // hpAfterDmg = -10 > -14 -> Orc Ferocity triggers!
        incomingHealing: 4, // hpAfterCycle = -6 < 0 -> still staggered via Orc Ferocity!
        healingIsMundaneEx: false,
        hasBleed: false,
        hasHardToKill: false,
        hasDiehard: false,
        hasFerocity: false,
        hasOrcFerocity: true,
        orcFerocityUsedToday: false,
      },
      expected: {
        deathThreshold: -14,
        tempHpAfterDamage: 0,
        synthesistBanished: false,
        hpAfterCycle: -6,
        nonlethalAfterCycle: 0,
        bleedCleared: false,
        condition: "staggered",
        burnFloorEnforced: false,
        original_book_verified: false,
      },
    };
    const orcRes = evaluateCasePureTs(orcFerocityRec, PURE_TS_NS);
    expect(orcRes.status, JSON.stringify(orcRes.mismatches)).toBe("MATCH");

    // (f) Boon Companion caps at total character level INCLUDING Prestige Classes
    const boonPrestigeRec: OverlapMulticlassCompanionsOracleRecord = {
      ...baseRecord("overlap_multiclass_companions", "ov_boon_prestige", "boon_includes_prestige"),
      input: {
        classLevels: { ranger: 5 }, // raw EDL = 2
        hasBoonCompanion: true,
        isSylvanSorcerer: false,
        isMasterSummoner: false,
        isSynthesist: false,
        eidolonSize: "Medium",
        isUnchainedSummoner: false,
        eidolonBab: 0,
        otherClassesBab: 5,
        hasFamiliar: false,
        hasWizardBondedObject: false,
        warpriestBonusFeatLevel: 0,
        isWarpriestBonusSlot: false,
        fighterLevelReq: 4,
        prestigeName: "eldritch_knight",
        prestigeLevels: 2, // total char level = 7 -> Boon brings EDL 2+4 = 6 (NOT capped at 5!)
        baseCasterLevel: 5,
      },
      expected: {
        animalCompanionEdl: 6,
        familiarMasterLevel: 0,
        familiarLegalWithBondedObject: true,
        eidolonLargeStrBonus: 0,
        synthesistEffectiveBab: 5,
        sneakAttackDice: 0,
        warpriestMeetsFighterReq: false,
        prestigeAdvancedCl: 6,
        original_book_verified: false,
      },
    };
    const boonRes = evaluateCasePureTs(boonPrestigeRec, PURE_TS_NS);
    expect(boonRes.status, JSON.stringify(boonRes.mismatches)).toBe("MATCH");

    // (g) Polymorph size ladder combinations (actualSteps + effectiveSteps)
    expect(
      pf1eNextRules.scaleDamageDieBySize("1d10", "lg", -1 + 1, { isStrongJaw: false }),
    ).toBe("1d10");
    expect(
      pf1eNextRules.scaleDamageDieBySize("7d8", "huge", -2 + 2, { isStrongJaw: true }),
    ).toBe("7d8");
    expect(
      pf1eNextRules.scaleDamageDieBySize("2d10", "col", -2 + 2, { isStrongJaw: true }),
    ).toBe("2d10");

    // (h) Movement AoO flag payload mutable clone (Foundry v14 DocumentFlagsField._cleanType safety)
    const movePayloads = buildMovementResolutionPayloads({
      mover: { id: "tok-1", name: "Valeros" },
      plan: {
        mode: "move",
        modeLabel: "Move",
        totalDistanceFt: 5,
        provokingEnemyCount: 1,
        chargeTargetId: null,
        chargeEligible: false,
        threatPerimeters: [],
        pathHighlights: [],
        provokingVectors: [],
        acrobaticsChecks: [],
        acrobaticsRollRequired: false,
        expandedPath: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
        pathHash: "tok-1|0,0;1,0",
      },
      visibleThreats: [{
        enemy: {
          id: "orc-1",
          name: "Orc",
          x: 1,
          y: 1,
          size: "med",
          naturalReachFt: 5,
          cmd: 18,
          disposition: "hostile",
        },
        stepIndex: 0,
        throughEnemySpace: false,
      }],
    });
    expect(movePayloads.publicCard).not.toBeNull();
    expect(Object.isFrozen(movePayloads.publicCard!.threats)).toBe(true);
    const mutableFlag = cloneMutableMovementAooFlagPayload(movePayloads.publicCard!);
    expect(Object.isFrozen(mutableFlag)).toBe(false);
    expect(Object.isFrozen(mutableFlag.threats)).toBe(false);
    expect(Object.isFrozen(mutableFlag.threats[0])).toBe(false);
    // Simulate Foundry v14 #reconstructOperators in-place array index assignment
    const mutableThreats = mutableFlag.threats as unknown as Array<Record<string, unknown>>;
    expect(() => {
      mutableThreats[0] = { ...mutableThreats[0]!, status: "provoked" };
    }).not.toThrow();
  });
});

describe.skipIf(!HAS_LOCAL_FOUNDRY || !TRACK_B_SUPPORTS_OVERLAP)(
  "Wave C: Live Cross-Repo --overlap 180-Vector Oracle Integration",
  () => {
    it("streams 180 live vectors across all 9 overlap families with 0 runtime errors and 0 divergences", async () => {
      const tmpOut = path.join(REPO_ROOT, "out/.tmp_wave_c_overlap_live.json");
      try {
        await execFileAsync(
          process.execPath,
          [
            CLI_PATH,
            "--seed",
            "20261225",
            "--count",
            "180",
            "--workers",
            "2",
            "--overlap",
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
          config: { overlap: boolean; families: string[] };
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
        expect(report.config.overlap).toBe(true);
        expect(report.summary.totalCases).toBe(180);
        expect(report.summary.workerErrorCount).toBe(0);
        expect(report.summary.uniqueRealDivergenceCount).toBe(0);
        expect(report.summary.uniqueUnimplementedGapCount).toBe(0);
        expect(report.summary.uniqueHydrationGapCount).toBe(0);
        for (const fam of OVERLAP_ORACLE_FAMILIES) {
          expect(report.byFamily[fam]?.total).toBeGreaterThan(0);
          expect(report.byFamily[fam]?.match).toBe(report.byFamily[fam]?.total);
        }
      }
      finally {
        if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
      }
    }, 120_000);
  },
);
