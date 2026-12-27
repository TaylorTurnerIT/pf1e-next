/**
 * F3 — Pure-TS Offline Golden Proof-Oracle & 16-Family Frozen Corpus Replay Suite.
 *
 * Replays ALL formal oracle artifacts in pure Node/TypeScript with zero Foundry VTT
 * globals, zero Python subprocesses, and zero local machine paths:
 *   1. All 10 dual-verified Z3 + Lean 4 builds from `tools/foundry-harness/proof-oracle.json`
 *   2. All 15 curated negative traps from `tools/foundry-harness/proof-oracle.json`
 *   3. All 18 Wave-C `overlap_golden_vectors` from `tools/foundry-harness/proof-oracle.json`
 *   4. All 320 frozen deterministic vectors across all 16 differential oracle families
 *      (`tests/fuzz/fixtures/frozen-oracle-corpus.ndjson`)
 *
 * Provenance: original_book_verified: false.
 */

import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import * as pf1eNextEngine from "../../module/engine/index";
import * as pf1eNextRules from "../../module/rules/index";
import * as pf1eNextCombat from "../../module/combat-next/index";
import * as pf1eNextUx from "../../module/ux-next/index";
import * as pf1eNextHpAdjustment from "../../module/combat-next/hp-adjustment";
import * as pf1eNextHpStateMachine from "../../module/combat-next/hp-state-machine";
import * as pf1eNextClassActions from "../../module/combat-next/class-actions-engine";
import * as pf1eNextAbpEngine from "../../module/rules/abp-engine";
import * as pf1eNextCompanionEngine from "../../module/rules/multibody-companion-engine";
import * as pf1eNextRulesPipeline from "../../module/rules/pipeline";
import {
  OVERLAP_ORACLE_FAMILIES,
  SUPPORTED_ORACLE_FAMILIES,
} from "../../tools/differential-fuzzer/protocol";
// @ts-expect-error ESM differential evaluator module has no .d.mts declaration
import { evaluateCasePureTs } from "../../tools/differential-fuzzer/evaluators.mjs";
import type { AbilityKey, PF1RuleElementSource, RulesetVariant } from "../../module/engine/types";

type AbilityScoreBlock = Record<AbilityKey, number>;

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const PROOF_ORACLE_PATH = path.join(REPO_ROOT, "tools/foundry-harness/proof-oracle.json");
const FROZEN_CORPUS_PATH = path.join(REPO_ROOT, "tests/fuzz/fixtures/frozen-oracle-corpus.ndjson");
const PACKS_OVERRIDES_DIR = path.join(REPO_ROOT, "packs/next-overrides");

beforeAll(async () => {
  if (!pf1eNextRules.hasDefaultCompiledRuleIndex()) {
    const index = await pf1eNextRules.loadCompiledRuleIndex((filename) => {
      const fullPath = path.join(PACKS_OVERRIDES_DIR, filename);
      if (!fs.existsSync(fullPath)) return null;
      return JSON.parse(fs.readFileSync(fullPath, "utf8")) as unknown;
    });
    pf1eNextRules.setDefaultCompiledRuleIndex(index);
  }
});

const PURE_TS_NS = {
  engine: pf1eNextEngine,
  rules: pf1eNextRules,
  combat: pf1eNextCombat,
  ux: pf1eNextUx,
  hpAdjustment: pf1eNextHpAdjustment,
  hpStateMachine: pf1eNextHpStateMachine,
  classActions: pf1eNextClassActions,
  abpEngine: pf1eNextAbpEngine,
  companionEngine: pf1eNextCompanionEngine,
  rulesPipeline: pf1eNextRulesPipeline,
};

