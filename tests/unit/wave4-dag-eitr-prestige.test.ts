import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  EITR_FEAT_ALIASES,
  checkFeatPrerequisites,
  computeAutoGrantedProficienciesAndFeats,
  computeClassFeaturesForBuild,
  computeEffectiveFighterLevel,
  parseAlignmentRequirement,
  resolveClassFeaturesWithArchetypes,
  validateFeatSchedule,
  type ActorPrerequisiteState,
  type FeatDefinition,
} from "../../module/engine/prerequisite-dag";
import type { ArchetypeReplaceRule, RollContext } from "../../module/engine/types";
import {
  EITR_EXCLUSIVE_FEAT_IDS,
  EITR_FEAT_CATALOG,
  buildEitrSyntheticRules,
  checkEitrFeatLegality,
  evaluateEitrActorCapabilities,
  validateEitrFeatSchedule,
} from "../../module/rules/eitr-ruleset";
import {
  PRESTIGE_CLASS_CATALOG,
  computeFractionalBaseBonuses,
  evaluatePrestigeClassProgression,
} from "../../module/rules/prestige-and-fractional";
import {
  evaluateArchetypeReplacements,
  validateRuleElement as validateArchetypeReplace,
} from "../../module/rules/elements/archetype-replace";
import {
  COMPILED_PACK_FILENAMES,
  createCompiledRuleIndex,
  toFeatDefinition,
  type CompiledFeatsPrereqsPack,
  type CompiledTraitRulesPack,
} from "../../module/rules/compiled-index";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const OVERRIDES_DIR = path.join(REPO_ROOT, "packs/next-overrides");

const EMPTY_CTX: RollContext = {
  options: new Set<string>(),
  values: new Map<string, number | string>(),
};

function makeState(overrides: Partial<ActorPrerequisiteState> = {}): ActorPrerequisiteState {
  return {
    rulesetVariant: "paizo_1pp",
    characterLevel: 8,
    bab: 8,
    alignment: "N",
    abilities: { str: 16, dex: 16, con: 14, int: 14, wis: 14, cha: 14 },
    classLevels: { fighter: 8 },
    skillRanks: {},
    ownedFeats: [],
    ...overrides,
  };
}

