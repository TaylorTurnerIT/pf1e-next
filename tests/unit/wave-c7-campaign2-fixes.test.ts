import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as engine from "../../module/engine/index";
import * as combat from "../../module/combat-next/index";
import * as rules from "../../module/rules/index";
import * as ux from "../../module/ux-next/index";
// @ts-expect-error ESM differential evaluator module has no .d.ts declaration
import { evaluateCasePureTs } from "../../tools/differential-fuzzer/evaluators.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const realTraitRules = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "packs/next-overrides/compiled_trait_rules.json"), "utf8"),
) as rules.CompiledTraitRulesPack;
const realTraitIndex = rules.createCompiledRuleIndex({ traitRules: realTraitRules });
const pf1eNextNs = { engine, combat, rules, ux };
const pf1eNextWithTraitsNs = {
  engine,
  combat,
  rules: {
    ...rules,
    getDefaultCompiledRuleIndex: () => realTraitIndex,
  },
  ux,
};

describe("Wave C7-A3 — Campaign-2 Differential Fuzz Fixes & Unimplemented Gaps", () => {
  describe("1. Character trait vs racial trait lookup isolation (Irrepressible / Wanderlust)", () => {
    it("accepts a valid character trait and rejects a Halfling racial trait ID in selectedCharacterTraitIds", () => {
      const validCharTrait = realTraitIndex.getAllCompiledTraits().find((t) => t.category === "faith");
      expect(validCharTrait).toBeDefined();

      let okState = ux.createCharacterBuilderState({
        selectedCharacterTraitIds: [validCharTrait!.traitId],
      });
      okState = ux.selectClass(okState, "fighter", 1, { mode: "replace", index: realTraitIndex });
      const okCtx = ux.prepareCharacterBuilderContext(okState, realTraitIndex);
      expect(okCtx.characterTraitValidation.legal).toBe(true);

      // Halfling racial trait sharing a character-trait name MUST fail closed if passed as a character trait.
      let badState = ux.createCharacterBuilderState({
        selectedCharacterTraitIds: ["racial_trait:halfling:irrepressible:1amhsw"],
      });
      badState = ux.selectClass(badState, "fighter", 1, { mode: "replace", index: realTraitIndex });
      const badCtx = ux.prepareCharacterBuilderContext(badState, realTraitIndex);
      expect(badCtx.characterTraitValidation.legal).toBe(false);
      expect(badCtx.characterTraitValidation.unknownCategoryTraitIds).toContain(
        "racial_trait:halfling:irrepressible:1amhsw",
      );

      // Passing a racial-trait-only name ("Adaptable Luck", absent from traits[], present in racialTraits[]) MUST also fail closed!
      let badNameState = ux.createCharacterBuilderState({
        selectedCharacterTraitIds: ["Adaptable Luck"],
      });
      badNameState = ux.selectClass(badNameState, "fighter", 1, { mode: "replace", index: realTraitIndex });
      const badNameCtx = ux.prepareCharacterBuilderContext(badNameState, realTraitIndex);
      expect(badNameCtx.characterTraitValidation.legal).toBe(false);
      expect(badNameCtx.characterTraitValidation.unknownCategoryTraitIds).toContain("Adaptable Luck");
    });

    it("does not misclassify Irrepressible or Wanderlust as general-category character traits in differential legality eval", () => {
      // Wave 4B (#22.6 / #6.12): Irrepressible (faith) & Wanderlust (social) now emit cleanly as character traits
      // alongside the distinct Halfling racial traits, with exact non-general categories.
      expect(
        realTraitIndex.getAllCompiledTraits().some((t) => t.name === "Irrepressible" && t.category === "faith"),
      ).toBe(true);
      expect(
        realTraitIndex.getAllCompiledTraits().some((t) => t.name === "Wanderlust" && t.category === "social"),
      ).toBe(true);
      expect(realTraitIndex.getAllCompiledRacialTraits().some((t) => t.name === "Irrepressible")).toBe(true);
      expect(realTraitIndex.getAllCompiledRacialTraits().some((t) => t.name === "Wanderlust")).toBe(true);

      const rec = {
        family: "legality",
        subfamily: "legal_archetype",
        original_book_verified: false,
        input: {
          name: "Test_Irrepressible_Wanderlust",
          level: 6,
          ruleset: "paizo_1pp",
          useElephantInTheRoom: false,
          useFractionalBonuses: false,
          classLevels: { "class:rogue": 6 },
          classProgression: Array(6).fill("class:rogue"),
          race: "Halfling",
          alignment: "CG",
          baseAbilities: { str: 14, dex: 16, con: 12, int: 10, wis: 12, cha: 12 },
          archetypes: [],
          traits: ["Irrepressible", "Wanderlust"],
          alternateRacialTraits: [],
          feats: [],
          pinnedFeatLevels: {},
          items: [],
          metamagicClaims: [],
        },
        expected: {
          z3Status: "PROVEN_LEGAL",
          unsatAxiomIds: [],
        },
      };
      const verdict = evaluateCasePureTs(rec, pf1eNextWithTraitsNs);
      expect(verdict.status).toBe("MATCH");
      expect(verdict.mismatches).toEqual([]);
    });
  });

  describe("2. Undead negative-energy healing polarity (Bestiary p. 316)", () => {
    it("heals undead on incoming negative energy (including creatureTypes and save-for-half)", () => {
      const byFlag = engine.resolveDamage(
        { parts: [{ amount: 24, damageType: "negative" }], isSpellOrSupernatural: true },
        { isUndead: true },
      );
      expect(byFlag.finalHpDamage).toBe(0);
      expect(byFlag.healedUndead).toBe(true);
      expect(byFlag.healedAmount).toBe(24);

      const byType = engine.resolveDamage(
        {
          parts: [{ amount: 25, damageType: "negative" }],
          isSpellOrSupernatural: true,
          save: { saveType: "will", saveEffect: "half", result: "pass" },
        },
        { creatureTypes: ["Undead"] },
      );
      expect(byType.finalHpDamage).toBe(0);
      expect(byType.healedUndead).toBe(true);
      expect(byType.healedAmount).toBe(12);
    });

    it("damages living creatures on negative energy and does not heal undead on positive energy", () => {
      const livingNeg = engine.resolveDamage(
        { parts: [{ amount: 24, damageType: "negative" }], isSpellOrSupernatural: true },
        { isUndead: false, creatureTypes: ["humanoid"] },
      );
      expect(livingNeg.finalHpDamage).toBe(24);
      expect(livingNeg.healedUndead).toBe(false);
      expect(livingNeg.healedAmount).toBe(0);

      const undeadPos = engine.resolveDamage(
        { parts: [{ amount: 18, damageType: "positive" }], isSpellOrSupernatural: true },
        { isUndead: true },
      );
      expect(undeadPos.finalHpDamage).toBe(18);
      expect(undeadPos.healedUndead).toBe(false);
      expect(undeadPos.healedAmount).toBe(0);
    });

    it("evaluates undead negative energy in differential combat_spell without UNIMPLEMENTED_GAP", () => {
      const rec = {
        family: "combat_spell",
        subfamily: "energy_resist_vuln",
        caseId: "c7a_undead_neg",
        original_book_verified: false,
        input: {
          kind: "energy_resist_vuln",
          rawDamage: 24,
          damageType: "negative",
          energyResist: [],
          energyImmune: [],
          energyVulnerable: [],
          targetType: "undead",
          targetMaxHp: 100,
          targetStartHp: 94,
        },
        expected: {
          kind: "energy_resist_vuln",
          damageDealt: 0,
          targetEndHp: 100,
          healedUndead: true,
          effectiveResistance: 0,
        },
      };
      const verdict = evaluateCasePureTs(rec, pf1eNextNs);
      expect(verdict.status).toBe("MATCH");
      expect(verdict.gaps).toEqual([]);
    });
  });

  describe("3. Fractional multiclass BAB & Base Saves (PU p. 96)", () => {
    it("computes exact integer rational BAB and single +2 good-save bonus in CharacterBuilder", () => {
      const index = rules.getDefaultCompiledRuleIndex();

      const zeroMods = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

      // Rogue 1 / Cleric 1 / Bard 1 -> Fractional BAB: 9/12 + 9/12 + 9/12 = 27/12 -> 2 (Standard: 0)
      let fracBab = ux.createCharacterBuilderState({ useFractionalBaseBonuses: true });
      fracBab = ux.setAbilityScores(fracBab, zeroMods);
      fracBab = ux.selectClass(fracBab, "rogue", 1, { mode: "replace", index });
      fracBab = ux.selectClass(fracBab, "cleric", 1, { mode: "set", index });
      fracBab = ux.selectClass(fracBab, "bard", 1, { mode: "set", index });
      const fracBabCtx = ux.prepareCharacterBuilderContext(fracBab, index);
      expect(fracBabCtx.summary.bab).toBe(2);

      // Standard comparison -> BAB 0
      let stdBab = ux.createCharacterBuilderState({ useFractionalBaseBonuses: false });
      stdBab = ux.setAbilityScores(stdBab, zeroMods);
      stdBab = ux.selectClass(stdBab, "rogue", 1, { mode: "replace", index });
      stdBab = ux.selectClass(stdBab, "cleric", 1, { mode: "set", index });
      stdBab = ux.selectClass(stdBab, "bard", 1, { mode: "set", index });
      expect(ux.prepareCharacterBuilderContext(stdBab, index).summary.bab).toBe(0);

      // Fighter 1 / Paladin 1 / Barbarian 1 -> Fractional Fort: 3/6+3/6+3/6 + 2 = 3 (Standard: 6)
      let fracSave = ux.createCharacterBuilderState({ useFractionalBaseBonuses: true });
      fracSave = ux.setAbilityScores(fracSave, zeroMods);
      fracSave = ux.selectClass(fracSave, "fighter", 1, { mode: "replace", index });
      fracSave = ux.selectClass(fracSave, "paladin", 1, { mode: "set", index });
      fracSave = ux.selectClass(fracSave, "barbarian", 1, { mode: "set", index });
      const fracSaveCtx = ux.prepareCharacterBuilderContext(fracSave, index);
      expect(fracSaveCtx.summary.fort).toBe(3);

      // Exact rational boundary: Wizard 1 / Fighter 1 / Rogue 1 (no flexible bonus) -> 2 + floor((2+3+2)/6) = 3
      let thirdBoundary = ux.createCharacterBuilderState({ useFractionalBaseBonuses: true });
      thirdBoundary = ux.setAbilityScores(thirdBoundary, zeroMods);
      thirdBoundary = ux.selectClass(thirdBoundary, "wizard", 1, { mode: "replace", index });
      thirdBoundary = ux.selectClass(thirdBoundary, "fighter", 1, { mode: "set", index });
      thirdBoundary = ux.selectClass(thirdBoundary, "rogue", 1, { mode: "set", index });
      const thirdCtx = ux.prepareCharacterBuilderContext(thirdBoundary, index);
      expect(thirdCtx.summary.fort).toBe(3); // 2 + floor((2+3+2)/6) = 3
      expect(thirdCtx.summary.ref).toBe(3);
      expect(thirdCtx.summary.will).toBe(3);

      // Differential derived_sheet evaluates fractional multiclass with MATCH (zero UNIMPLEMENTED_GAP)
      const rec = {
        family: "derived_sheet",
        subfamily: "fractional_multiclass",
        caseId: "c7a_frac_multi",
        original_book_verified: false,
        input: {
          name: "FracTest",
          level: 3,
          classLevels: { "class:rogue": 1, "class:cleric": 1, "class:bard": 1 },
          useFractionalBonuses: true,
          race: "Human",
          size: "Medium",
          sizeAcMod: 0,
          sizeCmbMod: 0,
          baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
          racialAbilityBonuses: {},
          levelUpBumps: {},
          gearAbilityBonuses: {},
          inherentBonuses: {},
          armorBonus: 0,
          shieldBonus: 0,
          armorMaxDex: null,
          bonuses: [],
          activeBuffs: [],
          inAmf: false,
        },
        expected: {
          preGearAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
          finalAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
          bab: 2,
          baseSaves: { fort: 3, ref: 3, will: 3 },
          totalSaves: { fort: 3, ref: 3, will: 3 },
          cloakResistance: 0,
          ringDeflection: 0,
          amuletNaturalArmor: 0,
          indomitableFaith: 0,
          luckSaves: 0,
          ac: 10,
          touchAc: 10,
          flatFootedAc: 10,
          cmb: 2,
          cmd: 12,
          amfSuppressedCount: 0,
          amfSurvivedCount: 0,
        },
      };
      const verdict = evaluateCasePureTs(rec, pf1eNextNs);
      expect(verdict.status).toBe("MATCH");
      expect(verdict.gaps).toEqual([]);
    });
  });

  describe("4. DR enhancement bypass, Metamagic rod applicability & Swarm/Incorporeal parity", () => {
    it("enforces metamagic_slot_rod legality for feat+reducer, rejects inapplicable Lesser rod on L9 Shades, and blocks slot > 9", () => {
      // RAW (CRB p. 536; Wave 1 unmasked metamagic_slot_rod): attempting a Lesser Metamagic Rod (max L3)
      // on 9th-level Shades MUST be illegal (ROD_LEVEL_CAP_EXCEEDED), even with a covering trait reducer.
      const illegalWrongTierRod = {
        family: "combat_spell",
        subfamily: "metamagic_slot_rod",
        original_book_verified: false,
        input: {
          kind: "metamagic_slot_rod",
          spellKey: "shades",
          originalSpellLevel: 9,
          solidShadows: true,
          metamagicReducer: 1,
          metamagicRod: true,
          metamagicRodTier: "lesser",
          metamagicRodCharges: 2,
          rodsAttemptedCount: 1,
          rodUsed: null,
          claimedEffectiveSlot: 9,
          metamagicFeats: ["Solid Shadows"],
          metamagicAdjustments: [1],
        },
        expected: {
          kind: "metamagic_slot_rod",
          effectiveSlotLevel: 9,
          rodApplies: false,
          multipleRodsBlocked: false,
          z3Status: "PROVEN_ILLEGAL_UNSAT",
          unsatAxiomIds: ["A_METAMAGIC_04"],
        },
      };
      expect(evaluateCasePureTs(illegalWrongTierRod, pf1eNextNs).status).toBe("MATCH");

      // Owning the Solid Shadows feat + Magical Lineage reducer (no rod attempted) is legal at slot 9.
      const legalFeatWithReducer = {
        ...illegalWrongTierRod,
        input: {
          ...illegalWrongTierRod.input,
          metamagicRod: false,
          metamagicRodTier: null,
          metamagicRodCharges: 0,
          rodsAttemptedCount: 0,
        },
        expected: {
          ...illegalWrongTierRod.expected,
          z3Status: "PROVEN_LEGAL",
          unsatAxiomIds: [],
        },
      };
      expect(evaluateCasePureTs(legalFeatWithReducer, pf1eNextNs).status).toBe("MATCH");

      // Without reducer, shades + Solid Shadows hits slot 10 and MUST stay illegal.
      const illegalNoReducer = {
        ...legalFeatWithReducer,
        input: { ...legalFeatWithReducer.input, metamagicReducer: 0, claimedEffectiveSlot: 10 },
        expected: {
          ...legalFeatWithReducer.expected,
          effectiveSlotLevel: 10,
          z3Status: "PROVEN_ILLEGAL_UNSAT",
          unsatAxiomIds: ["A_METAMAGIC_01"],
        },
      };
      expect(evaluateCasePureTs(illegalNoReducer, pf1eNextNs).status).toBe("MATCH");
    });

    it("applies 50% incorporeal damage and bypasses weapon immunity for non-force spells vs Diminutive swarms", () => {
      const spellVsSwarm = engine.resolveDamage(
        {
          parts: [{ amount: 35, damageType: "piercing" }],
          traits: ["ghostTouch"],
          isSpellOrSupernatural: true,
        },
        { swarmSize: "diminutive", incorporeal: true },
      );
      expect(spellVsSwarm.finalHpDamage).toBe(35);

      const nonForceSpellIncorp = engine.resolveDamage(
        {
          parts: [{ amount: 14, damageType: "slashing" }],
          isSpellOrSupernatural: true,
        },
        { incorporeal: true },
      );
      expect(nonForceSpellIncorp.finalHpDamage).toBe(7);

      // Mundane weapon attack MUST stay 0 against Fine/Diminutive swarm and incorporeal targets.
      const weaponVsSwarm = engine.resolveDamage(
        {
          parts: [{ amount: 37, damageType: "bludgeoning" }],
          isSpellOrSupernatural: false,
          isWeaponAttack: true,
        },
        { swarmSize: "diminutive" },
      );
      expect(weaponVsSwarm.finalHpDamage).toBe(0);
    });
  });
});