interface ProofOracleBuild {
  readonly build_id: string;
  readonly name: string;
  readonly foundry_ruleset: RulesetVariant;
  readonly level: number;
  readonly race: string;
  readonly alignment: string;
  readonly class_levels: Record<string, number>;
  readonly base_abilities: AbilityScoreBlock;
  readonly level_up_bumps?: Record<string, AbilityKey>;
  readonly gear_ability_bonuses?: Partial<Record<AbilityKey, number>>;
  readonly inherent_bonuses?: Partial<Record<AbilityKey, number>>;
  readonly traits?: string[];
  readonly alternate_racial_traits?: string[];
  readonly feats_by_level?: Array<string | { readonly level: number; readonly feat: string }>;
  readonly expected: {
    readonly z3_status: string;
    readonly lean_kernel_verified: boolean;
    readonly pre_gear_abilities: AbilityScoreBlock;
    readonly final_abilities: AbilityScoreBlock;
    readonly ability_mods: AbilityScoreBlock;
    readonly bab: number;
    readonly base_saves: { readonly fort: number; readonly ref: number; readonly will: number };
    readonly cloak_resistance: number;
    readonly ring_deflection: number;
    readonly amulet_natural_armor: number;
    readonly divine_grace: number;
    readonly indomitable_faith: number;
    readonly luck_saves: number;
    readonly total_saves: { readonly fort: number; readonly ref: number; readonly will: number };
    readonly total_cost_gp: number;
    readonly wbl_cap_gp: number;
  };
}

interface ProofOracleTrap {
  readonly trap_id: string;
  readonly title: string;
  readonly oracle_kind: string;
  readonly z3_status?: string;
  readonly foundry_check: string;
}

interface ProofOracleDocument {
  readonly original_book_verified: boolean;
  readonly build_count: number;
  readonly negative_trap_count: number;
  readonly overlap_golden_vector_count: number;
  readonly builds: ProofOracleBuild[];
  readonly negative_traps: ProofOracleTrap[];
  readonly overlap_golden_vectors: Array<Record<string, unknown>>;
  readonly formal_prover_self_test: {
    readonly legal_total: number;
    readonly legal_passed_z3_and_lean: number;
    readonly traps_total: number;
    readonly traps_caught_with_exact_axiom: number;
    readonly eitr_2021_checks: { readonly total: number; readonly passed: number };
    readonly original_book_verified: boolean;
  };
  readonly lean_theorem_witnesses: {
    readonly theorem_count: number;
    readonly sorry_count: number;
    readonly original_book_verified: boolean;
  };
}

interface PureTsVerdict {
  readonly status: string;
  readonly mismatches: Array<{ readonly field: string; readonly expected: unknown; readonly actual: unknown }>;
  readonly gaps: string[];
  readonly hydrationGaps: string[];
}

const ABILITY_KEYS: readonly AbilityKey[] = ["str", "dex", "con", "int", "wis", "cha"];

function computeBabAndBaseSaves(classLevels: Record<string, number>): {
  bab: number;
  baseSaves: { fort: number; ref: number; will: number };
} {
  let bab = 0;
  let fort = 0;
  let ref = 0;
  let will = 0;

  for (const [rawKey, rawLvl] of Object.entries(classLevels)) {
    const lvl = Number(rawLvl);
    if (lvl <= 0) continue;
    const tag = pf1eNextEngine.normalizeClassTag(rawKey);
    const cls = pf1eNextUx.BUILDER_CLASSES.find((c) => c.tag === tag);
    expect(cls, `Builder class definition missing for ${rawKey} (${tag})`).toBeDefined();

    if (cls!.babRate === "high") bab += lvl;
    else if (cls!.babRate === "med") bab += Math.floor((lvl * 3) / 4);
    else bab += Math.floor(lvl / 2);

    const calcSave = (good: boolean): number => (good ? 2 + Math.floor(lvl / 2) : Math.floor(lvl / 3));
    fort += calcSave(Boolean(cls!.goodSaves.fort));
    ref += calcSave(Boolean(cls!.goodSaves.ref));
    will += calcSave(Boolean(cls!.goodSaves.will));
  }

  return { bab, baseSaves: { fort, ref, will } };
}

const PROOF_ORACLE = JSON.parse(fs.readFileSync(PROOF_ORACLE_PATH, "utf8")) as ProofOracleDocument;