describe("Wave 4B — Prerequisite DAG, EitR 2021, Prestige Classes, ArchetypeReplace & Pack Compiler", () => {
  /* ------------------------------------------------------------------------ */
  /*  1. Prerequisite DAG Hardening                                           */
  /* ------------------------------------------------------------------------ */
  describe("1. prerequisite-dag.ts hardening", () => {
    it("enforces validateFeatSchedule bounds (1..20), duplicate non-repeatable rejection, distinct choices & ruleset-scoped cycles/topo sort", () => {
      const toughness: FeatDefinition = {
        id: "feat:toughness",
        name: "Toughness",
        prerequisites: [],
      };
      const weaponFocus: FeatDefinition = {
        id: "feat:weapon_focus",
        name: "Weapon Focus",
        repeatable: true,
        requiresDistinctChoice: true,
        prerequisites: [],
      };
      const stateAt = (lvl: number, prior: readonly string[]) =>
        makeState({ characterLevel: Math.max(1, lvl), bab: Math.max(1, lvl), ownedFeats: prior });

      // Negative: duplicate non-repeatable Toughness rejected
      const dupNonRep = validateFeatSchedule(
        [
          { feat: toughness, takenLevel: 1 },
          { feat: toughness, takenLevel: 3 },
        ],
        stateAt,
      );
      expect(dupNonRep.legal).toBe(false);
      expect(dupNonRep.results[1]?.missingPrerequisites.some((m) => m.includes("Duplicate non-repeatable"))).toBe(true);

      // Negative: duplicate choice or empty choice on requiresDistinctChoice rejected
      const dupChoice = validateFeatSchedule(
        [
          { feat: weaponFocus, takenLevel: 1, choiceValue: "longsword" },
          { feat: weaponFocus, takenLevel: 3, choiceValue: "Longsword" },
        ],
        stateAt,
      );
      expect(dupChoice.legal).toBe(false);

      const emptyChoice = validateFeatSchedule(
        [{ feat: weaponFocus, takenLevel: 1, choiceValue: "   " }],
        stateAt,
      );
      expect(emptyChoice.legal).toBe(false);

      // Positive: distinct non-empty choices accepted
      const okChoices = validateFeatSchedule(
        [
          { feat: weaponFocus, takenLevel: 1, choiceValue: "longsword" },
          { feat: weaponFocus, takenLevel: 3, choiceValue: "dagger" },
        ],
        stateAt,
      );
      expect(okChoices.legal).toBe(true);

      // Negative: takenLevel out of 1..20 bounds rejected
      expect(validateFeatSchedule([{ feat: toughness, takenLevel: 0 }], stateAt).legal).toBe(false);
      expect(validateFeatSchedule([{ feat: toughness, takenLevel: 21 }], stateAt).legal).toBe(false);
      expect(validateFeatSchedule([{ feat: toughness, takenLevel: 20 }], stateAt).legal).toBe(true);

      // Ruleset-scoped cycle detection: cycle ONLY in eitrPrerequisites detected under eitr_2021, not 1PP
      const featX: FeatDefinition = {
        id: "feat:test_x",
        name: "Test X",
        prerequisites: [],
        eitrPrerequisites: [{ kind: "feat", featId: "feat:test_y" }],
      };
      const featY: FeatDefinition = {
        id: "feat:test_y",
        name: "Test Y",
        prerequisites: [{ kind: "feat", featId: "feat:test_x" }],
        eitrPrerequisites: [{ kind: "feat", featId: "feat:test_x" }],
      };
      const cyc1pp = validateFeatSchedule(
        [
          { feat: featX, takenLevel: 1 },
          { feat: featY, takenLevel: 1 },
        ],
        (lvl, prior) => makeState({ rulesetVariant: "paizo_1pp", characterLevel: lvl, ownedFeats: prior }),
      );
      expect(cyc1pp.hasCycle).toBe(false);
      expect(cyc1pp.legal).toBe(true);

      const cycEitr = validateFeatSchedule(
        [
          { feat: featX, takenLevel: 1 },
          { feat: featY, takenLevel: 1 },
        ],
        (lvl, prior) => makeState({ rulesetVariant: "eitr_2021", characterLevel: lvl, ownedFeats: prior }),
      );
      expect(cycEitr.hasCycle).toBe(true);
      expect(cycEitr.legal).toBe(false);

      // Ruleset-scoped Kahn topo sort: PBS + Precise Shot at L1 flips cleanly between 1PP and EitR!
      const pbs = EITR_FEAT_CATALOG["feat:point_blank_shot"]!;
      const ps = EITR_FEAT_CATALOG["feat:precise_shot"]!;
      const sameLvl1pp = validateFeatSchedule(
        [
          { feat: ps, takenLevel: 1 },
          { feat: pbs, takenLevel: 1 },
        ],
        (lvl, prior) => makeState({ rulesetVariant: "paizo_1pp", characterLevel: lvl, ownedFeats: prior }),
      );
      expect(sameLvl1pp.legal).toBe(true);

      const sameLvlEitr = validateFeatSchedule(
        [
          { feat: pbs, takenLevel: 1 },
          { feat: ps, takenLevel: 1 },
        ],
        (lvl, prior) => makeState({ rulesetVariant: "eitr_2021", characterLevel: lvl, ownedFeats: prior }),
      );
      expect(sameLvlEitr.legal).toBe(true);
    });

    it("parses alignment requirements with word-boundary masking, negation intersection, OR union & fail-closed behavior", () => {
      expect([...parseAlignmentRequirement("Good alignment")].sort()).toEqual(["CG", "LG", "NG"]);
      expect([...parseAlignmentRequirement("Evil alignment")].sort()).toEqual(["CE", "LE", "NE"]);
      expect([...parseAlignmentRequirement("Lawful alignment")].sort()).toEqual(["LE", "LG", "LN"]);
      expect([...parseAlignmentRequirement("Lawful Evil alignment")].sort()).toEqual(["LE"]);
      // Conjunctive negation intersection (MUST exclude CN and CE!)
      expect([...parseAlignmentRequirement("non-good, non-chaotic")].sort()).toEqual(["LE", "LN", "N", "NE"]);
      expect([...parseAlignmentRequirement("non-good, non-chaotic alignment")].sort()).toEqual(["LE", "LN", "N", "NE"]);
      // Disjunctive Oxford-comma OR union
      expect([...parseAlignmentRequirement("lawful good, neutral good, or chaotic good")].sort()).toEqual([
        "CG",
        "LG",
        "NG",
      ]);
      expect([...parseAlignmentRequirement("lawful neutral, neutral, or chaotic neutral alignment")].sort()).toEqual([
        "CN",
        "LN",
        "N",
      ]);
      // Fail-closed on unparsed gibberish
      expect(parseAlignmentRequirement("unrecognized_gibberish_alignment").size).toBe(0);
    });

    it("grants Simple Weapons to Rogue/Unchained Rogue/Ninja/Assassin and universal Unarmed Strike proficiency", () => {
      const simpleFeat: FeatDefinition = {
        id: "test:simple",
        name: "Simple Req",
        prerequisites: [{ kind: "proficiency", proficiency: "weapon:dagger" }],
      };
      const unarmedFeat: FeatDefinition = {
        id: "test:unarmed",
        name: "Unarmed Req",
        prerequisites: [{ kind: "proficiency", proficiency: "weapon:unarmed_strike" }],
      };

      for (const cls of ["rogue", "unchained_rogue", "ninja", "assassin"]) {
        expect(
          checkFeatPrerequisites(simpleFeat, makeState({ classLevels: { [cls]: 5 }, bab: 3 })).legal,
          `${cls} should have simple weapon proficiency`,
        ).toBe(true);
      }
      expect(checkFeatPrerequisites(unarmedFeat, makeState({ classLevels: { wizard: 5 }, bab: 2 })).legal).toBe(true);
      expect(checkFeatPrerequisites(unarmedFeat, makeState({ classLevels: { druid: 5 }, bab: 3 })).legal).toBe(true);
    });

    it("bridges Unchained archetypes, detects short-vs-namespaced & orphan conflicts, and enforces class equivalences & Druid/Ranger bond gating", () => {
      // Unchained Rogue bridged to base rogue archetype
      const knifeMaster: ArchetypeReplaceRule = {
        key: "ArchetypeReplace",
        id: "archetype:rogue:knife-master",
        baseClassTag: "rogue",
        replaces: [{ featureTag: "trapfinding" }],
        alters: [],
        adds: [{ uuid: "Compendium.pf1-next.class-abilities.Item.sneak-stab", featureTag: "sneak_stab", level: 1 }],
      };
      const uRogueRes = computeClassFeaturesForBuild({ unchained_rogue: 3 }, [knifeMaster]);
      expect(uRogueRes.conflicts).toEqual([]);
      expect(uRogueRes.activeFeatures.has("trapfinding")).toBe(false);
      expect(uRogueRes.activeFeatures.has("sneak_stab")).toBe(true);

      // Short vs namespaced feature tag collision detected
      const archA: ArchetypeReplaceRule = {
        key: "ArchetypeReplace",
        id: "arch-a",
        baseClassTag: "druid",
        replaces: [{ featureTag: "wild_shape" }],
        alters: [],
        adds: [],
      };
      const archB: ArchetypeReplaceRule = {
        key: "ArchetypeReplace",
        id: "arch-b",
        baseClassTag: "druid",
        replaces: [{ featureTag: "class_feature:druid:wild_shape" }],
        alters: [],
        adds: [],
      };
      const clash = resolveClassFeaturesWithArchetypes(
        { druid: 6 },
        [{ classTag: "druid", featureTag: "class_feature:druid:wild_shape", unlockLevel: 4 }],
        [archA, archB],
      );
      expect(clash.conflicts).toHaveLength(1);

      // Orphan archetype flagged
      const orphan = computeClassFeaturesForBuild({ wizard: 5 }, [knifeMaster]);
      expect(orphan.conflicts.length).toBeGreaterThan(0);

      // Fighter equivalents: Eldritch Knight + Kensai Magus L7 (lvl - 3)
      expect(computeEffectiveFighterLevel({ eldritch_knight: 6, fighter: 2 })).toBe(8);
      expect(computeEffectiveFighterLevel({ magus: 7 }, ["archetype:magus:kensai"])).toBe(4);
      expect(computeEffectiveFighterLevel({ magus: 7 })).toBe(0);

      // Ninja -> Rogue class equivalence
      const rogueFeat: FeatDefinition = {
        id: "test:rogue_lvl",
        name: "Rogue Lvl",
        prerequisites: [{ kind: "class-level", classTag: "rogue", minLevel: 4 }],
      };
      expect(checkFeatPrerequisites(rogueFeat, makeState({ classLevels: { ninja: 4 }, bab: 3 })).legal).toBe(true);

      // Brawler's Cunning (Int 13 for combat feats ONLY) & Swashbuckler Cha-for-Int (combat ONLY)
      const combatInt13: FeatDefinition = {
        id: "feat:combat_expertise",
        name: "Combat Expertise",
        types: ["combat"],
        prerequisites: [{ kind: "ability", ability: "int", min: 13 }],
      };
      const nonCombatInt13: FeatDefinition = {
        id: "test:non_combat_int13",
        name: "Scholarly Lore",
        types: ["general"],
        prerequisites: [{ kind: "ability", ability: "int", min: 13 }],
      };
      const lowIntBrawler = makeState({
        classLevels: { brawler: 2 },
        bab: 2,
        abilities: { str: 16, dex: 14, con: 14, int: 8, wis: 10, cha: 8 },
      });
      expect(checkFeatPrerequisites(combatInt13, lowIntBrawler).legal).toBe(true);
      expect(checkFeatPrerequisites(nonCombatInt13, lowIntBrawler).legal).toBe(false);

      const highChaSwash = makeState({
        classLevels: { swashbuckler: 2 },
        bab: 2,
        abilities: { str: 12, dex: 16, con: 14, int: 8, wis: 10, cha: 16 },
      });
      expect(checkFeatPrerequisites(combatInt13, highChaSwash).legal).toBe(true);
      expect(checkFeatPrerequisites(nonCombatInt13, highChaSwash).legal).toBe(false);

      // Cross-equivalences: Brawler -> flurry_of_blows, Skald -> bardic_performance & rage, Panache <-> Grit
      const brawlerFeatures = computeClassFeaturesForBuild({ brawler: 2 }).activeFeatures;
      expect(brawlerFeatures.has("flurry_of_blows")).toBe(true);
      const skaldFeatures = computeClassFeaturesForBuild({ skald: 1 }).activeFeatures;
      expect(skaldFeatures.has("bardic_performance")).toBe(true);
      // ACG p. 49: Skald Raging Song counts as Bardic Performance, NOT Barbarian Rage
      expect(skaldFeatures.has("rage")).toBe(false);
      expect(computeClassFeaturesForBuild({ swashbuckler: 1 }).activeFeatures.has("grit")).toBe(true);
      expect(computeClassFeaturesForBuild({ gunslinger: 1 }).activeFeatures.has("panache")).toBe(true);

      // Antipaladin / Shifter / Samurai unlocks & alignment-scoped channel energy
      expect(computeClassFeaturesForBuild({ antipaladin: 4 }).activeFeatures.has("channel_negative_energy")).toBe(true);
      expect(computeClassFeaturesForBuild({ shifter: 4 }).activeFeatures.has("wild_shape")).toBe(true);
      expect(computeClassFeaturesForBuild({ samurai: 1 }).activeFeatures.has("animal_companion")).toBe(true);

      const negChannelFeat: FeatDefinition = {
        id: "test:neg_ch",
        name: "Neg Channel",
        prerequisites: [{ kind: "class-feature", featureTag: "channel_negative_energy" }],
      };
      expect(checkFeatPrerequisites(negChannelFeat, makeState({ classLevels: { cleric: 1 }, alignment: "LG" })).legal).toBe(false);
      expect(checkFeatPrerequisites(negChannelFeat, makeState({ classLevels: { cleric: 1 }, alignment: "LE" })).legal).toBe(true);

      // Druid/Ranger optional animal_companion gating (default keeps animal_companion; domain/companions disables it)
      const acFeat: FeatDefinition = {
        id: "test:boon_comp",
        name: "Companion Feat",
        prerequisites: [{ kind: "class-feature", featureTag: "animal_companion" }],
      };
      expect(checkFeatPrerequisites(acFeat, makeState({ classLevels: { druid: 1 } })).legal).toBe(true);
      expect(
        checkFeatPrerequisites(acFeat, makeState({ classLevels: { druid: 1 }, druidNatureBondChoice: "domain" })).legal,
      ).toBe(false);
      expect(
        checkFeatPrerequisites(acFeat, makeState({ classLevels: { ranger: 4 }, rangerHuntersBondChoice: "companions" })).legal,
      ).toBe(false);
    });

    it("scopes feat:weapon_proficiency to chosen group, expands EitR weapon groups & auto-grants EitR Deft/Unarmed Combatant", () => {
      // Wizard with EitR Weapon Proficiency (heavy_blades) gets longsword, NOT longbow!
      const longbowFeat: FeatDefinition = {
        id: "test:longbow",
        name: "Longbow Req",
        prerequisites: [{ kind: "proficiency", proficiency: "weapon:longbow" }],
      };
      const longswordFeat: FeatDefinition = {
        id: "test:longsword",
        name: "Longsword Req",
        prerequisites: [{ kind: "proficiency", proficiency: "weapon:longsword" }],
      };
      const wizEitr = makeState({
        rulesetVariant: "eitr_2021",
        classLevels: { wizard: 5 },
        bab: 2,
        ownedFeats: ["feat:weapon_proficiency"],
        ownedFeatChoices: { "feat:weapon_proficiency": ["heavy_blades"] },
      });
      expect(checkFeatPrerequisites(longswordFeat, wizEitr).legal).toBe(true);
      expect(checkFeatPrerequisites(longbowFeat, wizEitr).legal).toBe(false);

      // EitR weapon group expansion in matchesParameterizedFeatPrereq
      const wfLongswordReq: FeatDefinition = {
        id: "test:wf_ls",
        name: "WF Longsword Req",
        prerequisites: [{ kind: "feat", featId: "feat:weapon_focus_longsword" }],
      };
      expect(
        checkFeatPrerequisites(
          wfLongswordReq,
          makeState({
            rulesetVariant: "eitr_2021",
            ownedFeats: ["feat:weapon_focus"],
            ownedFeatChoices: { "feat:weapon_focus": ["heavy_blades"] },
          }),
        ).legal,
      ).toBe(true);

      // Under eitr_2021, Unchained Rogue auto-grants deft_maneuvers (NOT removed weapon_finesse),
      // Monk/Brawler auto-grant unarmed_combatant (NOT removed improved_unarmed_strike)
      const uRogueEitr = computeAutoGrantedProficienciesAndFeats({ unchained_rogue: 1 }, [], "eitr_2021");
      expect(uRogueEitr.autoFeats.has("feat:deft_maneuvers")).toBe(true);
      expect(uRogueEitr.autoFeats.has("feat:weapon_finesse")).toBe(false);
      const monkEitr = computeAutoGrantedProficienciesAndFeats({ unchained_monk: 1 }, [], "eitr_2021");
      expect(monkEitr.autoFeats.has("feat:unarmed_combatant")).toBe(true);
      expect(monkEitr.autoFeats.has("feat:improved_unarmed_strike")).toBe(false);

      // 4 APG maneuvers present in EITR_FEAT_ALIASES
      expect(EITR_FEAT_ALIASES["feat:deft_maneuvers"]).toEqual(
        expect.arrayContaining(["feat:improved_dirty_trick", "feat:improved_reposition", "feat:improved_steal"]),
      );
      expect(EITR_FEAT_ALIASES["feat:powerful_maneuvers"]).toContain("feat:improved_drag");
    });

    it("evaluates all 7 new PrerequisiteClause variants (not-class-feature, caster-level, spell-access, race, base-save, feature-dice, feat-type-count)", () => {
      // not-class-feature
      const amateurGs: FeatDefinition = {
        id: "feat:amateur_gunslinger",
        name: "Amateur Gunslinger",
        prerequisites: [{ kind: "not-class-feature", featureTag: "grit" }],
      };
      expect(checkFeatPrerequisites(amateurGs, makeState({ classLevels: { fighter: 1 } })).legal).toBe(true);
      expect(checkFeatPrerequisites(amateurGs, makeState({ classLevels: { gunslinger: 1 } })).legal).toBe(false);

      // caster-level (excludes Alchemist, honors Master Craftsman for CWI)
      const cwi: FeatDefinition = {
        id: "feat:craft_wondrous_item",
        name: "Craft Wondrous Item",
        prerequisites: [{ kind: "caster-level", min: 3 }],
      };
      expect(checkFeatPrerequisites(cwi, makeState({ classLevels: { alchemist: 5 } })).legal).toBe(false);
      expect(checkFeatPrerequisites(cwi, makeState({ classLevels: { wizard: 3 } })).legal).toBe(true);
      expect(
        checkFeatPrerequisites(
          cwi,
          makeState({
            classLevels: { fighter: 5 },
            ownedFeats: ["feat:master_craftsman"],
            skillRanks: { Craft: 5 },
          }),
        ).legal,
      ).toBe(true);

      // spell-access
      const dispCrit: FeatDefinition = {
        id: "feat:dispelling_critical",
        name: "Dispelling Critical",
        prerequisites: [{ kind: "spell-access", spellName: "dispel magic" }],
      };
      expect(checkFeatPrerequisites(dispCrit, makeState({ castableSpells: [] })).legal).toBe(false);
      expect(checkFeatPrerequisites(dispCrit, makeState({ castableSpells: ["Dispel Magic"] })).legal).toBe(true);

      // race (with Half-Elf & Racial Heritage support)
      const elvenAcc: FeatDefinition = {
        id: "feat:elven_accuracy",
        name: "Elven Accuracy",
        prerequisites: [{ kind: "race", races: ["elf"] }],
      };
      expect(checkFeatPrerequisites(elvenAcc, makeState({ race: "human" })).legal).toBe(false);
      expect(checkFeatPrerequisites(elvenAcc, makeState({ race: "elf" })).legal).toBe(true);
      expect(checkFeatPrerequisites(elvenAcc, makeState({ race: "half-elf" })).legal).toBe(true);
      expect(
        checkFeatPrerequisites(elvenAcc, makeState({ race: "human", ownedFeats: ["feat:racial_heritage_elf"] })).legal,
      ).toBe(true);

      // base-save
      const heroicRec: FeatDefinition = {
        id: "feat:heroic_recovery",
        name: "Heroic Recovery",
        prerequisites: [{ kind: "base-save", save: "fort", min: 4 }],
      };
      expect(checkFeatPrerequisites(heroicRec, makeState({ classLevels: { wizard: 5 } })).legal).toBe(false);
      expect(checkFeatPrerequisites(heroicRec, makeState({ classLevels: { fighter: 4 } })).legal).toBe(true);

      // feature-dice
      const dastardly: FeatDefinition = {
        id: "feat:dastardly_finish",
        name: "Dastardly Finish",
        prerequisites: [{ kind: "feature-dice", feature: "sneak_attack", minDice: 5 }],
      };
      expect(checkFeatPrerequisites(dastardly, makeState({ classLevels: { rogue: 7 } })).legal).toBe(false);
      expect(checkFeatPrerequisites(dastardly, makeState({ classLevels: { rogue: 9 } })).legal).toBe(true);

      // feat-type-count
      const critMastery: FeatDefinition = {
        id: "feat:critical_mastery",
        name: "Critical Mastery",
        prerequisites: [{ kind: "feat-type-count", featType: "critical", minCount: 2 }],
      };
      expect(
        checkFeatPrerequisites(critMastery, makeState({ ownedFeats: ["feat:blinding_critical"] })).legal,
      ).toBe(false);
      expect(
        checkFeatPrerequisites(
          critMastery,
          makeState({ ownedFeats: ["feat:blinding_critical", "feat:staggering_critical"] }),
        ).legal,
      ).toBe(true);
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  2. EitR Ruleset Hardening                                               */
  /* ------------------------------------------------------------------------ */
  describe("2. eitr-ruleset.ts hardening", () => {
    it("blocks Agile Combatant in 1PP, fails closed on unknown/gated EitR feats, and routes schedule checks through validateFeatSchedule", () => {
      expect(EITR_EXCLUSIVE_FEAT_IDS).toContain("feat:agile_combatant");
      expect(
        checkEitrFeatLegality("feat:agile_combatant", makeState({ rulesetVariant: "paizo_1pp" })).legal,
      ).toBe(false);
      expect(
        checkEitrFeatLegality("feat:agile_combatant", makeState({ rulesetVariant: "eitr_2021" })).legal,
      ).toBe(true);

      // Iron Guard requires BAB +6 & Shield Focus -> fails at L1 (never falls back to prerequisites: [])
      expect(
        checkEitrFeatLegality(
          "feat:iron_guard",
          makeState({ rulesetVariant: "eitr_2021", characterLevel: 1, bab: 1, classLevels: { fighter: 1 } }),
        ).legal,
      ).toBe(false);

      // Unknown feat ID fails closed
      expect(
        checkEitrFeatLegality("feat:totally_nonexistent_xyz", makeState({ rulesetVariant: "eitr_2021" })).legal,
      ).toBe(false);

      // validateEitrFeatSchedule enforces firstLevelOnly, duplicate non-repeatable & 1..20 bounds
      const feyFoundling: FeatDefinition = {
        id: "feat:fey_foundling",
        name: "Fey Foundling",
        firstLevelOnly: true,
        prerequisites: [],
      };
      expect(
        validateEitrFeatSchedule(
          [{ feat: feyFoundling, takenLevel: 3 }],
          (lvl, prior) => makeState({ rulesetVariant: "eitr_2021", characterLevel: lvl, ownedFeats: prior }),
        ).legal,
      ).toBe(false);

      expect(
        validateEitrFeatSchedule(
          [
            { feat: EITR_FEAT_CATALOG["feat:dodge"]!, takenLevel: 1 },
            { feat: EITR_FEAT_CATALOG["feat:dodge"]!, takenLevel: 3 },
          ],
          (lvl, prior) => makeState({ rulesetVariant: "eitr_2021", characterLevel: lvl, ownedFeats: prior }),
        ).legal,
      ).toBe(false);
    });

    it("fixes Deft Maneuvers Feint (move action, no +2 CMB/CMD), emits Greater maneuver +2 CMB rules & fixes maneuverNorm === null Dex-to-CMB leak", () => {
      const synth = buildEitrSyntheticRules(
        { bab: 8, ownedFeats: ["Deft Maneuvers", "Greater Trip", "Greater Bull Rush"] },
        "eitr_2021",
      );
      const deftBonus = synth.find((r) => r.id === "eitr-deft-maneuvers-bonus");
      expect(deftBonus).toBeDefined();
      expect(JSON.stringify(deftBonus?.predicate)).not.toContain("maneuver:feint");

      const moveFeint = synth.find((r) => r.id === "eitr-deft-maneuvers-move-feint");
      expect(moveFeint?.key).toBe("RollOption");
      if (moveFeint?.key === "RollOption") {
        expect(moveFeint.option).toBe("self:maneuver:feint-move-action");
        expect(moveFeint.actionCost).toBe("move");
      }

      const greaterTrip = synth.find((r) => r.id === "eitr-greater-trip-cmb");
      expect(greaterTrip?.key).toBe("FlatModifier");
      if (greaterTrip?.key === "FlatModifier") {
        expect(greaterTrip.selector).toBe("cmb");
        expect(greaterTrip.value).toBe(2);
      }

      const greaterBr = synth.find((r) => r.id === "eitr-greater-bull-rush-cmb");
      expect(greaterBr?.key).toBe("FlatModifier");

      // maneuverNorm === null MUST NOT leak weaponUsesDexToCmb: true without Agile Combatant
      const rapierNoManeuver = evaluateEitrActorCapabilities(
        { bab: 6, equippedWeapon: { name: "Rapier", category: "1h", isMelee: true }, ownedFeats: [] },
        "eitr_2021",
      );
      expect(rapierNoManeuver.weaponUsesDexToCmb).toBe(false);

      const rapierTrip = evaluateEitrActorCapabilities(
        { bab: 6, equippedWeapon: { name: "Rapier", category: "1h", isMelee: true }, activeManeuver: "trip", ownedFeats: [] },
        "eitr_2021",
      );
      expect(rapierTrip.weaponUsesDexToCmb).toBe(true);
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  3. Prestige Classes & Fractional Saves                                  */
  /* ------------------------------------------------------------------------ */
  describe("3. prestige-and-fractional.ts RAW corrections", () => {
    it("uses exact CRB p. 375 prestige save formulas when isPrestige is true", () => {
      const ek1 = computeFractionalBaseBonuses([
        { classSlug: "eldritch_knight", level: 1, babRate: "high", fortRate: "good", refRate: "poor", willRate: "poor", isPrestige: true },
      ]);
      expect(ek1.standardSaves).toEqual({ fort: 1, ref: 0, will: 0 });

      const ek10 = computeFractionalBaseBonuses([
        { classSlug: "eldritch_knight", level: 10, babRate: "high", fortRate: "good", refRate: "poor", willRate: "poor", isPrestige: true },
      ]);
      expect(ek10.standardSaves).toEqual({ fort: 5, ref: 3, will: 3 });
    });

    it("enforces corrected prerequisites across Stalwart Defender, Shadowdancer, Chronicler, Dragon Disciple, Evangelist, Loremaster, Arcane Archer, EK, Arcane Trickster, SLAs & EitR", () => {
      // Stalwart Defender Lawful gate
      expect(PRESTIGE_CLASS_CATALOG.stalwart_defender?.prereqs.alignmentConstraint).toBe("lawful");
      expect(
        evaluatePrestigeClassProgression({
          candidate: { bab: 7, alignment: "CG", skillRanks: {}, feats: ["dodge", "endurance", "toughness"], castingClasses: [] },
          advancement: { prestigeClassId: "stalwart_defender", prestigeLevels: 1, boundTargetClasses: [] },
        }).legal,
      ).toBe(false);
      expect(
        evaluatePrestigeClassProgression({
          candidate: { bab: 7, alignment: "LN", skillRanks: {}, feats: ["dodge", "endurance", "toughness"], classLevels: { fighter: 7 }, castingClasses: [] },
          advancement: { prestigeClassId: "stalwart_defender", prestigeLevels: 1, boundTargetClasses: [] },
        }).legal,
      ).toBe(true);

      // Shadowdancer: NO bogus acrobatics: 5; EitR Dodge satisfies Mobility
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 5,
            alignment: "N",
            skillRanks: { perform_dance: 2, stealth: 5 },
            feats: ["combat_reflexes", "dodge"],
            castingClasses: [],
            rulesetVariant: "eitr_2021",
          },
          advancement: { prestigeClassId: "shadowdancer", prestigeLevels: 1, boundTargetClasses: [] },
        }).legal,
      ).toBe(true);

      // Duelist under EitR: Dodge alone satisfies Mobility + universal Weapon Finesse
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 6,
            alignment: "N",
            skillRanks: { acrobatics: 2, perform: 2 },
            feats: ["dodge"],
            castingClasses: [],
            rulesetVariant: "eitr_2021",
          },
          advancement: { prestigeClassId: "duelist", prestigeLevels: 1, boundTargetClasses: [] },
        }).legal,
      ).toBe(true);

      // Pathfinder Chronicler: Linguistics 3 (not 5!)
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 3,
            alignment: "NG",
            skillRanks: { linguistics: 3, perform_oratory: 5, profession_scribe: 5 },
            feats: [],
            castingClasses: [],
          },
          advancement: { prestigeClassId: "pathfinder_chronicler", prestigeLevels: 1, boundTargetClasses: [] },
        }).legal,
      ).toBe(true);

      // Dragon Disciple: accepts Arcanist, rejects prepared Wizard binding
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 2,
            alignment: "N",
            skillRanks: { knowledge_arcana: 5 },
            feats: [],
            castingClasses: [{ classSlug: "arcanist", tradition: "arcane", baseLevels: 5, maxSpellLevel: 2 }],
          },
          advancement: { prestigeClassId: "dragon_disciple", prestigeLevels: 2, boundTargetClasses: ["arcanist"] },
        }).legal,
      ).toBe(true);
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 2,
            alignment: "N",
            skillRanks: { knowledge_arcana: 5 },
            feats: [],
            castingClasses: [
              { classSlug: "sorcerer", tradition: "arcane", baseLevels: 1, maxSpellLevel: 1, isSpontaneous: true },
              { classSlug: "wizard", tradition: "arcane", baseLevels: 5, maxSpellLevel: 3, isSpontaneous: false },
            ],
          },
          advancement: { prestigeClassId: "dragon_disciple", prestigeLevels: 2, boundTargetClasses: ["wizard"] },
        }).legal,
      ).toBe(false);

      // Evangelist: allows martial Aligned Class with 0 casting classes
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 5,
            alignment: "LG",
            skillRanks: {},
            feats: ["deific_obedience"],
            classLevels: { fighter: 5 },
            castingClasses: [],
          },
          advancement: { prestigeClassId: "evangelist", prestigeLevels: 3, boundTargetClasses: ["fighter"] },
        }).legal,
      ).toBe(true);

      // Loremaster: requires 3 metamagic/item-creation + Skill Focus + 7 divination
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 3,
            alignment: "N",
            skillRanks: { knowledge_arcana: 7, knowledge_history: 7 },
            feats: ["empower_spell", "extend_spell", "scribe_scroll", "skill_focus_knowledge_arcana"],
            divinationSpellCount: 7,
            castingClasses: [{ classSlug: "wizard", tradition: "arcane", baseLevels: 7, maxSpellLevel: 4 }],
          },
          advancement: { prestigeClassId: "loremaster", prestigeLevels: 2, boundTargetClasses: ["wizard"] },
        }).legal,
      ).toBe(true);
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 3,
            alignment: "N",
            skillRanks: { knowledge_arcana: 7, knowledge_history: 7 },
            feats: ["empower_spell"],
            divinationSpellCount: 2,
            castingClasses: [{ classSlug: "wizard", tradition: "arcane", baseLevels: 7, maxSpellLevel: 4 }],
          },
          advancement: { prestigeClassId: "loremaster", prestigeLevels: 2, boundTargetClasses: ["wizard"] },
        }).legal,
      ).toBe(false);

      // Arcane Archer: requires Elf/Half-Elf + Weapon Focus (bow)
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 6,
            alignment: "CG",
            race: "human",
            skillRanks: {},
            feats: ["point_blank_shot", "precise_shot", "weapon_focus_longbow"],
            castingClasses: [{ classSlug: "wizard", tradition: "arcane", baseLevels: 1, maxSpellLevel: 1 }],
          },
          advancement: { prestigeClassId: "arcane_archer", prestigeLevels: 2, boundTargetClasses: ["wizard"] },
        }).legal,
      ).toBe(false);
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 6,
            alignment: "CG",
            race: "half-elf",
            skillRanks: {},
            feats: ["point_blank_shot", "precise_shot", "weapon_focus_longbow"],
            castingClasses: [{ classSlug: "wizard", tradition: "arcane", baseLevels: 1, maxSpellLevel: 1 }],
          },
          advancement: { prestigeClassId: "arcane_archer", prestigeLevels: 2, boundTargetClasses: ["wizard"] },
        }).legal,
      ).toBe(true);

      // Arcane Trickster: requires Mage Hand
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 3,
            alignment: "CG",
            skillRanks: { disable_device: 4, escape_artist: 4, knowledge_arcana: 4 },
            feats: [],
            sneakAttackDice: 2,
            castingClasses: [{ classSlug: "wizard", tradition: "arcane", baseLevels: 3, maxSpellLevel: 2 }],
          },
          advancement: { prestigeClassId: "arcane_trickster", prestigeLevels: 2, boundTargetClasses: ["wizard"] },
        }).entryIssues,
      ).toContain("missing_spell:mage_hand");

      // Eldritch Knight: rejects single-weapon MWP (hasAllMartialWeaponProficiency: false)
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 3,
            alignment: "N",
            skillRanks: {},
            feats: ["martial_weapon_proficiency_longsword"],
            hasAllMartialWeaponProficiency: false,
            castingClasses: [{ classSlug: "wizard", tradition: "arcane", baseLevels: 5, maxSpellLevel: 3 }],
          },
          advancement: { prestigeClassId: "eldritch_knight", prestigeLevels: 2, boundTargetClasses: ["wizard"] },
        }).entryIssues,
      ).toContain("missing_all_martial_weapon_proficiency");

      // SLA exclusion & maxSpellLevel >= 1 on bound class & Prestigious Spellcaster feat gating
      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 3,
            alignment: "LG",
            skillRanks: { knowledge_arcana: 3, knowledge_religion: 3 },
            feats: [],
            castingClasses: [
              { classSlug: "aasimar_sla", tradition: "arcane", baseLevels: 1, maxSpellLevel: 2, isSpellLikeAbility: true },
              { classSlug: "cleric", tradition: "divine", baseLevels: 3, maxSpellLevel: 2 },
            ],
          },
          advancement: { prestigeClassId: "mystic_theurge", prestigeLevels: 2, boundTargetClasses: ["aasimar_sla", "cleric"] },
        }).legal,
      ).toBe(false);

      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 6,
            alignment: "LG",
            skillRanks: {},
            feats: ["deific_obedience"],
            castingClasses: [{ classSlug: "paladin", tradition: "divine", baseLevels: 1, maxSpellLevel: 0 }],
          },
          advancement: { prestigeClassId: "evangelist", prestigeLevels: 2, boundTargetClasses: ["paladin"] },
        }).bindingIssues,
      ).toContain("bound_target_cannot_cast_spells:paladin");

      expect(
        evaluatePrestigeClassProgression({
          candidate: {
            bab: 4,
            alignment: "NG",
            skillRanks: {},
            feats: ["martial_weapon_proficiency"],
            castingClasses: [{ classSlug: "wizard", tradition: "arcane", baseLevels: 5, maxSpellLevel: 3 }],
          },
          advancement: { prestigeClassId: "eldritch_knight", prestigeLevels: 2, boundTargetClasses: ["wizard"] },
          favoredPrestigeClass: "eldritch_knight",
          prestigiousSpellcasterCount: 1,
        }).bindingIssues,
      ).toContain("prestigious_spellcaster_requires_feat:favored_prestige_class");
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  4. ArchetypeReplace Rule Element Hardening                              */
  /* ------------------------------------------------------------------------ */
  describe("4. archetype-replace.ts hardening", () => {
    it("rejects orphan, duplicate, and A_ARCH_03 incompatible archetypes BEFORE emitting patchRules/overrides, merges overrides properly & supports optionalSwaps", () => {
      const fighterArch: ArchetypeReplaceRule = {
        key: "ArchetypeReplace",
        id: "arch-fighter-1",
        baseClassTag: "fighter",
        replaces: [{ featureTag: "bravery", atLevels: [2] }],
        alters: [
          {
            featureTag: "armor_training",
            patchRules: [
              { key: "FlatModifier", selector: "ac", value: 2, bonusType: "dodge", label: "Test" },
            ],
          },
        ],
        adds: [],
        overrides: {
          alignmentAllowed: ["LG", "LN", "LE"],
          classSkillsAdd: ["acrobatics"],
          skillsPerLevelDelta: 2,
        },
      };

      // Orphan archetype on Wizard 5 -> rejected, ZERO patchRules, ZERO overrides!
      const orphanRes = evaluateArchetypeReplacements([fighterArch], [], { wizard: 5 }, EMPTY_CTX);
      expect(orphanRes.conflicts.length).toBeGreaterThan(0);
      expect(orphanRes.rejectedArchetypes[0]?.reason).toBe("orphan-archetype");
      expect(orphanRes.patchRules).toEqual([]);
      expect(orphanRes.classOverrides.size).toBe(0);

      // Duplicate self-conflicting archetype rejected!
      const dupRes = evaluateArchetypeReplacements([fighterArch, fighterArch], [], { fighter: 5 }, EMPTY_CTX);
      expect(dupRes.rejectedArchetypes.some((r) => r.reason === "duplicate-archetype")).toBe(true);
      expect(dupRes.patchRules).toHaveLength(1); // Only the first non-duplicate emits

      // Partial atLevels replacement removes feature even when feat.atLevels is undefined
      const partialRes = evaluateArchetypeReplacements(
        [fighterArch],
        [{ classTag: "fighter", featureTag: "class_feature:fighter:bravery", minLevel: 2 }],
        { fighter: 5 },
        EMPTY_CTX,
      );
      expect(partialRes.activeFeatures.some((f) => f.featureTag.includes("bravery"))).toBe(false);
      expect(partialRes.removedFeatureTags.has("class_feature:fighter:bravery")).toBe(true);

      // Stacking overrides: intersect alignmentAllowed, union classSkillsAdd, sum skillsPerLevelDelta
      const fighterArch2: ArchetypeReplaceRule = {
        key: "ArchetypeReplace",
        id: "arch-fighter-2",
        baseClassTag: "fighter",
        replaces: [],
        alters: [],
        adds: [],
        overrides: {
          alignmentAllowed: ["LG", "NG", "CG"],
          classSkillsAdd: ["stealth"],
          skillsPerLevelDelta: 2,
        },
      };
      const merged = evaluateArchetypeReplacements([fighterArch, fighterArch2], [], { fighter: 5 }, EMPTY_CTX);
      expect(merged.conflicts).toEqual([]);
      expect(merged.classOverrides.get("fighter")?.alignmentAllowed).toEqual(["LG"]);
      expect(merged.classOverrides.get("fighter")?.classSkillsAdd).toEqual(["acrobatics", "stealth"]);
      expect(merged.classOverrides.get("fighter")?.skillsPerLevelDelta).toBe(4);

      // A_ARCH_03: unchainedMonkCompatible === false blocked on Unchained Monk
      const chainedOnlyMonk: ArchetypeReplaceRule = {
        key: "ArchetypeReplace",
        id: "archetype:monk:zen-archer",
        baseClassTag: "monk",
        unchainedMonkCompatible: false,
        replaces: [{ featureTag: "flurry_of_blows" }],
        alters: [],
        adds: [],
        overrides: { skillsPerLevelDelta: 2 },
      };
      const aArch03 = evaluateArchetypeReplacements([chainedOnlyMonk], [], { unchained_monk: 5 }, EMPTY_CTX);
      expect(aArch03.rejectedArchetypes[0]?.reason).toBe("unchained-monk-incompatible");
      expect(aArch03.classOverrides.size).toBe(0);

      // Qinggong Monk optionalSwaps: chosen replaces/adds/conflicts; unchosen does not
      const qinggong: ArchetypeReplaceRule = {
        key: "ArchetypeReplace",
        id: "archetype:monk:qinggong",
        baseClassTag: "monk",
        replaces: [],
        alters: [],
        adds: [],
        optionalSwaps: [
          { featureTag: "slow_fall", atLevels: [4], replacementFeatureTag: "barkskin_ki", level: 4, chosen: true },
          { featureTag: "still_mind", replacementFeatureTag: "unused_swap", level: 3, chosen: false },
        ],
      };
      expect(validateArchetypeReplace(qinggong).valid).toBe(true);
      const qRes = evaluateArchetypeReplacements(
        [qinggong],
        [
          { classTag: "monk", featureTag: "class_feature:monk:slow_fall", minLevel: 4, atLevels: [4, 6] },
          { classTag: "monk", featureTag: "class_feature:monk:still_mind", minLevel: 3 },
        ],
        { monk: 6 },
        EMPTY_CTX,
      );
      expect(qRes.conflicts).toEqual([]);
      expect(qRes.activeFeatures.some((f) => f.featureTag === "barkskin_ki")).toBe(true);
      expect(qRes.activeFeatures.some((f) => f.featureTag === "unused_swap")).toBe(false);
      expect(qRes.activeFeatures.find((f) => f.featureTag.includes("slow_fall"))?.activeLevels).toEqual([6]);
      expect(qRes.activeFeatures.some((f) => f.featureTag.includes("still_mind"))).toBe(true);
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  5. Compiled Packs & CompiledRuleIndex Parity                            */
  /* ------------------------------------------------------------------------ */
  describe("5. Recompiled feats & traits packs + compiled-index.ts", () => {
    it("verifies compiled_feats_prereqs.json, compiled_trait_rules.json, and toFeatDefinition() casterLevelMin preservation", () => {
      const featsPack = JSON.parse(
        fs.readFileSync(path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.featsPrereqs), "utf8"),
      ) as CompiledFeatsPrereqsPack;
      const traitsPack = JSON.parse(
        fs.readFileSync(path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.traitRules), "utf8"),
      ) as CompiledTraitRulesPack;
      const index = createCompiledRuleIndex({ featsPrereqs: featsPack, traitRules: traitsPack });

      expect(featsPack.original_book_verified).toBe(false);
      expect(traitsPack.original_book_verified).toBe(false);

      // 1. All 8 negated class-feature feats emit not-class-feature (NOT inverted class-feature!)
      for (const [fid, expectedTag] of [
        ["feat:amateur_gunslinger", "grit"],
        ["feat:amateur_investigator", "inspiration"],
        ["feat:amateur_swashbuckler", "panache"],
        ["feat:studied_combatant", "inspiration"],
        ["feat:improved_studied_combatant", "inspiration"],
        ["feat:stalker_s_focus", "animal_focus"],
        ["feat:dedicated_adversary", "favored_enemy"],
        ["feat:creature_focus", "favored_enemy"],
      ] as const) {
        const node = index.getCompiledFeatPrereq(fid)!;
        expect(node.prerequisites, `${fid} must emit not-class-feature:${expectedTag}`).toContainEqual({
          kind: "not-class-feature",
          featureTag: expectedTag,
        });
        expect(node.prerequisites).not.toContainEqual({
          kind: "class-feature",
          featureTag: expectedTag,
        });
      }

      // 2. Typed mixed-OR branches (no malformed tags or glued sourcebook suffixes!)
      expect(index.getCompiledFeatPrereq("feat:dimensional_agility")?.prerequisites).toContainEqual({
        kind: "any-of",
        clauses: [
          { kind: "class-feature", featureTag: "abundant_step" },
          { kind: "spell-access", spellName: "dimension door" },
        ],
      });
      expect(index.getCompiledFeatPrereq("feat:extra_grit")?.prerequisites).toContainEqual({
        kind: "any-of",
        clauses: [
          { kind: "class-feature", featureTag: "grit" },
          { kind: "feat", featId: "feat:amateur_gunslinger" },
        ],
      });
      expect(index.getCompiledFeatPrereq("feat:deep_toxin")?.prerequisites).toContainEqual({
        kind: "any-of",
        clauses: [
          { kind: "skill", skill: "Craft (Poison)", minRanks: 6 },
          { kind: "class-feature", featureTag: "poison_use" },
        ],
      });
      expect(index.getCompiledFeatPrereq("feat:outslug_sprint")?.prerequisites).toContainEqual({
        kind: "any-of",
        clauses: [
          { kind: "feat", featId: "feat:combat_expertise" },
          { kind: "class-feature", featureTag: "brawlers_cunning" },
        ],
      });

      // 3. Shape 3b, caster-level & toFeatDefinition() casterLevelMin preservation
      expect(index.getCompiledFeatPrereq("feat:arcane_strike")?.prerequisites).toContainEqual({
        kind: "spell-level",
        minSpellLevel: 1,
        tradition: "arcane",
      });
      const cwiNode = index.getCompiledFeatPrereq("feat:craft_wondrous_item")!;
      expect(cwiNode.casterLevelMin).toBe(3);
      expect(cwiNode.prerequisites).toContainEqual({ kind: "caster-level", min: 3 });
      expect(toFeatDefinition(cwiNode).casterLevelMin).toBe(3);

      // 4. EitR Rapid Reload group token
      expect(index.getCompiledFeatPrereq("feat:rapid_reload")?.eitrPrerequisites).toContainEqual({
        kind: "any-of",
        clauses: [
          { kind: "proficiency", proficiency: "weapon:weapon_from_selected_group_crossbows" },
          { kind: "proficiency", proficiency: "weapon:weapon_from_selected_group_thrown" },
        ],
      });

      // 5. Previously dropped prose-only traits now emitted cleanly (keeping Fate's Favored & all 1,642 ARTs)
      expect(traitsPack.compiledTraitsCount).toBeGreaterThanOrEqual(1987);
      expect(traitsPack.compiledRacialTraitsCount).toBe(1642);
      for (const traitName of [
        "Adopted",
        "Clever Wordplay",
        "Criminal",
        "Helpful",
        "Internal Compass",
        "Irrepressible",
        "Killer",
        "Hard to Kill",
      ]) {
        expect(index.getCompiledTraitEntry(traitName), `Missing restored trait: ${traitName}`).toBeDefined();
      }
      expect(index.getCompiledTraitEntry("trait:fate_s_favored")).toBeDefined();
    });
  });
});
