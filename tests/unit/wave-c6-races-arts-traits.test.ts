import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CANONICAL_TRAIT_CATEGORIES,
  evaluateAlternateRacialTraits,
  evaluateCharacterTraits,
  getRaceCatalogSummary,
  normalizeRaceSlug,
  normalizeRacialTraitTag,
  normalizeTraitCategory,
  type CompiledRacesCatalogPack,
} from "../../module/rules/racial-traits-engine";
import {
  COMPILED_PACK_FILENAMES,
  createCompiledRuleIndex,
  loadCompiledRuleIndex,
  type CompiledRacialTraitRuleEntry,
  type CompiledTraitRuleEntry,
  type CompiledTraitRulesPack,
} from "../../module/rules/compiled-index";
import * as rulesBarrel from "../../module/rules/index";
import {
  createCharacterBuilderState,
  finalizeBuilderToActorSpec,
  prepareCharacterBuilderContext,
  selectRace,
  setDrawbackCount,
  setSelectedAlternateRacialTraits,
  setSelectedCharacterTraits,
  toggleAlternateRacialTrait,
  toggleCharacterTrait,
} from "../../module/ux-next/apps/character-builder";

const OVERRIDES_DIR = path.join(path.resolve(__dirname, "../.."), "packs/next-overrides");

const REPO_ROOT = path.resolve(__dirname, "../..");
const RACES_CATALOG_PATH = path.join(REPO_ROOT, "packs/next-overrides/compiled_races_catalog.json");
const TRAIT_RULES_PATH = path.join(REPO_ROOT, "packs/next-overrides/compiled_trait_rules.json");

const rawRacesJson = fs.readFileSync(RACES_CATALOG_PATH, "utf8");
const racesCatalog = JSON.parse(rawRacesJson) as CompiledRacesCatalogPack;
const rawTraitsJson = fs.readFileSync(TRAIT_RULES_PATH, "utf8");
const traitRules = JSON.parse(rawTraitsJson) as CompiledTraitRulesPack;

function findRace(slug: string) {
  const found = racesCatalog.races.find((r) => r.slug === slug);
  if (!found) throw new Error(`Missing race in compiled_races_catalog.json: ${slug}`);
  return found;
}

function findRacialTrait(traitId: string): CompiledRacialTraitRuleEntry {
  const found = traitRules.racialTraits.find((rt) => rt.traitId === traitId);
  if (!found) throw new Error(`Missing racial trait in compiled_trait_rules.json: ${traitId}`);
  return found;
}

function findTrait(traitId: string): CompiledTraitRuleEntry {
  const found = traitRules.traits.find((t) => t.traitId === traitId);
  if (!found) throw new Error(`Missing trait in compiled_trait_rules.json: ${traitId}`);
  return found;
}