describe("F3.1 — Offline Pure-TS Replay of All 10 Dual-Verified Builds (proof-oracle.json)", () => {
  it("verifies proof-oracle.json metadata, provenance, Lean witnesses, and zero Foundry globals", () => {
    const g = globalThis as Record<string, unknown>;
    expect(g.game).toBeUndefined();
    expect(g.foundry).toBeUndefined();
    expect(g.canvas).toBeUndefined();

    expect(PROOF_ORACLE.original_book_verified).toBe(false);
    expect(PROOF_ORACLE.build_count).toBe(10);
    expect(PROOF_ORACLE.builds).toHaveLength(10);
    expect(PROOF_ORACLE.negative_trap_count).toBe(15);
    expect(PROOF_ORACLE.negative_traps).toHaveLength(15);
    expect(PROOF_ORACLE.overlap_golden_vector_count).toBe(20);
    expect(PROOF_ORACLE.overlap_golden_vectors).toHaveLength(20);
    expect(PROOF_ORACLE.formal_prover_self_test.legal_passed_z3_and_lean).toBe(20);
    expect(PROOF_ORACLE.formal_prover_self_test.traps_caught_with_exact_axiom).toBe(135);
    expect(PROOF_ORACLE.formal_prover_self_test.eitr_2021_checks.passed).toBe(14);
    expect(PROOF_ORACLE.lean_theorem_witnesses.theorem_count).toBeGreaterThanOrEqual(319);
    expect(PROOF_ORACLE.lean_theorem_witnesses.sorry_count).toBe(0);
  });

  it("replays all 10 verified builds through ActorPreparationPipeline with exact abilities, BAB, and saves parity", () => {
    for (const build of PROOF_ORACLE.builds) {
      expect(build.expected.z3_status, build.build_id).toBe("PROVEN_LEGAL");
      expect(build.expected.lean_kernel_verified, build.build_id).toBe(true);
      expect(build.expected.total_cost_gp, build.build_id).toBeLessThanOrEqual(build.expected.wbl_cap_gp);

      // 1. Pre-gear abilities = base_abilities + level_up_bumps
      const preGear: Record<AbilityKey, number> = { ...build.base_abilities };
      for (const ab of Object.values(build.level_up_bumps ?? {})) {
        preGear[ab] += 1;
      }
      for (const ab of ABILITY_KEYS) {
        expect(preGear[ab], `${build.build_id} pre_gear.${ab}`).toBe(build.expected.pre_gear_abilities[ab]);
      }

      // 2. Class BAB & base saves via real BUILDER_CLASSES progression tables
      const { bab, baseSaves } = computeBabAndBaseSaves(build.class_levels);
      expect(bab, `${build.build_id} bab`).toBe(build.expected.bab);
      expect(baseSaves, `${build.build_id} base_saves`).toEqual(build.expected.base_saves);

      // 3. Build declarative Rule Elements for gear, inherent, cloak, ring, amulet, class/feat/trait saves
      const rules: PF1RuleElementSource[] = [];
      for (const [ab, val] of Object.entries(build.gear_ability_bonuses ?? {})) {
        if (val && val > 0) {
          rules.push({
            key: "FlatModifier",
            selector: ab,
            value: val,
            bonusType: "enhancement",
            sourceTag: `item:gear_enh_${ab}`,
            label: `Gear +${val} ${ab.toUpperCase()}`,
          });
        }
      }
      for (const [ab, val] of Object.entries(build.inherent_bonuses ?? {})) {
        if (val && val > 0) {
          rules.push({
            key: "FlatModifier",
            selector: ab,
            value: val,
            bonusType: "inherent",
            sourceTag: `feat:inherent_${ab}`,
            label: `Inherent +${val} ${ab.toUpperCase()}`,
          });
        }
      }
      if (build.expected.cloak_resistance > 0) {
        rules.push({
          key: "FlatModifier",
          selector: "all-saves",
          value: build.expected.cloak_resistance,
          bonusType: "resistance",
          sourceTag: "item:cloak_of_resistance",
          label: `Cloak of Resistance +${build.expected.cloak_resistance}`,
        });
      }
      if (build.expected.ring_deflection > 0) {
        rules.push({
          key: "FlatModifier",
          selector: "ac",
          value: build.expected.ring_deflection,
          bonusType: "deflection",
          sourceTag: "item:ring_of_protection",
          label: `Ring of Protection +${build.expected.ring_deflection}`,
        });
      }
      if (build.expected.amulet_natural_armor > 0) {
        rules.push({
          key: "FlatModifier",
          selector: "ac",
          value: build.expected.amulet_natural_armor,
          bonusType: "naturalArmorEnhancement",
          sourceTag: "item:amulet_natural_armor",
          label: `Amulet of Natural Armor +${build.expected.amulet_natural_armor}`,
        });
      }
      if (build.expected.divine_grace > 0) {
        rules.push({
          key: "FlatModifier",
          selector: "all-saves",
          value: "max(0, @abilities.cha.mod)",
          bonusType: "untyped",
          abilitySource: "cha",
          sourceTag: "class:paladin:divine_grace",
          label: "Divine Grace",
        });
      }
      if (build.expected.indomitable_faith > 0) {
        rules.push({
          key: "FlatModifier",
          selector: "will",
          value: build.expected.indomitable_faith,
          bonusType: "trait",
          sourceTag: "trait:indomitable_faith",
          label: "Indomitable Faith",
        });
      }
      if (build.expected.luck_saves > 0) {
        rules.push({
          key: "FlatModifier",
          selector: "all-saves",
          value: build.expected.luck_saves,
          bonusType: "luck",
          sourceTag: "art:sacred_tattoo",
          label: "Sacred Tattoo (+ Fate's Favored)",
        });
      }

      const featNamesLower = new Set(
        (build.feats_by_level ?? []).map((f) => (typeof f === "string" ? f : f.feat).trim().toLowerCase()),
      );
      if (featNamesLower.has("iron will")) {
        rules.push({
          key: "FlatModifier",
          selector: "will",
          value: 2,
          bonusType: "untyped",
          sourceTag: "feat:iron_will",
          label: "Iron Will",
        });
      }
      if (featNamesLower.has("great fortitude")) {
        rules.push({
          key: "FlatModifier",
          selector: "fort",
          value: 2,
          bonusType: "untyped",
          sourceTag: "feat:great_fortitude",
          label: "Great Fortitude",
        });
      }
      if (featNamesLower.has("lightning reflexes")) {
        rules.push({
          key: "FlatModifier",
          selector: "ref",
          value: 2,
          bonusType: "untyped",
          sourceTag: "feat:lightning_reflexes",
          label: "Lightning Reflexes",
        });
      }

      const prepared = pf1eNextRules.DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
        actorId: build.build_id,
        rulesetVariant: build.foundry_ruleset,
        baseAbilities: preGear,
        bab,
        baseSaves,
        rules,
        baseRollContext: pf1eNextEngine.createRollContext(),
      });

      for (const ab of ABILITY_KEYS) {
        expect(prepared.stage2.abilityTotals[ab], `${build.build_id} final.${ab}`).toBe(
          build.expected.final_abilities[ab],
        );
        expect(prepared.stage2.abilityMods[ab], `${build.build_id} mod.${ab}`).toBe(
          build.expected.ability_mods[ab],
        );
      }

      expect(prepared.stage4.derived.saves.fort, `${build.build_id} total_saves.fort`).toBe(
        build.expected.total_saves.fort,
      );
      expect(prepared.stage4.derived.saves.ref, `${build.build_id} total_saves.ref`).toBe(
        build.expected.total_saves.ref,
      );
      expect(prepared.stage4.derived.saves.will, `${build.build_id} total_saves.will`).toBe(
        build.expected.total_saves.will,
      );
    }
  });
});

describe("F3.2 — Offline Pure-TS Replay of All 15 Curated Negative Traps (proof-oracle.json)", () => {
  it("enforces every single negative trap in pure TS without Foundry or Python", () => {
    const handledTrapIds = new Set<string>();

    for (const trap of PROOF_ORACLE.negative_traps) {
      if (trap.oracle_kind === "z3_unsat") {
        expect(trap.z3_status, trap.trap_id).toBe("PROVEN_ILLEGAL_UNSAT");
      }

      switch (trap.trap_id) {
        case "trap_cave_druid_l5_natural_spell": {
          let st5 = pf1eNextUx.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
          st5 = pf1eNextUx.selectClass(st5, "druid", 5);
          st5 = pf1eNextUx.setAbilityScores(st5, { str: 12, dex: 12, con: 14, int: 10, wis: 15, cha: 8 });
          st5 = pf1eNextUx.toggleArchetype(st5, "archetype:druid:cave-druid");
          const l5Pick = pf1eNextUx.pickFeat(st5, "feat:natural_spell");
          expect(l5Pick.selectedFeats.some((f) => f.featId === "feat:natural_spell")).toBe(false);
          expect(l5Pick.lastFeedback?.kind).toBe("blocked");

          // Positive boundary at L6 (Cave Druid unlocks Wild Shape at L6)
          let st6 = pf1eNextUx.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
          st6 = pf1eNextUx.selectClass(st6, "druid", 6);
          st6 = pf1eNextUx.setAbilityScores(st6, { str: 12, dex: 12, con: 14, int: 10, wis: 15, cha: 8 });
          st6 = pf1eNextUx.toggleArchetype(st6, "archetype:druid:cave-druid");
          const l6Pick = pf1eNextUx.pickFeat(st6, "feat:natural_spell");
          expect(l6Pick.selectedFeats.some((f) => f.featId === "feat:natural_spell")).toBe(true);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_metamagic_exceeds_9th_slot": {
          let st = pf1eNextUx.createMetamagicDrawerState({
            actorId: "trap-w",
            casterType: "prepared",
            maxCastableSpellLevel: 9,
            castingAbilityScore: 28,
            spells: [{ id: "fb", name: "Fireball", baseLevel: 3, school: "evocation", baseCastingTime: "standard" }],
            selectedSpellId: "fb",
            ownedMetamagicFeats: ["empower", "maximize", "quicken"],
            open: true,
          });
          st = pf1eNextUx.applyMetamagicToggle(st, "empower").state;
          st = pf1eNextUx.applyMetamagicToggle(st, "maximize").state;
          const qRes = pf1eNextUx.applyMetamagicToggle(st, "quicken");
          expect(qRes.accepted).toBe(false);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_metamagic_below_original_level": {
          let st = pf1eNextUx.createMetamagicDrawerState({
            actorId: "trap-f",
            casterType: "prepared",
            maxCastableSpellLevel: 6,
            castingAbilityScore: 22,
            spells: [{
              id: "fb",
              name: "Fireball",
              baseLevel: 3,
              school: "evocation",
              baseCastingTime: "standard",
              hasMagicalLineage: true,
              hasWayangSpellhunter: true,
            }],
            selectedSpellId: "fb",
            ownedMetamagicFeats: ["still"],
            open: true,
          });
          st = pf1eNextUx.applyMetamagicToggle(st, "still").state;
          const ctx = pf1eNextUx.prepareMetamagicDrawerContext(st);
          expect(ctx.effectiveSlotLevel).toBe(3);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_greater_weapon_focus_non_fighter": {
          let st = pf1eNextUx.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
          st = pf1eNextUx.selectClass(st, "wizard", 12);
          st = pf1eNextUx.setAbilityScores(st, { str: 10, dex: 14, con: 14, int: 18, wis: 10, cha: 10 });
          const pick = pf1eNextUx.pickFeat(st, "feat:greater_weapon_focus");
          expect(pick.selectedFeats.some((f) => f.featId === "feat:greater_weapon_focus")).toBe(false);
          expect(pick.lastFeedback?.kind).toBe("blocked");
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_power_attack_bab0": {
          let st = pf1eNextUx.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
          st = pf1eNextUx.selectClass(st, "wizard", 1);
          st = pf1eNextUx.setAbilityScores(st, { str: 14, dex: 12, con: 12, int: 16, wis: 10, cha: 8 });
          const pick = pf1eNextUx.pickFeat(st, "feat:power_attack");
          expect(pick.selectedFeats.some((f) => f.featId === "feat:power_attack")).toBe(false);
          expect(pick.lastFeedback?.kind).toBe("blocked");
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_alignment_paladin_chaotic": {
          let st = pf1eNextUx.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
          st = pf1eNextUx.setCharacterIdentity(st, { alignment: "CE" });
          st = pf1eNextUx.selectClass(st, "paladin", 1);
          const vm = pf1eNextUx.prepareCharacterBuilderContext(st);
          expect(vm.canFinalize).toBe(false);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_precise_shot_without_pbs_1pp": {
          let st1 = pf1eNextUx.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
          st1 = pf1eNextUx.selectClass(st1, "fighter", 1);
          st1 = pf1eNextUx.setAbilityScores(st1, { str: 14, dex: 16, con: 14, int: 10, wis: 10, cha: 8 });
          const r1pp = pf1eNextUx.pickFeat(st1, "feat:precise_shot");
          expect(r1pp.selectedFeats.some((f) => f.featId === "feat:precise_shot")).toBe(false);

          let st2 = pf1eNextUx.createCharacterBuilderState({ rulesetVariant: "eitr_2021" });
          st2 = pf1eNextUx.selectClass(st2, "fighter", 1);
          st2 = pf1eNextUx.setAbilityScores(st2, { str: 14, dex: 16, con: 14, int: 10, wis: 10, cha: 8 });
          const rEitr = pf1eNextUx.pickFeat(st2, "feat:precise_shot");
          expect(rEitr.selectedFeats.some((f) => f.featId === "feat:precise_shot")).toBe(true);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_multiple_metamagic_rods": {
          let st = pf1eNextUx.createMetamagicDrawerState({
            actorId: "trap-r",
            casterType: "prepared",
            maxCastableSpellLevel: 6,
            castingAbilityScore: 22,
            spells: [{ id: "fb", name: "Fireball", baseLevel: 3, school: "evocation", baseCastingTime: "standard" }],
            selectedSpellId: "fb",
            rods: [
              { id: "rod1", name: "Lesser Empower Rod", metamagic: "empower", tier: "lesser", chargesRemaining: 3, maxCharges: 3 },
              { id: "rod2", name: "Lesser Quicken Rod", metamagic: "quicken", tier: "lesser", chargesRemaining: 3, maxCharges: 3 },
            ],
            open: true,
          });
          st = pf1eNextUx.applyMetamagicRod(st, "rod1", { consumeCharge: false }).state;
          const res2 = pf1eNextUx.applyMetamagicRod(st, "rod2", { consumeCharge: false });
          expect(res2.accepted).toBe(false);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_same_type_bonus_stacking": {
          const ledger = new pf1eNextEngine.BonusLedger([
            { target: "str", value: 4, bonusType: "enhancement", sourceTag: "belt", sourceLabel: "Belt +4" },
            { target: "str", value: 2, bonusType: "enhancement", sourceTag: "bulls", sourceLabel: "Bull's Strength +2" },
          ]);
          const res = ledger.resolve("str");
          expect(res.total).toBe(4);
          expect(res.shadowedModifiers).toHaveLength(1);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_faq2015_double_ability_addition": {
          const ledger = new pf1eNextEngine.BonusLedger([
            { target: "ac", value: 5, bonusType: "untyped", sourceTag: "paladin:dg", sourceLabel: "CHA 1", abilitySource: "cha", abilityDerivation: "untypedAbilityMod" },
            { target: "ac", value: 5, bonusType: "untyped", sourceTag: "oracle:lore", sourceLabel: "CHA 2", abilitySource: "cha", abilityDerivation: "untypedAbilityMod" },
          ]);
          expect(ledger.resolve("ac").total).toBe(5);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_plus4_non_adamantine_vs_hardness": {
          const rSteel = pf1eNextEngine.resolveDamage(
            { parts: [{ label: "Sword", amount: 15, damageType: "slashing" }], enhancementBonus: 4, isActualAdamantine: false },
            { hardness: 10 },
          );
          const rAdam = pf1eNextEngine.resolveDamage(
            { parts: [{ label: "Sword", amount: 15, damageType: "slashing" }], enhancementBonus: 0, traits: ["adamantine"], isActualAdamantine: true },
            { hardness: 10 },
          );
          expect(rSteel.finalHpDamage).toBe(5);
          expect(rAdam.finalHpDamage).toBe(15);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_archetype_feature_collision": {
          let st = pf1eNextUx.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
          st = pf1eNextUx.selectClass(st, "alchemist", 6);
          st = pf1eNextUx.toggleArchetype(st, "archetype:alchemist:beastmorph");
          st = pf1eNextUx.toggleArchetype(st, "archetype:alchemist:grenadier");
          const vm = pf1eNextUx.prepareCharacterBuilderContext(st);
          expect(vm.archetypeDiff.hasConflicts).toBe(true);
          expect(vm.canFinalize).toBe(false);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_non_magical_vs_incorporeal": {
          const rMundane = pf1eNextEngine.resolveDamage(
            { parts: [{ label: "Sword", amount: 10, damageType: "slashing" }], enhancementBonus: 0, isMagical: false },
            { incorporeal: true },
          );
          const rMagic = pf1eNextEngine.resolveDamage(
            { parts: [{ label: "Sword", amount: 10, damageType: "slashing" }], enhancementBonus: 1, isMagical: true },
            { incorporeal: true },
          );
          const rGhost = pf1eNextEngine.resolveDamage(
            { parts: [{ label: "Sword", amount: 10, damageType: "slashing" }], enhancementBonus: 1, traits: ["ghostTouch"], isMagical: true },
            { incorporeal: true },
          );
          expect(rMundane.finalHpDamage).toBe(0);
          expect(rMagic.finalHpDamage).toBe(5);
          expect(rGhost.finalHpDamage).toBe(10);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_vulnerability_before_er": {
          const r = pf1eNextEngine.resolveDamage(
            { parts: [{ label: "Fireball", amount: 20, damageType: "fire" }] },
            { energyResistance: [{ energyType: "fire", value: 10 }], energyVulnerability: ["fire"] },
          );
          expect(r.finalHpDamage).toBe(20);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        case "trap_light_weapon_no_15x_2h": {
          const strikes = pf1eNextCombat.buildUnifiedStrikes(
            {
              actorId: "t-light",
              level: 4,
              bab: 4,
              size: "med",
              abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 0, cha: 0 },
              rulesetVariant: "paizo_1pp",
            },
            [{
              id: "shortsword",
              name: "Shortsword",
              type: "weapon",
              weaponSubtype: "light",
              equipped: true,
              proficient: true,
              held: "2h",
              damageDice: "1d6",
              damageTypes: ["piercing"],
              critRange: 19,
              critMultiplier: 2,
            }],
          );
          const sword = strikes.find((s) => s.sourceItemId === "shortsword");
          expect(sword?.damageParts[0]?.flat).toBe(4);
          handledTrapIds.add(trap.trap_id);
          break;
        }
        default:
          throw new Error(`Unhandled negative trap in proof-oracle.json: ${trap.trap_id}`);
      }
    }

    expect(handledTrapIds.size).toBe(PROOF_ORACLE.negative_traps.length);
  });
});