describe("Wave C6 Part 3 — Compiled Races Catalog", () => {
  it("contains all 80 races with zero legacy Compendium.pf1. UUIDs and original_book_verified=false", () => {
    expect(racesCatalog.original_book_verified).toBe(false);
    expect(racesCatalog.races.length).toBe(80);
    expect(racesCatalog.counts.racesCount).toBe(80);
    expect(racesCatalog.counts.coreRacesCount).toBe(7);
    expect(racesCatalog.counts.otherRacesCount).toBe(73);
    expect(racesCatalog.counts.folderDocsSkipped).toBe(2);
    expect(racesCatalog.counts.legacyUuidCount).toBe(0);
    expect(rawRacesJson.includes("Compendium.pf1.")).toBe(false);

    const seenIds = new Set<string>();
    const seenSlugs = new Set<string>();
    for (const race of racesCatalog.races) {
      expect(race.original_book_verified).toBe(false);
      expect(race.uuid.startsWith("Compendium.pf1-next.races.Item.")).toBe(true);
      expect(seenIds.has(race.id)).toBe(false);
      expect(seenSlugs.has(race.slug)).toBe(false);
      seenIds.add(race.id);
      seenSlugs.add(race.slug);
    }
  });

  it("matches exact structured YAML fields for Core 7 + Aasimar, Tiefling, and Android", () => {
    const dwarf = findRace("dwarf");
    expect(dwarf.abilityModifiers).toEqual({ cha: -2, con: 2, wis: 2 });
    expect(dwarf.hasFlexibleAbilityBonus).toBe(false);
    expect(dwarf.size).toBe("med");
    expect(dwarf.creatureTypes).toEqual(["humanoid"]);
    expect(dwarf.creatureSubtypes).toEqual(["dwarf"]);
    expect(dwarf.senses.darkvision).toBe(60);
    expect(dwarf.speeds.land).toBe(20);
    expect(dwarf.languages).toEqual(["common", "dwarven"]);

    const elf = findRace("elf");
    expect(elf.abilityModifiers).toEqual({ con: -2, dex: 2, int: 2 });
    expect(elf.hasFlexibleAbilityBonus).toBe(false);
    expect(elf.size).toBe("med");
    expect(elf.senses.lowLightVision).toBe(true);
    expect(elf.languages).toEqual(["common", "elven"]);
    expect(elf.conditionImmunities).toEqual(["Magical Sleep"]);

    const gnome = findRace("gnome");
    expect(gnome.abilityModifiers).toEqual({ cha: 2, con: 2, str: -2 });
    expect(gnome.size).toBe("sm");
    expect(gnome.speeds.land).toBe(20);
    expect(gnome.languages).toEqual(["common", "gnome", "sylvan"]);

    const halfElf = findRace("half_elf");
    expect(halfElf.abilityModifiers).toEqual({});
    expect(halfElf.hasFlexibleAbilityBonus).toBe(true);
    expect(halfElf.size).toBe("med");
    expect(halfElf.creatureSubtypes).toEqual(["elf", "human"]);
    expect(halfElf.senses.lowLightVision).toBe(true);

    const halfOrc = findRace("half_orc");
    expect(halfOrc.abilityModifiers).toEqual({});
    expect(halfOrc.hasFlexibleAbilityBonus).toBe(true);
    expect(halfOrc.size).toBe("med");
    expect(halfOrc.creatureSubtypes).toEqual(["human", "orc"]);
    expect(halfOrc.senses.darkvision).toBe(60);

    const halfling = findRace("halfling");
    expect(halfling.abilityModifiers).toEqual({ cha: 2, dex: 2, str: -2 });
    expect(halfling.size).toBe("sm");
    expect(halfling.speeds.land).toBe(20);
    expect(halfling.languages).toEqual(["common", "halfling"]);

    const human = findRace("human");
    expect(human.abilityModifiers).toEqual({});
    expect(human.hasFlexibleAbilityBonus).toBe(true);
    expect(human.size).toBe("med");
    expect(human.speeds.land).toBe(30);
    expect(human.languages).toEqual(["common"]);

    const aasimar = findRace("aasimar");
    expect(aasimar.abilityModifiers).toEqual({ cha: 2, wis: 2 });
    expect(aasimar.creatureTypes).toEqual(["outsider"]);
    expect(aasimar.creatureSubtypes).toEqual(["native"]);
    expect(aasimar.senses.darkvision).toBe(60);
    expect(aasimar.energyResistances).toEqual([
      { amount: 5, types: ["acid"] },
      { amount: 5, types: ["cold"] },
      { amount: 5, types: ["electric"] },
    ]);

    const tiefling = findRace("tiefling");
    expect(tiefling.abilityModifiers).toEqual({ cha: -2, dex: 2, int: 2 });
    expect(tiefling.creatureTypes).toEqual(["outsider"]);
    expect(tiefling.creatureSubtypes).toEqual(["native"]);
    expect(tiefling.senses.darkvision).toBe(60);
    expect(tiefling.energyResistances).toEqual([
      { amount: 5, types: ["cold"] },
      { amount: 5, types: ["electric"] },
      { amount: 5, types: ["fire"] },
    ]);

    const android = findRace("android");
    expect(android.abilityModifiers).toEqual({ cha: -2, dex: 2, int: 2 });
    expect(android.creatureTypes).toEqual(["humanoid"]);
    expect(android.creatureSubtypes).toEqual(["android"]);
    expect(android.senses.darkvision).toBe(60);
    expect(android.senses.lowLightVision).toBe(true);
  });

  it("links compiled race slugs cleanly against real compiled_trait_rules.json (516 ARTs, 1584 traits)", () => {
    expect(traitRules.traits.length).toBe(1584);
    const altCount = traitRules.racialTraits.filter((rt) => rt.isAlternate).length;
    expect(altCount).toBe(516);

    const summary = getRaceCatalogSummary(racesCatalog.races, traitRules.racialTraits);
    expect(summary.totalRaces).toBe(80);
    expect(summary.totalRacialTraitEntries).toBe(1112);
    expect(summary.totalAlternateRacialTraits).toBe(516);
    expect(summary.matchedTraitRaceSlugs.length).toBe(74);
    expect(summary.racesWithArts).toBeGreaterThanOrEqual(50);

    const humanSummary = summary.perRace.find((p) => p.slug === "human");
    expect(humanSummary?.alternateRacialTraits).toBe(42);
    const elfSummary = summary.perRace.find((p) => p.slug === "elf");
    expect(elfSummary?.alternateRacialTraits).toBe(36);
    const dwarfSummary = summary.perRace.find((p) => p.slug === "dwarf");
    expect(dwarfSummary?.alternateRacialTraits).toBe(36);
  });
});

describe("Wave C6 Part 3 — Fail-Closed Normalizers", () => {
  it("normalizes spaces, hyphens, underscores, and camelCase while failing closed on empty/unknown inputs", () => {
    expect(normalizeRaceSlug("Half-Elf")).toBe("half_elf");
    expect(normalizeRaceSlug("halfElf")).toBe("half_elf");
    expect(normalizeRaceSlug("  Aquatic Elf  ")).toBe("aquatic_elf");
    expect(normalizeRaceSlug("Lashunta (Female)")).toBe("lashunta_female");
    expect(normalizeRaceSlug("")).toBeNull();
    expect(normalizeRaceSlug("   ")).toBeNull();
    expect(normalizeRaceSlug("---")).toBeNull();
    expect(normalizeRaceSlug(null)).toBeNull();

    expect(normalizeRacialTraitTag("Keen Senses")).toBe("keen_senses");
    expect(normalizeRacialTraitTag("keen-senses")).toBe("keen_senses");
    expect(normalizeRacialTraitTag("keenSenses")).toBe("keen_senses");
    expect(normalizeRacialTraitTag("spell_like_ability")).toBe("spell_like_ability");
    expect(normalizeRacialTraitTag("")).toBeNull();
    expect(normalizeRacialTraitTag(undefined)).toBeNull();

    for (const cat of CANONICAL_TRAIT_CATEGORIES) {
      expect(normalizeTraitCategory(cat)).toBe(cat);
      expect(normalizeTraitCategory(`  ${cat.toUpperCase()}  `)).toBe(cat);
    }
    expect(normalizeTraitCategory("region")).toBe("regional");
    expect(normalizeTraitCategory("race/human")).toBe("race");

    // Fail-closed on unknown / non-standard categories
    expect(normalizeTraitCategory("drawback")).toBeNull();
    expect(normalizeTraitCategory("mythic")).toBeNull();
    expect(normalizeTraitCategory("totally_fake")).toBeNull();
    expect(normalizeTraitCategory("")).toBeNull();
    expect(normalizeTraitCategory(null)).toBeNull();
    expect(normalizeTraitCategory(42)).toBeNull();
  });
});