describe("F3.3 — Offline Pure-TS Replay of All 18 Wave-C Overlap Golden Vectors (proof-oracle.json)", () => {
  it("replays all 18 exported overlap_golden_vectors across all 8 overlap families with 100% MATCH", () => {
    const seenFamilies = new Set<string>();
    const failures: string[] = [];

    for (const vec of PROOF_ORACLE.overlap_golden_vectors) {
      expect(vec.original_book_verified, String(vec.caseId)).toBe(false);
      seenFamilies.add(String(vec.family));

      const verdict = evaluateCasePureTs(vec, PURE_TS_NS) as PureTsVerdict;
      if (verdict.status !== "MATCH") {
        failures.push(
          `${String(vec.caseId)} (${String(vec.family)}): ${verdict.status} ${JSON.stringify(verdict.mismatches)}`,
        );
      }
    }

    expect(failures, failures.join("\n")).toEqual([]);
    for (const fam of OVERLAP_ORACLE_FAMILIES) {
      expect(seenFamilies.has(fam), `Missing overlap family ${fam}`).toBe(true);
    }
  });
});

describe("F3.4 — Offline Pure-TS Replay of All 320 Frozen 16-Family Oracle Vectors", () => {
  it("replays all 320 deterministic vectors across all 16 families with zero local paths and 100% MATCH", () => {
    const raw = fs.readFileSync(FROZEN_CORPUS_PATH, "utf8");
    expect(raw.includes("/Users/")).toBe(false);
    expect(raw.includes("C:\\")).toBe(false);

    const lines = raw.split("\n").filter((l) => l.trim().length > 0);
    expect(lines.length).toBeGreaterThanOrEqual(320);

    const familyCounts = new Map<string, number>();
    const failures: string[] = [];

    for (const line of lines) {
      const rec = JSON.parse(line) as {
        readonly caseId: string;
        readonly family: string;
        readonly original_book_verified: boolean;
      };
      expect(rec.original_book_verified, rec.caseId).toBe(false);
      familyCounts.set(rec.family, (familyCounts.get(rec.family) ?? 0) + 1);

      const verdict = evaluateCasePureTs(rec, PURE_TS_NS) as PureTsVerdict;
      if (verdict.status !== "MATCH") {
        failures.push(
          `${rec.caseId} (${rec.family}): ${verdict.status} mismatches=${JSON.stringify(verdict.mismatches)} gaps=${JSON.stringify(verdict.gaps)}`,
        );
      }
    }

    expect(failures, `Frozen corpus divergences (${failures.length}):\n${failures.slice(0, 10).join("\n")}`).toEqual([]);

    for (const fam of SUPPORTED_ORACLE_FAMILIES) {
      expect(familyCounts.get(fam) ?? 0, `Family ${fam} missing from frozen corpus`).toBeGreaterThanOrEqual(20);
    }
  });
});