describe("Wave C6 Part 3 — Alternate Racial Traits (ARTs) Engine (Real compiled_trait_rules.json)", () => {
  it("accepts legal non-overlapping ARTs on Human, Elf, and Dwarf", () => {
    const humanAwareness = findRacialTrait("racial_trait:human:awareness:whbrpv"); // replaces bonus_feat
    const humanCompEd = findRacialTrait("racial_trait:human:comprehensive_education:feu0wt"); // replaces skilled
    const humanRes = evaluateAlternateRacialTraits({
      raceSlug: "Human",
      baseRacialTraits: ["Bonus Feat", "Skilled", "Languages"],
      selectedArts: [humanAwareness, humanCompEd],
      strictBaseTraitCheck: true,
    });
    expect(humanRes.legal).toBe(true);
    expect(humanRes.conflicts).toEqual([]);
    expect(humanRes.replacedBaseTraits).toEqual(["bonus_feat", "skilled"]);
    expect(humanRes.remainingBaseTraits).toEqual(["languages"]);
    expect(humanRes.reasons).toEqual([]);

    const elfBlendedView = findRacialTrait("racial_trait:elf:blended_view_elf:e14a3n"); // replaces keen_senses
    const elfCreepy = findRacialTrait("racial_trait:elf:creepy:mjm2hf"); // replaces elven_magic
    const elfRes = evaluateAlternateRacialTraits({
      raceSlug: "elf",
      baseRacialTraits: ["elven_immunities", "elven_magic", "keen_senses", "low_light_vision", "weapon_familiarity"],
      selectedArts: [elfBlendedView, elfCreepy],
      strictBaseTraitCheck: true,
    });
    expect(elfRes.legal).toBe(true);
    expect(elfRes.conflicts).toEqual([]);
    expect(elfRes.replacedBaseTraits).toEqual(["elven_magic", "keen_senses"]);
    expect(elfRes.remainingBaseTraits).toEqual(["elven_immunities", "low_light_vision", "weapon_familiarity"]);

    const dwarfBarrowScholar = findRacialTrait("racial_trait:dwarf:barrow_scholar:w24veg"); // replaces stonecunning
    const dwarfAncientEnmity = findRacialTrait("racial_trait:dwarf:ancient_enmity:qdzlzr"); // replaces hatred
    const dwarfRes = evaluateAlternateRacialTraits({
      raceSlug: "dwarf",
      baseRacialTraits: ["darkvision", "defensive_training", "greed", "hardy", "hatred", "stability", "stonecunning", "weapon_familiarity"],
      selectedArts: [dwarfBarrowScholar, dwarfAncientEnmity],
      strictBaseTraitCheck: true,
    });
    expect(dwarfRes.legal).toBe(true);
    expect(dwarfRes.conflicts).toEqual([]);
    expect(dwarfRes.replacedBaseTraits).toEqual(["hatred", "stonecunning"]);
  });

  it("rejects mutually exclusive ARTs sharing a replacesTraits target with exact conflict details", () => {
    const humanAwareness = findRacialTrait("racial_trait:human:awareness:whbrpv"); // replaces bonus_feat
    const humanDragonScholar = findRacialTrait("racial_trait:human:dragon_scholar:keijnx"); // replaces bonus_feat
    const humanRes = evaluateAlternateRacialTraits({
      raceSlug: "human",
      baseRacialTraits: ["bonus_feat", "skilled"],
      selectedArts: [humanAwareness, humanDragonScholar],
    });
    expect(humanRes.legal).toBe(false);
    expect(humanRes.conflicts).toEqual([
      {
        baseTrait: "bonus_feat",
        artIds: [humanAwareness.traitId, humanDragonScholar.traitId].sort(),
      },
    ]);
    expect(humanRes.reasons.some((r) => r.includes("bonus_feat"))).toBe(true);

    const elfBlendedView = findRacialTrait("racial_trait:elf:blended_view_elf:e14a3n"); // replaces keen_senses
    const elfDusksight = findRacialTrait("racial_trait:elf:dusksight_elf:axfkjg"); // replaces keen_senses
    const elfRes = evaluateAlternateRacialTraits({
      raceSlug: "elf",
      baseRacialTraits: ["keen_senses", "elven_magic"],
      selectedArts: [elfBlendedView, elfDusksight],
    });
    expect(elfRes.legal).toBe(false);
    expect(elfRes.conflicts).toEqual([
      {
        baseTrait: "keen_senses",
        artIds: [elfBlendedView.traitId, elfDusksight.traitId].sort(),
      },
    ]);

    // Multi-target Dwarf ART overlapping single-target ART
    const dwarfBarrowScholar = findRacialTrait("racial_trait:dwarf:barrow_scholar:w24veg"); // stonecunning
    const dwarfBreathWeapon = findRacialTrait("racial_trait:dwarf:breath_weapon_dwarf:zty4nj"); // greed, hatred, stonecunning, weapon_familiarity
    const dwarfRes = evaluateAlternateRacialTraits({
      raceSlug: "dwarf",
      baseRacialTraits: ["greed", "hatred", "stonecunning", "weapon_familiarity"],
      selectedArts: [dwarfBarrowScholar, dwarfBreathWeapon],
    });
    expect(dwarfRes.legal).toBe(false);
    expect(dwarfRes.conflicts).toEqual([
      {
        baseTrait: "stonecunning",
        artIds: [dwarfBarrowScholar.traitId, dwarfBreathWeapon.traitId].sort(),
      },
    ]);
  });

  it("rejects wrong-race ARTs, non-alternate traits, duplicates, and missing base traits in strict mode", () => {
    const elfBlendedView = findRacialTrait("racial_trait:elf:blended_view_elf:e14a3n");
    const wrongRaceRes = evaluateAlternateRacialTraits({
      raceSlug: "dwarf",
      baseRacialTraits: ["keen_senses", "stonecunning"],
      selectedArts: [elfBlendedView],
    });
    expect(wrongRaceRes.legal).toBe(false);
    expect(wrongRaceRes.invalidArts.length).toBe(1);
    expect(wrongRaceRes.reasons[0]).toContain("elf");
    expect(wrongRaceRes.reasons[0]).toContain("dwarf");

    const humanBaseSkilled = findRacialTrait("racial_trait:human:skilled_human:lwdcza");
    expect(humanBaseSkilled.isAlternate).toBe(false);
    const nonAltRes = evaluateAlternateRacialTraits({
      raceSlug: "human",
      baseRacialTraits: ["bonus_feat", "skilled"],
      selectedArts: [humanBaseSkilled],
    });
    expect(nonAltRes.legal).toBe(false);
    expect(nonAltRes.invalidArts[0]?.traitId).toBe(humanBaseSkilled.traitId);

    const humanAwareness = findRacialTrait("racial_trait:human:awareness:whbrpv");
    const dupRes = evaluateAlternateRacialTraits({
      raceSlug: "human",
      baseRacialTraits: ["bonus_feat", "skilled"],
      selectedArts: [humanAwareness, humanAwareness],
    });
    expect(dupRes.legal).toBe(false);
    expect(dupRes.reasons.some((r) => r.toLowerCase().includes("duplicate"))).toBe(true);

    const strictMissingRes = evaluateAlternateRacialTraits({
      raceSlug: "human",
      baseRacialTraits: ["skilled"], // missing bonus_feat
      selectedArts: [humanAwareness],
      strictBaseTraitCheck: true,
    });
    expect(strictMissingRes.legal).toBe(false);
    expect(strictMissingRes.reasons.some((r) => r.includes("bonus_feat"))).toBe(true);

    const badRaceRes = evaluateAlternateRacialTraits({
      raceSlug: "   ",
      baseRacialTraits: ["bonus_feat"],
      selectedArts: [humanAwareness],
    });
    expect(badRaceRes.legal).toBe(false);
    expect(badRaceRes.raceSlug).toBeNull();
  });
});

describe("Wave C6 Part 3 — Character Trait Budget & Category Stacking (APG p. 326)", () => {
  it("accepts legal 2-trait different-category selection and rejects 2-Combat-trait conflict", () => {
    const reactionary = findTrait("trait:reactionary"); // combat
    const anatomist = findTrait("trait:anatomist"); // combat
    const birthmark = findTrait("trait:birthmark"); // faith (real compiled_trait_rules.json entry)

    expect(reactionary.category).toBe("combat");
    expect(anatomist.category).toBe("combat");
    expect(birthmark.category).toBe("faith");

    const legal = evaluateCharacterTraits({
      selectedTraits: [reactionary, birthmark],
    });
    expect(legal.legal).toBe(true);
    expect(legal.budget).toBe(2);
    expect(legal.used).toBe(2);
    expect(legal.remaining).toBe(0);
    expect(legal.categoryConflicts).toEqual([]);
    expect(legal.reasons).toEqual([]);

    const conflict = evaluateCharacterTraits({
      selectedTraits: [reactionary, anatomist],
    });
    expect(conflict.legal).toBe(false);
    expect(conflict.categoryConflicts).toEqual([
      {
        category: "combat",
        traitIds: ["trait:anatomist", "trait:reactionary"],
      },
    ]);
    expect(conflict.reasons.some((r) => r.includes("combat"))).toBe(true);

    // Explicit allowMultipleInCategories exemption allows 2 combat traits
    const exempted = evaluateCharacterTraits({
      selectedTraits: [reactionary, anatomist],
      allowMultipleInCategories: ["combat"],
    });
    expect(exempted.legal).toBe(true);
    expect(exempted.categoryConflicts).toEqual([]);
  });

  it("enforces Additional Traits (2 -> 4), Drawback (2 -> 3), and maxDrawbacks cap (= 1)", () => {
    const reactionary = findTrait("trait:reactionary"); // combat
    const birthmark = findTrait("trait:birthmark"); // faith
    const pragmatic = findTrait("trait:pragmatic_activator"); // magic
    const seeker = findTrait("trait:seeker"); // social
    const wayang = findTrait("trait:wayang_spellhunter"); // regional
    const bredForWar = findTrait("trait:bred_for_war"); // race/human -> race

    // 3 traits without feat/drawback fails
    const overBase = evaluateCharacterTraits({
      selectedTraits: [reactionary, birthmark, pragmatic],
    });
    expect(overBase.legal).toBe(false);
    expect(overBase.budget).toBe(2);
    expect(overBase.used).toBe(3);

    // Additional Traits expands budget 2 -> 4
    const withFeat = evaluateCharacterTraits({
      selectedTraits: [reactionary, birthmark, pragmatic, seeker],
      hasAdditionalTraitsFeat: true,
    });
    expect(withFeat.legal).toBe(true);
    expect(withFeat.budget).toBe(4);
    expect(withFeat.used).toBe(4);

    // 1 Drawback expands budget 2 -> 3
    const withDrawback = evaluateCharacterTraits({
      selectedTraits: [reactionary, birthmark, pragmatic],
      drawbackCount: 1,
    });
    expect(withDrawback.legal).toBe(true);
    expect(withDrawback.budget).toBe(3);
    expect(withDrawback.appliedDrawbacks).toBe(1);

    // Excess drawbacks capped at maxDrawbacks = 1 (still budget 3, so 4 traits illegal)
    const excessDrawbacks = evaluateCharacterTraits({
      selectedTraits: [reactionary, birthmark, pragmatic, seeker],
      drawbackCount: 3,
      maxDrawbacks: 1,
    });
    expect(excessDrawbacks.legal).toBe(false);
    expect(excessDrawbacks.budget).toBe(3);
    expect(excessDrawbacks.appliedDrawbacks).toBe(1);
    expect(excessDrawbacks.reasons.some((r) => r.toLowerCase().includes("budget"))).toBe(true);

    // Combined Additional Traits (+2) + Drawback (+1) = 5 budget
    const combined = evaluateCharacterTraits({
      selectedTraits: [reactionary, birthmark, pragmatic, seeker, wayang],
      hasAdditionalTraitsFeat: true,
      drawbackCount: 1,
    });
    expect(combined.legal).toBe(true);
    expect(combined.budget).toBe(5);

    // Real "race/human" alias (Bred for War) canonicalizes cleanly to "race"
    const raceHumanAlias = evaluateCharacterTraits({
      selectedTraits: [reactionary, bredForWar],
    });
    expect(raceHumanAlias.legal).toBe(true);
  });

  it("rejects duplicate traits and fails closed on unknown/disallowed trait categories", () => {
    const reactionary = findTrait("trait:reactionary");
    const drawbackAsTrait = findTrait("trait:anxious"); // category: "drawback"

    const dup = evaluateCharacterTraits({
      selectedTraits: [reactionary, reactionary],
      allowMultipleInCategories: ["combat"],
    });
    expect(dup.legal).toBe(false);
    expect(dup.duplicateTraitIds).toEqual([reactionary.traitId]);

    const unknownCat = evaluateCharacterTraits({
      selectedTraits: [
        reactionary,
        { traitId: "trait:fake", name: "Fake Trait", category: "nonexistent" },
      ],
    });
    expect(unknownCat.legal).toBe(false);
    expect(unknownCat.unknownCategoryTraitIds).toEqual(["trait:fake"]);

    const drawbackSelected = evaluateCharacterTraits({
      selectedTraits: [reactionary, drawbackAsTrait],
    });
    expect(drawbackSelected.legal).toBe(false);
    expect(drawbackSelected.unknownCategoryTraitIds).toEqual([drawbackAsTrait.traitId]);
  });
});

describe("Wave C6 Stage 2 — 15-Pack CompiledRuleIndex & Live Character Builder Integration", () => {
  it("loads compiled_races_catalog.json across all 15 packs with O(1) alias lookups and barrel exports", async () => {
    expect(Object.keys(COMPILED_PACK_FILENAMES)).toHaveLength(15);
    expect(COMPILED_PACK_FILENAMES.racesCatalog).toBe("compiled_races_catalog.json");

    const index = await loadCompiledRuleIndex((filename) =>
      JSON.parse(fs.readFileSync(path.join(OVERRIDES_DIR, filename), "utf8")),
    );
    expect(index.getStats().racesCatalogCount).toBe(80);
    expect(index.getAllCompiledRaces()).toHaveLength(80);

    // Partial test bundle remains backward-compatible
    const emptyIndex = createCompiledRuleIndex({});
    expect(emptyIndex.getStats().racesCatalogCount).toBe(0);
    expect(emptyIndex.getCompiledRace("human")).toBeUndefined();

    // Verify id / slug / name / 4-seg UUID / 3-seg UUID / legacy Compendium.pf1. UUID aliases
    for (const slug of ["aasimar", "human", "elf", "tiefling"] as const) {
      const expected = findRace(slug);
      const fourSegUuid = expected.uuid;
      const threeSegUuid = fourSegUuid.replace(/\.Item\.([^.]+)$/, ".$1");
      const legacyFourSeg = fourSegUuid.replace("Compendium.pf1-next.", "Compendium.pf1.");
      const legacyThreeSeg = threeSegUuid.replace("Compendium.pf1-next.", "Compendium.pf1.");

      expect(index.getCompiledRace(expected.id)?.id).toBe(expected.id);
      expect(index.getCompiledRace(expected.slug)?.id).toBe(expected.id);
      expect(index.getCompiledRace(expected.name)?.id).toBe(expected.id);
      expect(index.getCompiledRace(fourSegUuid)?.id).toBe(expected.id);
      expect(index.getCompiledRace(threeSegUuid)?.id).toBe(expected.id);
      expect(index.getCompiledRace(legacyFourSeg)?.id).toBe(expected.id);
      expect(index.getCompiledRace(legacyThreeSeg)?.id).toBe(expected.id);
    }

    // Verify module/rules/index.ts barrel re-exports
    expect(rulesBarrel.CANONICAL_TRAIT_CATEGORIES).toBe(CANONICAL_TRAIT_CATEGORIES);
    expect(rulesBarrel.evaluateAlternateRacialTraits).toBe(evaluateAlternateRacialTraits);
    expect(rulesBarrel.evaluateCharacterTraits).toBe(evaluateCharacterTraits);
    expect(rulesBarrel.getRaceCatalogSummary).toBe(getRaceCatalogSummary);
    expect(rulesBarrel.normalizeRaceSlug).toBe(normalizeRaceSlug);
    expect(rulesBarrel.normalizeRacialTraitTag).toBe(normalizeRacialTraitTag);
    expect(rulesBarrel.normalizeTraitCategory).toBe(normalizeTraitCategory);
  });

  it("enforces fail-closed ART mutual-exclusivity, wrong-race, unknown ID, and race-switch reset in character-builder.ts", async () => {
    const index = await loadCompiledRuleIndex((filename) =>
      JSON.parse(fs.readFileSync(path.join(OVERRIDES_DIR, filename), "utf8")),
    );

    // Baseline zero-selection Human stays legal with zero new blockers or warnings
    const baselineState = createCharacterBuilderState({
      name: "Stage2 Baseline",
      raceId: "human",
      primaryClassTag: "fighter",
      level: 1,
      baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      index,
    });
    const baselineCtx = prepareCharacterBuilderContext(baselineState, index);
    expect(baselineCtx.canFinalize).toBe(true);
    expect(baselineCtx.blockingReasons).toEqual([]);
    expect(baselineCtx.compiledRace?.slug).toBe("human");
    expect(baselineCtx.selectedAlternateRacialTraitIds).toEqual([]);
    expect(baselineCtx.selectedCharacterTraitIds).toEqual([]);
    expect(baselineCtx.artValidation.legal).toBe(true);
    expect(baselineCtx.characterTraitValidation.legal).toBe(true);

    // Mutually exclusive Elf ARTs (both replace keen_senses) block finalization
    let elfState = selectRace(baselineState, "elf");
    elfState = toggleAlternateRacialTrait(elfState, "racial_trait:elf:blended_view_elf:e14a3n");
    elfState = toggleAlternateRacialTrait(elfState, "racial_trait:elf:dusksight_elf:axfkjg");
    const elfConflictCtx = prepareCharacterBuilderContext(elfState, index);
    expect(elfConflictCtx.compiledRace?.slug).toBe("elf");
    expect(elfConflictCtx.canFinalize).toBe(false);
    expect(elfConflictCtx.artValidation.legal).toBe(false);
    expect(elfConflictCtx.blockingReasons.some((r) => r.includes("keen_senses"))).toBe(true);
    const elfConflictSpec = finalizeBuilderToActorSpec(elfState, index);
    expect(elfConflictSpec.blocked).toBe(true);

    // Re-selecting the same race preserves ART selections; switching race clears them
    const sameRaceElf = selectRace(elfState, "elf");
    expect(sameRaceElf.selectedAlternateRacialTraitIds).toHaveLength(2);
    const switchedToHuman = selectRace(elfState, "human");
    expect(switchedToHuman.selectedAlternateRacialTraitIds).toEqual([]);
    expect(prepareCharacterBuilderContext(switchedToHuman, index).canFinalize).toBe(true);

    // Dwarf ART selected on an Elf fails closed
    const wrongRaceState = setSelectedAlternateRacialTraits(selectRace(baselineState, "elf"), [
      "racial_trait:dwarf:barrow_scholar:w24veg",
    ]);
    const wrongRaceCtx = prepareCharacterBuilderContext(wrongRaceState, index);
    expect(wrongRaceCtx.canFinalize).toBe(false);
    expect(wrongRaceCtx.artValidation.legal).toBe(false);
    expect(wrongRaceCtx.blockingReasons.some((r) => r.toLowerCase().includes("dwarf"))).toBe(true);

    // Unknown ART ID fails closed
    const unknownArtState = setSelectedAlternateRacialTraits(selectRace(baselineState, "elf"), [
      "racial_trait:elf:does_not_exist",
    ]);
    const unknownArtCtx = prepareCharacterBuilderContext(unknownArtState, index);
    expect(unknownArtCtx.canFinalize).toBe(false);
    expect(unknownArtCtx.artValidation.legal).toBe(false);
    expect(unknownArtCtx.blockingReasons.some((r) => r.toLowerCase().includes("unknown"))).toBe(true);
  });

  it("enforces APG p. 326 character trait category stacking, budget, Additional Traits, drawbacks, and unknown IDs in character-builder.ts", async () => {
    const index = await loadCompiledRuleIndex((filename) =>
      JSON.parse(fs.readFileSync(path.join(OVERRIDES_DIR, filename), "utf8")),
    );

    const baseState = createCharacterBuilderState({
      name: "Trait Test Hero",
      raceId: "human",
      primaryClassTag: "fighter",
      level: 1,
      baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      index,
    });

    // 2 Combat traits (Reactionary + Anatomist) conflict and block finalization
    let twoCombat = toggleCharacterTrait(baseState, "trait:reactionary");
    twoCombat = toggleCharacterTrait(twoCombat, "trait:anatomist");
    const twoCombatCtx = prepareCharacterBuilderContext(twoCombat, index);
    expect(twoCombatCtx.canFinalize).toBe(false);
    expect(twoCombatCtx.characterTraitValidation.legal).toBe(false);
    expect(twoCombatCtx.blockingReasons.some((r) => r.includes("combat"))).toBe(true);

    // 2 distinct-category traits pass
    const twoDistinct = setSelectedCharacterTraits(baseState, [
      "trait:reactionary",
      "trait:birthmark",
    ]);
    const twoDistinctCtx = prepareCharacterBuilderContext(twoDistinct, index);
    expect(twoDistinctCtx.canFinalize).toBe(true);
    expect(twoDistinctCtx.characterTraitValidation.legal).toBe(true);
    expect(twoDistinctCtx.characterTraitValidation.budget).toBe(2);

    // 3 distinct-category traits without Additional Traits or drawback block
    const threeDistinct = setSelectedCharacterTraits(baseState, [
      "trait:reactionary",
      "trait:birthmark",
      "trait:pragmatic_activator",
    ]);
    const threeDistinctCtx = prepareCharacterBuilderContext(threeDistinct, index);
    expect(threeDistinctCtx.canFinalize).toBe(false);
    expect(threeDistinctCtx.characterTraitValidation.budget).toBe(2);
    expect(threeDistinctCtx.blockingReasons.some((r) => r.toLowerCase().includes("budget"))).toBe(true);

    // Adding 1 drawback expands budget 2 -> 3 and makes 3 distinct traits legal
    const withDrawback = setDrawbackCount(threeDistinct, 1);
    const withDrawbackCtx = prepareCharacterBuilderContext(withDrawback, index);
    expect(withDrawbackCtx.canFinalize).toBe(true);
    expect(withDrawbackCtx.characterTraitValidation.budget).toBe(3);

    // Adding Additional Traits feat expands budget 2 -> 4 (allowing 4 distinct traits, blocking 5)
    const fourWithFeat = createCharacterBuilderState({
      name: "Additional Traits Hero",
      raceId: "human",
      primaryClassTag: "fighter",
      level: 1,
      baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      selectedFeats: ["feat:additional_traits"],
      selectedCharacterTraitIds: [
        "trait:reactionary",
        "trait:birthmark",
        "trait:pragmatic_activator",
        "trait:seeker",
      ],
      index,
    });
    const fourWithFeatCtx = prepareCharacterBuilderContext(fourWithFeat, index);
    expect(fourWithFeatCtx.canFinalize).toBe(true);
    expect(fourWithFeatCtx.characterTraitValidation.budget).toBe(4);
    expect(fourWithFeatCtx.characterTraitValidation.used).toBe(4);

    const fiveWithFeat = setSelectedCharacterTraits(fourWithFeat, [
      "trait:reactionary",
      "trait:birthmark",
      "trait:pragmatic_activator",
      "trait:seeker",
      "trait:wayang_spellhunter",
    ]);
    const fiveWithFeatCtx = prepareCharacterBuilderContext(fiveWithFeat, index);
    expect(fiveWithFeatCtx.canFinalize).toBe(false);
    expect(fiveWithFeatCtx.characterTraitValidation.budget).toBe(4);

    // Unknown character trait ID fails closed
    const unknownTrait = setSelectedCharacterTraits(baseState, ["trait:definitely_not_real"]);
    const unknownTraitCtx = prepareCharacterBuilderContext(unknownTrait, index);
    expect(unknownTraitCtx.canFinalize).toBe(false);
    expect(unknownTraitCtx.characterTraitValidation.legal).toBe(false);
    expect(unknownTraitCtx.blockingReasons.some((r) => r.toLowerCase().includes("unknown"))).toBe(true);
  });
});
